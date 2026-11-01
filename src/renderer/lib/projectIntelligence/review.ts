/**
 * ONE ATLAS Increment 1C — deterministic MEETING-ACTION RECONCILIATION.
 *
 * The question this answers, from records the application already holds:
 *
 *     "Of the actions the project's meetings recorded, which already have a
 *      corresponding task, and which do not?"
 *
 * It is deliberately NOT a task creator, a proposal engine and not a second
 * B3 P-11/P-12 reconciliation:
 *
 *   • `b3Proposals.ts` owns meeting-item IDENTITY (`id:` / unique `no:` tokens,
 *     the canonical normaliser, the item text and its hash). This module calls
 *     those functions rather than re-deriving them, so a text the rest of the
 *     app calls "this item" is the same text here.
 *   • The stored meeting-proposal rows (`atlas_action_proposals`, source kind
 *     `meeting`) are the ONE existing provenance mapping between a saved item
 *     and a task. An APPLIED proposal whose result id is a task of THIS project
 *     is explicit evidence. Nothing else about a proposal is inferred.
 *   • Text matching is deliberately CONSERVATIVE. `findRepresentation` in
 *     `artifacts/actionExtraction.ts` is the right contract for a DOCUMENT the
 *     user just asked to turn into tasks, but its subject-sharing tier matches
 *     two actions that share two content words — "Panta steypu fyrir kjallara"
 *     and "Panta steypu fyrir þak" would merge. Merging two distinct
 *     engineering obligations silently drops one of them, so this module uses a
 *     stricter rule (below) and reports the near-miss as `uncertain` instead of
 *     deciding. Polarity (negation/condition) must also agree, and a quantity is
 *     part of the obligation: "Panta 10 tonn …" never matches "Panta 20 tonn …".
 *
 * PURE: no IPC, no store, no model, no clock (the caller passes `now`).
 */

import type { AtlasActionProposal } from '../bindings';
import { parseIsoDay } from '../calendarSense';
import {
  normaliseItemText,
  resolveMeetingItemIdentities,
  type RawMeetingItem,
} from './b3Proposals';
import type {
  OverviewMeetingMinutes,
  OverviewTask,
  ProjectReview,
  ReviewActionItem,
  ReviewActionMatch,
  ReviewAttentionItem,
  ReviewEvidenceRef,
  ReviewSourceStatus,
} from './types';

/** How many action items the review LISTS. The totals count every item. */
export const MAX_REVIEW_ACTION_ITEMS = 30;
/** How many characters of one recorded action are rendered. */
export const MAX_REVIEW_ACTION_TEXT = 240;
/** How many attention items are listed. */
export const MAX_REVIEW_ATTENTION = 12;

export interface ReconcileMeetingActionsInput {
  /** The canonical project id; every row is re-checked against it. */
  projectId: string;
  tasks: OverviewTask[];
  meetingMinutes: OverviewMeetingMinutes[];
  /** Stored meeting proposals (any status). A failed read is a degraded source. */
  proposals: AtlasActionProposal[];
  proposalsFailed: boolean;
  proposalsError?: string;
  /** Meeting-minutes read failed. */
  minutesFailed: boolean;
  minutesError?: string;
  now: number;
}

export interface ReconciliationResult {
  items: ReviewActionItem[];
  totals: ProjectReview['totals'];
  meetingsConsidered: number;
  meetingsUnreadable: number;
  legacyMeetings: number;
  malformedItems: number;
  itemsOmitted: number;
  attention: ReviewAttentionItem[];
  sources: { meeting_minutes: ReviewSourceStatus; action_proposals: ReviewSourceStatus };
  unknowns: string[];
}

// ── Text comparison ──────────────────────────────────────────────────────────

/**
 * Function words that carry no subject. Deliberately bilingual and deliberately
 * short: a stop list that grows turns into a thesaurus, and an aggressive one
 * makes two different obligations look identical.
 */
const STOP_WORDS: ReadonlySet<string> = new Set([
  'og', 'að', 'af', 'á', 'í', 'um', 'við', 'til', 'fyrir', 'með', 'sem', 'er',
  'eru', 'var', 'það', 'þetta', 'þessi', 'hann', 'hún', 'þeir', 'þau', 'ekki',
  'eða', 'svo', 'þá', 'nú', 'okkar', 'þeirra', 'hans', 'hennar',
  'and', 'the', 'for', 'with', 'from', 'that', 'this', 'will', 'shall', 'must',
  'have', 'has', 'been', 'are', 'was', 'were', 'into', 'onto', 'over', 'under',
  'their', 'they', 'them', 'our', 'your', 'its', 'his', 'her', 'not', 'then',
]);

const TOKEN_SPLIT = /[^\p{L}\p{N}]+/gu;

/**
 * Negation / condition markers. A text match requires the SAME polarity on both
 * sides: "Ekki panta steypu" and "Panta steypu fyrr en teikningar eru
 * samþykktar" are different obligations from the task "Panta steypu", and the
 * containment rule would otherwise report the constraint as already represented.
 * An explicit stored reference or an applied proposal is still authoritative;
 * this guard applies to TEXT evidence only.
 */
const POLARITY_MARKER =
  /(?<!\p{L})(?:ekki|aldrei|hvorki|óheimilt|bannað|aðeins|eingöngu|fyrr\s+en|þangað\s+til|nema)(?!\p{L})|\b(?:not|never|unless|until|only|prohibit(?:ed)?|forbid(?:den)?|must\s+not|do\s+not|don't)\b/iu;

/**
 * Do two tokens name the same word modulo Icelandic inflection?
 *
 * Equality, or a suffix difference of at most two characters on a stem of at
 * least five ("steypa"/"steypu", "seinkun"/"seinkunar"). Short words must be
 * identical: a three-letter stem prefix rule would equate "hús" and "húsi" —
 * fine — but also "þak" and "þakið" across unrelated compounds.
 */
function tokenMatches(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length < 5) return false;
  return long.startsWith(short) && long.length - short.length <= 2;
}

function actionTokens(text: string): string[] {
  // A QUANTITY is part of the obligation and must survive tokenisation: "10"
  // and "20" are one character short of the word threshold, so dropping them
  // made "Panta 10 tonn af steypu" and "Panta 20 tonn af steypu" compare equal.
  return normaliseItemText(text)
    .split(TOKEN_SPLIT)
    .filter((token) => (token.length >= 3 || /\p{N}/u.test(token)) && !STOP_WORDS.has(token));
}

/** Does the wording carry a negation or a condition? */
function hasPolarityMarker(text: string): boolean {
  return POLARITY_MARKER.test(text);
}

/** Same words, order-insensitive. */
function tokensEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((token, index) => tokenMatches(token, right[index]));
}

/**
 * Every token of the smaller list appears in the larger one, and the smaller
 * list has at least two content words. This is the ONLY positive text match:
 * "Senda teikningar" / "Senda teikningar til Arkís" is one obligation wearing
 * two levels of detail, while "…fyrir kjallara" / "…fyrir þak" is not a subset
 * of either and must not merge.
 */
function tokensContained(a: string[], b: string[]): boolean {
  const [small, large] = a.length <= b.length ? [a, b] : [b, a];
  if (small.length < 2) return false;
  return small.every((token) => large.some((other) => tokenMatches(token, other)));
}

function sharedTokenCount(a: string[], b: string[]): number {
  const used = new Set<number>();
  let shared = 0;
  for (const token of a) {
    const hit = b.findIndex((other, index) => !used.has(index) && tokenMatches(token, other));
    if (hit >= 0) {
      used.add(hit);
      shared += 1;
    }
  }
  return shared;
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/giu;
const TASK_ID_TOKEN = /(?<!\p{L})task[:_]\s*([0-9a-f-]{36})(?![\p{L}\p{N}])/iu;

/** A task id the recorded action itself names. Never guessed from a near id. */
function storedTaskReference(text: string): string {
  const explicit = TASK_ID_TOKEN.exec(text);
  if (explicit) return explicit[1].toLowerCase();
  const any = UUID.exec(text);
  return any ? any[0].toLowerCase() : '';
}

// ── Action language ──────────────────────────────────────────────────────────

/**
 * A recorded item that is a DECISION/NOTE rather than an assignment. Only used
 * when the item carries no `actionBy`; an owner makes it an assignment whatever
 * the wording.
 */
const NOT_ACTION_MARKER =
  /(?<!\p{L})(?:ákveðið|samþykkt|niðurstaða|athugasemd|til\s+upplýsinga|kynnt)(?!\p{L})|\b(?:decided|agreed|noted|for\s+information|approved)\b/iu;

/**
 * Imperative / task-shaped language. Mirrors the artifact extractor's intent
 * (a stem followed by a past participle is a DESCRIPTION, not an action), and
 * adds the English forms. Used only to ADMIT an item without an owner.
 */
const ACTION_LANGUAGE: RegExp[] = [
  /(?<!\p{L})(?:tryggja|sannreyna|kaupa|panta|senda|svara|skila|leysa|fylgja|athuga|staðfesta|samþykkja|ljúka|hefja|loka|uppfæra|skrá|kalla|boða|fundarboða|meta|útbúa|setja|ákveða|biðja|láta|athug)(?!ð(?!u(?!\p{L})))\p{L}*/iu,
  /\b(?:confirm|verify|ensure|order|send|answer|reply|submit|resolve|check|approve|complete|start|begin|close|update|log|schedule|book|review|prepare|decide|request|follow\s+up|coordinate|procure|install|inspect|test)\b/i,
];

function looksLikeAction(text: string, owner: string): boolean {
  if (owner.trim()) return true;
  return ACTION_LANGUAGE.some((pattern) => pattern.test(text));
}

function looksLikeDecision(text: string): boolean {
  return NOT_ACTION_MARKER.test(text);
}

// ── Raw meeting reading ──────────────────────────────────────────────────────

interface RawMeetingView {
  items: RawMeetingItem[];
  unreadable: boolean;
  unreadableReason: string;
  legacy: boolean;
  malformed: number;
}

function rawDataOf(record: OverviewMeetingMinutes): Record<string, unknown> | null {
  const raw: unknown = record?.data;
  if (raw === null || raw === undefined) return {};
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return {};
    try {
      const parsed = JSON.parse(text);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  return typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
}

/**
 * Read the SAVED blob exactly as `readRawMeetingCandidateView` does: `data.items`
 * is raw user data, a present non-array is an unreadable SOURCE (not an empty
 * meeting), and an entry that is not an object with readable text is malformed.
 * (That function lives in the extraction service, which pulls provider
 * plumbing; the contract is mirrored here in ten lines rather than importing it
 * into the read-only review path.)
 */
function readRawMeeting(record: OverviewMeetingMinutes): RawMeetingView {
  const raw = rawDataOf(record);
  if (raw === null) {
    return {
      items: [],
      unreadable: true,
      unreadableReason: 'the saved meeting data is not a readable object',
      legacy: false,
      malformed: 0,
    };
  }
  if (raw.items !== undefined && !Array.isArray(raw.items)) {
    return {
      items: [],
      unreadable: true,
      unreadableReason: 'the saved items value is not an array',
      legacy: false,
      malformed: 0,
    };
  }
  const rawItems: unknown[] = Array.isArray(raw.items) ? raw.items : [];
  const items: RawMeetingItem[] = [];
  let malformed = 0;
  for (const entry of rawItems) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      malformed += 1;
      continue;
    }
    items.push(entry as RawMeetingItem);
  }
  const legacy =
    rawItems.length === 0 &&
    (Array.isArray(raw.decisions) || Array.isArray(raw.actionItems));
  return { items, unreadable: false, unreadableReason: '', legacy, malformed };
}

function textOf(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

/**
 * The recorded action as a person reads it. `topic` + `content` are the saved
 * fields the register renders; a legacy `text` field is read as a fallback so an
 * older record is not invisible.
 */
function itemTextOf(item: RawMeetingItem): string {
  const topic = textOf(item.topic).trim();
  const content = textOf(item.content).trim();
  const legacyText = textOf((item as Record<string, unknown>).text).trim();
  if (topic && content) return `${topic} — ${content}`;
  return content || topic || legacyText;
}

function clampText(value: string, max = MAX_REVIEW_ACTION_TEXT): string {
  const collapsed = String(value ?? '').replace(/\s+/gu, ' ').trim();
  const chars = Array.from(collapsed);
  return chars.length <= max ? collapsed : `${chars.slice(0, max).join('')}…`;
}

function endOfDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
}

function isoDayOf(value: unknown): string {
  const raw = textOf(value).trim();
  if (!raw) return '';
  return parseIsoDay(raw) === null ? '' : raw;
}

function dayOfTimestamp(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '';
  const d = new Date(ms);
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
}

// ── Reconciliation ───────────────────────────────────────────────────────────

interface TaskRef {
  id: string;
  title: string;
  status: string;
  assignee: string;
  dueDay: string;
  tokens: string[];
}

function taskRefs(tasks: OverviewTask[], projectId: string): TaskRef[] {
  return tasks
    .filter((task) => String(task.projectId ?? '') === projectId)
    .map((task) => {
      const title = String(task.title ?? '').trim();
      return {
        id: String(task.id ?? ''),
        title: title || '(untitled task)',
        status: String(task.status ?? ''),
        assignee: String(task.assignee ?? '').trim(),
        dueDay: dayOfTimestamp(task.dueDate),
        tokens: actionTokens(title),
      };
    })
    .filter((task) => task.id !== '');
}

function sameOwner(a: string, b: string): boolean {
  return Boolean(a) && Boolean(b) && a.trim().toLowerCase() === b.trim().toLowerCase();
}

function matchFromTask(
  task: TaskRef,
  basis: ReviewActionMatch['basis'],
  owner: string,
  requiredDate: string
): ReviewActionMatch {
  const corroboration: ReviewActionMatch['corroboration'] = [];
  if (sameOwner(owner, task.assignee)) corroboration.push('owner');
  if (requiredDate && task.dueDay && requiredDate === task.dueDay) corroboration.push('due_date');
  return {
    taskId: task.id,
    taskTitle: task.title,
    taskStatus: task.status,
    basis,
    corroboration,
  };
}

interface TextMatch {
  task: TaskRef;
  basis: 'exact_text' | 'strong_text';
}

/** The ONE conservative text match. See the module doc for why it is strict. */
function findTextMatch(text: string, tasks: TaskRef[]): TextMatch | null {
  const mine = actionTokens(text);
  if (mine.length === 0) return null;
  const minePolarity = hasPolarityMarker(text);
  let strong: TextMatch | null = null;
  for (const task of tasks) {
    if (task.tokens.length === 0) continue;
    // Same words, opposite obligation: never merge them.
    if (hasPolarityMarker(task.title) !== minePolarity) continue;
    if (tokensEqual(mine, task.tokens)) return { task, basis: 'exact_text' };
    if (!strong && tokensContained(mine, task.tokens)) {
      strong = { task, basis: 'strong_text' };
    }
  }
  return strong;
}

interface SimilarTask {
  task: TaskRef;
  shared: number;
}

/** A near-miss: two or more shared content words, but not a supported match. */
function findSimilarTask(text: string, tasks: TaskRef[]): SimilarTask | null {
  const mine = actionTokens(text);
  if (mine.length < 2) return null;
  let best: SimilarTask | null = null;
  for (const task of tasks) {
    if (task.tokens.length === 0) continue;
    const shared = sharedTokenCount(mine, task.tokens);
    if (shared < 2) continue;
    if (tokensEqual(mine, task.tokens) || tokensContained(mine, task.tokens)) continue;
    if (!best || shared > best.shared) best = { task, shared };
  }
  return best;
}

function meetingLabelOf(record: OverviewMeetingMinutes): string {
  return (
    String(record.title ?? '').trim() ||
    String(record.meetingTitle ?? '').trim() ||
    (String(record.meetingNo ?? '').trim()
      ? `Meeting ${String(record.meetingNo).trim()}`
      : '(untitled minutes)')
  );
}

function meetingDayOf(record: OverviewMeetingMinutes): string {
  const fromColumn = textOf(record.meetingDate).trim();
  if (fromColumn && parseIsoDay(fromColumn) !== null) return fromColumn;
  const raw = rawDataOf(record);
  const fromData = raw ? textOf(raw.date).trim() : '';
  return fromData && parseIsoDay(fromData) !== null ? fromData : '';
}

function meetingEvidence(meetingId: string, label: string): ReviewEvidenceRef {
  return { source: 'meeting_minutes', id: meetingId, label };
}

export function reconcileMeetingActions(
  input: ReconcileMeetingActionsInput
): ReconciliationResult {
  const projectId = String(input.projectId ?? '').trim();
  const tasks = taskRefs(input.tasks, projectId);
  const taskById = new Map(tasks.map((task) => [task.id.toLowerCase(), task] as const));
  const minutes = input.meetingMinutes.filter(
    (record) => String(record.projectId ?? '') === projectId
  );

  const proposalByItem = new Map<string, AtlasActionProposal>();
  for (const proposal of input.proposals) {
    if (String(proposal.projectId ?? '') !== projectId) continue;
    if (String(proposal.sourceKind ?? '') !== 'meeting') continue;
    const key = `${proposal.sourceMeetingId}\u0000${proposal.sourceItemToken}`;
    if (!proposal.sourceMeetingId || !proposal.sourceItemToken) continue;
    const existing = proposalByItem.get(key);
    // An applied row is the strongest provenance; otherwise keep the newest.
    if (!existing || (existing.status !== 'applied' && proposal.status === 'applied')) {
      proposalByItem.set(key, proposal);
    }
  }

  const unknowns: string[] = [];
  const attention: ReviewAttentionItem[] = [];
  const items: ReviewActionItem[] = [];
  const totals = {
    recorded: 0,
    represented: 0,
    unrepresented: 0,
    uncertain: 0,
    notAction: 0,
  };
  let meetingsUnreadable = 0;
  let legacyMeetings = 0;
  let malformedItems = 0;

  if (input.minutesFailed) {
    unknowns.push(
      `The meeting minutes could not be read (${input.minutesError ?? 'no reason recorded'}); ` +
        'the recorded actions are UNKNOWN, not zero.'
    );
    attention.push({
      code: 'reconciliation_unavailable',
      label: 'Meeting-action reconciliation is UNKNOWN',
      detail:
        'The meeting-minutes register could not be read, so recorded actions could not be compared with tasks.',
      evidence: [],
    });
  }
  if (input.proposalsFailed) {
    unknowns.push(
      `The stored meeting-proposal links could not be read (${input.proposalsError ?? 'no reason recorded'}); ` +
        'action matching used text and explicit references only.'
    );
  }

  for (const record of minutes) {
    const meetingId = String(record.id ?? '').trim();
    const label = meetingLabelOf(record);
    const meetingDay = meetingDayOf(record);
    const raw = readRawMeeting(record);

    if (raw.unreadable) {
      meetingsUnreadable += 1;
      unknowns.push(
        `Meeting minutes "${label}" could not be read (${raw.unreadableReason}); ` +
          'its recorded actions are UNKNOWN, not zero.'
      );
      attention.push({
        code: 'unreadable_meeting',
        label: `Unreadable meeting record: ${label}`,
        detail:
          'The saved meeting blob is not readable, so its action items cannot be reconciled. ' +
          'This is a source limitation, not a meeting with no actions.',
        evidence: [meetingEvidence(meetingId, label)],
      });
      continue;
    }
    if (raw.malformed > 0) {
      malformedItems += raw.malformed;
      unknowns.push(
        `${raw.malformed} saved item(s) in "${label}" are structurally unreadable; ` +
          'they are not listed as actions.'
      );
    }
    if (raw.legacy) {
      // A legacy record's items are not identity-addressable. It is reported as
      // a source limitation rather than parsed into pseudo-items: an action read
      // out of `actionItems[]` cannot be linked back to the record.
      legacyMeetings += 1;
      unknowns.push(
        `Meeting minutes "${label}" still store actions in the legacy decisions/actionItems shape; ` +
          'those actions are report-only until the minutes are saved once and cannot be reconciled by identity.'
      );
      continue;
    }

    const persistedIds = new Set<string>();
    for (const item of raw.items) {
      const id = textOf(item.id).trim();
      if (id) persistedIds.add(id);
    }
    const identities = resolveMeetingItemIdentities(raw.items, persistedIds);

    raw.items.forEach((item, index) => {
      const identity = identities[index];
      const text = clampText(itemTextOf(item));
      if (!text) {
        // `resolveMeetingItemIdentities` still describes it; there is nothing to
        // quote, so it is a malformed source row, never a silent non-action.
        malformedItems += 1;
        unknowns.push(
          `A saved item in "${label}" is structurally unreadable (no readable text); it cannot be reviewed as an action.`
        );
        return;
      }
      const owner = textOf(item.actionBy).trim();
      const requiredDate = isoDayOf(item.dateRequired);
      const proposal = identity.token
        ? proposalByItem.get(`${meetingId}\u0000${identity.token}`) ?? null
        : null;
      const recorded: ReviewActionItem = {
        meetingId,
        meetingLabel: label,
        meetingDay,
        itemToken: identity.token,
        itemRef: identity.itemRef,
        itemNo: textOf(item.itemNo).trim(),
        text,
        owner,
        requiredDate,
        classification: 'uncertain',
        representedBy: null,
        uncertaintyReason: '',
        proposal: proposal ? { id: String(proposal.id), status: String(proposal.status) } : null,
      };

      // 1. A record that is provably NOT an assignment (no owner, decision
      //    wording). Established before any matching so a decision is never
      //    reported as an unrepresented action.
      if (!owner && looksLikeDecision(text)) {
        recorded.classification = 'not_an_action';
        recorded.uncertaintyReason =
          'the item is recorded as a decision/note and names no owner, so it is not treated as an assignment';
        items.push(recorded);
        totals.recorded += 1;
        totals.notAction += 1;
        return;
      }

      // 2. Explicit stored task/action reference, then the existing proposal
      //    provenance mapping, then a strong text match. First positive evidence
      //    wins; none of these is a guess.
      const referenceId = storedTaskReference(text);
      const referenceTask = referenceId ? taskById.get(referenceId) : undefined;
      if (referenceTask) {
        recorded.classification = 'represented';
        recorded.representedBy = matchFromTask(
          referenceTask,
          'stored_reference',
          owner,
          requiredDate
        );
        items.push(recorded);
        totals.recorded += 1;
        totals.represented += 1;
        return;
      }
      if (referenceId) {
        // The id is explicit but not a task of THIS project. Never resolve it
        // anywhere else: that would be a cross-project read.
        recorded.uncertaintyReason =
          'the item names a stored id that is not a task in this project, so it was not matched across projects';
      }

      if (proposal && String(proposal.status) === 'applied') {
        const task = proposal.resultId ? taskById.get(String(proposal.resultId).toLowerCase()) : undefined;
        if (task) {
          recorded.classification = 'represented';
          recorded.representedBy = matchFromTask(task, 'proposal_link', owner, requiredDate);
          items.push(recorded);
          totals.recorded += 1;
          totals.represented += 1;
          return;
        }
        recorded.uncertaintyReason =
          'an applied meeting proposal exists, but the task it recorded is not in this project\'s task list';
      }

      const textMatch = findTextMatch(text, tasks);
      if (textMatch) {
        recorded.classification = 'represented';
        recorded.representedBy = matchFromTask(
          textMatch.task,
          textMatch.basis,
          owner,
          requiredDate
        );
        items.push(recorded);
        totals.recorded += 1;
        totals.represented += 1;
        return;
      }

      const similar = findSimilarTask(text, tasks);
      if (similar) {
        const corroboration: string[] = [];
        if (sameOwner(owner, similar.task.assignee)) corroboration.push('the same owner');
        if (requiredDate && similar.task.dueDay && requiredDate === similar.task.dueDay) {
          corroboration.push('the same required date');
        }
        recorded.classification = 'uncertain';
        const previous = recorded.uncertaintyReason;
        recorded.uncertaintyReason =
          `a task ("${clampText(similar.task.title, 120)}") shares ${similar.shared} content word(s)` +
          (corroboration.length ? ` and has ${corroboration.join(' and ')}` : '') +
          ', but the descriptions differ; this is not proof they are the same obligation.' +
          (previous ? ` ${previous.charAt(0).toUpperCase()}${previous.slice(1)}` : '');
        items.push(recorded);
        totals.recorded += 1;
        totals.uncertain += 1;
        return;
      }

      if (!identity.token) {
        // No stable saved identity: a positive later action would be
        // unaddressable, so this is `uncertain` rather than a candidate (the B3
        // rule that a tokenless item is needs_review, not an action).
        recorded.classification = 'uncertain';
        recorded.uncertaintyReason =
          identity.reason ||
          'the saved item has no stable identity, so it cannot be reconciled reliably';
        items.push(recorded);
        totals.recorded += 1;
        totals.uncertain += 1;
        return;
      }

      if (!owner && !looksLikeAction(text, owner)) {
        recorded.classification = 'uncertain';
        recorded.uncertaintyReason =
          'the record names no owner and carries no action language, so it cannot be established as an assignment';
        items.push(recorded);
        totals.recorded += 1;
        totals.uncertain += 1;
        return;
      }

      recorded.classification = 'unrepresented_candidate';
      recorded.uncertaintyReason =
        'no task, stored reference or proposal link was found; this is a candidate, not proof that a task is missing';
      items.push(recorded);
      totals.recorded += 1;
      totals.unrepresented += 1;
    });
  }

  // Attention is computed from the reconciliation above plus the recorded
  // required dates. An old meeting is NEVER evidence that its action is done.
  for (const item of items) {
    if (item.classification !== 'unrepresented_candidate') continue;
    const due = item.requiredDate ? parseIsoDay(item.requiredDate) : null;
    const overdue = due !== null && endOfDay(due) < input.now;
    attention.push({
      code: overdue ? 'unrepresented_action_due' : 'unrepresented_action',
      label: `${overdue ? 'Recorded action past its required date' : 'Recorded action'} with no matching task: ${clampText(
        item.text,
        120
      )}`,
      detail:
        `${item.owner ? `Owner ${item.owner}; ` : ''}` +
        (item.requiredDate ? `required ${item.requiredDate}; ` : 'no required date recorded; ') +
        'no task in this project represents it. This is an application-computed candidate — the minutes do not record whether it was done elsewhere.',
      evidence: [
        { source: 'meeting_minutes', id: item.meetingId, label: item.meetingLabel },
        ...(item.proposal
          ? [{ source: 'action_proposals' as const, id: item.proposal.id, label: `proposal ${item.proposal.status}` }]
          : []),
      ],
    });
  }
  attention.sort((a, b) => {
    const rank = (code: ReviewAttentionItem['code']) =>
      code === 'unrepresented_action_due' ? 0 : code === 'unrepresented_action' ? 1 : 2;
    return rank(a.code) - rank(b.code) || a.label.localeCompare(b.label);
  });

  const listed = items.slice(0, MAX_REVIEW_ACTION_ITEMS);
  return {
    items: listed,
    totals,
    meetingsConsidered: minutes.length,
    meetingsUnreadable,
    legacyMeetings,
    malformedItems,
    itemsOmitted: Math.max(0, items.length - listed.length),
    attention: attention.slice(0, MAX_REVIEW_ATTENTION),
    sources: {
      meeting_minutes: input.minutesFailed
        ? { state: 'failed', error: input.minutesError ?? 'no reason recorded' }
        : { state: 'read' },
      action_proposals: input.proposalsFailed
        ? { state: 'failed', error: input.proposalsError ?? 'no reason recorded' }
        : { state: 'read' },
    },
    unknowns,
  };
}

/** Exported for tests: the exact text the matcher compares. */
export function reviewComparableTokens(text: string): string[] {
  return actionTokens(text);
}
