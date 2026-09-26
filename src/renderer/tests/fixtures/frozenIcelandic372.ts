/**
 * FROZEN 3.72.1 SEMANTICS — the baseline rules, copied verbatim, so Phase 3B's
 * corpus tests can prove non-vacuity: every case the phase fixes MUST fail
 * against this copy, and every negative the phase keeps must not have been
 * satisfied by accident.
 *
 * This is the repository's own pattern for exactly this job — see
 * `legacyContextBuilder371.ts`. It is a TEST fixture: it must never be imported
 * by production code, and it must never be "improved" to match the new rules,
 * because its only value is being the old behaviour.
 *
 * Frozen here: the hedge marker list of `communications/findings.ts` at
 * 3.72.1 (substring, case-insensitive), and the five-character stem + generic
 * compound window of `communications/candidateRanking.ts` at 3.72.1. The
 * tokenizer (`contentTokens`) and the stopword list are deliberately NOT copied:
 * Phase 3B does not change them, so the fixture imports the one production
 * implementation of "what counts as a word" rather than becoming a third copy.
 */

import { contentTokens } from '../../lib/communications/candidateRanking';

// ── Frozen hedging classifier (3.72.1) ───────────────────────────────────────

const FROZEN_HEDGE_MARKERS: readonly string[] = [
  // Icelandic
  'stefn',
  'ætla',
  'likleg',
  'líkleg',
  'ætti',
  'kann að',
  'kannski',
  'vonan',
  'að því gefnu',
  'gefn',
  'ef allt gengur',
  'ræðst af',
  'bíð',
  'óviss',
  'virðist',
  'hugsan',
  'mögulega',
  'kannski',
  'timabund',
  'hafi verið',
  'var að',
  // English
  'expect',
  'hope',
  'aim',
  'intend',
  'probably',
  'possibly',
  'perhaps',
  'maybe',
  'should be',
  'might',
  'may ',
  'could',
  'tentative',
  'provisional',
  'subject to',
  'pending',
  'assuming',
  'if all goes',
  'we believe',
  'as far as',
  'not yet',
  'still waiting',
  'to be confirmed',
  'tbc',
  'tbd',
  'unsure',
];

export function frozenContainsHedging372(text: string): boolean {
  const haystack = String(text ?? '').toLowerCase();
  if (!haystack) return false;
  return FROZEN_HEDGE_MARKERS.some((marker) => haystack.includes(marker));
}

// ── Frozen token matcher (3.72.1) ────────────────────────────────────────────

const FROZEN_STEMMER_CHARS = 5;
const FROZEN_COMPOUND_MIN_SHORT = 5;
const FROZEN_COMPOUND_MIN_LONG = 8;

function frozenStem(token: string): string {
  return token.length > FROZEN_STEMMER_CHARS ? token.slice(0, FROZEN_STEMMER_CHARS) : token;
}

export interface FrozenTextMatcher {
  tokens: Set<string>;
  stems: Set<string>;
  joinPieces: Set<string>;
}

export function frozenBuildMatcher372(text: string): FrozenTextMatcher {
  const tokens = new Set(contentTokens(text));
  const stems = new Set([...tokens].map(frozenStem));
  const joinPieces = new Set<string>();
  for (const token of tokens) {
    if (token.length < FROZEN_COMPOUND_MIN_LONG) continue;
    for (let i = 1; i + FROZEN_STEMMER_CHARS <= token.length; i++) {
      joinPieces.add(token.slice(i, i + FROZEN_STEMMER_CHARS));
    }
  }
  return { tokens, stems, joinPieces };
}

export function frozenTokenMatchKind372(
  matcher: FrozenTextMatcher,
  token: string
): 'exact' | 'stem' | 'compound' | null {
  if (!token) return null;
  if (matcher.tokens.has(token)) return 'exact';
  if (matcher.stems.has(frozenStem(token))) return 'stem';
  if (token.length >= FROZEN_COMPOUND_MIN_SHORT && matcher.joinPieces.has(token.slice(0, FROZEN_STEMMER_CHARS))) {
    return 'compound';
  }
  if (token.length >= FROZEN_COMPOUND_MIN_LONG) {
    for (let i = 1; i + FROZEN_STEMMER_CHARS <= token.length; i++) {
      if (matcher.stems.has(token.slice(i, i + FROZEN_STEMMER_CHARS))) return 'compound';
    }
  }
  return null;
}

/** The frozen matches for a probe, in probe-token order. */
export function frozenMatchedKinds372(
  matcherText: string,
  probe: string
): Array<{ token: string; kind: 'exact' | 'stem' | 'compound' }> {
  const matcher = frozenBuildMatcher372(matcherText);
  const out: Array<{ token: string; kind: 'exact' | 'stem' | 'compound' }> = [];
  const seen = new Set<string>();
  for (const token of contentTokens(probe)) {
    if (seen.has(token)) continue;
    const kind = frozenTokenMatchKind372(matcher, token);
    if (!kind) continue;
    seen.add(token);
    out.push({ token, kind });
  }
  return out;
}
