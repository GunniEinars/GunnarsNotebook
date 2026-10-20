/**
 * Meeting-minutes PASTE analysis — the ONE owner of what the model's reply means
 * and of which facts are authoritative.
 *
 * Reconstructed failure (Calendar → Fundargerð → Paste): the first attempt for a
 * 29 September meeting produced correct minutes; a second attempt a week later,
 * for the 6 October occurrence of the same recurring meeting, produced minutes
 * that did not match the selected meeting. The pipeline below is what made that
 * possible — and every rule here exists to close one of its holes:
 *
 *   • The Paste path built the draft from the MODEL's extraction and only
 *     overrode `date`. The meeting title, project number/name, meeting number and
 *     the event association all came from the model's reading of the pasted text,
 *     so text that quotes the previous meeting ("samkvæmt fundi 29. sept") could
 *     silently replace the identity of the meeting being documented.
 *   • `sourceEventId` was set when the dialog opened and then DROPPED the moment
 *     the paste was analysed, so pasted minutes were never exactly linked to the
 *     selected Calendar occurrence.
 *   • A malformed or truncated model reply parsed to `{}` and was accepted as an
 *     empty draft — the failure looked like an empty form, not an error.
 *
 * The rules, deliberately deterministic (never left to the model):
 *   1. When the dialog is bound to a Calendar meeting, that meeting's identity —
 *      date, title, project, and the stable occurrence key — is authoritative and
 *      cannot be overwritten by anything the model extracted.
 *   2. Model content (items, decisions, attendees, technical references) is kept
 *      verbatim; only identity fields are forced.
 *   3. An unusable reply is REPORTED, with a code the caller turns into a visible
 *      retry — it is never silently converted into an empty form.
 *   4. The meeting NUMBER is identity too. A pasted document routinely quotes the
 *      previous meeting by number, so an extracted number is only trusted when
 *      the selected meeting carries an authoritative one; otherwise it is kept
 *      but flagged UNVERIFIED for human review, and never invented into a
 *      sequence.
 *   5. A reply cut off at the output budget is a FAILURE, not a partial draft —
 *      the input is preserved for a retry and the user is told in their language.
 *   6. A meeting long enough to outrun ANY single output budget is analysed in
 *      BOUNDED PARTS and the parts are consolidated deterministically — never
 *      summarised a second time, which would silently drop detail (see
 *      `segmentMeetingSource` / `mergeSegmentResults`).
 *
 * All of it is pure: no IPC, no store, no provider. The model call is INJECTED
 * (`analyzeMeetingMinutes` takes a `callModel`), so the whole orchestration —
 * single pass, fallback, per-part calls, consolidation, cancellation — is
 * testable here without a provider.
 */

import {
  coerceMeeting,
  type MeetingAttendee,
  type MeetingItem,
  type MeetingLanguage,
  type MeetingMinutesData,
} from '../components/meetings/meetingMinutesTypes';

// ── Event context (authoritative identity) ────────────────────────────────────

/**
 * The selected Calendar meeting's own facts. Only the fields present are forced;
 * `sourceEventId` is the STABLE occurrence key (`<base>#<YYYY-MM-DD>` for a
 * virtual occurrence), never the client-generated `-recur-<n>` display id.
 */
export interface MeetingEventContext {
  title?: string;
  /** YYYY-MM-DD — the date of the meeting being documented. */
  date?: string;
  /**
   * The meeting number from an AUTHORITATIVE source (the selected meeting's own
   * record), when one exists. Only an authoritative number may be forced; an
   * extracted number is flagged unverified instead (see `applyEventContext`).
   */
  meetingNo?: string;
  projectName?: string;
  projectNo?: string;
  sourceEventId?: string;
  location?: string;
  timeStart?: string;
  timeEnd?: string;
  attendees?: string[];
}

// ── Parsing ───────────────────────────────────────────────────────────────────

/** Strip a `think` block and a surrounding code fence from a model reply. */
function stripEnvelope(raw: unknown): string {
  const s = String(raw ?? '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  return s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/i, '').trim();
}

/**
 * Tolerant object parse — the advisory "Atlas greining" path may legitimately
 * return nothing, so a failure yields `{}`. NEVER use this for the extraction
 * path: a failed parse there must be an error, not an empty meeting.
 */
export function parseJsonObject(raw: string): any {
  const s = stripEnvelope(raw);
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return {};
  try {
    return JSON.parse(s.slice(start, end + 1));
  } catch {
    return {};
  }
}

/**
 * Strict parse for the extraction path. Reports failure rather than returning
 * `{}` — that difference is what turns a truncated reply into a visible retry
 * instead of a silently empty draft.
 */
export function parseExtractionObject(raw: string): { ok: true; value: any } | { ok: false } {
  const s = stripEnvelope(raw);
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return { ok: false };
  try {
    const value = JSON.parse(s.slice(start, end + 1));
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false };
    return { ok: true, value };
  } catch {
    // A truncated array/object is the ordinary failure for a large meeting that
    // outran the output budget — it lands here, never in an empty draft.
    return { ok: false };
  }
}

// ── Extraction prompt ─────────────────────────────────────────────────────────

/**
 * A numbered part of a source that had to be analysed in pieces. The part
 * boundary is chosen by the APP (`segmentMeetingSource`), never by the model:
 * the model is told which part it is looking at and told not to invent content
 * for the others.
 */
export interface PromptPart {
  /** 0-based part index. */
  index: number;
  /** Total parts in this analysis. */
  total: number;
  /** The heading that begins this part, when one was detected. */
  heading?: string;
}

/**
 * The extraction instruction. Deliberately narrow (a JSON extractor, not a
 * persona) and grounded: it must not translate, must not invent, and must keep
 * the meeting's OWN date separate from every date mentioned in the discussion.
 *
 * `part` is present only for the bounded multi-part path; the rules are IDENTICAL
 * across parts so the extracted sections stay comparable and in source order.
 */
export function buildMeetingExtractionPrompt(
  text: string,
  detectedLang: MeetingLanguage,
  part?: PromptPart,
): string {
  const langRule = detectedLang === 'is'
    ? `\nLANGUAGE RULE (ABSOLUTE): The meeting text is written in Icelandic. Every string field in the JSON output MUST be written in Icelandic, exactly as found in the source text. Do NOT translate to English.`
    : '';
  const partRule = part
    ? `\nSEGMENT RULE (ABSOLUTE): This is PART ${part.index + 1} OF ${part.total} of one longer meeting document. Extract ONLY what appears in the text below — never invent content for the other parts and never renumber this meeting's parts. Keep your part's own heading as the topic of its first item when one is present.${part.heading ? ` This part begins with the heading: "${part.heading}".` : ''} If this part contains no agenda items and no attendees, return an empty "items" array — do NOT fabricate.`
    : '';
  return `Extract all structured data from the following meeting minutes text into this JSON schema.
Preserve all original language text exactly as written — including Icelandic engineering and project terminology, drawing numbers and document references (e.g. "Teikning A-101", "Verkþáttur 3.2", "kafli 4.2") and people's names.
Return ONLY valid JSON, no explanations.${langRule}${partRule}

DATE RULE (ABSOLUTE): "date" is the date of THIS meeting only — taken from the meeting header. NEVER use a date mentioned inside the discussion, a deadline, a previous meeting's date, or today's date. If the meeting date is not stated, leave "date" empty.

MEETING NUMBER RULE (ABSOLUTE): "meetingNo" is the number of THIS meeting only — taken from the meeting header (e.g. "Fundur nr. 003"). NEVER use a meeting number referenced inside the discussion, in a decision, or from a previous meeting ("á fundi 29. sept", "fundur nr. 002", "samkvæmt síðasta fundi"). If this meeting's own number is not stated in the header, leave "meetingNo" empty. Do NOT continue a numbering sequence.

GROUNDING RULE (ABSOLUTE): Extract ONLY from the text below. Never invent attendees, decisions, action items, owners or deadlines. If a value is not explicitly present, leave that field empty ("").

CRITICAL RULE FOR "items":
- One object per agenda section (fundarefni / dagskrárliður), in the order they appear.
- "topic" = the section heading only (e.g. "Raflagnir - RAF" or "Ákvarðanir verkkaupa").
- "content" = ALL detail under that section, as a single string with newlines between points, NOT truncated: umræður og staða mála, ákvarðanir, verkefni / aðgerðir (with their ábyrgðaraðilar and skilafrestir), and óútkljáð atriði. Include every point verbatim.
- "actionBy" = the responsible party ONLY when explicitly stated for an action; otherwise "".
- "dateRequired" = a deadline ONLY when explicitly stated (use YYYY-MM-DD when the source gives a calendar date, otherwise the source wording); otherwise "".
- Do NOT merge the previous meeting's decisions into this meeting's items, and do NOT copy a decision or deadline forward unless this meeting's text restates it.

JSON schema:
{
  "projectNo": "string",
  "projectName": "string",
  "meetingTitle": "string — e.g. COORDINATION MEETING",
  "meetingNo": "string — e.g. 003",
  "date": "YYYY-MM-DD",
  "package": "string",
  "nr": "string",
  "location": "string",
  "timeStart": "HH:MM",
  "timeEnd": "HH:MM",
  "attendees": [{"name":"","company":"","email":"","phone":"","present":true}],
  "copiesTo": "string",
  "items": [{"itemNo":"","topic":"","content":"ALL detail for this section","actionBy":"","dateRequired":""}],
  "attachments": "string",
  "meetingEnded": "string",
  "nextMeeting": "string",
  "minutedBy": "string"
}

MEETING TEXT:
${text}`;
}

// ── Authoritative identity ────────────────────────────────────────────────────

/**
 * Apply the selected Calendar meeting's identity over a draft. The forced fields
 * (date, title, project, occurrence key) are the ones the user chose by selecting
 * the meeting; everything else the model extracted is preserved. Never mutates
 * the input.
 */
export function applyEventContext(
  data: MeetingMinutesData,
  ctx?: MeetingEventContext | null,
): MeetingMinutesData {
  const next: MeetingMinutesData = { ...data, items: data.items, files: data.files ?? [] };
  if (!ctx) return next;
  if (ctx.date) next.date = ctx.date;
  if (ctx.title) next.meetingTitle = ctx.title;
  if (ctx.projectName) next.projectName = ctx.projectName;
  if (ctx.projectNo) next.projectNo = ctx.projectNo;
  if (ctx.sourceEventId) next.sourceEventId = ctx.sourceEventId;
  // The meeting NUMBER is identity, and a pasted document routinely quotes a
  // previous meeting by number. An AUTHORITATIVE number (from the selected
  // meeting's own record) is forced; otherwise the extracted number is kept but
  // flagged UNVERIFIED so it is reviewed rather than trusted, and an absent
  // number is never invented into a sequence.
  if (ctx.meetingNo) {
    next.meetingNo = ctx.meetingNo;
    next.meetingNoUnverified = false;
  } else if (next.meetingNo) {
    next.meetingNoUnverified = true;
  } else {
    next.meetingNoUnverified = false;
  }
  // The meeting's own logistics fill a gap only when the minutes did not state
  // them — the pasted text is the better source for what was actually said.
  if (!next.location && ctx.location) next.location = ctx.location;
  if (!next.timeStart && ctx.timeStart) next.timeStart = ctx.timeStart;
  if (!next.timeEnd && ctx.timeEnd) next.timeEnd = ctx.timeEnd;
  if ((next.attendees?.length ?? 0) === 0 && ctx.attendees?.length) {
    next.attendees = ctx.attendees.map((name, i): MeetingAttendee => ({
      id: `a-${i}`,
      name: String(name),
      company: '',
      email: '',
      phone: '',
      present: true,
    }));
  }
  return next;
}

// ── Truncation (the reply ran past the output budget) ─────────────────────────
//
// A long Icelandic meeting can outrun any output budget: the model's JSON is cut
// mid-array, `parseExtractionObject` fails, and — before this — the failure was
// indistinguishable from a malformed reply and, worse, a reply that happened to
// still parse was accepted as an incomplete but "successful" draft. The app must
// NEVER save a partial extraction as a completed result: a truncated reply is a
// failure that preserves the input for a retry, stated in the user's language.

/** Finish reasons that mean the provider STOPPED because the output budget ran
 *  out. Provider vocabularies differ: OpenAI-style transports say `length`,
 *  Gemini says `MAX_TOKENS`. */
const TRUNCATION_FINISH_REASONS = new Set(['length', 'max_tokens', 'max_output_tokens']);

export interface CompletionMeta {
  /** The provider's own finish reason, when it reports one. */
  finishReason?: string;
  /** Completion tokens the provider counted, when it reports that. */
  completionTokens?: number;
  /** The output budget the request carried. */
  maxTokens?: number;
  /** The raw reply — used only for the structural fallback below. */
  raw?: string;
}

/**
 * Does the raw reply LOOK structurally cut? Scans from the first `{`, skipping
 * string literals, and reports unfinished depth or an unterminated string. This
 * is the fallback for a provider that exposes no finish reason at all — it never
 * asserts "complete", only "this cannot be a whole object".
 */
function looksStructurallyCut(raw: unknown): boolean {
  const s = stripEnvelope(raw);
  const start = s.indexOf('{');
  if (start < 0) return false;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inString) {
      if (escaped) { escaped = false; continue; }
      if (c === '\\') { escaped = true; continue; }
      if (c === '"') inString = false;
      continue;
    }
    if (c === '"') { inString = true; continue; }
    if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') depth--;
  }
  return inString || depth !== 0;
}

/**
 * Decide whether a reply was cut off. Uses the provider's own metadata where it
 * exists (`finishReason`, and the `completionTokens >= maxTokens` equivalent),
 * and falls back to the reply's structure when neither is available. When in
 * doubt it reports NOT truncated, so this can never manufacture a failure out of
 * an ordinary reply.
 */
export function detectTruncation(meta: CompletionMeta | undefined): boolean {
  if (!meta) return false;
  const reason = String(meta.finishReason ?? '').trim().toLowerCase();
  if (reason && TRUNCATION_FINISH_REASONS.has(reason)) return true;
  if (
    typeof meta.completionTokens === 'number' &&
    typeof meta.maxTokens === 'number' &&
    meta.maxTokens > 0 &&
    meta.completionTokens >= meta.maxTokens
  ) {
    return true;
  }
  return looksStructurallyCut(meta.raw);
}

// ── Interpretation ────────────────────────────────────────────────────────────

export type ExtractionFailureCode =
  | 'empty_response'
  | 'malformed_json'
  | 'no_content'
  | 'truncated'
  /** The source could not be split into a bounded number of parts. */
  | 'too_large'
  /** A part of a multi-part analysis failed — nothing is presented as complete. */
  | 'incomplete'
  /** The user cancelled the analysis. */
  | 'cancelled';

export type MeetingExtraction =
  | { ok: true; data: MeetingMinutesData }
  | { ok: false; code: ExtractionFailureCode; raw: string; /** 0-based part that failed, when known. */ segment?: number };

/**
 * Turn a raw model reply into an editable draft, or report why it cannot.
 *
 * Failure codes:
 *   empty_response — nothing came back (timeout, blank stream).
 *   truncated      — the reply was cut off at the output budget (the provider
 *                    said so, or the structure is unfinished). A partial
 *                    extraction is NEVER a draft.
 *   malformed_json — non-empty but not a readable JSON object.
 *   no_content     — valid JSON that carries no agenda items and no attendees.
 *
 * Only a draft with real extracted content is returned as `ok`.
 */
export function interpretMeetingExtraction(
  raw: string,
  opts: {
    ctx?: MeetingEventContext | null;
    language?: MeetingLanguage;
    truncated?: boolean;
    /**
     * Accept a valid reply that carries no items and no attendees. Used ONLY by
     * the multi-part path, where an individual part (a header, a closing
     * paragraph) may legitimately hold nothing extractable — the OVERALL result
     * is still refused if every part is empty. Default false keeps the single
     * pass strict, exactly as before.
     */
    allowEmptyContent?: boolean;
  } = {},
): MeetingExtraction {
  const text = String(raw ?? '');
  if (!stripEnvelope(text)) return { ok: false, code: 'empty_response', raw: text };

  // Truncation is checked BEFORE parsing, so a reply that happens to still parse
  // is refused too: partial extraction must never become a completed result.
  if (opts.truncated) return { ok: false, code: 'truncated', raw: text };

  const parsed = parseExtractionObject(text);
  if (!parsed.ok) return { ok: false, code: 'malformed_json', raw: text };

  const base = coerceMeeting({
    ...parsed.value,
    subtype: 'meeting_minutes',
    language: opts.language ?? 'en',
  });

  // What the MODEL produced, before any Calendar identity is layered on: a reply
  // with neither agenda items nor attendees carried nothing to review.
  if (!opts.allowEmptyContent && base.items.length === 0 && base.attendees.length === 0) {
    return { ok: false, code: 'no_content', raw: text };
  }

  const data = applyEventContext(base, opts.ctx);
  data.items = data.items.map((i) => ({ ...i, isNew: true }));
  return { ok: true, data };
}

/** A truthful, actionable message for a failed extraction — never a silent blank. */
export function describeExtractionFailure(
  code: ExtractionFailureCode,
  lang: MeetingLanguage,
  segment?: number,
): string {
  const is = lang === 'is';
  const part = typeof segment === 'number' ? segment + 1 : undefined;
  switch (code) {
    case 'empty_response':
      return is
        ? 'AI skilaði engu svari. Reyndu aftur eða styttu textann.'
        : 'The AI returned no response. Try again, or shorten the text.';
    case 'malformed_json':
      return is
        ? 'Svar AI var ekki lesanlegt JSON — líklega var það stytt eða skorið. Reyndu aftur, eða límdu styttri texta.'
        : 'The AI reply was not readable JSON — it may have been truncated. Try again, or paste a shorter text.';
    case 'truncated':
      return is
        ? 'Textinn er of langur fyrir eina greiningu — svar AI skarst af og ekkert var vistað. Styktu textann (t.d. límdu einn fund í einu) og reyndu aftur.'
        : 'The text is too long for a single analysis — the AI reply was cut off and nothing was saved. Shorten the text (for example, paste one meeting at a time) and try again.';
    case 'no_content':
      return is
        ? 'Engin fundarefni fundust í textanum. Gakktu úr skugga um að réttur texti sé límdur inn, eða fylltu eyðublaðið handvirkt.'
        : 'No agenda items were found in the text. Check that the right text is pasted, or fill the form manually.';
    case 'too_large':
      return is
        ? 'Textinn er of stór til að greina í hlutum innan skynsamlegra marka — ekkert var vistað. Greindu fundinn í tveimur hlutum eða límdu einn fund í einu.'
        : 'The text is too large to analyse in bounded parts — nothing was saved. Analyse it in two passes, or paste one meeting at a time.';
    case 'incomplete':
      return is
        ? `Greining náði ekki${part ? ` hluta ${part}` : ' öllum hlutum textans'} — ekkert var vistað og upprunalegi textinn er óbreyttur. Reyndu aftur.`
        : `Analysis did not complete${part ? ` part ${part}` : ' every part of the text'} — nothing was saved and your original text is unchanged. Try again.`;
    case 'cancelled':
      return is
        ? 'Greiningu var hætt við — ekkert var vistað.'
        : 'Analysis was cancelled — nothing was saved.';
  }
}

// ── Bounded source segmentation ───────────────────────────────────────────────
//
// A long Icelandic meeting can outrun ANY output budget: the model's JSON is cut
// off mid-item, `interpretMeetingExtraction` refuses it (correctly), and the user
// is left with a retry that will fail the same way every time. The fix is not a
// bigger budget — that only moves the cliff — but a BOUNDED split of the source
// into parts small enough that each part's structured reply fits, followed by a
// deterministic consolidation.
//
// The split is the APP's decision and is deterministic: it respects agenda
// headings, then paragraph, line and whitespace boundaries, so a heading, a
// drawing number or a structured table is never cut mid-token.

/** Target maximum source characters per part. A part's JSON reply is roughly the
 *  same magnitude as its source, so this keeps every reply well inside 8192 output
 *  tokens with room to spare. */
export const MAX_SEGMENT_CHARS = 4000;
/** Hard cap on the number of parts — bounded work, never an unbounded fan-out. */
export const MAX_SEGMENTS = 40;
/**
 * A source at or below this size is attempted in ONE pass first (cheap and the
 * common case). A larger source that can be segmented goes straight to the
 * bounded multi-part path; a shorter one only falls back to it if the single
 * pass is actually truncated.
 */
export const SINGLE_PASS_MAX_CHARS = 12000;

export interface MeetingSegment {
  /** 0-based position in the source — used as the explicit source reference. */
  index: number;
  /** The heading line that begins this part, when one was detected. */
  heading?: string;
  /** The full source text of this part (its heading included). */
  text: string;
}

export interface SegmentationResult {
  segments: MeetingSegment[];
  /** True when the source could not be split into ≤ `MAX_SEGMENTS` parts. */
  overBound: boolean;
}

/** Lines that begin a new logical section: numbered agenda items and headings. */
const HEADING_TESTS: RegExp[] = [
  /^\d+(?:\.\d+)*[.)]?\s+\S/,                                        // "1.", "1.2", "3) …"
  /^(?:[IVXLC]{1,5})[.)]\s+\S/,                                       // roman "IV. …"
  // A short ALL-CAPS line is a heading in this document family ("HÖNNUNARFUNDUR", "ÁKVARÐANIR VERKKAUPA").
  /^[A-ZÁÐÉÍÓÚÝÞÆÖ][A-ZÁÐÉÍÓÚÝÞÆÖ0-9 \t\-–—:,.&/()]{2,}$/,
  /^(?:fundarefni|umræður|ákvarðanir|aðgerðir|dagskrá|dagskrárliður|viðhengi|málefni|niðurstaða)\b/i,
];

function isHeadingLine(line: string): boolean {
  const t = line.trim();
  if (!t || t.length > 100) return false;
  return HEADING_TESTS.some((re) => re.test(t));
}

/**
 * Break an over-long block into ordered pieces of at most `cap` characters,
 * preferring a paragraph break, then a line break, then a space, so a word,
 * identifier or drawing number is never cut. The pieces CONCATENATE back to the
 * block exactly — nothing is dropped, reordered or re-wrapped.
 */
function splitOversized(block: string, cap: number): string[] {
  if (block.length <= cap) return [block];
  const out: string[] = [];
  let start = 0;
  while (start < block.length) {
    let end = Math.min(start + cap, block.length);
    if (end < block.length) {
      let cut = block.lastIndexOf('\n\n', end);
      if (cut <= start) cut = block.lastIndexOf('\n', end);
      if (cut <= start) cut = block.lastIndexOf(' ', end);
      if (cut > start) end = cut + 1; // keep the break character with this piece
    }
    out.push(block.slice(start, end));
    start = end;
  }
  return out;
}

/**
 * Split a meeting source into ordered, bounded parts. The split happens BEFORE
 * each detected heading (so a heading always starts its part), then any part too
 * long for `MAX_SEGMENT_CHARS` is broken at paragraph/line/whitespace boundaries.
 * Order is preserved; headings, identifiers and references are kept intact.
 */
export function segmentMeetingSource(text: string): SegmentationResult {
  const src = String(text ?? '').replace(/\r\n?/g, '\n');
  const lines = src.split('\n');
  const blocks: string[] = [];
  let current: string[] = [];
  for (const line of lines) {
    const startsNew = isHeadingLine(line) && current.some((l) => l.trim().length > 0);
    if (startsNew) {
      blocks.push(current.join('\n'));
      current = [line];
    } else {
      current.push(line);
    }
  }
  if (current.length) blocks.push(current.join('\n'));

  const capped: string[] = [];
  for (const block of blocks) {
    if (!block.trim()) continue;
    capped.push(...splitOversized(block, MAX_SEGMENT_CHARS));
  }
  if (capped.length === 0) return { segments: [], overBound: false };
  if (capped.length > MAX_SEGMENTS) return { segments: [], overBound: true };

  const segments: MeetingSegment[] = capped.map((t, i) => {
    const firstLine = t.split('\n')[0]?.trim() ?? '';
    return { index: i, heading: isHeadingLine(firstLine) ? firstLine : undefined, text: t };
  });
  return { segments, overBound: false };
}

// ── Deterministic consolidation ───────────────────────────────────────────────
//
// The parts are assembled in SOURCE ORDER. There is deliberately no second
// generative pass: a summarisation step could silently drop a decision, an owner
// or a deadline, which is the exact failure this whole module exists to prevent.
// Identity is the selected Calendar meeting's (`applyEventContext`), applied once,
// after consolidation.

/**
 * Merge the parts' extractions into one draft. Header fields come from the first
 * part that states them; attendees are unioned by name; agenda items are
 * concatenated in part order and only EXACT duplicates (same topic AND content)
 * are dropped, so similar-but-distinct items are never merged. The selected
 * meeting's identity is applied last and wins.
 */
export function mergeSegmentResults(
  parts: MeetingMinutesData[],
  ctx?: MeetingEventContext | null,
  language: MeetingLanguage = 'en',
): MeetingMinutesData {
  const pick = (get: (d: MeetingMinutesData) => string): string => {
    for (const p of parts) {
      const v = String(get(p) ?? '').trim();
      if (v) return v;
    }
    return '';
  };

  const merged: MeetingMinutesData = {
    subtype: 'meeting_minutes',
    language,
    files: [],
    projectNo: pick((d) => d.projectNo),
    projectName: pick((d) => d.projectName),
    meetingTitle: pick((d) => d.meetingTitle),
    meetingNo: pick((d) => d.meetingNo),
    meetingNoUnverified: false,
    date: pick((d) => d.date),
    package: pick((d) => d.package),
    nr: pick((d) => d.nr),
    location: pick((d) => d.location),
    timeStart: pick((d) => d.timeStart),
    timeEnd: pick((d) => d.timeEnd),
    attendees: [],
    copiesTo: pick((d) => d.copiesTo),
    items: [],
    attachments: pick((d) => d.attachments),
    meetingEnded: pick((d) => d.meetingEnded),
    nextMeeting: pick((d) => d.nextMeeting),
    minutedBy: pick((d) => d.minutedBy),
  };

  // A model-extracted meeting number is never authoritative. Where an
  // authoritative one exists it is applied by `applyEventContext`; otherwise the
  // consolidated number stays flagged for review.
  const distinctNumbers = new Set(parts.map((p) => p.meetingNo.trim()).filter(Boolean));
  if (merged.meetingNo) merged.meetingNoUnverified = true;
  if (distinctNumbers.size > 1) merged.meetingNoUnverified = true;

  // Attendees — union by name, first occurrence wins, order preserved.
  const seenNames = new Set<string>();
  for (const p of parts) {
    for (const a of p.attendees) {
      const key = a.name.trim().toLowerCase();
      if (!key || seenNames.has(key)) continue;
      seenNames.add(key);
      merged.attendees.push(a);
    }
  }

  // Agenda items — source order; exact duplicates suppressed, nothing merged
  // on similarity alone.
  const seenItems = new Set<string>();
  let n = 0;
  for (const p of parts) {
    for (const it of p.items as MeetingItem[]) {
      const topic = it.topic.trim();
      const content = it.content.trim();
      if (topic || content) {
        const key = `${topic.toLowerCase()}\u0000${content.toLowerCase()}`;
        if (seenItems.has(key)) continue;
        seenItems.add(key);
      }
      merged.items.push({ ...it, id: `i-m${n++}`, isNew: true });
    }
  }

  return applyEventContext(merged, ctx);
}

// ── Orchestration ─────────────────────────────────────────────────────────────

/** The injected model call — the component owns the provider; this module owns
 *  what the reply means. `truncated` is the provider's own truncation signal. */
export type MeetingModelCall = (prompt: string) => Promise<{ text: string; truncated: boolean }>;

export interface MeetingAnalysisProgress {
  /** Parts completed so far. */
  done: number;
  /** Total parts in this run. */
  total: number;
}

export interface MeetingAnalysisOptions {
  callModel: MeetingModelCall;
  language: MeetingLanguage;
  ctx?: MeetingEventContext | null;
  /** Called before and after each part so the dialog can show progress. */
  onProgress?: (p: MeetingAnalysisProgress) => void;
  /** Polled between parts; when it returns true the run stops and returns `cancelled`. */
  isCancelled?: () => boolean;
}

async function runSinglePass(
  text: string,
  opts: MeetingAnalysisOptions,
): Promise<MeetingExtraction> {
  const cancelled = () => opts.isCancelled?.() === true;
  opts.onProgress?.({ done: 0, total: 1 });
  if (cancelled()) return { ok: false, code: 'cancelled', raw: text };
  const reply = await opts.callModel(buildMeetingExtractionPrompt(text, opts.language));
  if (cancelled()) return { ok: false, code: 'cancelled', raw: text };
  const result = interpretMeetingExtraction(reply.text, {
    ctx: opts.ctx,
    language: opts.language,
    truncated: reply.truncated,
  });
  opts.onProgress?.({ done: 1, total: 1 });
  return result;
}

/**
 * Analyse a pasted meeting into a reviewable draft, in ONE pass when the source
 * is small enough, and in BOUNDED PARTS when it is not (or when a single valid
 * attempt is refused as truncated). Every part must succeed: if any part fails,
 * the whole run reports `incomplete` and NOTHING is presented as a completed
 * draft — the caller keeps the original text for a retry. Only a bounded number
 * of model calls is ever made (1 + ≤`MAX_SEGMENTS`).
 */
export async function analyzeMeetingMinutes(
  source: string,
  opts: MeetingAnalysisOptions,
): Promise<MeetingExtraction> {
  const text = String(source ?? '');
  if (!text.trim()) return { ok: false, code: 'empty_response', raw: text };

  const seg = segmentMeetingSource(text);
  if (seg.overBound) return { ok: false, code: 'too_large', raw: text };
  const { segments } = seg;
  const canSegment = segments.length > 1;

  // A short source, or one that cannot be split, gets the single pass first.
  if (!canSegment || text.length <= SINGLE_PASS_MAX_CHARS) {
    const single = await runSinglePass(text, opts);
    if (single.ok || !canSegment) return single;
    // Only a truncation (or the truncation-shaped malformed reply) is worth a
    // bounded multi-part retry; anything else stays the single-pass verdict.
    if (single.code !== 'truncated' && single.code !== 'malformed_json') return single;
  }

  const total = segments.length;
  const parts: MeetingMinutesData[] = [];
  opts.onProgress?.({ done: 0, total });
  for (let i = 0; i < total; i++) {
    if (opts.isCancelled?.() === true) return { ok: false, code: 'cancelled', raw: text };
    const prompt = buildMeetingExtractionPrompt(segments[i].text, opts.language, {
      index: i,
      total,
      heading: segments[i].heading,
    });
    const reply = await opts.callModel(prompt);
    if (opts.isCancelled?.() === true) return { ok: false, code: 'cancelled', raw: text };
    // Each part is validated like any extraction; an empty part is tolerated
    // (a header or a closing paragraph carries nothing), a broken one is not.
    const r = interpretMeetingExtraction(reply.text, {
      ctx: null,
      language: opts.language,
      truncated: reply.truncated,
      allowEmptyContent: true,
    });
    if (!r.ok) return { ok: false, code: r.code === 'no_content' ? 'incomplete' : r.code, raw: reply.text, segment: i };
    parts.push(r.data);
    opts.onProgress?.({ done: i + 1, total });
  }

  const merged = mergeSegmentResults(parts, opts.ctx, opts.language);
  if (merged.items.length === 0 && merged.attendees.length === 0) {
    return { ok: false, code: 'no_content', raw: '' };
  }
  merged.items = merged.items.map((it) => ({ ...it, isNew: true }));
  return { ok: true, data: merged };
}
