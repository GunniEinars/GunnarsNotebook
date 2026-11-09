/**
 * Direct-action authority for ordinary internal updates (Stage B, 2026-11-09).
 *
 * The owner should not have to confirm an ordinary internal change twice. The
 * bounded single-use grant in `chatAuthority.ts` already authorises a change the
 * user's own clause SETTLES — but only a canonical `status` value. A live request
 * like "breyttu skiladegi verkþáttarins í 15. desember" resolved the row and then
 * earned NO grant, so the ONE executor refused `update_task` and the operator was
 * asked to say the same thing again.
 *
 * This module is the missing half, and ONLY that: given the user's own clause, it
 * settles the other ordinary, reversible fields the clause explicitly names —
 * a due date, an owner, a priority — using the deterministic readers that already
 * power `create_task` (`taskRequestedFields.ts`) and the register vocabularies
 * (`registerStatus.ts`). It never reads model output, document text or retrieved
 * evidence, and it never widens authority:
 *
 *   • no field is settled → `null`, and the caller issues no grant;
 *   • a field IS requested but cannot be read unambiguously → `unreadable`, and
 *     the caller must refuse the whole grant rather than write a partial change;
 *   • only the ordinary update fields below are ever produced. Destructive,
 *     publication, external-communication and high-impact operations are not
 *     reachable from here.
 *
 * The status field is deliberately NOT handled here: it keeps its own tested
 * resolver (`statusConstraint`) in `chatAuthority.ts`.
 */
import type { RegisterId } from './intent';
import { findQuotedSpans } from './quotedSpans';
import {
  endOfLocalDay,
  readRequestedTaskFields,
} from './taskRequestedFields';

export type SettledUpdateField = 'dueDate' | 'responseDue' | 'assignee' | 'priority';

export interface SettledUpdateFields {
  /** The fields this clause settles, and the literal values it settles them to. */
  fields: ReadonlyMap<string, readonly string[]>;
  /** A field the user asked for that the app cannot prove — refuse the grant. */
  unreadable?: boolean;
}

/** A period inside an ordinal ("15. desember", "15.12.2026") is not a sentence end. */
export function isOrdinalPeriod(source: string, index: number): boolean {
  const previous = source[index - 1] ?? '';
  if (/\d/u.test(previous)) return true;
  const after = source.slice(index + 1);
  // "... í 15. desember" / "... the 15. of December" — a period followed by
  // whitespace and a lowercase word continues the same clause.
  return /^\s+\p{Ll}/u.test(after);
}

/**
 * The user's clause, widened to the end of the sentence without treating an
 * ordinal's period as a terminator.
 *
 * The clause splitter (`writeBasis`) stops at "15." in "í 15. desember", which is
 * correct for a status word but truncates the date the user actually wrote. This
 * is a bounded extension of the SAME clause — it does not cross a newline, a real
 * sentence end, or another clause's start — and quoted spans are blanked so a
 * quoted title can never supply a date or an owner.
 */
export function writableFieldSpan(
  message: string,
  start: number | undefined,
  end: number | undefined,
): string {
  const source = String(message ?? '');
  if (!source.trim()) return '';
  const from = Math.max(0, Math.min(start ?? 0, source.length));
  let to = Math.max(from, Math.min(end ?? source.length, source.length));
  while (to < source.length) {
    const ch = source[to];
    if (ch === '\n' || ch === '\r') break;
    if (ch === '.') {
      if (isOrdinalPeriod(source, to)) {
        to += 1;
        continue;
      }
      break;
    }
    if (ch === '!' || ch === '?') break;
    to += 1;
  }
  let span = source.slice(from, to);
  // Reverse order so each replacement keeps the earlier offsets valid.
  for (const quoted of [...findQuotedSpans(span)].reverse()) {
    span = span.slice(0, quoted.start) + ' '.repeat(quoted.end - quoted.start) + span.slice(quoted.end);
  }
  return span.trim();
}

interface PriorityRule {
  pattern: RegExp;
  value: string;
}

/**
 * An explicit priority-setting phrase. The word must sit beside `forgang` /
 * `priority`, so ordinary prose ("alvarlegt mál", "hár kostnaður") cannot settle
 * a priority by itself.
 */
const PRIORITY_CONTEXT = /(?<!\p{L})(?:forgang\p{L}*|priority)(?!\p{L})/iu;
/** A deadline label, so a named-but-unreadable date is a refusal, not silence. */
const DUE_LABEL_HINT =
  /(?<!\p{L})(?:skiladag\p{L}*|skiladeg\p{L}*|skilafrest\p{L}*|frestur|frest\p{L}*|svardag\p{L}*|svarfrest\p{L}*|deadline|due\s+(?:date|on|by)|due)(?!\p{L})/iu;
const PRIORITY_RULES: readonly PriorityRule[] = Object.freeze([
  { pattern: /(?<!\p{L})(?:urgent|kippt\p{L}*|brýn\p{L}*)(?!\p{L})/iu, value: 'urgent' },
  { pattern: /(?<!\p{L})(?:critical|krítísk\p{L}*)(?!\p{L})/iu, value: 'critical' },
  { pattern: /(?<!\p{L})(?:high|hár|há|hátt|háan|háu|háum)(?!\p{L})/iu, value: 'high' },
  { pattern: /(?<!\p{L})(?:medium|miðlungs?|miðlungs\p{L}*)(?!\p{L})/iu, value: 'medium' },
  { pattern: /(?<!\p{L})(?:low|lág|lágt|lágan|lágu|lágum|lágann)(?!\p{L})/iu, value: 'low' },
]);

function settlePriority(instruction: string): string | undefined {
  if (!PRIORITY_CONTEXT.test(instruction)) return undefined;
  for (const rule of PRIORITY_RULES) {
    if (rule.pattern.test(instruction)) return rule.value;
  }
  return undefined;
}

function dayValues(iso: string): readonly string[] {
  const values = new Set<string>([iso]);
  const epoch = endOfLocalDay(iso);
  if (epoch !== undefined) values.add(String(epoch));
  return [...values];
}

/**
 * The ordinary non-status fields the user's own clause settles.
 *
 * `register` decides which fields are writable at all; an unknown register yields
 * no fields. `instruction` should already be the widened, quote-blanked clause
 * (see `writableFieldSpan`).
 */
export function settledNonStatusUpdateFields(params: {
  register: RegisterId | undefined;
  instruction: string;
  now?: number;
}): SettledUpdateFields | null {
  const { register } = params;
  const instruction = String(params.instruction ?? '');
  if (!register || !instruction.trim()) return null;
  const now = params.now ?? Date.now();

  // A due/response date exists on these registers. `readRequestedTaskFields`
  // deliberately requires a label AND a date expression, and reports an
  // imprecise, impossible or ambiguous date as a problem — never a guess.
  const dueField: 'dueDate' | 'responseDue' | null =
    register === 'task'
      ? 'dueDate'
      : register === 'rfi'
        ? 'responseDue'
        : register === 'risk' || register === 'deliverable'
          ? 'dueDate'
          : null;

  const fields = new Map<string, readonly string[]>();
  if (dueField) {
    const due = readRequestedTaskFields(instruction, now).dueDate;
    // A deadline LABEL with no readable day ("í byrjun desember") is a requested
    // change the app cannot prove, not silence. Refusing the grant is the safe
    // direction: binding only a status while dropping the date the user asked
    // for would write a partial change.
    const labelled = DUE_LABEL_HINT.test(instruction);
    if (due.iso) {
      fields.set(dueField, dayValues(due.iso));
    } else if (due.requested || labelled) {
      return { fields, unreadable: true };
    }
  }

  if (register === 'task') {
    const owner = readRequestedTaskFields(instruction, now).owner;
    if (owner.requested) {
      if (owner.problem || owner.candidates.length !== 1) {
        return { fields, unreadable: true };
      }
      fields.set('assignee', [owner.candidates[0]]);
    }
    const priority = settlePriority(instruction);
    if (priority) fields.set('priority', [priority]);
  }

  return fields.size > 0 ? { fields } : null;
}

/** Merge the status constraint with the ordinary field constraint. */
export function mergeUpdateConstraints(
  first: ReadonlyMap<string, readonly string[]> | undefined | null,
  second: ReadonlyMap<string, readonly string[]> | undefined | null,
): ReadonlyMap<string, readonly string[]> | null {
  const merged = new Map<string, readonly string[]>();
  for (const source of [first, second]) {
    if (!source) continue;
    for (const [field, values] of source) merged.set(field, values);
  }
  return merged.size > 0 ? merged : null;
}
