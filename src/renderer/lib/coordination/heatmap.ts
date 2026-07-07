/**
 * Discipline × gate readiness matrix derivation for the coordination heatmap.
 *
 * A cell prefers the PM's latest self-reported readiness (from the standup); when none
 * exists it DERIVES a RAG from the interfaces that discipline must PROVIDE for that gate,
 * so the heatmap is never blank on day one. All computed at read time — nothing stored.
 */

import type { CoordInterface, CoordMilestone, CoordReadiness, ReadinessStatus, TrafficLight } from './types';
import { calculateInterfaceTrafficLight } from './trafficLight';

export interface ReadinessCell {
  rag: TrafficLight;
  /** 0–100 when reported; null when derived only */
  percent: number | null;
  status: ReadinessStatus | null;
  source: 'reported' | 'derived' | 'none';
  blockers?: string;
}

const STATUS_RAG: Record<ReadinessStatus, TrafficLight> = {
  on_track: 'green',
  at_risk: 'yellow',
  behind: 'red',
};

/** Row labels for the heatmap = every discipline that provides or consumes a handoff. */
export function distinctDisciplines(interfaces: CoordInterface[]): string[] {
  const set = new Set<string>();
  for (const i of interfaces) {
    if (i.providerLabel) set.add(i.providerLabel);
    if (i.consumerLabel) set.add(i.consumerLabel);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'is'));
}

/** Most recent readiness row (by recordedDate) for a discipline+gate, or null. */
export function latestReadiness(
  readiness: CoordReadiness[],
  discipline: string,
  milestoneId: string,
): CoordReadiness | null {
  let best: CoordReadiness | null = null;
  for (const r of readiness) {
    if (r.disciplineLabel !== discipline || r.milestoneId !== milestoneId) continue;
    if (!best || r.recordedDate > best.recordedDate) best = r;
  }
  return best;
}

/**
 * Resolve one heatmap cell. Reported readiness wins; otherwise derive from the discipline's
 * outgoing (provider) interfaces for that gate.
 */
export function readinessCell(
  discipline: string,
  gate: CoordMilestone,
  interfaces: CoordInterface[],
  readiness: CoordReadiness[],
): ReadinessCell {
  const reported = latestReadiness(readiness, discipline, gate.id);
  if (reported) {
    const status = (reported.status as ReadinessStatus) in STATUS_RAG ? (reported.status as ReadinessStatus) : 'on_track';
    return { rag: STATUS_RAG[status], percent: reported.percent, status, source: 'reported', blockers: reported.blockers };
  }

  // Derive from interfaces this discipline must PROVIDE for this gate.
  const outgoing = interfaces.filter((i) => i.providerLabel === discipline && i.milestoneId === gate.id);
  if (outgoing.length === 0) return { rag: 'green', percent: null, status: null, source: 'none' };

  const rags = outgoing.map((i) => calculateInterfaceTrafficLight(i, gate).status);
  const rag: TrafficLight = rags.includes('red') ? 'red' : rags.includes('yellow') ? 'yellow' : 'green';
  return { rag, percent: null, status: null, source: 'derived' };
}
