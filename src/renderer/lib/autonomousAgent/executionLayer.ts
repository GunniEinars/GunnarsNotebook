/**
 * Execution Layer — Runs tool calls via toolExecutor
 *
 * Safety constraints:
 *   - Rate limiting derived from user settings (autonomousActionsPerHour, autonomousActionsPerDay)
 *   - Approval gates for high-impact writes
 *   - Sequential execution only (no parallel)
 */

import { toolExecutor, isWriteOperationName } from '../toolExecutor';
import { createSystemAuthority } from '../atlasRuntime/mutationAuthority';
import {
  approvalFingerprint,
  createHumanApprovalGrant,
  requiresBoundHumanApproval,
  requiresHumanApproval,
} from '../humanApproval';
import { eventBus } from '../eventBus';
import type { AgentPlan, AgentApprovalRequest, StepResultData } from './types';
import { APPROVAL_REQUIRED_TOOLS, STORAGE_KEYS } from './types';
import { appError, appLog, appWarn } from '../../store/useLogStore';
import { useAiSettingsStore } from '../../store/useAiSettingsStore';
import { tauriAdapter } from '../tauriAdapter';
import { wasApplied } from '../toolOutcome';
import { getCurrentPresence } from './presenceTracking';
import { deliverToChat } from './atlasMessenger';
import { isJarvisApprovalLive, reconcileJarvisApproval } from '../jarvis/approvalBridge';
import { isPlaybookApprovalLive, notifyPlaybookApproval } from '../playbooks/approvalBridge';
import {
  cancellationRefusal,
  type CancellationToken,
} from './cancellation';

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
 * A tool handler reported failure via its returned content (without throwing),
 * or refused to write at all.
 *
 * Delegates to the shared predicate so the action log and the chat confirmation
 * agree on what "it worked" means. This test used to be prefix-only, and was
 * therefore blind to the resolver's refusals — "No task matching …" starts with
 * an ordinary word — so every refused write was logged as a success.
 */
function isErrorContent(content: string, metadata?: Record<string, unknown>): boolean {
  return !wasApplied(content, metadata);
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
  isWithinCycle = false,
  cancellation?: CancellationToken
): Promise<StepResultData> {
  if (plan.steps.length === 0) {
    return { success: false, content: 'No steps to execute' };
  }

  if (cancellation?.isCancelled()) {
    const refusal = cancellationRefusal('action');
    return { success: false, content: refusal.content, metadata: refusal.metadata };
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
  //
  // toolExecutor.execute() now enforces this same check centrally, so this is
  // an early-exit nicety, not the only guard — but it used to be its OWN,
  // narrower copy (create_/update_/delete_/send_ only, missing
  // rename_/link_/unlink_/folder_*), so `folder_delete` from the autonomous
  // loop was never actually blocked by sandbox mode. Shared predicate now.
  //
  // Also fixed here: this branch's `success: false` result had no
  // `metadata.notApplied` and no "Nothing was changed." — `wasApplied()`'s
  // FAILURE_PREFIXES don't match "Sandbox mode: …" either, so a
  // sandbox-blocked autonomous action was being read by every wasApplied()
  // consumer as a SUCCESSFUL write.
  const { aiTrustLevel } = useAiSettingsStore.getState();
  if (aiTrustLevel === 'sandbox' && isWriteOperationName(step.toolName)) {
    appLog('[ExecutionLayer]', `SANDBOX: blocked "${step.toolName}" — switch to Supervised or Autonomous in Settings`);
    return {
      success: false,
      content: `Sandbox mode: "${step.toolName}" is a write operation and is blocked globally. Nothing was changed.`,
      metadata: { notApplied: true },
    };
  }
  // The per-project autopilot flag and the global "autonomous" trust level
  // bypass the LOW-STAKES register-creation card only. They never bypass the
  // human approval gate for a high-impact operation (delete / publication /
  // filesystem / calendar sync); `toolExecutor` enforces that gate itself, and
  // this condition makes the intent explicit so a future addition cannot slip
  // through here.
  const highImpact = requiresHumanApproval(step.toolName, step.args);
  const effectiveAutopilot = (autopilot || aiTrustLevel === 'autonomous') && !highImpact;

  // ── Approval gate ──────────────────────────────────────────────────────────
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

    // Notify the store so the UI can show an approve/reject prompt — this
    // feeds the dashboard's AutonomousAgentPanel regardless of presence, so
    // it's always the backup view even when the primary surface is chat.
    eventBus.emit('agent:approval_required', { approvalRequest }, projectId);

    // At the desk, ask inline in chat instead of reaching for Telegram the
    // user isn't looking at. Away (or nearby, same as any other alert), keep
    // the existing Telegram inline-keyboard prompt — fire-and-forget, no
    // blocking. Either way the SAME `pendingApprovals` entry resolves it.
    const projectName = (step.args as any)?.projectName || projectId;
    if (getCurrentPresence() === 'atDesk') {
      void deliverToChat(
        `Atlas wants to ${step.toolName.replace(/_/g, ' ')}: ${plan.reasoning}`,
        projectName,
        { approvalId: approvalRequest.id }
      );
    } else {
      tauriAdapter.invoke('telegram:sendApprovalRequest', {
        approvalId: approvalRequest.id,
        toolName: step.toolName,
        reasoning: plan.reasoning.slice(0, 200),
        projectName,
        projectId,
      }).then((sent) => {
        // `false` means no individually authorized operator could be bound, so
        // no Telegram card was delivered. The in-app card is still the authority;
        // record why nothing reached the phone instead of failing silently.
        if (sent === false) {
          appWarn(
            '[ExecutionLayer]',
            `Telegram approval ${approvalRequest.id} not delivered — no individually authorized operator is bound`
          );
        }
      }).catch(() => { /* Telegram may not be configured — non-fatal */ });
    }

    return {
      success: false,
      content: `Approval required for ${step.toolName}: ${plan.reasoning}`,
      metadata: { requiresApproval: true, approvalId: approvalRequest.id },
    };
  }

  // Recheck immediately before the write: an approval card may have been
  // displayed while stop/pause was pressed.
  if (cancellation?.isCancelled()) {
    const refusal = cancellationRefusal('action');
    return { success: false, content: refusal.content, metadata: refusal.metadata };
  }

  return _executeStep(plan, projectId, undefined, cancellation);
}

/**
 * Execute a previously-approved plan (bypasses approval gate, not rate limit).
 *
 * `approval` is present when the request came from the human-approval queue
 * (`ApprovalCard`). For a GATED tool it is mandatory and enforced here:
 *   - the plan must be exactly the tool and arguments the card showed;
 *   - the id must not already have been executed;
 *   - the call receives a one-shot `HumanApprovalGrant` bound to those args,
 *     which the executor consumes atomically before any handler runs.
 * A mismatch, changed arguments or a replayed approval returns a refusal and
 * changes nothing.
 */
export interface ApprovedActionBinding {
  approvalId: string;
  toolName: string;
  args: Record<string, unknown>;
  /**
   * The durable request's owner tag (`playbook:<executionId>` for a Playbook
   * card). A Playbook card is only executable while its in-memory run is still
   * paused on that exact approval; a stale card that survived a cancellation,
   * a rejection, a restart or a consumed approval must not write.
   */
  goalId?: string;
}

/**
 * Approval ids whose execution is in flight or has completed in this process.
 * A double click, two chat surfaces, or the same card action racing itself must
 * not execute one human approval twice. Released only when the execution did
 * NOT apply, so a genuine retry after a failure stays possible.
 */
const claimedApprovals = new Set<string>();

export async function executeApprovedAction(
  plan: AgentPlan,
  projectId: string,
  approval?: ApprovedActionBinding
): Promise<StepResultData> {
  if (plan.steps.length === 0) {
    return { success: false, content: 'No steps to execute' };
  }

  const step = plan.steps[0];

  // A Playbook approval is bound to a LIVE in-memory run. If the run is gone
  // (cancelled, rejected, restarted, already continued) the card is stale and
  // must not execute its write, whatever surface still holds it.
  if (approval?.goalId?.startsWith('playbook:') && !isPlaybookApprovalLive(approval.approvalId)) {
    return {
      success: false,
      content:
        'The Playbook run that raised this approval is no longer live, so this card cannot execute it. ' +
        'Nothing was changed.',
      metadata: { notApplied: true },
    };
  }

  // The JARVIS equivalent (M2). A card whose run is cancelled, failed, already
  // continued or restored-without-authority must not execute its write — even
  // if its queue row could not be deleted. The check is by approval id, so a
  // crafted `app_state` cannot point a live card at another run's action.
  if (approval?.goalId?.startsWith('jarvis:') && !(await isJarvisApprovalLive(approval.approvalId))) {
    return {
      success: false,
      content:
        'The JARVIS workflow that raised this approval is no longer waiting on it, so this card cannot execute. ' +
        'Nothing was changed.',
      metadata: { notApplied: true },
    };
  }

  // v3.79.36 — the ONE bound-approval predicate, shared with ApprovalCard.
  // A Playbook register create is in APPROVAL_REQUIRED_TOOLS, not the narrow
  // high-impact set; without this it would execute with no fingerprint check,
  // no replay guard and an editable card.
  const gated = requiresBoundHumanApproval(step.toolName, step.args);
  if (gated) {
    if (!approval || !approval.approvalId) {
      return {
        success: false,
        content:
          `"${step.toolName}" needs a human approval, and no approval was presented. Nothing was changed.`,
        metadata: { notApplied: true },
      };
    }
    if (approval.toolName !== step.toolName) {
      return {
        success: false,
        content:
          'The approval was for a different action than the one being executed. Nothing was changed.',
        metadata: { notApplied: true },
      };
    }
    if (
      approvalFingerprint(step.toolName, step.args) !==
      approvalFingerprint(approval.toolName, approval.args)
    ) {
      return {
        success: false,
        content:
          'The arguments changed after the approval was given, so it no longer covers this action. ' +
          'Ask again so the new action can be approved. Nothing was changed.',
        metadata: { notApplied: true },
      };
    }
    if (claimedApprovals.has(approval.approvalId)) {
      return {
        success: false,
        content: 'That approval has already been executed. Nothing was changed.',
        metadata: { notApplied: true },
      };
    }
    claimedApprovals.add(approval.approvalId);
  }

  const dailyCount = getDailyActionCount();
  const maxPerDay = getMaxPerDay();
  if (dailyCount >= maxPerDay) {
    if (gated && approval) claimedApprovals.delete(approval.approvalId);
    return { success: false, content: `Daily action limit reached (${maxPerDay})` };
  }

  const result = await _executeStep(plan, projectId, approval);
  // A gated execution that did not apply must not burn the one human approval:
  // the user is entitled to a retry after a transient failure. An applied one
  // stays claimed, so it can never run twice.
  if (gated && approval && !result.success) claimedApprovals.delete(approval.approvalId);
  // If this approval belongs to a durable JARVIS run, tell the engine the
  // outcome. This is notification only: the engine re-reads the persisted
  // publication and never executes the tool again, so a duplicate callback
  // cannot repeat the write.
  if (approval?.approvalId && result.success) {
    // M2 — durable execution evidence, written by the AUTHORITATIVE execution
    // path (not from editable app_state). A restored JARVIS run credits this
    // action only when this row's tool, argument fingerprint and result ids
    // match the action. `jarvis-action:` is written later by the engine after
    // its own verified read-back; either is sufficient, and both use the same
    // shape.
    if (approval.goalId?.startsWith('jarvis:')) {
      const jarvisRunId = approval.goalId.slice('jarvis:'.length);
      const metadata = (result.metadata ?? {}) as Record<string, any>;
      const payload = {
        runId: jarvisRunId,
        // The approval row is keyed by the approval itself; the run id + tool +
        // fingerprint bind it to exactly one action.
        tool: step.toolName,
        fingerprint: approvalFingerprint(step.toolName, step.args),
        ...(typeof metadata.createdId === 'string' ? { resultId: metadata.createdId } : {}),
        ...(typeof metadata.artifactId === 'string' ? { artifactId: metadata.artifactId } : {}),
        ...(typeof metadata.publicationId === 'string' ? { publicationId: metadata.publicationId } : {}),
        ...(typeof metadata.revisionId === 'string' ? { revisionId: metadata.revisionId } : {}),
        at: Date.now(),
      };
      tauriAdapter
        .invoke('agent_log_add', {
          entry: {
            id: `jarvis-exec:${approval.approvalId}`,
            timestamp: Date.now(),
            projectId: projectId ?? '',
            projectName: String((plan as any)?.projectName ?? ''),
            goalId: approval.goalId,
            toolName: step.toolName,
            argsSummary: JSON.stringify(payload),
            result: 'applied',
            resultSummary: String(result.content ?? '').slice(0, 500),
            relatedTaskId:
              typeof metadata.createdId === 'string' ? metadata.createdId : null,
            reasoning: 'JARVIS approved action executed through the human approval card.',
          },
        })
        .catch((e) =>
          appError('[Jarvis]', 'The approval execution record could not be written', {
            approvalId: approval.approvalId,
            error: String(e),
          })
        );
    }
    // A Playbook waiting on this durable card learns that its step applied.
    // Notification only: the engine verifies the live execution, step and
    // status before continuing, and a repeated callback finds no continuation.
    // Sent before the JARVIS reconciliation so a JARVIS-side failure cannot
    // strand an already-applied Playbook step.
    notifyPlaybookApproval(approval.approvalId, {
      status: 'applied',
      content: result.content,
      metadata: (result.metadata ?? {}) as Record<string, unknown>,
    });
    await reconcileJarvisApproval(approval.approvalId, {
      status: 'applied',
      content: result.content,
      metadata: (result.metadata ?? {}) as Record<string, unknown>,
    });
  }
  return result;
}

// ── Internal executor ────────────────────────────────────────────────────────────

async function _executeStep(
  plan: AgentPlan,
  projectId: string,
  approval?: ApprovedActionBinding,
  cancellation?: CancellationToken
): Promise<StepResultData> {
  const step = plan.steps[0];
  if (cancellation?.isCancelled()) {
    const refusal = cancellationRefusal('action');
    return { success: false, content: refusal.content, metadata: refusal.metadata };
  }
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
        // Stage 6 Phase 2 (B2): the working-set stamp must come from the project
        // THIS execution is managing, never the ambient chat project left by
        // `agentController.getContext`. The autonomous loop is not a chat
        // surface, so it fully isolates its temporary working set as well.
        executionProjectId: projectId,
        isolateWorkingSet: true,
        aiSource: 'autonomous_agent',
        // v3.79.23 2b-1 — the autonomous loop is a separately authorized
        // pathway: the user enabled the loop (and, when applicable, approved
        // this plan), so it declares its own bounded authority — scoped to the
        // project it manages and to THIS step's tool only. It is not a blanket
        // write permission: the central gate refuses any tool outside that
        // scope, and the lifecycle/approval/rate-limit gates still apply.
        // 3.79.30 (Phase 0) — a human-approved execution is authorised as
        // `approved-proposal` (the origin that already means "a person approved
        // this exact action") and is bound to the approved arguments, so it can
        // never be re-aimed. It carries the one-shot HumanApprovalGrant the
        // executor's high-impact gate consumes; without a matching grant the
        // gated call refuses and nothing runs. A non-gated approval (the loop's
        // create_* cards) keeps the autonomous subsystem authority unchanged.
        mutationAuthority: createSystemAuthority({
          subsystem: approval ? 'approved-proposal' : 'autonomous',
          projectId,
          tools: [step.toolName],
          ...(approval ? { oneShot: true, boundArgs: step.args } : {}),
        }),
        // The tool boundary rechecks this immediately before the handler runs.
        // A lease is held by the caller's cycle token, so a committed
        // transaction completes even if cancellation arrived mid-call.
        ...(cancellation ? { cancellation } : {}),
        ...(approval
          ? {
              humanApproval: createHumanApprovalGrant({
                approvalId: approval.approvalId,
                toolName: step.toolName,
                args: step.args,
              }),
            }
          : {}),
      }
    );

    const isSkipped = result.metadata?.skipped === true;
    // A tool handler can return an error WITHOUT throwing (e.g. update_risk with a
    // missing id returns `{ content: 'Error: id is required.' }`). Those must NOT be
    // recorded as successful actions — that made the action log lie ("success" rows
    // whose summary read "Error: …"). Detect failure from an explicit isError flag
    // or the handlers' consistent "Error:/Failed" content convention.
    const isError = isErrorContent(result.content, result.metadata);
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
