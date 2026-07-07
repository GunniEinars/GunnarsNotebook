/**
 * Design coordination (Samræming) register — frontend domain types.
 *
 * These DERIVE from the ts-rs–generated wire types (Rust = source of truth), so a Rust
 * field rename/retype fails compilation here. The wire `data: unknown` JSON blob is
 * narrowed to the nested shapes below. All dates are epoch-millisecond numbers (GN convention).
 */

import type {
  CoordinationMilestone as MilestoneWire,
  CoordinationInterface as InterfaceWire,
  CoordinationReadiness as ReadinessWire,
} from '../bindings';

export type TrafficLight = 'red' | 'yellow' | 'green';

// ── Enums (free-text in the DB, constrained here for the UI) ────────────────────

export const INTERFACE_STATUSES = ['not_started', 'in_progress', 'provided', 'accepted', 'blocked'] as const;
export type InterfaceStatus = (typeof INTERFACE_STATUSES)[number];

export const MILESTONE_STATUSES = ['upcoming', 'active', 'passed', 'closed'] as const;
export type MilestoneStatus = (typeof MILESTONE_STATUSES)[number];

export const READINESS_STATUSES = ['on_track', 'at_risk', 'behind'] as const;
export type ReadinessStatus = (typeof READINESS_STATUSES)[number];

export const READINESS_STATUS_LABEL: Record<ReadinessStatus, string> = {
  on_track: 'Á áætlun',
  at_risk: 'Í hættu',
  behind: 'Á eftir',
};

/** Icelandic-first labels for the UI. */
export const INTERFACE_STATUS_LABEL: Record<InterfaceStatus, string> = {
  not_started: 'Ekki hafið',
  in_progress: 'Í vinnslu',
  provided: 'Afhent',
  accepted: 'Samþykkt',
  blocked: 'Stopp',
};
export const MILESTONE_STATUS_LABEL: Record<MilestoneStatus, string> = {
  upcoming: 'Framundan',
  active: 'Virkt',
  passed: 'Lokið',
  closed: 'Lokað',
};

// ── Nested JSON shapes (stored in the `data` blob) ──────────────────────────────

export interface InterfaceLogEntry {
  at: number; // ms
  note: string;
  by?: string;
}

export interface InterfaceData {
  /** Chronological update trail (standup notes, status changes). */
  log?: InterfaceLogEntry[];
  linkedRiskId?: string;
  linkedTaskId?: string;
  linkedRfiId?: string;
  /** ACC/clash reference or model view id (free text — no ACC API). */
  clashRef?: string;
}

export interface MilestoneData {
  /** When true, the gate cannot be closed while any required interface is RED. */
  strictGate?: boolean;
  /** Discipline labels that must be ready for this gate. */
  requiredDisciplines?: string[];
  /** discipline label → sign-off date (ms). */
  signoff?: Record<string, number>;
}

// ── Derived front-end types ─────────────────────────────────────────────────────

export interface CoordMilestone extends Omit<MilestoneWire, 'data'> {
  data: MilestoneData;
}
export interface CoordInterface extends Omit<InterfaceWire, 'data'> {
  data: InterfaceData;
  /** UI-only enrichment. */
  milestoneName?: string;
}

/** Coerce a wire milestone (data: unknown) into the narrowed front-end type. */
export function toCoordMilestone(w: MilestoneWire): CoordMilestone {
  return { ...w, data: (w.data as MilestoneData) ?? {} };
}
export function toCoordInterface(w: InterfaceWire, milestoneName?: string): CoordInterface {
  return { ...w, data: (w.data as InterfaceData) ?? {}, milestoneName };
}

/** Readiness row (per-discipline per-gate self-report). Straight passthrough of the wire type. */
export type CoordReadiness = ReadinessWire;
