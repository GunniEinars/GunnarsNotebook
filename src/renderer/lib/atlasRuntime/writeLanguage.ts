/**
 * Icelandic write-language EVIDENCE — one neutral discovery layer for the Atlas
 * runtime.
 *
 * `intent.ts` (classifyTurn, hasExplicitWriteRequest, the no-write verdict) and
 * `writeEnvelope.ts` (hasWriteVerbLanguage) each carried their own copy of the
 * same problem: find the write tokens in a message, decide whether a local
 * negation governs them, decide whether they are a copula-governed state
 * description rather than a request, and read the clause they sit in. The two
 * copies of the Icelandic stem vocabulary and the two copies of the context
 * logic were drifting.
 *
 * This module is the ONE implementation of that discovery. It answers "what
 * write-shaped language is here, and in what context" — never "is this
 * allowed", "is this authorised", "what should be written" or "what kind of
 * write is it".
 *
 * PURE. No provider, DB, IPC, store, model, permission or executor. It returns
 * EVIDENCE, never permission: it deliberately exports NO `allowed`,
 * `authorised`, `writeBasis`, `permission`, `finalIntent` or positive-command
 * verdict. The policy verdicts live in their own layers
 * (`classifyTurn`, `hasExplicitWriteRequest`, `deriveWriteEnvelope`,
 * `checkWriteAuthority`, `turnPolicy`), which consume the evidence below.
 *
 * The vocabulary is shared, the FAMILY is not. `CREATE_PATTERNS` /
 * `UPDATE_PATTERNS` / `DELETE_PATTERNS` in `intent.ts` stay in their policy
 * layer: they deliberately differ from the broad write signal (a verb can
 * classify `write` / `unknown` today) and collapsing them into one authoritative
 * create/update/delete family would change current behaviour.
 *
 * The `\p{L}` boundaries are load-bearing: `\b` is ASCII-only and never fires
 * after ð/á/ö, so every Icelandic pattern uses `(?<!\p{L})` … `\p{L}*`.
 */

import { ownWords } from './quotedSpans';

// ── Shared Icelandic stem vocabulary ─────────────────────────────────────────

/**
 * The canonical Icelandic write STEM atoms shared by every broad write-signal
 * scan. A stem is matched with a loose `\p{L}*` suffix because Icelandic
 * declines and compounds freely (skrá / skráðu / skráning / skráður).
 *
 * This is the single source of the broad stem vocabulary: `intent.ts`'s
 * `WRITE_PATTERNS` and `writeEnvelope.ts`'s `hasWriteVerbLanguage` both compose
 * their pattern from it instead of retyping the alternation.
 */
export const ICELANDIC_WRITE_STEMS =
  'stofn|skrá|bætt|bæta|breytt|breyta|uppfær|loka|eyð|sett|setja|fær|merk|úthlut|tengd|tengja|hækk|lækk|hak|bóka';

/**
 * The write-envelope signal's own historical atom set: the shared stems PLUS
 * `búðu`, `búa`, `minntu` and `sendu`, which the envelope has always matched in
 * its RAW, state-blind, negation-blind signal and the classifier deliberately
 * does NOT carry in its broad stem pattern. Preserved here so the envelope
 * behaves exactly as before while the vocabulary still lives in one module.
 */
export const ICELANDIC_ENVELOPE_WRITE_STEMS = `${ICELANDIC_WRITE_STEMS}|búðu|búa|minntu|sendu`;

// ── Neutral evidence shapes ──────────────────────────────────────────────────

/**
 * The surface morphology of a matched token — EVIDENCE only. It is never used
 * to accept or reject a request in this commit; the acceptance policy lives in
 * `intent.ts`.
 *
 *   • `imperative`  — the token ends in `u`, the Icelandic imperative marker
 *                     (skráðu, bættu, merktu, settu, tengdu, uppfærðu).
 *   • `participle`  — the stem's dental ending with an optional weak inflection
 *                     (skráður, uppfært, merkt, bætt).
 *   • `unknown`     — anything else (infinitive, finite form, noun, adjective).
 */
export type WriteMorphology = 'imperative' | 'participle' | 'unknown';

/** One discovered write-shaped token, with its neutral context evidence. */
export interface WriteOccurrence {
  /** The matched surface text. */
  text: string;
  /** Index of the match in the scanned text. */
  start: number;
  /** One past the match. */
  end: number;
  /**
   * Best-effort surface stem: the token's leading letter run, lowercased. This
   * is a label for the evidence, NOT a classification — no policy reads it.
   */
  matchedStem: string;
  /** The token's morphological shape (see `WriteMorphology`). */
  morphology: WriteMorphology;
  /** A local negation governs this occurrence. */
  negated: boolean;
  /** A copula/perfect auxiliary governs this as a past participle — a state. */
  stateDescription: boolean;
  /** The cue that governed an exclusion (the auxiliary or the negation). */
  governingCue?: string;
  /** The clause the occurrence sits in, bounded (prefix + token + suffix). */
  clause: string;
  /**
   * Evidence only: this occurrence came from a raw lexical/pattern scan, never
   * from a parsed syntactic form.
   */
  rawStemMatch: boolean;
}

/** Write-language evidence in both scopes. */
export interface WriteLanguageEvidence {
  /** Occurrences in the user's OWN words (quoted content set aside). */
  ownWords: WriteOccurrence[];
  /** Occurrences in the RAW message text, quotes included. */
  raw: WriteOccurrence[];
}

// ── Negation context ─────────────────────────────────────────────────────────

/** A negation that can govern a verb to its RIGHT. */
const NEGATION_BEFORE =
  /\b(?:do\s+not|don'?t|does\s+not|doesn'?t|never|without|avoid|not|no)\b|(?<!\p{L})(?:ekki|aldrei|hvorki)(?!\p{L})|(?<!\p{L})án(?:\s+þess\s+að)?(?!\p{L})/giu;
/** A word between a negation and a verb that makes it a REQUEST ("don't forget to"). */
const NEGATION_CANCEL = /\b(?:forget|fail|neglect|hesitate|miss|gleym)\p{L}*/iu;
/** Clause/sentence resets. A negation never governs across one of these. */
const CLAUSE_RESET = /[.;!?,\n—–]+|(?<!\p{L})(?:og|en|síðan|svo|and|but|then)(?!\p{L})/giu;
/** "no changes/updates…" immediately after a verb negates it ("make no changes"). */
const NO_CHANGE_OBJECT =
  /^\s*(?:\p{L}+\s+){0,2}?no\s+(?:further\s+|more\s+|new\s+|any\s+)?(?:changes?|updates?|edits?|writes?|modifications?|actions?|tasks?|risks?|rfis?|rfi'?s?|notes?|events?|deliverables?|submittals?|transmittals?|change\s*orders?|contacts?|projects?)\b/iu;
/** A negation that TRAILS the verb it governs: "birtu þetta ekki", "breyttu engu". */
const TRAILING_NEGATION =
  /^\s*(?:\p{L}+\s+){0,2}?(?:ekki(?!\p{L})|not\b|(?<!\p{L})(?:ekkert|engu|engum|engar|engin|neinu|neitt|nokkru)(?!\p{L}))/iu;

// ── State-description context ────────────────────────────────────────────────

/**
 * Forms of `vera` and the perfect auxiliary `hafa` that GOVERN a following past
 * participle: "er skráður", "var uppfært", "hefur verið skráð", "eru merkt".
 *
 * Deliberately only the FINITE copulas and the perfect auxiliary: `vera`,
 * `verða`/`verður` (obligation, "þú verður að skrá") and `búið` ("Búið til …")
 * can precede a genuine imperative, so they are NOT included.
 */
const STATE_AUXILIARY_BEFORE =
  /(?<!\p{L})(?:er|eru|var|voru|hef|hefur|höfum|hafið|hafa|hafði|hafðir|höfðu)(?!\p{L})(?:\s+\p{L}+){0,2}\s+$/iu;

/**
 * A past-participle / adjectival shape: the stem's dental ending (`-að`, `-uð`,
 * `-ð`, `-t`, `-d`, `-tt`, `-dd`) plus an optional weak inflection. The
 * `-a`/`-ið` inflections are deliberately absent — `eyða` (infinitive) ends in
 * the same `-ða` as a feminine participle would, and `-ið` is the plural
 * imperative ("skráið"), so including either would start excluding real
 * requests.
 */
const PARTICIPLE_SHAPE = /(?:að|uð|ð|t|d|tt|dd)(?:ur|ir|ar|um|s)?$/u;

// ── Clause context ───────────────────────────────────────────────────────────

/** The text of the clause immediately before `start`, after the last reset. */
export function clausePrefix(text: string, start: number): string {
  const raw = text.slice(Math.max(0, start - 48), start);
  let last = -1;
  CLAUSE_RESET.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CLAUSE_RESET.exec(raw)) !== null) last = m.index + m[0].length;
  return last >= 0 ? raw.slice(last) : raw;
}

/** The text of the clause immediately after `end`, before the next reset. */
export function clauseSuffix(text: string, end: number, limit = 32): string {
  const raw = text.slice(end, end + limit);
  CLAUSE_RESET.lastIndex = 0;
  const m = CLAUSE_RESET.exec(raw);
  return m ? raw.slice(0, m.index) : raw;
}

// ── Evidence predicates ──────────────────────────────────────────────────────

/**
 * The negation governing the token at `[start, end)`, or `null`.
 *
 * The window is local AND clause-scoped, so a prohibition in one clause cannot
 * silently negate a genuine request in the next.
 */
function negationGovernor(text: string, start: number, end: number): string | null {
  const before = clausePrefix(text, start);
  let lastNegEnd = -1;
  let cue: string | null = null;
  NEGATION_BEFORE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = NEGATION_BEFORE.exec(before)) !== null) {
    lastNegEnd = m.index + m[0].length;
    cue = m[0];
  }
  if (lastNegEnd >= 0) {
    const gap = before.slice(lastNegEnd);
    const words = gap.trim().split(/\s+/).filter(Boolean);
    if (words.length <= 4 && !NEGATION_CANCEL.test(gap)) return cue;
  }
  const after = clauseSuffix(text, end);
  if (TRAILING_NEGATION.test(after)) return 'trailing negation';
  if (NO_CHANGE_OBJECT.test(after)) return 'no-change object';
  return null;
}

/** Is the token at `[start, end)` governed by a local negation? */
export function isNegationGoverned(text: string, start: number, end: number): boolean {
  return negationGovernor(text, start, end) !== null;
}

/** The copula/auxiliary governing `start`, when the token is a participle. */
function stateGovernor(text: string, start: number): string | null {
  const m = STATE_AUXILIARY_BEFORE.exec(clausePrefix(text, start));
  if (!m) return null;
  return m[0].trim().split(/\s+/)[0] ?? null;
}

/**
 * Is the token at `[start, end)` a passive/perfect participle under a copula or
 * auxiliary — a state DESCRIPTION rather than a request?
 *
 * Three conditions, together, keep this from weakening a real write:
 *   • the token must be a PARTICIPLE, not an infinitive or finite form — so
 *     "Er hægt að skrá Jón?" (infinitive, a request) stays a write;
 *   • it must not end in `u`, the imperative marker (`skráðu`, `bættu`,
 *     `merktu`, `settu`, `tengdu`, `uppfærðu`) — so every imperative is kept;
 *   • a copula/auxiliary must actually govern it — so an attributive "Nýtt
 *     verkefni …" is still the create signal the existing tests require.
 */
export function isStateDescription(text: string, start: number, end: number): boolean {
  const token = text.slice(start, end);
  if (/u$/u.test(token)) return false; // imperative marker
  if (!PARTICIPLE_SHAPE.test(token)) return false; // infinitive / finite / noun
  return STATE_AUXILIARY_BEFORE.test(clausePrefix(text, start));
}

/** The surface morphology of a token — evidence only. */
export function morphologyOf(token: string): WriteMorphology {
  if (/u$/u.test(token)) return 'imperative';
  if (PARTICIPLE_SHAPE.test(token)) return 'participle';
  return 'unknown';
}

// ── Discovery ────────────────────────────────────────────────────────────────

function occurrenceAt(source: string, start: number, end: number): WriteOccurrence {
  const text = source.slice(start, end);
  const negCue = negationGovernor(source, start, end);
  const state = isStateDescription(source, start, end);
  const stateCue = state ? stateGovernor(source, start) : null;
  const governingCue = state ? stateCue ?? undefined : negCue ?? undefined;
  return {
    text,
    start,
    end,
    matchedStem: (text.match(/^\p{L}+/u)?.[0] ?? text).toLowerCase(),
    morphology: morphologyOf(text),
    negated: negCue !== null,
    stateDescription: state,
    ...(governingCue ? { governingCue } : {}),
    clause: `${clausePrefix(source, start)}${text}${clauseSuffix(source, end)}`.trim(),
    rawStemMatch: true,
  };
}

/**
 * Every occurrence of any of `patterns` in `text`, with its context evidence.
 *
 * This is the ONE occurrence-discovery implementation. `patterns` are supplied
 * by the caller's policy layer (the broad write signal, the review permission,
 * the persistence prohibition, the envelope's own signal) — the module owns HOW
 * a token and its context are read, not WHICH tokens a policy looks for.
 *
 * A global regex is cloned per call, exactly as the previous per-consumer
 * implementation did, so a caller's `lastIndex` is never relied on or mutated.
 */
export function findWriteOccurrences(text: string, patterns: ReadonlyArray<RegExp>): WriteOccurrence[] {
  const source = String(text ?? '');
  const out: WriteOccurrence[] = [];
  for (const p of patterns) {
    const re = new RegExp(p.source, p.flags.includes('g') ? p.flags : `${p.flags}g`);
    let m: RegExpExecArray | null;
    while ((m = re.exec(source)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (m[0].length === 0) {
        re.lastIndex += 1; // never loop on an empty match
        continue;
      }
      out.push(occurrenceAt(source, start, end));
    }
  }
  return out;
}

/**
 * The neutral evidence shape: the write-language occurrences in the user's OWN
 * words and in the RAW message text, so a caller can choose its scope without a
 * second discovery path.
 */
export function writeLanguageEvidence(
  message: string,
  patterns: ReadonlyArray<RegExp>
): WriteLanguageEvidence {
  const raw = String(message ?? '');
  return {
    ownWords: findWriteOccurrences(ownWords(raw), patterns),
    raw: findWriteOccurrences(raw, patterns),
  };
}
