/**
 * The deterministic page-quality policy (Phase 3.77 §5, §17, §18).
 *
 * Rust reports raw parser statistics per page; this module owns the
 * THRESHOLDS. No LLM, no scores, no probabilities — a page is classified by
 * rules that are stated here and asserted just-below / at / just-above in
 * `visionPageQuality.test.ts`.
 *
 * The four signals exist because each is a real failure shape:
 *  - too little text        → a page whose content is a scan
 *  - low alphabetic density → a text layer of symbols (corrupt/encoding loss)
 *  - replacement/control characters → the parser met bytes it could not map
 *  - no word structure      → a `/Encoding` loss whose codes decode into
 *                             plausible LETTERS with no spaces. 3.77.1: this
 *                             signal (`maxTokenLen`, §5 of the contract) was
 *                             missing, and it is the only one that sees that
 *                             page — its alphabetic ratio is ~1.0, it has no
 *                             replacement and no control characters, so every
 *                             other rule passed it as clean and it never
 *                             reached visual fallback. Measured on the real
 *                             shapes: a no-space CID run scores ratio 0.97 and
 *                             one 97-character token; a repeated-glyph run
 *                             scores ratio 1.0 and one 58-character token.
 */

import { VISUAL_LIMITS } from './types';
import type { PageAssessment, PageQualityState, PageStatWire } from './types';

export const QUALITY_THRESHOLDS = {
  /** A page with fewer characters than this cannot be complete content. */
  minGoodChars: 24,
  /** Below this share of alphabetic characters the text cannot be prose. */
  minAlphaRatio: 0.35,
  /** Any U+FFFD replacement character means the parser lost characters. */
  maxReplacementChars: 0,
  /** Any control character in the text means the layer is broken. */
  maxControlChars: 0,
  /**
   * The longest token a page may carry before it is read as having no word
   * structure — but only together with `maxTokenShareOfPage`, because a long
   * token on its own is ordinary: a URL in a footer, an email address or a
   * drawing path can reach 55 characters on a perfectly good page. Measured
   * against real shapes: the longest token on an Icelandic prose page is 16, on
   * a magnskrá row 12, in a drawing title block 10; a corrupt no-space layer
   * produces ONE token of 60-3,000 characters that IS the page.
   */
  maxTokenLen: 48,
  /**
   * …and that token must be at least this share of the page's characters. That
   * is what makes the signal specific: a footer URL is 3% of a page, a
   * structureless text layer is nearly all of it.
   */
  maxTokenShareOfPage: 0.5,
} as const;

/**
 * Classify ONE page from its stats.
 *
 * A page Rust did not report (beyond the native walk limit) or reported as
 * `empty`/`failed` NEEDS visual reading: absence of text is not evidence that a
 * page has none. Text that exists but fails a signal is `native_suspicious` —
 * the degraded text is kept and the page is ALSO read visually, so the two
 * versions can be compared rather than one silently replacing the other.
 */
export function classifyPageStat(stat: PageStatWire | undefined): PageQualityState {
  if (!stat) return 'visual_required';
  if (stat.status === 'empty' || stat.status === 'failed') return 'visual_required';
  const chars = Math.max(0, Number(stat.textChars) || 0);
  if (chars < QUALITY_THRESHOLDS.minGoodChars) return 'native_suspicious';
  const alphaRatio = chars > 0 ? (Number(stat.alphaChars) || 0) / chars : 0;
  if (alphaRatio < QUALITY_THRESHOLDS.minAlphaRatio) return 'native_suspicious';
  if ((Number(stat.replacementChars) || 0) > QUALITY_THRESHOLDS.maxReplacementChars) return 'native_suspicious';
  if ((Number(stat.controlChars) || 0) > QUALITY_THRESHOLDS.maxControlChars) return 'native_suspicious';
  // No word structure: one token that IS the page. Absent on an older result
  // shape, and absence is "no signal", never a failure.
  const maxToken = Number(stat.maxTokenLen);
  if (
    Number.isFinite(maxToken) &&
    maxToken >= QUALITY_THRESHOLDS.maxTokenLen &&
    maxToken / chars >= QUALITY_THRESHOLDS.maxTokenShareOfPage
  ) {
    return 'native_suspicious';
  }
  return 'native_good';
}

/**
 * Assess every page of a source, 1-based and in document order. Pages with no
 * stat entry are `visual_required` (never walked), which is what makes a PDF
 * beyond the native page cap fall back honestly instead of reading as empty.
 */
export function assessPages(stats: PageStatWire[] | undefined, pageCount: number): PageAssessment[] {
  const byPage = new Map<number, PageStatWire>();
  for (const stat of stats ?? []) {
    if (stat && Number.isFinite(Number(stat.pageNumber))) byPage.set(Number(stat.pageNumber), stat);
  }
  const total = Math.max(0, Math.floor(Number(pageCount) || 0));
  const out: PageAssessment[] = [];
  for (let page = 1; page <= total; page += 1) {
    out.push({ pageNumber: page, quality: classifyPageStat(byPage.get(page)) });
  }
  return out;
}

/** Pages whose content cannot be relied on without a visual read. */
export function requiredPages(assessments: PageAssessment[]): number[] {
  return assessments
    .filter((p) => p.quality === 'visual_required' || p.quality === 'native_suspicious')
    .map((p) => p.pageNumber);
}

/**
 * The pages a visual pass should read, in order, under the operation budget.
 * Required pages always come first; explicit visual intent adds otherwise-good
 * pages only while the whole document fits the pass limit (§76: a good page
 * with a diagram is read when the user asks to see it).
 */
export function pagesToRead(
  assessments: PageAssessment[],
  explicitVisualIntent: boolean,
  maxPages: number
): number[] {
  const required = requiredPages(assessments);
  const chosen = new Set(required.slice(0, maxPages));
  if (explicitVisualIntent && assessments.length <= maxPages) {
    for (const page of assessments) {
      if (chosen.size >= maxPages) break;
      chosen.add(page.pageNumber);
    }
  } else if (explicitVisualIntent && required.length === 0) {
    // A large, fully-native document with an explicit visual request: the app
    // cannot know WHICH page holds the diagram, so it inspects the first
    // bounded pages and says what it did (§110 tone; never silent).
    for (const page of assessments.slice(0, Math.min(maxPages, VISUAL_LIMITS.intentPageLimit))) {
      chosen.add(page.pageNumber);
    }
  }
  return [...chosen].sort((a, b) => a - b);
}
