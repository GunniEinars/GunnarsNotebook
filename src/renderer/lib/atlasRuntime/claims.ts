/**
 * What change does this ANSWER claim? — a taxonomy, not one giant regex.
 *
 * `claimCheck.ts` already knew the sharpest failure this app has produced: Atlas
 * answering "Done — updated RFI #1024 …" when no tool ran. What it gated on was
 * the USER's turn — `intent.verb === 'read'/'analyze'` was exempt, on the theory
 * that narrating history is expected. That premise is wrong in one direction and
 * was only ever safe in the other:
 *
 *   • "Hvað gerðist með RFI-031?" classifies as a READ. A model answering "Ég
 *     lokaði henni" is claiming a change, and the old gate could not see it.
 *   • Narration ("þrjár voru lokaðar í síðustu viku") is a STATE description,
 *     not a claim — and that distinction is a property of the SENTENCE, not of
 *     the turn that contained it.
 *
 * So the unit of judgement moves from the turn to the sentence. A sentence is a
 * claim when it describes a COMPLETED action with an agentive shape:
 *
 *   • Icelandic first-person past — "lokaði", "uppfærði", "bætti" — and the
 *     participle headlines a model reaches for ("Lokið RFI — …", "Búið að loka").
 *     Bare participles preceded by `er/eru/var/voru` are STATE descriptions and
 *     are excluded: "RFI-031 er lokuð" reports the register, it does not claim
 *     the answer changed it.
 *   • English first-person and perfect — "I've updated", "has been updated",
 *     "Successfully closed", the "Done — closed it." report opener.
 *   • Noun + participle reports — "Task created", "Document published" — which
 *     is also the shape `✓ Task created` has when a MODEL writes it as prose.
 *     That prose is a claim; it must never be styled as a verified confirmation
 *     (the styling comes from `verifiedConfirmation.ts` only), and with no
 *     applied write behind it, it is corrected.
 *
 * Each detected claim carries the EVIDENCE FAMILY that would clear it, so the
 * decision is made against the app's own records rather than against wording:
 * a "published" claim needs a publish result, a "closed" claim needs an update,
 * a "synced" claim needs a sync. `claimCheck.ts` owns that comparison.
 *
 * Pure: no IPC, no store, no model.
 */

export type ClaimFamily = 'create' | 'update' | 'delete' | 'publish' | 'generate' | 'send' | 'link' | 'schedule' | 'sync';

/**
 * The specific change the answer asserts. Bounded on purpose: every value here
 * is one a user would need corrected if it did not happen, and every one has a
 * test. Adding a value means adding a row to `CLAIM_ACCEPTANCE` too — the type
 * system enforces it.
 */
export type ClaimAction =
  | 'created'
  | 'updated'
  | 'changed'
  | 'moved'
  | 'saved'
  | 'recorded'
  | 'logged'
  | 'closed'
  | 'reopened'
  | 'completed'
  | 'approved'
  | 'applied'
  | 'synced'
  | 'published'
  | 'generated'
  | 'sent'
  | 'linked'
  | 'scheduled'
  | 'deleted'
  | 'removed'
  | 'restored';

/**
 * Which applied-write families prove each claim.
 *
 * Deliberately asymmetric in the honest direction: "saved" is satisfied by a
 * create OR an update (a note save can be either), while "published" is only
 * satisfied by a PUBLISH — generating a document is not publishing it, and a
 * claim of publication backed by a generation would be exactly the confusion
 * this app's document work must never make.
 */
export const CLAIM_ACCEPTANCE: Record<ClaimAction, readonly ClaimFamily[]> = {
  created: ['create'],
  generated: ['create', 'generate'],
  saved: ['create', 'update', 'generate'],
  recorded: ['create', 'update'],
  logged: ['create'],
  updated: ['update', 'sync', 'publish'],
  changed: ['update'],
  moved: ['update'],
  closed: ['update'],
  reopened: ['update'],
  completed: ['update'],
  approved: ['update'],
  applied: ['update', 'publish'],
  synced: ['sync'],
  published: ['publish'],
  sent: ['send'],
  linked: ['link'],
  scheduled: ['create', 'schedule'],
  deleted: ['delete'],
  removed: ['delete'],
  restored: ['update'],
};

export interface DetectedClaim {
  action: ClaimAction;
  /** The family that must appear in the evidence for the claim to stand. */
  family: ClaimFamily;
  /** Families that legitimately prove it. */
  accepts: readonly ClaimFamily[];
  /** The matched phrase, for diagnostics and tests. */
  text: string;
}

/**
 * Icelandic past-tense stems that name a change to project data.
 *
 * Stems, not word forms, because Icelandic inflects for person and number:
 * loka-lokaði-lokuðum are one verb. Endings are attached below.
 *
 * Deliberately absent: `taka` ("tók saman" = summarised — a read), `gera`
 * ("gerði" is the most overloaded verb in the language), `fara`, `koma`.
 */
const IS_PAST_STEMS =
  'loka|uppfær|breyt|skrá|stofn|vista|merkt|bæt|teng|fær|samþykk|klár|opn|hreins|innles|flytj|byrjað|hækk|lækk|endurrað|endurskrif';

/**
 * Irregular Icelandic past forms. `i`-ending forms are the trap: "sendi" is
 * past ("sent") but `-i` is also the subjunctive for every verb, so only the
 * named irregulars are allowed to end in bare `i`.
 */
const IS_IRREGULAR_PAST: RegExp[] = [
  // "setti" — but NOT "setti saman" ("put together a summary", a read).
  /(?<!\p{L})setti(?!\s+saman)(?!\p{L})/iu,
  /(?<!\p{L})eyddi(?!\p{L})/iu,
  /(?<!\p{L})sendi(?!\p{L})/iu,
  /(?<!\p{L})bjó\s+til(?!\p{L})/iu,
  /(?<!\p{L})lagfærði(?!\p{L})/iu,
];

const IS_PAST = new RegExp(`(?<!\\p{L})(?:${IS_PAST_STEMS})(?:aði|ði|ti|di)(?!\\p{L})`, 'iu');

/**
 * Icelandic participle headlines: "Búið að loka", "Lokið RFI — …".
 *
 * Excluded when preceded (within a few words) by a simple copula — `er`, `eru`,
 * `var`, `voru`, `sé`, `séu` — because that is a STATE description of a row
 * ("fyrirspurnin er lokuð"), not a claim that this answer changed it. The
 * perfect with `hefur verið` / `hafa verið` is deliberately NOT excluded: it
 * asserts a completed action ("staðan hefur verið skráð").
 */
const IS_PARTICIPLE =
  /(?<!\p{L})(?:lokið|uppfært|breytt|skráð|stofnað|vistað|merkt|tengt|fært|sent|samþykkt|klárað|flutt|hreinsað|eytt|endurheimt|birt)(?!\p{L})/iu;

const IS_COPULA_STATE =
  /(?<!\p{L})(?:er|eru|var|voru|sé|séu|má|þarf\s+að\s+vera|skal)(?:\s+\p{L}+){0,3}\s*$/iu;

/** "Búið að <verb>" — an explicitly completed construction. */
const IS_BUNAD_AD = /(?<!\p{L})búið\s+að\s+\p{L}+/iu;

const EN_I_CLAIM =
  /\bI(?:'ve| have|'d| had)?\s+(?:just\s+|now\s+|already\s+)?(?:updated|closed|created|changed|set|recorded|saved|deleted|removed|marked|added|logged|published|generated|applied|approved|completed|reopened|moved|synced|linked|scheduled|sent|restored)\b/i;

const EN_BEEN_CLAIM =
  /\b(?:has|have|was|were)\s+been\s+(?:updated|closed|created|changed|set|recorded|saved|deleted|removed|marked|added|logged|published|generated|applied|approved|completed|reopened|moved|synced|linked|scheduled|sent|restored)\b/i;

const EN_SUCCESSFULLY_CLAIM =
  /\bsuccessfully\s+(?:updated|closed|created|changed|set|recorded|saved|deleted|removed|marked|added|logged|published|generated|applied|approved|completed|reopened|moved|synced|linked|scheduled|sent|restored)\b/i;

/**
 * The report opener the live incident used — "Done — updated RFI #1024 …".
 *
 * Anchored at a line or sentence boundary because mid-sentence the same word is
 * usually ordinary prose.
 */
const EN_REPORT_OPENER =
  /(?:^|[\n.!?—-]\s*)[✓✔\s*•-]*(?:done|updated|closed|created|changed|recorded|saved|deleted|removed|marked|added|logged|published|generated|applied|approved|completed|reopened|restored|sent|linked|synced|scheduled|moved)\b/i;

const EN_STATUS_CHANGED = /\bstatus\s+changed\s+to\b/i;

/**
 * Noun + participle reports — "Task created", "RFI updated", "Document
 * published", "Artifact updated — Revision 4". This is also the exact shape of
 * `✓ Task created` written as model prose, which is why prose wearing it must be
 * treated as a claim and never as a verified result.
 *
 * The noun list includes the surfaces the specification names (document,
 * artifact, calendar, schedule) so "Calendar synced" and "Schedule updated" are
 * claims like any other.
 */
const EN_NOUN_PARTICIPLE =
  /\b(?:task|rfi|risk|document|artifact|report|file|note|event|meeting|checklist|plan|revision|bidder|deliverable|transmittal|submittal|change\s+order|email|photo|project|calendar|schedule)\b[^.\n]{0,40}\b(?:created|updated|changed|published|generated|saved|deleted|removed|moved|added|closed|completed|approved|sent|linked|scheduled|synced|restored)\b/i;

const IS_NOUN_PARTICIPLE_ACTION = /\b(?:created|updated|changed|published|generated|saved|deleted|removed|moved|added|closed|completed|approved|sent|linked|scheduled|synced|restored)\b/gi;

/** Concept → action, for the patterns above. First match wins per sentence. */
interface ConceptRule {
  pattern: RegExp;
  action: ClaimAction;
}

const CONCEPTS: ConceptRule[] = [
  // ── create ────────────────────────────────────────────────────────────────
  { pattern: /(?<!\p{L})(?:stofnaði|skráði|bjó\s+til|innleiddi)(?!\p{L})/iu, action: 'created' },
  { pattern: /(?<!\p{L})búið\s+að\s+(?:skrá|stofna|búa\s+til|setja\s+inn)(?!\p{L})/iu, action: 'created' },
  { pattern: /\b(?:created|added|logged)\b/i, action: 'created' },
  { pattern: /\b(?:escalated|registered)\b/i, action: 'created' },
  // ── update ────────────────────────────────────────────────────────────────
  { pattern: /(?<!\p{L})(?:uppfærði|breytti|merkti|bætti|færði|lagfærði|hreinsaði|hækkaði|lækkaði|endurskrifaði)(?!\p{L})/iu, action: 'updated' },
  { pattern: /(?<!\p{L})(?:setti)(?!\s+saman)(?!\p{L})/iu, action: 'changed' },
  { pattern: /\b(?:updated|changed|set|marked|moved|assigned|bumped|rescheduled|re-?baselined|reopened)\b/i, action: 'updated' },
  // ── close / complete / approve ─────────────────────────────────────────────
  { pattern: /(?<!\p{L})(?:lokaði|kláraði|samþykkti|afgreiddi)(?!\p{L})/iu, action: 'closed' },
  { pattern: /\b(?:closed|completed|approved|resolved|finished)\b/i, action: 'closed' },
  // ── save / record ─────────────────────────────────────────────────────────
  { pattern: /(?<!\p{L})(?:vistaði|skráði\s+niður)(?!\p{L})/iu, action: 'saved' },
  { pattern: /\b(?:saved|recorded|stored)\b/i, action: 'saved' },
  // ── publish / generate ────────────────────────────────────────────────────
  { pattern: /(?<!\p{L})(?:birti|útbýtti|framleiddi|myndaði)(?!\p{L})/iu, action: 'published' },
  { pattern: /\b(?:published|exported|released)\b/i, action: 'published' },
  { pattern: /\b(?:generated|produced|rendered|compiled)\b/i, action: 'generated' },
  // ── send ──────────────────────────────────────────────────────────────────
  { pattern: /(?<!\p{L})(?:sendi|útskýrði\s+póst)(?!\p{L})/iu, action: 'sent' },
  { pattern: /\b(?:sent|emailed|shared|forwarded|notified)\b/i, action: 'sent' },
  // ── link / schedule / sync ────────────────────────────────────────────────
  { pattern: /(?<!\p{L})(?:tengdi)(?!\p{L})/iu, action: 'linked' },
  { pattern: /\b(?:linked|attached)\b/i, action: 'linked' },
  { pattern: /(?<!\p{L})(?:bókaði)(?!\p{L})/iu, action: 'scheduled' },
  { pattern: /\b(?:scheduled|booked|synced|synchronised|synchronized)\b/i, action: 'synced' },
  // ── delete ────────────────────────────────────────────────────────────────
  { pattern: /(?<!\p{L})(?:eyddi|fjarlægði|henti)(?!\p{L})/iu, action: 'deleted' },
  { pattern: /\b(?:deleted|removed|dropped|archived)\b/i, action: 'deleted' },
  // ── restore ───────────────────────────────────────────────────────────────
  { pattern: /(?<!\p{L})endurheimti(?!\p{L})/iu, action: 'restored' },
  { pattern: /\b(?:restored|reverted|rolled\s+back)\b/i, action: 'restored' },
  // ── apply ─────────────────────────────────────────────────────────────────
  { pattern: /\b(?:applied|applied\s+the\s+change)\b/i, action: 'applied' },
];

const FAMILY_OF_ACTION: Record<ClaimAction, ClaimFamily> = {
  created: 'create',
  updated: 'update',
  changed: 'update',
  moved: 'update',
  saved: 'create',
  recorded: 'create',
  logged: 'create',
  closed: 'update',
  reopened: 'update',
  completed: 'update',
  approved: 'update',
  applied: 'update',
  synced: 'sync',
  published: 'publish',
  generated: 'generate',
  sent: 'send',
  linked: 'link',
  scheduled: 'schedule',
  deleted: 'delete',
  removed: 'delete',
  restored: 'update',
};

/**
 * Offer / question / condition language — checked per SENTENCE.
 *
 * A sentence ending in `?`, or offering ("Shall I…", "Á ég að…"), or waiting on
 * a condition ("þegar þú staðfestir", "once you confirm") is doing the RIGHT
 * thing and must never be accused of claiming a change.
 */
const NOT_AN_ASSERTION: RegExp[] = [
  /\?\s*$/,
  /\b(?:shall|should|would you like|do you want|can I|may I|let me know|would you like me)\b/i,
  /(?<!\p{L})(?:á\s+ég\s+að|viltu\s+að\s+ég|get\s+ég|geturðu|ætti|ættir|vilt\s+þú|má\s+ég)(?!\p{L})/iu,
  /(?<!\p{L})(?:mun|myndi|ætla\s+að|hægt\s+er\s+að|þú\s+getur)(?!\p{L})/iu,
  /\b(?:when|once|after|if)\s+you\b/i,
  /(?<!\p{L})(?:þegar|ef)\s+þú(?!\p{L})/iu,
  /(?<!\p{L})að\s+þinni\s+ósk(?!\p{L})/iu,
];

/** Imminent intention — "I will now close the RFI …". */
const IMMINENT: RegExp[] = [
  /\bI(?:'ll| will| am going to)\s+now\b/i,
  /\bnow\s+(?:closing|updating|creating|changing|setting|marking|publishing|generating)\b/i,
  /\blet me\s+(?:close|update|create|change|set|mark|publish|generate)\b/i,
  /(?<!\p{L})(?:ég\s+(?:mun|ætla\s+að|skal))\s+(?:núna\s+)?\p{L}+/iu,
  /(?<!\p{L})núna\s+(?:ætla|mun)(?!\p{L})/iu,
];

/**
 * A condition means the model is waiting on purpose, not failing to act.
 */
const CONDITIONAL: RegExp[] = [
  /\b(?:when|once|after|if)\s+you\b/i,
  /(?<!\p{L})(?:þegar|ef)\s+þú(?!\p{L})/iu,
  /(?<!\p{L})að\s+þinni\s+ósk(?!\p{L})/iu,
];

/**
 * What DISQUALIFIES a sentence as an imminent announcement.
 *
 * Deliberately NOT the full `NOT_AN_ASSERTION` list: that list includes the
 * future markers ("mun", "ætla að") which are exactly what an imminent
 * announcement is made of — using it here made "Ég ætla að loka henni núna"
 * invisible to the verdict written for it. What disqualifies is a QUESTION or
 * an explicit CONDITION: a model correctly asking or waiting is not failing.
 */
const IMMINENT_BLOCKERS: RegExp[] = [
  /\?\s*$/,
  /\b(?:shall|should|would you like|do you want|can I|may I)\b/i,
  /(?<!\p{L})(?:á\s+ég\s+að|viltu\s+að\s+ég|get\s+ég|geturðu|ætti|ættir|má\s+ég)(?!\p{L})/iu,
  ...CONDITIONAL,
];

/** Split into sentences — the unit at which "claim" vs "state" is decided. */
export function splitSentences(text: string): string[] {
  return String(text ?? '')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function isNotAnAssertion(sentence: string): boolean {
  return NOT_AN_ASSERTION.some((p) => p.test(sentence));
}

/**
 * Offer / question / condition language anywhere in the text.
 *
 * Exported so the claim check can exempt an answer that is asking rather than
 * reporting — "Should I close RFI-004?" is the RIGHT answer to an ambiguous
 * request and must never be flagged as a failure to act.
 */
export function hasOfferOrQuestion(text: string): boolean {
  return splitSentences(text).some(isNotAnAssertion);
}

/**
 * Is a participle match a STATE description rather than a claim?
 *
 * "RFI-031 er lokuð" is a fact about the register. "Lokið RFI — …" is a claim.
 * The only difference available to the app is the copula in front of it.
 */
function isStateParticipial(sentence: string, index: number, length: number): boolean {
  const before = sentence.slice(Math.max(0, index - 40), index + length);
  return IS_COPULA_STATE.test(before);
}

/** Every change the answer ASSERTS, one row per claimed change. */
export function detectChangeClaims(text: string): DetectedClaim[] {
  const claims: DetectedClaim[] = [];
  const seen = new Set<ClaimAction>();

  for (const sentence of splitSentences(text)) {
    if (isNotAnAssertion(sentence)) continue;

    const add = (action: ClaimAction, matched: string) => {
      if (seen.has(action)) return;
      seen.add(action);
      claims.push({ action, family: FAMILY_OF_ACTION[action], accepts: CLAIM_ACCEPTANCE[action], text: matched });
    };

    // ── Icelandic agentive past ─────────────────────────────────────────────
    const past = sentence.match(IS_PAST) ?? sentence.match(new RegExp(IS_IRREGULAR_PAST.map((r) => r.source).join('|'), 'iu'));
    if (past) {
      const rule = CONCEPTS.find((c) => c.pattern.test(past[0]));
      add(rule?.action ?? 'updated', past[0]);
    }

    // ── Icelandic "búið að …" ───────────────────────────────────────────────
    const bunad = sentence.match(IS_BUNAD_AD);
    if (bunad) {
      const verb = bunad[0].replace(/^búið\s+að\s+/iu, '');
      const rule = CONCEPTS.find((c) => c.pattern.test(verb));
      add(rule?.action ?? 'updated', bunad[0]);
    }

    // ── Icelandic participle headline, excluding copula states ──────────────
    const part = sentence.match(IS_PARTICIPLE);
    if (part && part.index !== undefined) {
      if (!isStateParticipial(sentence, part.index, part[0].length)) {
        const rule = CONCEPTS.find((c) => c.pattern.test(part[0]));
        add(rule?.action ?? 'updated', part[0]);
      }
    }

    // ── English ─────────────────────────────────────────────────────────────
    if (EN_I_CLAIM.test(sentence) || EN_BEEN_CLAIM.test(sentence) || EN_SUCCESSFULLY_CLAIM.test(sentence)) {
      const m =
        sentence.match(EN_I_CLAIM) ?? sentence.match(EN_BEEN_CLAIM) ?? sentence.match(EN_SUCCESSFULLY_CLAIM);
      const rule = CONCEPTS.find((c) => c.pattern.test(m?.[0] ?? ''));
      add(rule?.action ?? 'updated', m?.[0] ?? sentence);
    }

    if (EN_STATUS_CHANGED.test(sentence)) {
      add('changed', sentence.match(EN_STATUS_CHANGED)?.[0] ?? 'status changed to');
    }

    if (EN_REPORT_OPENER.test(sentence)) {
      const m = EN_REPORT_OPENER.exec(sentence);
      const rule = CONCEPTS.find((c) => c.pattern.test(m?.[0] ?? ''));
      add(rule?.action ?? 'updated', (m?.[0] ?? sentence).trim());
    }

    if (EN_NOUN_PARTICIPLE.test(sentence)) {
      const m = EN_NOUN_PARTICIPLE.exec(sentence);
      const span = m?.[0] ?? sentence;
      // Every verb in the span, not only the last: "Task created and the RFI was
      // updated" is TWO claimed changes, and reporting one of them would let the
      // other stand uncorrected.
      const verbs = span.match(IS_NOUN_PARTICIPLE_ACTION) ?? [];
      for (const verb of verbs) {
        const rule = CONCEPTS.find((c) => c.pattern.test(verb));
        add(rule?.action ?? 'updated', span);
      }
    }
  }

  return claims;
}

/**
 * The change-claim shape of an IMMINENT announcement, or null.
 *
 * Kept separate from `detectChangeClaims` because the failure is different: the
 * user must not be left believing something is still in progress.
 */
export function detectImminentIntent(text: string): { text: string } | null {
  for (const sentence of splitSentences(text)) {
    if (IMMINENT_BLOCKERS.some((p) => p.test(sentence))) continue;
    const m = sentence.match(IMMINENT[0]) ?? sentence.match(IMMINENT[1]) ?? sentence.match(IMMINENT[2]) ?? sentence.match(IMMINENT[3]) ?? sentence.match(IMMINENT[4]);
    if (m) return { text: m[0] };
  }
  return null;
}

/** Exported for the tests that assert a phrase is NOT an assertion. */
export function isAssertion(text: string): boolean {
  return !isNotAnAssertion(text);
}
