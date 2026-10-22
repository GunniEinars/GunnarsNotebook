/**
 * Reasoning capability — a property of the EFFECTIVE MODEL ROUTE, never of a
 * model name.
 *
 * WHY THIS EXISTS
 *
 * Before v3.79.23 the app had exactly one reasoning behaviour: a model that
 * reasons by default was asked for its LOWEST published effort, once, at the
 * OpenRouter transport (`boundedReasoningEffort`). That is a bound, not a
 * policy — every task, from a one-word reply to a formal document, was asked
 * for the same effort, and a user had no control at all.
 *
 * The adaptive system needs the model's capability as DATA, so the decision can
 * be made in software:
 *
 *   • whether effort is configurable AT ALL on this route;
 *   • which provider values the route accepts;
 *   • how those values order, so a ceiling can mean something;
 *   • whether the model reasons when a request says nothing.
 *
 * THREE STATES, NOT TWO. UNKNOWN is not UNSUPPORTED:
 *
 *   • `unsupported` — the route is known not to expose an effort control in
 *     this app (Gemini Direct, the local stack).
 *   • `unknown` — the route COULD expose one and we have no evidence (a custom
 *     endpoint, or an OpenRouter model whose record published no `reasoning`
 *     block). We must not fabricate controls from silence.
 *   • `configurable` — the provider published the supported efforts.
 *
 * This module is PURE. It never reads settings, never fetches, never sends.
 * Those belong to `policy.ts` and the transports.
 */

import {
  REASONING_EFFORT_ORDER,
  boundedReasoningEffort,
  type ReasoningProfile,
} from '../cloudModelCatalog';

/** Whether a provider's transport accepts a configurable reasoning-effort control here. */
export type ReasoningTransportSupport = 'yes' | 'no' | 'unknown';

/**
 * Which providers expose an effort control on THIS app's transport.
 *
 * A property of the ROUTE, not the model: OpenRouter accepts `reasoning:
 * { effort }` independent of how a model's direct vendor API behaves, and a
 * direct route may expose nothing this app is wired to send.
 *
 *   openrouter        → yes   (the `reasoning` body field, per-model)
 *   deepseek          → yes   (Direct: `thinking` + `reasoning_effort`, per-model
 *                              levels published on `/models`)
 *   gemini            → no    (our Gemini Direct adapter sends no effort field)
 *   local/ollama/llamacpp → no (a separate `<think>` mechanism, not this scale)
 *   openai-compatible → unknown (an arbitrary endpoint could do anything)
 */
export function reasoningTransportSupport(provider: string): ReasoningTransportSupport {
  switch (String(provider ?? '')) {
    case 'openrouter':
    case 'deepseek':
      return 'yes';
    case 'gemini':
    case 'ollama':
    case 'llamacpp':
    case 'local':
      return 'no';
    case 'openai-compatible':
    default:
      return 'unknown';
  }
}

/**
 * Canonical rank for a provider effort word, ascending, derived from the ONE
 * ordering the catalogue already defines (`REASONING_EFFORT_ORDER`). A word that
 * is not in that vocabulary is UNKNOWN — preserved as a level but not
 * rank-comparable, so Auto can never invent an ordering between `deep` and
 * `standard` it has no evidence for.
 */
const EFFORT_RANK: ReadonlyMap<string, number> = new Map(
  REASONING_EFFORT_ORDER.map((word, index) => [word, index]),
);

export function rankOfEffort(value: string): number | null {
  const key = String(value ?? '').trim().toLowerCase();
  if (!key) return null;
  return EFFORT_RANK.has(key) ? (EFFORT_RANK.get(key) as number) : null;
}

/** One supported level on a route, with its canonical rank when it is a known word. */
export interface ReasoningLevel {
  /** Exact provider value, sent verbatim. Case is preserved. */
  value: string;
  /** Canonical rank (0 = lowest), or `null` for a word this app cannot order. */
  rank: number | null;
}

export type ReasoningCapability =
  | {
      kind: 'unsupported';
      provider: string;
      /** Why it is unsupported — for the UI/diagnostics, never rendered raw. */
      reason: 'no_effort_control_on_route';
    }
  | {
      kind: 'unknown';
      provider: string;
      reason: 'route_unknown' | 'not_published';
    }
  | {
      kind: 'configurable';
      provider: string;
      /** Every level the provider published, ordered lowest-first (unranked last). */
      levels: ReasoningLevel[];
      /** The rankable subset, ascending — what Atlas Auto may choose from. */
      ranked: ReasoningLevel[];
      /** The model cannot switch reasoning off. */
      mandatory: boolean;
      /** The model reasons when a request says nothing. */
      defaultEnabled: boolean;
      /** The effort the provider applies when a request says nothing. */
      defaultEffort: string | null;
      /** The live profile, retained so the legacy floor can be reproduced exactly. */
      profile: ReasoningProfile;
    };

/** Order the levels: rankable ascending, unrankable after, each group stable. */
function orderLevels(levels: ReasoningLevel[]): ReasoningLevel[] {
  return [...levels].sort((a, b) => {
    if (a.rank === null && b.rank === null) return 0;
    if (a.rank === null) return 1;
    if (b.rank === null) return -1;
    return a.rank - b.rank;
  });
}

/**
 * Describe a route's reasoning capability from the provider's own profile.
 *
 * `profile` is the live catalogue record (`ReasoningProfile`), or absent when
 * the provider published nothing for this model. Absence is `unknown` for a
 * route that could expose a control and `unsupported` for one that cannot.
 */
export function describeReasoningCapability(route: {
  provider: string;
  profile?: ReasoningProfile | null;
}): ReasoningCapability {
  const provider = String(route.provider ?? '');
  const support = reasoningTransportSupport(provider);
  if (support === 'no') {
    return { kind: 'unsupported', provider, reason: 'no_effort_control_on_route' };
  }
  if (support === 'unknown') {
    return { kind: 'unknown', provider, reason: 'route_unknown' };
  }
  const profile = route.profile ?? null;
  if (!profile) {
    return { kind: 'unknown', provider, reason: 'not_published' };
  }
  const levels: ReasoningLevel[] = profile.supportedEfforts
    .map((v) => String(v ?? '').trim())
    .filter(Boolean)
    .map((value) => ({ value, rank: rankOfEffort(value) }));
  if (levels.length === 0) {
    // A mandatory model with no published list reasons but cannot be directed.
    // Believing it accepts a value we invented is the failure this guards.
    return { kind: 'unknown', provider, reason: 'not_published' };
  }
  return {
    kind: 'configurable',
    provider,
    levels: orderLevels(levels),
    ranked: orderLevels(levels).filter((l) => l.rank !== null),
    mandatory: profile.mandatory,
    defaultEnabled: profile.defaultEnabled,
    defaultEffort: profile.defaultEffort,
    profile,
  };
}

/** The rankable levels of a capability, or `[]`. */
export function rankedLevels(capability: ReasoningCapability): ReasoningLevel[] {
  return capability.kind === 'configurable' ? capability.ranked : [];
}

/**
 * The model's SAFE FLOOR — the exact effort the pre-3.79.23 bound would send.
 *
 * Reproduced from `boundedReasoningEffort` so an upgrading user's requests are
 * byte-identical until they deliberately raise a ceiling or pin a level. `null`
 * means "send nothing", which is correct for a model that does not reason by
 * default and for one already at its floor.
 */
export function safeFloorEffort(capability: ReasoningCapability): string | null {
  if (capability.kind !== 'configurable') return null;
  return boundedReasoningEffort(capability.profile);
}

/** The rank of a level value on this capability, or `null` when unknown/absent. */
function rankOfLevelValue(capability: ReasoningCapability, value: string): number | null {
  if (capability.kind !== 'configurable') return null;
  const wanted = String(value ?? '').trim();
  const match = capability.levels.find((l) => l.value === wanted);
  if (match) return match.rank;
  return rankOfEffort(wanted);
}

/** Does the capability accept this exact provider value? */
export function isSupportedEffort(capability: ReasoningCapability, value: string): boolean {
  if (capability.kind !== 'configurable') return false;
  const wanted = String(value ?? '').trim();
  return capability.levels.some((l) => l.value === wanted);
}

export interface ReasoningSelection {
  /** The provider value to send, or null to send nothing. */
  value: string | null;
  /** The chosen level, when one was chosen by rank. */
  level: ReasoningLevel | null;
  /** The selected level is below the requested target because none was reachable. */
  floored: boolean;
}

const NO_SELECTION: ReasoningSelection = { value: null, level: null, floored: false };

/**
 * Select the provider level nearest AT OR BELOW `targetRank`, never above
 * `clampRank`. This is the ceiling contract in one function:
 *
 *   • a level above the clamp is never chosen, whatever the target;
 *   • a target below every reachable level yields the lowest reachable level
 *     (the floor) and is flagged `floored`, never a silent leap upward;
 *   • a route with no rankable levels selects nothing — Auto cannot order what
 *     it cannot rank.
 */
export function selectAtOrBelowRank(
  capability: ReasoningCapability,
  targetRank: number,
  clampRank: number | null,
): ReasoningSelection {
  const ranked = rankedLevels(capability);
  if (ranked.length === 0) return NO_SELECTION;
  const candidates =
    clampRank === null ? ranked : ranked.filter((l) => (l.rank as number) <= clampRank);
  if (candidates.length === 0) {
    // A clamp below every level. We must not exceed the clamp, and we will not
    // send a level the caller did not authorise — select nothing.
    return NO_SELECTION;
  }
  const atOrBelow = candidates.filter((l) => (l.rank as number) <= targetRank);
  if (atOrBelow.length > 0) {
    const level = atOrBelow[atOrBelow.length - 1];
    return { value: level.value, level, floored: (level.rank as number) < targetRank };
  }
  const floor = candidates[0];
  return { value: floor.value, level: floor, floored: true };
}

/**
 * Resolve a caller-supplied provider value against the capability.
 *
 * Used by Manual mode, a stale persisted setting, and the one-request override.
 * An exact supported value is kept as-is. A known word absent from the route is
 * moved to the nearest reachable level at or below its rank. An unsupported,
 * unrankable word falls to the floor. `null` selects the floor.
 */
export function selectByValue(
  capability: ReasoningCapability,
  value: string | null,
  clampRank: number | null = null,
): ReasoningSelection {
  const ranked = rankedLevels(capability);
  if (ranked.length === 0) {
    // No rankable levels: only an exact match can be transmitted.
    if (value !== null && isSupportedEffort(capability, value)) {
      return { value: String(value).trim(), level: null, floored: false };
    }
    return NO_SELECTION;
  }
  if (value === null || String(value).trim() === '') {
    return selectAtOrBelowRank(capability, -Infinity, clampRank);
  }
  const wanted = String(value).trim();
  const rank = rankOfLevelValue(capability, wanted);
  if (rank === null) {
    // An unrankable word. If the route lists it exactly, and no clamp forbids
    // it, transmit it; otherwise refuse rather than guess.
    if (isSupportedEffort(capability, wanted) && clampRank === null) {
      return { value: wanted, level: null, floored: false };
    }
    return selectAtOrBelowRank(capability, -Infinity, clampRank);
  }
  return selectAtOrBelowRank(capability, rank, clampRank);
}

/** The rank of a supported level value, or `null` — used to turn a ceiling into a clamp. */
export function ceilingRankOf(capability: ReasoningCapability, ceilingValue: string | null): number | null {
  if (ceilingValue === null) return null;
  return rankOfLevelValue(capability, ceilingValue);
}
