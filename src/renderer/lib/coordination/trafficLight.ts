/**
 * Traffic-light (RAG) engine for the design coordination register.
 *
 * Status is COMPUTED here at read time — never stored (same discipline as procurement v22).
 * It drives both the UI badges/heatmap AND Atlas's urgency scoring, so the rules live in
 * one place. "Bulletproof" = an overdue or blocked handoff can never quietly read green.
 */

import type { CoordInterface, CoordMilestone, TrafficLight } from './types';

export interface TrafficLightResult {
  status: TrafficLight;
  reason: string;
}

const DAY_MS = 86_400_000;
const AMBER_DAYS = 7; // a handoff due within N days with no delivery → caution

/** Whole days until `ms` (negative = overdue). null when no date. */
export function daysUntil(ms?: number | null): number | null {
  if (ms == null) return null;
  return Math.ceil((ms - Date.now()) / DAY_MS);
}

/**
 * RAG for a single cross-discipline interface (handoff).
 *  GREEN  — accepted, or provided (awaiting acceptance), or on track
 *  RED    — blocked, or overdue with no delivery
 *  YELLOW — due within AMBER_DAYS with no delivery, or a critical undated open item
 * `neededBy` on the interface overrides the gate's target date.
 */
export function calculateInterfaceTrafficLight(
  iface: CoordInterface,
  gate?: CoordMilestone | null,
): TrafficLightResult {
  if (iface.status === 'accepted') return { status: 'green', reason: 'Samþykkt' };
  if (iface.status === 'blocked') return { status: 'red', reason: 'Stopp — háð annarri grein' };
  if (iface.status === 'provided') return { status: 'green', reason: 'Afhent, bíður samþykkis' };

  // not_started / in_progress — judge by the effective due date.
  const due = iface.neededBy ?? gate?.targetDate ?? null;
  const d = daysUntil(due);
  if (d !== null) {
    if (d < 0) return { status: 'red', reason: `Á eftir áætlun um ${Math.abs(d)} d` };
    if (d <= AMBER_DAYS) return { status: 'yellow', reason: `Á gjalddaga eftir ${d} d` };
  } else if (iface.criticality >= 4 && iface.status === 'not_started') {
    return { status: 'yellow', reason: 'Mikilvæg tenging án dagsetningar' };
  }
  return { status: 'green', reason: 'Á áætlun' };
}

/**
 * Gate RAG rolls up the worst interface due at that gate (red > yellow > green).
 * A passed/closed gate is green. A gate with no interfaces is judged by its own date.
 */
export function calculateGateTrafficLight(
  gate: CoordMilestone,
  interfaces: CoordInterface[],
): TrafficLightResult {
  if (gate.status === 'passed' || gate.status === 'closed') {
    return { status: 'green', reason: 'Lokið' };
  }
  const due = interfaces.filter((i) => i.milestoneId === gate.id);
  if (due.length === 0) {
    const d = daysUntil(gate.targetDate);
    if (d !== null && d < 0) return { status: 'yellow', reason: 'Hlið liðið án skráðra tenginga' };
    return { status: 'green', reason: 'Engar tengingar skráðar' };
  }
  const results = due.map((i) => calculateInterfaceTrafficLight(i, gate));
  if (results.some((r) => r.status === 'red')) return { status: 'red', reason: 'Ein eða fleiri tengingar RAUÐAR' };
  if (results.some((r) => r.status === 'yellow')) return { status: 'yellow', reason: 'Tengingar í hættu' };
  return { status: 'green', reason: 'Allar tengingar á áætlun' };
}

/**
 * Gate-closure guard. Soft by default (warn only); a `strictGate` milestone hard-blocks
 * closure while any required interface is RED. This is the per-project "strict" toggle.
 */
export function canCloseGate(
  gate: CoordMilestone,
  interfaces: CoordInterface[],
): { ok: boolean; reason: string } {
  const rag = calculateGateTrafficLight(gate, interfaces);
  if (gate.data.strictGate && rag.status === 'red') {
    return { ok: false, reason: 'Strangt hlið: ekki hægt að loka meðan rauð tenging er opin.' };
  }
  if (rag.status === 'red') return { ok: true, reason: 'Viðvörun: rauð tenging enn opin.' };
  return { ok: true, reason: 'Í lagi.' };
}

export const TRAFFIC_LIGHT_COLOR: Record<TrafficLight, string> = {
  red: '#ef4444',
  yellow: '#f59e0b',
  green: '#22c55e',
};

export const TRAFFIC_LIGHT_CLASS: Record<TrafficLight, string> = {
  red: 'bg-red-100 text-red-700 border-red-300 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800',
  yellow: 'bg-amber-100 text-amber-700 border-amber-300 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800',
  green: 'bg-green-100 text-green-700 border-green-300 dark:bg-green-950/40 dark:text-green-300 dark:border-green-800',
};
