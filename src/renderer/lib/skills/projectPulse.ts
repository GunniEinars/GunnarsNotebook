/**
 * `project_pulse` — Skill 3, bounded inference over a DETERMINISTIC snapshot.
 *
 * "What matters in this project right now?" — a cross-register review a PM can
 * read in a couple of minutes instead of inspecting every register.
 *
 * The pipeline, and the reason for each step:
 *
 *   canonical projectId (trusted, resolved by the caller — never looked up here)
 *     → deterministic snapshot (this file's `buildPulseSnapshot`, code only)
 *     → bounded candidate set (per-category caps, totals preserved)
 *     → OPTIONAL cloud synthesis (Flash-Lite; picks and explains, never invents)
 *     → reference validation (every key must exist in the snapshot)
 *     → PM-facing Pulse
 *
 * WHAT THE MODEL MAY DO: prioritise the candidates it was given, connect two of
 * them, and explain why one matters. WHAT IT MAY NOT DO: name a record that was
 * not in the packet, invent a date, a score or a causal link. Every reference is
 * resolved back to the canonical row and the label shown is the snapshot's own —
 * the model contributes the REASON, never the identity.
 *
 * Deliberately NOT here:
 *   - No health score, no percentage, no risk score. `observationLayer`'s
 *     `healthScore`/`urgencyScore` exist for the autonomous loop's internal
 *     ordering; surfacing either as a project metric would be false precision
 *     (brief §13). Severity in this file exists ONLY to sort candidates.
 *   - No writes. The snapshot reads registers; it never calls `toolExecutor`.
 *   - No fresh RFI impact analysis. A Mission's already-validated
 *     `missionLastImpact` is reused (brief §27); the Pulse consumes state, it
 *     does not multiply model calls.
 *   - No local (4B) synthesis. A broad cross-register professional judgement is
 *     exactly what the Foundation's own measurements say the CPU model cannot
 *     deliver before the user gives up, so local/offline shows the deterministic
 *     review plus a truthful limitation instead of stalling (brief §30).
 *
 * WHY NOT `observeProject()` AS THE SOURCE: it is the loop's collector — it
 * reads emails, meetings, change orders, submittals, procurement and
 * coordination (registers the Pulse does not review), it computes a health score
 * this procedure must not surface, it carries no Mission / Inbox / "completed
 * this week" data, and its lists report no totals, so 14 overdue tasks would
 * look like the 5 shown (brief §9 forbids that). This file reads the six
 * registers it actually reviews, through the SAME shared predicates
 * `deadlineReview.ts` already uses — the established pattern for a Skill, not a
 * second observation framework.
 */

import { z } from 'zod';
import type { SkillDefinition, SkillExecutionContext } from './types';
import { ipc } from '../ipc';
import { tauriAdapter } from '../tauriAdapter';
import { cloudAvailable } from '../aiRouting';
import {
  authorizeFeatureCloudDispatch,
  featureCloudService,
} from '../featureCloudConsent';
import { extractJsonObject } from '../modelJson';
import { appWarn, appLog } from '../../store/useLogStore';
import { isCompletedTask, isOpenTask, isOverdueTask } from '../taskStatus';
import { isAnsweredRfi, isAwaitingResponse, isOverdueRfi, rfiDaysOverdue } from '../rfiStatus';
import {
  DELIVERABLE_TERMINAL_STATUSES,
  isOpenDeliverable,
  isOverdueDeliverable,
} from '../registerStatus';
import { isOpenRisk, RISK_LEVEL_LABEL, riskLevel, riskScoreOf } from '../riskStatus';
import { isMission, missionTargetLabel } from '../autonomousAgent/missions';
import { humanizeDeliverableStatus } from '../autonomousAgent/missionAttentionText';
import { loopIsLive, readCommitmentRuntimeSnapshot } from '../autonomousAgent/commitmentStatus';
import { isManageableProject } from '../projectLifecycle';
import { rfiLabel } from './deadlineReview';
import type { Task, Rfi, Deliverable, ProjectRisk } from '../bindings';

const DAY_MS = 86_400_000;

/** The Skill id, exported so a surface can name it without a second literal. */
export const PROJECT_PULSE_SKILL_ID = 'project_pulse';

/**
 * The review window, in days, applied to BOTH directions: upcoming (next N days)
 * and progress (previous N days). ONE window, so a weekly review is genuinely
 * weekly and there is no second threshold system to disagree with it.
 */
const DEFAULT_WINDOW_DAYS = 7;

/** Per-section caps for the candidates handed to synthesis. Keeps the prompt bounded. */
const MAX_CANDIDATES = 18;
const MAX_PER_SECTION = 3;

const DAY_WORD = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

// ── Output contract ──────────────────────────────────────────────────────────

const pulseItemSchema = z.object({
  entityType: z.enum(['task', 'rfi', 'deliverable', 'risk', 'event']),
  entityId: z.string(),
  /** The CANONICAL label from the snapshot — never the model's wording. */
  label: z.string(),
  /** The model's explanation, or the deterministic one in the fallback path. */
  reason: z.string(),
});
export type PulseItem = z.infer<typeof pulseItemSchema>;

const countsSchema = z.object({
  tasks: z.object({
    open: z.number(),
    overdue: z.number(),
    dueSoon: z.number(),
    blocked: z.number(),
    completedThisWindow: z.number(),
  }),
  rfis: z.object({
    awaiting: z.number(),
    overdue: z.number(),
    dueSoon: z.number(),
    answeredThisWindow: z.number(),
  }),
  deliverables: z.object({
    open: z.number(),
    overdue: z.number(),
    dueSoon: z.number(),
    issuedThisWindow: z.number(),
  }),
  risks: z.object({
    open: z.number(),
    critical: z.number(),
    high: z.number(),
  }),
  atlas: z.object({
    missionsMonitoring: z.number(),
    missionsNeedingAttention: z.number(),
    missionsCompletedThisWindow: z.number(),
    attentionUnresolved: z.number(),
  }),
  eventsUpcoming: z.number(),
});
export type PulseCounts = z.infer<typeof countsSchema>;

const outputSchema = z.object({
  headline: z.string(),
  priorities: z.array(pulseItemSchema),
  watchItems: z.array(pulseItemSchema),
  progress: z.array(pulseItemSchema),
  counts: countsSchema,
  /** How the narrative was produced. Never hidden from the PM. */
  synthesis: z.enum(['model', 'deterministic']),
  /** Why the deterministic path was used, when cloud was not the answer. */
  synthesisNote: z.string().optional(),
  windowDays: z.number(),
  generatedAt: z.number(),
  /** True when a category held more items than the bounded packet carried. */
  truncated: z.boolean(),
  /** True totals per candidate-bearing register, so "showing N of M" is honest. */
  candidateTotals: z.object({
    tasks: z.number(),
    rfis: z.number(),
    deliverables: z.number(),
    risks: z.number(),
    events: z.number(),
  }),
  /** P1-03 — whether proactive monitoring is actually live for this review. */
  atlasMonitoringActive: z.boolean(),
  /** P1-03 — paused is not the same as off; the wording must not lie. */
  atlasMonitoringPaused: z.boolean().optional(),
  /** P1-03 — a Frozen/Closed project defers its Missions; not "monitoring off". */
  atlasMonitoringParked: z.boolean().optional(),
});
export type ProjectPulseOutput = z.infer<typeof outputSchema>;

const inputSchema = z.object({
  lookaheadDays: z.number().int().min(1).max(30).default(DEFAULT_WINDOW_DAYS),
});
export type ProjectPulseInput = z.infer<typeof inputSchema>;

// ── Deterministic snapshot ───────────────────────────────────────────────────

export type PulseEntityType = PulseItem['entityType'];
export type PulseSection = 'priority' | 'watch' | 'progress';

export interface PulseCandidate {
  /** `${entityType}:${entityId}` — the ONLY key the model may reference. */
  key: string;
  entityType: PulseEntityType;
  entityId: string;
  label: string;
  /** Deterministic, PM-worded facts. Merged across sources for the same row. */
  facts: string[];
  /** Internal ordering only — never displayed, never a project metric. */
  severity: number;
  /** The deterministic section the fallback uses; a hint for the model, not a mandate. */
  suggested: PulseSection;
}

export interface PulseSnapshot {
  projectId: string;
  projectName: string;
  generatedAt: number;
  windowDays: number;
  counts: PulseCounts;
  candidates: PulseCandidate[];
  candidateTotals: ProjectPulseOutput['candidateTotals'];
  truncated: boolean;
  /**
   * P1-03 — whether proactive monitoring is live. A Mission count is a record
   * of responsibility, not proof that anything evaluates it; the evidence
   * packet must say which one it is.
   */
  atlasMonitoringActive: boolean;
  atlasMonitoringPaused: boolean;
  atlasMonitoringParked: boolean;
}

function taskLabel(t: Task): string {
  return t.title?.trim() || 'Untitled task';
}
function deliverableLabel(d: Deliverable): string {
  const ref = d.code?.trim();
  return ref ? `${ref} — ${d.title?.trim() || 'Untitled deliverable'}` : d.title?.trim() || 'Untitled deliverable';
}

/** Merge a candidate by its canonical key, so one problem is one item (brief §33). */
function upsert(
  map: Map<string, PulseCandidate>,
  entry: Omit<PulseCandidate, 'key' | 'facts'> & { facts: string[] },
): void {
  const key = `${entry.entityType}:${entry.entityId}`;
  const existing = map.get(key);
  if (!existing) {
    map.set(key, { ...entry, key, facts: [...entry.facts].slice(0, 4) });
    return;
  }
  for (const fact of entry.facts) {
    if (existing.facts.length >= 4) break;
    if (!existing.facts.includes(fact)) existing.facts.push(fact);
  }
  existing.severity = Math.max(existing.severity, entry.severity);
  // A row that is a priority for one reason stays a priority (priority > watch >
  // progress), so a later "completed this week" fact can never demote an overdue
  // task out of the review.
  const rank: Record<PulseSection, number> = { priority: 2, watch: 1, progress: 0 };
  if (rank[entry.suggested] > rank[existing.suggested]) existing.suggested = entry.suggested;
}

/**
 * Read the six registers this procedure reviews and derive every fact in code.
 * Project-scoped by construction: every query carries the trusted `projectId`,
 * and nothing is ever merged from another project.
 */
export async function buildPulseSnapshot(
  projectId: string,
  now: number,
  windowDays: number = DEFAULT_WINDOW_DAYS,
): Promise<PulseSnapshot> {
  const windowStart = now - windowDays * DAY_MS;
  const horizon = now + windowDays * DAY_MS;

  const [project, tasks, rfis, deliverables, risks, events, missions, activity] = await Promise.all([
    tauriAdapter.invoke<any>('project:get', { id: projectId }).catch(() => null),
    (ipc.task.list(projectId).catch(() => [])) as Promise<Task[]>,
    (ipc.rfi.list(projectId).catch(() => [])) as Promise<Rfi[]>,
    (tauriAdapter.invoke<Deliverable[]>('deliverable_list', { projectId }).catch(() => [])) as Promise<Deliverable[]>,
    (tauriAdapter.invoke<ProjectRisk[]>('risk:list', { projectId }).catch(() => [])) as Promise<ProjectRisk[]>,
    (tauriAdapter.invoke<any[]>('event:list', { projectId }).catch(() => [])) as Promise<any[]>,
    (ipc.scheduledIntent.list(projectId).catch(() => [])) as Promise<any[]>,
    (ipc.atlasActivity.list(projectId, true, false, 50).catch(() => [])) as Promise<any[]>,
  ]);

  // P1-03 — read the runtime BEFORE any Mission fact is composed. A persisted
  // `missionStatus: 'active'` is not "monitoring normally" while the loop is off
  // or paused.
  const commitmentRuntime = await readCommitmentRuntimeSnapshot();
  // A Frozen/Closed project's Mission is DEFERRED, so global loop state alone
  // would over-claim. The project row is already loaded above.
  const projectManageable = isManageableProject(project);
  const atlasMonitoringActive = loopIsLive(commitmentRuntime) && projectManageable;
  const atlasMonitoringPaused =
    commitmentRuntime.monitoringEnabled &&
    commitmentRuntime.loopState === 'paused' &&
    projectManageable;
  const atlasMonitoringParked = !!project && !projectManageable;

  const candidates = new Map<string, PulseCandidate>();
  const totals = { tasks: 0, rfis: 0, deliverables: 0, risks: 0, events: 0 };

  // Defence in depth for the load-bearing isolation rule. Every query above is
  // already project-scoped, and this makes the guarantee a property of THIS
  // snapshot rather than of each caller's channel: a row belonging to another
  // project can never contribute a count, a fact or a reference, whatever the
  // transport does. A row with NO project is not this project's either.
  const inProject = <T extends { projectId?: string | null }>(rows: T[] | null | undefined): T[] =>
    (rows ?? []).filter((r) => r?.projectId === projectId);

  const counts: PulseCounts = {
    tasks: { open: 0, overdue: 0, dueSoon: 0, blocked: 0, completedThisWindow: 0 },
    rfis: { awaiting: 0, overdue: 0, dueSoon: 0, answeredThisWindow: 0 },
    deliverables: { open: 0, overdue: 0, dueSoon: 0, issuedThisWindow: 0 },
    risks: { open: 0, critical: 0, high: 0 },
    atlas: { missionsMonitoring: 0, missionsNeedingAttention: 0, missionsCompletedThisWindow: 0, attentionUnresolved: 0 },
    eventsUpcoming: 0,
  };

  // ── Tasks ──────────────────────────────────────────────────────────────────
  const taskRows = inProject(tasks as Task[]);
  for (const t of taskRows) {
    const due = typeof (t as any).dueDate === 'number' ? (t as any).dueDate : null;
    if (isCompletedTask(t)) {
      const doneAt = typeof (t as any).completedAt === 'number' ? (t as any).completedAt : null;
      if (doneAt !== null && doneAt >= windowStart) {
        counts.tasks.completedThisWindow += 1;
        totals.tasks += 1;
        upsert(candidates, {
          entityType: 'task',
          entityId: t.id,
          label: taskLabel(t),
          facts: ['completed in this review window'],
          severity: 5,
          suggested: 'progress',
        });
      }
      continue;
    }
    if (!isOpenTask(t)) continue;
    counts.tasks.open += 1;
    if ((t as any).status === 'blocked') counts.tasks.blocked += 1;

    if (isOverdueTask(t as any, now) && due !== null) {
      counts.tasks.overdue += 1;
      totals.tasks += 1;
      const days = Math.max(1, Math.floor((now - due) / DAY_MS));
      upsert(candidates, {
        entityType: 'task',
        entityId: t.id,
        label: taskLabel(t),
        facts: [`overdue by ${DAY_WORD(days)}`],
        severity: 100 + days,
        suggested: 'priority',
      });
    } else if (due !== null && due <= horizon) {
      counts.tasks.dueSoon += 1;
      totals.tasks += 1;
      const days = Math.max(0, Math.ceil((due - now) / DAY_MS));
      upsert(candidates, {
        entityType: 'task',
        entityId: t.id,
        label: taskLabel(t),
        facts: [days === 0 ? 'due today' : `due in ${DAY_WORD(days)}`],
        severity: 80 - days,
        suggested: 'priority',
      });
    } else if ((t as any).status === 'blocked') {
      totals.tasks += 1;
      upsert(candidates, {
        entityType: 'task',
        entityId: t.id,
        label: taskLabel(t),
        facts: ['blocked'],
        severity: 55,
        suggested: 'watch',
      });
    }
  }

  // ── RFIs ───────────────────────────────────────────────────────────────────
  const rfiRows = inProject(rfis as Rfi[]);
  for (const r of rfiRows) {
    const due = typeof r.responseDue === 'number' ? r.responseDue : null;
    if (isAnsweredRfi(r)) {
      const answeredAt = typeof (r as any).answeredAt === 'number' ? (r as any).answeredAt : (r as any).updatedAt;
      if (typeof answeredAt === 'number' && answeredAt >= windowStart) {
        counts.rfis.answeredThisWindow += 1;
        totals.rfis += 1;
        upsert(candidates, {
          entityType: 'rfi',
          entityId: r.id,
          label: rfiLabel(r),
          facts: ['answered in this review window'],
          severity: 5,
          suggested: 'progress',
        });
      }
      continue;
    }
    if (!isAwaitingResponse(r)) continue;
    counts.rfis.awaiting += 1;

    if (isOverdueRfi(r, now) && due !== null) {
      counts.rfis.overdue += 1;
      totals.rfis += 1;
      const days = Math.max(1, rfiDaysOverdue(r, now));
      upsert(candidates, {
        entityType: 'rfi',
        entityId: r.id,
        label: rfiLabel(r),
        facts: [`response overdue by ${DAY_WORD(days)}`],
        severity: 95 + days,
        suggested: 'priority',
      });
    } else if (due !== null && due <= horizon) {
      counts.rfis.dueSoon += 1;
      totals.rfis += 1;
      const days = Math.max(0, Math.ceil((due - now) / DAY_MS));
      upsert(candidates, {
        entityType: 'rfi',
        entityId: r.id,
        label: rfiLabel(r),
        facts: [days === 0 ? 'response due today' : `response due in ${DAY_WORD(days)}`],
        severity: 75 - days,
        suggested: 'priority',
      });
    } else {
      // Open with no near date: a genuine WATCH item, not a priority.
      totals.rfis += 1;
      upsert(candidates, {
        entityType: 'rfi',
        entityId: r.id,
        label: rfiLabel(r),
        facts: [due === null ? 'open, no response date' : 'open, response date outside the window'],
        severity: 35,
        suggested: 'watch',
      });
    }
  }

  // ── Deliverables ───────────────────────────────────────────────────────────
  const deliverableRows = inProject(deliverables as Deliverable[]);
  for (const d of deliverableRows) {
    const due = typeof d.plannedDue === 'number' ? d.plannedDue : null;
    if (DELIVERABLE_TERMINAL_STATUSES.has(String(d.status))) {
      const doneAt = typeof d.actualCompletedAt === 'number' ? d.actualCompletedAt : null;
      if (doneAt !== null && doneAt >= windowStart && (d.status === 'delivered' || d.status === 'approved')) {
        counts.deliverables.issuedThisWindow += 1;
        totals.deliverables += 1;
        upsert(candidates, {
          entityType: 'deliverable',
          entityId: d.id,
          label: deliverableLabel(d),
          facts: [`issued in this review window (${humanizeDeliverableStatus(String(d.status))})`],
          severity: 5,
          suggested: 'progress',
        });
      }
      continue;
    }
    if (!isOpenDeliverable(d)) continue;
    counts.deliverables.open += 1;

    if (isOverdueDeliverable(d, now) && due !== null) {
      counts.deliverables.overdue += 1;
      totals.deliverables += 1;
      const days = Math.max(1, Math.floor((now - due) / DAY_MS));
      upsert(candidates, {
        entityType: 'deliverable',
        entityId: d.id,
        label: deliverableLabel(d),
        facts: [`issue date passed ${DAY_WORD(days)} ago`, `status: ${humanizeDeliverableStatus(String(d.status))}`],
        severity: 98 + days,
        suggested: 'priority',
      });
    } else if (due !== null && due <= horizon) {
      counts.deliverables.dueSoon += 1;
      totals.deliverables += 1;
      const days = Math.max(0, Math.ceil((due - now) / DAY_MS));
      upsert(candidates, {
        entityType: 'deliverable',
        entityId: d.id,
        label: deliverableLabel(d),
        facts: [days === 0 ? 'issue date is today' : `issue date in ${DAY_WORD(days)}`, `status: ${humanizeDeliverableStatus(String(d.status))}`],
        severity: 85 - days,
        suggested: 'priority',
      });
    }
  }

  // ── Risks (the register's own vocabulary and bands) ────────────────────────
  const riskRows = inProject(risks as ProjectRisk[]);
  for (const r of riskRows) {
    if (!isOpenRisk(r)) continue;
    counts.risks.open += 1;
    const level = riskLevel(riskScoreOf(r));
    if (level === 'critical') counts.risks.critical += 1;
    if (level === 'high') counts.risks.high += 1;
    if (level !== 'critical' && level !== 'high') continue;
    totals.risks += 1;
    upsert(candidates, {
      entityType: 'risk',
      entityId: r.id,
      label: (r as any).title?.trim() || 'Untitled risk',
      facts: [`${RISK_LEVEL_LABEL[level]} risk, still open`],
      severity: level === 'critical' ? 90 : 70,
      suggested: level === 'critical' ? 'priority' : 'watch',
    });
  }

  // ── Events (a date, not a problem → WATCH) ─────────────────────────────────
  for (const e of inProject(events)) {
    const raw = e?.startDate;
    const startMs = typeof raw === 'number' ? raw : new Date(raw).getTime();
    if (!Number.isFinite(startMs) || startMs < now || startMs > horizon) continue;
    counts.eventsUpcoming += 1;
    totals.events += 1;
    const days = Math.max(0, Math.ceil((startMs - now) / DAY_MS));
    upsert(candidates, {
      entityType: 'event',
      entityId: String(e.id),
      label: e.title?.trim() || 'Untitled event',
      facts: [days === 0 ? 'today' : `in ${DAY_WORD(days)}`],
      severity: 30 - days,
      suggested: 'watch',
    });
  }

  // ── Atlas: Missions folded onto their TARGET, never a parallel item ────────
  // A Mission's attention belongs to the row it is about: an RFI that is both
  // overdue AND escalated must read as ONE item (brief §33), not two.
  for (const m of inProject(missions)) {
    if (!isMission(m)) continue;
    const targetId = String(m.missionTargetId ?? '');
    const targetType = String(m.missionTargetType ?? '') as PulseEntityType;
    if (!targetId || !['task', 'rfi', 'deliverable'].includes(targetType)) continue;

    if (m.missionStatus === 'active' || m.missionStatus === 'needs_attention') {
      if (m.missionStatus === 'needs_attention') counts.atlas.missionsNeedingAttention += 1;
      else counts.atlas.missionsMonitoring += 1;
    }
    if (m.missionStatus === 'completed' && typeof m.updatedAt === 'number' && m.updatedAt >= windowStart) {
      counts.atlas.missionsCompletedThisWindow += 1;
    }
    if (m.missionStatus !== 'needs_attention') continue;

    const mapKey = `${targetType}:${targetId}`;
    const existing = candidates.get(mapKey);
    const label =
      existing?.label ??
      missionTargetLabel(
        (targetType === 'rfi' ? rfiRows.find((x) => x.id === targetId) : undefined) ??
          (targetType === 'deliverable' ? deliverableRows.find((x) => x.id === targetId) : undefined) ??
          (targetType === 'task' ? taskRows.find((x) => x.id === targetId) : undefined) ??
          null,
        targetType,
      );
    upsert(candidates, {
      entityType: targetType,
      entityId: targetId,
      label,
      facts: [
        atlasMonitoringActive
          ? m.missionLastImpact === 'material'
            ? 'Atlas is monitoring this and found it may affect upcoming work'
            : 'Atlas is monitoring this and needs your attention'
          : m.missionLastImpact === 'material'
            ? 'Atlas has a saved responsibility for this and found it may affect upcoming work'
            : 'Atlas has a saved responsibility for this and needs your attention',
      ],
      severity: 88,
      suggested: 'priority',
    });
  }

  // ── Unresolved Atlas attention, folded onto the same canonical keys ────────
  for (const a of inProject(activity)) {
    if (!a?.requiresAttention || a.resolvedAt !== null) continue;
    counts.atlas.attentionUnresolved += 1;
    const targetType = String(a.entityType ?? '') as PulseEntityType;
    const targetId = String(a.entityId ?? '');
    if (!targetId || !['task', 'rfi', 'deliverable', 'risk'].includes(targetType)) continue;
    const mapKey = `${targetType}:${targetId}`;
    const existing = candidates.get(mapKey);
    if (!existing) continue; // no other fact about it — do not invent an item from an alert
    if (!existing.facts.includes('needs your attention')) existing.facts.push('needs your attention');
    existing.severity = Math.max(existing.severity, 92);
    existing.suggested = 'priority';
  }

  // ── Bound the packet ───────────────────────────────────────────────────────
  const all = [...candidates.values()].map((c) => ({ ...c, facts: c.facts.slice(0, 4) }));
  const ordered = all.sort((a, b) => b.severity - a.severity);
  const bounded = ordered.slice(0, MAX_CANDIDATES);

  return {
    projectId,
    projectName: String(project?.name ?? 'this project'),
    generatedAt: now,
    windowDays,
    counts,
    candidates: bounded,
    atlasMonitoringActive,
    atlasMonitoringPaused,
    atlasMonitoringParked,
    candidateTotals: totals,
    // True when the bounded packet carried fewer rows than the project has
    // candidate-bearing ones. The COUNTS above are never truncated, so "14
    // overdue tasks" stays 14 even when only some of them became candidates —
    // the honesty requirement is that the total is never silently reduced.
    truncated: bounded.length < ordered.length,
  };
}

// ── Deterministic review (the fallback, and the ranking prior) ───────────────

/** Section the deterministic review would pick, ranked by the snapshot's severity. */
export function planDeterministicPulse(snapshot: PulseSnapshot): {
  priorities: PulseItem[];
  watchItems: PulseItem[];
  progress: PulseItem[];
} {
  const bySeverity = [...snapshot.candidates].sort((a, b) => b.severity - a.severity);
  const pick = (section: PulseSection): PulseItem[] =>
    bySeverity
      .filter((c) => c.suggested === section)
      .slice(0, MAX_PER_SECTION)
      .map((c) => ({
        entityType: c.entityType,
        entityId: c.entityId,
        label: c.label,
        reason: c.facts.join(' · '),
      }));

  const priorities = pick('priority');
  const watchItems = pick('watch');
  const progress = pick('progress');
  return { priorities, watchItems, progress };
}

// ── Cloud synthesis (bounded, reference-validated) ───────────────────────────

const SYSTEM_PROMPT = `You are given a construction project's CURRENT STATE, computed by the application, and a bounded list of CANDIDATE items, each with its own key.

Your ONLY job: choose what this project's manager should look at first, what is worth watching, and what genuinely progressed — then say why, briefly.

Rules, all mandatory:
- You may reference ONLY the candidate keys given below. NEVER invent a key, an id, a date, a number, a percentage or a health score.
- priorities: at most 3 candidates that genuinely need the manager's attention now.
- watch: at most 3 candidates that could matter but do not need action yet.
- progress: at most 3 candidates that represent real progress in this window. Omit if there is none.
- Every "reason" must be grounded in the facts shown for that candidate, in the words a project manager uses. One short sentence.
- Do not mention how this review was produced, and never mention models, skills or scores.
- Return ONLY a single JSON object, no prose, no markdown fences, matching exactly:
{"headline":"<one sentence on the main pressure, or that nothing is urgent>","priorities":[{"key":"<key>","reason":"..."}],"watch":[{"key":"<key>","reason":"..."}],"progress":[{"key":"<key>","reason":"..."}]}`;

const modelOutputSchema = z.object({
  headline: z.string().min(1),
  priorities: z.array(z.object({ key: z.string(), reason: z.string().min(1) })).max(MAX_PER_SECTION),
  watch: z.array(z.object({ key: z.string(), reason: z.string().min(1) })).max(MAX_PER_SECTION),
  progress: z.array(z.object({ key: z.string(), reason: z.string().min(1) })).max(MAX_PER_SECTION),
});

/** Render the bounded, deterministic evidence packet. Counts first — the model sees the size of the project, not just the sample. */
export function renderPulseEvidence(snapshot: PulseSnapshot): string {
  const c = snapshot.counts;
  const lines: string[] = [
    `PROJECT: ${snapshot.projectName}`,
    `REVIEW WINDOW: next ${snapshot.windowDays} days; progress = previous ${snapshot.windowDays} days`,
    '',
    'PROJECT STATE (the whole project, not only the candidates below):',
    `- tasks: ${c.tasks.open} open, ${c.tasks.overdue} overdue, ${c.tasks.dueSoon} due inside the window, ${c.tasks.blocked} blocked, ${c.tasks.completedThisWindow} completed in this window`,
    `- RFIs: ${c.rfis.awaiting} awaiting a response, ${c.rfis.overdue} overdue, ${c.rfis.dueSoon} due inside the window, ${c.rfis.answeredThisWindow} answered in this window`,
    `- deliverables: ${c.deliverables.open} open, ${c.deliverables.overdue} overdue, ${c.deliverables.dueSoon} due inside the window, ${c.deliverables.issuedThisWindow} issued in this window`,
    `- risks: ${c.risks.open} open (${c.risks.critical} critical, ${c.risks.high} high)`,
    snapshot.atlasMonitoringActive
      ? `- Atlas: ${c.atlas.missionsMonitoring} responsibilities monitoring normally, ${c.atlas.missionsNeedingAttention} needing attention, ${c.atlas.missionsCompletedThisWindow} completed in this window, ${c.atlas.attentionUnresolved} unresolved attention items`
      : snapshot.atlasMonitoringPaused
        ? `- Atlas: proactive monitoring is PAUSED — ${c.atlas.missionsMonitoring} responsibilities are saved but not being evaluated right now, ${c.atlas.missionsNeedingAttention} need attention, ${c.atlas.missionsCompletedThisWindow} completed in this window, ${c.atlas.attentionUnresolved} unresolved attention items`
        : snapshot.atlasMonitoringParked
          ? `- Atlas: this project is FROZEN, CLOSED or in an unrecognised state — ${c.atlas.missionsMonitoring} responsibilities are saved but deferred, ${c.atlas.missionsNeedingAttention} need attention, ${c.atlas.missionsCompletedThisWindow} completed in this window, ${c.atlas.attentionUnresolved} unresolved attention items`
          : `- Atlas: proactive monitoring is OFF — ${c.atlas.missionsMonitoring} responsibilities are saved but not being evaluated, ${c.atlas.missionsNeedingAttention} need attention, ${c.atlas.missionsCompletedThisWindow} completed in this window, ${c.atlas.attentionUnresolved} unresolved attention items`,
    `- upcoming project events: ${c.eventsUpcoming}`,
    '',
    'CANDIDATES (reference ONLY these keys):',
  ];
  if (snapshot.candidates.length === 0) {
    lines.push('(none — nothing in this project needs review in the current window)');
  } else {
    for (const cand of snapshot.candidates) {
      lines.push(`- key: ${cand.key} | ${cand.entityType} "${cand.label}" | ${cand.facts.join(' · ')}`);
    }
  }
  return lines.join('\n');
}

/**
 * Validate a synthesis reply against the snapshot. Every referenced key must
 * exist, no key may repeat across sections, and the ids in the result are the
 * SNAPSHOT's — the model contributes reasons, never identity.
 */
function validateSynthesis(
  raw: string,
  snapshot: PulseSnapshot,
): { headline: string; priorities: PulseItem[]; watchItems: PulseItem[]; progress: PulseItem[] } {
  const parsed = extractJsonObject(raw);
  if (parsed === null) throw new Error(`invalid_output: the review was not parseable JSON (got: ${raw.slice(0, 160)})`);
  const structural = modelOutputSchema.safeParse(parsed);
  if (!structural.success) throw new Error(`invalid_output: ${structural.error.message}`);

  const byKey = new Map(snapshot.candidates.map((c) => [c.key, c]));
  const used = new Set<string>();
  const toItems = (entries: Array<{ key: string; reason: string }>): PulseItem[] =>
    entries.map((e) => {
      const cand = byKey.get(e.key);
      if (!cand) throw new Error(`invalid_output: the review referenced "${e.key}", which is not in this project's review`);
      if (used.has(e.key)) throw new Error(`invalid_output: "${e.key}" was used twice in one review`);
      used.add(e.key);
      return {
        entityType: cand.entityType,
        entityId: cand.entityId,
        label: cand.label,
        reason: e.reason.trim().slice(0, 240),
      };
    });

  return {
    headline: structural.data.headline.trim().slice(0, 240),
    priorities: toItems(structural.data.priorities),
    watchItems: toItems(structural.data.watch),
    progress: toItems(structural.data.progress),
  };
}

async function synthesize(
  snapshot: PulseSnapshot,
  options: {
    projectId?: string;
    surface?: 'interactive' | 'headless';
    authorization?: import('../cloudConsent').TurnCloudAuthorization | null;
  } = {}
): Promise<ReturnType<typeof validateSynthesis>> {
  const packet = renderPulseEvidence(snapshot);
  const gate = await authorizeFeatureCloudDispatch({
    feature: 'project_pulse',
    subjectId: options.projectId,
    projectId: options.projectId ?? null,
    surface: options.surface ?? 'headless',
    content: packet,
    payload: [{ role: 'user', content: packet }],
    authorization: options.authorization,
  });
  if (!gate.allowed) throw new Error(gate.notice);
  const cloud = featureCloudService(gate);
  const first = await cloud.chat(packet, SYSTEM_PROMPT, { temperature: 0.2, maxTokens: 1200 });
  try {
    return validateSynthesis(first.response ?? '', snapshot);
  } catch (e) {
    appWarn('[Skill:project_pulse]', 'Review rejected (attempt 1/2)', { error: String(e) });
  }
  // ONE bounded retry, only for invalid output — the same contract
  // `rfi_impact_review` uses, and the second reply goes through exactly the same
  // validation: a retry can rescue a malformed reply, never launder an invalid one.
  const retry = await cloud.chat(
    `${packet}\n\nIMPORTANT: your previous reply was not valid JSON for this task. Reply with the JSON object and NOTHING else.`,
    SYSTEM_PROMPT,
    { temperature: 0.2, maxTokens: 1600 },
  );
  return validateSynthesis(retry.response ?? '', snapshot);
}

/**
 * The deterministic headline. Deliberately NOT a score: it names the pressure in
 * words, and says so plainly when there is none (brief §13, §36).
 */
export function deterministicHeadline(priorities: PulseItem[]): string {
  if (priorities.length === 0) return 'No urgent project issues were found in the current review window.';
  const names = priorities.map((p) => p.label).slice(0, 2).join(' and ');
  return priorities.length === 1
    ? `One item needs attention this window: ${names}.`
    : `${priorities.length} items need attention this window, starting with ${names}.`;
}

async function execute(input: ProjectPulseInput, context: SkillExecutionContext): Promise<ProjectPulseOutput> {
  const projectId = context.projectId!; // guaranteed by the executor's scope check
  const now = context.now ?? Date.now();
  const snapshot = await buildPulseSnapshot(projectId, now, input.lookaheadDays);

  let headline: string;
  let priorities: PulseItem[];
  let watchItems: PulseItem[];
  let progress: PulseItem[];
  let synthesis: ProjectPulseOutput['synthesis'];
  let synthesisNote: string | undefined;

  const deterministic = planDeterministicPulse(snapshot);
  const useCloud = cloudAvailable();

  if (useCloud && snapshot.candidates.length > 0) {
    try {
      const reviewed = await synthesize(snapshot, {
        projectId,
        surface: context.surface,
        authorization: context.authorization,
      });
      headline = reviewed.headline;
      priorities = reviewed.priorities;
      watchItems = reviewed.watchItems;
      // A model that returns nothing for progress is answering honestly (there
      // may be no progress); the deterministic list is NOT silently substituted,
      // because that would attribute a claim to a review that did not make it.
      progress = reviewed.progress;
      synthesis = 'model';
    } catch (e) {
      const cause = e instanceof Error ? e.message : String(e);
      appLog('[Skill:project_pulse]', 'Cloud review unavailable — showing the deterministic review', {
        error: cause,
      });
      headline = deterministicHeadline(deterministic.priorities);
      ({ priorities, watchItems, progress } = deterministic);
      synthesis = 'deterministic';
      // A failure names its own cause. "A written review is not available" is the
      // same sentence a provider outage and an unconfigured install would produce,
      // and the two need different actions from the PM.
      synthesisNote =
        `The written review could not be produced this time (${cause.slice(0, 140)}), ` +
        'so this is the application\u2019s own summary of the project.';
    }
  } else {
    headline = deterministicHeadline(deterministic.priorities);
    ({ priorities, watchItems, progress } = deterministic);
    synthesis = 'deterministic';
    synthesisNote = useCloud
      ? 'Nothing in this project needs a written review this window.'
      : 'Cloud review is not enabled in this mode, so this is the application’s own summary of the project.';
  }

  return {
    headline,
    priorities,
    watchItems,
    progress,
    counts: snapshot.counts,
    synthesis,
    synthesisNote,
    windowDays: snapshot.windowDays,
    generatedAt: snapshot.generatedAt,
    truncated: snapshot.truncated,
    candidateTotals: snapshot.candidateTotals,
    atlasMonitoringActive: snapshot.atlasMonitoringActive,
    atlasMonitoringPaused: snapshot.atlasMonitoringPaused,
    atlasMonitoringParked: snapshot.atlasMonitoringParked,
  };
}

export const projectPulseSkill: SkillDefinition<ProjectPulseInput, ProjectPulseOutput> = {
  id: PROJECT_PULSE_SKILL_ID,
  version: 1,
  name: 'Project Pulse',
  description:
    'Review the whole project across tasks, RFIs, deliverables, risks, calendar and Atlas responsibilities, and say what matters right now. Deterministic snapshot with a bounded written review when cloud is available; read-only.',
  scope: 'project',
  execution: 'bounded_inference',
  routingHints: [
    'project pulse',
    'run project pulse',
    'what matters in this project',
    'review the project',
    'weekly project review',
    'project status review',
    'how is the project doing',
    'hvað skiptir máli í verkefninu',
    'yfirferð verkefnis',
    'stöðuyfirferð',
    'vikuleg yfirferð',
  ],
  inputSchema,
  outputSchema,
  execute,
};

/** Plain-text rendering for chat / Routine delivery — never a second model call. */
export function renderProjectPulse(output: ProjectPulseOutput): string {
  const lines: string[] = [output.headline];
  const section = (title: string, items: PulseItem[]) => {
    if (items.length === 0) return;
    lines.push('', title);
    for (const item of items) lines.push(`  • ${item.label} — ${item.reason}`);
  };
  section('Top priorities', output.priorities);
  section('Watch', output.watchItems);
  section('Progress', output.progress);

  const c = output.counts;
  lines.push(
    '',
    'Atlas responsibilities',
    `  • ${c.atlas.missionsNeedingAttention} needing attention, ${c.atlas.missionsMonitoring} responsibilities on record`,
  );
  if (c.tasks.overdue + c.rfis.overdue + c.deliverables.overdue > 0) {
    lines.push(
      'Overdue',
      `  • ${c.tasks.overdue} task(s), ${c.rfis.overdue} RFI(s), ${c.deliverables.overdue} deliverable(s)`,
    );
  }
  if (output.synthesisNote) lines.push('', output.synthesisNote);
  return lines.join('\n');
}
