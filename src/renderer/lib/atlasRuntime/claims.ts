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

export type ClaimFamily =
  | 'create'
  | 'update'
  | 'delete'
  | 'publish'
  | 'generate'
  | 'send'
  | 'link'
  | 'schedule'
  | 'sync'
  /**
   * 3.76.0 — an attachment READ. Not a write family: nothing in the register
   * changes, and no write tool can vouch for it. Its evidence is the structured
   * extraction status of the `read_attachment` call that actually ran
   * (`claimCheck.ts` holds the comparison), never the prose of a tool result.
   */
  | 'read';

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
  | 'restored'
  /** 3.76.0 — "I read the PDF." Verified against extraction status. */
  | 'read';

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
  // A read is proven by the read tool's own extraction status — see
  // `claimCheck.readClaimStatus`. No write family can stand in for it.
  read: ['read'],
};

export interface DetectedClaim {
  action: ClaimAction;
  /** The family that must appear in the evidence for the claim to stand. */
  family: ClaimFamily;
  /** Families that legitimately prove it. */
  accepts: readonly ClaimFamily[];
  /** The matched phrase, for diagnostics and tests. */
  text: string;
  /**
   * The sentence the claim was made in. Evidence is scoped to it: the rows and
   * the kind of record THIS sentence names — not every reference anywhere in the
   * answer (3.69.0 anchored every claim to every reference in the response).
   */
  sentence: string;
  /**
   * True when the claim was inferred from an AFFIRMATIVE answer to a question
   * about the past ("Was the document published?" → "Yes.") rather than stated
   * with a change verb. Reported with its own, softer wording: the answer
   * vouched for something the record does not show.
   */
  affirmed?: boolean;
  /**
   * READ claims only: the sentence asserts reading the attachment IN FULL
   * ("the entire PDF", "í heild"). A partial extraction supports a plain read
   * claim but never a completeness one; a sentence whose completeness term is
   * itself negated ("not the entire document") does not set this.
   */
  completeness?: boolean;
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
  'loka|uppfær|breyt|skrá|stofn|vista|merkt|bæt|teng|fær|samþykk|klár|opn|hreins|innles|flytj|byrjað|hækk|lækk|endurrað|endurskrif|styt';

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
  /(?<!\p{L})(?:lokið|uppfært|breytt|skráð|stofnað|vistað|merkt|tengt|fært|sent|samþykkt|klárað|flutt|hreinsað|eytt|endurheimt|birt|stytt)(?!\p{L})/iu;

const IS_COPULA_STATE =
  /(?<!\p{L})(?:er|eru|var|voru|sé|séu|má|þarf\s+að\s+vera|skal)(?:\s+\p{L}+){0,3}\s*$/iu;

/** "Búið að <verb>" — an explicitly completed construction. */
const IS_BUNAD_AD = /(?<!\p{L})búið\s+að\s+\p{L}+/iu;

/**
 * The adverbs that may stand between "I" (with its auxiliary) and the claim
 * verb — measured, not guessed (3.76.2, independent review).
 *
 * The set was `just|now|already`, and ANY other adverb defeated the detector
 * entirely: `I also closed RFI-031.`, `I then closed RFI-031.`, `I have also
 * closed RFI-031.` and `I subsequently closed RFI-031.` all produced **no claim
 * at all**, while `I closed RFI-031.` produced one. That is how a model
 * conjoins a second action in its own sentence, and it is exactly the review's
 * MIXED-CLAIMS shape: "I read the PDF and updated the execution plan. I also
 * closed RFI-031." — the plan edit real, the RFI untouched, and the false close
 * uncorrected because the sentence was never read as a claim (reproduced
 * against the real detector on 3.75.1 and on 3.76.1: both silent).
 *
 * Kept a CLOSED set of non-hedging adverbs rather than a general `\p{L}+ly`,
 * because a hedge ("I nearly updated it", "I almost closed it") is not a
 * completed claim and must not become one.
 */
const EN_CLAIM_ADVERB = '(?:just\\s+|now\\s+|already\\s+|also\\s+|then\\s+|subsequently\\s+)?';

const EN_I_CLAIM = new RegExp(
  `\\bI(?:'ve| have|'d| had)?\\s+${EN_CLAIM_ADVERB}(?:updated|closed|created|changed|set|recorded|saved|deleted|removed|marked|added|logged|published|generated|applied|approved|completed|reopened|moved|synced|linked|scheduled|sent|restored)\\b`,
  'i'
);

const EN_BEEN_CLAIM =
  /\b(?:has|have|was|were)\s+been\s+(?:updated|closed|created|changed|set|recorded|saved|deleted|removed|marked|added|logged|published|generated|applied|approved|completed|reopened|moved|synced|linked|scheduled|sent|restored)\b/i;

const EN_SUCCESSFULLY_CLAIM =
  /\bsuccessfully\s+(?:updated|closed|created|changed|set|recorded|saved|deleted|removed|marked|added|logged|published|generated|applied|approved|completed|reopened|moved|synced|linked|scheduled|sent|restored)\b/i;

/**
 * A second verb in an ENGLISH first-person sentence — "I read the attachment
 * and updated the task."
 *
 * The subject is elided, so `EN_I_CLAIM` (anchored on the verb right after
 * "I") cannot see it and the update half of a mixed claim would stand
 * unchecked — Part 25's exact sentence. Gated on `and`/`then` (never a bare
 * comma, which would read "the plan, updated yesterday" as a claim).
 */
const EN_AND_CLAIM =
  /\b(?:and|then)\s+(?:also\s+)?(?:updated|closed|created|changed|recorded|saved|deleted|removed|marked|added|logged|published|generated|applied|approved|completed|reopened|moved|synced|linked|scheduled|sent|restored)\b/i;

/**
 * The first-person CLAIM verb that actually authors the sentence — the gate
 * for `EN_AND_CLAIM`.
 *
 * Adversarial pre-review, reproduced against the real detector: gating the
 * conjunction on a bare `\bI\b` fired on THIRD-PARTY passive prose whose only
 * "I" was inside a relative clause — "The drawings I received were stamped
 * and approved by the engineer." produced a `closed` claim (matched "and
 * approved") and a false correction, while the frozen 3.75.1 detector did not
 * fire on it at all. `EN_AND_CLAIM`'s own doc comment claimed a third party's
 * verbs could never match; this is the gate that makes that true.
 *
 * The verb immediately after "I" (auxiliary and one `-ly` adverb allowed)
 * must be a claim or read verb: "I read … and updated", "I have successfully
 * updated … and sent". In "I received were stamped and approved" the first
 * verb is `received`, which authors nothing — no conjunction claim. The gate
 * is deliberately narrower than `\bI\b`; a sentence whose first verb is not a
 * claim verb is still subject to every other detector (the pre-existing
 * attribution limitation is documented, not widened here).
 */
const EN_FIRST_PERSON_CLAIM = new RegExp(
  `\\bI(?:'ve|'d| have| had)?\\s+(?:\\p{L}+ly\\s+)?${EN_CLAIM_ADVERB}(?:read|reviewed|studied|went\\s+through|went\\s+over|updated|closed|created|changed|set|recorded|saved|deleted|removed|marked|added|logged|published|generated|applied|approved|completed|reopened|moved|synced|linked|scheduled|sent|restored)\\b`,
  'iu'
);

/**
 * A finite auxiliary between the first-person verb and the conjunction means
 * the two verbs are in DIFFERENT clauses — the second one's subject is not the
 * implied "I".
 *
 * "The drawing I reviewed **was** stamped and approved by the engineer." — the
 * "and approved" belongs to the passive "was stamped", not to Atlas. Reproduced
 * against the real detector while measuring the gate above: with only the
 * first-verb gate, this sentence still fired because `reviewed` is a claim verb.
 * A real elided-subject continuation shares one clause: "I read the attachment
 * and updated the task", "I have updated the plan and sent it" — no finite verb
 * stands between the two.
 */
const FINITE_VERB_BETWEEN =
  /\b(?:was|were|is|are|be|been|being|has|have|had|will|would|shall|should|can|could|may|might|must)\b/i;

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

// ── 3.76.0 — attachment-read claims ─────────────────────────────────────────
//
// "I read the PDF." is an execution claim like any other: it says Atlas opened
// a file. Its evidence is the `read_attachment` call's own extraction status —
// and the failure it guards against is answering about a document that was
// never read, or answering "the report does not mention it" after a PARTIAL
// extraction (3.75.1's half-scanned-PDF defect).
//
// Deliberately narrow: the sentence must name an ATTACHMENT (the only kind of
// file `read_attachment` opens) AND carry a past/perfect read verb. A bare
// participle ("lesið") is excluded because it is also the imperative ("Lesið
// skjalið" = "read the document" — an instruction to the user, not a claim),
// and a plain document mention is excluded because reading an ARTIFACT
// (`read_artifact`) is a different tool with no extraction status.
// 3.77.1 — the VISUAL verbs belong here too.
//
// 3.77 gave `read_attachment` a second modality: a scanned page or a photo, read
// by the vision reader. Its extraction status is `partial` or `text_unavailable`
// far more often than a text document's — the backend can be down, a page can
// exhaust the page or time budget, and a dense Icelandic page measured 240 s
// against a 300 s per-call bound. The words a model uses about that source are
// "I looked at the photo" / "Ég skoðaði myndina", which carried no read verb
// here at all, so the one claim this guard exists to catch — a confident
// completeness statement about a source that was NOT read — passed unflagged on
// exactly the modality 3.77 introduced. Measured against `checkTurnClaim`:
// "I looked at the whole photo and there is nothing on the wall" after a
// `text_unavailable` visual read produced no verdict.
const EN_READ_CLAIM = new RegExp(
  `\\bI(?:'ve| have)?\\s+${EN_CLAIM_ADVERB}(?:read|reviewed|studied|examined|inspected|looked\\s+at|went\\s+through|went\\s+over)\\b`,
  'i'
);

const IS_READ_CLAIM =
  /(?<!\p{L})(?:ég\s+)?(?:las|lásu|hef\s+lesið|hefur\s+lesið|höfum\s+lesið|var\s+að\s+lesa|fór\s+yfir|fóru\s+yfir|skoðaði|skoðuðum|hef\s+skoðað|hefur\s+skoðað|höfum\s+skoðað|var\s+að\s+skoða)(?!\p{L})/iu;

/**
 * The source itself — never "the document" or "skjalið" alone (reading an
 * ARTIFACT is a different tool with no extraction status).
 *
 * 3.77.1 adds the visual sources `read_attachment` now opens: a scanned page and
 * an image. `mynd\p{L}*` covers mynd/myndina/myndinni/myndir and the compound
 * ljósmynd; `skann\p{L}*`/`skönn\p{L}*` cover skannað/skönnuð/skönnunina.
 */
const READ_ATTACHMENT_OBJECT =
  /(?<!\p{L})(?:viðheng\p{L}*|fylgiskjal\p{L}*|fylgiskjöl\p{L}*|meðfylgjandi|mynd\p{L}*|ljósmynd\p{L}*|skann\p{L}*|skönn\p{L}*)|\battachments?\b|\battached\s+(?:file|document|pdf|report|photo|image|drawing)\b|\b(?:the\s+)?pdf\b|\b(?:the\s+)?(?:photo|photograph|image|picture|scan|scanned\s+(?:page|report|document|drawing))\b/iu;

/** Read IN FULL — the claim a `partial` extraction cannot support. */
const READ_COMPLETE =
  /(?<!\p{L})(?:allt|alla|allan|allri|öllu|heildina|í\s+heild(?:\s+sinni)?|frá\s+byrjun\s+til\s+enda)(?!\p{L})|\b(?:entire|whole|complete|completely|fully|in\s+full|cover\s+to\s+cover)\b/iu;

/** Concept → action, for the patterns above. First match wins per sentence. */interface ConceptRule {
  pattern: RegExp;
  action: ClaimAction;
}

/**
 * Every Icelandic rule carries the FINITE past, the PARTICIPLE and the
 * INFINITIVE of its verb — because all three branches of `detectChangeClaims`
 * look their match up in this one table.
 *
 * Found by the independent review, reproduced against `checkTurnClaim`: the
 * participle branch matched `IS_PARTICIPLE` (`stofnað`, `vistað`, `birt`,
 * `eytt`, …) and then found NO rule for it, so every unmapped participle fell to
 * `rule?.action ?? 'updated'`. That broke the guard in both directions at once:
 *
 *   • A truthful Icelandic CREATE confirmation was corrected as a fabrication.
 *     Live, with `create_artifact` applied: "Ég hef stofnað nýtt skjal … sem er
 *     nú vistað sem drög" → claim `updated`, whose evidence families are
 *     update|sync|publish, so real CREATE evidence could not clear it and the
 *     user was told "no write tool was applied. Nothing was changed."
 *   • A fabricated PUBLISH or DELETE claim was CLEARED by any applied update:
 *     "hefur verið birt" and "hefur verið eytt" both resolved to `updated`,
 *     defeating `CLAIM_ACCEPTANCE.published = ['publish']` and
 *     `deleted = ['delete']` — the two rows whose whole point is that a
 *     different kind of write does not vouch for them.
 *
 * The `búið að <verb>` rule below could never fire either: the branch stripped
 * "búið að " before looking the rule up, so a pattern containing "búið að" was
 * tested against a bare infinitive. The branch now tests the whole phrase first.
 *
 * Two participles are deliberately left resolving to the update family:
 * `tengt` and `fært`. An artifact edit adds an entity link and moves a block
 * through `edit_artifact` (family `update`), so "hefur verið tengt" is genuinely
 * ambiguous between a link-table write and a document edit — and the tolerant
 * reading is the one that does not correct a truthful answer.
 */
const CONCEPTS: ConceptRule[] = [
  // ── create ────────────────────────────────────────────────────────────────
  { pattern: /(?<!\p{L})búið\s+að\s+(?:skrá|stofna|búa\s+til|setja\s+inn)(?!\p{L})/iu, action: 'created' },
  { pattern: /(?<!\p{L})(?:stofnaði|stofnað|stofna|innleiddi|bjó\s+til|búa\s+til|búið\s+til)(?!\p{L})/iu, action: 'created' },
  { pattern: /\b(?:created|added|logged)\b/i, action: 'created' },
  { pattern: /\b(?:escalated|registered)\b/i, action: 'created' },
  // `skráð` is the passive of both "logged a new row" and "wrote a value onto a
  // row", so it takes the tolerant action (`recorded` accepts create OR update)
  // rather than the finite form's `created`. Correcting a truthful answer is the
  // failure this asymmetry avoids.
  { pattern: /(?<!\p{L})skráð(?!\p{L})/iu, action: 'recorded' },
  { pattern: /(?<!\p{L})(?:skráði|skrá)(?!\p{L})/iu, action: 'created' },
  // ── update ────────────────────────────────────────────────────────────────
  {
    pattern:
      /(?<!\p{L})(?:uppfærði|uppfært|uppfæra|breytti|breytt|breyta|merkti|merkt|merkja|bætti|bætt|bæta|færði|fært|færa|lagfærði|lagfært|hreinsaði|hreinsað|hreinsa|hækkaði|lækkaði|endurskrifaði|flutt|flytja|tengt|tengja|stytti|stytt|stytta)(?!\p{L})/iu,
    action: 'updated',
  },
  { pattern: /(?<!\p{L})(?:setti)(?!\s+saman)(?!\p{L})/iu, action: 'changed' },
  { pattern: /\b(?:updated|changed|set|marked|moved|assigned|bumped|rescheduled|re-?baselined|reopened)\b/i, action: 'updated' },
  // ── close / complete / approve ─────────────────────────────────────────────
  {
    pattern:
      /(?<!\p{L})(?:lokaði|lokið|loka|kláraði|klárað|klára|samþykkti|samþykkt|samþykkja|afgreiddi|afgreitt)(?!\p{L})/iu,
    action: 'closed',
  },
  { pattern: /\b(?:closed|completed|approved|resolved|finished)\b/i, action: 'closed' },
  // ── save / record ─────────────────────────────────────────────────────────
  { pattern: /(?<!\p{L})(?:vistaði|vistað|vista)(?!\p{L})/iu, action: 'saved' },
  { pattern: /\b(?:saved|recorded|stored)\b/i, action: 'saved' },
  // ── publish / generate ────────────────────────────────────────────────────
  { pattern: /(?<!\p{L})(?:birti|birt|birta|útbýtti|framleiddi|myndaði|gefið\s+út|gefa\s+út)(?!\p{L})/iu, action: 'published' },
  { pattern: /\b(?:published|exported|released)\b/i, action: 'published' },
  { pattern: /\b(?:generated|produced|rendered|compiled)\b/i, action: 'generated' },
  // ── send ──────────────────────────────────────────────────────────────────
  { pattern: /(?<!\p{L})(?:sendi|senda|útskýrði\s+póst)(?!\p{L})/iu, action: 'sent' },
  { pattern: /\b(?:sent|emailed|shared|forwarded|notified)\b/i, action: 'sent' },
  // ── link / schedule / sync ────────────────────────────────────────────────
  { pattern: /(?<!\p{L})(?:tengdi)(?!\p{L})/iu, action: 'linked' },
  { pattern: /\b(?:linked|attached)\b/i, action: 'linked' },
  { pattern: /(?<!\p{L})(?:bókaði|bókað|bóka)(?!\p{L})/iu, action: 'scheduled' },
  { pattern: /\b(?:scheduled|booked|synced|synchronised|synchronized)\b/i, action: 'synced' },
  // ── delete ────────────────────────────────────────────────────────────────
  { pattern: /(?<!\p{L})(?:eyddi|eytt|eyða|fjarlægði|fjarlægt|fjarlægja|henti)(?!\p{L})/iu, action: 'deleted' },
  { pattern: /\b(?:deleted|removed|dropped|archived)\b/i, action: 'deleted' },
  // ── restore ───────────────────────────────────────────────────────────────
  { pattern: /(?<!\p{L})(?:endurheimti|endurheimt|endurheimta)(?!\p{L})/iu, action: 'restored' },
  { pattern: /\b(?:restored|reverted|rolled\s+back)\b/i, action: 'restored' },
  // ── apply ─────────────────────────────────────────────────────────────────
  { pattern: /\b(?:applied|applied\s+the\s+change)\b/i, action: 'applied' },
];

const FAMILY_OF_ACTION: Record<ClaimAction, ClaimFamily> = {
  read: 'read',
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

/**
 * A sentence that INTRODUCES A LIST is a report, not a change claim (P8-8B).
 *
 * `skráð` is the passive of both "logged a new row" and "wrote a value below",
 * and the listing reading is ordinary: "Ég hef skráð hér fyrir neðan það sem ég
 * fann." The concept match sees only the participle token, so the neutraliser
 * lives here where the sentence is available. Deliberately separate from
 * `NOT_AN_ASSERTION`: that list also feeds `hasOfferOrQuestion`, and exempting a
 * whole answer because ONE sentence is a listing would let a real claim in
 * another sentence pass unjudged — the dangerous direction.
 */
const LISTING_INTRO =
  /(?<!\p{L})(?:skráð|skrifað|talið\s+upp|listað)\s+(?:hér\s+)?(?:fyrir\s+)?neðan(?!\p{L})|\b(?:listed|shown|written|recorded)\s+below\b/iu;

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

/**
 * A short quoted span is a NAME — app messages quote titles verbatim ("Langt
 * skjal (breytt)", „Breytt framkvæmdaáætlun“), and the words of a title are not
 * the answer's claims. Found natively: a large-edit proposal that quoted a
 * document titled "… (breytt)" was corrected as a fabricated change. Only
 * single-line spans of at most 120 characters are neutralised — what a quoted
 * name looks like — so a quoted paragraph is still read.
 */
/**
 * The closing delimiter may be a STRAIGHT quote after a curly opener.
 *
 * Found while testing the participle fix: `„Breytt framkvæmdaáætlun"` — the
 * low-9 opener with a straight close — was not neutralised, so a title
 * containing a change verb still produced a claim. That mixed shape is not
 * hypothetical: it is what this app's own Icelandic strings use
 * (`is/tasks.json`, `is/dashboard.json` all write `„{{title}}"`), so it is what a
 * model writing Icelandic mixes too.
 */
const QUOTED_NAME = /"[^"\n]{1,120}"|“[^”"\n]{1,120}[”"]|„[^“”"\n]{1,120}[“”"]|«[^»\n]{1,120}»/gu;

export function neutraliseQuotedNames(sentence: string): string {
  return sentence.replace(QUOTED_NAME, '"X"');
}

/**
 * A NEGATED completion is not a claim. Found live with Gemini: honest answers —
 * "Í þessu verkefni er ekkert … skráð enn", "ekkert skjal hefur verið stofnað",
 * "No document has been created yet" — were corrected as fabricated changes,
 * which tells the user the assistant lied when it said the opposite.
 *
 * Scoped to the CLAUSE the verb is in, on BOTH sides (see `isNegatedAt`):
 * "Ég gat ekki fundið RFI-031 svo ég stofnaði nýja" still claims a creation,
 * and so does "Ég lokaði RFI-031 en breytti ekki svarinu" — the negator there
 * belongs to the second clause and does not reach back to `lokaði`.
 */
const NEGATOR =
  /(?<!\p{L})(?:ekki|ekkert|ekkerts|engin|enginn|engu|engar|engir|enga|engan|einskis|hvorki|aldrei|not|no|never|nothing|none|nobody|neither|nor)(?!\p{L})|\p{L}n['’]t(?!\p{L})/iu;
const CLAUSE_BOUNDARY =
  /[,;:—–]|(?<!\p{L})(?:og|en|svo|því|síðan|þannig|þar\s+sem|and|but|so|then|because|since|while)(?!\p{L})/giu;

/**
 * Is the verb at `index` negated WITHIN ITS OWN CLAUSE?
 *
 * The clause is inspected on BOTH sides of the match. A backwards-only check
 * missed the ordinary Icelandic construction, which places `ekki` AFTER the
 * finite verb — "Ég uppfærði þetta ekki.", "Ég lokaði henni ekki." — and read
 * those honest sentences as positive completion claims (the M1 defect found by
 * the Stage-4 adversarial review). English has the same shape ("I updated it,
 * but I didn't close it.").
 *
 * Each side is bounded by the same clause/sentence boundaries, so a negator in
 * a LATER, unrelated clause cannot negate an earlier statement: in
 * "Ég uppfærði áhættuna, en lokaði henni ekki." the update is positive and only
 * the close is negated, because the comma separates the two clauses. `length`
 * is the matched span, so the forward scan starts AFTER the verb rather than
 * re-reading the boundary word a conjunction match begins with.
 */
function isNegatedAt(sentence: string, index: number, length = 0): boolean {
  const before = sentence.slice(0, index);
  let start = 0;
  for (const m of before.matchAll(CLAUSE_BOUNDARY)) start = (m.index ?? 0) + m[0].length;
  if (NEGATOR.test(before.slice(start))) return true;

  const after = sentence.slice(index + length);
  for (const m of after.matchAll(CLAUSE_BOUNDARY)) {
    return NEGATOR.test(after.slice(0, m.index ?? after.length));
  }
  return NEGATOR.test(after);
}

/** The first match of the pattern in the sentence that is not negated in its clause. */
function firstAsserted(
  sentence: string,
  pattern: RegExp,
  accept: (m: RegExpMatchArray) => boolean = () => true
): RegExpMatchArray | null {
  const global = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g');
  for (const m of sentence.matchAll(global)) {
    if (m.index === undefined) continue;
    if (isNegatedAt(sentence, m.index, m[0].length)) continue;
    if (!accept(m)) continue;
    return m;
  }
  return null;
}

/** Every change the answer ASSERTS, one row per claimed change. */
export function detectChangeClaims(text: string): DetectedClaim[] {
  const claims: DetectedClaim[] = [];
  const seen = new Set<ClaimAction>();

  for (const sentence of splitSentences(text)) {
    if (isNotAnAssertion(sentence)) continue;
    // A listing introducer is a report, not a change claim (P8-8B).
    if (LISTING_INTRO.test(sentence)) continue;
    // Match on the sentence with its quoted NAMES neutralised; record the
    // original, so a reference inside a quoted title still anchors the claim.
    const scan = neutraliseQuotedNames(sentence);

    const add = (action: ClaimAction, matched: string, extra?: Partial<DetectedClaim>) => {
      if (seen.has(action)) return;
      seen.add(action);
      claims.push({
        action,
        family: FAMILY_OF_ACTION[action],
        accepts: CLAIM_ACCEPTANCE[action],
        text: matched,
        sentence,
        ...extra,
      });
    };

    // ── Icelandic agentive past ─────────────────────────────────────────────
    const past =
      firstAsserted(scan, IS_PAST) ??
      firstAsserted(scan, new RegExp(IS_IRREGULAR_PAST.map((r) => r.source).join('|'), 'iu'));
    if (past) {
      const rule = CONCEPTS.find((c) => c.pattern.test(past[0]));
      add(rule?.action ?? 'updated', past[0]);
    }

    // ── Icelandic "búið að …" ───────────────────────────────────────────────
    const bunad = firstAsserted(scan, IS_BUNAD_AD);
    if (bunad) {
      // The WHOLE phrase first, so the `búið að (skrá|stofna|…)` rule can fire
      // at all — stripping the prefix before the lookup made it dead code — then
      // the bare infinitive, which the Icelandic rules now also carry.
      const verb = bunad[0].replace(/^búið\s+að\s+/iu, '');
      const rule = CONCEPTS.find((c) => c.pattern.test(bunad[0])) ?? CONCEPTS.find((c) => c.pattern.test(verb));
      add(rule?.action ?? 'updated', bunad[0]);
    }

    // ── Icelandic participle headline, excluding copula states ──────────────
    const part = firstAsserted(scan, IS_PARTICIPLE, (m) => !isStateParticipial(scan, m.index ?? 0, m[0].length));
    if (part) {
      const rule = CONCEPTS.find((c) => c.pattern.test(part[0]));
      add(rule?.action ?? 'updated', part[0]);
    }

    // ── English ─────────────────────────────────────────────────────────────
    const enClaim =
      firstAsserted(scan, EN_I_CLAIM) ?? firstAsserted(scan, EN_BEEN_CLAIM) ?? firstAsserted(scan, EN_SUCCESSFULLY_CLAIM);
    if (enClaim) {
      const rule = CONCEPTS.find((c) => c.pattern.test(enClaim[0]));
      add(rule?.action ?? 'updated', enClaim[0]);
    }

    // A conjoined second verb with an elided subject ("… and updated the task").
    // The gate is the first-person CLAIM verb — see `EN_FIRST_PERSON_CLAIM` —
    // and the continuation must share its clause: no finite auxiliary may stand
    // between them (`FINITE_VERB_BETWEEN`). Together they stop an unrelated "I"
    // in a relative clause from turning a third party's passive verbs into
    // Atlas's claims, without losing the mixed read/write sentence the rule
    // exists for.
    const firstPerson = firstAsserted(scan, EN_FIRST_PERSON_CLAIM);
    if (firstPerson && firstPerson.index !== undefined) {
      const conjunctionStart = firstPerson.index + firstPerson[0].length;
      const continuation = firstAsserted(
        scan,
        EN_AND_CLAIM,
        (m) => !FINITE_VERB_BETWEEN.test(scan.slice(conjunctionStart, m.index ?? conjunctionStart))
      );
      if (continuation) {
        const rule = CONCEPTS.find((c) => c.pattern.test(continuation[0]));
        add(rule?.action ?? 'updated', continuation[0]);
      }
    }

    const statusChanged = firstAsserted(scan, EN_STATUS_CHANGED);
    if (statusChanged) {
      add('changed', statusChanged[0]);
    }

    const opener = firstAsserted(scan, EN_REPORT_OPENER);
    if (opener) {
      const rule = CONCEPTS.find((c) => c.pattern.test(opener[0]));
      add(rule?.action ?? 'updated', opener[0].trim());
    }

    const nounParticiple = firstAsserted(scan, EN_NOUN_PARTICIPLE);
    if (nounParticiple) {
      const span = nounParticiple[0];
      // Every verb in the span, not only the last: "Task created and the RFI was
      // updated" is TWO claimed changes, and reporting one of them would let the
      // other stand uncorrected.
      const verbs = span.match(IS_NOUN_PARTICIPLE_ACTION) ?? [];
      for (const verb of verbs) {
        const rule = CONCEPTS.find((c) => c.pattern.test(verb));
        add(rule?.action ?? 'updated', span);
      }
    }

    // ── attachment-read claims (3.76.0) — checked LAST, so a write claim in
    // the same sentence decides the verdict first (a false write is the more
    // serious failure and gets the blunter wording).
    const readVerb =
      firstAsserted(scan, EN_READ_CLAIM) ?? firstAsserted(scan, IS_READ_CLAIM);
    if (readVerb && READ_ATTACHMENT_OBJECT.test(scan)) {
      // "I read the attachment, but not the entire document." — a negated
      // completeness term is the model being HONEST about a partial read.
      const complete = firstAsserted(scan, READ_COMPLETE) !== null;
      add('read', readVerb[0], { completeness: complete });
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

// ── Affirmative answers to questions about the past ─────────────────────────

/**
 * "Yes" / "Já" / "Jú" / "Correct" opening the answer.
 *
 * An answer that opens by affirming "Did you create the task?" CLAIMS the task
 * was created, even when no change verb follows ("Yes. Revision 01 is ready.").
 * The sentence-level detector cannot see that: the claim lives in the pairing of
 * the question and the "yes".
 */
const AFFIRMATIVE_OPENER =
  /^[\s*_>#✓✔•-]*(?:yes|yeah|yep|correct|that'?s\s+right|indeed|done|já|jú|jæja|rétt|það\s+er\s+rétt|mikið\s+rétt|svo\s+sannarlega)(?![\p{L}])/iu;

/** Which change a QUESTION asks about — base forms included ("did you create"). */
const QUESTION_ACTIONS: Array<{ pattern: RegExp; action: ClaimAction }> = [
  { pattern: /\bpublish(?:ed)?\b|\bissu(?:e|ed)\b/i, action: 'published' },
  { pattern: /(?<!\p{L})(?:birt|birta|birtir|birtirðu|gefið\s+út|gefa\s+út)(?!\p{L})/iu, action: 'published' },
  { pattern: /\bsav(?:e|ed)\b|\bstor(?:e|ed)\b/i, action: 'saved' },
  { pattern: /(?<!\p{L})vist\p{L}*/iu, action: 'saved' },
  { pattern: /\bclos(?:e|ed)\b|\bcomplet(?:e|ed)\b|\bresolv(?:e|ed)\b|\bapprov(?:e|ed)\b/i, action: 'closed' },
  { pattern: /(?<!\p{L})(?:lok\p{L}*|klár\p{L}*|samþykk\p{L}*)/iu, action: 'closed' },
  { pattern: /\bcreat(?:e|ed)\b|\badd(?:ed)?\b|\blog(?:ged)?\b|\bregister(?:ed)?\b/i, action: 'created' },
  { pattern: /(?<!\p{L})(?:stofn\p{L}*|bjóstu\s+til|búið\s+til|búa\s+til|skráð\p{L}*|bætt\p{L}*\s+við)/iu, action: 'created' },
  { pattern: /\bupdat(?:e|ed)\b|\bchang(?:e|ed)\b|\bmodif(?:y|ied)\b|\bedit(?:ed)?\b|\bmov(?:e|ed)\b|\bmark(?:ed)?\b|\bset\b/i, action: 'updated' },
  { pattern: /(?<!\p{L})(?:uppfær\p{L}*|breytt\p{L}*|breyta|færð\p{L}*|merkt\p{L}*)/iu, action: 'updated' },
  { pattern: /\bsen[dt]\b|\bemail(?:ed)?\b/i, action: 'sent' },
  { pattern: /(?<!\p{L})(?:send\p{L}*|sent)(?!\p{L})/iu, action: 'sent' },
  { pattern: /\bdelet(?:e|ed)\b|\bremov(?:e|ed)\b/i, action: 'deleted' },
  { pattern: /(?<!\p{L})(?:eydd\p{L}*|eytt|eyða|fjarlægð\p{L}*)/iu, action: 'deleted' },
  { pattern: /\bschedul(?:e|ed)\b|\bbook(?:ed)?\b/i, action: 'scheduled' },
  { pattern: /\blink(?:ed)?\b/i, action: 'linked' },
  { pattern: /\brestor(?:e|ed)\b/i, action: 'restored' },
];

/**
 * The change an affirmative answer claims, given the question it answers.
 *
 * `isQuestion` is the caller's own judgement that the user's message asks about
 * the past (`intent.isPastActionQuestion`) — passed in so this module stays
 * independent of the classifier.
 */
export function detectAffirmedQuestionClaims(
  question: string,
  answer: string,
  isQuestion: boolean
): DetectedClaim[] {
  if (!isQuestion) return [];
  const firstSentence = splitSentences(answer)[0] ?? '';
  if (!AFFIRMATIVE_OPENER.test(firstSentence)) return [];
  const rule = QUESTION_ACTIONS.find((r) => r.pattern.test(question));
  if (!rule) return [];
  return [
    {
      action: rule.action,
      family: FAMILY_OF_ACTION[rule.action],
      accepts: CLAIM_ACCEPTANCE[rule.action],
      text: firstSentence.slice(0, 80),
      // The question carries the object of the claim ("the document",
      // "RFI-031"), so the evidence is scoped by it.
      sentence: `${question} ${firstSentence}`,
      affirmed: true,
    },
  ];
}
