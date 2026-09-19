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

export type MissionKind = 'rfi_resolution';

export interface MissionRegistryEntry {
  kind: MissionKind;
  label: string;
  targetType: 'rfi';
  /**
   * The canonical semantic events that make this Mission worth reevaluating.
   * Both are listed because the derivation emits `rfi.status_changed` for a
   * status change and `rfi.updated` for any other edit — a Mission that only
   * watched `rfi.updated` would miss the one event that matters most.
   */
  activationEvents: readonly string[];
  /** Does this Mission's objective depend on the analytical Skill at all? */
  supportsImpactMonitoring: boolean;
}

export const MISSION_REGISTRY: readonly MissionRegistryEntry[] = [
  {
    kind: 'rfi_resolution',
    label: 'RFI resolution',
    targetType: 'rfi',
    activationEvents: ['rfi.updated', 'rfi.status_changed'],
    supportsImpactMonitoring: true,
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

/** Human label for the Commitments UI; falls back to the raw kind rather than hiding the row. */
export function missionLabel(kind: string): string {
  return REGISTRY_BY_KIND.get(kind)?.label ?? kind.replace(/_/g, ' ');
}

/** Is this row a Mission at all? (`commitmentKind` is the substrate's own discriminator.) */
export function isMission(intent: ScheduledIntent): boolean {
  return intent.commitmentKind === 'mission' && !!intent.missionKind;
}

interface RfiLike {
  id: string;
  rfiNo?: string | null;
  rfiNumber?: string | null;
  subject?: string | null;
  status?: string | null;
}

/** "RFI-031 — Steypa í varðveisluhúsi", never a bare UUID. */
export function missionTargetLabel(rfi: RfiLike | null | undefined): string {
  if (!rfi) return 'the watched RFI';
  const ref = (rfi.rfiNo ?? rfi.rfiNumber ?? '').trim();
  const subject = (rfi.subject ?? '').trim();
  if (ref && subject) return `${ref} — ${subject}`;
  return ref || subject || 'the watched RFI';
}
