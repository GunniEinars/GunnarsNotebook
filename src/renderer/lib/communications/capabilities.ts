/**
 * What Atlas is allowed to PROPOSE, and as which canonical tool call.
 *
 * The frozen authority rule this file exists to keep: **capability is code-owned,
 * never model-chosen.** The analysis model returns a semantic finding ("this
 * looks like an answer to an RFI") and picks a candidate row; it never names a
 * tool, never writes arguments, and never composes a date. The mapping from
 * finding → tool → frozen args lives here, in TypeScript, where it can be read,
 * reviewed and tested — exactly as `MISSION_ACTION_CAPABILITIES` does for the
 * Mission half of the same proposal subsystem.
 *
 * Scope is deliberately small (v1). Every entry is a tool the executor already
 * guards with `resolveRegisterTarget` / `diffUpdate` / `wasApplied`, and every one
 * of them is INTERNAL: this pass may read externally and propose internally, and
 * nothing here can send, reply, or touch the external account.
 */

import type { TaskPriority } from '@/shared/types';

export type CommunicationActionType =
  | 'mark_rfi_answered'
  | 'update_deliverable_date'
  | 'update_task_date'
  | 'update_task_status'
  | 'create_task'
  | 'create_risk';

export interface BuildProposalInput {
  projectId: string;
  /** The frozen row id from the validated candidate list. */
  entityId?: string;
  /** Resolved epoch ms (local midnight) for a date-bearing change. */
  dateMs?: number | null;
  /** The canonical status AFTER `resolveStatus` against the register vocabulary. */
  status?: string | null;
  /** `due` | `start` — which date field, when the register has two. */
  dateField?: 'due' | 'start' | null;
  title?: string;
  description?: string;
  /** The verbatim excerpt, for the proposal's own record. */
  evidence: string;
}

export interface CommunicationCapability {
  toolName: string;
  /** The proposal card's headline. Product wording, no architecture terms. */
  label: string;
  /**
   * Build the EXACT frozen arguments. Returns null when the finding lacks
   * something the action requires — a refusal, never a default.
   */
  build: (input: BuildProposalInput) => Record<string, unknown> | null;
}

/**
 * A risk's likelihood and impact are NOT model output.
 *
 * Asked for a score, a model produces a confident one, and a fabricated 5×5 puts
 * a `critical` risk on a live register that a PM then has to disprove. The
 * proposal is "this looks like a new risk"; the assessment is the PM's, and the
 * defaults below sit at the middle of the scale where they are visible as a
 * default rather than mistaken for analysis.
 */
const RISK_DEFAULT_LIKELIHOOD = 2;
const RISK_DEFAULT_IMPACT = 3;

export const COMMUNICATION_ACTION_CAPABILITIES: Record<CommunicationActionType, CommunicationCapability> = {
  mark_rfi_answered: {
    toolName: 'update_rfi',
    label: 'Mark the RFI as answered',
    build: ({ entityId, status }) =>
      // Only the status. The `response` field is a contractual record of what was
      // formally answered, and quoting an email into it is a claim the PM should
      // make deliberately, not something a proposal does on their behalf.
      entityId ? { id: entityId, status: status || 'answered' } : null,
  },
  update_deliverable_date: {
    toolName: 'update_deliverable',
    label: 'Move the deliverable’s planned date',
    build: ({ entityId, dateMs, dateField }) => {
      if (!entityId || typeof dateMs !== 'number' || dateMs <= 0) return null;
      return dateField === 'start' ? { id: entityId, plannedStart: dateMs } : { id: entityId, plannedDue: dateMs };
    },
  },
  update_task_date: {
    toolName: 'update_task',
    label: 'Move the task’s date',
    build: ({ entityId, dateMs, dateField }) => {
      if (!entityId || typeof dateMs !== 'number' || dateMs <= 0) return null;
      return dateField === 'start' ? { id: entityId, startDate: dateMs } : { id: entityId, dueDate: dateMs };
    },
  },
  update_task_status: {
    toolName: 'update_task',
    label: 'Change the task’s status',
    build: ({ entityId, status }) => (entityId && status ? { id: entityId, status } : null),
  },
  create_task: {
    toolName: 'create_task',
    build: ({ projectId, title, description, dateMs }) => {
      if (!projectId || !title || title.trim().length < 3) return null;
      return {
        projectId,
        title: title.trim(),
        description: description?.trim() || '',
        status: 'todo',
        priority: 'medium' as TaskPriority,
        ...(typeof dateMs === 'number' && dateMs > 0 ? { dueDate: dateMs } : {}),
      };
    },
    label: 'Create a follow-up task',
  },
  create_risk: {
    toolName: 'create_risk',
    build: ({ projectId, title, description }) => {
      if (!projectId || !title || title.trim().length < 3) return null;
      return {
        projectId,
        title: title.trim(),
        description: description?.trim() || '',
        category: 'general',
        likelihood: RISK_DEFAULT_LIKELIHOOD,
        impact: RISK_DEFAULT_IMPACT,
        status: 'open',
      };
    },
    label: 'Raise this as a risk',
  },
};

/**
 * The label for a proposal's semantic action type. ONE owner of proposal wording
 * for this producer — `describeProposal` reads it rather than keeping a second
 * map that would drift from this one.
 */
export const COMMUNICATION_ACTION_LABELS: Record<string, string> = Object.fromEntries(
  Object.entries(COMMUNICATION_ACTION_CAPABILITIES).map(([action, capability]) => [action, capability.label]),
);

export function isCommunicationActionType(value: string): value is CommunicationActionType {
  return Object.prototype.hasOwnProperty.call(COMMUNICATION_ACTION_CAPABILITIES, value);
}
