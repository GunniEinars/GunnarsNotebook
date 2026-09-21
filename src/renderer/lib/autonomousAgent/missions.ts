/**
 * Atlas Missions — ATLAS_EVOLUTION_PLAN.md Delivery 6.
 *
 * A Routine says "do this repeatedly". A **Mission** says "keep responsibility
 * for this OUTCOME until it is achieved, impossible, cancelled, or needs my
 * decision". The difference is the axis of persistence: a Routine owns a
 * cadence, a Mission owns a result.
 *
 * Everything here is code-owned. There is no Mission DSL, no success
 * expression, no custom prompt, no tool allowlist: Delivery 6 proves
 * outcome-driven persistence with ONE bounded Mission type, and the application
 * decides completion from structured project data rather than asking a model.
 *
 * The Mission's durable memory is structured state (objective, target, status,
 * last observed status/impact), never accumulating free-form prompt memory — the
 * drift the brief warns about is a consequence of the latter.
 */

import type { ScheduledIntent } from '../bindings';

export type MissionStatus = 'active' | 'needs_attention' | 'completed' | 'blocked';

/** The OUTCOME vocabulary. Terminal states are exactly `completed` and `blocked`. */
export const MISSION_STATUSES: readonly MissionStatus[] = ['active', 'needs_attention', 'completed', 'blocked'];

export function isMissionStatus(value: string): value is MissionStatus {
  return (MISSION_STATUSES as readonly string[]).includes(value);
}

/** Terminal Missions are never evaluated again — the matcher and the sweep both check this. */
export function isTerminalMissionStatus(status: string): boolean {
  return status === 'completed' || status === 'blocked';
}

const MISSION_STATUS_LABELS: Record<string, string> = {
  active: 'Monitoring',
  needs_attention: 'Needs your attention',
  completed: 'Completed',
  blocked: 'Blocked',
};

export function humanizeMissionStatus(status: string): string {
  return MISSION_STATUS_LABELS[status] ?? status.replace(/_/g, ' ');
}

// ── RFI resolution: the first Mission type ──────────────────────────────────
/**
 * The register statuses that mean the objective has been ACHIEVED. Deliberately
 * a literal, tiny set read from the register vocabulary (`rfiStatus.ts`'s
 * `RFI_STATUSES` is the superset) — completion is a fact, not an interpretation.
 */
export const RFI_RESOLVED_STATUSES: readonly string[] = ['answered', 'closed'];

/**
 * Statuses where waiting can no longer achieve the objective. The mission is not
 * "completed" — it is BLOCKED, with the truth stated, because a rejected RFI
 * that the PM believes is being chased is exactly the silent failure this
 * codebase keeps writing guards against.
 */
export const RFI_UNREACHABLE_STATUSES: readonly string[] = ['rejected', 'cancelled'];

export type MissionKind = 'rfi_resolution' | 'deliverable_issuance';

/** What a type-specific evaluator reports about ONE target observation. */
export type MissionTargetOutcome = 'still_active' | 'needs_attention' | 'completed' | 'blocked';

export interface MissionTargetEvaluation {
  outcome: MissionTargetOutcome;
  /** The observed domain status — persisted for structural change detection. */
  observedStatus: string;
  /** Human-readable reason for a non-active outcome. */
  reason?: string;
  /**
   * A deadline the TYPE derives when the Mission carries none (an RFI's
   * `responseDue`, a deliverable's `plannedDue`). Persisted by the engine; never
   * re-derived from text.
   */
  derivedDeadlineAt?: number | null;
}

/** A semantic capability a Mission type may DECLARE. Application policy maps it to a tool. */
export type MissionSuggestedAction = 'create_follow_up_task';

export interface MissionRegistryEntry {
  kind: MissionKind;
  label: string;
  targetType: 'rfi' | 'deliverable';
  /**
   * What this Mission type may PROPOSE when it escalates. A semantic capability,
   * never a tool name: the shared action policy translates it, so a type can
   * never reach a tool contract directly (Delivery 9 §62/§63).
   */
  suggestedActions: readonly MissionSuggestedAction[];
  /**
   * The canonical semantic events that make this Mission worth reevaluating.
   * Both RFI events are listed because the derivation emits
   * `rfi.status_changed` for a status change and `rfi.updated` for any other
   * edit — a Mission that only watched `rfi.updated` would miss the one event
   * that matters most.
   */
  activationEvents: readonly string[];
  /** Does this Mission's objective benefit from the analytical Skill at all? */
  supportsImpactMonitoring: boolean;
  /**
   * Declares the analytical substep the SHARED engine should run. The type says
   * WHAT is needed; the engine owns running it, so no type can grow its own
   * execution path.
   */
  impactReview?: { skillId: string; lookaheadDays: number };
  /**
   * The ONLY type-specific code: observe a canonical target row and report
   * domain truth. It must not write Mission state, record Activity, notify or
   * claim — those stay with the shared engine, which is what stops a third type
   * from becoming a second implementation.
   */
  evaluateTarget: (
    target: Record<string, any>,
    intent: { missionLastImpact?: string },
    now: number,
  ) => MissionTargetEvaluation;
}

/**
 * The deliverable statuses that mean it reached the state the Mission owns. Read
 * from the REAL vocabulary in `registerStatus.ts`: both are members of
 * `DELIVERABLE_TERMINAL_STATUSES`, and the Mission test asserts
 * success ∪ impossible === terminal, so a new terminal status cannot appear
 * without being classified here.
 */
export const DELIVERABLE_SUCCESS_STATUSES: readonly string[] = ['delivered', 'approved'];

/** Withdrawn work: waiting can no longer achieve the objective. */
export const DELIVERABLE_IMPOSSIBLE_STATUSES: readonly string[] = ['cancelled'];

export const MISSION_REGISTRY: readonly MissionRegistryEntry[] = [
  {
    kind: 'rfi_resolution',
    label: 'RFI resolution',
    targetType: 'rfi',
    activationEvents: ['rfi.updated', 'rfi.status_changed'],
    supportsImpactMonitoring: true,
    impactReview: { skillId: 'rfi_impact_review', lookaheadDays: 14 },
    suggestedActions: ['create_follow_up_task'],
    evaluateTarget: (rfi) => {
      const status = String(rfi?.status ?? '');
      if (RFI_RESOLVED_STATUSES.includes(status)) {
        return { outcome: 'completed', observedStatus: status, reason: `is ${status}` };
      }
      if (RFI_UNREACHABLE_STATUSES.includes(status)) {
        return {
          outcome: 'blocked',
          observedStatus: status,
          reason: `is ${status} — the objective can no longer be met by waiting`,
        };
      }
      // Still open: the deadline is the RFI's OWN response date unless the
      // Mission was created with an explicit one (the chat tool's `deadlineAt`),
      // so re-dating the RFI is followed automatically — the same rule the
      // deliverable type applies to `plannedDue`. Without this the RFI type
      // never deadline-escalated at all.
      const responseDue =
        typeof rfi?.responseDue === 'number' && rfi.responseDue > 0 ? rfi.responseDue : null;
      return { outcome: 'still_active', observedStatus: status, derivedDeadlineAt: responseDue };
    },
  },  {
    kind: 'deliverable_issuance',
    label: 'Deliverable issuance',
    targetType: 'deliverable',
    // Delivery 5's vocabulary already carries exactly this one event, and the
    // periodic fallback covers a `plannedDue` change. No new event type was
    // added: a due-date event would be vocabulary growth without a proven need.
    activationEvents: ['deliverable.status_changed'],
    // Deliberately NO analytical substep: issuance is a structured fact, so this
    // Mission makes ZERO model calls — the useful contrast to the RFI Mission's
    // optional cloud-preferred impact analysis.
    supportsImpactMonitoring: false,
    suggestedActions: ['create_follow_up_task'],
    evaluateTarget: (deliverable) => {
      const status = String(deliverable?.status ?? '');
      const plannedDue =
        typeof deliverable?.plannedDue === 'number' && deliverable.plannedDue > 0 ? deliverable.plannedDue : null;
      if (DELIVERABLE_SUCCESS_STATUSES.includes(status)) {
        return { outcome: 'completed', observedStatus: status, reason: `reached ${status}` };
      }
      if (DELIVERABLE_IMPOSSIBLE_STATUSES.includes(status)) {
        return {
          outcome: 'blocked',
          observedStatus: status,
          reason: `was ${status} — it will not reach the issued state`,
        };
      }
      // Still open: the deadline is the deliverable's OWN planned due date unless
      // the Mission was created with an explicit one.
      return { outcome: 'still_active', observedStatus: status, derivedDeadlineAt: plannedDue };
    },
  },
] as const;

export const MISSION_KINDS: readonly MissionKind[] = MISSION_REGISTRY.map((m) => m.kind);

const REGISTRY_BY_KIND = new Map<string, MissionRegistryEntry>(MISSION_REGISTRY.map((m) => [m.kind, m]));

export function isMissionKind(value: string): value is MissionKind {
  return REGISTRY_BY_KIND.has(value);
}

export function missionEntry(kind: string): MissionRegistryEntry | undefined {
  return REGISTRY_BY_KIND.get(kind);
}

/** The entity type a Mission kind watches — ONE owner, used by matching and the UI. */
export function missionTargetTypeOf(kind: string): string | undefined {
  return REGISTRY_BY_KIND.get(kind)?.targetType;
}

/** Human label for the Commitments UI; falls back to the raw kind rather than hiding the row. */
export function missionLabel(kind: string): string {
  return REGISTRY_BY_KIND.get(kind)?.label ?? kind.replace(/_/g, ' ');
}

/** Is this row a Mission at all? (`commitmentKind` is the substrate's own discriminator.) */
export function isMission(intent: ScheduledIntent): boolean {
  return intent.commitmentKind === 'mission' && !!intent.missionKind;
}

/** The unified target shape both Mission types read — id plus the fields their evaluators use. */
export interface MissionTargetLike {
  id: string;
  status?: string | null;
  // RFI
  rfiNo?: string | null;
  rfiNumber?: string | null;
  subject?: string | null;
  responseDue?: number | null;
  // Deliverable
  title?: string | null;
  code?: string | null;
  plannedDue?: number | null;
}

/** "RFI-031 — Steypa", "AF-102 — Burðarþolshönnun", never a bare UUID. */
export function missionTargetLabel(target: MissionTargetLike | null | undefined, targetType?: string): string {
  if (!target) return targetType === 'deliverable' ? 'the watched deliverable' : 'the watched RFI';
  const ref = (target.rfiNo ?? target.rfiNumber ?? target.code ?? '').trim();
  const name = (target.subject ?? target.title ?? '').trim();
  if (ref && name) return `${ref} — ${name}`;
  return ref || name || (targetType === 'deliverable' ? 'the watched deliverable' : 'the watched RFI');
}
