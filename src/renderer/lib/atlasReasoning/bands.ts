/**
 * The Atlas reasoning BAND — the app's own normalized scale, and the settings
 * shape the policy reads. Pure data and pure functions; no capability lookup and
 * no I/O live here, so this module is the one place the intended effort mapping
 * is written down.
 *
 * A band is NOT a provider word. `medium` means "the middle of this model's
 * reachable range", so a model with `none|low|high` and one with
 * `minimal|low|medium|high|max` are both describable without pretending the two
 * vocabularies are the same. `capability.ts` maps a band onto the levels a route
 * actually publishes.
 */

import type { TaskProfile } from '../atlasRuntime/taskProfile';

/** Atlas's normalized reasoning bands, ascending. */
export type ReasoningBand = 'minimal' | 'low' | 'medium' | 'high' | 'maximal';

export const REASONING_BANDS: readonly ReasoningBand[] = [
  'minimal',
  'low',
  'medium',
  'high',
  'maximal',
] as const;

/**
 * The canonical provider-word rank each band targets. These are the ranks from
 * `REASONING_EFFORT_ORDER`, not indices into a band array — `maximal` targets
 * `max` (rank 6), leaving `xhigh` reachable only by an explicit override.
 */
export const BAND_TARGET_RANK: Record<ReasoningBand, number> = {
  minimal: 1,
  low: 2,
  medium: 3,
  high: 4,
  maximal: 6,
};

/** What Atlas is about to do, as far as reasoning is concerned. */
export type ReasoningTaskClass =
  | 'conversation'
  | 'read'
  | 'project_work'
  | 'tool_workflow'
  | 'document_edit'
  | 'document_create'
  | 'multi_source'
  | 'complex_analysis'
  | 'critical';

/**
 * The intended band per task class — NOT "everything high".
 *
 *  conversation      a reply, no tools            → lowest useful
 *  read              a canonical read             → low
 *  project_work      normal project work          → medium
 *  tool_workflow     a tool call / its result     → medium
 *  document_edit     an ordinary artifact edit    → medium
 *  document_create   an artifact/document created → high
 *  multi_source      synthesis across sources     → high
 *  complex_analysis  deep investigation           → high
 *  critical          the hardest operation        → highest (ceiling-capped)
 */
export const BAND_FOR_TASK_CLASS: Record<ReasoningTaskClass, ReasoningBand> = {
  conversation: 'minimal',
  read: 'low',
  project_work: 'medium',
  tool_workflow: 'medium',
  document_edit: 'medium',
  document_create: 'high',
  multi_source: 'high',
  complex_analysis: 'high',
  critical: 'maximal',
};

export function bandForTaskClass(taskClass: ReasoningTaskClass): ReasoningBand {
  return BAND_FOR_TASK_CLASS[taskClass] ?? 'medium';
}

/** The user's reasoning preferences — the persisted subset the policy reads. */
export interface ReasoningSettings {
  /**
   * `auto`   — Atlas chooses per call, never above `autoCeiling`.
   * `manual` — every eligible call is pinned to `manualEffort`.
   */
  mode: 'auto' | 'manual';
  /**
   * The Auto ceiling: the highest level Atlas may choose on its own. `null`
   * means "not configured", which preserves the pre-3.79.23 safe floor.
   */
  autoCeiling: string | null;
  /** The pinned level under Manual. `null` falls back to the safe floor. */
  manualEffort: string | null;
}

export const DEFAULT_REASONING_SETTINGS: ReasoningSettings = {
  mode: 'auto',
  autoCeiling: null,
  manualEffort: null,
};

/** Signals a caller can declare about a request. */
export interface ReasoningRequestSignals {
  taskProfile?: TaskProfile;
  taskClass?: ReasoningTaskClass;
  mutating?: boolean;
  toolWorkflow?: boolean;
  readOnly?: boolean;
  multiSource?: boolean;
  /** Explicit ONE-REQUEST override (a provider effort value). Never persisted. */
  override?: string | null;
}

/**
 * Derive the policy's task class from declared signals. Deterministic and total;
 * never inspects user text.
 */
export function classForSignals(signals: ReasoningRequestSignals | undefined): ReasoningTaskClass {
  const s = signals ?? {};
  if (s.taskClass) return s.taskClass;
  // A single strong signal wins over the profile: a synthesis step of a
  // document job is a synthesis, whatever the profile says.
  if (s.multiSource) return 'multi_source';
  switch (s.taskProfile) {
    case 'document_generation':
      return 'document_create';
    case 'tool_use':
      return s.readOnly ? 'read' : 'tool_workflow';
    case 'conversation':
    default:
      if (s.toolWorkflow) return 'tool_workflow';
      if (s.mutating) return 'project_work';
      if (s.readOnly) return 'read';
      return 'conversation';
  }
}
