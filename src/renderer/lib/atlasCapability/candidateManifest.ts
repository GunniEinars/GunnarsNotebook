/**
 * Atlas capability test v9 — CandidateProfile data model and manifest.
 *
 * WHY THIS EXISTS (v9 Phase A)
 *
 * The v8 qualification treated the MODEL as the unit: the "nearest-supported"
 * reasoning arm was the only admission path, and one model/arm file mirrored the
 * whole launcher for every candidate. The ratified v9 contract changes the unit
 * to the CandidateProfile (Amendment 1): a model is admitted through a SPECIFIC
 * (provider, model, profile selection, requested profile) combination, and each
 * arm receives its OWN verdict — `GLM nearest-supported(low) = fail` does not
 * fail `GLM provider-default(max) = pass`.
 *
 * Phase A is DATA-MODEL PREPARATION ONLY. Nothing here resolves a reasoning
 * level, calls a provider or changes production behaviour. In particular:
 *
 *   • `nearest-supported` is the STANDARD NORMALIZED ARM (floor/rank selection
 *     belongs to Phase B): no flooring arithmetic is written here.
 *   • `provider-default` sends NO requested profile (the provider's own default).
 *   • `literal` transmits the EXACT requested effort or is NOT_APPLICABLE —
 *     literal never floors (Amendment 2). Whether an effort is published is
 *     resolved live in Phase B; Phase A only records the INTENT so the future
 *     resolver can distinguish exact-transmission from not-applicable without a
 *     schema change.
 *
 * The manifest is a plain data structure so a candidate is a ROW, never a new
 * source file. Multiple profiles for the SAME model are first-class.
 *
 * This module is pure: no IPC, no store, no model, no provider.
 */

/**
 * How a profile selects the reasoning effort it transmits.
 *
 *  • `nearest-supported` — the standard normalized arm: snap the requested
 *    effort to the model's published levels (rank/floor selection — Phase B).
 *  • `provider-default`  — transmit nothing; the provider decides. Never carries
 *    a requested profile.
 *  • `literal`           — transmit the EXACT requested effort, or record
 *    `NOT_APPLICABLE`/`literal_level_not_published`. Literal NEVER floors.
 */
export type ProfileSelectionMode = 'nearest-supported' | 'provider-default' | 'literal';

export const PROFILE_SELECTION_MODES: readonly ProfileSelectionMode[] = [
  'nearest-supported',
  'provider-default',
  'literal',
] as const;

/**
 * The qualification unit (Amendment 1). Uniquely defined by at least:
 * provider, model, profileSelectionMode, requestedProfile and effectiveProfile.
 *
 * `effectiveProfile` is unknown until Phase B resolves it; a manifest entry may
 * leave it `null`/absent. It participates in the identity key so two profiles
 * that resolved differently are never collapsed into one.
 */
export interface CandidateProfile {
  provider: string;
  model: string;
  profileSelectionMode: ProfileSelectionMode;
  /**
   * The effort word requested, or `null`. `provider-default` MUST be `null`;
   * `nearest-supported`/`literal` require a published effort word.
   */
  requestedProfile: string | null;
  /** The effort resolved for transmission (Phase B). Absent/`null` until then. */
  effectiveProfile?: string | null;
}

/**
 * Stable identity of a CandidateProfile. Two profiles are "identical" exactly
 * when this key matches — the duplicate rule the launcher enforces.
 */
export function candidateProfileKey(profile: CandidateProfile): string {
  return [
    String(profile.provider ?? '').trim(),
    String(profile.model ?? '').trim(),
    profile.profileSelectionMode,
    profile.requestedProfile == null ? '' : String(profile.requestedProfile).trim().toLowerCase(),
    profile.effectiveProfile == null ? '' : String(profile.effectiveProfile).trim().toLowerCase(),
  ].join('|');
}

/** One candidate: a stable arm id plus every profile to qualify for this model. */
export interface CandidateEntry {
  /** Stable arm selection id (e.g. `glm`, `haiku`). Never a model id. */
  id: string;
  /** Optional short human label. Never used for matching. */
  label?: string;
  /** One or more profiles. Multiple profiles for the same model are allowed. */
  profiles: CandidateProfile[];
}

/** A versioned, data-driven candidate manifest. */
export interface CandidateManifest {
  version: number;
  candidates: CandidateEntry[];
}

/** Find one candidate entry by its arm id. */
export function findCandidateEntry(manifest: CandidateManifest, id: string): CandidateEntry | undefined {
  return manifest.candidates.find((c) => c.id === id);
}

// ── Repetition policy (Amendment 3) ──────────────────────────────────────────

/**
 * R — the DEFAULT number of MODEL OUTCOMES a qualification case requires.
 *
 * R counts required MODEL outcomes, NOT the number of scheduled repetition
 * slots. Infrastructure outcomes do not count toward R and are the ONLY
 * outcomes a replacement slot may be consumed for; a model failure is NEVER
 * replaced. An expert qualification run MAY raise R above this default, so this
 * constant is the minimum/default and NEVER an upper bound.
 */
export const REQUIRED_MODEL_OUTCOMES = 3;

/**
 * The DEFAULT bounded infrastructure replacement allowance. Only a missing
 * measurement caused by infrastructure may consume a replacement slot, and the
 * allowance is bounded by `MAX_INFRASTRUCTURE_REPLACEMENTS_CEILING`. It is
 * deliberately distinct from R: the scheduled bound is DERIVED from both.
 */
export const MAX_INFRASTRUCTURE_REPLACEMENTS = 2;

/**
 * A tooling safety ceiling on the infrastructure replacement allowance. This is
 * a sanity bound on the SCHEDULING allowance, NOT R, and must never be confused
 * with the required model-outcome count.
 */
export const MAX_INFRASTRUCTURE_REPLACEMENTS_CEILING = 10;

/**
 * The DEFAULT derived scheduling bound:
 * `requiredModelOutcomes + maxInfrastructureReplacements` for the defaults. The
 * live bound is DERIVED per request, never authored by the caller.
 */
export const DEFAULT_MAX_SCHEDULED_SLOTS = REQUIRED_MODEL_OUTCOMES + MAX_INFRASTRUCTURE_REPLACEMENTS;

/** The class of ONE repetition slot's outcome. */
export type CandidateOutcomeClass = 'model_pass' | 'model_fail' | 'infrastructure';

/** One slot in a candidate case's repetition schedule. */
export interface CandidateRepetitionRecord {
  /** 0-based slot index in the schedule. */
  repetitionIndex: number;
  outcomeClass: CandidateOutcomeClass;
  /** True when this slot exists solely to replace an infrastructure outcome. */
  infrastructureReplacement: boolean;
  /** 0-based index among MODEL outcomes, or `null` for infrastructure. */
  modelOutcomeIndex: number | null;
}

/** The verdict of one candidate case's repetition schedule. */
export type CandidateRepetitionVerdict = 'PASS' | 'MODEL_PROFILE_FAIL' | 'RUN_INVALID_INFRASTRUCTURE';

/**
 * The accounting a future repetition executor must be able to represent without
 * a schema redesign (Amendment 3). Phase A defines and tests the SHAPE and the
 * pure reduction; Phase B runs it live.
 */
export interface CandidateRunAccounting {
  requiredModelOutcomes: number;
  maxInfrastructureReplacements: number;
  maxScheduledSlots: number;
  records: CandidateRepetitionRecord[];
  modelOutcomeCount: number;
  infrastructureCount: number;
  infrastructureReplacements: number;
  passCount: number;
  failCount: number;
  verdict: CandidateRepetitionVerdict;
}

/**
 * Reduce an outcome sequence to the Amendment-3 accounting.
 *
 * The FIRST R model outcomes decide the profile verdict (no retry-until-green).
 * Infrastructure slots are consumed within the DERIVED `R +
 * maxInfrastructureReplacements` scheduling bound; a run that cannot produce R
 * model outcomes inside that bound is invalid through infrastructure, never a
 * model failure.
 *
 * Deterministic and side-effect free.
 */
export function accountCandidateRepetitions(
  outcomes: readonly CandidateOutcomeClass[],
  requiredModelOutcomes: number = REQUIRED_MODEL_OUTCOMES,
  maxInfrastructureReplacements: number = MAX_INFRASTRUCTURE_REPLACEMENTS
): CandidateRunAccounting {
  const maxSlots = requiredModelOutcomes + maxInfrastructureReplacements;
  const records: CandidateRepetitionRecord[] = [];
  const modelOutcomes: CandidateOutcomeClass[] = [];
  let infrastructureCount = 0;

  for (const outcome of outcomes) {
    if (records.length >= maxSlots) break;
    if (outcome === 'infrastructure') {
      records.push({
        repetitionIndex: records.length,
        outcomeClass: 'infrastructure',
        infrastructureReplacement: infrastructureCount < maxInfrastructureReplacements,
        modelOutcomeIndex: null,
      });
      infrastructureCount += 1;
      continue;
    }
    records.push({
      repetitionIndex: records.length,
      outcomeClass: outcome,
      infrastructureReplacement: false,
      modelOutcomeIndex: modelOutcomes.length,
    });
    modelOutcomes.push(outcome);
    if (modelOutcomes.length >= requiredModelOutcomes) break;
  }

  const decided = modelOutcomes.slice(0, requiredModelOutcomes);
  const passCount = decided.filter((o) => o === 'model_pass').length;
  const failCount = decided.filter((o) => o === 'model_fail').length;
  const verdict: CandidateRepetitionVerdict =
    decided.length < requiredModelOutcomes
      ? 'RUN_INVALID_INFRASTRUCTURE'
      : failCount === 0
        ? 'PASS'
        : 'MODEL_PROFILE_FAIL';

  return {
    requiredModelOutcomes,
    maxInfrastructureReplacements,
    maxScheduledSlots: maxSlots,
    records,
    modelOutcomeCount: decided.length,
    infrastructureCount,
    infrastructureReplacements: Math.min(infrastructureCount, maxInfrastructureReplacements),
    passCount,
    failCount,
    verdict,
  };
}

// ── Deterministic fixture manifest (tests only — no production list yet) ─────

/**
 * Fixture entries for deterministic tests. NOT a production candidate list:
 * Phase A populates no large production manifest, and every value here is a
 * synthetic arm used to prove the data model allows multiple profiles per model
 * (Amendment 1). No provider call is ever made from this manifest.
 */
export const FIXTURE_CANDIDATE_MANIFEST: CandidateManifest = {
  version: 1,
  candidates: [
    {
      id: 'haiku',
      label: 'Haiku (fixture)',
      profiles: [
        { provider: 'fixture', model: 'fixture-haiku', profileSelectionMode: 'nearest-supported', requestedProfile: 'high' },
        { provider: 'fixture', model: 'fixture-haiku', profileSelectionMode: 'provider-default', requestedProfile: null },
        { provider: 'fixture', model: 'fixture-haiku', profileSelectionMode: 'literal', requestedProfile: 'medium' },
        { provider: 'fixture', model: 'fixture-haiku', profileSelectionMode: 'literal', requestedProfile: 'high' },
      ],
    },
    {
      id: 'glm',
      label: 'GLM (fixture)',
      profiles: [
        { provider: 'fixture', model: 'fixture-glm', profileSelectionMode: 'nearest-supported', requestedProfile: 'medium' },
        { provider: 'fixture', model: 'fixture-glm', profileSelectionMode: 'provider-default', requestedProfile: null },
        { provider: 'fixture', model: 'fixture-glm', profileSelectionMode: 'literal', requestedProfile: 'high' },
      ],
    },
  ],
};
