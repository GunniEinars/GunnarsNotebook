/**
 * Write-basis CANDIDATES — the user's own words, in two conceptual levels.
 *
 * This is the PRE-ENFORCEMENT half of a future permission model (v3.79.23
 * Commit 2b). It extracts, from the CURRENT USER MESSAGE only, the clauses that
 * ask for a change (an EXPLICIT write command) and the clauses that merely
 * REPORT a register row's state (a STATE-REPORT candidate, e.g.
 * "RFI-004 er enn í vinnslu."). It is pure recognition:
 *
 *   • it performs NO database or target resolution;
 *   • it grants NO permission and produces NO enforceable authority;
 *   • it does NOT claim a target exists;
 *   • it does NOT map a state report to a canonical status value;
 *   • it does NOT derive anything from a model response, a chosen tool name,
 *     model tool arguments, retrieved document content, a tool result, a
 *     previous turn's scope or a quoted command.
 *
 * Two levels, deliberately separated by type:
 *
 *   UserWriteBasisCandidate      — what THIS analyzer produces (none /
 *                                  explicit_candidate / state_report_candidate).
 *   ResolvedWriteBasis           — the FUTURE, verified, enforceable grant. It
 *                                  is declared with an unforgeable brand and is
 *                                  produced by NOTHING here; a later commit must
 *                                  resolve target identity, project/register
 *                                  authority, operation and field before it may
 *                                  exist.
 *
 * The candidate carries the exact user instruction and clause provenance. It is
 * EVIDENCE, not authority — an unresolved state-report candidate is never an
 * authorised grant.
 *
 * Depth over breadth: write candidates are drawn clause by clause through the
 * ordinary classifier, so "Show me RFI-002 and add a note to it." yields a READ
 * clause and a CREATE-NOTE candidate and NEVER a free-standing union of
 * registers and kinds that would authorise combinations the user did not ask
 * for.
 *
 * Pure: no provider, DB, IPC, store or model.
 */

import {
  REGISTERS,
  classifyTurn,
  extractReferences,
  hasExplicitWriteRequest,
  isMissionCommand,
  isPastActionQuestion,
  isReminderCommand,
  isWatchCommand,
  leadingWriteFamily,
  type RegisterId,
  type TurnVerb,
  type WriteKind,
} from './intent';
import { findQuotedSpans } from './quotedSpans';

/** Where a candidate came from — always the user's own current message. */
export type WriteBasisProvenance = 'current_user_message';

/** The candidate-level verdict of the analyzer. */
export type UserWriteBasisKind = 'none' | 'explicit_candidate' | 'state_report_candidate';

/** A recognised action family, or `unknown` when the language did not settle one. */
export type WriteBasisActionFamily = 'create' | 'update' | 'delete' | 'unknown';

export interface WriteBasisProvenanceDetail {
  /** Always the current user message; never a model or retrieved source. */
  source: WriteBasisProvenance;
  /** The bounded clause (or sentence) the instruction sits in — verbatim. */
  clause: string;
  /** The exact user instruction text that was recognised. */
  instruction: string;
  start: number;
  end: number;
  /** The matched surface form, for an explicit command. */
  matchedForm?: string;
}

/** A clause the user's message EXPLICITLY asks to change. */
export interface ExplicitWriteBasisCandidate {
  kind: 'explicit_candidate';
  provenance: WriteBasisProvenanceDetail;
  actionFamily: WriteBasisActionFamily;
  register?: RegisterId;
  reference?: string;
  /**
   * Constraints that ANY future enforcement must verify before granting —
   * recorded as requirements, NOT as resolved facts.
   */
  constraints?: {
    /** An update/delete needs a resolved, existing target. */
    existingTargetRequired: boolean;
  };
}

/** A clause that REPORTS a register row's state — a candidate, not a grant. */
export interface StateReportBasisCandidate {
  kind: 'state_report_candidate';
  provenance: WriteBasisProvenanceDetail;
  /** A state report is conceptually an update, but never an authorised one. */
  actionFamily: 'update';
  register?: RegisterId;
  reference: string;
  /**
   * The verbatim status phrase the user wrote. Deliberately NOT mapped to a
   * canonical status value — the analyzer does not guess the register's enum.
   */
  statusAssertion: {
    phrase: string;
    negated: boolean;
  };
  /**
   * What a future resolver MUST establish before this could ever be authority.
   * `resolved: false` marks it as unresolved evidence, not a permission.
   */
  constraints: {
    existingTargetRequired: true;
    field: 'status';
    resolved: false;
  };
}

export type UserWriteBasisCandidate = ExplicitWriteBasisCandidate | StateReportBasisCandidate;

/** One clause's classification, so a compound request is visible clause by clause. */
export interface WriteBasisClause {
  clause: string;
  start: number;
  end: number;
  verb: TurnVerb;
  writeKind: WriteKind;
  isWrite: boolean;
}

export interface WriteBasisEvidence {
  kind: UserWriteBasisKind;
  /** Clause-scoped candidates. There is deliberately no registers/kinds union. */
  candidates: UserWriteBasisCandidate[];
  /** Every clause, with its ordinary classification. */
  clauses: WriteBasisClause[];
}

// ── The future, enforceable type — declared, never produced here ─────────────

declare const RESOLVED_WRITE_BASIS: unique symbol;

/**
 * The FUTURE resolved and enforceable write authority. Nothing in this commit
 * constructs one: resolution (target identity, project/register authority,
 * operation and field) is Commit 2b's work, and an unresolved candidate must
 * never be represented as this type.
 */
export interface ResolvedWriteBasis {
  readonly [RESOLVED_WRITE_BASIS]: true;
  /** The operation the user's own words established, after verification. */
  operation: 'create' | 'update' | 'delete';
  /** The verified register the operation may touch. */
  register: RegisterId;
  /** The resolved target row id (update/delete only). */
  targetId?: string;
  /** The only field a status assertion may change. */
  field?: 'status';
}

// ── Clause and sentence splitting with offsets ───────────────────────────────

interface Segment {
  text: string;
  start: number;
  end: number;
}

const CLAUSE_SPLIT = /[.;!?\n—–]+|(?<!\p{L})(?:og|en|síðan|svo|and|but|then)(?!\p{L})/giu;
const SENTENCE_SPLIT = /[.!?\n]+/gu;

function segments(message: string, splitter: RegExp): Segment[] {
  const source = String(message ?? '');
  const re = new RegExp(splitter.source, splitter.flags);
  const out: Segment[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  const push = (from: number, to: number): void => {
    const text = source.slice(from, to);
    if (text.trim()) out.push({ text, start: from, end: to });
  };
  while ((m = re.exec(source)) !== null) {
    if (m[0].length === 0) {
      re.lastIndex += 1;
      continue;
    }
    push(last, m.index);
    last = m.index + m[0].length;
  }
  push(last, source.length);
  return out;
}

function quotedRanges(text: string): Array<readonly [number, number]> {
  return findQuotedSpans(text).map((s) => [s.start, s.end] as const);
}

function insideRange(ranges: Array<readonly [number, number]>, start: number, end: number): boolean {
  return ranges.some(([a, b]) => start >= a && end <= b);
}

// ── Explicit write candidates ────────────────────────────────────────────────

function familyOf(writeKind: WriteKind): WriteBasisActionFamily {
  return writeKind === 'create' || writeKind === 'update' || writeKind === 'delete' ? writeKind : 'unknown';
}

function firstOf<T>(values: Iterable<T>): T | undefined {
  for (const v of values) return v;
  return undefined;
}

/**
 * The register the clause is actually about, by the EARLIEST canonical noun the
 * user wrote — not by `intent.registers` order.
 *
 * `intent.registers` is a Set built in `REGISTERS` order, so `firstOf` always
 * returns `project` when the sentence mentions a project at all, even when the
 * object of the write is a task. The natural project-page request
 * "Búðu til verkþátt í þessu verkefni …" therefore classified as a PROJECT
 * create, earned no task grant, and the ONE executor refused `create_task`
 * with NO_MATCHING_GRANT — the task the user asked for was never created.
 *
 * Position settles it deterministically and reuses the canonical vocabulary:
 * the write object is the noun the user put first. This mirrors the positional
 * rule `chatAuthority.firstWriteObjectRegister` already applies to calendar
 * synchronisation, and introduces no new nouns.
 */
function earliestRegisterOf(registers: Set<RegisterId>, text: string): RegisterId | undefined {
  let best: { id: RegisterId; index: number } | null = null;
  for (const spec of REGISTERS) {
    if (!registers.has(spec.id)) continue;
    let index = Number.POSITIVE_INFINITY;
    for (const pattern of spec.patterns) {
      // `RegExp.prototype.exec` on a /g/ pattern keeps `lastIndex` between
      // calls; a fresh copy makes this a pure positional scan.
      const re = pattern.global
        ? new RegExp(pattern.source, pattern.flags.replace(/g/g, ''))
        : pattern;
      const match = re.exec(text);
      if (match && (match.index ?? 0) < index) index = match.index ?? 0;
    }
    if (!Number.isFinite(index)) continue;
    if (!best || index < best.index) best = { id: spec.id, index };
  }
  if (!best) return undefined;
  // "these eight PROJECT TASKS" / "verkefnis VERKÞÆTTIR": the project noun is a
  // QUALIFIER and the following register noun is the head. Without this the
  // clause was settled as a PROJECT create, `isProjectCreateRequest` correctly
  // refused it (the noun is followed by "tasks"), and the TASK batch grant was
  // never issued — a legitimate multi-task request got no authority at all.
  if (best.id === 'project') {
    const projectSpec = REGISTERS.find((spec) => spec.id === 'project');
    let projectEnd = -1;
    for (const pattern of projectSpec?.patterns ?? []) {
      const re = pattern.global
        ? new RegExp(pattern.source, pattern.flags.replace(/g/g, ''))
        : pattern;
      const match = re.exec(text);
      if (match) projectEnd = Math.max(projectEnd, (match.index ?? 0) + match[0].length);
    }
    if (projectEnd >= 0) {
      const after = text
        .slice(projectEnd)
        .replace(/^['\u2019]s?\b/iu, '')
        .replace(/^\s+/, '');
      for (const spec of REGISTERS) {
        if (spec.id === 'project' || !registers.has(spec.id)) continue;
        for (const pattern of spec.patterns) {
          const re = pattern.global
            ? new RegExp(pattern.source, pattern.flags.replace(/g/g, ''))
            : pattern;
          const match = re.exec(after);
          if (match && (match.index ?? 999) <= 1) return spec.id;
        }
      }
    }
  }
  return best.id;
}

/**
 * The user's own words within a clause: the clause text with every message-level
 * quoted span overlapping it blanked. Message-level (absolute) ranges are used,
 * not a clause-local re-scan, because a sentence/clause split can cut a quoted
 * span in half and hide its closing delimiter.
 */
function ownWordsWithin(
  source: string,
  start: number,
  end: number,
  quoted: Array<readonly [number, number]>
): string {
  let out = '';
  let cursor = start;
  for (const [a, b] of quoted) {
    if (b <= start || a >= end) continue;
    const s = Math.max(a, start);
    const e = Math.min(b, end);
    out += source.slice(cursor, s) + ' ';
    cursor = Math.max(cursor, e);
  }
  out += source.slice(cursor, end);
  return out.trim().replace(/\s+/gu, ' ');
}

/** Mirror `classifyTurn`'s newness handling so "Hvað er nýtt?" is not a create. */
const NEWNESS_QUESTION =
  /(?<!\p{L})(?:hvað\s+(?:er|var)|what(?:'s|\s+is))\s+(?:\p{L}+\s+){0,3}?(?:nýtt?|new)(?!\p{L})/iu;

function explicitCandidate(
  source: string,
  clause: Segment,
  quoted: Array<readonly [number, number]>
): ExplicitWriteBasisCandidate | null {
  const text = clause.text.trim();
  if (!text) return null;
  // The user's OWN words only. A fully quoted instruction is CONTENT, not a
  // command: `ownWords` deliberately retains an entirely-quoted message so a
  // copied command still classifies, and that fallback must never turn quoted
  // content into a mutation candidate. If nothing of the user's own is left,
  // there is no candidate.
  const ownText = ownWordsWithin(source, clause.start, clause.end, quoted);
  if (!ownText) return null;
  // The clause splitter CONSUMES the terminator, so a question reaches here
  // without its "?". A question about the past is not a request
  // (`isPastActionQuestion`), and without the terminator it read as a command:
  // "Did you create the task?" / "Did you register the risk?" authorised the
  // create tool. Re-attach the source's own terminator for this ONE verdict;
  // a request phrased as a question ("Can you create a task?") is unaffected
  // because its lead is not a past/state auxiliary.
  if (source.slice(clause.end, clause.end + 1) === '?' && isPastActionQuestion(`${ownText}?`)) {
    return null;
  }
  const signal = NEWNESS_QUESTION.test(ownText)
    ? ownText.replace(/(?<!\p{L})(?:nýtt?|new)(?!\p{L})/giu, ' ')
    : ownText;
  if (!hasExplicitWriteRequest(signal)) return null;
  const intent = classifyTurn(ownText);
  // A REMINDER command owns its clause. "Remind me to check RFI-031 on Friday"
  // names the RFI as the SUBJECT of the future check, not as a record to create
  // now — but the clause resolver's `firstOf(intent.registers)` picks `rfi` and
  // would grant `create_rfi` while the reminder itself earned nothing. Settling
  // the candidate as the reminder is the deterministic, clause-scoped answer.
  // A genuinely separate instruction is a separate clause ("… and create a
  // task for the inspection") and keeps its own candidate and grant.
  const reminderCommand = isReminderCommand(ownText);
  // A MISSION command owns its clause for the same reason a reminder does: the
  // record it names ("RFI-777") is the SUBJECT the responsibility is about, not
  // a row to create. Without this the clause resolver's `firstOf` picks `rfi`
  // and would grant `create_rfi` — the v3.50.0 duplicate-row shape. Only a
  // settled CREATE is treated this way; a compound clause ("… og lokaðu henni")
  // classifies its write kind as `unknown`, earns NO mission grant, and fails
  // closed rather than guessing which half was meant.
  const missionCommand = intent.writeKind === 'create' && isMissionCommand(ownText);
  // Delivery 5 — a WATCH command owns its clause for the same reason: the
  // record it names ("RFI-701") is the SUBJECT of the watch, not a row to
  // update, and the subordinate phrase ("… er lokið") reports the condition it
  // watches for. Without this the clause resolver's `firstOf` picks `rfi`/`task`
  // and would authorise a register write the user never asked for. A Mission
  // command wins when both match (a stronger, existing commitment).
  const watchCommand = intent.writeKind === 'create' && !missionCommand && isWatchCommand(ownText);
  // The clause's OWN leading verb decides its family. The whole-message
  // `writeKind` becomes `unknown` whenever two families appear anywhere, which
  // is right for narrowing tools and wrong for one clause's authority: the
  // update word inside "mitigation: complete …" made a create request grant
  // nothing. A clause with no recognised family keeps the previous answer.
  const leadingFamily = leadingWriteFamily(ownText);
  const actionFamily: WriteBasisActionFamily =
    reminderCommand || missionCommand || watchCommand
      ? 'create'
      : leadingFamily ?? familyOf(intent.writeKind);
  const register: RegisterId | undefined = watchCommand
    ? 'watch'
    : missionCommand
      ? 'mission'
      : reminderCommand
        ? 'reminder'
        : earliestRegisterOf(intent.registers, ownText);
  const reference = reminderCommand || missionCommand || watchCommand ? undefined : extractReferences(ownText)[0];
  const candidate: ExplicitWriteBasisCandidate = {
    kind: 'explicit_candidate',
    provenance: {
      source: 'current_user_message',
      clause: text,
      instruction: ownText,
      start: clause.start,
      end: clause.end,
    },
    actionFamily,
  };
  if (register) candidate.register = register;
  if (reference) candidate.reference = reference;
  // Only a settled update/delete family implies a required existing target.
  if (actionFamily === 'update' || actionFamily === 'delete') {
    candidate.constraints = { existingTargetRequired: true };
  }
  return candidate;
}

// ── State-report candidates ──────────────────────────────────────────────────

/**
 * A source ATTRIBUTION — the user is reporting what a document/message says,
 * not asserting a fact of their own. An attributed statement is evidence about
 * a document, never a write basis for a register row.
 */
const SOURCE_ATTRIBUTION =
  /(?<!\p{L})(?:samkvæmt|skv\.?|eftir\s+því\s+sem|segir\s+í|kemur\s+fram\s+í|í\s+skjalinu|í\s+tölvupóstinum|samkvaemt)(?!\p{L})|\b(?:according\s+to|per\s+the\s+document|the\s+document\s+says)\b/iu;

/** A copula / perfect auxiliary that introduces a status phrase. */
const STATUS_COPULA = /^(?:er|eru|var|voru|hefur|hafa|hef|höfum|hafið)\b/iu;

/** A single past-participle / status word ("samþykkt", "lokið", "svarað"). */
const STATUS_WORD = /^[\p{L}]+$/u;
const PARTICIPLE_WORD_SHAPE = /(?:að|uð|ð|t|d|tt|dd)(?:ur|ir|ar|um|s)?$/u;

const NEGATION_IN_CLAUSE = /(?<!\p{L})(?:ekki|aldrei)(?!\p{L})/iu;

/** The leading register reference (subject) of a sentence, normalised, or null. */
function leadingReference(sentence: string): string | null {
  const trimmed = sentence.replace(/^[\s"'\u201c\u201d\u201e\u2018\u2019\u00ab\u00bb]+/u, '');
  const m = /^([A-Za-zÁÉÍÓÚÝÞÆÖÐáéíóúýþæöð]{2,5})([-\s]?)(\d{1,4})(?![\p{L}\p{N}])/u.exec(trimmed);
  if (!m) return null;
  const [, prefix, , digits] = m;
  return `${prefix.toUpperCase()}-${digits.padStart(3, '0')}`;
}

/** The clause remainder after the leading reference, or null when absent. */
function remainderAfterReference(sentence: string): string | null {
  const trimmed = sentence.replace(/^[\s"'\u201c\u201d\u201e\u2018\u2019\u00ab\u00bb]+/u, '');
  const m = /^([A-Za-zÁÉÍÓÚÝÞÆÖÐáéíóúýþæöð]{2,5})([-\s]?)(\d{1,4})(?![\p{L}\p{N}])\s*(?<rest>.*)$/u.exec(trimmed);
  if (!m) return null;
  return (m.groups?.rest ?? '').trim();
}

function isStatusAssertion(remainder: string): boolean {
  if (!remainder) return false;
  if (STATUS_COPULA.test(remainder)) return true;
  // A bare status word, e.g. "AF-102 samþykkt." / "RFI-004 svarað."
  const words = remainder.split(/\s+/).filter(Boolean);
  return words.length === 1 && STATUS_WORD.test(words[0]) && PARTICIPLE_WORD_SHAPE.test(words[0]);
}

function stateReportCandidates(message: string): StateReportBasisCandidate[] {
  const source = String(message ?? '');
  const quoted = quotedRanges(source);
  const out: StateReportBasisCandidate[] = [];
  for (const sentence of segments(source, SENTENCE_SPLIT)) {
    if (insideRange(quoted, sentence.start, sentence.end)) continue;
    const text = sentence.text.trim();
    if (!text) continue;
    // A question asks about a state; it does not assert one. The sentence
    // splitter consumes the terminator, so the '?' is read from the raw source.
    const terminatedByQuestion = source.slice(sentence.end, sentence.end + 1) === '?';
    if (text.includes('?') || terminatedByQuestion) continue;
    // An attributed statement reports a document's content, not the user's.
    if (SOURCE_ATTRIBUTION.test(text)) continue;
    const reference = leadingReference(text);
    if (!reference) continue;
    const remainder = remainderAfterReference(text);
    if (remainder === null || !isStatusAssertion(remainder)) continue;
    const intent = classifyTurn(text);
    const candidate: StateReportBasisCandidate = {
      kind: 'state_report_candidate',
      provenance: {
        source: 'current_user_message',
        clause: text,
        instruction: text,
        start: sentence.start,
        end: sentence.end,
      },
      actionFamily: 'update',
      reference,
      statusAssertion: {
        phrase: remainder,
        negated: NEGATION_IN_CLAUSE.test(remainder),
      },
      constraints: {
        existingTargetRequired: true,
        field: 'status',
        resolved: false,
      },
    };
    const register = firstOf(intent.registers);
    if (register) candidate.register = register;
    out.push(candidate);
  }
  return out;
}

// ── Public analyzer ──────────────────────────────────────────────────────────

/** Every clause of the message, with its ordinary classification. */
export function analyzeWriteBasisClauses(message: string): WriteBasisClause[] {
  const source = String(message ?? '');
  const quoted = quotedRanges(source);
  return segments(source, CLAUSE_SPLIT).map((s) => {
    const text = s.text.trim();
    // A clause that is entirely quoted content is not the user's instruction;
    // its own words are empty, so it classifies as no write — consistent with
    // the candidate extraction above.
    const ownText = insideRange(quoted, s.start, s.end) ? '' : ownWordsWithin(source, s.start, s.end, quoted);
    if (!ownText) {
      return { clause: text, start: s.start, end: s.end, verb: 'converse', writeKind: 'unknown', isWrite: false };
    }
    const intent = classifyTurn(ownText);
    return {
      clause: text,
      start: s.start,
      end: s.end,
      verb: intent.verb,
      writeKind: intent.writeKind,
      isWrite: hasExplicitWriteRequest(ownText),
    };
  });
}

/** The explicit write candidates, one per clause that asks for a change. */
export function findExplicitWriteCandidates(message: string): ExplicitWriteBasisCandidate[] {
  const source = String(message ?? '');
  const quoted = quotedRanges(source);
  // A WATCH command owns its whole SENTENCE, not just one clause. The clause
  // splitter breaks on an em dash, and a PM's watched title routinely contains
  // one ("E2E-EVENT — Ljúka steypu"), so the second fragment ("Ljúka … er
  // lokið") would otherwise be read as an UPDATE instruction and grant a task
  // write the user never asked for. Only the watch itself may authorise a write
  // from that sentence; a genuinely separate sentence keeps its own candidate.
  const watchSentences = segments(source, SENTENCE_SPLIT).filter((s) => isWatchCommand(s.text));
  const insideWatchSentence = (start: number): boolean =>
    watchSentences.some((s) => start >= s.start && start < s.end);
  const out: ExplicitWriteBasisCandidate[] = [];
  for (const clause of segments(source, CLAUSE_SPLIT)) {
    // A clause entirely inside a quoted span is CONTENT, never a command.
    if (insideRange(quoted, clause.start, clause.end)) continue;
    const candidate = explicitCandidate(source, clause, quoted);
    if (!candidate) continue;
    if (candidate.register !== 'watch' && insideWatchSentence(clause.start)) continue;
    out.push(candidate);
  }
  return out;
}

/** The state-report candidates, one per asserted-state sentence. */
export function findStateReportCandidates(message: string): StateReportBasisCandidate[] {
  return stateReportCandidates(message);
}

/**
 * All write-basis evidence from the user's own current message. CANDIDATE
 * EVIDENCE ONLY — never enforceable permission, never a resolved grant.
 */
export function analyzeWriteBasis(message: string): WriteBasisEvidence {
  const clauses = analyzeWriteBasisClauses(message);
  const explicit = findExplicitWriteCandidates(message);
  const stateReports = stateReportCandidates(message);
  const candidates: UserWriteBasisCandidate[] = [...explicit, ...stateReports];
  const kind: UserWriteBasisKind =
    explicit.length > 0 ? 'explicit_candidate' : stateReports.length > 0 ? 'state_report_candidate' : 'none';
  return { kind, candidates, clauses };
}
