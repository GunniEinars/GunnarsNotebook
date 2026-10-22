/**
 * Atlas reasoning policy — ONE deterministic decision, made by the application.
 *
 * The model does NOT choose its own effort. Atlas does, before the request is
 * sent, from signals the app already knows: the semantic task profile, whether
 * the turn may write, whether it is a continuation, whether it is a document
 * operation. No extra model call classifies complexity.
 *
 * ── THE CONTRACT ─────────────────────────────────────────────────────────────
 *
 * The user chooses: model, mode (Auto | Manual) and — under Auto — a maximum
 * ceiling. Atlas chooses the actual effort per call and NEVER exceeds the
 * ceiling. Manual pins one level. An explicit one-request override may exceed
 * the Auto ceiling (the user asked for it deliberately) but never the model's
 * own supported levels, and never persists.
 *
 * ── RETRY IS NOT REASONING ───────────────────────────────────────────────────
 *
 * A failed request is never retried at a higher effort. Reasoning is chosen from
 * the task's complexity, not from whether the last attempt succeeded; retry
 * policy and reasoning policy are deliberately separate.
 *
 * ── PRESERVING PRIOR SEMANTICS ───────────────────────────────────────────────
 *
 * Default settings are Auto with no ceiling. In that state the policy returns the
 * model's SAFE FLOOR — byte-identical to the pre-3.79.23 bound — except on a
 * route that can switch thinking off AND offers thinking levels (DeepSeek
 * Direct): there, Auto follows the task band — conversation/read stay off,
 * tool work/edits use the lowest thinking level, and document creation uses the
 * level the band calls for — because non-thinking intermittently omitted
 * required tool arguments and a low-effort create could end empty. An upgrading
 * user's requests otherwise change only when they deliberately set a ceiling or
 * pin a level.
 */

import {
  reasoningProfileForRequest,
  type ReasoningProfile,
} from '../cloudModelCatalog';
import { useAiSettingsStore } from '../../store/useAiSettingsStore';
import {
  ceilingRankOf,
  describeReasoningCapability,
  safeFloorEffort,
  selectAtOrBelowRank,
  selectByValue,
  type ReasoningCapability,
} from './capability';
import {
  BAND_TARGET_RANK,
  bandForTaskClass,
  classForSignals,
  type ReasoningBand,
  type ReasoningRequestSignals,
  type ReasoningSettings,
  type ReasoningTaskClass,
} from './bands';
import { recordReasoningDecision } from './telemetry';

export type {
  ReasoningBand,
  ReasoningRequestSignals,
  ReasoningSettings,
  ReasoningTaskClass,
} from './bands';
export type { ReasoningCapability, ReasoningLevel } from './capability';

/** How a decision was reached — the audit trail's first column. */
export type ReasoningSource = 'none' | 'auto_floor' | 'auto' | 'manual' | 'override';

export interface ReasoningResolution {
  /** The provider effort value to send, or `null` to send nothing. */
  effort: string | null;
  source: ReasoningSource;
  taskClass: ReasoningTaskClass;
  /** The band the policy asked for (Auto), for telemetry/attribution. */
  requestedBand: ReasoningBand;
  /** The ceiling in force (Auto), or `null`. */
  ceiling: string | null;
  /** The policy could not reach the requested band and used the model floor. */
  floored: boolean;
  capabilityKind: ReasoningCapability['kind'];
}

/**
 * The Auto-with-no-ceiling floor for a TASK.
 *
 * For almost every route this is `safeFloorEffort` unchanged. The exception is
 * a route whose lowest level is `none` (thinking off) AND which offers real
 * thinking levels — DeepSeek Direct today. Live acceptance on 2026-10-22:
 *
 *   • non-thinking intermittently omitted a required structured argument
 *     (`create_artifact` without `blocks`) or a tool-result follow-up;
 *   • the lowest thinking level fixed tool use and edits, but a document CREATE
 *     once ended as an empty response after reasoning without producing a call;
 *   • the same create cases completed at `high`.
 *
 * The Auto default therefore follows the app's own task BAND on such a route:
 * a plain conversation/read stays off, ordinary tool work and edits use the
 * lowest thinking level, and document creation / synthesis use the provider's
 * next real level — never an assumed "max", and never above the band's intent.
 * An explicit Manual/ceiling choice still wins in every case.
 */
function autoFloorForTask(capability: ReasoningCapability, taskClass: ReasoningTaskClass): string | null {
  const floor = safeFloorEffort(capability);
  if (floor !== 'none') return floor;
  if (capability.kind !== 'configurable') return floor;
  const band = bandForTaskClass(taskClass);
  if (band === 'minimal' || band === 'low') return floor;
  const lowestThinking = capability.ranked.find((level) => level.value !== 'none')?.value ?? floor;
  if (band === 'medium') return lowestThinking;
  // `high`/`maximal`: use the highest reachable level AT OR BELOW high. On a
  // low/high/max route that is `high`; on a route that only offers low it is
  // `low` rather than an invented value. `max` remains a deliberate choice.
  const atHigh = selectAtOrBelowRank(capability, BAND_TARGET_RANK.high, null);
  return atHigh.value ?? lowestThinking;
}

/**
 * The PURE policy core. Given a capability, the user's settings, the task class
 * and an optional override, decide the provider effort. No I/O, no clock, no
 * settings read — which is what makes the ceiling contract exhaustively testable.
 */
export function resolveReasoningEffort(input: {
  capability: ReasoningCapability;
  settings: ReasoningSettings;
  taskClass: ReasoningTaskClass;
  override?: string | null;
}): ReasoningResolution {
  const { capability, settings, taskClass } = input;
  const requestedBand = bandForTaskClass(taskClass);
  const base = { taskClass, requestedBand, capabilityKind: capability.kind } as const;

  if (capability.kind !== 'configurable') {
    return { effort: null, source: 'none', ceiling: null, floored: false, ...base };
  }

  // 1. Explicit one-request override. May exceed the Auto ceiling — the user
  //    asked for it — but never the model's supported levels.
  const override = input.override ?? null;
  if (override) {
    const sel = selectByValue(capability, override);
    return { effort: sel.value, source: 'override', ceiling: null, floored: sel.floored, ...base };
  }

  // 2. Manual pins one level, subject only to provider capability.
  if (settings.mode === 'manual' && settings.manualEffort) {
    const sel = selectByValue(capability, settings.manualEffort);
    return { effort: sel.value, source: 'manual', ceiling: null, floored: sel.floored, ...base };
  }

  // 3. Auto with no ceiling: the model's safe floor, task-aware for a route
  //    that can turn thinking off. Simple conversation stays off; structured
  //    work starts at the lowest thinking level (see autoFloorForTask).
  const ceilingValue = settings.mode === 'auto' ? settings.autoCeiling : null;
  if (!ceilingValue) {
    return {
      effort: autoFloorForTask(capability, taskClass),
      source: 'auto_floor',
      ceiling: null,
      floored: false,
      ...base,
    };
  }

  // 4. Auto with a ceiling: pick the band, clamped to the ceiling, never above.
  //    The ceiling is normalised against the CURRENT route first, so a stale
  //    stored value cannot be transmitted.
  const ceiling = selectByValue(capability, ceilingValue);
  const clampRank = ceiling.value === null ? null : ceilingRankOf(capability, ceiling.value);
  const targetRank = BAND_TARGET_RANK[bandForTaskClass(taskClass)];
  const sel = selectAtOrBelowRank(capability, targetRank, clampRank);
  return { effort: sel.value, source: 'auto', ceiling: ceiling.value, floored: sel.floored, ...base };
}

// ── The async wrapper: the ONE entry every transport asks ────────────────────

/** A bounded provider-profile lookup, injectable so tests never touch the cache. */
export type ReasoningProfileLookup = (
  provider: string,
  model: string,
) => Promise<ReasoningProfile | null>;

/** Settings reader, injectable so the wrapper is testable without a store. */
export type ReasoningSettingsReader = () => ReasoningSettings;

let profileLookup: ReasoningProfileLookup = (provider, model) =>
  reasoningProfileForRequest(provider, model);
let settingsReader: ReasoningSettingsReader = reasoningSettingsFromStore;

/** Replace the settings reader (test seam / non-store runtime). */
export function configureReasoningSettings(reader: ReasoningSettingsReader): void {
  settingsReader = reader;
}

/** Test seam — inject a profile lookup and/or a settings reader. */
export function __setReasoningDeps(deps: {
  profiles?: ReasoningProfileLookup;
  settings?: ReasoningSettingsReader;
}): void {
  if (deps.profiles) profileLookup = deps.profiles;
  if (deps.settings) settingsReader = deps.settings;
}

/** Test seam — restore the production dependencies. */
export function __resetReasoningDeps(): void {
  profileLookup = (provider, model) => reasoningProfileForRequest(provider, model);
  settingsReader = reasoningSettingsFromStore;
}

async function capabilityForRoute(provider: string, model: string): Promise<ReasoningCapability> {
  // A route known not to expose a control never touches the catalogue.
  const provisional = describeReasoningCapability({ provider, profile: null });
  if (provisional.kind === 'unsupported') return provisional;
  if (provisional.kind === 'unknown' && provisional.reason === 'route_unknown') return provisional;
  const profile = await profileLookup(provider, model);
  return describeReasoningCapability({ provider, profile });
}

/**
 * Resolve the provider effort for ONE request. This is the single function every
 * transport calls — chat, tool continuation, artifact work, vision. It reads the
 * model's capability, the user's settings, derives the task class, applies the
 * pure core, records a content-free decision, and returns the effort.
 */
export async function resolveReasoningForRequest(request: {
  provider: string;
  model: string;
  signals?: ReasoningRequestSignals;
}): Promise<ReasoningResolution> {
  const capability = await capabilityForRoute(request.provider, request.model);
  const settings = settingsReader();
  const taskClass = classForSignals(request.signals);
  const resolution = resolveReasoningEffort({
    capability,
    settings,
    taskClass,
    override: request.signals?.override ?? null,
  });
  recordReasoningDecision({
    provider: request.provider,
    model: request.model,
    mode: request.signals?.override ? 'override' : settings.mode,
    taskClass,
    requestedBand: resolution.requestedBand,
    ceiling: resolution.ceiling,
    effective: resolution.effort,
    capability: resolution.capabilityKind,
    source: resolution.source,
    at: Date.now(),
  });
  return resolution;
}

/** Read the persisted settings the policy needs, from the AI settings store. */
export function reasoningSettingsFromStore(): ReasoningSettings {
  const s = useAiSettingsStore.getState();
  return {
    mode: s.reasoningMode === 'manual' ? 'manual' : 'auto',
    autoCeiling: s.reasoningAutoCeiling ?? null,
    manualEffort: s.reasoningManualEffort ?? null,
  };
}
