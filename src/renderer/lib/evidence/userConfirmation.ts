/**
 * STAGE 5 — USER CONFIRMATION IN THE CURRENT TURN.
 *
 * "All four V02 openings are new." is a confirmation the USER stated. Stage 5
 * represents it in the CURRENT turn as `conversation` / `user_confirmation` /
 * `confirmed`, marked `[user-confirmed]`, and manifest-INELIGIBLE — it is not
 * persisted as a new truth/fact row. Durability requires an existing explicit
 * write path (a note, a task, an artifact update), which is Stage 6's concern.
 *
 * The predicate is deliberately narrow and FAILS CLOSED (blocker B2): a clause
 * becomes a confirmation only when the user's OWN utterance deterministically
 * asserts the proposition. A conditional, hypothetical, reported/attributed,
 * negated, hedged or interrogative clause is refused — a false negative is
 * always preferable to a false confirmed fact on a contractual register.
 *
 * The guards are bounded and deterministic. This is NOT a semantic parser: it
 * is a small set of lexical blockers wrapped around the existing confirmation
 * patterns, covering the English and Icelandic forms Atlas already serves.
 */

/** Sentences are split on terminal punctuation; a question is never a claim. */
const SENTENCE = /[^.?!\n]+[.?!]?/gu;

const CONFIRMATION_PATTERNS: RegExp[] = [
  // English: "X is/are new|confirmed|approved|installed|completed|finished|added|removed".
  /\b(?:is|are|was|were|has|have|had|been|got)\s+(?:new|confirmed|approved|installed|completed|finished|done|built|added|removed|replaced)\b/iu,
  /\ball\b[^.?!]{0,60}\b(?:are|is|were|was)\s+(?:new|confirmed|approved|installed|completed|finished|done)\b/iu,
  // Icelandic: "eru/er ... ný/staðfest/samþykkt/uppsett/frágengið/búið" and the
  // "allar/allir/öll" quantifier form. Icelandic forms its predicate with the
  // verb first, so both orders are matched.
  /\b(?:eru|er|var|voru)\b[^.?!]{0,60}\b(?:n[ýy]|n[ýy]jar|n[ýy]ir|n[ýy]tt|staðfest|staðfestar|staðfestir|samþykkt|samþykktar|uppsett|uppsettar|frágengið|frágengin|frágenginn|búið|klárað)\b/iu,
  /\b(?:allar|allir|öll|allt)\b[^.?!]{0,60}\b(?:n[ýy]|n[ýy]jar|n[ýy]ir|n[ýy]tt|staðfest|samþykkt)\b/iu,
];

/**
 * BLOCKER B2 — a clause containing any of these is not the user asserting the
 * proposition, whatever the confirmation pattern inside it matched. If a
 * blocked sentence is followed by a genuinely explicit one, the explicit one is
 * still found: the loop moves on rather than refusing the whole message.
 */
const CONTEXT_BLOCKERS: RegExp[] = [
  // Conditional / hypothetical.
  /\b(?:if|unless|whether|ef|nema)\b/iu,
  // Reported / attributed to another speaker or source.
  /\b(?:according\s+to|says?|said|told|reports?|reported)\b/iu,
  /\b(?:samkvæmt|segir|sagði|sögðu|telur|töldu)\b/iu,
  // Negation.
  /\b(?:not|never|cannot|can't|couldn't|didn't|doesn't|don't|isn't|aren't|wasn't|weren't)\b/iu,
  /\b(?:ekki|aldrei|hvorki)\b/iu,
  // Uncertainty / hedging / opinion.
  /\b(?:might|may|maybe|perhaps|possibly|probably|likely|seems?|apparently|assume|assuming|i\s+think|we\s+think|i\s+believe|we\s+believe)\b/iu,
  /\b(?:kannski|mögulega|hugsanlega|held|virðist|tel\s+ég)\b/iu,
];

/**
 * A yes/no question puts the finite verb FIRST ("Are all four … new?",
 * "Eru allar … nýjar?"). Terminal `?` already excludes the marked form; this
 * catches the unmarked one so an interrogative is never a claim.
 */
const INTERROGATIVE_ORDER =
  /^\s*(?:are|is|was|were|do|does|did|have|has|can|could|should|would|will|er|eru|var|voru)\b/iu;

export const USER_CONFIRMATION_MIN_CHARS = 10;
export const USER_CONFIRMATION_MAX_CHARS = 400;

/**
 * The first sentence the user deterministically asserts, or `null`.
 * A sentence ending in `?`, opening in question order, or carrying any
 * conditional/reported/negated/hedged blocker is skipped; a bare imperative
 * with no assertion does not match any confirmation pattern.
 */
export function extractUserConfirmation(message: string): string | null {
  const text = String(message ?? '').trim();
  if (!text) return null;
  for (const match of text.matchAll(SENTENCE)) {
    const raw = match[0];
    const sentence = raw.replace(/\s+/gu, ' ').trim();
    if (!sentence || sentence.endsWith('?')) continue;
    const flat = sentence.replace(/[.?!]+$/u, '').trim();
    if (flat.length < USER_CONFIRMATION_MIN_CHARS) continue;
    if (INTERROGATIVE_ORDER.test(flat)) continue;
    if (CONTEXT_BLOCKERS.some((re) => re.test(flat))) continue;
    if (CONFIRMATION_PATTERNS.some((re) => re.test(flat))) {
      return flat.length > USER_CONFIRMATION_MAX_CHARS
        ? `${flat.slice(0, USER_CONFIRMATION_MAX_CHARS - 1)}…`
        : flat;
    }
  }
  return null;
}
