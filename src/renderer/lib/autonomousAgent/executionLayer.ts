/**
 * Execution Layer — Runs tool calls via toolExecutor
 *
 * Safety constraints:
 *   - Rate limiting derived from user settings (autonomousActionsPerHour, autonomousActionsPerDay)
 *   - Approval gates for high-impact writes
 *   - Sequential execution only (no parallel)
 */

import { toolExecutor } from '../toolExecutor';
import { eventBus } from '../eventBus';
import type { AgentPlan, AgentApprovalRequest, StepResultData } from './types';
import { APPROVAL_REQUIRED_TOOLS, STORAGE_KEYS } from './types';
import { appLog, appWarn } from '../../store/useLogStore';
import { useAiSettingsStore } from '../../store/useAiSettingsStore';
import { tauriAdapter } from '../tauriAdapter';

let lastExecutionTime = 0;
let sessionActionCount = 0;

// ── Rate limit helpers (read from settings at call time) ───────────────────────

function getMinIntervalMs(): number {
  try {
    const actionsPerHour: number = useAiSettingsStore.getState().autonomousActionsPerHour || 2;
    return Math.max(10_000, Math.floor(3_600_000 / actionsPerHour));
  } catch {
    return 1_800_000;
  }
}

function getMaxPerDay(): number {
  try {
    return useAiSettingsStore.getState().autonomousActionsPerDay || 50;
  } catch {
    return 50;
  }
}

// Session limit stays at 100 — the per-hour and per-day limits are the real guards
const MAX_PER_SESSION = 100;

/**
 * A tool handler reported failure via its returned content (without throwing).
 * Handlers in toolExecutor consistently prefix failures with "Error"/"Failed"/
 * "Could not"/"Unable to"; success messages start with a verb ("Created", "Updated",
 * "Deleted", "Telegram notification sent", …). This lets the action log record the
 * real outcome instead of blanket-marking every non-throw as success.
 */
function isErrorContent(content: string): boolean {
  if (!content) return false;
  const s = content.trimStart().toLowerCase();
  return (
    s.startsWith('error') ||
    s.startsWith('failed') ||
    s.startsWith('execution failed') ||
    s.startsWith('could not') ||
    s.startsWith('unable to') ||
    s.startsWith('✗') ||
    s.startsWith('⚠')
  );
}

/**
 * Execute a plan (single step) via toolExecutor.
 * Enforces rate limits and approval gates.
 * @param autopilot - when true, approval gates are bypassed for this project
 * @param isWithinCycle - when true, skips the inter-cycle rate limit check.
 *   Used for steps 2+ in a multi-action plan: the first step already "spent"
 *   the rate limit token for this cycle, so subsequent authorized steps should
 *   not be blocked by the minimum-interval check. Daily and session limits still apply.
 */
export async function executePlan(
  plan: AgentPlan,
  projectId: string,
  autopilot = false,
  isWithinCycle = false
): Promise<StepResultData> {
  if (plan.steps.length === 0) {
    return { success: false, content: 'No steps to execute' };
  }

  const step = plan.steps[0];

  // ── Rate limit check ─────────────────────────────────────────────────────────
  // Skip for steps 2+ within an authorized multi-action cycle — the cycle itself
  // already passed the rate limit check on step 1. The daily/session caps below
  // are the real safety guards and still apply to every step.
  if (!isWithinCycle) {
    const now = Date.now();
    const minInterval = getMinIntervalMs();
    if (now - lastExecutionTime < minInterval) {
      const waitSec = Math.ceil((minInterval - (now - lastExecutionTime)) / 1000);
      const waitMin = Math.ceil(waitSec / 60);
      appLog('[ExecutionLayer]', `Rate limited — ${waitSec}s (${waitMin}m) until next action`);
      return { success: false, content: `Rate limited: ${waitMin}m until next action` };
    }
  }

  // Session limit (checked here without incrementing — the increment happens in
  // _executeStep so that blocked/pending-approval actions don't burn the counter).
  if (sessionActionCount >= MAX_PER_SESSION) {
    appWarn('[ExecutionLayer]', `Session action limit reached (${MAX_PER_SESSION})`);
    return { success: false, content: `Session action limit reached (${MAX_PER_SESSION})` };
  }

  // Daily limit
  const dailyCount = getDailyActionCount();
  const maxPerDay = getMaxPerDay();
  if (dailyCount >= maxPerDay) {
    appWarn('[ExecutionLayer]', `Daily action limit reached (${maxPerDay})`);
    return { success: false, content: `Daily action limit reached (${maxPerDay})` };
  }

  // ── Global trust level gate ────────────────────────────────────────────────────
  // sandbox = NO writes at all, even in autonomous loop
  // autonomous = skip per-project approval gate entirely (same effect as autopilot=true)
  const { aiTrustLevel } = useAiSettingsStore.getState();
  if (aiTrustLevel === 'sandbox') {
    const isWrite = step.toolName.startsWith('create_') ||
      step.toolName.startsWith('update_') ||
      step.toolName.startsWith('delete_') ||
      step.toolName.startsWith('send_');
    if (isWrite) {
      appLog('[ExecutionLayer]', `SANDBOX: blocked "${step.toolName}" — switch to Supervised or Autonomous in Settings`);
      return { success: false, content: `Sandbox mode: "${step.toolName}" is a write operation and is blocked globally.` };
    }
  }
  // autonomous trust level bypasses approval gate (like per-project autopilot)
  const effectiveAutopilot = autopilot || aiTrustLevel === 'autonomous';

  // ── Approval gate ─────────────────────────────────────────────────────────────
  if (!effectiveAutopilot && APPROVAL_REQUIRED_TOOLS.has(step.toolName)) {
    appLog('[ExecutionLayer]', `Approval required for ${step.toolName}`);

    const approvalRequest: AgentApprovalRequest = {
      id: `approval_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      goalId: plan.goalId,
      projectId,
      toolName: step.toolName,
      args: step.args,
      reasoning: plan.reasoning,
      requestedAt: Date.now(),
      plan,
    };

    // Notify the store so the UI can show an approve/reject prompt
    eventBus.emit('agent:approval_required', { approvalRequest }, projectId);

    // Also push to Telegram as inline keyboard — fire-and-forget, no blocking
    tauriAdapter.invoke('telegram:sendApprovalRequest', {
      approvalId: approvalRequest.id,
      toolName: step.toolName,
      reasoning: plan.reasoning.slice(0, 200),
      projectName: (step.args as any)?.projectName || projectId,
    }).catch(() => { /* Telegram may not be configured — non-fatal */ });

    return {
      success: false,
      content: `Approval required for ${step.toolName}: ${plan.reasoning}`,
      metadata: { requiresApproval: true, approvalId: approvalRequest.id },
    };
  }

  return _executeStep(plan, projectId);
}

/**
 * Execute a previously-approved plan (bypasses approval gate, not rate limit).
 */
export async function executeApprovedAction(
  plan: AgentPlan,
  projectId: string
): Promise<StepResultData> {
  if (plan.steps.length === 0) {
    return { success: false, content: 'No steps to execute' };
  }

  // Still check daily limit — approval doesn't bypass per-day cap
  const dailyCount = getDailyActionCount();
  const maxPerDay = getMaxPerDay();
  if (dailyCount >= maxPerDay) {
    return { success: false, content: `Daily action limit reached (${maxPerDay})` };
  }

  return _executeStep(plan, projectId);
}

// ── Internal executor ────────────────────────────────────────────────────────────

async function _executeStep(plan: AgentPlan, projectId: string): Promise<StepResultData> {
  const step = plan.steps[0];
  step.status = 'running';
  lastExecutionTime = Date.now();
  // A real execution attempt is happening now — count it against the session guard
  // here (not at queue time) so blocked/pending-approval actions never inflate it.
  sessionActionCount++;
  // Daily count is incremented only for real writes — not for skipped/blocked results

  try {
    const result = await toolExecutor.execute(
      {
        id: step.id,
        name: step.toolName,
        args: step.args,
      },
      {
        lastCreatedProjectId: projectId,
        aiSource: 'autonomous_agent',
      }
    );

    const isSkipped = result.metadata?.skipped === true;
    // A tool handler can return an error WITHOUT throwing (e.g. update_risk with a
    // missing id returns `{ content: 'Error: id is required.' }`). Those must NOT be
    // recorded as successful actions — that made the action log lie ("success" rows
    // whose summary read "Error: …"). Detect failure from an explicit isError flag
    // or the handlers' consistent "Error:/Failed" content convention.
    const isError = result.metadata?.isError === true || isErrorContent(result.content);
    const isFailure = isError && !isSkipped;

    if (!isSkipped) {
      // Real attempts count against the daily quota — successes AND handler-reported
      // failures (matching the thrown-error path below), so a repeatedly-failing action
      // can't retry every cycle unbounded. Only intentional skips are free.
      incrementDailyActionCount();
    }

    step.status = isFailure ? 'failed' : 'completed';
    step.result = {
      // skipped = success:false so the reportingLayer can classify it as 'skipped'
      // rather than 'success'; a handler-reported error = failed (not success).
      success: !isSkipped && !isFailure,
      content: result.content || 'Action completed',
      metadata: result.metadata,
    };

    appLog('[ExecutionLayer]', `Executed ${step.toolName}: ${isSkipped ? 'skipped' : isFailure ? 'failed' : 'success'}`);
    return step.result;
  } catch (err) {
    incrementDailyActionCount(); // failures do count
    step.status = 'failed';
    step.result = {
      success: false,
      content: `Execution failed: ${err instanceof Error ? err.message : String(err)}`,
    };

    appWarn('[ExecutionLayer]', `Failed to execute ${step.toolName}`, { error: String(err) });
    return step.result;
  }
}

// ── Daily Action Count Persistence ────────────────────────────────────────────

function getDailyActionCount(): number {
  try {
    const storedDate = localStorage.getItem(STORAGE_KEYS.dailyCountDate);
    const today = new Date().toISOString().split('T')[0];

    if (storedDate !== today) {
      localStorage.setItem(STORAGE_KEYS.dailyCountDate, today);
      localStorage.setItem(STORAGE_KEYS.dailyCount, '0');
      return 0;
    }

    return parseInt(localStorage.getItem(STORAGE_KEYS.dailyCount) || '0', 10);
  } catch {
    return 0;
  }
}

function incrementDailyActionCount(): void {
  try {
    const current = getDailyActionCount();
    localStorage.setItem(STORAGE_KEYS.dailyCount, String(current + 1));
  } catch {
    // Non-critical
  }
}

export function resetSessionCount(): void {
  sessionActionCount = 0;
}

export function getCurrentDailyActionCount(): number {
  return getDailyActionCount();
}

export function getCurrentSessionActionCount(): number {
  return sessionActionCount;
}

export function getEffectiveRateLimits(): { minIntervalMs: number; maxPerDay: number; actionsPerHour: number } {
  const minIntervalMs = getMinIntervalMs();
  const maxPerDay = getMaxPerDay();
  const actionsPerHour = Math.floor(3_600_000 / minIntervalMs);
  return { minIntervalMs, maxPerDay, actionsPerHour };
}

/**
 * Returns the timestamp of the last successful execution.
 * Used by AutonomousAgent to short-circuit the planning AI call when rate-limited.
 */
export function getLastExecutionTime(): number {
  return lastExecutionTime;
}

/**
 * Returns true when the rate limit window is open — i.e., we CAN execute right now.
 */
export function canExecuteNow(): boolean {
  const now = Date.now();
  if (now - lastExecutionTime < getMinIntervalMs()) return false;
  if (getDailyActionCount() >= getMaxPerDay()) return false;
  return true;
}
