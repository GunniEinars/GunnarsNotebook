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
import { OWNER_PROVENANCE_PAYLOAD_KEYS } from './atlasRuntime/ownerProvenance';

export interface TaskBatchRawItem {
  title?: unknown;
  description?: unknown;
  assignee?: unknown;
  dueDate?: unknown;
  startDate?: unknown;
  priority?: unknown;
  status?: unknown;
  estimatedHours?: unknown;
  /**
   * Predecessor references to tasks that ALREADY exist, by canonical id. These
   * are validated against the project by the native batch transaction.
   */
  dependencies?: unknown;
  /**
   * Predecessor references WITHIN this batch: each token is a 1-based item
   * number (the numbering the review card shows) or another item's title.
   * The app resolves them to batch positions; the native transaction resolves
   * those positions to the ids it mints (2026-11-07).
   */
  dependsOn?: unknown;
  /** App-supplied 0-based positions, when the caller already resolved them. */
  dependencyIndexes?: unknown;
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
  /** Existing-task predecessor ids, validated by the native transaction. */
  dependencies?: string[];
  /** Resolved predecessor POSITIONS inside `TaskBatchValidation.items`. */
  dependencyIndexes?: number[];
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
  | 'INVALID_HOURS'
  | 'DEPENDENCY_UNKNOWN'
  | 'DEPENDENCY_SELF'
  | 'DEPENDENCY_UNAVAILABLE'
  | 'DEPENDENCY_CYCLE'
  | 'DEPENDENCY_INVALID';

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

export interface ResolvedDependencyTokens {
  /** 0-based RAW indexes this item names, deduped, in the order given. */
  targets: number[];
  /** Present when a token cannot be turned into ONE in-batch item. */
  problem?: { code: TaskBatchBlockCode; message: string };
}

/**
 * Resolve one item's dependency TOKENS against the plan it belongs to.
 *
 * Deliberately the ONE implementation of the numbering rule the review card
 * shows (`1.`, `2.`, …) and the title rule (`dependsOn: ["Pile design"]`). Both
 * `validateTaskBatch` and the reviewed-proposal binding use it, so a dependency
 * cannot mean one thing when the plan is displayed and another when it is
 * applied.
 *
 * Returns RAW indexes, never positions: the caller decides whether the target
 * was accepted, is still pending, or was already applied in an earlier approval.
 */
export function resolveDependencyTokenIndexes(
  raw: readonly TaskBatchRawItem[],
  index: number
): ResolvedDependencyTokens {
  const row = raw[index] ?? {};
  let tokens: unknown[] | null = null;
  if (row.dependsOn !== undefined && row.dependsOn !== null) {
    tokens = Array.isArray(row.dependsOn) ? (row.dependsOn as unknown[]) : [row.dependsOn];
  } else if (row.dependencyIndexes !== undefined && row.dependencyIndexes !== null) {
    const indexes = Array.isArray(row.dependencyIndexes)
      ? (row.dependencyIndexes as unknown[])
      : [row.dependencyIndexes];
    tokens = indexes.map((n) => Number(n) + 1);
  }
  if (tokens === null) return { targets: [] };

  const titleToRawIndexes = new Map<string, number[]>();
  raw.forEach((candidate, candidateIndex) => {
    const title = cleanTitle((candidate ?? {}).title);
    if (!title) return;
    const key = fold(title);
    const list = titleToRawIndexes.get(key) ?? [];
    list.push(candidateIndex);
    titleToRawIndexes.set(key, list);
  });

  const targets: number[] = [];
  for (const token of tokens) {
    let targetRaw: number | undefined;
    if (typeof token === 'number' && Number.isFinite(token)) {
      targetRaw = Math.trunc(token) - 1;
    } else if (typeof token === 'string' && /^\d+$/.test(token.trim())) {
      targetRaw = Number(token.trim()) - 1;
    } else if (typeof token === 'string') {
      const matches = titleToRawIndexes.get(fold(cleanTitle(token))) ?? [];
      if (matches.length === 1) targetRaw = matches[0];
      else if (matches.length > 1) {
        return {
          targets: [],
          problem: {
            code: 'DEPENDENCY_INVALID',
            message: `the dependency "${token}" matches more than one item`,
          },
        };
      }
    }
    if (
      targetRaw === undefined ||
      !Number.isSafeInteger(targetRaw) ||
      targetRaw < 0 ||
      targetRaw >= raw.length
    ) {
      return {
        targets: [],
        problem: {
          code: 'DEPENDENCY_UNKNOWN',
          message: `the dependency "${String(token)}" does not name another item in this plan`,
        },
      };
    }
    if (targetRaw === index) {
      return {
        targets: [],
        problem: { code: 'DEPENDENCY_SELF', message: 'a task cannot depend on itself' },
      };
    }
    if (!targets.includes(targetRaw)) targets.push(targetRaw);
  }
  return { targets };
}

/**
 * Bind a REVIEWED proposal's `dependsOn` tokens to canonical proposal item ids.
 *
 * This is resolved once, when the plan is recorded, against the FULL plan the
 * user is about to review — never later against whichever subset they happen to
 * approve. A subset approval ("create the first two") therefore cannot silently
 * re-aim `dependsOn: [1]` at a different task.
 */
export function bindProposalDependencies(
  raw: readonly TaskBatchRawItem[],
  itemIds: readonly string[]
): {
  refs: Array<string[] | undefined>;
  problems: Array<{ code: TaskBatchBlockCode; message: string } | undefined>;
} {
  const refs: Array<string[] | undefined> = raw.map(() => undefined);
  const problems: Array<{ code: TaskBatchBlockCode; message: string } | undefined> = raw.map(
    () => undefined
  );
  raw.forEach((_row, index) => {
    const resolved = resolveDependencyTokenIndexes(raw, index);
    if (resolved.problem) {
      problems[index] = resolved.problem;
      return;
    }
    if (resolved.targets.length === 0) return;
    const mapped = resolved.targets
      .map((target) => itemIds[target])
      .filter((id): id is string => typeof id === 'string' && id.length > 0);
    if (mapped.length !== resolved.targets.length) {
      problems[index] = {
        code: 'DEPENDENCY_UNKNOWN',
        message: 'a task it depends on is not part of this proposal',
      };
      return;
    }
    refs[index] = mapped;
  });
  return { refs, problems };
}

export interface ProposalApplyItem {
  itemId: string;
  title: string;
  payload: Record<string, unknown>;
  state?: string;
  appliedRef?: { id?: string };
}

export interface ProposalApplyDependencyPlan {
  /** The tasks to send to the ONE batch validator, in approval order. */
  rawTasks: TaskBatchRawItem[];
  /** Aligned with `rawTasks`: the proposal item each task came from. */
  itemIds: string[];
  /** Selected items that cannot be created yet, with the reason. */
  blocked: Array<{ itemId: string; title: string; code: TaskBatchBlockCode; message: string }>;
}

/**
 * Turn a reviewed proposal into the batch payload for exactly the selected
 * items. Already-applied predecessors become EXISTING ids; siblings in this
 * approval become positions in the batch; anything not approved blocks the
 * dependent rather than creating a task whose predecessor does not exist.
 */
export function planProposalTaskApply(
  items: readonly ProposalApplyItem[],
  selectedItemIds: readonly string[]
): ProposalApplyDependencyPlan {
  const byId = new Map(items.map((item) => [item.itemId, item]));
  const selected = new Set(selectedItemIds);

  // Canonical refs, with a lazy fallback for a proposal recorded BEFORE the
  // binding existed. The fallback resolves the raw tokens against the FULL
  // reviewed plan (never the subset), so a legacy set keeps its reviewed
  // meaning and is not silently stripped.
  const rawPayloads = items.map((item) => item.payload as TaskBatchRawItem);
  const canonicalRefs = new Map<
    string,
    { refs: string[]; problem?: { code: TaskBatchBlockCode; message: string } }
  >();
  items.forEach((item, position) => {
    if (Array.isArray(item.payload.dependsOnItemIds)) {
      canonicalRefs.set(item.itemId, {
        refs: (item.payload.dependsOnItemIds as unknown[]).filter(
          (v): v is string => typeof v === 'string' && v.length > 0
        ),
      });
      return;
    }
    if (item.payload.dependsOn === undefined && item.payload.dependencyIndexes === undefined) return;
    const resolved = resolveDependencyTokenIndexes(rawPayloads, position);
    if (resolved.problem) {
      canonicalRefs.set(item.itemId, { refs: [], problem: resolved.problem });
      return;
    }
    canonicalRefs.set(item.itemId, {
      refs: resolved.targets
        .map((target) => items[target]?.itemId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0),
    });
  });

  const edges = new Map<string, string[]>();
  const existingDeps = new Map<string, string[]>();
  const problems = new Map<string, { code: TaskBatchBlockCode; message: string }>();

  selectedItemIds.forEach((itemId) => {
    const item = byId.get(itemId);
    if (!item) {
      problems.set(itemId, {
        code: 'DEPENDENCY_UNKNOWN',
        message: 'that proposal item is not part of this proposal',
      });
      return;
    }
    const canonical = canonicalRefs.get(itemId);
    const refs = canonical?.refs ?? [];
    if (canonical?.problem) {
      problems.set(itemId, canonical.problem);
      return;
    }
    const storedProblem =
      typeof item.payload.dependencyProblem === 'string' && item.payload.dependencyProblem.trim()
        ? item.payload.dependencyProblem.trim()
        : '';
    if (storedProblem) {
      problems.set(itemId, { code: 'DEPENDENCY_INVALID', message: storedProblem });
      return;
    }
    for (const ref of refs) {
      const target = byId.get(ref);
      if (!target) {
        problems.set(itemId, {
          code: 'DEPENDENCY_UNKNOWN',
          message: 'a task it depends on is not part of this proposal',
        });
        return;
      }
      if (target.state === 'applied') {
        const id = String(target.appliedRef?.id ?? '').trim();
        if (!id) {
          problems.set(itemId, {
            code: 'DEPENDENCY_UNAVAILABLE',
            message: `the task it depends on ("${target.title}") has no confirmed id`,
          });
          return;
        }
        const list = existingDeps.get(itemId) ?? [];
        if (!list.includes(id)) list.push(id);
        existingDeps.set(itemId, list);
        continue;
      }
      if (selected.has(ref)) {
        const list = edges.get(itemId) ?? [];
        if (!list.includes(ref)) list.push(ref);
        edges.set(itemId, list);
        continue;
      }
      problems.set(itemId, {
        code: 'DEPENDENCY_UNAVAILABLE',
        message: `the task it depends on ("${target.title}") was not approved in this batch`,
      });
      return;
    }
  });

  // A dependency on a refused item is itself unavailable; repeat until stable.
  let changed = true;
  while (changed) {
    changed = false;
    for (const [itemId, targets] of edges) {
      if (problems.has(itemId)) continue;
      if (targets.some((target) => problems.has(target))) {
        const target = items.find((i) => targets.some((t) => t === i.itemId));
        problems.set(itemId, {
          code: 'DEPENDENCY_UNAVAILABLE',
          message: target
            ? `the task it depends on ("${target.title}") cannot be created in this batch`
            : 'a task it depends on cannot be created in this batch',
        });
        changed = true;
      }
    }
  }

  // A cycle is REFUSED, never broken. The record-time validation already
  // refuses one, so this is a defensive check on stored state.
  {
    const nodes = selectedItemIds.filter((id) => !problems.has(id));
    for (const start of nodes) {
      const stack = [...(edges.get(start) ?? [])];
      const seen = new Set<string>();
      while (stack.length > 0) {
        const node = stack.pop() as string;
        if (node === start) {
          problems.set(start, {
            code: 'DEPENDENCY_CYCLE',
            message: 'the plan contains a dependency cycle, so it was refused',
          });
          break;
        }
        if (seen.has(node)) continue;
        seen.add(node);
        stack.push(...(edges.get(node) ?? []));
      }
    }
  }

  const sendable = selectedItemIds.filter((id) => !problems.has(id) && byId.has(id));
  const positionById = new Map(sendable.map((id, position) => [id, position]));
  const rawTasks = sendable.map((itemId) => {
    const item = byId.get(itemId) as ProposalApplyItem;
    const payload: Record<string, unknown> = { ...item.payload };
    // `dependsOn`/`dependencyIndexes` are the MODEL's tokens. The canonical
    // binding above is the authority now; re-reading the tokens here would
    // resolve them against this subset and re-introduce the re-aim this helper
    // exists to prevent.
    delete payload.dependsOn;
    delete payload.dependencyIndexes;
    delete payload.dependsOnItemIds;
    delete payload.dependencyProblem;
    // Owner PROVENANCE is app-authored display metadata, not part of the
    // canonical row. The reviewed `assignee` is the only thing that persists.
    for (const key of OWNER_PROVENANCE_PAYLOAD_KEYS) delete payload[key];
    const targetPositions = (edges.get(itemId) ?? [])
      .map((target) => positionById.get(target))
      .filter((position): position is number => position !== undefined);
    const existing = existingDeps.get(itemId) ?? [];
    if (targetPositions.length > 0) payload.dependencyIndexes = targetPositions;
    if (existing.length > 0) payload.dependencies = existing;
    return payload as TaskBatchRawItem;
  });

  const blocked = selectedItemIds
    .filter((id) => problems.has(id))
    .map((itemId) => {
      const item = byId.get(itemId);
      const problem = problems.get(itemId) as { code: TaskBatchBlockCode; message: string };
      return {
        itemId,
        title: item?.title ?? 'task',
        code: problem.code,
        message: problem.message,
      };
    });

  return { rawTasks, itemIds: sendable, blocked };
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

  // ── Dependency resolution (Part C, 2026-11-07) ────────────────────────────
  //
  // `dependencies` are EXISTING task ids and pass through for the native batch
  // transaction to validate against the project. `dependsOn` names SIBLINGS by
  // the 1-based number the review card shows (or by title); it is resolved to a
  // position in `items` and then, in the native transaction, to the id that
  // transaction mints. An unresolved, unavailable or self predecessor BLOCKS the
  // dependent item — the relationship is never silently dropped.
  const rawList = raw as TaskBatchRawItem[];
  const acceptedByRawIndex = new Map<number, number>();
  items.forEach((item, position) => acceptedByRawIndex.set(item.index, position));

  const edges = new Map<number, number[]>();
  const dependencyProblems = new Map<number, TaskBatchBlockedItem>();

  items.forEach((item, position) => {
    const row = rawList[item.index] ?? {};
    const existingDeps = Array.isArray(row.dependencies)
      ? (row.dependencies as unknown[]).map((v) => String(v).trim()).filter(Boolean)
      : [];
    if (existingDeps.length > 0) item.dependencies = [...new Set(existingDeps)];

    const resolved = resolveDependencyTokenIndexes(rawList, item.index);
    if (resolved.problem) {
      dependencyProblems.set(
        position,
        block(item.index, item.title, resolved.problem.code, resolved.problem.message)
      );
      return;
    }
    const targets: number[] = [];
    for (const targetRaw of resolved.targets) {
      const targetPosition = acceptedByRawIndex.get(targetRaw);
      if (targetPosition === undefined) {
        dependencyProblems.set(
          position,
          block(
            item.index,
            item.title,
            'DEPENDENCY_UNAVAILABLE',
            `the task it depends on ("${cleanTitle(rawList[targetRaw]?.title)}") was not accepted`
          )
        );
        break;
      }
      if (!targets.includes(targetPosition)) targets.push(targetPosition);
    }
    if (!dependencyProblems.has(position) && targets.length > 0) edges.set(position, targets);
  });

  // A cycle is REFUSED, never broken to make the plan close.
  //
  // Iterative reachability: a node is IN a cycle exactly when it can reach
  // itself along the dependency edges. Deliberately NOT a recursive DFS —
  // `noSelfRecursiveHelpers.test.ts` fails on any helper that calls itself, and
  // the guard is right to be blunt. n ≤ 25, so the bounded walk is cheap.
  const cyclic = new Set<number>();
  {
    const nodes = items.map((_item, position) => position);
    for (const start of nodes) {
      const stack = [...(edges.get(start) ?? [])];
      const seen = new Set<number>();
      while (stack.length > 0) {
        const node = stack.pop() as number;
        if (node === start) {
          cyclic.add(start);
          break;
        }
        if (seen.has(node)) continue;
        seen.add(node);
        stack.push(...(edges.get(node) ?? []));
      }
    }
  }
  for (const position of cyclic) {
    const item = items[position];
    if (item) {
      dependencyProblems.set(
        position,
        block(item.index, item.title, 'DEPENDENCY_CYCLE', 'the plan contains a dependency cycle, so it was refused')
      );
    }
  }
  // A dependency on a refused predecessor is itself unavailable.
  let changed = true;
  while (changed) {
    changed = false;
    for (const [position, targets] of edges) {
      if (dependencyProblems.has(position)) continue;
      if (targets.some((t) => dependencyProblems.has(t))) {
        const item = items[position];
        if (item) {
          dependencyProblems.set(
            position,
            block(item.index, item.title, 'DEPENDENCY_UNAVAILABLE', 'a task it depends on was refused')
          );
          changed = true;
        }
      }
    }
  }

  const survivors: number[] = [];
  const remap = new Map<number, number>();
  items.forEach((_item, position) => {
    const problem = dependencyProblems.get(position);
    if (problem) {
      blocked.push(problem);
      return;
    }
    remap.set(position, survivors.length);
    survivors.push(position);
  });
  const finalItems: TaskBatchCanonicalItem[] = survivors.map((position) => {
    const item = items[position];
    const targets = edges.get(position) ?? [];
    const mapped = targets
      .map((t) => remap.get(t))
      .filter((t): t is number => t !== undefined);
    return mapped.length > 0 ? { ...item, dependencyIndexes: mapped } : item;
  });

  return { ok: finalItems.length > 0, items: finalItems, blocked, duplicates, errors: [] };
}

/** Human, truthful one-liner for a blocked item. */
export function describeBlockedItem(item: TaskBatchBlockedItem): string {
  const name = item.title ? `"${item.title}"` : `item ${item.index + 1}`;
  return `${name}: ${item.message}`;
}
