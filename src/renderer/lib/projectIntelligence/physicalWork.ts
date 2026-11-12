/**
 * Physical-work claim detection — the ONE place a sentence is judged to assert
 * that on-site work has begun.
 *
 * A task's `status` and a future due date describe a REGISTER, not a site. The
 * live G9 answer said demolition "er hafið" because two tasks were `in progress`
 * with December due dates; no read source stated a physical start. This module
 * is deliberately narrow: it recognises positive past/perfect assertions only.
 * Future ("hefst", "mun hefjast") and negated ("hefur ekki hafist",
 * "óstaðfest") forms are excluded, so cautious wording is not punished.
 *
 * It is used by the analysis validator (to withhold an unsupported claim) and by
 * the gather (to state whether any READ source confirms execution).
 */

const PHYSICAL_WORK_TERM =
  /(?:niðurrif|nidurrif|framkvæmd|framkvaemd|vegg|steyp|bygging|jarðvinn|jardvinn|rif\b|demolition|construction|on[\s-]?site|physical\s+work)/iu;

const PHYSICAL_START_ASSERT =
  /(?:(?:er|eru|hefur|hafa|var|voru|sé|séu)\s+(?:nú\s+)?(?:verið\s+)?(?:hafið|hafin|hafinn|hafnar|hafist|hófst|hófust|byrjað|byrjuð|byrjaðar)|(?:has|have|is|are|was|were|been)\s+(?:now\s+)?(?:begun|started|underway|commenced|completed))/giu;

const FUTURE_OR_NEGATED =
  /(?:ekki|óstaðfest|ostadfest|engar|engin|ekkert|aldrei|áður\s+en|adur\s+en|fyrir|no\b|not\b|never\b|unconfirmed|unknown|before\b|will\b|expected\b|planned\b|hefst|hefjast|mun\b)/iu;

/** True when the text names demolition/construction/physical work at all. */
export function mentionsPhysicalWork(text: string): boolean {
  return PHYSICAL_WORK_TERM.test(String(text ?? ''));
}

/** True when the text positively asserts that physical work has started. */
export function claimsPhysicalExecutionStarted(text: string): boolean {
  const value = String(text ?? '');
  PHYSICAL_START_ASSERT.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PHYSICAL_START_ASSERT.exec(value))) {
    const start = Math.max(0, match.index - 60);
    const end = Math.min(value.length, match.index + match[0].length + 60);
    const window = value.slice(start, end);
    if (PHYSICAL_WORK_TERM.test(window) && !FUTURE_OR_NEGATED.test(window)) return true;
    // Defensive: a zero-length match would otherwise spin forever. The regex
    // is global, so a real match advances lastIndex by itself.
    if (match.index === PHYSICAL_START_ASSERT.lastIndex) PHYSICAL_START_ASSERT.lastIndex += 1;
  }
  return false;
}
