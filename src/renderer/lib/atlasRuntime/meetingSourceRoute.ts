/**
 * Deterministic routing for "link this Notebook meeting document to the
 * meeting" (2026-11-10).
 *
 * The capability router, the chat grant and the `attach_meeting_minutes`
 * handler already existed and are proven. What remained was model reliability:
 * the natural Icelandic request ("ég setti fundargerð inn í Notebook … Tengdu
 * hana við réttan fund") sometimes only LISTED notebooks and meetings and wrote
 * nothing, so the owner had to repeat the identical instruction (1 of 4 live
 * first turns completed on 2026-11-10).
 *
 * A request of this shape is not ambiguous to the APPLICATION: it carries an
 * attach verb, a meeting/minutes noun and a document/source object. When the
 * app can also resolve exactly ONE Notebook meeting document and exactly ONE
 * matching meeting inside the project the surface already established, the
 * association is certain and the app performs it through the ONE existing
 * handler. When either side is ambiguous, the route asks a focused question and
 * writes nothing — it never guesses.
 *
 * **This module EXECUTES NOTHING and reads no IPC.** It classifies the
 * operator's instruction and provides the pure matching used to resolve a
 * document and a meeting. The controller owns the reads, the project lifecycle
 * authority and the tool execution; `attach_meeting_minutes` still re-resolves
 * the meeting, proves the Notebook document belongs to the project, checks the
 * project lifecycle and reads the association back.
 *
 * Deliberately narrow, and the tests pin each exclusion:
 *   • a question ("Should I attach …?") — not an instruction;
 *   • a no-write / prohibition request — `intent.noWrite`;
 *   • creating or booking a meeting ("búðu til fund …") — the event would not
 *     exist yet;
 *   • a structural document edit ("tengdu kaflann við innganginn") — no meeting
 *     noun;
 *   • a turn with pasted document content — the attached material is not an
 *     instruction.
 */

import type { TurnIntent } from './intent';
import type { ProjectScopeState } from './entityPreflight';
import { findQuotedSpans } from './quotedSpans';

export type MeetingSourceProjectBasis = 'named' | 'active';

export interface MeetingSourceLinkInput {
  /** The operator's own INSTRUCTION half. Never a document body or model prose. */
  message: string;
  /** The turn's classified intent. */
  intent: TurnIntent;
  /** The project the app resolved from the operator's message, if any. */
  projectScope: ProjectScopeState;
  /** The project the surface has open, if any. */
  activeProjectId?: string;
  /** The turn carries attached/pasted document material. */
  hasInlineDocument?: boolean;
}

export interface MeetingSourceLinkRoute {
  matched: boolean;
  reason: string;
  projectBasis?: MeetingSourceProjectBasis;
}

const NOT_ROUTED: MeetingSourceLinkRoute = {
  matched: false,
  reason: 'not a Notebook-document → meeting link request',
};

/** A meeting/minutes noun (singular, plural, the Icelandic inflections).
 *  The `fund…` group deliberately matches a COMPOUND suffix
 *  ("Hönnunarfundur"), which is how a real minutes filename is written. */
const MEETING_NOUN =
  /fundarger\p{L}*|fund(?:ur|inn|inum|i|ir|um|ar|a|sins|anna|unum|s)(?!\p{L})|\bmeeting\s+minutes?\b|\bmeetings?\b|\bminutes\b/iu;

/** An attach/link verb — what files a document against a meeting. */
const ATTACH_VERB =
  /(?<!\p{L})(?:tengdu|tengja|tengið|hengdu|hengja|festu|festa|festið|skráðu(?:\s+\p{L}+){0,4}\s+við|skrá(?:\s+\p{L}+){0,4}\s+við)(?!\p{L})|\b(?:attach|link|associate)\b/iu;

/** The object being attached: a document/source, never a bare meeting. */
const DOCUMENT_NOUN =
  /(?<!\p{L})(?:skjal\p{L}*|skjöl\p{L}*|notebook|source|mappa|möppu|möppunni|file|document\p{L}*|fundargerðarskjal\p{L}*)(?!\p{L})|\b(?:document|notebook|source|file)s?\b/iu;

/** A request that brings a NEW meeting into existence — never this route. */
const CREATE_MEETING =
  /(?<!\p{L})(?:búðu\s+til|búa\s+til|stofnaðu|stofna)\s+(?:\p{L}+\s+){0,3}?(?:fund|fundi|fundar)\p{L}*|\b(?:create|make|schedule|book)\b[^.!?\n]{0,40}\b(?:a\s+)?(?:new\s+)?meeting\b/iu;

/** A document-authoring request is not an attach. */
const DOCUMENT_AUTHORING =
  /\b(?:write|create|draft|make|generate|produce|compose)\b[^.!?\n]{0,80}\b(?:minutes|meeting\s+minutes|document|report)\b|(?<!\p{L})(?:skrifa\p{L}*|búðu|bua?ðu|gerðu|framleiddu|smiðaðu)(?!\p{L})[^.!?\n]{0,80}(?:fundargerð\p{L}*|skjal\p{L}*|skýrsl\p{L}*)(?!\p{L})/iu;

/** A file extension makes a token a document reference rather than a meeting. */
const FILE_EXTENSION = /\.(?:pdf|docx?|xlsx?|pptx?|txt|md|csv|rtf|odt|png|jpe?g)\b/iu;

export function classifyMeetingSourceLinkRequest(
  input: MeetingSourceLinkInput
): MeetingSourceLinkRoute {
  const message = String(input.message ?? '').trim();
  if (!message) return NOT_ROUTED;
  if (input.hasInlineDocument) {
    return { matched: false, reason: 'a document turn is not an attach instruction' };
  }
  if (input.intent?.noWrite) {
    return { matched: false, reason: 'the request forbids changes' };
  }
  if (message.endsWith('?')) {
    return { matched: false, reason: 'a question is not an attach instruction' };
  }
  if (!input.intent?.registers?.has('meeting') && !MEETING_NOUN.test(message)) {
    return NOT_ROUTED;
  }
  if (!MEETING_NOUN.test(message) || !ATTACH_VERB.test(message)) {
    return { matched: false, reason: 'the message does not attach a document to a meeting' };
  }
  if (!DOCUMENT_NOUN.test(message)) {
    return {
      matched: false,
      reason: 'the object being attached is not named as a document/source',
    };
  }
  if (CREATE_MEETING.test(message)) {
    return { matched: false, reason: 'the request would create or book a meeting' };
  }
  if (DOCUMENT_AUTHORING.test(message)) {
    return { matched: false, reason: 'the request asks for a document to be authored' };
  }
  // A link is a WRITE. A read-shaped turn is left to the ordinary path.
  if (input.intent?.verb !== 'write') {
    return { matched: false, reason: 'the request is not classified as a change' };
  }
  if (input.projectScope?.kind === 'ambiguous') {
    return { matched: false, reason: 'the project reference is ambiguous' };
  }
  if (input.projectScope?.kind === 'explicit_unresolved') {
    return { matched: false, reason: 'the named project did not resolve' };
  }
  if (input.projectScope?.kind === 'trusted') {
    return {
      matched: true,
      reason: "the request links a Notebook document to a named project's meeting",
      projectBasis: 'named',
    };
  }
  if (String(input.activeProjectId ?? '').trim()) {
    return {
      matched: true,
      reason: 'the request links a Notebook document to a meeting on the open project',
      projectBasis: 'active',
    };
  }
  return {
    matched: false,
    reason: 'no project is established for the link',
  };
}

// ── Pure matching: which meeting does this document name? ────────────────────

export interface MatchableEvent {
  id: string;
  title?: string | null;
  startDate?: number | string | null;
  projectId?: string | null;
}

export interface MatchableDocument {
  id: string;
  name?: string | null;
}

export interface MeetingMatch {
  kind: 'resolved' | 'ambiguous' | 'none';
  event?: MatchableEvent;
  candidates: MatchableEvent[];
  /** The shared significant tokens, for the explanation and the log. */
  shared: string[];
}

/** Words that carry no identity — two meeting notes share all of them. */
const STOPWORDS = new Set([
  'fundur', 'fundi', 'fundinn', 'fundar', 'fundum', 'fundir', 'fundanna',
  'fundargerð', 'fundargerd', 'fundargerðir', 'fundargerdir',
  'meeting', 'meetings', 'minute', 'minutes',
  'nr', 'no', 'number', 'skjal', 'skjalið', 'skjalid', 'document', 'documents',
  'the', 'and', 'for', 'with', 'this', 'that', 'from', 'into',
  'og', 'við', 'vid', 'fyrir', 'þetta', 'thetta', 'þennan', 'thennan',
  'hinn', 'hin', 'hið', 'sem', 'til', 'um', 'af', 'í', 'i', 'að', 'ad',
]);

/** Lowercase, split on every non-letter/digit run, drop identity-free words. */
export function significantTokens(text: string): string[] {
  const out: string[] = [];
  for (const raw of String(text ?? '').normalize('NFC').toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    const token = raw.trim();
    if (!token) continue;
    if (token.length < 2 && !/\d/u.test(token)) continue;
    if (STOPWORDS.has(token)) continue;
    if (!out.includes(token)) out.push(token);
  }
  return out;
}

/** A meeting-kind document: its NAME says it is a meeting record. */
export function isMeetingDocumentName(name: string): boolean {
  return MEETING_NOUN.test(String(name ?? ''));
}

/** A single digit-bearing token ("006") is a stable meeting identity. */
function isNumericToken(token: string): boolean {
  return /\d/u.test(token);
}

/**
 * Match one document name against the project's meetings.
 *
 * The signal is lexical and deterministic: a PM writes the meeting's own words
 * in the filename ("Hönnunarfundur 006"), and the calendar event carries the
 * same. Two shared identity tokens, or one shared numeric token plus a meeting
 * name, is a subject; one shared word is a coincidence and is not a match.
 */
export function matchMeetingForDocument(
  documentName: string,
  events: readonly MatchableEvent[]
): MeetingMatch {
  const docTokens = significantTokens(documentName);
  if (docTokens.length === 0) return { kind: 'none', candidates: [], shared: [] };

  const scored: Array<{ event: MatchableEvent; shared: string[]; score: number }> = [];
  for (const event of events) {
    const eventTokens = significantTokens(String(event.title ?? ''));
    const shared = docTokens.filter((token) => eventTokens.includes(token));
    if (shared.length === 0) continue;
    const numeric = shared.some(isNumericToken);
    const strong = shared.filter((token) => token.length >= 4 && !isNumericToken(token)).length;
    const matched = shared.length >= 2 || (numeric && strong >= 1);
    if (!matched) continue;
    const score = shared.length + (numeric ? 1 : 0) + strong;
    scored.push({ event, shared, score });
  }

  if (scored.length === 0) return { kind: 'none', candidates: [], shared: [] };
  scored.sort((a, b) => b.score - a.score);
  const best = scored.filter((s) => s.score === scored[0].score);
  if (best.length === 1) {
    return { kind: 'resolved', event: best[0].event, candidates: [best[0].event], shared: best[0].shared };
  }
  return { kind: 'ambiguous', candidates: best.map((s) => s.event), shared: scored[0].shared };
}

/** One quoted value with its delimiters removed. */
export function quotedValues(message: string): string[] {
  return findQuotedSpans(String(message ?? '')).map((span) =>
    span.text.replace(/^[^\p{L}\p{N}]+/u, '').replace(/[^\p{L}\p{N}]+$/u, '').trim()
  ).filter(Boolean);
}

function norm(value: unknown): string {
  return String(value ?? '').normalize('NFC').trim().toLowerCase();
}

/**
 * Documents explicitly named by the operator: a quoted filename, or a document
 * name (>= 6 chars) written out in the message. Only exact/containment matches
 * count — a fragment is not an identification.
 */
export function documentsNamedInMessage(
  message: string,
  documents: readonly MatchableDocument[]
): MatchableDocument[] {
  const text = norm(message);
  const quotes = quotedValues(message).map(norm).filter(Boolean);
  const matches = new Map<string, MatchableDocument>();
  for (const doc of documents) {
    const name = norm(doc.name);
    if (!name || name.length < 4) continue;
    const named = quotes.some((q) => q === name || (q.length >= 6 && (q.includes(name) || name.includes(q))));
    const written = name.length >= 6 && text.includes(name);
    if (named || written) matches.set(doc.id, doc);
  }
  return [...matches.values()];
}

/**
 * Meetings explicitly named by the operator: an event title quoted or written
 * out (>= 6 chars). Returns the matched events and any quoted span that LOOKS
 * like a meeting but matches none — that is an unresolved explicit reference and
 * must be refused rather than replaced with a different meeting.
 */
export function meetingsNamedInMessage(
  message: string,
  events: readonly MatchableEvent[]
): { matches: MatchableEvent[]; unresolved: string[] } {
  const text = norm(message);
  const quotes = quotedValues(message);
  const matches = new Map<string, MatchableEvent>();
  const consumed = new Set<string>();
  for (const event of events) {
    const title = norm(event.title);
    if (!title || title.length < 6) continue;
    const quoted = quotes.some((q) => {
      const qn = norm(q);
      const hit = qn === title || (qn.length >= 6 && (qn.includes(title) || title.includes(qn)));
      if (hit) consumed.add(qn);
      return hit;
    });
    if (quoted || text.includes(title)) matches.set(event.id, event);
  }
  const unresolved = quotes.filter((q) => {
    const qn = norm(q);
    if (!qn || consumed.has(qn)) return false;
    if (FILE_EXTENSION.test(qn)) return false;
    return MEETING_NOUN.test(qn);
  });
  return { matches: [...matches.values()], unresolved };
}

/** Does a document name carry a file extension (a document, not a meeting)? */
export function looksLikeDocumentReference(value: string): boolean {
  return FILE_EXTENSION.test(String(value ?? ''));
}
