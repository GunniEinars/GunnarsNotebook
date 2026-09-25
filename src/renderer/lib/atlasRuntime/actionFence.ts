/**
 * The text-action fence the chat stream hides from the user.
 *
 * Models dispatch writes as a fenced ```action block after (or instead of) a
 * sentence of prose. The stream shows the prose and never the block — but it
 * arrives in chunks, and a chunk boundary can fall INSIDE the marker. The old
 * filter only withheld a partial marker at the very start of the reply, so
 * "Marking that done.\n```actio" reached the screen whenever prose came first
 * (found by the 3.67.1 native harness, in the refusal replies).
 *
 * Pure: the caller owns the state (what is withheld) and passes it back in.
 */

export const ACTION_FENCE = '```action';

/**
 * Split not-yet-shown text into what can be shown now and what must be withheld.
 *
 * `pending` is everything received since the last thing shown (the previous
 * withheld tail plus the new chunk).
 *
 *   • a complete fence → show the prose before it; `fenced` is true and the
 *     caller stops showing anything for the rest of the turn;
 *   • a trailing PARTIAL fence (any suffix that is a prefix of the marker) →
 *     withhold exactly that suffix, show the rest;
 *   • otherwise → show everything.
 */
export function splitAtActionFence(pending: string, fence: string = ACTION_FENCE): {
  show: string;
  held: string;
  fenced: boolean;
} {
  const at = pending.indexOf(fence);
  if (at >= 0) return { show: pending.slice(0, at), held: '', fenced: true };
  for (let k = Math.min(fence.length - 1, pending.length); k > 0; k--) {
    if (fence.startsWith(pending.slice(-k))) {
      return { show: pending.slice(0, pending.length - k), held: pending.slice(-k), fenced: false };
    }
  }
  return { show: pending, held: '', fenced: false };
}

/**
 * Repair ONLY the bracket structure of an action block that failed to parse.
 *
 * Live (Gemini 3.1 Flash-Lite), an edit arrived as
 * `{"tool":…,"args":{…,"ops":[{…}]}]}}` — one stray `]` and one extra `}` —
 * and the whole turn ended with "Action could not be completed". A closer that
 * closes nothing open is dropped; closers still owed at the end are appended.
 * String contents are never touched and nothing is invented: the repaired call
 * still goes through every validation a well-formed one does.
 *
 * Returns the repaired text, or null when there was nothing to repair or the
 * problem is not structural (an unterminated string).
 */
export function balanceJsonBrackets(text: string): string | null {
  const out: string[] = [];
  const owed: string[] = [];
  let inString = false;
  let escaped = false;
  let changed = false;
  for (const ch of text) {
    if (inString) {
      out.push(ch);
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out.push(ch);
    } else if (ch === '{' || ch === '[') {
      owed.push(ch === '{' ? '}' : ']');
      out.push(ch);
    } else if (ch === '}' || ch === ']') {
      if (owed.length > 0 && owed[owed.length - 1] === ch) {
        owed.pop();
        out.push(ch);
      } else {
        changed = true;
      }
    } else {
      out.push(ch);
    }
  }
  if (inString) return null;
  if (owed.length > 0) {
    changed = true;
    while (owed.length > 0) out.push(owed.pop() as string);
  }
  return changed ? out.join('') : null;
}
