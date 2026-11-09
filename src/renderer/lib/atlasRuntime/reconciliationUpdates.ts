/**
 * Existing-record UPDATE proposals for a Notebook-to-project reconciliation.
 *
 * The owner's request ("Uppfærðu verkefnið með þeim nýju upplýsingum … nýjum
 * skjölum") covers BOTH kinds of change: a record the documents add, and a row
 * that is now wrong. The create-only proposal could only describe the first, so
 * the second was narrated and then forgotten.
 *
 * This module is the DETERMINISTIC half. It:
 *   • resolves the exact existing task (never guesses; ambiguous/unknown refuse);
 *   • accepts only the fields the existing `update_task` handler writes;
 *   • validates status/priority/date/dependency vocabulary against the ONE
 *     register vocabulary (never coerces an unknown value);
 *   • refuses to treat "the document says it is done" as permission to mark a
 *     task done;
 *   • records the original value and a source-evidence requirement.
 *
 * It is PURE: no IPC, no model, no store. The caller supplies the project's
 * tasks and contacts it already read. The apply path still calls the ONE
 * `update_task` handler, which re-resolves the row and re-checks lifecycle /
 * authority / read-back. Nothing here writes.
 */

import { resolveWriteTarget } from '../targetResolution';
import { TASK_STATUSES, TASK_STATUS_ALIASES, TERMINAL_STATUSES } from '../taskStatus';
import { TASK_PRIORITIES } from '../registerStatus';

/** The fields the existing `update_task` handler writes. `projectId` never. */
export const TASK_UPDATE_PROPOSAL_FIELDS = [
  'title',
  'status',
  'priority',
  'assignee',
  'dueDate',
  'startDate',
  'description',
  'dependencies',
  'tags',
  'estimatedHours',
] as const;

export type TaskUpdateProposalField = (typeof TASK_UPDATE_PROPOSAL_FIELDS)[number];

export interface TaskUpdateEvidenceInput {
  documentId?: unknown;
  documentName?: unknown;
  excerpt?: unknown;
  sourceClass?: unknown;
}

export interface TaskUpdateRawInput {
  targetId?: unknown;
  targetName?: unknown;
  title?: unknown;
  changes?: unknown;
  evidence?: unknown;
}

export interface ResolvedTaskUpdateProposal {
  /** True only when the item can be applied as-is. */
  ok: boolean;
  title: string;
  targetId?: string;
  targetName?: string;
  payload: Record<string, unknown>;
  currentValues: Record<string, unknown>;
  baseUpdatedAt?: number;
  evidence: Array<{
    documentId?: string;
    documentName?: string;
    excerpt?: string;
    sourceClass: 'authoritative' | 'conflicting' | 'unverified';
  }>;
  problems: string[];
}

function text(value: unknown, max = 400): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

function normaliseName(value: unknown): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** The exact canonical task status, or `null` for a value the register cannot hold. */
export function resolveTaskStatus(raw: unknown): string | null {
  const value = text(raw, 60).toLowerCase();
  if (!value) return null;
  const canonical = value.replace(/[\s_]+/g, '-');
  if ((TASK_STATUSES as readonly string[]).includes(canonical)) return canonical;
  const aliasKey = value.replace(/_+/g, ' ');
  return TASK_STATUS_ALIASES[aliasKey] ?? null;
}

export function isTerminalTaskStatus(value: unknown): boolean {
  return TERMINAL_STATUSES.has(String(value ?? '').trim().toLowerCase());
}

/**
 * A strict date for a proposal. A model may supply an ISO day or an epoch;
 * anything else is refused rather than handed to a natural-language parser that
 * could invent a different day.
 */
function resolveProposalDate(raw: unknown): string | number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const value = text(raw, 40);
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const ms = Date.parse(`${value}T00:00:00Z`);
    return Number.isFinite(ms) ? value : null;
  }
  return null;
}

function stringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const out = value
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim());
  return out;
}

function contactNameMatches(name: string, contacts: readonly any[]): number {
  const target = normaliseName(name);
  if (!target) return 0;
  return contacts.filter((c) => normaliseName(c?.name) === target).length;
}

/**
 * Resolve one model-supplied update against the project's real rows.
 *
 * `tasks` is the project-scoped list the caller already read. `contacts` is the
 * optional contact list used ONLY to detect an ambiguous owner; a failed read
 * must be passed as `undefined`, never as an empty list that would claim the
 * person is unknown.
 */
export function resolveTaskUpdateProposal(
  raw: TaskUpdateRawInput,
  opts: {
    tasks: readonly any[];
    contacts?: readonly any[];
    projectId?: string;
  }
): ResolvedTaskUpdateProposal {
  const problems: string[] = [];
  const changesRaw = raw?.changes;
  const changes: Record<string, unknown> =
    changesRaw && typeof changesRaw === 'object' && !Array.isArray(changesRaw)
      ? { ...(changesRaw as Record<string, unknown>) }
      : {};
  if (Object.keys(changes).length === 0) {
    problems.push('No fields were proposed for this update.');
  }

  // ── Resolve the EXISTING row ─────────────────────────────────────────────
  const selector =
    text(raw?.targetId, 120) || text(raw?.targetName, 200) || text(raw?.title, 200);
  if (!selector) {
    problems.push('The task to update was not named, so no existing row could be identified.');
  }
  let target: any | undefined;
  if (selector) {
    const resolution = resolveWriteTarget([...opts.tasks], selector, (t: any) => String(t?.title ?? ''), 'task');
    if (resolution.kind === 'resolved') {
      target = resolution.entity;
    } else if (resolution.kind === 'ambiguous') {
      problems.push(
        `More than one task matches "${selector}", so the update was not bound to a row. ` +
          'Name the exact task.'
      );
    } else {
      problems.push(`No task matches "${selector}", so the update was not bound to a row.`);
    }
  }

  // ── Validate only the fields the handler writes ─────────────────────────
  const payload: Record<string, unknown> = {};
  const currentValues: Record<string, unknown> = {};
  const evidenceRaw = Array.isArray(raw?.evidence) ? raw.evidence : [];
  const evidence = evidenceRaw
    .map((entry: any) => {
      if (!entry || typeof entry !== 'object') return null;
      const sourceClass =
        entry.sourceClass === 'authoritative' || entry.sourceClass === 'conflicting'
          ? entry.sourceClass
          : 'unverified';
      const documentId = text(entry.documentId, 120) || undefined;
      const documentName = text(entry.documentName, 200) || undefined;
      const excerpt = text(entry.excerpt, 300) || undefined;
      if (!documentId && !documentName && !excerpt) return null;
      return { documentId, documentName, excerpt, sourceClass } as const;
    })
    .filter((e): e is NonNullable<typeof e> => !!e);
  if (evidence.length === 0) {
    problems.push('This update carries no source document or supporting excerpt.');
  }
  if (evidence.some((e) => e.sourceClass === 'conflicting')) {
    problems.push('The sources for this update conflict, so no value was chosen.');
  }

  const elementOf = (field: TaskUpdateProposalField) =>
    target ? (target as Record<string, unknown>)[field] : undefined;

  for (const [key, value] of Object.entries(changes)) {
    if (!(TASK_UPDATE_PROPOSAL_FIELDS as readonly string[]).includes(key)) {
      problems.push(`"${key}" is not a task field this workflow can update.`);
      continue;
    }
    const field = key as TaskUpdateProposalField;
    if (value === undefined) continue;

    if (field === 'status') {
      const status = resolveTaskStatus(value);
      if (!status) {
        problems.push(`"${String(value)}" is not a task status (${TASK_STATUSES.join(', ')}).`);
        continue;
      }
      if (isTerminalTaskStatus(status)) {
        // The document DESCRIBING work as done is not the operator authorising
        // the completion. This is the central new safety rule for this pass.
        problems.push(
          `A task may not be marked "${status}" from a document statement. ` +
            'Completion needs a separate, explicit instruction naming the task.'
        );
        continue;
      }
      if (!evidence.some((e) => e.sourceClass === 'authoritative')) {
        problems.push('A status change needs authoritative source evidence.');
        continue;
      }
      payload.status = status;
    } else if (field === 'priority') {
      const priority = text(value, 30).toLowerCase();
      if (!(TASK_PRIORITIES as readonly string[]).includes(priority)) {
        problems.push(`"${String(value)}" is not a task priority (${TASK_PRIORITIES.join(', ')}).`);
        continue;
      }
      payload.priority = priority;
    } else if (field === 'dueDate' || field === 'startDate') {
      const date = resolveProposalDate(value);
      if (date === null) {
        problems.push(`"${String(value)}" is not an ISO date (YYYY-MM-DD) for ${field}.`);
        continue;
      }
      payload[field] = date;
    } else if (field === 'assignee') {
      const assignee = text(value, 200);
      if (opts.contacts) {
        const matches = contactNameMatches(assignee, opts.contacts);
        if (matches > 1) {
          problems.push(
            `"${assignee}" matches more than one contact, so the responsibility is ambiguous.`
          );
          continue;
        }
        if (matches === 0) {
          // A free-text owner is allowed (the register is free text), but the
          // review must not present an unknown name as established.
          payload.assignee = assignee;
          problems.push(`"${assignee}" is not a known project contact; the owner is unverified.`);
          continue;
        }
      }
      payload.assignee = assignee;
    } else if (field === 'tags' || field === 'dependencies') {
      const list = stringArray(value);
      if (!list) {
        problems.push(`${field} must be a list of strings.`);
        continue;
      }
      if (field === 'dependencies') {
        const self = String(target?.id ?? '');
        const ids = new Set(opts.tasks.map((t: any) => String(t?.id ?? '')));
        const bad = list.filter((id) => id === self || !ids.has(id));
        if (bad.length > 0) {
          problems.push(
            `Unknown or self dependencies: ${bad.join(', ')}. Dependencies must be tasks in this project.`
          );
          continue;
        }
      }
      payload[field] = list;
    } else if (field === 'estimatedHours') {
      const hours = typeof value === 'number' ? value : Number(text(value, 20));
      if (!Number.isFinite(hours) || hours < 0) {
        problems.push(`"${String(value)}" is not a valid hour estimate.`);
        continue;
      }
      payload[field] = hours;
    } else {
      // title, description
      const stringValue = text(value, 4000);
      if (field === 'title' && !stringValue) {
        problems.push('A task title cannot be empty.');
        continue;
      }
      payload[field] = stringValue;
    }
    currentValues[field] = elementOf(field);
  }

  if (Object.keys(payload).length === 0 && problems.length === 0) {
    problems.push('No recognised field was proposed for this update.');
  }

  const baseUpdatedAtRaw = target ? (target as any).updatedAt ?? (target as any).updated_at : undefined;
  const baseUpdatedAt = Number(baseUpdatedAtRaw);
  return {
    ok: problems.length === 0 && !!target && Object.keys(payload).length > 0,
    title: String(target?.title ?? raw?.targetName ?? raw?.title ?? 'task'),
    targetId: target ? String(target.id) : undefined,
    targetName: target ? String(target.title ?? '') : text(raw?.targetName, 200) || undefined,
    payload,
    currentValues,
    baseUpdatedAt: Number.isFinite(baseUpdatedAt) && baseUpdatedAt > 0 ? baseUpdatedAt : undefined,
    evidence,
    problems: Array.from(new Set(problems)),
  };
}

/** The exact arguments the ONE `update_task` handler receives. */
export function taskUpdateArgs(item: {
  targetId?: string;
  payload: Record<string, unknown>;
}): Record<string, unknown> {
  return { id: item.targetId, ...item.payload };
}

/**
 * A date-only field compares by the LOCAL calendar day the task means.
 *
 * A stored due date is the user's chosen local day (see `dateOnly.ts`), while a
 * reviewed proposal carries `YYYY-MM-DD`. Comparing raw epoch milliseconds
 * would call the same day different in any non-UTC timezone.
 */
function localDayKey(value: unknown): string | null {
  let date: Date;
  if (typeof value === 'number' && Number.isFinite(value)) {
    date = new Date(value);
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const [y, m, d] = trimmed.split('-').map(Number);
      date = new Date(y, m - 1, d);
    } else {
      date = new Date(trimmed);
    }
  } else {
    return null;
  }
  if (Number.isNaN(date.getTime())) return null;
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function sameList(a: unknown, b: unknown): boolean {
  const left = Array.isArray(a) ? a.map(String).sort() : [];
  const right = Array.isArray(b) ? b.map(String).sort() : [];
  return left.length === right.length && left.every((v, i) => v === right[i]);
}

/**
 * Did the write actually store every requested field? The handler reads the row
 * back; this compares the PERSISTED row against the reviewed change, so a
 * partial/ignored update is reported instead of claimed.
 */
export function verifyTaskUpdateApplied(
  payload: Record<string, unknown>,
  row: any
): { ok: boolean; mismatches: string[] } {
  const mismatches: string[] = [];
  for (const [field, wanted] of Object.entries(payload)) {
    if (wanted === undefined) continue;
    if (field === 'status') {
      if (normaliseName(row?.status) !== normaliseName(wanted)) mismatches.push('status');
    } else if (field === 'priority') {
      if (normaliseName(row?.priority) !== normaliseName(wanted)) mismatches.push('priority');
    } else if (field === 'dueDate' || field === 'startDate') {
      if (localDayKey(row?.[field]) !== localDayKey(wanted)) mismatches.push(field);
    } else if (field === 'tags' || field === 'dependencies') {
      if (!sameList(row?.[field], wanted)) mismatches.push(field);
    } else if (field === 'estimatedHours') {
      if (Number(row?.[field]) !== Number(wanted)) mismatches.push(field);
    } else if (normaliseName(row?.[field]) !== normaliseName(wanted)) {
      mismatches.push(field);
    }
  }
  return { ok: mismatches.length === 0, mismatches };
}

/**
 * Was the row changed after the plan was prepared? A stale plan must be
 * re-reviewed, not silently applied over somebody's edit.
 */
export function isTaskUpdateStale(
  baseUpdatedAt: number | undefined,
  row: any
): boolean {
  if (!baseUpdatedAt) return false;
  const current = Number((row as any)?.updatedAt ?? (row as any)?.updated_at ?? 0);
  return current > 0 && current !== baseUpdatedAt;
}
