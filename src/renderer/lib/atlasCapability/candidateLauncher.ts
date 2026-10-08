/**
 * Atlas capability test v9 — the ONE generic candidate launcher.
 *
 * WHY THIS EXISTS (v9 Phase A)
 *
 * v8 launched a candidate by COPYING a source driver per model: the live
 * qualification files mirror the same key resolution, service construction,
 * capability run and report writing, differing only in the target. The ratified
 * v9 contract replaces that with ONE generic launcher driven by DATA (a
 * `CandidateLaunchRequest` plus a `CandidateManifest`), so adding a candidate is
 * a manifest row, not a new source file.
 *
 * SCOPE (Phase A)
 *
 *   • The launcher PLANS (which CandidateProfiles a request selects) and
 *     VALIDATES (pure; rejects an invalid configuration before any request).
 *   • Execution is delegated through an INJECTED `runProfile` seam. Phase A
 *     imports NO provider adapter and makes NO provider call: a caller supplies
 *     the runner, and the deterministic tests supply a fake.
 *   • No model-specific branching, no flooring arithmetic, no provider-support
 *     probing — those are Phase B. `literal` never floors and
 *     `nearest-supported` resolution is not implemented here.
 *
 * This module is pure apart from the injected seam: no IPC, no store, no model.
 */

import {
  MAX_INFRASTRUCTURE_REPLACEMENTS,
  MAX_INFRASTRUCTURE_REPLACEMENTS_CEILING,
  REQUIRED_MODEL_OUTCOMES,
  candidateProfileKey,
  findCandidateEntry,
  type CandidateManifest,
  type CandidateProfile,
  type ProfileSelectionMode,
} from './candidateManifest';

/** The provider/model/evidence a run targets, plus its arm selection. */
export interface CandidateLaunchRequest {
  provider: string;
  model: string;
  profileMode: ProfileSelectionMode;
  /** `null` for provider-default; an effort word for nearest-supported/literal. */
  requestedProfile: string | null;
  /** The evidence this run's result is attributed to (non-empty). */
  evidenceId: string;
  /**
   * Optional arm ids from the manifest. When omitted the request's own
   * provider/model/profile is the single arm.
   */
  armSelection?: string[];
  /**
   * The REQUIRED number of MODEL outcomes this run must obtain (R). Defaults to
   * `REQUIRED_MODEL_OUTCOMES` (3); a qualification run may raise it for an
   * expert run, but never request fewer than R and there is no Phase-A upper
   * bound of the infrastructure allowance summed into it. Infrastructure
   * outcomes do NOT count toward R; a model failure is never replaced.
   */
  requiredModelOutcomes?: number;
  /**
   * The bounded allowance of infrastructure replacement slots (measurements
   * lost to infrastructure only). Defaults to `MAX_INFRASTRUCTURE_REPLACEMENTS`
   * (2); bounded by `MAX_INFRASTRUCTURE_REPLACEMENTS_CEILING`. The scheduled
   * bound `maxScheduledSlots` is DERIVED from this plus `requiredModelOutcomes`
   * and can never be authored by the caller.
   */
  maxInfrastructureReplacements?: number;
  /** Per-request bound in milliseconds. */
  timeoutMs?: number;
}

/** Stable, machine-readable reason a configuration was rejected. */
export type CandidateValidationCode =
  | 'provider_required'
  | 'model_required'
  | 'evidence_id_required'
  | 'provider_default_requires_null_profile'
  | 'literal_requires_profile'
  | 'literal_profile_malformed'
  | 'nearest_supported_invalid_profile'
  | 'invalid_required_model_outcomes'
  | 'invalid_max_infrastructure_replacements'
  | 'invalid_timeout'
  | 'invalid_arm_selection'
  | 'duplicate_profile'
  | 'no_profiles_selected';

export interface CandidateValidationIssue {
  code: CandidateValidationCode;
  /** A human-readable, non-secret explanation. */
  detail: string;
}

export interface CandidateValidationResult {
  ok: boolean;
  issues: CandidateValidationIssue[];
}

/** Accepted effort words are a conservative, lowercase token. */
const EFFORT_WORD = /^[a-z][a-z-]{1,19}$/;

/** Does a value look like a publishable reasoning-effort word? */
export function isEffortWord(value: unknown): value is string {
  return typeof value === 'string' && EFFORT_WORD.test(value.trim());
}

/** Timeout bounds — generous enough for a slow local model, bounded for a run. */
export const MIN_CANDIDATE_TIMEOUT_MS = 1_000;
export const MAX_CANDIDATE_TIMEOUT_MS = 1_800_000;

function blank(value: unknown): boolean {
  return typeof value !== 'string' || value.trim().length === 0;
}

/**
 * Field-level validation of ONE launch request. Pure; ignores the manifest.
 *
 * Rules (v9 Phase A, contract §C):
 *   • provider / model / evidenceId must be non-empty;
 *   • provider-default must NOT carry a requestedProfile;
 *   • literal REQUIRES a well-formed requestedProfile;
 *   • nearest-supported requires a well-formed requestedProfile;
 *   • requiredModelOutcomes (R), when supplied, must be an integer >= R
 *     (the default 3) — there is NO Phase-A upper bound of 5; an expert run may
 *     raise it. Infrastructure outcomes never count toward it;
 *   • maxInfrastructureReplacements, when supplied, must be an integer in
 *     [0, ceiling] — a scheduling allowance distinct from R;
 *   • timeoutMs, when supplied, must be finite and within bounds.
 *
 * `maxScheduledSlots` is DERIVED (R + allowance) and is never accepted from the
 * caller.
 *
 * Live provider support is deliberately NOT validated here — that belongs after
 * capability discovery (Phase B).
 */
export function validateCandidateLaunchRequest(request: CandidateLaunchRequest): CandidateValidationResult {
  const issues: CandidateValidationIssue[] = [];

  if (blank(request?.provider)) {
    issues.push({ code: 'provider_required', detail: 'provider must be a non-empty id' });
  }
  if (blank(request?.model)) {
    issues.push({ code: 'model_required', detail: 'model must be a non-empty id' });
  }
  if (blank(request?.evidenceId)) {
    issues.push({ code: 'evidence_id_required', detail: 'evidenceId must be a non-empty identifier' });
  }

  const mode = request?.profileMode;
  const requested = request?.requestedProfile ?? null;

  if (mode === 'provider-default') {
    if (requested !== null) {
      issues.push({
        code: 'provider_default_requires_null_profile',
        detail: 'provider-default transmits the provider default and must not carry a requestedProfile',
      });
    }
  } else if (mode === 'literal') {
    if (requested === null || blank(requested)) {
      issues.push({ code: 'literal_requires_profile', detail: 'literal requires an exact requestedProfile' });
    } else if (!isEffortWord(requested)) {
      issues.push({ code: 'literal_profile_malformed', detail: `literal requestedProfile "${String(requested)}" is not a valid effort word` });
    }
  } else if (mode === 'nearest-supported') {
    if (requested === null || blank(requested) || !isEffortWord(requested)) {
      issues.push({
        code: 'nearest_supported_invalid_profile',
        detail: 'nearest-supported requires a valid requestedProfile to snap from',
      });
    }
  } else {
    issues.push({
      code: 'nearest_supported_invalid_profile',
      detail: `unknown profileMode "${String(mode)}"`,
    });
  }

  if (request?.requiredModelOutcomes !== undefined) {
    const n = request.requiredModelOutcomes;
    if (!Number.isSafeInteger(n) || n < REQUIRED_MODEL_OUTCOMES) {
      issues.push({
        code: 'invalid_required_model_outcomes',
        detail: `requiredModelOutcomes must be an integer >= ${REQUIRED_MODEL_OUTCOMES} (no Phase-A upper bound)`,
      });
    }
  }

  if (request?.maxInfrastructureReplacements !== undefined) {
    const n = request.maxInfrastructureReplacements;
    if (!Number.isSafeInteger(n) || n < 0 || n > MAX_INFRASTRUCTURE_REPLACEMENTS_CEILING) {
      issues.push({
        code: 'invalid_max_infrastructure_replacements',
        detail: `maxInfrastructureReplacements must be an integer in [0, ${MAX_INFRASTRUCTURE_REPLACEMENTS_CEILING}]`,
      });
    }
  }

  if (request?.timeoutMs !== undefined) {
    const t = request.timeoutMs;
    if (!Number.isFinite(t) || t < MIN_CANDIDATE_TIMEOUT_MS || t > MAX_CANDIDATE_TIMEOUT_MS) {
      issues.push({
        code: 'invalid_timeout',
        detail: `timeoutMs must be a finite number in [${MIN_CANDIDATE_TIMEOUT_MS}, ${MAX_CANDIDATE_TIMEOUT_MS}]`,
      });
    }
  }

  return { ok: issues.length === 0, issues };
}

/** Build the single profile a request describes when no manifest arm is selected. */
export function profileFromRequest(request: CandidateLaunchRequest): CandidateProfile {
  return {
    provider: String(request.provider ?? '').trim(),
    model: String(request.model ?? '').trim(),
    profileSelectionMode: request.profileMode,
    requestedProfile: request.requestedProfile ?? null,
  };
}

/**
 * Resolve the CandidateProfiles a request selects from a manifest.
 *
 *  • `armSelection` present → every profile of every named arm, in order.
 *  • absent → the single profile the request itself describes.
 *
 * Returns the profiles plus any validation issues found while resolving (an
 * unknown arm id, or a selection that resolves to nothing).
 */
export function resolveRequestedProfiles(
  request: CandidateLaunchRequest,
  manifest?: CandidateManifest
): { profiles: CandidateProfile[]; issues: CandidateValidationIssue[] } {
  const issues: CandidateValidationIssue[] = [];
  const selection = request.armSelection;

  if (selection === undefined || selection.length === 0) {
    return { profiles: [profileFromRequest(request)], issues };
  }
  if (!manifest) {
    issues.push({ code: 'invalid_arm_selection', detail: 'armSelection requires a manifest' });
    return { profiles: [], issues };
  }

  const profiles: CandidateProfile[] = [];
  const seenSelection = new Set<string>();
  for (const id of selection) {
    if (blank(id) || seenSelection.has(id)) {
      issues.push({ code: 'invalid_arm_selection', detail: `armSelection contains an invalid or repeated id "${String(id)}"` });
      continue;
    }
    seenSelection.add(id);
    const entry = findCandidateEntry(manifest, id);
    if (!entry) {
      issues.push({ code: 'invalid_arm_selection', detail: `armSelection id "${id}" is not in the manifest` });
      continue;
    }
    profiles.push(...entry.profiles);
  }

  if (profiles.length === 0 && issues.length === 0) {
    issues.push({ code: 'no_profiles_selected', detail: 'armSelection resolved to no profiles' });
  }
  return { profiles, issues };
}

/**
 * Full validation of a run: field-level rules PLUS the manifest-aware rules.
 *
 *   • every selected CandidateProfile is itself field-valid;
 *   • no two selected profiles are IDENTICAL (duplicate identity) — the same
 *     model may appear under several DISTINCT profiles, which is allowed.
 */
export function validateCandidateLaunch(
  request: CandidateLaunchRequest,
  manifest?: CandidateManifest
): CandidateValidationResult {
  const field = validateCandidateLaunchRequest(request);
  const issues: CandidateValidationIssue[] = [...field.issues];

  const { profiles, issues: resolutionIssues } = resolveRequestedProfiles(request, manifest);
  issues.push(...resolutionIssues);

  // Validate each selected profile with the same rules as a request, by mapping
  // the profile back onto a request shape (evidence id is run-level, not per
  // profile, so it is carried from the request).
  for (const profile of profiles) {
    const asRequest: CandidateLaunchRequest = {
      provider: profile.provider,
      model: profile.model,
      profileMode: profile.profileSelectionMode,
      requestedProfile: profile.requestedProfile,
      evidenceId: request.evidenceId,
    };
    issues.push(...validateCandidateLaunchRequest(asRequest).issues);
  }

  const seen = new Map<string, number>();
  for (const profile of profiles) {
    const key = candidateProfileKey(profile);
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  for (const [key, count] of seen) {
    if (count > 1) {
      issues.push({ code: 'duplicate_profile', detail: `the same CandidateProfile is selected ${count} times (${key})` });
    }
  }

  return { ok: issues.length === 0, issues };
}

/** The plan a valid request produces: the selected arms and run constants. */
export interface CandidateLaunchPlan {
  ok: boolean;
  issues: CandidateValidationIssue[];
  request: CandidateLaunchRequest;
  profiles: CandidateProfile[];
  /** R — the required MODEL outcomes (defaults to `REQUIRED_MODEL_OUTCOMES`). */
  requiredModelOutcomes: number;
  /** The infrastructure replacement allowance (defaults to `MAX_INFRASTRUCTURE_REPLACEMENTS`). */
  maxInfrastructureReplacements: number;
  /** DERIVED: `requiredModelOutcomes + maxInfrastructureReplacements`. */
  maxScheduledSlots: number;
  timeoutMs: number | null;
}

/**
 * Build a launch plan. On an invalid configuration the plan carries `ok: false`
 * and the issues — a caller MUST NOT run anything when `ok` is false.
 */
export function planCandidateLaunch(
  request: CandidateLaunchRequest,
  manifest?: CandidateManifest
): CandidateLaunchPlan {
  const validation = validateCandidateLaunch(request, manifest);
  const { profiles } = resolveRequestedProfiles(request, manifest);
  const requiredModelOutcomes = request.requiredModelOutcomes ?? REQUIRED_MODEL_OUTCOMES;
  const maxInfrastructureReplacements =
    request.maxInfrastructureReplacements ?? MAX_INFRASTRUCTURE_REPLACEMENTS;
  return {
    ok: validation.ok,
    issues: validation.issues,
    request,
    profiles: validation.ok ? profiles : [],
    requiredModelOutcomes,
    maxInfrastructureReplacements,
    maxScheduledSlots: requiredModelOutcomes + maxInfrastructureReplacements,
    timeoutMs: request.timeoutMs ?? null,
  };
}

// ── Execution through an INJECTED seam (no provider import in Phase A) ────────

/** What a caller's runner returns for one profile. */
export interface CandidateProfileResult {
  profile: CandidateProfile;
  outcome: 'completed' | 'failed';
  value?: unknown;
  error?: string;
}

/** The injected seam. Phase A never supplies a provider-backed implementation. */
export interface CandidateLaunchDeps {
  runProfile: (profile: CandidateProfile, request: CandidateLaunchRequest) => Promise<unknown>;
}

export interface CandidateLaunchResult {
  ok: boolean;
  issues: CandidateValidationIssue[];
  results: CandidateProfileResult[];
}

/**
 * Validate, then run every selected profile through the injected seam.
 *
 * An invalid configuration returns `ok: false` and calls the seam ZERO times —
 * the "reject before any request" guarantee, proved deterministically in tests.
 */
export async function executeCandidateLaunch(
  request: CandidateLaunchRequest,
  manifest: CandidateManifest | undefined,
  deps: CandidateLaunchDeps
): Promise<CandidateLaunchResult> {
  const plan = planCandidateLaunch(request, manifest);
  if (!plan.ok) {
    return { ok: false, issues: plan.issues, results: [] };
  }
  const results: CandidateProfileResult[] = [];
  for (const profile of plan.profiles) {
    try {
      const value = await deps.runProfile(profile, request);
      results.push({ profile, outcome: 'completed', value });
    } catch (error) {
      results.push({ profile, outcome: 'failed', error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { ok: true, issues: [], results };
}
