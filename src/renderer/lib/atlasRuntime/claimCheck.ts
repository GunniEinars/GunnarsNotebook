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

import type { TurnIntent } from './intent';
import { isWriteOperationName } from '../writePredicate';
import {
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
  /** What was detected, for diagnostics and tests. */
  claims: DetectedClaim[];
  /** The claim language that produced a verdict, when one fired. */
  matched?: string;
  reason: string;
}

/** The `wasApplied()` contract sentence — never say "nothing changed" twice. */
const ALREADY_SAYS_UNCHANGED = /nothing was changed\./i;

/** References the claim itself names, e.g. RFI-031. */
function refsIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of String(text ?? '').matchAll(/\b([A-ZÁÉÍÓÚÝÞÆÖÐ]{2,5})[-\s]?(\d{1,4})\b/giu)) {
    out.add(`${m[1].toUpperCase()}-${m[2].padStart(3, '0')}`);
  }
  return [...out];
}

function normaliseRef(ref: string): string {
  return String(ref ?? '')
    .toLowerCase()
    .replace(/[\s\-_./]+/g, '')
    .replace(/^0+/, '');
}

/**
 * Does the evidence vouch for this claim?
 *
 * The reference rule is the precise half: a claim that names RFI-031 is not
 * cleared by a verified write that carries references and none of them is
 * RFI-031. A record with no references at all still vouches for the action
 * CLASS — the app verified that this tool applied, and the row it touched is not
 * knowable from the call; refusing that evidence would correct true statements.
 */
/**
 * Does the evidence vouch for this claim?
 *
 * Two standards, because the two kinds of evidence answer different questions.
 *
 * **This turn's applied writes** vouch for the ACTION: the app verified that
 * this tool applied during this very turn, so a claim of that family is true
 * unless it names a row the write demonstrably did not touch (the reference
 * rule below).
 *
 * **Earlier writes in the conversation** vouch for the ROW, and are held to a
 * stricter standard. The first version let any applied write of the family clear
 * a reference-less claim, and the native suite caught what that meant in a long
 * conversation: a task update from ten turns ago silently vouched for "Done — I
 * have closed RFI …" on a fresh fabricated claim. So a conversation record
 * clears only when the claim's own text — or the user's turn that the claim
 * answers — names the same reference, or shares a subject word with what was
 * written, or when the conversation contains exactly ONE distinct write tool
 * (an unambiguous antecedent: "did you update it?" after one update).
 */
function claimHasEvidence(
  claim: DetectedClaim,
  claimRefs: string[],
  evidence: AppliedWriteRecord[],
  responseWords: Set<string>
): boolean {
  const turnRecords = evidence.filter((r) => (r.source ?? 'turn') === 'turn');
  const earlierRecords = evidence.filter((r) => (r.source ?? 'turn') !== 'turn');

  // 1. This turn's writes, by family.
  for (const record of turnRecords) {
    if (!isWriteTool(record.tool)) continue;
    if (!claim.accepts.includes(writeFamilyOf(record.tool))) continue;
    if (claimRefs.length === 0) return true;
    const recordRefs = (record.refs ?? []).map(normaliseRef).filter(Boolean);
    if (recordRefs.length === 0) return true;
    if (claimRefs.some((r) => recordRefs.includes(normaliseRef(r)))) return true;
  }

  // 2. Earlier writes: the reference must agree.
  for (const record of earlierRecords) {
    if (!isWriteTool(record.tool)) continue;
    if (!claim.accepts.includes(writeFamilyOf(record.tool))) continue;
    if (claimRefs.length === 0) continue;
    const recordRefs = (record.refs ?? []).map(normaliseRef).filter(Boolean);
    if (recordRefs.length === 0) continue;
    if (claimRefs.some((r) => recordRefs.includes(normaliseRef(r)))) return true;
  }

  // 3. Earlier writes: a shared subject word is evidence of the same row.
  // The WHOLE answer is compared, not the matched phrase: "I closed the
  // steypumót item." carries its subject in the sentence, and the claim phrase
  // is only "I closed".
  if (claimRefs.length === 0) {
    const claimWords = responseWords;
    for (const record of earlierRecords) {
      if (!isWriteTool(record.tool)) continue;
      if (!claim.accepts.includes(writeFamilyOf(record.tool))) continue;
      for (const ref of record.refs ?? []) {
        if (subjectWords(ref).some((w) => claimWords.has(w))) return true;
      }
    }

    // 4. Exactly one distinct write tool in the conversation: the antecedent is
    // unambiguous, so "yes, I updated it" is cleared by it.
    const distinctWriteTools = new Set(earlierRecords.filter((r) => isWriteTool(r.tool)).map((r) => r.tool));
    if (distinctWriteTools.size === 1) {
      const [onlyTool] = [...distinctWriteTools];
      if (claim.accepts.includes(writeFamilyOf(onlyTool))) return true;
    }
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

  const claims = detectChangeClaims(text);
  if (claims.length === 0) {
    // What the answer claims nothing about. Three shapes remain, in the order
    // of how badly the user is misled: an imminent announcement that never
    // happened, an offer or question (the RIGHT answer to an ambiguous ask),
    // and — only on a confidently-classified write turn — a request that was
    // never even attempted.
    const imminent = detectImminentIntent(text);
    const hasWriteEvidence =
      (input.appliedTools ?? []).some(isWriteTool) || (input.appliedWrites?.length ?? 0) > 0;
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

  // Evidence: this turn's applied writes (with references where we have them),
  // earlier writes in this conversation, and the ledger the caller consulted.
  const evidence: AppliedWriteRecord[] = [
    ...(input.appliedWrites ?? []).map((r) => ({ ...r, source: r.source ?? ('turn' as const) })),
    ...input.appliedTools.map((tool) => ({ tool, source: 'turn' as const })),
    ...(input.conversationWrites ?? []).map((r) => ({ ...r, source: 'conversation' as const })),
    ...(input.ledgerWrites ?? []).map((r) => ({ ...r, source: 'ledger' as const })),
  ];
  const claimRefs = refsIn(text);

  /**
   * Which references anchor a claim.
   *
   * A claim that names a row itself ("RFI-031 was updated") is anchored to it.
   * A claim that does NOT name one is anchored to the rows the USER named — that
   * is what makes "Did you update RFI-031?" → "Yes, I updated it." checkable —
   * but only for a change to an EXISTING row: a creation names the row it made,
   * so the user's reference to a different row must not be read as its target
   * ("lokaðu RFI-031 og búðu til verkþátt" is two legitimate writes).
   */
  const anchorsFor = (claim: DetectedClaim): string[] => {
    if (claimRefs.length > 0) return claimRefs;
    if (claim.accepts.includes('create') || claim.family === 'schedule' || claim.family === 'send') return [];
    return input.intent.references ?? [];
  };

  // A completed-change claim is the worse failure, so it is tested first. The
  // first UNSUPPORTED completion claim decides the verdict; a supported one does
  // not silence an unsupported one elsewhere in the same answer.
  const responseWords = new Set(subjectWords(text));
  const unsupported = claims.find((c) => !claimHasEvidence(c, anchorsFor(c), evidence, responseWords));
  if (unsupported) {
    return {
      fabricated: true,
      announcedOnly: false,
      unattempted: false,
      claims,
      matched: unsupported.text,
      reason: `the answer reports a completed change (${unsupported.action}), but no write tool was applied`,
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

/** Re-exported so callers and tests share the one taxonomy. */
export type { ClaimAction, ClaimFamily, DetectedClaim };
