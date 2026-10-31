/**
 * Icelandic POSITIVE write forms — bounded, explicit SURFACE-FORM recognition.
 *
 * The classifier's broad write signal was a stem with an unbounded `\p{L}*`
 * suffix (`writeLanguage.ICELANDIC_WRITE_STEMS`). That is right for DISCOVERY
 * and wrong for ACCEPTANCE: the same letters the imperative `skráðu` wears are
 * worn by the noun `skrána`, the adjective `uppfært` and the participle
 * `merkt`. "Sýndu mér skrána." therefore classified as a WRITE/CREATE.
 *
 * This module is the ACCEPTANCE half and only the acceptance half. It answers
 * "is there a positive, bounded Icelandic WRITE COMMAND here?" from an explicit
 * per-lemma table of accepted surface forms plus a small, named set of
 * grammatical contexts. It does NOT classify a create/update/delete FAMILY
 * (`writeOperations` is per-lemma evidence, deliberately not one forced family),
 * it does NOT read negations or states itself (those are
 * `writeLanguage`'s neutral evidence, reused), it grants no permission and it
 * has no notion of authority.
 *
 * Positive rule, in order:
 *   • a token is a candidate only when it IS one of a lemma's accepted surface
 *     forms — never `stem + \p{L}*`, and never a generic `-ið`/`-u` suffix;
 *   • the token must be in COMMAND POSITION (clause-initial, or after a
 *     coordinating conjunction) or governed by a permitted REQUEST FRAME
 *     ("Geturðu …", "Ég vil að þú …", "Er hægt að …", "Vinsamlegast …");
 *   • a local negation (`ekki skráðu`) or a copula-governed past participle
 *     (`er skráður`) removes it, via the shared neutral evidence;
 *   • a token inside a quoted span is CONTENT, not the user's command — and a
 *     message that is ENTIRELY a quoted span therefore yields no command;
 *   • a command token immediately followed by a finite copula is a state
 *     description, not an imperative ("Merkið er rautt." is not "Merkið …").
 *
 * Pure: no provider, DB, IPC, store, model or permission. The `\p{L}`
 * boundaries are load-bearing (see `writeLanguage.ts`).
 */

import { isNegationGoverned, isStateDescription } from './writeLanguage';
import { findQuotedSpans } from './quotedSpans';

/** The write-operation EVIDENCE a lemma carries — never a forced single family. */
export type WriteOperation = 'create' | 'update' | 'delete' | 'mutate';

/**
 * One lemma's accepted Icelandic surface forms.
 *
 * `occurrenceStems` is DOCUMENTATION of what the old broad stem matcher saw; it
 * is deliberately NOT used for acceptance. Only the explicit form lists are.
 */
export interface WriteFormLemma {
  /** Canonical infinitive — the lemma's identity in evidence and logs. */
  lemma: string;
  /** Stems the OLD discovery matcher used (evidence only, never acceptance). */
  occurrenceStems: string[];
  /** Forms accepted at COMMAND POSITION (imperative singular/plural, bare request). */
  imperatives: string[];
  /** Infinitives accepted only under a permitted governing request frame. */
  infinitives: string[];
  /** Finite request forms accepted only under a permitted governing request frame. */
  finiteRequestForms: string[];
  /** Supine/participle request forms accepted only under a governing request frame. */
  supines?: string[];
  /** Lemma-specific request frames; the shared `REQUEST_FRAMES` when absent. */
  frames?: RegExp[];
  /** Write-operation evidence. More than one entry means the family is unsettled. */
  writeOperations: readonly WriteOperation[];
}

/**
 * A permitted governing REQUEST frame — the clause text that must immediately
 * precede a framed form for it to be a request rather than a statement.
 * Anchored at the end of the clause prefix, so the frame must directly govern
 * the form.
 */
export const REQUEST_FRAMES: readonly RegExp[] = [
  // "Geturðu skráð …?", "Viltu loka …?", "Máttu breyta …?", "Gætirðu …?".
  /(?:^|\s)(?:geturðu|getur\s+þú|gætirðu|gætir\s+þú|getið(?:\s+þið)?|viltu|vilt\s+þú|viljið(?:\s+þið)?|máttu|mættirðu|myndirðu|myndir\s+þú)\s*$/iu,
  // "Ég vil að þú skráir …", "Ég vildi að þú …, "Ég þarf að þú …".
  /(?:^|\s)(?:ég\s+vil\s+að\s+þ(?:ú|ið)|ég\s+vildi\s+að\s+þ(?:ú|ið)|ég\s+þarf\s+að\s+þ(?:ú|ið))\s*$/iu,
  // "Ég bið þig að …, "Má ég biðja þig að …".
  /(?:^|\s)(?:ég\s+bið\s+þig\s+að|má\s+ég\s+biðja\s+þig\s+að|ég\s+vil\s+biðja\s+þig\s+að)\s*$/iu,
  // "Er hægt að skrá …?" is the polite request form, not a state question.
  /(?:^|\s)er\s+hægt\s+að\s*$/iu,
  // Courtesy markers.
  /(?:^|\s)(?:vinsamlegast|endilega|please)\s*$/iu,
  // English polite requests that can precede an Icelandic verb.
  /\b(?:can|could|would|will)\s+you\s*$/iu,
  /\b(?:i\s+want\s+you\s+to|i'?d\s+like\s+you\s+to|go\s+ahead\s+and|make\s+sure\s+to|remember\s+to|be\s+sure\s+to)\s*$/iu,
];

/**
 * The accepted-form table. Derived from the production write vocabulary
 * (`ICELANDIC_WRITE_STEMS` plus the forms the app's own requests are phrased
 * with). A bare infinitive that a PM types as an imperative ("Skrá Jón …",
 * "Loka RFI-004.") is listed under `imperatives` as well as `infinitives`.
 */
export const WRITE_FORM_LEMMAS: readonly WriteFormLemma[] = [
  {
    lemma: 'stofna',
    occurrenceStems: ['stofn'],
    imperatives: ['stofna', 'stofnaðu', 'stofnið'],
    infinitives: ['stofna'],
    finiteRequestForms: ['stofnar'],
    supines: ['stofnað'],
    writeOperations: ['create'],
  },
  {
    lemma: 'skrá',
    occurrenceStems: ['skrá'],
    imperatives: ['skrá', 'skráðu', 'skráið'],
    infinitives: ['skrá'],
    finiteRequestForms: ['skráir'],
    supines: ['skráð'],
    writeOperations: ['create', 'update'],
  },
  {
    lemma: 'bæta',
    occurrenceStems: ['bætt', 'bæta'],
    imperatives: ['bæta', 'bættu', 'bætið'],
    infinitives: ['bæta'],
    finiteRequestForms: ['bætir'],
    supines: ['bætt'],
    writeOperations: ['create', 'update'],
  },
  {
    lemma: 'breyta',
    occurrenceStems: ['breytt', 'breyta'],
    imperatives: ['breyta', 'breyttu', 'breytið'],
    infinitives: ['breyta'],
    finiteRequestForms: ['breytir'],
    supines: ['breytt'],
    writeOperations: ['update'],
  },
  {
    lemma: 'uppfæra',
    occurrenceStems: ['uppfær'],
    imperatives: ['uppfæra', 'uppfærðu', 'uppfærið'],
    infinitives: ['uppfæra'],
    finiteRequestForms: ['uppfærir'],
    supines: ['uppfært', 'uppfærð'],
    writeOperations: ['update'],
  },
  {
    // "Leiðréttu fundargerðina …" — correcting a record is an edit, and without
    // this lemma the imperative was invisible to the classifier, so a minutes
    // correction read as no-write and never reached a tool. Accepted forms are
    // the ones a PM types; the stem is evidence only (never acceptance).
    lemma: 'leiðrétta',
    occurrenceStems: ['leiðrétt'],
    imperatives: ['leiðrétta', 'leiðréttu', 'leiðréttið'],
    infinitives: ['leiðrétta'],
    finiteRequestForms: ['leiðréttir'],
    supines: ['leiðrétt'],
    writeOperations: ['update'],
  },
  {
    lemma: 'loka',
    occurrenceStems: ['loka'],
    imperatives: ['loka', 'lokaðu', 'lokið'],
    infinitives: ['loka'],
    finiteRequestForms: ['lokar'],
    supines: ['lokað'],
    writeOperations: ['update'],
  },
  {
    lemma: 'eyða',
    occurrenceStems: ['eyð'],
    imperatives: ['eyða', 'eyddu', 'eyðið'],
    infinitives: ['eyða'],
    finiteRequestForms: ['eyðir'],
    supines: ['eytt'],
    writeOperations: ['delete'],
  },
  {
    lemma: 'setja',
    occurrenceStems: ['sett', 'setja'],
    imperatives: ['setja', 'settu', 'setjið'],
    infinitives: ['setja'],
    finiteRequestForms: ['setur'],
    supines: ['sett'],
    writeOperations: ['create', 'update'],
  },
  {
    lemma: 'færa',
    occurrenceStems: ['fær'],
    imperatives: ['færa', 'færðu', 'færið'],
    infinitives: ['færa'],
    finiteRequestForms: ['færir'],
    supines: ['fært'],
    writeOperations: ['update'],
  },
  {
    lemma: 'merkja',
    occurrenceStems: ['merk'],
    imperatives: ['merkja', 'merktu', 'merkið'],
    infinitives: ['merkja'],
    finiteRequestForms: ['merkir'],
    supines: ['merkt'],
    writeOperations: ['update'],
  },
  {
    lemma: 'úthluta',
    occurrenceStems: ['úthlut'],
    imperatives: ['úthluta', 'úthlutaðu', 'úthlutið'],
    infinitives: ['úthluta'],
    finiteRequestForms: ['úthlutar'],
    supines: ['úthlutað'],
    writeOperations: ['update'],
  },
  {
    lemma: 'tengja',
    occurrenceStems: ['tengd', 'tengja'],
    imperatives: ['tengja', 'tengdu', 'tengið'],
    infinitives: ['tengja'],
    finiteRequestForms: ['tengir'],
    supines: ['tengt'],
    writeOperations: ['create', 'update'],
  },
  {
    lemma: 'hækka',
    occurrenceStems: ['hækk'],
    imperatives: ['hækka', 'hækkaðu', 'hækkið'],
    infinitives: ['hækka'],
    finiteRequestForms: ['hækkar'],
    supines: ['hækkað'],
    writeOperations: ['update'],
  },
  {
    lemma: 'lækka',
    occurrenceStems: ['lækk'],
    imperatives: ['lækka', 'lækkaðu', 'lækkið'],
    infinitives: ['lækka'],
    finiteRequestForms: ['lækkar'],
    supines: ['lækkað'],
    writeOperations: ['update'],
  },
  {
    // The tick-off verb is spelled `haka` in the corpus ("Hakaðu við …"); the
    // `kk` spelling is accepted too so the recognizer is not defeated by a
    // variant. `hak` is the old stem.
    lemma: 'haka',
    occurrenceStems: ['hak'],
    imperatives: ['haka', 'hakaðu', 'hakið', 'hakka', 'hakkaðu', 'hakkið'],
    infinitives: ['haka', 'hakka'],
    finiteRequestForms: ['hakar', 'hakkar'],
    supines: ['hakað', 'hakkað'],
    writeOperations: ['update'],
  },
  {
    lemma: 'bóka',
    occurrenceStems: ['bóka'],
    imperatives: ['bóka', 'bókaðu', 'bókið'],
    infinitives: ['bóka'],
    finiteRequestForms: ['bókar'],
    supines: ['bókað'],
    writeOperations: ['create'],
  },
  {
    // "Samstilltu fundina í Dagatal." — filling the calendar from Outlook is a
    // write, and without this lemma the imperative was invisible to the
    // classifier, so the ONE deterministic sync the app advertises could not be
    // reached by the phrasing a PM actually uses. Accepted forms are the verb
    // forms only: the participle `samstillt` is framed, never a bare command
    // (a state — "fundurinn er samstilltur" — is not a request).
    lemma: 'samstilla',
    occurrenceStems: ['samstill'],
    imperatives: ['samstilla', 'samstilltu', 'samstillið'],
    infinitives: ['samstilla'],
    finiteRequestForms: ['samstillir'],
    supines: ['samstillt'],
    writeOperations: ['create'],
  },
  {
    // Not part of the old broad stem set, but the persistence imperative the
    // required homograph set names ("Vistaðu skjalið." must be a write).
    lemma: 'vista',
    occurrenceStems: ['vista'],
    imperatives: ['vista', 'vistaðu', 'vistið'],
    infinitives: ['vista'],
    finiteRequestForms: ['vistar'],
    supines: ['vistað'],
    writeOperations: ['create'],
  },
];

// ── Accepted-form indices ────────────────────────────────────────────────────

const COMMAND_FORM_INDEX = new Map<string, WriteFormLemma>();
const FRAMED_FORM_INDEX = new Map<string, WriteFormLemma>();

function indexForm(index: Map<string, WriteFormLemma>, form: string, lemma: WriteFormLemma): void {
  const key = form.toLowerCase();
  const existing = index.get(key);
  // A collision between lemmas is not fatal: the first wins for evidence, and
  // both are genuine write forms (the shape is a write either way).
  if (!existing) index.set(key, lemma);
}

for (const lemma of WRITE_FORM_LEMMAS) {
  for (const form of lemma.imperatives) {
    indexForm(COMMAND_FORM_INDEX, form, lemma);
    // A bare imperative doubles as an infinitive ("Skrá Jón …" / "Geturðu skrá …").
    indexForm(FRAMED_FORM_INDEX, form, lemma);
  }
  for (const form of lemma.infinitives) indexForm(FRAMED_FORM_INDEX, form, lemma);
  for (const form of lemma.finiteRequestForms) indexForm(FRAMED_FORM_INDEX, form, lemma);
  for (const form of lemma.supines ?? []) indexForm(FRAMED_FORM_INDEX, form, lemma);
}

// ── Context ──────────────────────────────────────────────────────────────────

/** A clause-initial command may follow a coordinating conjunction. */
const COORDINATOR_TAIL = /(?<!\p{L})(?:og|and|svo|then|síðan)(?!\p{L})\s*$/iu;

/**
 * Clause boundaries for COMMAND POSITION, including an address colon. A message
 * routinely addresses a project/chip before the instruction — "Í G9 - Ölgerðin:
 * breyttu forgangi á verkefninu …" — and the imperative after that colon is
 * clause-initial in the instruction, not an object of the address. This is a
 * local boundary for command position only; the shared negation/state evidence
 * keeps `writeLanguage`'s own boundaries.
 */
const COMMAND_RESET = /[.;!?:,\n—–]+|(?<!\p{L})(?:og|en|síðan|svo|and|but|then)(?!\p{L})/giu;

/** The instruction prefix before `start`, after the last clause/address reset. */
function commandPrefix(text: string, start: number): string {
  const raw = text.slice(Math.max(0, start - 48), start);
  let last = -1;
  COMMAND_RESET.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = COMMAND_RESET.exec(raw)) !== null) last = m.index + m[0].length;
  return last >= 0 ? raw.slice(last) : raw;
}

/** A finite copula immediately after the token makes it a subject, not a verb. */
const IMMEDIATE_COPULA = /^\s+(?:er|eru|var|voru|verður|verða|virðist)(?!\p{L})/iu;

/**
 * Is the clause prefix a command position? Clause-initial (empty prefix after
 * the last reset) or immediately after a coordinator. A prefix governed by an
 * explicit request frame is handled separately, so it need not be empty.
 */
function isCommandPosition(prefixTrimmed: string): boolean {
  return prefixTrimmed === '' || COORDINATOR_TAIL.test(prefixTrimmed);
}

/** The governing request frame for `lemma` at the end of `prefixTrimmed`, or null. */
function governingFrame(prefixTrimmed: string, lemma: WriteFormLemma): string | null {
  const frames = lemma.frames ?? REQUEST_FRAMES;
  for (const re of frames) {
    re.lastIndex = 0;
    const m = re.exec(prefixTrimmed);
    if (m) return m[0].trim();
  }
  return null;
}

/** The quoted spans of `text`, as index ranges. */
function quotedRanges(text: string): Array<readonly [number, number]> {
  return findQuotedSpans(text).map((s) => [s.start, s.end] as const);
}

function insideRange(ranges: Array<readonly [number, number]>, start: number, end: number): boolean {
  return ranges.some(([a, b]) => start >= a && end <= b);
}

// ── Recognition ──────────────────────────────────────────────────────────────

/** How a positive write form was admitted. */
export type PositiveWriteAdmission = 'command_position' | 'request_frame';

export interface PositiveWriteMatch {
  /** The lemma that accepted the token. */
  lemma: string;
  /** The matched surface text (original case). */
  surface: string;
  start: number;
  end: number;
  /** Why it counted as a command, not a statement. */
  admission: PositiveWriteAdmission;
  /** The governing request frame, when one admitted it. */
  frame?: string;
  /** The bounded clause the token sits in. */
  clause: string;
  /** The lemma's write-operation evidence (never a forced single family). */
  operations: readonly WriteOperation[];
}

/**
 * Every positive Icelandic write command in `text`.
 *
 * Operates on the given text and applies its own quote suppression, so a caller
 * may pass either raw text or `ownWords`. A message that is entirely a quoted
 * span returns `[]`: a fully quoted instruction is content, not a command.
 */
export function findPositiveWriteCommands(text: string): PositiveWriteMatch[] {
  const source = String(text ?? '');
  if (!source) return [];
  const quoted = quotedRanges(source);
  const out: PositiveWriteMatch[] = [];
  for (const m of source.matchAll(/\p{L}+/gu)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (insideRange(quoted, start, end)) continue;
    const token = m[0].toLowerCase();
    const commandLemma = COMMAND_FORM_INDEX.get(token);
    const framedLemma = FRAMED_FORM_INDEX.get(token);
    const lemma = commandLemma ?? framedLemma;
    if (!lemma) continue;
    // The shared neutral evidence: a negated token and a copula-governed
    // participle are not commands.
    if (isNegationGoverned(source, start, end)) continue;
    if (isStateDescription(source, start, end)) continue;
    const prefix = commandPrefix(source, start).trim();
    const frame = governingFrame(prefix, lemma);
    const atCommand = !!commandLemma && isCommandPosition(prefix);
    if (!atCommand && !frame) continue;
    // A command token followed immediately by a copula is a subject noun
    // ("Merkið er rautt."), not an imperative.
    if (IMMEDIATE_COPULA.test(source.slice(end, end + 24))) continue;
    out.push({
      lemma: lemma.lemma,
      surface: m[0],
      start,
      end,
      admission: atCommand ? 'command_position' : 'request_frame',
      ...(frame ? { frame } : {}),
      clause: `${commandPrefix(source, start)}${m[0]}`.trim(),
      operations: lemma.writeOperations,
    });
  }
  return out;
}

/** Does `text` carry any positive Icelandic write command? */
export function hasPositiveWriteCommand(text: string): boolean {
  return findPositiveWriteCommands(text).length > 0;
}
