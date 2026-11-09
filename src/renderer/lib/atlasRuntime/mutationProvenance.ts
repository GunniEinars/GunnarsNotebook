/**
 * Where a mutation field's value came from.
 *
 * P2-2A/2B. Confirmed on a live project: a user created a coordination gate with
 * a name, an order and a status and NO date — and the app stored a date the model
 * had invented ("today + 7"). A model parses and proposes; it must not be the
 * source of a canonical value the user never gave.
 *
 * This module decides, deterministically, whether the USER's own message carried
 * a date expression. A model-supplied date is only persisted when the user's
 * words support it (`USER_EXPLICIT`); otherwise it is dropped
 * (`MODEL_INFERRED`) unless the register defines an application-owned default.
 *
 * It is deliberately not RFI/coordination-specific: the same classifier applies
 * to every date-bearing register. New date fields should route through it rather
 * than re-deriving "did the user say a date" locally.
 */

export type FieldProvenance =
  | 'USER_EXPLICIT'
  | 'APPLICATION_DEFAULT'
  | 'MODEL_INFERRED'
  | 'DERIVED_FROM_CANONICAL_STATE';

const MONTHS_IS = [
  'janúar', 'febrúar', 'mars', 'apríl', 'maí', 'júní',
  'júlí', 'ágúst', 'september', 'október', 'nóvember', 'desember',
  'jan', 'feb', 'mar', 'apr', 'jún', 'júl', 'ágú', 'sep', 'okt', 'nóv', 'des',
];
const MONTHS_EN = [
  'january', 'february', 'march', 'april', 'may', 'june', 'july',
  'august', 'september', 'october', 'november', 'december',
  'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec',
];
const WEEKDAYS = [
  'mánudag', 'þriðjudag', 'miðvikudag', 'fimmtudag', 'föstudag', 'laugardag', 'sunnudag',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
];

const MONTH_ALT = [...MONTHS_IS, ...MONTHS_EN].join('|');

/**
 * Does the user's own message contain a date, time or relative-day expression?
 *
 * English `\b` is never used for the Icelandic words: `\b` is ASCII-only and
 * does not fire after / before á é í ó ú ý þ æ ö ð, so `\böll` never matches.
 * Every Icelandic alternative is bounded with `(?<!\p{L})` … `(?!\p{L})`.
 */
export function userSuppliedDate(message: string | undefined): boolean {
  const text = String(message ?? '');
  if (!text.trim()) return false;

  // 1. ISO date (2026-10-12).
  if (/\d{4}-\d{2}-\d{2}/.test(text)) return true;

  // 2. Numeric d.m.y / d/m/y — a real separator between two numeric parts.
  //    The lookbehind stops a match inside a longer number ("RFI-004").
  if (/(?<!\d)\d{1,2}\s*[./-]\s*\d{1,2}(?:\s*[./-]\s*\d{2,4})?(?!\d)/.test(text)) return true;

  // 3. Day + month name — "12. október", "12 october".
  const dayMonth = new RegExp(`(?<!\\d)\\d{1,2}\\.?\\s*(?:${MONTH_ALT})(?!\\p{L})`, 'iu');
  if (dayMonth.test(text)) return true;

  // 4. Month name + day — "október 12".
  const monthDay = new RegExp(`(?<!\\p{L})(?:${MONTH_ALT})\\s+\\d{1,2}(?!\\d)`, 'iu');
  if (monthDay.test(text)) return true;

  // 5. Weekday, explicit ("næsta mánudag", "on Friday", "á föstudaginn").
  const weekday = new RegExp(`(?<!\\p{L})(?:${WEEKDAYS.join('|')})\\p{L}*`, 'iu');
  if (weekday.test(text)) return true;

  // 6. Relative day words.
  if (/(?<!\p{L})(á morgun|í dag|í kvöld|í nótt|í gær|í fyrradag|hinn daginn|fyrir morgundaginn)(?!\p{L})/iu.test(text)) return true;
  if (/\b(tomorrow|today|tonight|yesterday|last night|day after tomorrow)\b/i.test(text)) return true;

  // 7. Relative spans — "eftir viku", "eftir 3 daga", "in 2 weeks", "next week".
  if (/(?<!\p{L})eftir\s+(?:\d+\s+)?(?:dag|daga|viku|vikur|mánuð|mánuði|mánaðar|ár)(?!\p{L})/iu.test(text)) return true;
  if (/\b(?:in|within)\s+\d+\s+(?:day|week|month|year)s?\b/i.test(text)) return true;
  if (/\bnext\s+(?:week|month|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(text)) return true;
  if (/(?<!\p{L})n(?:æsta|æstu)\s+(?:viku|mánuð|mánuði|ár|vikum|mánuðum)(?!\p{L})/iu.test(text)) return true;

  return false;
}

/**
 * Classify a model-supplied date argument against the user's own words.
 *
 * - no value supplied → `APPLICATION_DEFAULT` (the register's own default may apply)
 * - value supplied AND the user's message carries a date → `USER_EXPLICIT`
 * - value supplied with NO date in the message → `MODEL_INFERRED` (must be dropped)
 */
export function provenanceForDateArgument(
  rawUserMessage: string | undefined,
  modelValue: unknown
): FieldProvenance {
  if (modelValue == null || modelValue === '') return 'APPLICATION_DEFAULT';
  const message = String(rawUserMessage ?? '').trim();
  // No user message at all is NOT a model invention: the autonomous loop, the
  // calendar/inbox watchers and the Telegram bridge carry a date derived from
  // their own source (an Outlook meeting's real start), not chosen by a model
  // answering a date-less request. Only a DATE-LESS user message makes a
  // supplied date MODEL_INFERRED.
  if (!message) return 'DERIVED_FROM_CANONICAL_STATE';
  return userSuppliedDate(message) ? 'USER_EXPLICIT' : 'MODEL_INFERRED';
}

/**
 * The one decision every date-bearing create/update makes: keep the model's date
 * only when the user's message supports it, or when the register owns a default.
 */
export function shouldPersistModelDate(
  rawUserMessage: string | undefined,
  modelValue: unknown,
  hasApplicationDefault = false
): boolean {
  const provenance = provenanceForDateArgument(rawUserMessage, modelValue);
  if (provenance === 'USER_EXPLICIT') return true;
  if (provenance === 'MODEL_INFERRED') return hasApplicationDefault;
  return true; // nothing supplied, or derived off-chat — the caller's default logic applies
}

// ─────────────────────────────────────────────────────────────────────────────
// P2-2A/2B generalized to non-date canonical fields.
//
// The confirmed live case was a date, but the same principle applies to every
// canonical value a register persists: a model PARSES and PROPOSES; it must not
// become the SOURCE of a value the user never gave. This half covers owner /
// assignee (person), status, priority, cost (money) and quantity. Descriptions,
// mitigations and responses are CONTENT the user asked the model to write, so
// they are deliberate `USER_EXPLICIT` (never dropped) — the guard is about
// canonical identity/state fields, not prose.
//
// Determinism is the whole point: provenance is decided from the USER'S OWN
// words with a fixed vocabulary, never from a model claim about what it did.
// ─────────────────────────────────────────────────────────────────────────────

export type MutationFieldKind =
  | 'date'
  | 'person'
  | 'status'
  | 'priority'
  | 'money'
  | 'quantity'
  | 'text';

export interface MutationFieldInput {
  /** The user's raw message for this turn. `undefined`/empty is off-chat (loop/watcher/form). */
  message: string | undefined;
  /** The value the model supplied. */
  value: unknown;
  kind: MutationFieldKind;
  /**
   * Values the register itself owns as defaults. A supplied value equal to one
   * of these is `APPLICATION_DEFAULT` and kept. Pass this on CREATE only:
   * on UPDATE a default value is still a change the user did not ask for.
   */
  applicationDefaults?: readonly string[];
  /** Extra words that count as the user naming THIS value (status/priority). */
  synonyms?: readonly string[];
}

const FOLD_SEPARATORS = /[_-]+/g;

function fold(s: unknown): string {
  return String(s ?? '').trim().toLowerCase().replace(FOLD_SEPARATORS, ' ').replace(/\s+/g, ' ');
}

/**
 * Unicode-aware whole-word containment. `\b` is ASCII-only and never fires
 * beside á é í ó ú ý þ æ ö ð, so every Icelandic needle would silently miss.
 */
function containsWord(text: string, needle: string): boolean {
  const n = String(needle ?? '').trim().toLowerCase();
  if (!n) return false;
  const escaped = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  try {
    return new RegExp(`(?<!\\p{L})${escaped}(?!\\p{L})`, 'iu').test(text);
  } catch {
    return text.toLowerCase().includes(n);
  }
}

/** Does the user's own message name this person? A distinctive token is enough. */
export function userNamedPerson(message: string | undefined, value: unknown): boolean {
  const text = String(message ?? '');
  const v = fold(value);
  if (!text.trim() || !v) return false;
  if (containsWord(text, v)) return true;
  const tokens = v.split(/\s+/).filter((t) => t.length >= 3);
  return tokens.some((t) => containsWord(text, t));
}

/**
 * Does the user's message carry this numeric amount (with optional thousand
 * separators)? Raw equality is checked too, for textual values.
 */
export function userSuppliedAmount(message: string | undefined, value: unknown): boolean {
  const text = String(message ?? '');
  if (!text.trim()) return false;
  const raw = String(value ?? '').trim();
  if (!raw) return false;
  if (containsWord(text, raw)) return true;
  const negative = /^\s*-/.test(raw);
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return false;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, '[.,\\s]?');
  try {
    return new RegExp(`(?<!\\d)${negative ? '-' : ''}${grouped}(?!\\d)`).test(text);
  } catch {
    return false;
  }
}

/**
 * Status synonyms a PM actually types, keyed by the canonical vocabulary value.
 * Deliberately bilingual and conservative: a word is listed only when it names
 * the state unambiguously.
 */
const STATUS_SYNONYMS: Record<string, readonly string[]> = {
  done: ['lokið', 'loki', 'lokað', 'lokaðu', 'klárað', 'kláraðu', 'búið', 'afgreitt', 'done', 'complete', 'completed', 'finished', 'closed out'],
  completed: ['lokið', 'loki', 'lokaðu', 'klárað', 'kláraðu', 'búið', 'completed', 'done', 'finished'],
  in_progress: ['í vinnslu', 'vinnslu', 'byrjað', 'byrjaða', 'hafið', 'in progress', 'started', 'begun', 'working on'],
  blocked: ['blokkerað', 'blokkuð', 'hindrað', 'blocked', 'on hold'],
  archived: ['arkíverað', 'arkívera', 'í geymslu', 'archived', 'shelved'],
  todo: ['að gera', 'óbyrjað', 'todo', 'to do', 'not started'],
  submitted: ['sent', 'skilað', 'skilaðu', 'sendu', 'lagður fram', 'submitted', 'issued'],
  under_review: ['í yfirferð', 'yfirferð', 'í skoðun', 'under review', 'in review'],
  answered: ['svarað', 'svaraða', 'svar', 'answered', 'replied'],
  closed: ['lokað', 'lokaða', 'lokaðu', 'loka', 'closed', 'close'],
  rejected: ['hafnað', 'hafnaða', 'hafna', 'hafnaðu', 'synjað', 'rejected', 'declined'],
  cancelled: ['afboðað', 'afboðaðu', 'afboðaða', 'afboða', 'afturkallað', 'kallað af', 'cancelled', 'canceled'],
  withdrawn: ['dregið til baka', 'withdrawn'],
  draft: ['drög', 'drögum', 'frumdrög', 'draft'],
  open: ['opið', 'opinn', 'open'],
  occurred: ['orðið', 'gerst', 'occurred', 'happened'],
  mitigating: ['í mótvægisaðgerð', 'mótvægisaðgerð', 'mitigating'],
  mitigated: ['mótvægisaðgerðir', 'búið að milda', 'mitigated'],
  accepted: ['samþykkt', 'viðtekið', 'accepted'],
  upcoming: ['framundan', 'næst', 'upcoming'],
  active: ['í gangi', 'virkur', 'active'],
  on_hold: ['í bið', 'bið', 'on hold'],
  issued: ['útgefið', 'gefinn út', 'issued'],
  revise_resubmit: ['endursenda', 'lagfæra og skila', 'revise and resubmit'],
  sent: ['sent', 'skilað', 'sent'],
  superseded: ['leyst af hólmi', 'superseded'],
  not_started: ['ekki byrjað', 'not started', 'óbyrjað'],
  delivered: ['afhent', 'afhenta', 'afhentu', 'afhenda', 'afhentri', 'delivered', 'deliver'],
  approved: ['samþykkt', 'samþykktu', 'samþykkta', 'approved', 'approve'],
  // The remaining deliverable vocabulary (`DELIVERABLE_STATUSES`). These words
  // are only ever read AFTER the chat authority has already bound exactly this
  // value, so they widen the provenance agreement, never the authority.
  planned: ['planned', 'áætluð', 'áætlað', 'áætlaða', 'í áætlun'],
  internal_review: ['í innri yfirferð', 'innri yfirferð', 'internal review'],
  external_review: ['í ytri yfirferð', 'ytri yfirferð', 'external review'],
  revision_required: ['þarf lagfæringu', 'lagfæringu', 'revision required', 'revise'],
};

/** Priority synonyms a PM actually types. */
const PRIORITY_SYNONYMS: Record<string, readonly string[]> = {
  high: ['há', 'hátt', 'hár', 'háan', 'háu', 'háum', 'háar', 'mikil', 'mikilvægt', 'forgangur', 'forgangs', 'brýnt', 'brýn', 'high', 'urgent', 'critical'],
  urgent: ['há', 'háan', 'brýnt', 'brýn', 'mikilvægt', 'urgent', 'critical', 'asap', 'strax'],
  medium: ['miðlungs', 'mið', 'venjulegt', 'medium', 'normal', 'standard'],
  low: ['lág', 'lágt', 'lágan', 'lágri', 'minniháttar', 'low', 'minor'],
};

/**
 * Find the synonym list for a vocabulary value.
 *
 * `fold` turns a hyphen into a SPACE, while the maps are keyed with an
 * underscore (`in_progress`), so a register value like the task status
 * `in-progress` matched NO key and its own synonym ("í vinnslu") was never
 * accepted — an explicit "settu í vinnslu" update was then dropped as
 * model-inferred. Compare through the same folding on both sides, so a key and a
 * value are the same word whatever separator the register uses.
 */
function synonymsFor(
  map: Record<string, readonly string[]>,
  value: unknown
): readonly string[] {
  const raw = String(value ?? '').trim().toLowerCase();
  const direct = map[raw] ?? map[fold(value)];
  if (direct) return direct;
  const folded = fold(value);
  for (const [key, synonyms] of Object.entries(map)) {
    if (fold(key) === folded) return synonyms;
  }
  return [];
}

/** The words that count as the user naming a given status value. */
export function synonymsForStatus(value: unknown): readonly string[] {
  return synonymsFor(STATUS_SYNONYMS, value);
}

/** The words that count as the user naming a given priority value. */
export function synonymsForPriority(value: unknown): readonly string[] {
  return synonymsFor(PRIORITY_SYNONYMS, value);
}

/**
 * Classify one model-supplied field against the user's own words.
 *
 * - nothing supplied → `APPLICATION_DEFAULT`
 * - supplied, no user message (loop/watcher/form/Telegram) → `DERIVED_FROM_CANONICAL_STATE`
 * - supplied, user's words support it → `USER_EXPLICIT`
 * - supplied, user never named it → `MODEL_INFERRED`
 */
export function classifyMutationField(input: MutationFieldInput): FieldProvenance {
  const { message, value, kind } = input;
  if (value == null || value === '' || (Array.isArray(value) && value.length === 0)) {
    return 'APPLICATION_DEFAULT';
  }
  const msg = String(message ?? '').trim();
  if (!msg) return 'DERIVED_FROM_CANONICAL_STATE';

  switch (kind) {
    case 'date':
      return userSuppliedDate(msg) ? 'USER_EXPLICIT' : 'MODEL_INFERRED';
    case 'person':
      return userNamedPerson(msg, value) ? 'USER_EXPLICIT' : 'MODEL_INFERRED';
    case 'money':
    case 'quantity':
      return userSuppliedAmount(msg, value) ? 'USER_EXPLICIT' : 'MODEL_INFERRED';
    case 'status':
    case 'priority': {
      const v = fold(value);
      if (input.applicationDefaults?.some((d) => fold(d) === v)) return 'APPLICATION_DEFAULT';
      const synonyms =
        input.synonyms ??
        (kind === 'status' ? synonymsForStatus(value) : synonymsForPriority(value));
      if (containsWord(msg, v) || synonyms.some((s) => containsWord(msg, s))) return 'USER_EXPLICIT';
      return 'MODEL_INFERRED';
    }
    case 'text':
    default:
      // Prose the user asked the model to write is content, not a canonical
      // value. It is never a model invention to be suppressed.
      return 'USER_EXPLICIT';
  }
}

/**
 * The one decision every register field makes: keep the model's value only when
 * the user's words support it, it is an owned default, or it is derived
 * off-chat. `MODEL_INFERRED` is dropped.
 */
export function shouldPersistMutationField(input: MutationFieldInput): boolean {
  return classifyMutationField(input) !== 'MODEL_INFERRED';
}
