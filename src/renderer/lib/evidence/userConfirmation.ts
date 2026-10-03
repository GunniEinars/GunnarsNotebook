/**
 * STAGE 5 — USER CONFIRMATION IN THE CURRENT TURN.
 *
 * "All four V02 openings are new." is a confirmation the USER stated. Stage 5
 * represents it in the CURRENT turn as `conversation` / `user_confirmation` /
 * `confirmed`, marked `[user-confirmed]`, and manifest-INELIGIBLE — it is not
 * persisted as a new truth/fact row. Durability requires an existing explicit
 * write path (a note, a task, an artifact update), which is Stage 6's concern.
 *
 * This is deliberately a narrow, deterministic predicate: a declarative
 * sentence that asserts a state of affairs, NOT a question and NOT an
 * instruction. A question ("Er V02 eldherbergi?") is never a confirmation.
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

export const USER_CONFIRMATION_MIN_CHARS = 10;
export const USER_CONFIRMATION_MAX_CHARS = 400;

/**
 * The first declarative confirmation sentence in the message, or `null`.
 * A sentence ending in `?` is skipped; a bare imperative with no assertion
 * does not match any pattern.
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
    if (CONFIRMATION_PATTERNS.some((re) => re.test(flat))) {
      return flat.length > USER_CONFIRMATION_MAX_CHARS
        ? `${flat.slice(0, USER_CONFIRMATION_MAX_CHARS - 1)}…`
        : flat;
    }
  }
  return null;
}
