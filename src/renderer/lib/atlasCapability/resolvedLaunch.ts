/**
 * Atlas capability test v9 — resolved launch planning and execution (Phase B,
 * Part C).
 *
 * WHY THIS EXISTS
 *
 * Phase A validates a `CandidateLaunchRequest` and selects CandidateProfiles.
 * Phase B resolves each selected profile against an INJECTED reasoning
 * capability and can then execute its repetition schedule through an INJECTED
 * case-attempt seam. This module is the thin orchestration seam that binds the
 * two — it constructs NO provider service, performs NO auth, fetches NO
 * catalogue and calls NO provider adapter.
 *
 * The capability resolver and the attempt seam are both injected, so a
 * deterministic test supplies a synthetic `ReasoningCapability` and a scripted
 * attempt sequence and nothing leaves the process.
 *
 * PROFILE INDEPENDENCE (Amendment 1) is structural here: the result is a list of
 * PER-PROFILE executions, each with its own resolution and verdict. There is no
 * bare-model aggregate verdict anywhere.
 */

import {
  planCandidateLaunch,
  type CandidateLaunchPlan,
  type CandidateLaunchRequest,
  type CandidateValidationIssue,
} from './candidateLauncher';
import type { CandidateManifest, CandidateProfile } from './candidateManifest';
import { resolveCandidateProfile, type CandidateProfileResolution } from './profileResolution';
import type { ReasoningCapability } from '../atlasReasoning/capability';
import {
  executeCandidateRepetitions,
  type CandidateAttemptOutcome,
  type CandidateRepetitionExecution,
  type RepetitionDeps,
} from './repetitionEngine';

/**
 * Resolve a CandidateProfile's reasoning capability. Injected so Phase B never
 * reads a live catalogue: `reasoningProfileForRequest` and any provider lookup
 * are deliberately NOT imported here.
 */
export type CapabilityResolver = (profile: CandidateProfile) => ReasoningCapability;

/** One profile plus its deterministic resolution. */
export interface ResolvedCandidateProfile {
  profile: CandidateProfile;
  resolution: CandidateProfileResolution;
}

/** A deterministic, machine-readable planning failure found while resolving. */
export type ResolutionIssueCode = 'unrankable_requested_profile';

export interface ResolutionIssue {
  code: ResolutionIssueCode;
  detail: string;
  profile: CandidateProfile;
}

export interface ResolvedLaunchPlan {
  ok: boolean;
  issues: CandidateValidationIssue[];
  /** Resolution-time configuration refusals (an unrankable requested word). */
  resolutionIssues: ResolutionIssue[];
  plan: CandidateLaunchPlan;
  profiles: ResolvedCandidateProfile[];
}

/**
 * Validate + plan + resolve. A request that fails Phase A validation resolves
 * nothing; a configurable-but-unrankable requested word is a resolution
 * refusal, not an execution.
 */
export function planResolvedCandidateLaunch(
  request: CandidateLaunchRequest,
  manifest: CandidateManifest | undefined,
  resolveCapability: CapabilityResolver,
): ResolvedLaunchPlan {
  const plan = planCandidateLaunch(request, manifest);
  if (!plan.ok) {
    return { ok: false, issues: [...plan.issues], resolutionIssues: [], plan, profiles: [] };
  }

  const resolutionIssues: ResolutionIssue[] = [];
  const profiles = plan.profiles.map((profile) => {
    const resolution = resolveCandidateProfile({
      profileMode: profile.profileSelectionMode,
      requestedProfile: profile.requestedProfile,
      capability: resolveCapability(profile),
    });
    if (resolution.reason === 'unrankable_requested_profile') {
      resolutionIssues.push({
        code: 'unrankable_requested_profile',
        detail:
          `nearest-supported requestedProfile "${String(profile.requestedProfile)}" is not an orderable ` +
          'effort word; use an Atlas band or a rankable provider level',
        profile,
      });
    }
    return { profile, resolution };
  });

  return { ok: resolutionIssues.length === 0, issues: [], resolutionIssues, plan, profiles };
}

/** The injected per-attempt seam, addressed to a specific resolved profile. */
export interface ResolvedLaunchDeps {
  attemptFor: (
    profile: ResolvedCandidateProfile,
    slotIndex: number,
    attemptIndex: number,
  ) => Promise<CandidateAttemptOutcome>;
}

/** The outcome of executing ONE resolved profile. */
export interface ResolvedProfileExecution {
  profile: CandidateProfile;
  resolution: CandidateProfileResolution;
  /** False when the profile is not applicable — no attempt seam is called. */
  executed: boolean;
  fingerprint: string;
  repetition: CandidateRepetitionExecution | null;
}

export interface ResolvedLaunchExecution {
  /** One entry per resolved profile. There is deliberately NO merged model verdict. */
  profiles: ResolvedProfileExecution[];
}

/**
 * Execute every APPLICABLE resolved profile through the injected seam.
 *
 * A not-applicable profile (literal level not published) is recorded as
 * not-executed and never consumes an attempt; it also never suppresses another
 * profile for the same model.
 */
export async function executeResolvedLaunch(
  plan: ResolvedLaunchPlan,
  deps: ResolvedLaunchDeps,
): Promise<ResolvedLaunchExecution> {
  if (!plan.ok) return { profiles: [] };

  const results: ResolvedProfileExecution[] = [];
  for (const resolved of plan.profiles) {
    if (resolved.resolution.applicability !== 'applicable') {
      results.push({
        profile: resolved.profile,
        resolution: resolved.resolution,
        executed: false,
        fingerprint: resolved.resolution.profileFingerprint,
        repetition: null,
      });
      continue;
    }

    const repetitionDeps: RepetitionDeps = {
      attempt: (slotIndex, attemptIndex) => deps.attemptFor(resolved, slotIndex, attemptIndex),
    };
    const repetition = await executeCandidateRepetitions(
      {
        requiredModelOutcomes: plan.plan.requiredModelOutcomes,
        maxInfrastructureReplacements: plan.plan.maxInfrastructureReplacements,
      },
      repetitionDeps,
    );
    results.push({
      profile: resolved.profile,
      resolution: resolved.resolution,
      executed: true,
      fingerprint: resolved.resolution.profileFingerprint,
      repetition,
    });
  }
  return { profiles: results };
}
