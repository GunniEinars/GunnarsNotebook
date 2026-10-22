/**
 * Rule Engine — evaluates custom workflow rules against observation data.
 *
 * Called after every observation cycle. Loads enabled rules from SQLite,
 * evaluates each condition, and executes the configured action when triggered.
 * Each rule is rate-limited to one execution per 24 hours per project.
 */

import { ipc } from '../ipc';
import type { AgentObservation } from './types';
import { appLog, appWarn } from '../../store/useLogStore';
import { toolExecutor } from '../toolExecutor';
import { createSystemAuthority } from '../atlasRuntime/mutationAuthority';
import { wasApplied } from '../toolOutcome';
import type { CancellationToken } from './cancellation';

// ── Types ────────────────────────────────────────────────────────────────────

export type ConditionType =
  | 'task_overdue'
  | 'rfi_overdue'
  | 'budget_overrun'
  | 'submittal_overdue'
  | 'risk_critical';

export type ActionType =
  | 'create_task'
  | 'create_risk'
  | 'create_note'
  | 'send_telegram';

export interface WorkflowRule {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  projectId: string | null; // null = all projects
  conditionType: ConditionType;
  conditionThreshold: number;
  actionType: ActionType;
  actionArgs: Record<string, unknown>;
  lastTriggered: number | null;
  triggerCount: number;
  createdAt: number;
}

// ── Built-in templates ────────────────────────────────────────────────────────

export const RULE_TEMPLATES: Omit<WorkflowRule, 'id' | 'lastTriggered' | 'triggerCount' | 'createdAt'>[] = [
  {
    name: 'Chase overdue RFIs',
    description: 'Creates a follow-up task when an RFI has no response for more than 14 days.',
    enabled: false,
    projectId: null,
    conditionType: 'rfi_overdue',
    conditionThreshold: 14,
    actionType: 'create_task',
    actionArgs: { title: 'Follow up on overdue RFI', priority: 'high' },
  },
  {
    name: 'Escalate late submittals',
    description: 'Creates a chase task when a submittal is overdue for review by more than 7 days.',
    enabled: false,
    projectId: null,
    conditionType: 'submittal_overdue',
    conditionThreshold: 7,
    actionType: 'create_task',
    actionArgs: { title: 'Chase submittal review', priority: 'medium' },
  },
  {
    name: 'Flag budget overruns',
    description: 'Sends a Telegram alert when budget overrun exceeds 15%.',
    enabled: false,
    projectId: null,
    conditionType: 'budget_overrun',
    conditionThreshold: 15,
    actionType: 'send_telegram',
    actionArgs: { message: 'Budget overrun detected: {{projectName}} is over budget by {{variancePercent}}%.' },
  },
  {
    name: 'Critical risk alert',
    description: 'Sends a Telegram alert when a risk with score ≥ 20 is detected.',
    enabled: false,
    projectId: null,
    conditionType: 'risk_critical',
    conditionThreshold: 20,
    actionType: 'send_telegram',
    actionArgs: { message: 'Critical risk detected in {{projectName}}. Immediate attention required.' },
  },
  {
    name: 'Stalled project check',
    description: 'Creates a status note when a project has tasks overdue for more than 21 days.',
    enabled: false,
    projectId: null,
    conditionType: 'task_overdue',
    conditionThreshold: 21,
    actionType: 'create_note',
    actionArgs: { title: 'Project Status Review', content: 'Project has stalled tasks requiring attention.' },
  },
];

// ── Service ──────────────────────────────────────────────────────────────────

const RULE_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const ruleCooldowns = new Map<string, number>(); // `${ruleId}:${projectId}` → last triggered ms

async function loadEnabledRules(): Promise<WorkflowRule[]> {
  try {
    const raw = await ipc.rule.list<Array<Record<string, unknown>>>();
    if (!raw) return [];
    return raw
      .filter((r) => r['enabled'] === true)
      .map((r) => ({
        id: r['id'] as string,
        name: r['name'] as string,
        description: (r['description'] as string) ?? '',
        enabled: true,
        projectId: (r['projectId'] as string | null) ?? null,
        conditionType: r['conditionType'] as ConditionType,
        conditionThreshold: (r['conditionThreshold'] as number) ?? 7,
        actionType: r['actionType'] as ActionType,
        actionArgs: JSON.parse((r['actionArgs'] as string) || '{}'),
        lastTriggered: (r['lastTriggered'] as number | null) ?? null,
        triggerCount: (r['triggerCount'] as number) ?? 0,
        createdAt: (r['createdAt'] as number) ?? 0,
      }));
  } catch {
    return [];
  }
}

function evaluateCondition(rule: WorkflowRule, obs: AgentObservation): boolean {
  const t = rule.conditionThreshold;
  switch (rule.conditionType) {
    case 'task_overdue':
      return obs.overdueTasks.some((task) => (task.daysOverdue ?? 0) >= t);
    case 'rfi_overdue':
      return obs.rfiSummary.topOverdue.some((rfi) => rfi.daysOverdue >= t);
    case 'budget_overrun':
      return (obs.financeHealth?.variancePercent ?? 0) > t;
    case 'submittal_overdue':
      // t is the threshold in days — only fire if any submittal has been overdue longer than threshold
      // For a count-based threshold (e.g. t=1 → at least 1 overdue), use > t-1
      // For a days-based threshold the submittals would need daysOverdue in the summary; using count for now
      return (obs.submittalSummary?.overdueCount ?? 0) >= Math.max(1, t);
    case 'risk_critical':
      return (obs.riskSummary?.criticalCount ?? 0) > 0;
    default:
      return false;
  }
}

function interpolate(template: string, obs: AgentObservation): string {
  return template
    .replace(/\{\{projectName\}\}/g, obs.projectName)
    .replace(/\{\{variancePercent\}\}/g, String(Math.round(obs.financeHealth?.variancePercent ?? 0)));
}

/**
 * Convert a configured rule action into ONE tool call.
 *
 * The rule's own action configuration IS the user's intent. It is not a second
 * executor and it never touches Tauri directly: the action is carried out by
 * the SAME `toolExecutor` every chat/Telegram write uses, with a bounded,
 * project-scoped system authority. That means lifecycle, mutation authority,
 * approval policy, validation and read-back all apply, and a refusal is a
 * refusal rather than a direct row write.
 */
function ruleToolCall(rule: WorkflowRule, obs: AgentObservation): {
  name: string;
  args: Record<string, unknown>;
} | null {
  const args = rule.actionArgs;
  switch (rule.actionType) {
    case 'create_task': {
      const title = interpolate((args['title'] as string) || 'Follow-up task', obs);
      return {
        name: 'create_task',
        args: {
          title,
          projectId: obs.projectId,
          priority: (args['priority'] as string) ?? 'medium',
          status: 'todo',
          description: `Auto-created by workflow rule: ${rule.name}`,
        },
      };
    }
    case 'create_note': {
      const title = interpolate((args['title'] as string) || 'Workflow Note', obs);
      const content = interpolate((args['content'] as string) || '', obs);
      return {
        name: 'create_note',
        args: {
          title,
          content: `${content}\n\n_Auto-created by workflow rule: ${rule.name}_`,
          projectId: obs.projectId,
        },
      };
    }
    case 'create_risk': {
      const title = interpolate((args['title'] as string) || 'Auto-detected risk', obs);
      return {
        name: 'create_risk',
        args: {
          projectId: obs.projectId,
          title,
          description: `Auto-created by workflow rule: ${rule.name}`,
          likelihood: 3,
          impact: 3,
          status: 'open',
        },
      };
    }
    case 'send_telegram': {
      const message = interpolate(
        (args['message'] as string) ||
          `Workflow rule triggered: ${rule.name} in ${obs.projectName}`,
        obs,
      );
      return {
        name: 'send_telegram_message',
        args: { message, project: obs.projectName },
      };
    }
    default:
      return null;
  }
}

async function executeRuleAction(
  rule: WorkflowRule,
  obs: AgentObservation,
  cancellation?: CancellationToken,
): Promise<string> {
  const call = ruleToolCall(rule, obs);
  if (!call) return `Rule "${rule.name}" has an unsupported action type.`;
  if (!obs.projectId) return `Rule "${rule.name}" refused: the observation has no project.`;

  const result = await toolExecutor.execute(
    { id: `rule_${rule.id}_${Date.now()}`, name: call.name, args: call.args },
    {
      projectId: obs.projectId,
      executionProjectId: obs.projectId,
      isolateWorkingSet: true,
      aiSource: 'workflow_rule',
      // Bounded: exactly this project and exactly this tool. It is not a
      // blanket write permission, and the lifecycle/approval gates still run.
      mutationAuthority: createSystemAuthority({
        subsystem: 'workflow-rule',
        projectId: obs.projectId,
        tools: [call.name],
      }),
      ...(cancellation ? { cancellation } : {}),
    },
  );

  if (!wasApplied(result.content, result.metadata)) {
    return `Rule "${rule.name}" did not apply: ${result.content}`;
  }
  return `Rule "${rule.name}" applied: ${result.content}`;
}

/**
 * Evaluate all enabled workflow rules against the latest observations.
 * Called by AutonomousAgent after every observation cycle.
 */
export async function evaluateRules(
  observations: AgentObservation[],
  cancellation?: CancellationToken,
): Promise<void> {
  const rules = await loadEnabledRules();
  if (rules.length === 0) return;

  const now = Date.now();

  for (const obs of observations) {
    for (const rule of rules) {
      // A stop/pause must prevent every remaining rule action. The token is
      // rechecked per rule because a rule action may itself have awaited.
      if (cancellation?.isCancelled()) return;

      // Skip if rule is scoped to a different project
      if (rule.projectId && rule.projectId !== obs.projectId) continue;

      // Cooldown check (in-memory)
      const cooldownKey = `${rule.id}:${obs.projectId}`;
      const lastInMemory = ruleCooldowns.get(cooldownKey) ?? 0;
      if (now - lastInMemory < RULE_COOLDOWN_MS) continue;

      // Cooldown check (persisted — lastTriggered from DB)
      if (rule.lastTriggered && now - rule.lastTriggered < RULE_COOLDOWN_MS) continue;

      if (!evaluateCondition(rule, obs)) continue;

      appLog('[RuleEngine]', `Rule "${rule.name}" triggered for ${obs.projectName}`);
      ruleCooldowns.set(cooldownKey, now);

      try {
        const outcome = await executeRuleAction(rule, obs, cancellation);
        appLog('[RuleEngine]', outcome);
        await ipc.rule.recordTrigger(rule.id as string, now);
      } catch (err) {
        appWarn('[RuleEngine]', `Rule action failed: ${err}`);
      }
    }
  }
}
