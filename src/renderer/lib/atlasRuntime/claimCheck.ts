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
 * Every particular of that was invented. There is no RFI #1024. No RFI carries
 * that subject. No such response was ever written. And the real row — "Ítrekun:
 * Breytingar á samningi - JAR og BUR" — was still `under_review` afterwards.
 *
 * **No tool was called at all.** That is what makes this worse than every
 * confirmation bug this codebase has already fixed. `wasApplied()` guards the
 * case where a tool ran and REFUSED; `buildNaturalConfirmation` guards the words
 * put around a tool result. Neither can see a turn where the model simply talked
 * instead of acting, because there is no tool result to inspect. The only
 * existing safety net — the fallback in `agentController` — covers RETRIEVAL
 * intents (`list_tasks`, `list_projects`, …) and nothing else, so a WRITE intent
 * answered with fluent prose streamed straight to the user as a confirmation.
 *
 * On a contractual register that is the most damaging thing the app can do: the
 * PM believes an RFI is closed, the register says otherwise, and nobody finds
 * out until it matters.
 *
 * ── The rule ────────────────────────────────────────────────────────────────
 *
 * Nothing is judged unless the user asked for a change (`intent.verb ===
 * 'write'`) and no write tool applied. Within that, three verdicts, worst first:
 *
 *   `fabricated`    the answer ASSERTS a completed change — past tense or
 *                   participle, not "you should close it" or "I can close it".
 *   `announcedOnly` the answer announces an IMMINENT one — "I will now close
 *                   the RFI …" — and the turn then ended.
 *   `unattempted`   the answer claims nothing at all. It shows a listing, or
 *                   talks, and never reaches for the verb that was asked for.
 *
 * The gate on write-intent is what keeps a read turn narrating history out of
 * it; the gate on "no write applied" is what keeps every successful write out.
 * And within them the three are ordered by how badly the user is misled, so the
 * bluntest wording wins when more than one could match.
 *
 * `unattempted` is the catch-all and is deliberately last. It fires on the
 * shapes the first two structurally cannot see — which, on the evidence of four
 * live rounds on one RFI, is most of them.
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

/** Verb prefixes that change something the user owns. */
const WRITE_TOOL = /^(create|update|add|log|link|delete|reschedule|schedule|save|set)_/;

export function isWriteTool(name: string): boolean {
  return WRITE_TOOL.test(name);
}

/**
 * Language that ASSERTS a completed change.
 *
 * Past tense and past participles only. Icelandic forms its past with -aði/-ði/
 * -ti and its participle with -að/-t, and the participle is what appears in the
 * "Búið að loka" / "Lokið" constructions a model reaches for — the live incident
 * used exactly that ("Lokið RFI — …"). Infinitives are deliberately absent:
 * "loka", "uppfæra", "breyta" appear in advice and in the user's own request,
 * and matching them would fire on every write-shaped question.
 */
const COMPLETION_CLAIM: RegExp[] = [
  // ── Icelandic: 1st-person past ───────────────────────────────────────────
  /(?<!\p{L})(?:lokaði|uppfærði|breytti|skráði|stofnaði|eyddi|setti|vistaði|merkti|bætti|tengdi|færði)(?!\p{L})/iu,
  // ── Icelandic: past participle, incl. "Búið að …" and bare "Lokið" ───────
  /(?<!\p{L})(?:lokað|lokið|uppfært|breytt|skráð|stofnað|eytt|vistað|merkt|tengt|fært)(?!\p{L})/iu,
  /(?<!\p{L})búið\s+að\s+\p{L}+/iu,
  // ── English: first person and passive ────────────────────────────────────
  /\bI(?:'ve| have)?\s+(?:just\s+)?(?:updated|closed|created|changed|set|recorded|saved|deleted|marked|added|logged)\b/i,
  /\b(?:has|have|was|were)\s+been\s+(?:updated|closed|created|changed|set|recorded|saved|deleted|marked|added|logged)\b/i,
  /\bsuccessfully\s+(?:updated|closed|created|changed|set|recorded|saved|deleted|marked|added|logged)\b/i,
  // ── English: the report-style opener the live incident used ──────────────
  //   "Done — updated RFI #1024 (… status changed to closed …)"
  /(?:^|[\n.!?—-]\s*)(?:done|updated|closed|created|changed|recorded|saved|deleted|marked|added|logged)\b/i,
  /\bstatus\s+changed\s+to\b/i,
];

/**
 * Phrases that mean the model is OFFERING or ASKING, not reporting.
 *
 * Checked first: a turn that ends "shall I close it?" is doing the right thing
 * and must never be accused of fabricating, even though it contains the verb.
 */
const NOT_A_CLAIM: RegExp[] = [
  /\b(?:shall|should|would you like|do you want|can I|may I)\b/i,
  /\?\s*$/,
  /(?<!\p{L})(?:á\s+ég\s+að|viltu\s+að\s+ég|get\s+ég|ætti\s+að|vilt\s+þú)(?!\p{L})/iu,
  /(?<!\p{L})(?:mun|ætla\s+að|myndi)(?!\p{L})/iu,
];

/**
 * An announcement of an IMMINENT action: "I will now close the RFI with ID …".
 *
 * Reported live. Asked to close an RFI, Atlas ran `list_rfis`, then answered
 * exactly that and closed nothing — the follow-up loop had no tool catalogue,
 * so it could only ever describe the action it could not take.
 *
 * Deliberately requires IMMEDIACY ("now", "núna") rather than matching any
 * future tense. "Ég mun loka henni þegar þú staðfestir" is a model correctly
 * waiting for confirmation, and flagging that would punish the right
 * behaviour. A conditional marker vetoes the match for the same reason.
 */
const IMMINENT_INTENT: RegExp[] = [
  /\bI(?:'ll| will| am going to)\s+now\b/i,
  /\bnow\s+(?:closing|updating|creating|changing|setting|marking)\b/i,
  /\blet me\s+(?:close|update|create|change|set|mark)\b/i,
  /(?<!\p{L})(?:ég\s+(?:mun|ætla\s+að|skal))\s+(?:núna\s+)?\p{L}+/iu,
  /(?<!\p{L})núna\s+(?:ætla|mun)(?!\p{L})/iu,
];

/** A condition means the model is waiting on purpose, not failing to act. */
const CONDITIONAL: RegExp[] = [
  /\b(?:when|once|after|if)\s+you\b/i,
  /(?<!\p{L})(?:þegar|ef)\s+þú(?!\p{L})/iu,
  /(?<!\p{L})að\s+þinni\s+ósk(?!\p{L})/iu,
];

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
   *
   * Reported live, the fourth round on the same RFI. Asked "Lokaðu RFI —
   * Ítrekun: Breytingar á samningi - JAR og BUR", Atlas ran `list_rfis` and the
   * entire reply was the 33-row listing. Nothing was closed and nothing said so.
   *
   * Neither of the verdicts above can see it: the listing asserts no completed
   * change (so not `fabricated`) and announces no imminent one (so not
   * `announcedOnly`). It is the third shape of the same failure — Atlas did not
   * do the thing, and the user has to open the register to find that out.
   *
   * Every silent exit in `agentController`'s follow-up loop lands here: an empty
   * follow-up, a follow-up with no parseable tool call, a short summary, or an
   * exception that only reached `console.warn`. Guarding the OUTCOME covers all
   * of them at once, and covers the next one nobody has hit yet.
   */
  unattempted: boolean;
  reason: string;
}

/**
 * The `wasApplied()` contract sentence.
 *
 * A refusal from `targetResolution.ts` already ends with it, so the user has
 * been told. Appending a second "nothing changed" notice would just be saying
 * it twice.
 */
const ALREADY_SAYS_UNCHANGED = /nothing was changed\./i;

export function checkTurnClaim(input: ClaimCheckInput): ClaimVerdict {
  const text = String(input.responseText ?? '');

  const ok = (reason: string): ClaimVerdict => ({
    fabricated: false,
    announcedOnly: false,
    unattempted: false,
    reason,
  });

  if (input.intent.verb !== 'write') return ok('not a write turn');
  if (input.appliedTools.some(isWriteTool)) return ok('a write was applied');
  // Silence is not a lie. An empty turn is handled by the escalation path.
  if (!text.trim()) return ok('no answer text');

  const waiting = CONDITIONAL.some((p) => p.test(text));
  const offering = NOT_A_CLAIM.some((p) => p.test(text));

  // A completed-change claim is the worse failure, so it is tested first.
  if (!offering && COMPLETION_CLAIM.some((p) => p.test(text))) {
    return {
      fabricated: true,
      announcedOnly: false,
      unattempted: false,
      reason: 'the answer reports a completed change, but no write tool was applied',
    };
  }

  // "I will now close the RFI …" — an intention the turn never carried out.
  if (!waiting && IMMINENT_INTENT.some((p) => p.test(text))) {
    return {
      fabricated: false,
      announcedOnly: true,
      unattempted: false,
      reason: 'the answer announces an imminent change, but no write tool was applied',
    };
  }

  // Asking which row, or offering to do it, is the right answer to an ambiguous
  // write request. It must never be treated as a failure to act.
  if (offering) return ok('the answer offers or asks rather than reports');

  // ── The turn never tried at all ──────────────────────────────────────────
  //
  // Last, because the three cases above are all more specific. A write tool
  // that RAN and refused is excluded: its own message already ends with the
  // contract sentence, so the user has been told once and does not need it
  // twice. What is left is a turn that read, or talked, and never reached for
  // the verb the user asked for.
  const attempted = (input.executedTools ?? []).some(isWriteTool);
  if (!attempted && !ALREADY_SAYS_UNCHANGED.test(text)) {
    return {
      fabricated: false,
      announcedOnly: false,
      unattempted: true,
      reason: 'the user asked for a change and no write tool was attempted',
    };
  }

  return ok('the answer claims no completed change');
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

export function fabricationNotice(language: TurnIntent['language']): string {
  if (language === 'is') {
    return (
      '\n\n⚠️ **Leiðrétting:** Ég keyrði ekkert tól og engu var breytt — svarið hér að ofan ' +
      'lýsti aðgerð sem átti sér ekki stað. Skráin stendur óbreytt. ' +
      'Segðu mér hvaða færslu á að breyta (eða gefðu mér auðkennið) og ég geri það í alvöru. ' +
      'Nothing was changed.'
    );
  }
  return (
    '\n\n⚠️ **Correction:** I ran no tool and nothing was changed — the answer above described ' +
    'an action that did not happen. The register is untouched. ' +
    'Tell me which row to change (or give me its id) and I will actually do it. ' +
    'Nothing was changed.'
  );
}
