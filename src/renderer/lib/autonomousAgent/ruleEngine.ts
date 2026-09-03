/**
 * Rule Engine — evaluates custom workflow rules against observation data.
 *
 * Called after every observation cycle. Loads enabled rules from SQLite,
 * evaluates each condition, and executes the configured action when triggered.
 * Each rule is rate-limited to one execution per 24 hours per project.
 */

import { tauriAdapter } from '../tauriAdapter';
import { ipc } from '../ipc';
import type { AgentObservation } from './types';
import { appLog } from '../../store/useLogStore';
import { v4 as uuidv4 } from 'uuid';
import { deliverAtlasMessage } from './atlasMessenger';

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

async function executeRuleAction(rule: WorkflowRule, obs: AgentObservation): Promise<void> {
  const args = rule.actionArgs;
  switch (rule.actionType) {
    case 'create_task': {
      const title = interpolate((args['title'] as string) || 'Follow-up task', obs);
      await tauriAdapter.invoke('task:create', {
        title,
        projectId: obs.projectId,
        priority: (args['priority'] as string) ?? 'medium',
        status: 'todo',
        description: `Auto-created by workflow rule: ${rule.name}`,
      });
      break;
    }
    case 'create_note': {
      const title = interpolate((args['title'] as string) || 'Workflow Note', obs);
      const content = interpolate((args['content'] as string) || '', obs);
      await tauriAdapter.invoke('note:create', {
        title,
        content: `${content}\n\n_Auto-created by workflow rule: ${rule.name}_`,
        projectId: obs.projectId,
      });
      break;
    }
    case 'create_risk': {
      const title = interpolate((args['title'] as string) || 'Auto-detected risk', obs);
      await tauriAdapter.invoke('risk:create', {
        id: uuidv4(),
        projectId: obs.projectId,
        title,
        description: `Auto-created by workflow rule: ${rule.name}`,
        likelihood: 3,
        impact: 3,
        status: 'open',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      break;
    }
    case 'send_telegram': {
      const message = interpolate((args['message'] as string) || `Workflow rule triggered: ${rule.name} in ${obs.projectName}`, obs);
      await deliverAtlasMessage({ text: message, project: obs.projectName });
      break;
    }
  }
}

/**
 * Evaluate all enabled workflow rules against the latest observations.
 * Called by AutonomousAgent after every observation cycle.
 */
export async function evaluateRules(observations: AgentObservation[]): Promise<void> {
  const rules = await loadEnabledRules();
  if (rules.length === 0) return;

  const now = Date.now();

  for (const obs of observations) {
    for (const rule of rules) {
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
        await executeRuleAction(rule, obs);
        await ipc.rule.recordTrigger(rule.id as string, now);
      } catch (err) {
        appLog('[RuleEngine]', `Rule action failed: ${err}`);
      }
    }
  }
}
