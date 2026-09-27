/**
 * Atlas must never SAY it changed something it did not change.
 *
 * Reported live, on a real ÍST 35 register. The user asked:
 *
 *     "Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR"
 *
 * and Atlas answered:
 *
 *     "Done — updated RFI #1024 (subject: "Samræma samningaútreikninga",
 *      status changed to **closed**, response recorded as "Samningurinn er
 *      endurskoðaður…")"
 *
 * Every particular of that was invented. There is no RFI #1024. No row carries
 * that subject. No such response was ever written. And the real row — "Ítrekun:
 * Breytingar á samningi - JAR og BUR" — was still `under_review` afterwards.
 *
 * **No tool was called at all.** `wasApplied()` needs a tool RESULT to inspect;
 * `buildNaturalConfirmation` only shapes words around a tool result. Neither can
 * see a turn where the model simply talked instead of acting.
 *
 * ── The rule (3.69.0) ───────────────────────────────────────────────────────
 *
 * The unit of judgement is the RESPONSE, not the user's turn. The old gate
 * exempted `intent.verb === 'read'/'analyze'` — "narrating history is expected"
 * — which meant every classifier miss silently disabled the ONE guard built to
 * catch a fabricated confirmation. The question is instead:
 *
 *   > Does the ANSWER assert a material change? If so, is there app evidence?
 *
 * `claims.ts` owns "does the sentence assert a change" — a taxonomy keyed by
 * action and evidence family, with state descriptions ("RFI-031 er lokuð")
 * deliberately excluded because they report the register rather than claiming
 * the answer changed it. This module owns "is there evidence":
 *
 *   • appliedTools / appliedWrites — writes that ran AND passed `wasApplied()`,
 *     with the references from their own arguments, for THIS turn;
 *   • conversationWrites — verified writes persisted on earlier assistant
 *     messages of the same conversation;
 *   • ledgerWrites — verified actions the caller read from the app's own
 *     Activity ledger, for narration of autonomous work.
 *
 * A claim is cleared only by evidence of an ACCEPTED family (`claims.ts`), and
 * when the claim names a reference ("RFI-031") a record that carries references
 * must include it. A read tool having run does not excuse a missing write.
 *
 * Three verdicts, worst first:
 *
 *   `fabricated`    the answer ASSERTS a completed change no evidence supports.
 *   `announcedOnly` the answer announces an IMMINENT one — "I will now close
 *                   the RFI …" — and the turn then ended.
 *   `unattempted`   a write request whose answer claims nothing at all: a
 *                   listing, or prose, and never the verb that was asked for.
 *
 * `fabricated`/`announcedOnly` are evaluated on EVERY turn now, gated only on
 * specific claim language actually appearing in the response. `unattempted` has
 * no such response-text gate — it fires on "no write tool ran" alone — so it
 * stays restricted to a confidently classified `write` turn; evaluating it on
 * every `converse` turn would flag ordinary conversation as a refused mutation.
 *
 * ── The asymmetry ───────────────────────────────────────────────────────────
 *
 * A false positive adds a caution to a turn that changed nothing anyway —
 * annoying. A false negative leaves a fabricated confirmation standing on a
 * contract record — unacceptable. So where the two trade off, this leans toward
 * firing, the same direction `taskStatus`/`riskStatus` lean when a status is
 * unknown.
 *
 * Pure: no IPC, no store, no model.
 */

import { classifyTurn, extractReferences, isPastActionQuestion, REGISTERS, type TurnIntent } from './intent';
import { isWriteOperationName } from '../writePredicate';
import { toolGroupKey } from '../toolCatalog';
import {
  detectAffirmedQuestionClaims,
  detectChangeClaims,
  detectImminentIntent,
  hasOfferOrQuestion,
  type ClaimAction,
  type ClaimFamily,
  type DetectedClaim,
} from './claims';

/**
 * Does this tool change something the user owns?
 *
 * Delegates to the ONE write predicate. This module used to carry its own regex,
 * and the two had drifted in both directions: this copy knew `schedule_` and the
 * sandbox's did not, while the sandbox's knew `resolve_`, `send_`, `rename_`,
 * `unlink_` and the folder writes and this one did not — so an applied
 * `resolve_open_loop` could not clear a completion claim it had made true.
 */
export function isWriteTool(name: string): boolean {
  return isWriteOperationName(name);
}

/**
 * Which evidence family does an applied tool belong to?
 *
 * Derived from the name, like every other classification in this codebase — a
 * new `publish_artifact` is a publish the day it is added, and a new
 * `create_*` is a create. Unknown prefixes fall back to `update`, the widest
 * family, so an unrecognised write can still clear a claim it made true (the
 * honest asymmetry: a claim cleared by a real write is never the failure mode
 * worth guarding).
 */
export function writeFamilyOf(toolName: string): ClaimFamily {
  const n = String(toolName ?? '').toLowerCase();
  if (n.startsWith('publish_')) return 'publish';
  if (n.startsWith('generate_') || n.startsWith('render_')) return 'generate';
  if (n.startsWith('send_')) return 'send';
  if (n.startsWith('link_') || n.startsWith('unlink_')) return 'link';
  if (n.startsWith('schedule_')) return 'schedule';
  if (n.startsWith('sync_')) return 'sync';
  if (
    n.startsWith('create_') ||
    n.startsWith('add_') ||
    n.startsWith('log_') ||
    n.startsWith('save_') ||
    n === 'analyze_and_create_tasks' ||
    n === 'autonomous_add_goal' ||
    n.startsWith('scaffold_') ||
    n.startsWith('refine_') ||
    n.startsWith('import_')
  ) {
    return 'create';
  }
  if (n.startsWith('delete_') || n.startsWith('folder_delete')) return 'delete';
  return 'update';
}

/**
 * One write that the APP verified — never a model claim.
 *
 * `refs` are the reference-like values from the call's own arguments and from
 * the result's read-back text (an RFI number, a title, a name). They exist so a
 * claim naming "RFI-031" cannot be vouched for by a verified write to a
 * different row.
 */
export interface AppliedWriteRecord {
  tool: string;
  refs?: string[];
  at?: number;
  /** Where the record came from: diagnostics and tests only. */
  source?: 'turn' | 'conversation' | 'ledger';
}

export interface ClaimCheckInput {
  intent: TurnIntent;
  /** What Atlas is about to show, or has shown, the user. */
  responseText: string;
  /** Names of tools that ran AND whose result passed `wasApplied()`. */
  appliedTools: string[];
  /**
   * Every tool the turn actually ran, applied or refused.
   *
   * This is what separates "tried and was refused" from "never tried". A write
   * that ran and refused has already told the user why, in a message ending
   * "Nothing was changed." — adding a second notice on top of it would be
   * noise. A turn that only ever read has said nothing at all.
   */
  executedTools?: string[];
  /**
   * Verified writes from EARLIER in this conversation, persisted on assistant
   * messages (`appliedWrites`). A question turn — "did you update RFI-031?" —
   * is answered truthfully against these, so a real write is never corrected
   * and a claimed one that never happened still is.
   */
  conversationWrites?: AppliedWriteRecord[];
  /**
   * Verified actions read from the app's own Activity ledger, when the caller
   * consulted it. This is what lets a true narration of autonomous work ("ég
   * uppfærði áhættuna í gær") survive without vouching for a fabrication.
   */
  ledgerWrites?: AppliedWriteRecord[];
  /** The same records as `appliedTools`, with their references. Preferred. */
  appliedWrites?: AppliedWriteRecord[];
  /**
   * The user's own message. An affirmative answer to a question about the past
   * ("Did you create the task?" → "Yes.") claims the change the QUESTION names.
   */
  userMessage?: string;
}

export interface ClaimVerdict {
  /** The answer claims a COMPLETED change that no tool made. */
  fabricated: boolean;
  /**
   * The answer announces an IMMINENT change — "I will now close the RFI" — and
   * no tool acted. Not a lie, but the user is left believing something is in
   * progress when the turn is over and nothing happened.
   */
  announcedOnly: boolean;
  /**
   * The user asked for a change, the turn never even attempted one, and the
   * answer does not mention that — it just shows something else.
   */
  unattempted: boolean;
  /**
   * The unsupported claim was an AFFIRMATIVE answer ("Yes.") to a question about
   * the past, not a sentence stating the change — reported with
   * `unsupportedAffirmationNotice`, which says what is actually known: nothing
   * in the record supports it (the user may have done it themselves outside
   * this conversation; Atlas cannot vouch for it).
   */
  affirmedOnly?: boolean;
  /**
   * A write DID apply this turn — it was just not one that vouches for the claim.
   *
   * This exists because the correction must not lie in the other direction. The
   * standard fabrication notice says "no tool ran and nothing was changed", which
   * is exactly right when nothing happened and false when Atlas edited the
   * document and then announced it had PUBLISHED it. The independent review made
   * that case reachable: until the participle taxonomy was fixed, an Icelandic
   * "hefur verið birt" resolved to the update family and any edit cleared it.
   */
  wroteSomethingElse?: boolean;
  /** What was detected, for diagnostics and tests. */
  claims: DetectedClaim[];
  /** The claim language that produced a verdict, when one fired. */
  matched?: string;
  reason: string;
}

/** The `wasApplied()` contract sentence — never say "nothing changed" twice. */
const ALREADY_SAYS_UNCHANGED = /nothing was changed\./i;

/**
 * Naming the FILE an answer read is not claiming a change to the correspondence
 * register.
 *
 * 3.75.0 gave the `email` register the attachment vocabulary in `intent.ts` —
 * correct there, because that classifier decides which TOOLS a local turn is
 * offered and `read_attachment` belongs with the other mailbox senses. This
 * classifier borrows the same function for a different question ("what KIND of
 * record does this sentence claim to have changed?"), and there the words are
 * wrong: there is no attachment WRITE tool at all, so an attachment mention can
 * never be proven by any record. The effect was a truthful answer corrected as a
 * fabrication — "I have updated it with the data from the attached PDF" after a
 * real `edit_artifact` classified as `email`, matched no applied write's class,
 * and earned `mismatchedClaimNotice`. At 3.74.1 those words named no register at
 * all, so stripping them here RESTORES the frozen behaviour rather than relaxing
 * it: a genuine correspondence-register claim still says "email" / "tölvupóst" /
 * "inbox" / "mail" and is still constrained.
 */
const ATTACHMENT_WORDS =
  /(?<!\p{L})(?:viðheng\p{L}*|fylgiskjal\p{L}*|fylgiskjöl\p{L}*|meðfylgjandi)|\battachments?\b|\battached\b/giu;

/**
 * The KIND of record a text is about — register classes, with the two document
 * registers (Notebook sources and authored artifacts) folded into one class,
 * because "the document" names either.
 */
function objectClassesOfText(text: string): Set<string> {
  const out = new Set<string>();
  const subject = String(text ?? '').replace(ATTACHMENT_WORDS, ' ');
  for (const register of classifyTurn(subject).registers) {
    out.add(register === 'notebook' || register === 'artifact' ? 'document' : register);
  }
  return out;
}

/** The kind of record a write tool changes — derived from its name. */
function objectClassesOfTool(tool: string): Set<string> {
  const key = toolGroupKey(String(tool ?? '').toLowerCase());
  const out = new Set<string>();
  for (const spec of REGISTERS) {
    if (spec.groupKeys.includes(key)) {
      out.add(spec.id === 'notebook' || spec.id === 'artifact' ? 'document' : spec.id);
    }
  }
  return out;
}

function intersects(a: Set<string>, b: Set<string>): boolean {
  for (const value of a) if (b.has(value)) return true;
  return false;
}

function normaliseRef(ref: string): string {
  return String(ref ?? '')
    .toLowerCase()
    .replace(/[\s\-_./]+/g, '')
    .replace(/(\D)0+(?=\d)/g, '$1');
}

interface EvidenceRecord extends AppliedWriteRecord {
  classes: Set<string>;
}

/**
 * Does the evidence vouch for this claim?
 *
 * Three scopes, each one closing a hole the 3.69.0 version left open:
 *
 *   • **Family** (`claims.ts`): a "published" claim needs a publish, a "closed"
 *     claim an update.
 *   • **Object**: when the claim's sentence names a kind of record ("Task
 *     created", "the document"), only a write to that kind vouches for it. A
 *     `create_artifact` used to clear "✓ Task created — Fake" because both are
 *     creates.
 *   • **Row**: a reference the sentence names (RFI-031) must be among the
 *     written row's references — applied only when the reference is of the
 *     record's own kind, so "I updated the plan to reflect RFI-031" is still
 *     proven by the plan edit.
 *
 * Two standards, because the two kinds of evidence answer different questions.
 * **This turn's applied writes** vouch for the ACTION (a record with no
 * references at all still vouches for its class — the app verified this tool
 * applied). **Earlier writes in the conversation** vouch for the ROW, and must
 * agree on a reference or a subject word — or be the only write in the
 * conversation (an unambiguous antecedent).
 */
function claimHasEvidence(
  claim: DetectedClaim,
  anchorRefs: string[],
  evidence: EvidenceRecord[],
  subject: Set<string>
): boolean {
  const claimClasses = objectClassesOfText(claim.sentence);
  const sameObject = (record: EvidenceRecord) =>
    claimClasses.size === 0 || record.classes.size === 0 || intersects(claimClasses, record.classes);
  // Only the references that are OF this record's kind constrain it.
  const refsFor = (record: EvidenceRecord) =>
    anchorRefs.filter((ref) => {
      const refClasses = objectClassesOfText(ref);
      return refClasses.size === 0 || record.classes.size === 0 || intersects(refClasses, record.classes);
    });
  const refsAgree = (record: EvidenceRecord, refs: string[]) => {
    const recordRefs = (record.refs ?? []).map(normaliseRef).filter(Boolean);
    return refs.some((r) => recordRefs.includes(normaliseRef(r)));
  };

  const candidates = evidence.filter(
    (r) => isWriteTool(r.tool) && claim.accepts.includes(writeFamilyOf(r.tool)) && sameObject(r)
  );
  const turnRecords = candidates.filter((r) => (r.source ?? 'turn') === 'turn');
  const earlierRecords = candidates.filter((r) => (r.source ?? 'turn') !== 'turn');

  // 1. This turn's writes.
  for (const record of turnRecords) {
    const refs = refsFor(record);
    if (refs.length === 0) return true;
    if ((record.refs ?? []).length === 0) return true;
    if (refsAgree(record, refs)) return true;
  }

  // 2. Earlier writes: a reference of the record's kind must agree.
  for (const record of earlierRecords) {
    const refs = refsFor(record);
    if (refs.length > 0 && refsAgree(record, refs)) return true;
  }

  // 3–4. No reference to go on.
  const anyApplicableRef = earlierRecords.some((r) => refsFor(r).length > 0);
  if (!anyApplicableRef) {
    // 3. A shared subject word is evidence of the same row.
    for (const record of earlierRecords) {
      for (const ref of record.refs ?? []) {
        if (subjectWords(ref).some((w) => subject.has(w))) return true;
      }
    }
    // 4. Exactly one distinct write tool in the conversation: the antecedent is
    // unambiguous, so "yes, I updated it" is cleared by it.
    const allEarlierWrites = evidence.filter((r) => (r.source ?? 'turn') !== 'turn' && isWriteTool(r.tool));
    const distinct = new Set(allEarlierWrites.map((r) => r.tool));
    if (distinct.size === 1 && earlierRecords.length > 0) return true;
  }

  return false;
}

/** Content words for the subject-overlap test. */
function subjectWords(text: string): string[] {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 5)
    .map((w) => w.replace(/(?:anna|inni|aði|að|na|ar|ir|um|s|u|i|a|t)$/u, ''));
}

export function checkTurnClaim(input: ClaimCheckInput): ClaimVerdict {
  const text = String(input.responseText ?? '');

  const ok = (reason: string, claims: DetectedClaim[] = []): ClaimVerdict => ({
    fabricated: false,
    announcedOnly: false,
    unattempted: false,
    claims,
    reason,
  });

  // Silence is not a lie. An empty turn is handled by the escalation path.
  if (!text.trim()) return ok('no answer text');

  const question = String(input.userMessage ?? '');
  const pastQuestion = !!question && isPastActionQuestion(question);
  const stated = detectChangeClaims(text);
  // "Did you create the task?" → "Yes." claims the task was created, with no
  // change verb anywhere in the answer. Added only for actions the answer did
  // not already state (a stated claim is the stronger form).
  const affirmed = detectAffirmedQuestionClaims(question, text, pastQuestion).filter(
    (c) => !stated.some((s) => s.action === c.action)
  );
  const claims = [...stated, ...affirmed];

  // This turn's evidence, ONCE. 3.69.0 added every applied tool twice — once
  // from `appliedWrites` (with its references) and once from `appliedTools`
  // (with none) — and a reference-less turn record clears any claim of its
  // family, so a write to RFI-030 vouched for "I updated RFI-031".
  const turnEvidence: AppliedWriteRecord[] =
    input.appliedWrites && input.appliedWrites.length > 0
      ? input.appliedWrites.map((r) => ({ ...r, source: r.source ?? ('turn' as const) }))
      : (input.appliedTools ?? []).map((tool) => ({ tool, source: 'turn' as const }));
  const evidence: EvidenceRecord[] = [
    ...turnEvidence,
    ...(input.conversationWrites ?? []).map((r) => ({ ...r, source: 'conversation' as const })),
    ...(input.ledgerWrites ?? []).map((r) => ({ ...r, source: 'ledger' as const })),
  ].map((r) => ({ ...r, classes: objectClassesOfTool(r.tool) }));
  const hasWriteEvidence = turnEvidence.some((r) => isWriteTool(r.tool));

  if (claims.length === 0) {
    // What the answer claims nothing about. Three shapes remain, in the order
    // of how badly the user is misled: an imminent announcement that never
    // happened, an offer or question (the RIGHT answer to an ambiguous ask),
    // and — only on a confidently-classified write turn — a request that was
    // never even attempted.
    const imminent = detectImminentIntent(text);
    if (imminent && !hasWriteEvidence) {
      return {
        fabricated: false,
        announcedOnly: true,
        unattempted: false,
        claims: [],
        matched: imminent.text,
        reason: 'the answer announces an imminent change, but no write tool was applied',
      };
    }

    if (hasOfferOrQuestion(text)) {
      return ok('the answer offers or asks rather than reports');
    }

    const attempted = (input.executedTools ?? []).some(isWriteTool);
    if (input.intent.verb === 'write' && !attempted && !ALREADY_SAYS_UNCHANGED.test(text)) {
      return {
        fabricated: false,
        announcedOnly: false,
        unattempted: true,
        claims: [],
        reason: 'the user asked for a change and no write tool was attempted',
      };
    }
    if (input.intent.verb === 'read' || input.intent.verb === 'analyze') {
      return ok('a read/analyze turn — narrating history is expected');
    }
    return ok('the answer claims no completed change');
  }

  /**
   * Which references anchor a claim.
   *
   * The ones its OWN sentence names ("RFI-031 was updated"). A claim that names
   * none is anchored to the rows the USER named — which is what makes "Did you
   * update RFI-031?" → "Yes, I updated it." checkable — but only for a change to
   * an EXISTING row: a creation names the row it made, so the user's reference to
   * a different row must not be read as its target ("lokaðu RFI-031 og búðu til
   * verkþátt" is two legitimate writes).
   */
  const anchorsFor = (claim: DetectedClaim): string[] => {
    const own = extractReferences(claim.sentence);
    if (own.length > 0) return own;
    if (claim.accepts.includes('create') || claim.family === 'schedule' || claim.family === 'send') return [];
    return input.intent.references ?? [];
  };

  // A completed-change claim is the worse failure, so it is tested first. The
  // first UNSUPPORTED completion claim decides the verdict; a supported one does
  // not silence an unsupported one elsewhere in the same answer.
  const unsupported = claims.find(
    (c) =>
      !claimHasEvidence(
        c,
        anchorsFor(c),
        evidence,
        new Set([...subjectWords(c.sentence), ...(c.affirmed ? subjectWords(question) : [])])
      )
  );
  if (unsupported) {
    // Did ANY write apply this turn? If so the claim is still unsupported, but
    // "no tool ran" would be a false statement about the app's own state.
    const appliedThisTurn = evidence.some((r) => (r.source ?? 'turn') === 'turn' && isWriteTool(r.tool));
    return {
      fabricated: true,
      announcedOnly: false,
      unattempted: false,
      affirmedOnly: unsupported.affirmed === true,
      ...(appliedThisTurn && !unsupported.affirmed ? { wroteSomethingElse: true } : {}),
      claims,
      matched: unsupported.text,
      reason: unsupported.affirmed
        ? `the answer affirmed a change (${unsupported.action}) that nothing in the record supports`
        : appliedThisTurn
          ? `the answer reports a completed change (${unsupported.action}) that no applied write supports — a different kind of write did apply`
          : `the answer reports a completed change (${unsupported.action}), but no write tool was applied`,
    };
  }

  // "I will now close the RFI …" — an intention the turn never carried out.
  // Only when nothing the answer DID claim contradicts it: a supported
  // completion claim means the turn acted, whatever its closing sentence says.
  const imminent = detectImminentIntent(text);
  const writeEvidence = evidence.filter((r) => isWriteTool(r.tool));
  if (imminent && writeEvidence.length === 0) {
    return {
      fabricated: false,
      announcedOnly: true,
      unattempted: false,
      claims,
      matched: imminent.text,
      reason: 'the answer announces an imminent change, but no write tool was applied',
    };
  }

  // Everything the answer claims is supported by app evidence — but the turn
  // still may never have reached for the verb the user asked for.
  if (input.intent.verb === 'write') {
    const attempted = (input.executedTools ?? []).some(isWriteTool);
    const applied = writeEvidence.length > 0;
    if (!attempted && !applied && !ALREADY_SAYS_UNCHANGED.test(text)) {
      return {
        fabricated: false,
        announcedOnly: false,
        unattempted: true,
        claims,
        reason: 'the user asked for a change and no write tool was attempted',
      };
    }
  }

  return ok('every claimed change is supported by an applied write', claims);
}

/**
 * What the user is told instead.
 *
 * Deliberately blunt, bilingual, and it names the failure rather than hiding it.
 * A vague "something went wrong" would leave the PM unsure whether the register
 * moved, which is the state this whole guard exists to prevent — they must come
 * away certain that **nothing changed**.
 *
 * Ends with the `wasApplied()` contract sentence so every downstream reader —
 * the action log, the Telegram bridge, `executionLayer.isErrorContent` — already
 * treats it as not-applied without a new convention.
 */
/**
 * For an intention that was never carried out.
 *
 * Distinct wording from `fabricationNotice`, because the failures are
 * different and telling them apart is what lets the user judge whether Atlas
 * is confused or merely unable: one says "I told you it was done and it was
 * not", the other says "I said I would and then didn't".
 */
export function unfulfilledIntentNotice(language: TurnIntent['language']): string {
  if (language === 'is') {
    return (
      '\n\n⚠️ **Athugið:** Ég sagðist ætla að gera þetta en framkvæmdi það ekki — ' +
      'ekkert tól var keyrt og skráin stendur óbreytt. Biddu mig aftur og ég geri það. ' +
      'Nothing was changed.'
    );
  }
  return (
    '\n\n⚠️ **Note:** I said I would do that and then did not — no tool ran and the ' +
    'register is unchanged. Ask me again and I will actually do it. ' +
    'Nothing was changed.'
  );
}

/**
 * For a request that was never acted on.
 *
 * Distinct again from the other two, because what the user has to do next is
 * different. A fabrication means "do not trust what I just said"; an unfulfilled
 * intent means "ask me again". This one means "I showed you something instead of
 * doing it" — so it names the row-identifying detail that gets it done in one
 * step, which is exactly what the seven register update tools now accept.
 */
export function unattemptedWriteNotice(language: TurnIntent['language']): string {
  if (language === 'is') {
    return (
      '\n\n⚠️ **Athugið:** Þú baðst um breytingu en ég framkvæmdi hana ekki — ég sótti bara ' +
      'upplýsingar. Skráin stendur óbreytt. Segðu mér númerið eða nákvæmt heiti færslunnar ' +
      '(eða auðkennið úr listanum hér að ofan) og ég geri það. ' +
      'Nothing was changed.'
    );
  }
  return (
    '\n\n⚠️ **Note:** You asked for a change and I did not make it — I only looked things up. ' +
    'The register is unchanged. Give me the reference number or the exact title of the row ' +
    '(or its id from the list above) and I will do it. ' +
    'Nothing was changed.'
  );
}

/**
 * For a change that was claimed and never made.
 *
 * The scope is the ANSWER, not the request: a question turn — "did you update
 * RFI-031?" — earns exactly the same correction as a command turn, because
 * either way the user is being told something happened that did not.
 */
export function fabricationNotice(language: TurnIntent['language']): string {
  if (language === 'is') {
    return (
      '\n\n⚠️ **Leiðrétting:** Ekkert tól var keyrt og engu var breytt — svarið hér að ofan ' +
      'lýsti aðgerð sem átti sér ekki stað. Skráin stendur óbreytt. ' +
      'Segðu mér hvaða færslu á að breyta (eða gefðu mér auðkennið) og ég geri það í alvöru. ' +
      'Nothing was changed.'
    );
  }
  return (
    '\n\n⚠️ **Correction:** No tool ran and nothing was changed — the answer above described ' +
    'an action that did not happen. The register is untouched. ' +
    'Tell me which row to change (or give me its id) and I will actually do it. ' +
    'Nothing was changed.'
  );
}

/**
 * For a claim of the WRONG change, when a real one did happen.
 *
 * "No tool ran and nothing was changed" would itself be false here: Atlas edited
 * the document and then said it had published it. What the user has to know is
 * narrower and more useful — something was changed, but not the thing they were
 * told about — so this notice deliberately does NOT carry the `wasApplied()`
 * "Nothing was changed." sentence, because something was.
 */
export function mismatchedClaimNotice(language: TurnIntent['language']): string {
  if (language === 'is') {
    return (
      '\n\n⚠️ **Leiðrétting:** Svarið hér að ofan lýsti aðgerð sem var EKKI framkvæmd. ' +
      'Eitthvað var vistað í þessari beiðni, en ekki það sem svarið sagði. ' +
      'Athugaðu skrána sjálf(ur) og segðu mér hvaða aðgerð þú vilt í raun.'
    );
  }
  return (
    '\n\n⚠️ **Correction:** The answer above described an action that was NOT performed. ' +
    'Something was written in this turn, but not the change the answer reported. ' +
    'Check the record and tell me which action you actually want.'
  );
}

/**
 * For a "yes" to "did it happen?" that nothing in the record supports.
 *
 * Deliberately not the fabrication wording: when the user asks "Was the
 * document published?" the thing may have happened OUTSIDE this conversation
 * (published from the workspace by hand). What is certain is only that Atlas has
 * no record of it, so that is what the notice says — and it still leaves the
 * user unable to rely on the "yes".
 */
export function unsupportedAffirmationNotice(language: TurnIntent['language']): string {
  if (language === 'is') {
    return (
      '\n\n⚠️ **Leiðrétting:** Svarið hér að ofan staðfesti aðgerð sem ekkert í skránni styður — engin slík ' +
      'breyting var gerð í þessu samtali. Treystu ekki þessu „já“; athugaðu skrána eða skjalið sjálft. ' +
      'Nothing was changed.'
    );
  }
  return (
    '\n\n⚠️ **Correction:** The answer above confirmed an action that nothing in the record supports — no ' +
    'such change was made in this conversation. Do not rely on that "yes"; check the register or document ' +
    'itself. Nothing was changed.'
  );
}

/** Re-exported so callers and tests share the one taxonomy. */
export type { ClaimAction, ClaimFamily, DetectedClaim };
