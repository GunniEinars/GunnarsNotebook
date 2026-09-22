/**
 * Getting a JSON object out of a model reply.
 *
 * Models wrap JSON in fences, prefix it with "Here is the analysis:", or both. Two
 * bounded-inference Skills had grown their own private copy of this tolerance
 * (`projectPulse.ts` as a Skill and `rfiImpactReview.ts`), and Live Communications
 * Intelligence would have been the third — which is exactly the point at which a
 * copy stops being a convenience and becomes three rules that can disagree about
 * what a model is allowed to get away with.
 *
 * Deliberately tolerant, deliberately dumb: it tries the raw text, a fenced block,
 * and the outermost `{...}` slice, in that order. It NEVER repairs, re-quotes or
 * guesses at malformed JSON — the caller's schema validation is what decides
 * whether the reply is usable, and a mangled reply must fail validation rather
 * than be silently patched into shape.
 */
export function extractJsonObject(text: string): unknown | null {
  const trimmed = (text || '').trim();
  const attempts = [trimmed];
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) attempts.push(fenced[1].trim());
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first !== -1 && last > first) attempts.push(trimmed.slice(first, last + 1));
  for (const candidate of attempts) {
    try {
      return JSON.parse(candidate);
    } catch {
      // next
    }
  }
  return null;
}
