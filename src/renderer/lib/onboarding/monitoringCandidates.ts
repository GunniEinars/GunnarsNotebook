/**
 * Atlas Project Onboarding — "What should Atlas monitor?"
 *
 * The three PM workflows work well once the PM has deliberately enabled
 * monitoring, but every one of them starts from a per-row button. On a fresh (or
 * newly taken-over) project that means discovering the door one row at a time,
 * and Atlas's responsibilities stay empty until they do.
 *
 * This module is the DETERMINISTIC half of the answer: it reads the project's
 * own registers, decides which rows are eligible for a standing responsibility,
 * groups and orders them by explainable facts, marks what Atlas already owns, and
 * then creates responsibilities through the EXACT functions the row-level
 * `Monitor` buttons use. No model is involved at any point.
 *
 * What it deliberately is NOT:
 *   - not a recommendation engine: every candidate is an open deliverable or an
 *     unresolved RFI, ordered by dates and status through the shared predicates;
 *   - not a score: there is no "importance", no percentage, no ranking metric —
 *     the reason a row appears is a fact ("Due in 3 days", "Response overdue");
 *   - not a second Mission path: creation and duplicate detection live in
 *     `deliverableIssuance.ts` / `rfiResolution.ts`, which share
 *     `missionMonitoring.ts`. This module only gathers, groups and reports;
 *   - not silent: nothing is created until the PM presses the button, and a
 *     per-item outcome is reported honestly, including "already monitored".
 */

import { ipc } from '../ipc';
import { tauriAdapter } from '../tauriAdapter';
import { isOpenDeliverable, isOverdueDeliverable } from '../registerStatus';
import { isAwaitingResponse, isOverdueRfi, rfiDaysOverdue } from '../rfiStatus';
import { isResolvableRfi } from '../autonomousAgent/rfiResolution';
import { findActiveMission } from '../autonomousAgent/missionMonitoring';
import {
  DELIVERABLE_ISSUANCE_MISSION_KIND,
  deliverableIssuanceLabel,
  startDeliverableIssuanceMonitoring,
} from '../autonomousAgent/deliverableIssuance';
import {
  RFI_RESOLUTION_MISSION_KIND,
  rfiResolutionLabel,
  startRfiResolutionMonitoring,
} from '../autonomousAgent/rfiResolution';
import type { ScheduledIntent } from '../bindings';

const DAY_MS = 86_400_000;

/**
 * The "recommended now" horizon. Deliberately the SAME 7 days Project Pulse
 * uses, so the two surfaces cannot disagree about what "this week" means — a
 * third, onboarding-only deadline window would be exactly the drift the Mission
 * warning window (3 days) and this one exist to avoid. Anything open beyond it
 * is still offered, under "Other items you can monitor".
 */
export const RECOMMENDED_WINDOW_DAYS = 7;

/** Bounded presentation: the setup view must stay usable on a 300-row project. */
export const MAX_PER_GROUP = 8;

export interface MonitoringCandidate {
  entityType: 'deliverable' | 'rfi';
  entityId: string;
  /** Canonical label: "AF-102 — Burðarþolshönnun" / "RFI-031 — …". */
  label: string;
  /** Deterministic, PM-worded facts. This is the whole "why it is here". */
  facts: string[];
  /** Ordering key: 0 overdue, 1 due inside the window, 2 dated, 3 undated. */
  rank: number;
  /** Tiebreak within a rank, so the order is stable and explainable. */
  orderKey: number;
  /** True when a live Mission already owns this row. */
  alreadyMonitored: boolean;
  /** The canonical row, so creation never needs a second read or a name lookup. */
  row: Record<string, any>;
}

export interface MonitoringCandidates {
  projectId: string;
  /** Eligible and inside the window — what the PM should look at first. */
  recommended: MonitoringCandidate[];
  /** Eligible but outside the window. */
  other: MonitoringCandidate[];
  /** Already owned by Atlas. Shown for teaching, never selectable. */
  alreadyMonitored: MonitoringCandidate[];
  /** True totals, so the view never makes a project look smaller than it is. */
  totals: { recommended: number; other: number; alreadyMonitored: number };
  /** True when a group was cut down to MAX_PER_GROUP. */
  truncated: boolean;
}
/**
 * Read the project's deliverables and RFIs and derive every candidate.
 * Project-scoped by construction: both queries carry the trusted `projectId`, and
 * every row is filtered to it as well, so a decoy project's identically-coded
 * rows cannot appear.
 */
export async function loadMonitoringCandidates(
  projectId: string,
  now: number = Date.now(),
): Promise<MonitoringCandidates> {
  const horizon = now + RECOMMENDED_WINDOW_DAYS * DAY_MS;

  const [deliverables, rfis, intents] = await Promise.all([
    (tauriAdapter.invoke<any[]>('deliverable_list', { projectId }).catch(() => [])) as Promise<any[]>,
    (ipc.rfi.list(projectId).catch(() => [])) as Promise<any[]>,
    (ipc.scheduledIntent.list(projectId).catch(() => [])) as Promise<ScheduledIntent[]>,
  ]);

  const inProject = <T extends { projectId?: string | null }>(rows: T[] | null | undefined): T[] =>
    (rows ?? []).filter((r) => r?.projectId === projectId);

  const candidates: MonitoringCandidate[] = [];

  // ── Deliverables: still-open issuance work only ──────────────────────────
  for (const d of inProject(deliverables)) {
    if (!isOpenDeliverable(d)) continue; // terminal: delivered / approved / cancelled
    const due = typeof d.plannedDue === 'number' && d.plannedDue > 0 ? d.plannedDue : null;
    const facts: string[] = [];
    let rank = 3;
    let orderKey = Number.MAX_SAFE_INTEGER;

    if (isOverdueDeliverable(d, now) && due !== null) {
      const days = Math.max(1, Math.floor((now - due) / DAY_MS));
      facts.push(`Issue date passed ${days} day${days === 1 ? '' : 's'} ago`);
      rank = 0;
      orderKey = due;
    } else if (due !== null && due <= horizon) {
      const days = Math.max(0, Math.ceil((due - now) / DAY_MS));
      facts.push(days === 0 ? 'Issue date is today' : `Due in ${days} day${days === 1 ? '' : 's'}`);
      rank = 1;
      orderKey = due;
    } else if (due !== null) {
      facts.push('Issue date is further out');
      rank = 2;
      orderKey = due;
    } else {
      facts.push('Open, no issue date set');
    }
    facts.push(`Still in ${describeStatus(String(d.status))}`);

    candidates.push({
      entityType: 'deliverable',
      entityId: String(d.id),
      label: deliverableIssuanceLabel(d),
      facts,
      rank,
      orderKey,
      alreadyMonitored: !!findActiveMission(intents, DELIVERABLE_ISSUANCE_MISSION_KIND, String(d.id)),
      row: d,
    });
  }

  // ── RFIs: still awaiting a response only ─────────────────────────────────
  for (const r of inProject(rfis)) {
    // The SAME door predicate the row-level button uses: an RFI that is answered,
    // closed, rejected or cancelled has no resolution work left to hand over.
    if (!isResolvableRfi(r)) continue;
    const due = typeof r.responseDue === 'number' && r.responseDue > 0 ? r.responseDue : null;
    const facts: string[] = [];
    let rank = 3;
    let orderKey = Number.MAX_SAFE_INTEGER;

    if (isOverdueRfi(r, now) && due !== null) {
      const days = Math.max(1, rfiDaysOverdue(r, now));
      facts.push(`Response overdue by ${days} day${days === 1 ? '' : 's'}`);
      rank = 0;
      orderKey = due;
    } else if (due !== null && due <= horizon) {
      const days = Math.max(0, Math.ceil((due - now) / DAY_MS));
      facts.push(days === 0 ? 'Response due today' : `Response due in ${days} day${days === 1 ? '' : 's'}`);
      rank = 1;
      orderKey = due;
    } else if (due !== null) {
      facts.push('Response date is further out');
      rank = 2;
      orderKey = due;
    } else {
      facts.push('Open, no response date');
    }
    if (isAwaitingResponse(r)) facts.push(`Still ${describeStatus(String(r.status))}`);

    candidates.push({
      entityType: 'rfi',
      entityId: String(r.id),
      label: rfiResolutionLabel(r),
      facts,
      rank,
      orderKey,
      alreadyMonitored: !!findActiveMission(intents, RFI_RESOLUTION_MISSION_KIND, String(r.id)),
      row: r,
    });
  }

  // ── Group, order, bound ──────────────────────────────────────────────────
  const byOrder = (a: MonitoringCandidate, b: MonitoringCandidate) =>
    a.rank - b.rank || a.orderKey - b.orderKey || a.label.localeCompare(b.label);

  const eligible = candidates.filter((c) => !c.alreadyMonitored);
  const recommendedAll = eligible.filter((c) => c.rank <= 1).sort(byOrder);
  const otherAll = eligible.filter((c) => c.rank >= 2).sort(byOrder);
  const monitored = candidates.filter((c) => c.alreadyMonitored).sort(byOrder);

  return {
    projectId,
    recommended: recommendedAll.slice(0, MAX_PER_GROUP),
    other: otherAll.slice(0, MAX_PER_GROUP),
    alreadyMonitored: monitored.slice(0, MAX_PER_GROUP),
    totals: {
      recommended: recommendedAll.length,
      other: otherAll.length,
      alreadyMonitored: monitored.length,
    },
    truncated:
      recommendedAll.length > MAX_PER_GROUP ||
      otherAll.length > MAX_PER_GROUP ||
      monitored.length > MAX_PER_GROUP,
  };
}

/** Human label for a register status slug, without dragging in a second map. */
function describeStatus(status: string): string {
  const word = status.replace(/_/g, ' ').trim();
  if (!word) return 'an unknown status';
  return word.charAt(0).toUpperCase() + word.slice(1);
}

export interface MonitoringOutcome {
  /** Rows Atlas is now responsible for, as a result of this action. */
  applied: string[];
  /** Rows a live Mission already covered at WRITE time — no duplicate created. */
  skipped: { label: string; reason: string }[];
  /** Rows that could not be handed over, with the reason and any app-authored refusal. */
  failed: { label: string; reason: string; message?: string }[];
}

/**
 * Create responsibilities for the SELECTED rows.
 *
 * Every row goes through the same function its row-level `Monitor` button calls,
 * so duplicate detection, terminal refusals and canonical identity are identical
 * by construction. Duplicates are re-checked at WRITE time by those functions —
 * the checkbox state is presentation, never authority.
 *
 * Deliberately no rollback: each Mission is independent, and undoing the ones that
 * succeeded because one candidate failed would destroy responsibilities the PM
 * asked for.
 */
export async function monitorSelected(
  projectId: string,
  candidates: readonly MonitoringCandidate[],
): Promise<MonitoringOutcome> {
  const outcome: MonitoringOutcome = { applied: [], skipped: [], failed: [] };

  for (const candidate of candidates) {
    if (candidate.entityType === 'deliverable') {
      const result = await startDeliverableIssuanceMonitoring({
        projectId,
        deliverable: candidate.row as any,
      });
      if (result.ok && result.alreadyMonitoring) {
        outcome.skipped.push({ label: candidate.label, reason: 'already-monitored' });
      } else if (result.ok) {
        outcome.applied.push(candidate.label);
      } else {
        outcome.failed.push({ label: candidate.label, reason: result.reason, message: result.message });
      }
      continue;
    }

    const result = await startRfiResolutionMonitoring({ projectId, rfi: candidate.row as any });
    if (result.ok && result.alreadyMonitoring) {
      outcome.skipped.push({ label: candidate.label, reason: 'already-monitored' });
    } else if (result.ok) {
      outcome.applied.push(candidate.label);
    } else {
      outcome.failed.push({ label: candidate.label, reason: result.reason, message: result.message });
    }
  }

  return outcome;
}
