/**
 * Editing an existing meeting-minutes record (v3.79.30, Phase 1).
 *
 * The Rust `meeting_minutes_update` command replaces the whole `data` blob when
 * one is supplied. That is the wrong shape for "correct item 2.1.3": a model
 * asked to retype a forty-item fundargerð will drop an item, an attendee or a
 * decision, and the command will store the loss as a success.
 *
 * This module is the deterministic middle layer:
 *
 *   resolve the ONE record the user named   (refuse ambiguous / not found)
 *   patch ONLY the fields supplied          (never coerce, never default)
 *   report the before/after of every change (for the user and for read-back)
 *   refuse a substantial edit without an explicit confirmation
 *
 * It operates on the RAW stored blob, so a legacy record (`decisions` /
 * `actionItems` instead of `items`, plain-string attendees) stays readable and
 * editable without being silently rewritten into the canonical shape. Nothing
 * here touches IPC, a model or the store — every rule is unit-testable.
 */

import { minutesDay } from './meetingMinutesService';
import type { MeetingMinutes as MeetingMinutesRecord } from './bindings';

// ── Matching ─────────────────────────────────────────────────────────────────

const DASHES = /[\u2010-\u2015\u2212-]+/gu;

/** Case, whitespace runs and WHICH DASH was typed carry no meaning. */
export function normaliseMinutesText(value: unknown): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(DASHES, '-')
    .replace(/\s+/gu, ' ')
    .trim();
}

export type MinutesCandidate = Pick<
  MeetingMinutesRecord,
  'id' | 'title' | 'meetingTitle' | 'meetingNo' | 'meetingDate' | 'updatedAt' | 'projectId'
> & { data?: unknown };

export interface MinutesQuery {
  id?: string;
  /** A title / meeting title the user typed. */
  targetName?: string;
  /** `YYYY-MM-DD` (or a value `minutesDay` can normalise). */
  meetingDate?: string;
}

export type MinutesResolution =
  | { kind: 'resolved'; record: MinutesCandidate }
  | { kind: 'ambiguous'; candidates: MinutesCandidate[] }
  | { kind: 'not-found'; reason: string }
  | { kind: 'missing-reference'; reason: string };

function labelOf(record: MinutesCandidate): string {
  const title = String(record.title || record.meetingTitle || '').trim();
  const day = minutesDay(record as MeetingMinutesRecord);
  return `${title || '(untitled minutes)'}${day ? ` — ${day}` : ''}`;
}

export function minutesLabel(record: MinutesCandidate): string {
  return labelOf(record);
}

/**
 * Resolve the ONE minutes record a write addresses.
 *
 * A write never falls back to "the latest": that is a read convenience, and for
 * a write it is a guess about WHICH document is being changed. If the user
 * named only a date, the date must identify exactly one record in scope.
 */
export function resolveMinutesTarget(
  rows: readonly MinutesCandidate[],
  query: MinutesQuery
): MinutesResolution {
  const scope = rows.filter((r) => typeof r?.id === 'string' && r.id);
  const explicitId = String(query.id ?? '').trim();
  if (explicitId) {
    const hit = scope.find((r) => r.id === explicitId);
    return hit
      ? { kind: 'resolved', record: hit }
      : {
          kind: 'not-found',
          reason:
            `No meeting-minutes record with id ${explicitId} exists. It may have been deleted, or the id may ` +
            'belong to another register. Nothing was changed.',
        };
  }

  const wantedName = normaliseMinutesText(query.targetName);
  const wantedDay = normaliseMinutesText(query.meetingDate);
  if (!wantedName && !wantedDay) {
    return {
      kind: 'missing-reference',
      reason:
        'Name the meeting-minutes record to change — its id, its title, or its meeting date. ' +
        'I will not guess which document to edit. Nothing was changed.',
    };
  }

  const matches = scope.filter((record) => {
    if (wantedDay) {
      const day = normaliseMinutesText(minutesDay(record as MeetingMinutesRecord));
      if (day !== wantedDay) return false;
    }
    if (!wantedName) return true;
    const labels = [
      record.title,
      record.meetingTitle,
      [record.meetingTitle, record.meetingNo].filter(Boolean).join(' '),
      [record.title, record.meetingNo].filter(Boolean).join(' '),
    ]
      .map(normaliseMinutesText)
      .filter(Boolean);
    return labels.includes(wantedName);
  });

  if (matches.length === 1) return { kind: 'resolved', record: matches[0] };
  if (matches.length > 1) return { kind: 'ambiguous', candidates: matches };
  return {
    kind: 'not-found',
    reason:
      `No meeting-minutes record matches ${describeQuery(query)}. ` +
      'Use `list_meeting_minutes` to see the exact titles and dates. Nothing was changed.',
  };
}

function describeQuery(query: MinutesQuery): string {
  const parts: string[] = [];
  if (query.targetName) parts.push(`"${query.targetName}"`);
  if (query.meetingDate) parts.push(`dated ${query.meetingDate}`);
  return parts.join(' ') || 'the request';
}

export function ambiguousMinutesMessage(candidates: readonly MinutesCandidate[]): string {
  const listed = candidates
    .slice(0, 25)
    .map((r) => `- "${labelOf(r)}" (ID: ${r.id})`)
    .join('\n');
  return (
    `That matches ${candidates.length} meeting-minutes records — I will not choose between them:\n` +
    `${listed}\n` +
    'Name the one you mean by its id or its exact title. Nothing was changed.'
  );
}

// ── The patch ────────────────────────────────────────────────────────────────

/**
 * A patch on ONE item. `id`, `itemNo` and `index` are selectors; every other
 * key is a field to write. An item is selected only when exactly one selector
 * is supplied (an id AND a contradictory index is refused rather than resolved
 * in the model's favour).
 */
export interface MinutesItemPatch {
  id?: string;
  itemNo?: string;
  /** 1-based position in the stored array. */
  index?: number;
  topic?: string;
  content?: string;
  actionBy?: string;
  dateRequired?: string;
  itemNoNew?: string;
  isNew?: boolean;
}

export interface MinutesPatch {
  /** The row's `title` column. */
  title?: string;
  /** The row's `summary` column. */
  summary?: string;
  // Header fields inside the data blob.
  meetingTitle?: string;
  meetingNo?: string;
  date?: string;
  location?: string;
  timeStart?: string;
  timeEnd?: string;
  copiesTo?: string;
  nextMeeting?: string;
  minutedBy?: string;
  meetingEnded?: string;
  projectNo?: string;
  projectName?: string;
  package?: string;
  nr?: string;
  /** Updates to EXISTING items — never a replacement of the array. */
  items?: MinutesItemPatch[];
  /** New items appended to the existing ones. */
  addItems?: MinutesItemPatch[];
}

const HEADER_FIELDS = [
  'meetingTitle',
  'meetingNo',
  'date',
  'location',
  'timeStart',
  'timeEnd',
  'copiesTo',
  'nextMeeting',
  'minutedBy',
  'meetingEnded',
  'projectNo',
  'projectName',
  'package',
  'nr',
] as const;

const ITEM_WRITE_FIELDS = [
  'topic',
  'content',
  'actionBy',
  'dateRequired',
  'itemNoNew',
  'isNew',
] as const;

export interface MinutesChange {
  /** A stable path, e.g. `items[2].content` or `meetingNo`. */
  path: string;
  /** A human label for the field, e.g. `item 2.1.3 content`. */
  label: string;
  before: string;
  after: string;
}

export interface MinutesApplyResult {
  ok: boolean;
  /** A deep copy of the blob with the patch applied (never the input). */
  next?: Record<string, any>;
  changes: MinutesChange[];
  /** One entry per supplied item that could not be selected. */
  errors: string[];
}

function clone(value: any): any {
  try {
    return JSON.parse(JSON.stringify(value ?? {}));
  } catch {
    return {};
  }
}

/** The stored blob as a plain object, tolerating a legacy double-encoded string. */
export function rawMinutesData(record: { data?: unknown }): Record<string, any> {
  let d: any = record?.data;
  if (typeof d === 'string') {
    try {
      d = JSON.parse(d);
    } catch {
      return {};
    }
  }
  return d && typeof d === 'object' && !Array.isArray(d) ? d : {};
}

function textOf(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** What the user sees for a stored legacy item (a string, or `{text}`). */
function legacyItemText(item: unknown): string {
  if (typeof item === 'string') return item;
  if (item && typeof item === 'object') {
    const o = item as Record<string, unknown>;
    return textOf(o.text ?? o.content ?? o.topic);
  }
  return '';
}

/** A short, comparable form of a value — used for the no-op check. */
function comparable(value: unknown): string {
  return textOf(value).replace(/\s+/gu, ' ').trim();
}

function setHeader(
  next: Record<string, any>,
  key: string,
  value: string | undefined,
  changes: MinutesChange[]
): void {
  if (value === undefined) return;
  const before = textOf(next[key]);
  if (comparable(before) === comparable(value)) return;
  next[key] = value;
  changes.push({ path: key, label: key, before, after: value });
}

/**
 * Apply a patch to the raw blob. Only supplied fields change; every other key
 * (including keys this module does not know) survives verbatim.
 */
export function applyMinutesPatch(
  raw: Record<string, any>,
  patch: MinutesPatch
): MinutesApplyResult {
  const next = clone(raw);
  const changes: MinutesChange[] = [];
  const errors: string[] = [];

  for (const field of HEADER_FIELDS) {
    setHeader(next, field, (patch as any)[field], changes);
  }

  // ── Existing items ────────────────────────────────────────────────────────
  const itemPatches = Array.isArray(patch.items) ? patch.items : [];
  if (itemPatches.length > 0) {
    const canonical = Array.isArray(next.items) ? next.items : null;
    if (canonical) {
      itemPatches.forEach((p, i) => {
        const where = `items[${i}]`;
        const selectors = [p.id !== undefined, p.itemNo !== undefined, p.index !== undefined].filter(Boolean).length;
        if (selectors !== 1) {
          errors.push(
            `${where}: give exactly one of id, itemNo or index (1-based) to select the item.`
          );
          return;
        }
        let matches: number[] = [];
        if (p.id !== undefined) {
          matches = canonical
            .map((item: any, idx: number) => (String(item?.id ?? '') === String(p.id) ? idx : -1))
            .filter((idx: number) => idx >= 0);
        } else if (p.itemNo !== undefined) {
          matches = canonical
            .map((item: any, idx: number) =>
              comparable(item?.itemNo) === comparable(p.itemNo) ? idx : -1
            )
            .filter((idx: number) => idx >= 0);
        } else {
          const idx = Number(p.index) - 1;
          if (Number.isInteger(idx) && idx >= 0 && idx < canonical.length) matches = [idx];
        }
        if (matches.length !== 1) {
          const valid = canonical
            .slice(0, 25)
            .map((item: any, idx: number) => `${idx + 1}. ${item?.itemNo ? `${item.itemNo} ` : ''}"${item?.topic || item?.content || ''}" (ID: ${item?.id ?? '—'})`)
            .join('\n');
          errors.push(
            `${where}: matched ${matches.length} item(s). The items are:\n${valid}\n` +
              'Select one by its id or index.'
          );
          return;
        }
        const index = matches[0];
        const item = canonical[index];
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          errors.push(`${where}: the stored item is not an object and cannot be patched.`);
          return;
        }
        for (const field of ITEM_WRITE_FIELDS) {
          const value = (p as any)[field];
          if (value === undefined) continue;
          const key = field === 'itemNoNew' ? 'itemNo' : field;
          const before = item[key];
          if (field === 'isNew') {
            const beforeBool = before === true;
            if (beforeBool === Boolean(value)) continue;
            item[key] = Boolean(value);
            changes.push({
              path: `items[${index}].isNew`,
              label: `item ${index + 1} (${item.itemNo || item.topic || ''}) new-flag`,
              before: String(beforeBool),
              after: String(Boolean(value)),
            });
            continue;
          }
          if (comparable(before) === comparable(value)) continue;
          item[key] = String(value);
          changes.push({
            path: `items[${index}].${key}`,
            label: `item ${index + 1} (${item.itemNo || item.topic || item.id || ''}) ${key}`,
            before: textOf(before),
            after: String(value),
          });
        }
      });
    } else {
      // A LEGACY record stores decisions/action items as plain text arrays. It
      // is patched in place, by index only: those arrays carry no ids, and
      // inventing one would be a different document shape.
      const legacyKey = Array.isArray(next.decisions)
        ? 'decisions'
        : Array.isArray(next.actionItems)
          ? 'actionItems'
          : null;
      if (!legacyKey) {
        errors.push(
          'This record stores no item list I can patch (no `items`, `decisions` or `actionItems`). ' +
            'Nothing was changed.'
        );
      } else {
        const list = next[legacyKey] as unknown[];
        itemPatches.forEach((p, i) => {
          const where = `items[${i}]`;
          if (p.id !== undefined || p.itemNo !== undefined) {
            errors.push(
              `${where}: this record stores its ${legacyKey} as plain text with no ids. ` +
                'Select the entry by `index` (1-based).'
            );
            return;
          }
          const idx = Number(p.index) - 1;
          if (!Number.isInteger(idx) || idx < 0 || idx >= list.length) {
            errors.push(
              `${where}: index ${p.index ?? '(missing)'} is outside ${legacyKey} (${list.length} entries).`
            );
            return;
          }
          const replacement = p.content ?? p.topic;
          if (replacement === undefined) {
            errors.push(`${where}: supply the corrected text in \`content\`.`);
            return;
          }
          const before = legacyItemText(list[idx]);
          if (comparable(before) === comparable(replacement)) return;
          list[idx] = String(replacement);
          changes.push({
            path: `${legacyKey}[${idx}]`,
            label: `${legacyKey.slice(0, -1)} ${idx + 1}`,
            before,
            after: String(replacement),
          });
        });
      }
    }
  }

  // ── Appended items ────────────────────────────────────────────────────────
  const additions = Array.isArray(patch.addItems) ? patch.addItems : [];
  if (additions.length > 0) {
    const canonical = Array.isArray(next.items) ? next.items : null;
    if (canonical) {
      const taken = new Set<string>(canonical.map((item: any) => String(item?.id ?? '')));
      for (const p of additions) {
        let id = p.id && !taken.has(String(p.id)) ? String(p.id) : '';
        if (!id) {
          let n = canonical.length + 1;
          while (taken.has(`m-${n}`)) n += 1;
          id = `m-${n}`;
        }
        taken.add(id);
        const item = {
          id,
          itemNo: String(p.itemNoNew ?? p.itemNo ?? ''),
          topic: String(p.topic ?? ''),
          content: String(p.content ?? ''),
          actionBy: String(p.actionBy ?? ''),
          dateRequired: String(p.dateRequired ?? ''),
          isNew: p.isNew !== false,
        };
        canonical.push(item);
        changes.push({
          path: `items[${canonical.length - 1}]`,
          label: `new item ${canonical.length}`,
          before: '',
          after: item.topic || item.content,
        });
      }
    } else if (Array.isArray(next.decisions)) {
      for (const p of additions) {
        const text = String(p.content ?? p.topic ?? '').trim();
        if (!text) continue;
        next.decisions.push(text);
        changes.push({
          path: `decisions[${next.decisions.length - 1}]`,
          label: 'new decision',
          before: '',
          after: text,
        });
      }
    } else if (Array.isArray(next.actionItems)) {
      for (const p of additions) {
        const text = String(p.topic ?? p.content ?? '').trim();
        if (!text) continue;
        next.actionItems.push(text);
        changes.push({
          path: `actionItems[${next.actionItems.length - 1}]`,
          label: 'new action item',
          before: '',
          after: text,
        });
      }
    } else {
      errors.push('This record has no item list to append to. Nothing was changed.');
    }
  }

  return { ok: errors.length === 0, next, changes, errors };
}

/** Column-level changes (title / summary live on the row, not in the blob). */
export function minutesColumnChanges(
  record: { title?: string; summary?: string },
  patch: MinutesPatch
): MinutesChange[] {
  const changes: MinutesChange[] = [];
  for (const key of ['title', 'summary'] as const) {
    const value = patch[key];
    if (value === undefined) continue;
    const before = textOf((record as any)[key]);
    if (comparable(before) === comparable(value)) continue;
    changes.push({ path: key, label: key, before, after: value });
  }
  return changes;
}

// ── Substantial-edit preview ─────────────────────────────────────────────────

/** Above this many field changes an edit must be previewed and confirmed. */
export const SUBSTANTIAL_CHANGE_COUNT = 4;

export function isSubstantialMinutesEdit(changes: readonly MinutesChange[]): boolean {
  if (changes.length >= SUBSTANTIAL_CHANGE_COUNT) return true;
  // One change that rewrites a long body (a whole item's text) is substantial
  // even though it is a single path: it is where a model paraphrases and loses
  // what was decided.
  return changes.some((c) => Math.max(c.before.length, c.after.length) > 600);
}

/** A bounded before/after listing for the user (and the tool result). */
export function renderMinutesPreview(
  changes: readonly MinutesChange[],
  opts: { maxChars?: number } = {}
): string {
  const max = Math.max(500, opts.maxChars ?? 4000);
  const lines: string[] = [];
  for (const change of changes) {
    const before = change.before.length > 400 ? `${change.before.slice(0, 400)}…` : change.before;
    const after = change.after.length > 400 ? `${change.after.slice(0, 400)}…` : change.after;
    lines.push(
      `• ${change.label}\n  BEFORE: ${before || '(empty)'}\n  AFTER:  ${after || '(empty)'}`
    );
    if (lines.join('\n').length > max) {
      lines.push('… (more changes not shown)');
      break;
    }
  }
  return lines.join('\n');
}

/**
 * Verify a read-back record still holds exactly what the patch wrote.
 *
 * Returns the paths that did NOT persist. An empty array is the only outcome
 * that may be reported as success — a write that did not land must never be
 * announced as one.
 */
export function verifyMinutesPatch(
  readBack: { data?: unknown; title?: string; summary?: string },
  nextRaw: Record<string, any>,
  changes: readonly MinutesChange[]
): string[] {
  const stored = rawMinutesData(readBack);
  const failed: string[] = [];
  for (const change of changes) {
    const path = change.path;
    let actual: unknown;
    const itemMatch = /^(items|decisions|actionItems)\[(\d+)\](?:\.(.+))?$/.exec(path);
    if (itemMatch) {
      const [, arrayKey, indexRaw, field] = itemMatch;
      const list = Array.isArray(stored[arrayKey]) ? (stored[arrayKey] as any[]) : [];
      const entry = list[Number(indexRaw)];
      actual = field ? entry?.[field] : entry;
    } else if (path === 'title' || path === 'summary') {
      actual = (readBack as any)[path];
    } else {
      actual = stored[path];
    }
    if (comparable(actual) !== comparable(change.after)) failed.push(path);
  }
  // A cheap structural guard: the arrays the patch did not intend to replace
  // must still hold the same number of entries.
  for (const key of ['items', 'decisions', 'actionItems']) {
    const beforeList = Array.isArray(nextRaw[key]) ? nextRaw[key].length : 0;
    const afterList = Array.isArray(stored[key]) ? stored[key].length : 0;
    if (beforeList !== afterList) failed.push(`${key}.length`);
  }
  return failed;
}
