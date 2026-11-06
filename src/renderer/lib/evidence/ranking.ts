/**
 * RANKING — which candidates, in what order, for this request and this work
 * product.
 *
 * Pure, deterministic, explainable. Every candidate's score is a sum of named
 * reasons, and nothing here calls a model (§37): retrieval is the application's
 * job, and an extra inference hop would add latency, cost and nondeterminism to
 * a question a regular expression can answer.
 *
 * The signals, strongest first:
 *
 *   1. **Explicit target** — the user NAMED this row ("RFI-031", or the title
 *      typed out). It is rendered first regardless of score: five newer sources
 *      must not bury the one thing the request is about.
 *   2. **Anchored relatedness** — this candidate is about an explicit target:
 *      a real `entity_links` edge, a validated communication finding naming it,
 *      thread memory, or its own text sharing distinctive wording with the
 *      TARGET's text rather than with the request. This is the semantic
 *      grounding half: "Farðu yfir RFI-031" must reach the email about the lift
 *      pit even though the message never says `lyftugryfja`.
 *   3. **Semantic relevance to the request** — shared content tokens weighted
 *      by how rare they are in this project's candidate set (the
 *      `candidateRanking` rule): "seinkun" says something, "verkefni" says
 *      nothing.
 *   4. **Materiality** — the row's own facts: risk score, an RFI awaiting a
 *      response, an overdue date. Never a model judgement, never rendered as a
 *      number the user sees.
 *   5. **State** — open work outranks finished work.
 *   6. **Recency** — a bounded bonus, scaled by the profile, never the answer.
 *      A three-week-old unanswered structural RFI outranks yesterday's
 *      completed errand.
 *
 * Ties break on the profile's type order and then on id, so the same request
 * always produces the same bundle — which is what makes debugging possible and
 * provenance checkable.
 */

import { buildTextMatcher, matchedTokens, matchedTokenKinds, contentTokens } from '../communications/candidateRanking';
import type { TextMatcher } from '../communications/candidateRanking';
import { profileOf, orderedTypes } from './profiles';
import type {
  Currentness,
  EvidenceCandidate,
  EvidenceProfile,
  EvidenceProfileId,
  EvidenceQuery,
  EvidenceSourceType,
} from './types';

export interface RankedEvidence extends EvidenceCandidate {
  score: number;
  /** Why it was offered, in the order the signals fired. */
  reasons: string[];
  tier: 'explicit' | 'related' | 'background';
  /** True when the candidate relates to an explicit target. */
  anchorRelated: boolean;
}

/** Weights, as named constants so a test can assert a signal rather than a sum. */
export const EVIDENCE_WEIGHTS = {
  explicitTarget: 1000,
  /** A real edge / a validated finding naming the anchor. */
  anchorEdge: 120,
  /** Per distinctive token shared with the anchor's own text. */
  anchorToken: 30,
  anchorTokenCap: 90,
  /** Per distinctive token shared with the request. */
  requestTokenDistinctive: 14,
  /** Per ordinary token shared with the request. */
  requestTokenCommon: 4,
  /**
   * Phase 4: evidence from a file the user explicitly asked Atlas to read.
   * An attachment material exists ONLY because the user asked for that file in
   * this conversation, so its chunks are must-consider (Phase 4 §76) — strong,
   * but far below an explicit canonical target, and it can never bury the
   * named row's own evidence.
   */
  attachmentRequested: 45,
  /**
   * A saved project DECISION is primary evidence for a status/brief/report,
   * not a recency-ranked note. Without this an OLD decision lost its place to a
   * newer ordinary note whenever the note type had no reserved minimum — the
   * decision was then absent from the report that exists to record it.
   */
  recordedDecision: 90,
  /** Open/unresolved evidence, when the profile asks for it. */
  openBoost: 6,
  /** Recency bonus ceiling before the profile multiplier. */
  recencyCeiling: 20,
  /** `weekly_report` extra for a row changed inside the change window. */
  changeWindowBonus: 30,
} as const;

/**
 * STAGE 5 / B1 — a bounded CURRENTNESS preference for the final tie-break.
 *
 * Currentness is deliberately NOT a score: it never overrides an explicit
 * target or a materially higher-relevance row. It only decides between
 * otherwise equal candidates of the same type, so a known-current source
 * cannot lose its place to a superseded one merely because the superseded id
 * sorts first (`unknown` sits between them; unknown never means current).
 */
const CURRENTNESS_PREFERENCE: Record<Currentness, number> = {
  current: 0,
  unknown: 1,
  superseded: 2,
};

function currentnessPreference(candidate: RankedEvidence): number {
  return candidate.currentness ? CURRENTNESS_PREFERENCE[candidate.currentness] ?? 1 : 1;
}

function isDistinctiveFactory(candidates: EvidenceCandidate[]) {
  // Document frequency over THIS project's candidate set — computed fresh, no
  // corpus to maintain. A token in a quarter of the rows or fewer is what a
  // request is really about.
  const df = new Map<string, number>();
  for (const candidate of candidates) {
    const seen = new Set(contentTokens(`${candidate.title} ${candidate.text}`));
    for (const token of seen) df.set(token, (df.get(token) ?? 0) + 1);
  }
  const total = candidates.length;
  return (token: string) => {
    const count = df.get(token) ?? 0;
    return count > 0 && count <= Math.max(1, Math.floor(total * 0.25));
  };
}

/**
 * The prompt-facing name of a candidate — the label the reasons, the rendered
 * lines, the PERSISTED manifest entry and the diagnostics line all use.
 *
 * Whitespace is collapsed and the label is bounded for the same reason
 * `selection.label` does it: a title is untrusted text, and this one reaches a
 * stored `source_manifest` row as well as the bundle, so a newline in it would
 * forge structure in two places at once.
 */
export function candidateLabel(candidate: Pick<EvidenceCandidate, 'reference' | 'title'>): string {
  const flat = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim();
  const reference = flat(candidate.reference);
  const title = flat(candidate.title);
  const full = reference && title && reference !== title ? `${reference} — ${title}` : reference || title;
  if (!full) return '(untitled)';
  return full.length > 200 ? `${full.slice(0, 199)}…` : full;
}

function recencyBonus(
  candidate: EvidenceCandidate,
  profile: EvidenceProfile,
  now: number
): { bonus: number; reason: string | null } {
  const at = Number(candidate.updatedAt ?? candidate.timestamp ?? 0);
  if (!at || at <= 0 || at > now + 60_000) return { bonus: 0, reason: null };
  const age = now - at;
  if (profile.changeWindowMs && age <= profile.changeWindowMs) {
    return {
      bonus:
        EVIDENCE_WEIGHTS.changeWindowBonus +
        Math.round(EVIDENCE_WEIGHTS.recencyCeiling * profile.recencyWeight),
      reason: 'changed within the reporting window',
    };
  }
  const window = profile.recencyWindowMs || 30 * 86_400_000;
  if (age > window) return { bonus: 0, reason: null };
  const closeness = 1 - age / window;
  const bonus = Math.round(EVIDENCE_WEIGHTS.recencyCeiling * profile.recencyWeight * closeness);
  return { bonus, reason: null };
}

/**
 * Rank the project's candidates for one turn.
 *
 * `explicitTargets` are rows the app already resolved and scoped; a target id
 * present here is authoritative for MUST-INCLUDE, and its own candidate text
 * (when the row was collected) becomes the anchor the related-evidence pass
 * matches against.
 */
export function rankEvidence(
  candidates: EvidenceCandidate[],
  query: EvidenceQuery,
  profile: EvidenceProfile
): RankedEvidence[] {
  if (candidates.length === 0) return [];

  const explicitIds = new Set(query.explicitTargets.map((t) => t.entityId));
  const referenceOf = new Map(query.explicitTargets.map((t) => [t.entityId, t.reference ?? t.label ?? '']));
  const isDistinctive = isDistinctiveFactory(candidates);

  // The anchor matcher: the text of every explicitly named row (plus whatever
  // the preflight knew about it when the row itself was not collected).
  const anchorText = query.explicitTargets
    .map((target) => {
      const own = candidates.find((c) => c.id === target.entityId);
      return [
        target.reference ?? '',
        target.label ?? '',
        own?.title ?? '',
        own?.reference ?? '',
        own?.text ?? '',
      ].join(' ');
    })
    .join(' ');
  const anchorMatcher: TextMatcher | null = anchorText.trim() ? buildTextMatcher(anchorText) : null;

  const requestMatcher = query.requestText.trim() ? buildTextMatcher(query.requestText) : null;

  const typeOrder = orderedTypes(profile);
  const typeIndex = new Map(typeOrder.map((t, i) => [t, i]));
  const typeRank = (t: EvidenceSourceType) => typeIndex.get(t) ?? typeOrder.length;

  const requestedIds = new Set<string>();

  const scored: RankedEvidence[] = candidates.map((candidate) => {
    const policy = profile.types[candidate.sourceType];
    const weightScale = (policy?.weight ?? 6) / 8;
    const reasons: string[] = [];
    let score = 0;
    let anchorRelated = false;

    // ── 1. The row the user named ──────────────────────────────────────────
    const explicitlyNamed = explicitIds.has(candidate.id);
    if (explicitlyNamed) {
      score += EVIDENCE_WEIGHTS.explicitTarget;
      reasons.push('named in the request');
      requestedIds.add(candidate.id);
    }

    // ── 1b. The file the request asked Atlas to read ───────────────────────
    if (candidate.sourceType === 'attachment') {
      score += EVIDENCE_WEIGHTS.attachmentRequested;
      reasons.push('from the file the request asked to read');
    }

    // ── 1c. A recorded project DECISION ────────────────────────────────────
    //
    // A decision is a saved project NOTE (`projectNotes.ts`). For a status,
    // brief or report it is primary evidence, so it is admissible on its own
    // and outranks the recency bonus an ordinary note may carry — an OLD
    // decision must not disappear from the report that exists to record it.
    // The flag is the candidate's own trusted classification, never a guess
    // from its text; an ordinary note gets neither the score nor the reason.
    if (candidate.sourceType === 'note' && (candidate.raw as Record<string, any> | undefined)?.decision === true) {
      score += EVIDENCE_WEIGHTS.recordedDecision;
      reasons.push('recorded project decision');
    }

    // ── 2. Anchored relatedness ────────────────────────────────────────────
    if (!explicitlyNamed && anchorMatcher && query.explicitTargets.length > 0) {
      const anchorIds = new Set(query.explicitTargets.map((t) => t.entityId));
      const matchedAnchor =
        (candidate.anchors ?? []).find((id) => anchorIds.has(id)) ??
        (candidate.entities ?? []).find((e) => anchorIds.has(e.id))?.id;
      if (matchedAnchor) {
        score += EVIDENCE_WEIGHTS.anchorEdge;
        anchorRelated = true;
        reasons.push(`linked to ${referenceOf.get(matchedAnchor) || 'the named row'}`);
      } else {
        const shared = matchedTokens(anchorMatcher, `${candidate.title} ${candidate.text}`);
        const distinct = [...new Set(shared)];
        if (distinct.length >= 2) {
          score += Math.min(EVIDENCE_WEIGHTS.anchorTokenCap, EVIDENCE_WEIGHTS.anchorToken * distinct.length);
          anchorRelated = true;
          reasons.push(
            `related to ${[...referenceOf.values()].filter(Boolean).join(', ') || 'the named row'}: shares ${distinct
              .slice(0, 3)
              .map((t) => `"${t}"`)
              .join(', ')}`
          );
        }
      }
    }

    // ── 3. Semantic relevance to the request ───────────────────────────────
    //
    // A COMPOUND join is corroboration, not a reason on its own. The join rule
    // is a five-character window inside a longer word, so it finds the real
    // pairs (`lyftugryfju`/`gryfjuna`) and also the ones sharing only a very
    // common Icelandic head — `undirstöður`/`stöðuna`, `framleiðslu`/
    // `leiðslur`, `starfsmaður`/`maðurinn`. On the measured request
    // "undirstöður og framleiðslu" two of the three rows admitted were joins
    // of that second kind, each on a SINGLE token. So a join scores at the
    // ordinary-word rate, never the distinctive rate, and one join alone does
    // not create the "shares …" reason that admits a row into a bundle.
    //
    // A ROOT match (Phase 3B) is ADMISSIBLE on its own — a declared,
    // high-specificity four-character root is a real subject relation, and one
    // is enough to offer a floor row for a floor request — but it is scored at
    // the ordinary rate too. It relates a compound COMPONENT to the request
    // (`gólfþol` to `gólfið`), which is weaker evidence than sharing the word
    // itself, and the Phase 3 Krones corpus proves the ordering matters: scored
    // as distinctive, the robot-arm note out-ranked the task that matches the
    // request's own exact term `Krones`, and the reviewed must-include contract
    // for a tight budget broke. Held at the ordinary rate, exact and stemmed
    // matches lead and the root still admits.
    if (requestMatcher) {
      const matches = matchedTokenKinds(
        requestMatcher,
        `${candidate.title} ${candidate.reference ?? ''} ${candidate.text}`
      );
      let solidMatches = 0;
      let compoundMatches = 0;
      for (const { token, kind } of matches) {
        if (kind === 'compound') compoundMatches += 1;
        else solidMatches += 1;
        const distinctive = kind !== 'compound' && kind !== 'root' && isDistinctive(token);
        const base = distinctive ? EVIDENCE_WEIGHTS.requestTokenDistinctive : EVIDENCE_WEIGHTS.requestTokenCommon;
        score += Math.max(1, Math.round(base * weightScale));
      }
      const admissible = solidMatches > 0 || compoundMatches >= 2;
      if (admissible && !explicitlyNamed) {
        reasons.push(`shares ${matches.slice(0, 3).map((m) => `"${m.token}"`).join(', ')}`);
      }
    }

    // ── 4. Materiality from the row's own facts ────────────────────────────
    if (candidate.materiality) {
      const materialityWeight = policy?.materialityWeight ?? 1;
      score += Math.round(candidate.materiality * materialityWeight * weightScale * 0.5);
      // A named reason, so the admission rule below ("some signal fired") can
      // tell a materially important row from filler that only has a date. The
      // bar is deliberately high for the generic word: "an event next week" is
      // a real fact but not a reason to spend a tight bundle's characters.
      if (!explicitlyNamed) {
        if (candidate.inferredFlags?.includes('overdue')) reasons.push('overdue');
        else if (candidate.sourceType === 'rfi' && candidate.open) reasons.push('awaiting a response');
        else if (candidate.materiality >= 12) reasons.push('material to this work');
      }
    }

    // ── 5. State ───────────────────────────────────────────────────────────
    if (candidate.open && policy?.openBoost) {
      score += policy.openBoost;
      if (!explicitlyNamed) reasons.push('still open');
    }

    // ── 6. Recency — a feature, never the answer ───────────────────────────
    const recency = recencyBonus(candidate, profile, query.now);
    score += recency.bonus;
    if (recency.reason && !explicitlyNamed) reasons.push(recency.reason);

    return {
      ...candidate,
      score,
      reasons: reasons.slice(0, 4),
      tier: explicitlyNamed ? ('explicit' as const) : anchorRelated ? ('related' as const) : ('background' as const),
      anchorRelated,
    };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    // The named row always leads its section, whatever else ties.
    const aExplicit = a.tier === 'explicit' ? 0 : 1;
    const bExplicit = b.tier === 'explicit' ? 0 : 1;
    if (aExplicit !== bExplicit) return aExplicit - bExplicit;
    const at = typeRank(a.sourceType);
    const bt = typeRank(b.sourceType);
    if (at !== bt) return at - bt;
    // STAGE 5 / B1 — among otherwise equal candidates of the same type, a
    // known-current source must not be displaced by a superseded equivalent
    // purely because its id sorts later. Bounded: this runs only after score,
    // explicitness and type have all tied.
    const ac = currentnessPreference(a);
    const bc = currentnessPreference(b);
    if (ac !== bc) return ac - bc;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  return scored;
}

/** Convenience for callers that hold a profile id rather than a profile. */
export function rankForProfile(
  candidates: EvidenceCandidate[],
  query: EvidenceQuery,
  profileId: EvidenceProfileId
): RankedEvidence[] {
  return rankEvidence(candidates, query, profileOf(profileId));
}
