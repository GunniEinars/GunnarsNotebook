/**
 * Atlas capability test v9 — CandidateProfile reasoning/profile resolution
 * (Phase B, Part A).
 *
 * WHY THIS EXISTS
 *
 * Phase A made the qualification unit a CandidateProfile and recorded the
 * INTENT of each profile mode without resolving it. Phase B turns that intent
 * into a deterministic, provider-free decision: given the route's REASONING
 * CAPABILITY (the same pure description production's `atlasReasoning` already
 * builds) and the requested profile, what effort — if any — will be transmitted,
 * and is the profile applicable at all.
 *
 * This module introduces NO second reasoning policy. It consumes the existing
 * pure primitives (`describeReasoningCapability`'s output `ReasoningCapability`,
 * `rankOfEffort`, `selectAtOrBelowRank`, `isSupportedEffort`, `BAND_TARGET_RANK`)
 * and never reads settings, fetches a catalogue or sends a request. Phase B
 * resolves against an INJECTED/synthetic capability, so a deterministic test
 * never touches a provider.
 *
 * THE THREE MODES (ratified contract)
 *
 *   • `nearest-supported` — the STANDARD NORMALIZED ARM. Rank-normalise the
 *     requested profile (an Atlas band or a rankable provider word) and snap to
 *     the highest supported level at or below the target. It floors when the
 *     target is unreachable — that is VALID evidence, not a preflight failure.
 *   • `provider-default`  — transmit NOTHING; measure the route's own behaviour.
 *   • `literal`           — transmit the EXACT requested level or record
 *     NOT_APPLICABLE. Literal NEVER floors (Amendment 2).
 *
 * This module is pure: no IPC, no store, no model, no provider, no clock.
 */

import { BAND_TARGET_RANK, type ReasoningBand } from '../atlasReasoning/bands';
import {
  isSupportedEffort,
  rankOfEffort,
  selectAtOrBelowRank,
  type ReasoningCapability,
} from '../atlasReasoning/capability';
import type { ProfileSelectionMode } from './candidateManifest';

/** Atlas's normalized bands, in the order `BAND_TARGET_RANK` defines them. */
const ATLAS_BANDS: readonly ReasoningBand[] = ['minimal', 'low', 'medium', 'high', 'maximal'] as const;

function isAtlasBand(word: string): word is ReasoningBand {
  return (ATLAS_BANDS as readonly string[]).includes(word);
}

/** The target rank for a requested profile word: Atlas band first, then a provider effort word. */
export function targetRankForRequestedProfile(requestedProfile: string): number | null {
  const key = String(requestedProfile ?? '').trim().toLowerCase();
  if (!key) return null;
  // Bands win over the provider vocabulary because `maximal` is a band but not a
  // provider effort word, and the shared words (`low`/`medium`/`high`/`minimal`)
  // map to the same rank in both scales.
  if (isAtlasBand(key)) return BAND_TARGET_RANK[key];
  return rankOfEffort(key);
}

/**
 * Where the transmitted effort came from. `provider_default` covers every
 * "send nothing" case (provider-default mode, and an unknown/unsupported route
 * or a route with no rankable vocabulary); `none` marks a profile that is not
 * applicable at all.
 */
export type QualificationReasoningSource = 'ranked_selection' | 'literal_exact' | 'provider_default' | 'none';

/** Whether a profile can be executed at all. */
export type ProfileApplicability = 'applicable' | 'not_applicable';

/** A deterministic, machine-readable reason a profile is not applicable. */
export type ProfileResolutionReason = 'literal_level_not_published' | 'unrankable_requested_profile';

/** A deterministic qualification resolution of ONE CandidateProfile. */
export interface CandidateProfileResolution {
  profileMode: ProfileSelectionMode;
  requestedProfile: string | null;

  capabilityKind: ReasoningCapability['kind'];
  /** The provider's published default effort, when the route publishes one. */
  providerDefault: string | null;
  mandatory: boolean;
  defaultEnabled: boolean;
  supportedEfforts: string[];

  /** The effort the profile will transmit, or `null` to send nothing. */
  effectiveProfile: string | null;
  /** Future/runtime field: a live provider's observed effort. `null` in a deterministic plan. */
  observedProfile: string | null;
  reasoningSource: QualificationReasoningSource;
  /** The selected level is below the requested target because none was reachable. */
  floored: boolean;

  sendExplicitEffort: boolean;
  explicitEffort: string | null;

  applicability: ProfileApplicability;
  reason: ProfileResolutionReason | null;
  /** Canonical, content-free fingerprint of the capability this was resolved against. */
  profileFingerprint: string;
}

/**
 * Canonicalise a published effort list for fingerprinting: trimmed, non-empty,
 * de-duplicated and sorted with a deterministic code-unit comparator (never a
 * locale-sensitive sort).
 */
function canonicalEfforts(values: readonly string[]): string[] {
  const seen = new Set<string>();
  for (const raw of values) {
    const value = String(raw ?? '').trim();
    if (value) seen.add(value);
  }
  return Array.from(seen).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * A canonical, deterministic fingerprint of a route's reasoning capability.
 *
 * It is EVIDENCE METADATA, never trusted identity, and never contains a model
 * response, auth information or pricing. It lets a future run say "profile
 * drift detected" by comparison rather than by reinterpreting an older result.
 */
export function fingerprintProfile(capability: ReasoningCapability): string {
  if (capability.kind !== 'configurable') {
    return `v1|kind=${capability.kind}|mandatory=false|defaultEnabled=false|default=|levels=`;
  }
  return [
    'v1',
    'kind=configurable',
    `mandatory=${capability.mandatory ? 'true' : 'false'}`,
    `defaultEnabled=${capability.defaultEnabled ? 'true' : 'false'}`,
    `default=${capability.defaultEffort ?? ''}`,
    `levels=${canonicalEfforts(capability.profile.supportedEfforts).join(',')}`,
  ].join('|');
}

/** Pure equality over two fingerprints — the trivial drift-comparison helper. */
export function compareProfileFingerprint(a: string, b: string): boolean {
  return a === b;
}

interface CapabilityMeta {
  providerDefault: string | null;
  mandatory: boolean;
  defaultEnabled: boolean;
  supportedEfforts: string[];
}

function capabilityMeta(capability: ReasoningCapability): CapabilityMeta {
  if (capability.kind === 'configurable') {
    return {
      providerDefault: capability.defaultEffort,
      mandatory: capability.mandatory,
      defaultEnabled: capability.defaultEnabled,
      supportedEfforts: capability.levels.map((level) => level.value),
    };
  }
  return { providerDefault: null, mandatory: false, defaultEnabled: false, supportedEfforts: [] };
}

interface ResolutionDraft {
  effectiveProfile: string | null;
  reasoningSource: QualificationReasoningSource;
  floored: boolean;
  sendExplicitEffort: boolean;
  explicitEffort: string | null;
  applicability: ProfileApplicability;
  reason: ProfileResolutionReason | null;
}

function draft(over: Partial<ResolutionDraft>): ResolutionDraft {
  return {
    effectiveProfile: null,
    reasoningSource: 'provider_default',
    floored: false,
    sendExplicitEffort: false,
    explicitEffort: null,
    applicability: 'applicable',
    reason: null,
    ...over,
  };
}

/**
 * Resolve ONE CandidateProfile against a route's reasoning capability.
 *
 * The caller supplies the capability (in Phase B, an injected/synthetic record);
 * no provider call is made here. `nearest-supported` is rank-normalised,
 * `provider-default` sends nothing, `literal` is exact-or-not-applicable.
 */
export function resolveCandidateProfile(input: {
  profileMode: ProfileSelectionMode;
  requestedProfile: string | null;
  capability: ReasoningCapability;
}): CandidateProfileResolution {
  const { capability, profileMode } = input;
  const requestedProfile = input.requestedProfile == null ? null : String(input.requestedProfile).trim();
  const meta = capabilityMeta(capability);

  const resolved: ResolutionDraft = (() => {
    if (profileMode === 'provider-default') {
      // The route's own default is measured; nothing is transmitted.
      return draft({ reasoningSource: 'provider_default' });
    }

    if (profileMode === 'literal') {
      // EXACT OR N/A. No neighbouring rank may ever be selected here.
      const word = requestedProfile ?? '';
      if (capability.kind === 'configurable' && word && isSupportedEffort(capability, word)) {
        return draft({
          effectiveProfile: word,
          reasoningSource: 'literal_exact',
          sendExplicitEffort: true,
          explicitEffort: word,
        });
      }
      return draft({
        reasoningSource: 'none',
        applicability: 'not_applicable',
        reason: 'literal_level_not_published',
      });
    }

    // nearest-supported
    if (capability.kind !== 'configurable') {
      // UNKNOWN or UNSUPPORTED: run the route without an effort directive. Not a
      // failure — this is the MiMo/Qwen class v8 incorrectly excluded.
      return draft({ reasoningSource: 'provider_default' });
    }
    const ranked = capability.ranked;
    if (ranked.length === 0) {
      // A configurable route whose published levels are all unrankable: there is
      // no vocabulary to order, so send nothing rather than invent one.
      return draft({ reasoningSource: 'provider_default' });
    }
    const targetRank = requestedProfile === null ? null : targetRankForRequestedProfile(requestedProfile);
    if (targetRank === null) {
      // An unrankable requested word (`standard`, `deep`, …): fail clearly rather
      // than invent an ordering equivalence.
      return draft({
        reasoningSource: 'none',
        applicability: 'not_applicable',
        reason: 'unrankable_requested_profile',
      });
    }
    const selection = selectAtOrBelowRank(capability, targetRank, null);
    if (selection.value === null) {
      return draft({ reasoningSource: 'provider_default' });
    }
    return draft({
      effectiveProfile: selection.value,
      reasoningSource: 'ranked_selection',
      floored: selection.floored,
      sendExplicitEffort: true,
      explicitEffort: selection.value,
    });
  })();

  return {
    profileMode,
    requestedProfile,
    capabilityKind: capability.kind,
    providerDefault: meta.providerDefault,
    mandatory: meta.mandatory,
    defaultEnabled: meta.defaultEnabled,
    supportedEfforts: meta.supportedEfforts,
    effectiveProfile: resolved.effectiveProfile,
    observedProfile: null,
    reasoningSource: resolved.reasoningSource,
    floored: resolved.floored,
    sendExplicitEffort: resolved.sendExplicitEffort,
    explicitEffort: resolved.explicitEffort,
    applicability: resolved.applicability,
    reason: resolved.reason,
    profileFingerprint: fingerprintProfile(capability),
  };
}
