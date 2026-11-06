/**
 * BATCH TASK VALIDATION — the ONE gate between a proposed task batch and the
 * native transaction that persists it.
 *
 * Two producers feed it:
 *   • `direct`   — the user named the tasks in their own message. Every title,
 *                  owner and date must come from the user's words.
 *   • `approved` — the user reviewed and approved a proposal set. The content is
 *                  what they approved; it is validated for structure and for
 *                  owner ambiguity, but not re-bound to the confirming sentence.
 *
 * The rules that matter, and why:
 *   • A title the message does not contain is a model invention → blocked.
 *   • A due date the user did not write → blocked (a date is a canonical fact).
 *     An impossible calendar day (2026-02-31) is blocked in every mode.
 *   • An owner matching more than one project contact → blocked; choosing one of
 *     two real people is exactly the guess this app refuses.
 *   • A duplicate inside the batch → blocked. A duplicate of an EXISTING row is
 *     reported as `already_exists` and skipped, which is what makes a retry of
 *     the same request create nothing twice.
 *
 * Pure: no IPC, no model, no store. The caller supplies existing rows/contacts.
 */

import { TASK_PRIORITIES } from './registerStatus';
import { TASK_STATUSES } from './taskStatus';
import { resolveCommunicationDateCandidates } from './communications/dates';
import {
  endOfLocalDay,
  isRealIsoCalendarDate,
} from './atlasRuntime/taskRequestedFields';

export interface TaskBatchRawItem {
  title?: unknown;
  description?: unknown;
  assignee?: unknown;
  dueDate?: unknown;
  startDate?: unknown;
  priority?: unknown;
  status?: unknown;
  estimatedHours?: unknown;
}

export interface TaskBatchCanonicalItem {
  /** Index in the caller's array, so per-item reporting lines up. */
  index: number;
  title: string;
  description: string;
  assignee?: string;
  dueDate?: number;
  startDate?: number;
  priority: string;
  status: string;
  estimatedHours?: number;
}

export type TaskBatchBlockCode =
  | 'EMPTY_BATCH'
  | 'TOO_MANY'
  | 'NOT_A_LIST'
  | 'MISSING_TITLE'
  | 'TITLE_TOO_LONG'
  | 'TITLE_NOT_IN_REQUEST'
  | 'INVALID_DATE'
  | 'DATE_NOT_IN_REQUEST'
  | 'INVALID_PRIORITY'
  | 'INVALID_STATUS'
  | 'OWNER_AMBIGUOUS'
  | 'OWNER_NOT_IN_REQUEST'
  | 'DUPLICATE_IN_BATCH'
  | 'INVALID_HOURS';

export interface TaskBatchBlockedItem {
  index: number;
  title: string;
  code: TaskBatchBlockCode;
  message: string;
}

export interface TaskBatchDuplicate {
  index: number;
  title: string;
  existingId: string;
}

export interface TaskBatchValidation {
  /** True when at least one item is valid and may be persisted. */
  ok: boolean;
  items: TaskBatchCanonicalItem[];
  blocked: TaskBatchBlockedItem[];
  /** Items identical to an existing project task; skipped, never re-created. */
  duplicates: TaskBatchDuplicate[];
  /** Batch-level refusal (the whole input), not per item. */
  errors: TaskBatchBlockedItem[];
}

export interface TaskBatchContact {
  name?: string;
  isInternal?: boolean;
}

export interface TaskBatchExistingTask {
  id?: string;
  title?: string;
  assignee?: string | null;
  dueDate?: number | string | null;
}

export interface ValidateTaskBatchOptions {
  projectId: string;
  /** `direct` binds to the user's message; `approved` binds to the reviewed plan. */
  mode: 'direct' | 'approved';
  userMessage?: string;
  existingTasks?: readonly TaskBatchExistingTask[];
  contacts?: readonly TaskBatchContact[];
  now?: number;
}

export const TASK_BATCH_LIMIT = 25;
const MAX_TITLE = 200;
const MAX_DESCRIPTION = 4000;

function fold(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\s+/g, ' ');
}

/** Strip list markers and surrounding quote/backtick punctuation from a title. */
function cleanTitle(value: unknown): string {
  return String(value ?? '')
    .trim()
    .replace(/^\s*(?:\d{1,2}[.)]|[-*•])\s+/, '')
    .replace(/^[\s"'`«»]+|[\s"'`«»]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isoFromEpoch(ms: number): string | undefined {
  if (!Number.isFinite(ms)) return undefined;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return undefined;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function startOfLocalDay(iso: string): number | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return undefined;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 0, 0, 0, 0);
  if (
    date.getFullYear() !== Number(match[1]) ||
    date.getMonth() !== Number(match[2]) - 1 ||
    date.getDate() !== Number(match[3])
  ) {
    return undefined;
  }
  return date.getTime();
}

/**
 * Read a date argument into `{ iso, ms }`, or report it invalid.
 *
 * A string MUST be a real `yyyy-mm-dd` calendar day: `task_from_data` silently
 * turns an unparseable string into `None`, which is exactly how an impossible
 * date would disappear instead of being refused.
 */
function readDate(
  raw: unknown,
  kind: 'due' | 'start'
): { ok: true; iso: string; ms: number } | { ok: false } | { ok: 'absent' } {
  if (raw == null || raw === '') return { ok: 'absent' };
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return { ok: false };
    const iso = isoFromEpoch(raw);
    return iso ? { ok: true, iso, ms: raw } : { ok: false };
  }
  const text = String(raw).trim();
  const day = text.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !isRealIsoCalendarDate(day)) return { ok: false };
  const ms = kind === 'due' ? endOfLocalDay(day) : startOfLocalDay(day);
  return ms === undefined ? { ok: false } : { ok: true, iso: day, ms };
}

function userDates(message: string, now: number): Set<string> {
  const scan = resolveCommunicationDateCandidates(message, now);
  return new Set(
    scan.candidates
      .filter((candidate) => candidate.precision === 'day')
      .map((candidate) => candidate.iso)
  );
}

function userNamesPerson(message: string, value: string): boolean {
  const v = fold(value);
  if (!message.trim() || !v) return false;
  if (fold(message).includes(v)) return true;
  // A distinctive token is enough, the same rule `userNamedPerson` applies.
  const tokens = v.split(/\s+/).filter((t) => t.length >= 3);
  return tokens.some((t) => fold(message).includes(t));
}

/** Token matching for ambiguity: a bare first name must match a FIRST name. */
function ownerMatchesContact(owner: string, contactName: string): boolean {
  const ownerTokens = fold(owner).split(/\s+/).filter(Boolean);
  const contactTokens = fold(contactName).split(/\s+/).filter(Boolean);
  if (ownerTokens.length === 0 || contactTokens.length === 0) return false;
  if (ownerTokens.length === 1) {
    const token = ownerTokens[0];
    // "Jón" is a given name: it must not match "Anna JÓNsdóttir" merely because
    // the patronymic begins with it. A surname typed alone still matches when
    // it equals a contact token.
    return contactTokens[0].startsWith(token) || contactTokens.some((ct) => ct === token);
  }
  return ownerTokens.every((token) => contactTokens.some((ct) => ct.startsWith(token)));
}

export function ambiguousOwner(
  owner: string | undefined,
  contacts: readonly TaskBatchContact[] | undefined
): string[] {
  const value = String(owner ?? '').trim();
  if (!value || !contacts || contacts.length === 0) return [];
  const names = Array.from(
    new Set(
      contacts
        .map((c) => String(c?.name ?? '').trim())
        .filter((name) => name.length > 0 && ownerMatchesContact(value, name))
    )
  );
  return names.length > 1 ? names : [];
}

function duplicateKey(title: string, assignee: string | undefined, dueDate: number | undefined): string {
  const due = dueDate ? isoFromEpoch(dueDate) ?? '' : '';
  return `${fold(title)}|${fold(assignee ?? '')}|${due}`;
}

function existingDateIso(value: TaskBatchExistingTask['dueDate']): string {
  if (typeof value === 'number' && Number.isFinite(value)) return isoFromEpoch(value) ?? '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  return '';
}

function block(
  index: number,
  title: string,
  code: TaskBatchBlockCode,
  message: string
): TaskBatchBlockedItem {
  return { index, title, code, message };
}

/**
 * Validate a proposed task batch. Never throws; every refusal is returned with
 * the item it concerns so the caller can report per-task truth.
 */
export function validateTaskBatch(
  raw: unknown,
  options: ValidateTaskBatchOptions
): TaskBatchValidation {
  const now = options.now ?? Date.now();
  const empty: TaskBatchValidation = { ok: false, items: [], blocked: [], duplicates: [], errors: [] };

  if (!Array.isArray(raw)) {
    return { ...empty, errors: [block(-1, '', 'NOT_A_LIST', 'tasks must be an array')] };
  }
  if (raw.length === 0) {
    return { ...empty, errors: [block(-1, '', 'EMPTY_BATCH', 'the batch contains no tasks')] };
  }
  if (raw.length > TASK_BATCH_LIMIT) {
    return {
      ...empty,
      errors: [block(-1, '', 'TOO_MANY', `a task batch is limited to ${TASK_BATCH_LIMIT} tasks`)],
    };
  }

  const items: TaskBatchCanonicalItem[] = [];
  const blocked: TaskBatchBlockedItem[] = [];
  const duplicates: TaskBatchDuplicate[] = [];
  const seen = new Map<string, number>();
  const existing = new Map<string, string>();
  for (const row of options.existingTasks ?? []) {
    const id = String(row?.id ?? '').trim();
    if (!id) continue;
    const canonical = `${fold(row?.title)}|${fold(row?.assignee ?? '')}|${existingDateIso(row?.dueDate)}`;
    existing.set(canonical, id);
  }
  const allowedDates = options.mode === 'direct' ? userDates(String(options.userMessage ?? ''), now) : null;

  raw.forEach((value, index) => {
    const row = (value ?? {}) as TaskBatchRawItem;
    const title = cleanTitle(row.title);
    if (!title) {
      blocked.push(block(index, '', 'MISSING_TITLE', 'the task has no title'));
      return;
    }
    if (title.length > MAX_TITLE) {
      blocked.push(block(index, title.slice(0, 60), 'TITLE_TOO_LONG', `the title exceeds ${MAX_TITLE} characters`));
      return;
    }
    if (
      options.mode === 'direct' &&
      !fold(String(options.userMessage ?? '')).includes(fold(title))
    ) {
      blocked.push(
        block(index, title, 'TITLE_NOT_IN_REQUEST', 'this task is not in your request, so it was not created')
      );
      return;
    }

    const description = String(row.description ?? '').slice(0, MAX_DESCRIPTION);

    const assigneeRaw = String(row.assignee ?? '').trim();
    const assignee = assigneeRaw || undefined;
    if (assignee) {
      const matches = ambiguousOwner(assignee, options.contacts);
      if (matches.length > 1) {
        blocked.push(
          block(
            index,
            title,
            'OWNER_AMBIGUOUS',
            `the owner "${assignee}" matches more than one contact: ${matches.join(', ')}`
          )
        );
        return;
      }
      if (options.mode === 'direct' && !userNamesPerson(String(options.userMessage ?? ''), assignee)) {
        blocked.push(
          block(index, title, 'OWNER_NOT_IN_REQUEST', `the owner "${assignee}" is not in your request`)
        );
        return;
      }
    }

    const due = readDate(row.dueDate, 'due');
    if (due.ok === false) {
      blocked.push(block(index, title, 'INVALID_DATE', 'the due date is not a real calendar day'));
      return;
    }
    const start = readDate(row.startDate, 'start');
    if (start.ok === false) {
      blocked.push(block(index, title, 'INVALID_DATE', 'the start date is not a real calendar day'));
      return;
    }
    if (allowedDates && due.ok === true && !allowedDates.has(due.iso)) {
      blocked.push(block(index, title, 'DATE_NOT_IN_REQUEST', `the due date ${due.iso} is not in your request`));
      return;
    }
    if (allowedDates && start.ok === true && !allowedDates.has(start.iso)) {
      blocked.push(block(index, title, 'DATE_NOT_IN_REQUEST', `the start date ${start.iso} is not in your request`));
      return;
    }

    const priorityRaw = String(row.priority ?? '').trim().toLowerCase();
    const priority = priorityRaw || 'medium';
    if (!(TASK_PRIORITIES as readonly string[]).includes(priority)) {
      blocked.push(
        block(index, title, 'INVALID_PRIORITY', `"${priority}" is not one of ${TASK_PRIORITIES.join(', ')}`)
      );
      return;
    }

    const statusRaw = String(row.status ?? '').trim().toLowerCase();
    const status = statusRaw || 'todo';
    if (!(TASK_STATUSES as readonly string[]).includes(status)) {
      blocked.push(
        block(index, title, 'INVALID_STATUS', `"${row.status}" is not one of ${TASK_STATUSES.join(', ')}`)
      );
      return;
    }

    let estimatedHours: number | undefined;
    if (row.estimatedHours !== undefined && row.estimatedHours !== null && row.estimatedHours !== '') {
      const n = Number(row.estimatedHours);
      if (!Number.isFinite(n) || n < 0 || n > 100_000) {
        blocked.push(block(index, title, 'INVALID_HOURS', 'the estimated hours are not a valid number'));
        return;
      }
      estimatedHours = n;
    }

    const dueMs = due.ok === true ? due.ms : undefined;
    const startMs = start.ok === true ? start.ms : undefined;
    const key = duplicateKey(title, assignee, dueMs);

    if (seen.has(key)) {
      blocked.push(
        block(index, title, 'DUPLICATE_IN_BATCH', `duplicates item ${(seen.get(key) as number) + 1} in this batch`)
      );
      return;
    }
    seen.set(key, index);

    const existingId = existing.get(key);
    if (existingId) {
      duplicates.push({ index, title, existingId });
      return;
    }

    items.push({
      index,
      title,
      description,
      ...(assignee ? { assignee } : {}),
      ...(dueMs !== undefined ? { dueDate: dueMs } : {}),
      ...(startMs !== undefined ? { startDate: startMs } : {}),
      priority,
      status,
      ...(estimatedHours !== undefined ? { estimatedHours } : {}),
    });
  });

  return { ok: items.length > 0, items, blocked, duplicates, errors: [] };
}

/** Human, truthful one-liner for a blocked item. */
export function describeBlockedItem(item: TaskBatchBlockedItem): string {
  const name = item.title ? `"${item.title}"` : `item ${item.index + 1}`;
  return `${name}: ${item.message}`;
}
