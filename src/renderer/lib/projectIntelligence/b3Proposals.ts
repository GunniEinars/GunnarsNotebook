/**
 * B3 v1 — P-6 corrected meeting-proposal contract. PURE, PRODUCTION-UNWIRED.
 *
 * This module is the pre-C design artifact for B3 v1 (Revision 4 §1, ADR-02).
 * It defines identity, evidence, date-basis and batch-supersede rules for a
 * future meeting-minutes extractor. It is deliberately not connected to IPC,
 * `toolExecutor`, a store, a provider or any persistent proposal lifecycle.
 *
 *   saved meeting_minutes row (raw blob)
 *     -> app-computed item token + content anchor + canonical quote
 *     -> bounded extraction (P-10)
 *     -> durable proposal rows (P-8; keys built in Rust)
 *     -> per-item human approval (P-11)
 *     -> the ONE executor: create_task (P-9)
 *
 * WHAT THIS MODULE DOES NOT DO
 *
 *   • It does not extract, write, apply, approve, retry or resolve a live row.
 *   • It does not make a proposal executable or grant approval authority.
 *   • It does not construct the stored keys used by SQLite. The stored
 *     `supersede_key` / `dedupe_key` / `value_key` are constructed in Rust from
 *     the canonical item (ADR-02 §10). The TS helpers here are a contract
 *     preview and are pinned by tests.
 *   • It does not add an ordinal locator. Position is never identity, never a
 *     locator and never stored (Revision 4 §1.1-§1.2).
 *
 * IDENTITY CONTRACT (Revision 4 §1.2)
 *
 *   STABLE TOKEN  id:<raw persisted id>            when the meeting item has one
 *                 no:<normalised itemNo>           when there is no id and the
 *                                                  itemNo is unique in the meeting
 *                 (none)                           otherwise: not admitted
 *
 *   contentAnchor = meeting|enc(meetingId)|itemTextHash|quoteOffset|enc(tool)|enc(identityField)
 *   supersedeKey  = contentAnchor|enc(token)
 *   valueKey      = normaliseItemText(title)
 *   dedupeKey     = supersedeKey|enc(valueKey)|enc(occurrenceId)
 *   promotionKey  = contentAnchor|enc(valueKey)|enc(occurrenceId)
 *
 * Two DIFFERENT items may share the same content anchor when their text and
 * quote offset are identical. Their distinct validated tokens MUST produce
 * different `supersedeKey` and `dedupeKey`. The anchor is content; the token is
 * identity. Never change the anchor to force per-item uniqueness.
 *
 * All offsets and lengths are Unicode scalar values, never UTF-16 code units
 * and never bytes (ADR-02 §4.2).
 */

// The ONE app-level hedging classifier (ADR-02 §4.5). Reused, never duplicated:
// `communications/findings.ts` owns the vocabulary and the Icelandic negation
// rules, and a second copy would drift from them.
import { containsHedging } from '../communications/findings';

// ── Vocabulary ───────────────────────────────────────────────────────────────

export const MEETING_PROPOSAL_KINDS = [
  'create_task',
  'update_task',
  'create_risk',
  'create_rfi',
  'record_decision',
  'milestone_impact',
] as const;

export type MeetingProposalKind = (typeof MEETING_PROPOSAL_KINDS)[number];

/** B3 v1 admits exactly one actionable kind. */
export const ACTIONABLE_PROPOSAL_KINDS = ['create_task'] as const;

/** Decisions are report-only findings. They create no proposal row. */
export const REPORT_ONLY_KINDS: ReadonlySet<MeetingProposalKind> = new Set([
  'record_decision',
]);

/** Kinds that are outside B3 v1 entirely. They are refused, never applied. */
export const DEFERRED_KINDS: ReadonlySet<MeetingProposalKind> = new Set([
  'update_task',
  'create_risk',
  'create_rfi',
  'milestone_impact',
]);

/** The v1 apply allowlist. A future Rust allowlist mirrors this exactly. */
export const B3_V1_TOOL_ALLOWLIST = ['create_task'] as const;

/**
 * The quote bound is Unicode scalar values (ADR-02 §4.2). There is deliberately
 * no MINIMUM: the active Revision 3/4 contract admits any non-empty, unique
 * canonical quote, and a self-imposed floor would refuse valid evidence.
 */
export const MAX_QUOTE_SCALARS = 500;

/** A task title is bounded (ADR-02 §10 item 11). */
export const MAX_TITLE_CHARS = 300;

export type ProposalCertainty = 'confirmed' | 'likely' | 'hedged';
export type ExtractionEngine = 'cloud' | 'local';

// ── Raw meeting source ───────────────────────────────────────────────────────

/**
 * One raw item, exactly as it is stored in `meeting_minutes.data.items[]`.
 * Fields are `unknown` because the blob is user data: a legacy or hand-edited
 * row may hold anything. `persistedItemIds` on the context is the authority for
 * "this id was actually saved", so a `coerceItem`-generated id cannot be
 * mistaken for a persisted one (M-6).
 */
export interface RawMeetingItem {
  id?: unknown;
  itemNo?: unknown;
  topic?: unknown;
  content?: unknown;
  actionBy?: unknown;
  dateRequired?: unknown;
}

/**
 * The canonical raw meeting view. `items` MUST be `data.items[]`; a legacy
 * `decisions[]`/`actionItems[]` record is represented by `legacy: true` and an
 * empty `items` array. It is report-only until a human saves it once.
 */
export interface RawMeetingSource {
  /** `meeting_minutes.id`. Title, number and date are not identity. */
  id: string;
  /** The meeting's project, read fresh. */
  projectId: string;
  /** `YYYY-MM-DD` from `minutesDay(record)`, or '' when unknown. */
  meetingDate: string;
  /** Raw stored items. Never coerced items. */
  items: readonly RawMeetingItem[];
  /** True when the stored blob still uses `decisions[]`/`actionItems[]`. */
  legacy?: boolean;
}

// ── Proposal ─────────────────────────────────────────────────────────────────

export interface MeetingProposalSource {
  /** Canonical meeting_minutes row id. */
  meetingId: string;
  /** Validated saved token: `id:...` or unique `no:...`. Empty is not admitted. */
  itemToken: string;
  /**
   * Audit locator. In v1 it equals `itemToken`; it is never parsed for
   * identity. If supplied it must equal the token.
   */
  itemKey?: string;
  /** Human audit string (tier, itemNo, label). Never parsed for authority. */
  itemRef?: string;
  /** SHA-256 (lowercase hex) of the canonical `itemText`. */
  itemTextHash: string;
  /** Verbatim quote under the canonical normalisation. */
  quote: string;
  /** Unicode scalar offset of the canonical quote in `itemText`. */
  quoteOffset: number;
  /**
   * The meeting day used to resolve a relative due date, or '' when the date
   * did not depend on the meeting day. This is the resolution basis, not a
   * snapshot (Revision 4 §1.9).
   */
  meetingDate: string;
  /** Meeting `updated_at` observed at extraction. Audit/notice only. */
  meetingUpdatedAt?: number;
}

export interface MeetingFieldEvidence {
  source: 'item' | 'actionBy' | 'dateRequired';
  /** Canonical slice of the named normalised source. */
  quote: string;
  /** Unicode scalar offset in that normalised source. */
  offset: number;
}

export interface MeetingDueDateEvidence extends MeetingFieldEvidence {
  /** How the ISO day was obtained. */
  basis: 'meeting_date' | 'absolute';
}

export interface MeetingProposalFieldEvidence {
  assignee?: MeetingFieldEvidence;
  dueDate?: MeetingDueDateEvidence;
}

export interface MeetingProposalPayload {
  title?: string;
  description?: string;
  assignee?: string;
  /** `YYYY-MM-DD`. A relative phrase is never stored here. */
  dueDate?: string;
  /** Report-only decision text. */
  text?: string;
}

export interface MeetingProposal {
  /** App-assigned preview id. Never a model id and never apply authority. */
  id: string;
  kind: MeetingProposalKind;
  /** Canonical project id, bound by the app. */
  projectId: string;
  source: MeetingProposalSource;
  payload: MeetingProposalPayload;
  fieldEvidence?: MeetingProposalFieldEvidence;
  certainty: ProposalCertainty;
  /** Empty, or a validated failed/expired proposal id (occurrence chain). */
  occurrenceId: string;
  /** True only for an actionable proposal. A report-only finding cannot approve. */
  requiresApproval: boolean;
  /** `toolExecutor` for the one actionable kind; `none` for report-only. */
  applyPath: 'toolExecutor' | 'none';
  /** Always false. There is no automatic application path. */
  mayAutoApply: false;
  /** `cloud` or `local`; a local finding is visibly unverified. */
  extractionEngine: ExtractionEngine;
  /** e.g. `b3.v1`. Never authority. */
  extractionVersion: string;
  createdAt: number;
  status: 'proposed';
}

// ── Validation context ───────────────────────────────────────────────────────

export interface ProposalValidationContext {
  /** The project the app resolved for this extraction. */
  projectId: string;
  /** The raw saved meeting. */
  meeting: RawMeetingSource;
  /**
   * Ids actually persisted in the stored raw blob. Ids produced in memory by
   * `coerceItem` are absent, so they cannot become identity (M-6).
   */
  persistedItemIds: ReadonlySet<string>;
  /**
   * Proposal history needed ONLY to validate a non-empty occurrence. Omitting
   * it makes a non-empty occurrence fail closed.
   */
  history?: readonly ProposalHistoryRow[];
}

// ── Occurrence history (pure input; P-8 owns persistence) ────────────────────

export type StoredProposalStatus =
  | 'pending'
  | 'approved'
  | 'applied'
  | 'denied'
  | 'failed'
  | 'expired';

export interface ProposalHistoryRow {
  id: string;
  status: StoredProposalStatus;
  contentAnchor: string;
  valueKey: string;
  occurrenceId: string;
  sourceItemToken: string;
  /** `''` for a proven no-write; `task`/`existing`/`unconfirmed` otherwise. */
  resultType?: '' | 'task' | 'existing' | 'unconfirmed';
  /** True when the immutable task link exists (the proof of application). */
  hasTaskLink?: boolean;
}

// ── Validation result ────────────────────────────────────────────────────────

export type ProposalRejectionCode =
  | 'unknown_kind'
  | 'deferred_kind'
  | 'report_only_apply_path'
  | 'apply_path_required'
  | 'approval_flag_invalid'
  | 'auto_apply_forbidden'
  | 'proposal_id_required'
  | 'status_invalid'
  | 'created_at_invalid'
  | 'extraction_engine_invalid'
  | 'extraction_version_required'
  | 'certainty_invalid'
  | 'project_required'
  | 'project_mismatch'
  | 'meeting_required'
  | 'meeting_mismatch'
  | 'meeting_date_invalid'
  | 'token_invalid'
  | 'token_unresolved'
  | 'token_ambiguous'
  | 'token_mismatch'
  | 'generated_id_refused'
  | 'legacy_item_refused'
  | 'item_text_missing'
  | 'item_text_ambiguous'
  | 'item_text_hash_mismatch'
  | 'quote_missing'
  | 'quote_ambiguous'
  | 'quote_too_long'
  | 'quote_offset_mismatch'
  | 'hedged_applicable'
  | 'payload_field_not_allowed'
  | 'title_required'
  | 'title_too_long'
  | 'decision_text_required'
  | 'field_evidence_missing'
  | 'field_evidence_unexpected'
  | 'field_evidence_source_invalid'
  | 'field_evidence_quote_missing'
  | 'field_evidence_ambiguous'
  | 'field_evidence_offset_mismatch'
  | 'field_value_mismatch'
  | 'due_date_invalid'
  | 'date_basis_invalid'
  | 'date_basis_mismatch'
  | 'occurrence_invalid';

export type ProposalValidation =
  | { ok: true; canonical: CanonicalProposalEvidence }
  | { ok: false; code: ProposalRejectionCode; reason: string };

export type OccurrenceValidation =
  | { ok: true }
  | { ok: false; code: 'occurrence_invalid'; reason: string };

export interface CanonicalProposalEvidence {
  itemText: string;
  itemTextHash: string;
  /** Canonical slice of the normalised item text (never the model's raw string). */
  quote: string;
  quoteOffset: number;
  quoteLength: number;
  fieldEvidence: MeetingProposalFieldEvidence;
}

// ── Item identity ────────────────────────────────────────────────────────────

export interface MeetingItemIdentity {
  /** '' when the item has no saved identity and is therefore not admitted. */
  token: string;
  /** Audit locator. In v1 it equals `token`. */
  itemKey: string;
  /** Human audit string. Never parsed for identity. */
  itemRef: string;
  itemText: string;
  itemTextHash: string;
  /** Normalised itemNo, for audit/display only. */
  itemNo: string;
  /** '' when admitted; otherwise why this item is not actionable. */
  reason: string;
}

// ── Normalisation ────────────────────────────────────────────────────────────

const DASHES = /[\u2010-\u2015\u2212\u002D]+/gu;
const SINGLE_QUOTES = /[\u2018\u2019\u201A\u201B\u2032]/gu;
const DOUBLE_QUOTES = /[\u201C\u201D\u201E\u201F\u2033]/gu;

function rawText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

/**
 * THE one B3 normaliser (ADR-02 §4.1). Seven steps:
 *
 *   1. NFC
 *   2. every dash variant -> ASCII '-'
 *   3. curly single/double quotes -> ASCII
 *   4. every Unicode whitespace run -> one space
 *   5. trim
 *   6. lowercase
 *   7. NFC again
 *
 * `normaliseMinutesText` remains the title-matching helper and is NOT used by
 * the B3 identity/evidence path. One module, two documented jobs.
 */
export function normaliseItemText(value: unknown): string {
  let text = rawText(value).normalize('NFC');
  text = text.replace(DASHES, '-');
  text = text.replace(SINGLE_QUOTES, "'");
  text = text.replace(DOUBLE_QUOTES, '"');
  text = text.replace(/\s+/gu, ' ');
  text = text.trim();
  text = text.toLowerCase();
  return text.normalize('NFC');
}

/** The `no:` component: the same normaliser applied to the trimmed itemNo. */
export function normaliseItemNo(value: unknown): string {
  return normaliseItemText(value);
}

/** How many Unicode scalar values a string contains (not UTF-16 units). */
export function scalarLength(value: string): number {
  return Array.from(value).length;
}

/** The canonical `itemText` of one raw item: topic + newline + content. */
export function meetingItemText(item: RawMeetingItem): string {
  return [normaliseItemText(item.topic), normaliseItemText(item.content)]
    .filter((part) => part.length > 0)
    .join('\n');
}

// ── SHA-256 (pure, browser-safe) ─────────────────────────────────────────────

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(value: number, bits: number): number {
  return ((value >>> bits) | (value << (32 - bits))) >>> 0;
}

function utf8Bytes(text: string): number[] {
  const bytes: number[] = [];
  for (const char of text) {
    let cp = char.codePointAt(0) as number;
    // A lone surrogate cannot be encoded as UTF-8; match TextEncoder/Rust by
    // emitting U+FFFD rather than a non-standard three-byte sequence.
    if (cp >= 0xd800 && cp <= 0xdfff) cp = 0xfffd;
    if (cp < 0x80) {
      bytes.push(cp);
    } else if (cp < 0x800) {
      bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      bytes.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      );
    }
  }
  return bytes;
}

/**
 * SHA-256 of the UTF-8 bytes, lowercase hex. Pure and synchronous so identity
 * can be computed on the raw blob before any provider call. Verified against
 * Node's `crypto` and the standard test vectors.
 */
export function sha256Hex(text: string): string {
  const bytes = utf8Bytes(text);
  const bitLength = bytes.length * 8;
  const padded = bytes.slice();
  padded.push(0x80);
  while (padded.length % 64 !== 56) padded.push(0);
  const high = Math.floor(bitLength / 0x100000000);
  const low = bitLength >>> 0;
  padded.push(
    (high >>> 24) & 0xff,
    (high >>> 16) & 0xff,
    (high >>> 8) & 0xff,
    high & 0xff,
    (low >>> 24) & 0xff,
    (low >>> 16) & 0xff,
    (low >>> 8) & 0xff,
    low & 0xff
  );

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const words = new Uint32Array(64);

  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      const at = offset + i * 4;
      words[i] =
        ((padded[at] << 24) |
          (padded[at + 1] << 16) |
          (padded[at + 2] << 8) |
          padded[at + 3]) >>>
        0;
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(words[i - 15], 7) ^ rotr(words[i - 15], 18) ^ (words[i - 15] >>> 3);
      const s1 = rotr(words[i - 2], 17) ^ rotr(words[i - 2], 19) ^ (words[i - 2] >>> 10);
      words[i] = (words[i - 16] + s0 + words[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[i] + words[i]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, '0'))
    .join('');
}

/** SHA-256 of the canonical `itemText` for one raw item. */
export function meetingItemTextHash(item: RawMeetingItem): string {
  return sha256Hex(meetingItemText(item));
}

// ── Scalar-offset quote resolution ───────────────────────────────────────────

function scalarOccurrences(haystack: string, needle: string): number[] {
  if (!needle) return [];
  const offsets: number[] = [];
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at < 0) break;
    offsets.push(Array.from(haystack.slice(0, at)).length);
    // Two occurrences are already ambiguous; stop scanning.
    if (offsets.length > 1) break;
    from = at + 1;
  }
  return offsets;
}

function canonicalSlice(text: string, offset: number, length: number): string {
  return Array.from(text).slice(offset, offset + length).join('');
}

export interface QuoteAnchorResolution {
  ok: true;
  quote: string;
  offset: number;
  length: number;
}

export interface QuoteAnchorRejection {
  ok: false;
  code: Extract<
    ProposalRejectionCode,
    'quote_missing' | 'quote_ambiguous' | 'quote_too_long'
  >;
  reason: string;
}

/**
 * Locate a quote exactly once and return the CANONICAL slice (normalised), not
 * the caller's raw string. 0 occurrences -> reject; >1 -> ambiguous; an empty
 * quote -> reject; a quote longer than MAX_QUOTE_SCALARS -> reject. A non-empty
 * quote of one or two scalar values is admissible when it occurs exactly once:
 * the contract has no minimum (Revision 3/4 §4.2-§4.3).
 */
export function resolveQuoteAnchor(
  itemText: string,
  suppliedQuote: string
): QuoteAnchorResolution | QuoteAnchorRejection {
  const quote = normaliseItemText(suppliedQuote);
  const length = scalarLength(quote);
  if (length === 0) {
    return { ok: false, code: 'quote_missing', reason: 'the evidence quote is empty' };
  }
  if (length > MAX_QUOTE_SCALARS) {
    return {
      ok: false,
      code: 'quote_too_long',
      reason: `the evidence quote is longer than ${MAX_QUOTE_SCALARS} characters`,
    };
  }
  const offsets = scalarOccurrences(itemText, quote);
  if (offsets.length === 0) {
    return {
      ok: false,
      code: 'quote_missing',
      reason: 'the evidence quote is not present in the meeting item',
    };
  }
  if (offsets.length > 1) {
    return {
      ok: false,
      code: 'quote_ambiguous',
      reason: 'the evidence quote is ambiguous in this meeting item',
    };
  }
  const offset = offsets[0];
  return { ok: true, quote: canonicalSlice(itemText, offset, length), offset, length };
}

// ── Key encoding ─────────────────────────────────────────────────────────────

/**
 * `enc()` from ADR-02 §3.3: percent-encode `%`, `|` and control characters with
 * UPPERCASE hex. A component can never inject a separator.
 */
function encodeOne(char: string): string {
  const code = char.charCodeAt(0);
  const isControl = code <= 0x1f || (code >= 0x7f && code <= 0x9f);
  if (char !== '%' && char !== '|' && !isControl) return char;
  return `%${code.toString(16).toUpperCase().padStart(2, '0')}`;
}

export function encodeKeyComponent(value: string): string {
  let encoded = '';
  for (const char of String(value)) encoded += encodeOne(char);
  return encoded;
}

function isActionableKind(kind: MeetingProposalKind): boolean {
  return (ACTIONABLE_PROPOSAL_KINDS as readonly string[]).includes(kind);
}

function toolNameFor(kind: MeetingProposalKind): string {
  return isActionableKind(kind) ? kind : '';
}

function identityFieldFor(kind: MeetingProposalKind): string {
  return kind === 'create_task' ? 'create' : '';
}

/**
 * The content anchor for a saved item, shared with a stored proposal row.
 *
 * P-10 needs to recompute the anchor of a row that is already in SQLite (to
 * prove an expired occurrence tip) without constructing a throw-away proposal
 * or inventing a token. This is the ONE formula; `proposalContentAnchor`
 * delegates to it so a row and a live proposal can never disagree.
 */
export function contentAnchorForSavedItem(input: {
  meetingId: string;
  itemTextHash: string;
  quoteOffset: number;
  toolName: string;
  identityField: string;
}): string {
  const toolName = String(input.toolName ?? '');
  const identityField = String(input.identityField ?? '');
  if (!toolName || !identityField) return '';
  if (!input.meetingId) return '';
  if (!/^[0-9a-f]{64}$/.test(input.itemTextHash)) return '';
  if (!Number.isInteger(input.quoteOffset) || input.quoteOffset < 0) return '';
  return [
    'meeting',
    encodeKeyComponent(input.meetingId),
    input.itemTextHash,
    String(input.quoteOffset),
    encodeKeyComponent(toolName),
    encodeKeyComponent(identityField),
  ].join('|');
}

/** The content anchor. Content only; the token is deliberately absent. */
export function proposalContentAnchor(proposal: MeetingProposal): string {
  const toolName = toolNameFor(proposal.kind);
  const identityField = identityFieldFor(proposal.kind);
  if (!toolName || !identityField) return '';
  return contentAnchorForSavedItem({
    meetingId: proposal.source.meetingId,
    itemTextHash: proposal.source.itemTextHash,
    quoteOffset: proposal.source.quoteOffset,
    toolName,
    identityField,
  });
}

/** The identity a NEW value for the same content + token supersedes. */
export function proposalSupersedeKey(proposal: MeetingProposal): string {
  const anchor = proposalContentAnchor(proposal);
  if (!anchor || !proposal.source.itemToken) return '';
  return `${anchor}|${encodeKeyComponent(proposal.source.itemToken)}`;
}

/** The normalised title. Two titles that normalise alike are one value. */
export function proposalValueKey(proposal: MeetingProposal): string {
  return normaliseItemText(proposal.payload.title);
}

/** Exact repeat identity: content + token + value + occurrence. */
export function proposalDedupeKey(proposal: MeetingProposal): string {
  const supersede = proposalSupersedeKey(proposal);
  if (!supersede) return '';
  return [
    supersede,
    encodeKeyComponent(proposalValueKey(proposal)),
    encodeKeyComponent(proposal.occurrenceId ?? ''),
  ].join('|');
}

/**
 * The token-completion identity: content + value + occurrence, with the token
 * and locator deliberately excluded. The ONLY promotion is `no:` -> `id:` on
 * the same content item, so this key must survive that one token change.
 */
export function proposalPromotionKey(proposal: MeetingProposal): string {
  const anchor = proposalContentAnchor(proposal);
  if (!anchor) return '';
  return [
    anchor,
    encodeKeyComponent(proposalValueKey(proposal)),
    encodeKeyComponent(proposal.occurrenceId ?? ''),
  ].join('|');
}

// ── Item identity resolution ─────────────────────────────────────────────────

function tokenReasonForNoToken(hasId: boolean, hasItemNo: boolean): string {
  if (hasId) return 'the item identifier is not a persisted, unique meeting item id';
  if (hasItemNo) return 'the item number is not unique in this meeting';
  return 'the item has no saved id or unique item number; save the minutes once and extract again';
}

/**
 * Derive the saved identity of every raw item. `persistedItemIds` MUST be the
 * ids actually present in the stored blob; a generated `i-<random>` is not in
 * that set and therefore cannot be `id:` identity (M-6). A generated id may
 * still fall back to a unique `no:` because the itemNo is persisted data.
 *
 * Position is not an input and is not an output. A reorder cannot change a
 * token, the item text hash, or any key.
 */
export function resolveMeetingItemIdentities(
  items: readonly RawMeetingItem[],
  persistedItemIds: ReadonlySet<string>,
  legacy = false
): MeetingItemIdentity[] {
  const ids = items.map((item) => rawText(item.id).trim());
  const itemNos = items.map((item) => normaliseItemNo(item.itemNo));
  const idCounts = new Map<string, number>();
  const itemNoCounts = new Map<string, number>();
  for (const id of ids) {
    if (id) idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
  }
  for (const itemNo of itemNos) {
    if (itemNo) itemNoCounts.set(itemNo, (itemNoCounts.get(itemNo) ?? 0) + 1);
  }

  return items.map((item, index) => {
    const id = ids[index];
    const itemNo = itemNos[index];
    const text = meetingItemText(item);
    let token = '';
    let reason = '';

    if (legacy) {
      reason = 'legacy meeting items are report-only until the minutes are saved once';
    } else if (id) {
      if ((idCounts.get(id) ?? 0) > 1) {
        reason = 'the minutes contain duplicate item identifiers';
      } else if (!persistedItemIds.has(id)) {
        // A generated in-memory id is not durable identity. Fall back to a
        // unique persisted itemNo if there is one.
        if (itemNo && (itemNoCounts.get(itemNo) ?? 0) === 1) {
          token = `no:${itemNo}`;
        } else {
          reason = 'the item id was not persisted by a save; it is not source identity';
        }
      } else {
        token = `id:${id}`;
      }
    } else if (itemNo && (itemNoCounts.get(itemNo) ?? 0) === 1) {
      token = `no:${itemNo}`;
    } else {
      reason = tokenReasonForNoToken(Boolean(id), Boolean(itemNo));
    }

    const auditParts = [
      token || 'untokenized',
      itemNo ? `no:${itemNo}` : '',
      normaliseItemText(item.topic),
    ].filter((part) => part.length > 0);

    return {
      token,
      itemKey: token,
      itemRef: auditParts.join(' · '),
      itemText: text,
      itemTextHash: sha256Hex(text),
      itemNo,
      reason,
    };
  });
}

type TokenResolution =
  | { ok: true; index: number }
  | { ok: false; code: ProposalRejectionCode; reason: string };

function resolveTokenToItemIndex(
  items: readonly RawMeetingItem[],
  token: string
): TokenResolution {
  if (!token) {
    return { ok: false, code: 'token_invalid', reason: 'the proposal has no saved item token' };
  }
  if (token.startsWith('ord:') || token.startsWith('legacy:')) {
    return {
      ok: false,
      code: 'legacy_item_refused',
      reason: 'position and legacy locators are never identity in B3 v1',
    };
  }
  if (token.startsWith('id:')) {
    const id = token.slice(3);
    if (!id) return { ok: false, code: 'token_invalid', reason: 'the id: token is empty' };
    const matches: number[] = [];
    items.forEach((item, index) => {
      if (rawText(item.id).trim() === id) matches.push(index);
    });
    if (matches.length === 0) {
      return {
        ok: false,
        code: 'token_unresolved',
        reason: 'the saved item id is not in this meeting',
      };
    }
    if (matches.length > 1) {
      return {
        ok: false,
        code: 'token_ambiguous',
        reason: 'the minutes contain duplicate item identifiers',
      };
    }
    return { ok: true, index: matches[0] };
  }
  if (token.startsWith('no:')) {
    const itemNo = normaliseItemNo(token.slice(3));
    if (!itemNo) return { ok: false, code: 'token_invalid', reason: 'the no: token is empty' };
    const matches: number[] = [];
    items.forEach((item, index) => {
      if (normaliseItemNo(item.itemNo) === itemNo) matches.push(index);
    });
    if (matches.length === 0) {
      return {
        ok: false,
        code: 'token_unresolved',
        reason: 'the saved item number is not in this meeting',
      };
    }
    if (matches.length > 1) {
      return {
        ok: false,
        code: 'token_ambiguous',
        reason: 'the item number is not unique in this meeting',
      };
    }
    return { ok: true, index: matches[0] };
  }
  return {
    ok: false,
    code: 'token_invalid',
    reason: 'a B3 v1 token must be id:<saved id> or no:<unique item number>',
  };
}

function textItemIndexes(items: readonly RawMeetingItem[], hash: string): number[] {
  const matches: number[] = [];
  items.forEach((item, index) => {
    if (sha256Hex(meetingItemText(item)) === hash) matches.push(index);
  });
  return matches;
}

// ── Small validators ─────────────────────────────────────────────────────────

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function isIsoDay(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return false;
  const days = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= days[month - 1];
}

function isCertainty(value: unknown): value is ProposalCertainty {
  return value === 'confirmed' || value === 'likely' || value === 'hedged';
}

function fail(
  code: ProposalRejectionCode,
  reason: string
): { ok: false; code: ProposalRejectionCode; reason: string } {
  return { ok: false, code, reason };
}

// ── Field evidence ───────────────────────────────────────────────────────────

function sourceTextFor(evidence: MeetingFieldEvidence, item: RawMeetingItem, itemText: string): string {
  if (evidence.source === 'item') return itemText;
  if (evidence.source === 'actionBy') return normaliseItemText(item.actionBy);
  if (evidence.source === 'dateRequired') return normaliseItemText(item.dateRequired);
  return '';
}

interface CanonicalFieldEvidenceResult {
  ok: true;
  evidence: MeetingFieldEvidence;
}

function validateFieldEvidence(
  field: 'assignee' | 'dueDate',
  evidence: MeetingFieldEvidence | undefined,
  payloadValue: string,
  item: RawMeetingItem,
  itemText: string
): CanonicalFieldEvidenceResult | { ok: false; code: ProposalRejectionCode; reason: string } {
  if (!evidence) {
    return fail('field_evidence_missing', `"${field}" needs its own field evidence`);
  }
  const allowedSources =
    field === 'assignee' ? ['actionBy', 'item'] : ['dateRequired', 'item'];
  if (!allowedSources.includes(evidence.source)) {
    return fail(
      'field_evidence_source_invalid',
      `"${field}" evidence must come from ${allowedSources.join(' or ')}`
    );
  }
  const sourceText = sourceTextFor(evidence, item, itemText);
  if (!sourceText) {
    return fail(
      'field_evidence_quote_missing',
      `"${field}" evidence names a source that is empty in this meeting item`
    );
  }
  const anchor = resolveQuoteAnchor(sourceText, evidence.quote);
  if (!anchor.ok) {
    if (anchor.code === 'quote_ambiguous') {
      return fail('field_evidence_ambiguous', `"${field}" evidence is ambiguous in its source`);
    }
    return fail('field_evidence_quote_missing', `"${field}" evidence is not present in its source`);
  }
  if (
    !Number.isInteger(evidence.offset) ||
    evidence.offset !== anchor.offset
  ) {
    return fail(
      'field_evidence_offset_mismatch',
      `"${field}" evidence offset does not match its canonical quote`
    );
  }

  if (field === 'assignee') {
    if (evidence.source === 'actionBy') {
      if (normaliseItemText(payloadValue) !== normaliseItemText(item.actionBy)) {
        return fail(
          'field_value_mismatch',
          'the assignee must be the whole trimmed actionBy value when actionBy is the source'
        );
      }
    } else if (normaliseItemText(payloadValue) !== anchor.quote) {
      return fail('field_value_mismatch', 'the assignee does not match its evidence quote');
    }
  }

  return {
    ok: true,
    evidence: {
      source: evidence.source,
      quote: anchor.quote,
      offset: anchor.offset,
    },
  };
}

// ── Occurrence validation (pure; P-8 owns the durable upsert) ─────────────────

function tokenPairResolvesToSameItem(
  items: readonly RawMeetingItem[],
  persistedItemIds: ReadonlySet<string>,
  priorToken: string,
  incomingToken: string
): boolean | null {
  if (!priorToken) return null;
  // An incoming `id:` token is durable identity ONLY when the id was actually
  // persisted in the saved blob AND resolves to exactly one live meeting item.
  // `resolveTokenToItemIndex` finds any id present in `items`, including a
  // `coerceItem`-generated one, so the persisted set is checked FIRST — before
  // the equality shortcut — and a generated id can never qualify (M-6). A unique
  // `no:` on the same item is still the fallback.
  let incomingIndex: number | null = null;
  if (incomingToken.startsWith('id:')) {
    if (!persistedItemIds.has(incomingToken.slice(3))) return false;
    const incoming = resolveTokenToItemIndex(items, incomingToken);
    if (!incoming.ok) return false;
    incomingIndex = incoming.index;
  }
  if (priorToken === incomingToken) return true;
  if (!priorToken.startsWith('no:') || !incomingToken.startsWith('id:')) return false;
  const prior = resolveTokenToItemIndex(items, priorToken);
  if (!prior.ok) return false;
  return prior.index === incomingIndex;
}

/**
 * Validate an occurrence id against supplied history. This is the pure contract
 * for P-8's Rust validation; it does not read or write storage.
 *
 * Rules (Revision 4 §1.5):
 *   • '' is valid (an original proposal).
 *   • The parent must be terminal `failed` or `expired`, never `applied`/`denied`.
 *   • The parent must be the CHAIN TIP (no other row cites it).
 *   • Same content anchor and value key; a changed value is a new proposal.
 *   • Same item: equal token, or the one permitted `no:` -> `id:` completion.
 *   • A failed parent must be an original with result_type='' and no task link;
 *     a retry row is not retryable. Expired chains are unbounded.
 */
export function validateProposalOccurrence(
  proposal: MeetingProposal,
  history: readonly ProposalHistoryRow[],
  context: ProposalValidationContext
): OccurrenceValidation {
  const occurrenceId = proposal.occurrenceId ?? '';
  if (occurrenceId === '') return { ok: true };

  const occurrenceFail = (reason: string): OccurrenceValidation => ({
    ok: false,
    code: 'occurrence_invalid',
    reason,
  });

  const parent = history.find((row) => row.id === occurrenceId);
  if (!parent) {
    return occurrenceFail('the occurrence id does not name a proposal in this history');
  }
  if (parent.status === 'applied' || parent.status === 'denied') {
    return occurrenceFail('an applied or denied proposal can never be an occurrence parent');
  }
  if (parent.status !== 'failed' && parent.status !== 'expired') {
    return occurrenceFail('an occurrence parent must be a terminal failed or expired proposal');
  }
  if (history.some((row) => row.occurrenceId === parent.id)) {
    return occurrenceFail(
      'this terminal proposal was already re-raised; cite the latest proposal in the chain'
    );
  }
  if (parent.contentAnchor !== proposalContentAnchor(proposal)) {
    return occurrenceFail('the occurrence parent has a different content anchor');
  }
  if (parent.valueKey !== proposalValueKey(proposal)) {
    return occurrenceFail('the occurrence parent has a different value');
  }
  if (!parent.sourceItemToken) {
    return occurrenceFail('a tokenless terminal row is never an occurrence parent');
  }

  if (parent.status === 'failed') {
    if (parent.occurrenceId !== '') {
      return occurrenceFail('a retry row is not retryable');
    }
    if ((parent.resultType ?? '') !== '' || parent.hasTaskLink) {
      return occurrenceFail('only a proven no-write failure can be retried');
    }
  }
  if (parent.status === 'expired' && parent.hasTaskLink) {
    return occurrenceFail(
      'an expired proposal with a task link is a data fault and cannot be re-raised'
    );
  }

  const sameItem = tokenPairResolvesToSameItem(
    context.meeting.items,
    context.persistedItemIds,
    parent.sourceItemToken,
    proposal.source.itemToken
  );
  if (sameItem === null) {
    return occurrenceFail('the occurrence parent has no saved token');
  }
  if (!sameItem) {
    return occurrenceFail('the occurrence parent names a different meeting item');
  }

  return { ok: true };
}

/**
 * The ONE permitted completion: `no:<itemNo>` -> `id:<id>` on the SAME live
 * content item, with the same promotion key. The incoming id must be a
 * PERSISTED id present in `context.persistedItemIds`; a generated in-memory id
 * is never identity. Anything else is not a promotion (a changed value takes
 * the supersede path; a changed token expires).
 */
export function isNoToIdPromotion(
  prior: {
    token: string;
    promotionKey: string;
    status: StoredProposalStatus;
  },
  incoming: MeetingProposal,
  context: ProposalValidationContext
): { promoted: boolean; reason: string } {
  if (prior.status !== 'pending') {
    return { promoted: false, reason: 'only a pending proposal can be promoted' };
  }
  if (prior.promotionKey !== proposalPromotionKey(incoming)) {
    return { promoted: false, reason: 'the promotion key differs (content, value or occurrence)' };
  }
  if (!prior.token.startsWith('no:') || !incoming.source.itemToken.startsWith('id:')) {
    return { promoted: false, reason: 'the only permitted completion is no: -> id:' };
  }
  // The completion target must be a genuinely PERSISTED id. An in-memory id
  // present in `items` is not durable identity and cannot complete a promotion
  // (M-6), even though `resolveTokenToItemIndex` can locate it.
  if (!context.persistedItemIds.has(incoming.source.itemToken.slice(3))) {
    return {
      promoted: false,
      reason: 'the id: token was not persisted by a save; it is not source identity',
    };
  }
  const priorResolved = resolveTokenToItemIndex(context.meeting.items, prior.token);
  const incomingResolved = resolveTokenToItemIndex(
    context.meeting.items,
    incoming.source.itemToken
  );
  if (!priorResolved.ok || !incomingResolved.ok) {
    return { promoted: false, reason: 'the token does not resolve to a live meeting item' };
  }
  if (priorResolved.index !== incomingResolved.index) {
    return { promoted: false, reason: 'the two tokens name different meeting items' };
  }
  return { promoted: true, reason: '' };
}

// ── Proposal validation ──────────────────────────────────────────────────────

type ProposalItemResolution =
  | { ok: true; item: RawMeetingItem; itemText: string; itemTextHash: string }
  | { ok: false; code: ProposalRejectionCode; reason: string };

function resolveProposalItem(
  proposal: MeetingProposal,
  context: ProposalValidationContext,
  allowAmbiguousText: boolean
): ProposalItemResolution {
  const { items } = context.meeting;
  if (context.meeting.legacy) {
    return fail(
      'legacy_item_refused',
      'legacy meeting items are report-only until the minutes are saved once and extracted again'
    );
  }
  const token = typeof proposal.source.itemToken === 'string' ? proposal.source.itemToken : '';
  if (token) {
    const resolved = resolveTokenToItemIndex(items, token);
    if (!resolved.ok) {
      return fail(resolved.code, resolved.reason);
    }
    if (token.startsWith('id:')) {
      const id = token.slice(3);
      if (!context.persistedItemIds.has(id)) {
        return fail(
          'generated_id_refused',
          'a generated in-memory id is not a persisted meeting item identity'
        );
      }
    }
    const item = items[resolved.index];
    const identities = resolveMeetingItemIdentities(
      items,
      context.persistedItemIds,
      context.meeting.legacy
    );
    if (identities[resolved.index].token !== token) {
      return fail(
        'token_mismatch',
        'the supplied token is not the item’s current saved identity; re-extract'
      );
    }
    return {
      ok: true,
      item,
      itemText: identities[resolved.index].itemText,
      itemTextHash: identities[resolved.index].itemTextHash,
    };
  }

  // A tokenless proposal is allowed only for a report-only finding; it is
  // located by its canonical text hash, never by position.
  const hash = typeof proposal.source.itemTextHash === 'string' ? proposal.source.itemTextHash : '';
  if (!hash) {
    return fail('token_invalid', 'an actionable proposal needs a saved item token');
  }
  const matches = textItemIndexes(items, hash);
  if (matches.length === 0) {
    return fail('item_text_missing', 'the item text is not present in this meeting');
  }
  if (matches.length > 1 && !allowAmbiguousText) {
    return fail('item_text_ambiguous', 'the item text is ambiguous in this meeting');
  }
  // A report-only finding is not applied and may still quote duplicate-text
  // items (ADR-02 §5.2). All matches share the same canonical text, so the
  // first is a display anchor; no durable identity is created from it.
  const item = items[matches[0]];
  return {
    ok: true,
    item,
    itemText: meetingItemText(item),
    itemTextHash: hash,
  };
}

/**
 * Validate one proposal against the canonical saved meeting. This is the P-6
 * contract; it reads nothing and writes nothing.
 *
 * Fail-closed choices that are part of the contract:
 *   • only `create_task` is actionable; every other apply kind is deferred;
 *   • a saved `id:` or unique `no:` token is required (tokenless is refused);
 *   • a caller-supplied hash or offset must match the canonical item;
 *   • quote empty/missing/ambiguous/> MAX is refused; there is no minimum, and
 *     a hedge in the canonical quote refuses an actionable proposal;
 *   • assignee and dueDate each require their own evidence;
 *   • a due date carries a resolution basis and the basis is checked against the
 *     FRESH meeting day (a mismatch refuses; '' = '' is not a valid basis);
 *   • a non-empty occurrence requires history and is validated as a terminal
 *     tip with the same content, value and item;
 *   • hedged findings may be reported but never become actionable.
 */
export function validateMeetingProposal(
  proposal: MeetingProposal,
  context: ProposalValidationContext
): ProposalValidation {
  const kind = proposal.kind;
  if (!(MEETING_PROPOSAL_KINDS as readonly string[]).includes(kind)) {
    return fail('unknown_kind', 'unknown proposal kind');
  }
  if (DEFERRED_KINDS.has(kind)) {
    return fail('deferred_kind', 'this proposal kind is outside B3 v1');
  }
  if (!proposal.id || typeof proposal.id !== 'string' || !proposal.id.trim()) {
    return fail('proposal_id_required', 'a proposal needs an app-assigned id');
  }
  if (proposal.status !== 'proposed') {
    return fail('status_invalid', 'only a proposed row can be validated');
  }
  if (!Number.isFinite(proposal.createdAt)) {
    return fail('created_at_invalid', 'a proposal needs a creation timestamp');
  }
  if (proposal.extractionEngine !== 'cloud' && proposal.extractionEngine !== 'local') {
    return fail('extraction_engine_invalid', 'the extraction engine must be cloud or local');
  }
  if (
    typeof proposal.extractionVersion !== 'string' ||
    !proposal.extractionVersion.trim()
  ) {
    return fail('extraction_version_required', 'the extraction version is required');
  }
  if (!isCertainty(proposal.certainty)) {
    return fail('certainty_invalid', 'the certainty must be confirmed, likely or hedged');
  }
  if (proposal.mayAutoApply !== false) {
    return fail('auto_apply_forbidden', 'a proposal must never auto-apply');
  }

  const reportOnly = REPORT_ONLY_KINDS.has(kind);
  const actionable = isActionableKind(kind);
  if (reportOnly) {
    if (proposal.applyPath !== 'none') {
      return fail('report_only_apply_path', 'this kind is report-only and has no apply path');
    }
    if (proposal.requiresApproval !== false) {
      return fail('approval_flag_invalid', 'a report-only finding cannot be approved or applied');
    }
  }
  if (actionable) {
    if (proposal.kind !== 'create_task') {
      return fail('deferred_kind', 'only create_task is actionable in B3 v1');
    }
    if (proposal.applyPath !== 'toolExecutor') {
      return fail('apply_path_required', 'an actionable proposal must go through toolExecutor');
    }
    if (proposal.requiresApproval !== true) {
      return fail('approval_flag_invalid', 'an actionable proposal requires human approval');
    }
    if (proposal.certainty === 'hedged') {
      return fail(
        'hedged_applicable',
        'a hedged statement may be reported as information but may not become an actionable proposal'
      );
    }
  }
  if (!actionable && !reportOnly) {
    return fail('deferred_kind', 'this proposal kind is outside B3 v1');
  }

  if (!proposal.projectId || !proposal.projectId.trim() || !context.projectId.trim()) {
    return fail('project_required', 'projectId is required');
  }
  if (proposal.projectId !== context.projectId) {
    return fail('project_mismatch', 'the proposal is bound to a different project');
  }
  if (!context.meeting.id || !context.meeting.id.trim()) {
    return fail('meeting_required', 'the source meeting id is required');
  }
  if (proposal.source.meetingId !== context.meeting.id) {
    return fail('meeting_mismatch', 'the proposal is bound to a different meeting');
  }
  // The meeting's own project binding is REQUIRED and must equal the proposal's
  // project exactly. A missing meeting project is not "no opinion": it is an
  // unverifiable binding, so it fails closed (Revision 4 §1).
  if (!context.meeting.projectId || !context.meeting.projectId.trim()) {
    return fail('project_required', 'the source meeting has no project binding');
  }
  if (context.meeting.projectId !== proposal.projectId) {
    return fail('project_mismatch', 'the meeting belongs to a different project');
  }
  if (
    context.meeting.meetingDate &&
    !isIsoDay(context.meeting.meetingDate)
  ) {
    return fail('meeting_date_invalid', 'the fresh meeting date is not a valid ISO day');
  }
  if (
    proposal.source.meetingDate &&
    !isIsoDay(proposal.source.meetingDate)
  ) {
    return fail('date_basis_invalid', 'the date resolution basis is not a valid ISO day');
  }
  if (
    proposal.source.itemKey !== undefined &&
    proposal.source.itemKey !== proposal.source.itemToken
  ) {
    return fail('token_mismatch', 'the locator must equal the saved token in B3 v1');
  }

  const resolved = resolveProposalItem(proposal, context, reportOnly);
  if (!resolved.ok) return resolved;

  if (!resolved.itemText) {
    return fail('item_text_missing', 'the meeting item has no topic or content');
  }
  if (proposal.source.itemTextHash !== resolved.itemTextHash) {
    return fail(
      'item_text_hash_mismatch',
      'the supplied item text hash does not match the canonical meeting item'
    );
  }
  if (actionable && !proposal.source.itemToken) {
    return fail(
      'token_invalid',
      'a tokenless meeting item is needs_review; save the minutes once and extract again'
    );
  }

  const quote = resolveQuoteAnchor(resolved.itemText, proposal.source.quote);
  if (!quote.ok) return quote;
  if (
    !Number.isInteger(proposal.source.quoteOffset) ||
    proposal.source.quoteOffset !== quote.offset
  ) {
    return fail(
      'quote_offset_mismatch',
      'the supplied quote offset does not match the canonical scalar offset'
    );
  }

  // The quote is the evidence, so a hedge in it is the statement's real
  // certainty. The model's own `certainty` is not trusted on its own: a quote
  // that hedges can never become an actionable proposal even when the model
  // claims `confirmed`. Report-only findings are deliberately exempt — they
  // carry no apply path and are still worth showing (ADR-02 §4.5).
  if (actionable && containsHedging(quote.quote)) {
    return fail(
      'hedged_applicable',
      'the canonical evidence quote contains a hedge; a hedged statement may be reported as information but may not become an actionable proposal'
    );
  }

  const payload = proposal.payload ?? {};
  const payloadKeys = Object.keys(payload);
  const fieldEvidence = proposal.fieldEvidence ?? {};
  const evidenceKeys = Object.keys(fieldEvidence);
  const unexpectedEvidence = evidenceKeys.filter(
    (key) => key !== 'assignee' && key !== 'dueDate'
  );
  if (unexpectedEvidence.length > 0) {
    return fail(
      'field_evidence_unexpected',
      `unexpected field evidence: ${unexpectedEvidence.join(', ')}`
    );
  }

  const canonicalEvidence: CanonicalProposalEvidence = {
    itemText: resolved.itemText,
    itemTextHash: resolved.itemTextHash,
    quote: quote.quote,
    quoteOffset: quote.offset,
    quoteLength: quote.length,
    fieldEvidence: {},
  };

  if (reportOnly) {
    if (payload.text === undefined || typeof payload.text !== 'string' || !payload.text.trim()) {
      return fail('decision_text_required', 'a decision finding needs the decision text');
    }
    const allowed = new Set(['text']);
    const unexpected = payloadKeys.filter((key) => !allowed.has(key));
    if (unexpected.length > 0) {
      return fail(
        'payload_field_not_allowed',
        `unexpected payload field(s): ${unexpected.join(', ')}`
      );
    }
    if (evidenceKeys.length > 0) {
      return fail('field_evidence_unexpected', 'a report-only finding has no field evidence');
    }
    if (proposal.occurrenceId) {
      return fail('occurrence_invalid', 'a report-only finding cannot carry an occurrence');
    }
    if (proposal.source.meetingDate) {
      return fail('date_basis_invalid', 'a report-only finding has no date resolution basis');
    }
    return { ok: true, canonical: canonicalEvidence };
  }

  // ── create_task ────────────────────────────────────────────────────────────
  const allowed = new Set(['title', 'description', 'assignee', 'dueDate']);
  const unexpected = payloadKeys.filter((key) => !allowed.has(key));
  if (unexpected.length > 0) {
    return fail(
      'payload_field_not_allowed',
      `unexpected payload field(s): ${unexpected.join(', ')}`
    );
  }
  const title = typeof payload.title === 'string' ? payload.title.trim() : '';
  if (!title) {
    return fail('title_required', 'a task proposal needs a title');
  }
  if (scalarLength(title) > MAX_TITLE_CHARS) {
    return fail('title_too_long', `the title is longer than ${MAX_TITLE_CHARS} characters`);
  }
  if (payload.description !== undefined && typeof payload.description !== 'string') {
    return fail('payload_field_not_allowed', 'the description must be a string');
  }

  const hasAssignee = payload.assignee !== undefined;
  const hasDueDate = payload.dueDate !== undefined;
  if (hasAssignee && typeof payload.assignee !== 'string') {
    return fail('payload_field_not_allowed', 'the assignee must be a string');
  }
  if (hasDueDate && typeof payload.dueDate !== 'string') {
    return fail('payload_field_not_allowed', 'the due date must be an ISO day string');
  }
  if (hasAssignee && !fieldEvidence.assignee) {
    return fail('field_evidence_missing', '"assignee" needs its own field evidence');
  }
  if (hasDueDate && !fieldEvidence.dueDate) {
    return fail('field_evidence_missing', '"dueDate" needs its own field evidence');
  }
  if (!hasAssignee && fieldEvidence.assignee) {
    return fail('field_evidence_unexpected', 'assignee evidence was supplied without an assignee value');
  }
  if (!hasDueDate && fieldEvidence.dueDate) {
    return fail('field_evidence_unexpected', 'due-date evidence was supplied without a due date value');
  }

  if (hasAssignee) {
    const checked = validateFieldEvidence(
      'assignee',
      fieldEvidence.assignee,
      payload.assignee as string,
      resolved.item,
      resolved.itemText
    );
    if (!checked.ok) return checked;
    canonicalEvidence.fieldEvidence.assignee = checked.evidence;
  }

  if (hasDueDate) {
    const dueDate = (payload.dueDate as string).trim();
    if (!isIsoDay(dueDate)) {
      return fail('due_date_invalid', 'the due date must be a valid YYYY-MM-DD day');
    }
    const evidence = fieldEvidence.dueDate;
    if (!evidence) {
      return fail('field_evidence_missing', '"dueDate" needs its own field evidence');
    }
    if (evidence.basis !== 'meeting_date' && evidence.basis !== 'absolute') {
      return fail('date_basis_invalid', 'the due date needs a meeting_date or absolute basis');
    }
    const checked = validateFieldEvidence(
      'dueDate',
      evidence,
      dueDate,
      resolved.item,
      resolved.itemText
    );
    if (!checked.ok) return checked;

    const source = evidence.source;
    if (source === 'dateRequired') {
      const required = normaliseItemText(resolved.item.dateRequired);
      if (isIsoDay(required)) {
        if (evidence.basis !== 'absolute') {
          return fail(
            'date_basis_invalid',
            'an ISO dateRequired value is an absolute basis, not a meeting-date resolution'
          );
        }
        if (dueDate !== required) {
          return fail('field_value_mismatch', 'the due date does not match the ISO dateRequired value');
        }
      }
    }

    if (evidence.basis === 'meeting_date') {
      if (!proposal.source.meetingDate) {
        return fail(
          'date_basis_invalid',
          'a meeting_date basis requires the meeting day actually used for resolution'
        );
      }
      if (!context.meeting.meetingDate) {
        return fail(
          'date_basis_invalid',
          'a relative due date cannot be verified because the meeting has no date'
        );
      }
      if (proposal.source.meetingDate !== context.meeting.meetingDate) {
        return fail(
          'date_basis_mismatch',
          'the meeting date changed after extraction; re-extract the proposal'
        );
      }
    } else if (proposal.source.meetingDate) {
      return fail(
        'date_basis_invalid',
        'an absolute due date must not carry a meeting-date resolution basis'
      );
    }

    canonicalEvidence.fieldEvidence.dueDate = {
      source: checked.evidence.source as 'item' | 'dateRequired',
      quote: checked.evidence.quote,
      offset: checked.evidence.offset,
      basis: evidence.basis,
    };
  } else if (proposal.source.meetingDate) {
    return fail(
      'date_basis_invalid',
      'a proposal without a due date must not carry a date resolution basis'
    );
  }

  if (proposal.occurrenceId) {
    if (!context.history) {
      return fail(
        'occurrence_invalid',
        'an occurrence must be validated against proposal history'
      );
    }
    const occurrence = validateProposalOccurrence(proposal, context.history, context);
    if (!occurrence.ok) return occurrence;
  }

  return { ok: true, canonical: canonicalEvidence };
}

// ── Batch dedupe / supersede (pure, in-memory only) ─────────────────────────

export interface ProposalDedupeResult {
  /** Validated, actionable create_task proposals that may become rows. */
  accepted: MeetingProposal[];
  /** Validated report-only findings. They never become rows. */
  reportOnly: MeetingProposal[];
  /** Kinds outside B3 v1, kept only so a caller can explain the refusal. */
  deferred: Array<{ proposal: MeetingProposal; reason: string }>;
  duplicates: Array<{ proposal: MeetingProposal; duplicateOf: string }>;
  superseded: Array<{ proposal: MeetingProposal; supersededBy: string }>;
  rejected: Array<{ proposal: MeetingProposal; code: ProposalRejectionCode; reason: string }>;
}

/**
 * Deduplicate one extraction batch. Input order is extraction order.
 *
 *   • same `dedupeKey` -> duplicate (one row);
 *   • same `supersedeKey`, different `valueKey` -> the later value supersedes
 *     the earlier pending proposal;
 *   • same `supersedeKey`, same value -> duplicate (one actionable row per
 *     anchor+token, whatever the occurrence);
 *   • different meeting / different token -> never merged.
 *
 * There is deliberately no durable disposition here: P-8 owns expiry, claims,
 * terminal blocking and persistence. This function cannot write anything.
 */
export function dedupeMeetingProposals(
  proposals: readonly MeetingProposal[],
  context: ProposalValidationContext
): ProposalDedupeResult {
  const accepted: MeetingProposal[] = [];
  const reportOnly: MeetingProposal[] = [];
  const deferred: ProposalDedupeResult['deferred'] = [];
  const duplicates: ProposalDedupeResult['duplicates'] = [];
  const superseded: ProposalDedupeResult['superseded'] = [];
  const rejected: ProposalDedupeResult['rejected'] = [];
  const byDedupeKey = new Map<string, MeetingProposal>();
  const bySupersedeKey = new Map<string, MeetingProposal>();

  for (const proposal of proposals) {
    if (DEFERRED_KINDS.has(proposal.kind)) {
      deferred.push({ proposal, reason: 'this proposal kind is outside B3 v1' });
      continue;
    }
    const validation = validateMeetingProposal(proposal, context);
    if (!validation.ok) {
      rejected.push({ proposal, code: validation.code, reason: validation.reason });
      continue;
    }
    if (REPORT_ONLY_KINDS.has(proposal.kind)) {
      reportOnly.push(proposal);
      continue;
    }

    const dedupeKey = proposalDedupeKey(proposal);
    const existing = byDedupeKey.get(dedupeKey);
    if (existing) {
      duplicates.push({ proposal, duplicateOf: existing.id });
      continue;
    }

    const supersedeKey = proposalSupersedeKey(proposal);
    const previous = bySupersedeKey.get(supersedeKey);
    if (previous) {
      if (proposalValueKey(previous) !== proposalValueKey(proposal)) {
        superseded.push({ proposal: previous, supersededBy: proposal.id });
        const index = accepted.indexOf(previous);
        if (index >= 0) accepted.splice(index, 1);
        byDedupeKey.delete(proposalDedupeKey(previous));
      } else {
        duplicates.push({ proposal, duplicateOf: previous.id });
        continue;
      }
    }

    byDedupeKey.set(dedupeKey, proposal);
    bySupersedeKey.set(supersedeKey, proposal);
    accepted.push(proposal);
  }

  return { accepted, reportOnly, deferred, duplicates, superseded, rejected };
}

// ── Production-wiring guard support ──────────────────────────────────────────

/**
 * The kinds that may ever reach a durable meeting proposal row. Exported so a
 * future test can assert the module and the Rust allowlist agree.
 */
export const DURABLE_MEETING_PROPOSAL_KINDS: ReadonlySet<MeetingProposalKind> = new Set(
  ACTIONABLE_PROPOSAL_KINDS
);

/** True only for the one actionable kind. Never an approval or execution. */
export function isActionableMeetingProposal(proposal: MeetingProposal): boolean {
  return (
    proposal.kind === 'create_task' &&
    proposal.applyPath === 'toolExecutor' &&
    proposal.requiresApproval === true &&
    proposal.mayAutoApply === false
  );
}

/** Re-exported so a caller can check a token prefix without re-implementing it. */
export function isSavedItemToken(token: string): boolean {
  return token.startsWith('id:') || token.startsWith('no:');
}
