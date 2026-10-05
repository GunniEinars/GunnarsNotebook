/**
 * Observation Layer — Pure data aggregation (no AI calls)
 *
 * Reads project state from the Tauri backend and produces a rich AgentObservation
 * that includes actual task content (titles, due dates, statuses) — not just counts.
 * This gives the planning AI enough context to make specific, high-value decisions
 * instead of generic ones.
 */

import { tauriAdapter } from '../tauriAdapter';
import { ipc } from '../ipc';
import type { AgentObservation, AgentTaskItem } from './types';
import { isTaskSnoozed, purgeSnoozedTasks } from './snoozeService';
import { appLog, appWarn } from '../../store/useLogStore';
import { isCompletedTask, isOpenTask } from '../taskStatus';
import { isOpenRisk, riskScoreOf } from '../riskStatus';
import { displayEmailUrgency, isActionableEmail, isUrgentEmail } from '../emailStatus';
import { getProjectProfile } from '../projectProfile';
import { isAwaitingResponse, isOverdueRfi } from '../rfiStatus';
import { isOpenDeliverable, isOverdueDeliverable, isOverdueSubmittal } from '../registerStatus';
import { manageableProjects } from '../projectLifecycle';

const DAY_MS = 24 * 60 * 60 * 1000;

function calculateHealthScore(obs: AgentObservation): number {
  let score = 100;
  score -= Math.min(obs.taskSummary.overdue * 5, 30);
  score -= Math.min(obs.stalledItems * 3, 15);
  score -= Math.min(obs.rfiSummary.overdueCount * 4, 20);
  score -= Math.min((obs.riskSummary?.criticalCount ?? 0) * 10, 20);
  score -= Math.min((obs.riskSummary?.highCount ?? 0) * 3, 12);
  score -= Math.min((obs.submittalSummary?.overdueCount ?? 0) * 4, 16);
  score -= Math.min((obs.changeOrderSummary?.stalePendingCount ?? 0) * 2, 8);
  if (obs.financeHealth?.overrun) score -= 10;
  const total = obs.taskSummary.total;
  if (total > 0 && obs.taskSummary.done / total > 0.7) score += 5;
  return Math.max(0, Math.min(100, Math.round(score)));
}
const WEEK_MS = 7 * DAY_MS;
const MONTH_MS = 30 * DAY_MS;
const STALLED_THRESHOLD_MS = WEEK_MS; // 7 days with no update = stalled

/**
 * Observe all projects — used when a goal has projectId '*' (wildcard).
 * Returns observations sorted by urgency (overdue × 3 + stalled, descending).
 *
 * Frozen and Closed projects are NOT observed. Observation feeds the planner,
 * and a planner that can see a project will eventually act on it — this is the
 * outermost of the lifecycle gates and the cheapest place to close it. The
 * inner gates (executionLayer → toolExecutor, proposals, Missions) remain, so
 * a project frozen mid-cycle is still refused at the moment of the write.
 *
 * Unmanageable projects are filtered rather than their observations discarded
 * after the fact, so no urgency score from a frozen project can influence the
 * portfolio view either.
 */
export async function observeAllProjects(): Promise<AgentObservation[]> {
  try {
    const all = await tauriAdapter.invoke<Array<{ id: string; lifecycle?: string; status?: string }>>(
      'project:list',
      undefined,
    );
    const projects = manageableProjects(all);
    if (projects.length === 0) return [];

    const observations: AgentObservation[] = [];
    for (const p of projects.slice(0, 15)) {
      try {
        const obs = await observeProject(p.id);
        observations.push(obs);
      } catch {
        // Skip failed projects silently
      }
    }

    observations.sort((a, b) => b.urgencyScore - a.urgencyScore);
    return observations;
  } catch (err) {
    appWarn('[ObservationLayer]', 'Failed to observe all projects', { error: String(err) });
    return [];
  }
}

/**
 * Observe a single project's full state.
 *
 * Returns rich content including the actual task titles, due dates, and priorities
 * of overdue, stalled, and upcoming tasks — not just aggregate counts.
 */
export async function observeProject(projectId: string): Promise<AgentObservation> {
  const now = Date.now();

  const observation: AgentObservation = {
    projectId,
    projectName: 'Unknown',
    projectDescription: undefined,
    taskSummary:    { total: 0, todo: 0, inProgress: 0, done: 0, overdue: 0 },
    deadlineSummary: { upcoming7d: 0, upcoming30d: 0, overdue: 0 },
    docSummary:     { kbCount: 0, folderAttached: false, docCount: 0 },
    briefSummary:   { hasBrief: false, phase: 'unknown', lastUpdated: null },
    stalledItems: 0,
    recentChanges: 0,
    overdueTasks:   [],
    stalledTasks:   [],
    upcomingTasks:  [],
    rfiSummary:     { openCount: 0, overdueCount: 0, topOverdue: [] },
    transmittalSummary: { pendingCount: 0, topPending: [] },
    urgencyScore:   0,
    healthScore:    100,
    riskSummary:    { openCount: 0, criticalCount: 0, highCount: 0, topRisks: [] },
    submittalSummary: { pendingReviewCount: 0, overdueCount: 0, topOverdue: [] },
    changeOrderSummary: { pendingCount: 0, stalePendingCount: 0, pendingCostImpact: 0, topPending: [] },
    procurementSummary: { packageCount: 0, packagesAtRisk: 0, bidsExpiringSoon: 0, bidsExpired: 0, overdueQueries: 0, topSignals: [] },
    coordinationSummary: { interfaceCount: 0, blockedCount: 0, overdueCount: 0, dueSoonCount: 0, gateAtRiskCount: 0, nextGate: null, topSignals: [] },
  };

  // ── Project metadata ────────────────────────────────────────────────────────
  try {
    const project = await tauriAdapter.invoke<any>('project:get', { id: projectId });
    if (project) {
      observation.projectName = project.name || 'Unknown';
      observation.projectDescription = project.description || undefined;
      // Phase 5: project status/phase is CANONICAL application state, never the
      // living brief's persisted prose. A stale legacy `project_briefs` row must
      // not present its `currentStatus` as the project's phase.
      observation.briefSummary.phase = project.status || project.lifecycle || 'unknown';
      observation.docSummary.folderAttached = !!(
        project.metadata?.attachedFolder || project.attachedFolder
      );
      observation.projectProfile = getProjectProfile(project) ?? undefined;
    }
  } catch (err) {
    appWarn('[ObservationLayer]', 'Failed to get project', { error: String(err) });
  }

  // ── Task data (the most important section) ──────────────────────────────────
  try {
    // Purge expired snoozes before each observation cycle
    purgeSnoozedTasks();

    const tasks: any[] = await tauriAdapter.invoke<any[]>('task:list', { projectId }) || [];
    const stalledCutoff = now - STALLED_THRESHOLD_MS;

    // Aggregate counts
    observation.taskSummary.total       = tasks.length;
    observation.taskSummary.todo        = tasks.filter((t) => t.status === 'todo').length;
    observation.taskSummary.inProgress  = tasks.filter((t) => t.status === 'in-progress').length;
    observation.taskSummary.done        = tasks.filter((t) => isCompletedTask(t)).length;

    // ── Overdue tasks (have a due date, still OWED, past due, not snoozed) ──
    //
    // `!isOpenTask`, not `!isCompletedTask`: `archived` is terminal but NOT
    // completed (see taskStatus.ts), so the completed-predicate counts shelved
    // work as "still owed" and inflated `deadlineSummary.overdue` — which feeds
    // `urgencyScore` directly, so Atlas escalated on work the PM had shelved.
    const overdueTasks = tasks.filter((t) => {
      if (!t.dueDate || !isOpenTask(t)) return false;
      if (isTaskSnoozed(t.id)) return false;
      return new Date(t.dueDate).getTime() < now;
    });
    observation.taskSummary.overdue     = overdueTasks.length;
    observation.deadlineSummary.overdue = overdueTasks.length;

    observation.overdueTasks = overdueTasks
      .map((t): AgentTaskItem => {
        const dueDateMs = new Date(t.dueDate).getTime();
        const daysOverdue = Math.ceil((now - dueDateMs) / DAY_MS);
        return {
          id:          t.id,
          title:       t.title || t.name || '(untitled)',
          status:      t.status,
          priority:    t.priority || null,
          dueDate:     t.dueDate,
          daysOverdue,
          description: t.description ? String(t.description).slice(0, 120) : undefined,
          assignee:    t.assignee || undefined,
        };
      })
      .sort((a, b) => (b.daysOverdue ?? 0) - (a.daysOverdue ?? 0))
      .slice(0, 10);

    // ── Stalled tasks (still owed, no update in 7+ days, not snoozed) ───────
    const stalledRaw = tasks.filter((t) => {
      if (!isOpenTask(t)) return false;
      if (isTaskSnoozed(t.id)) return false;
      const updatedAt = t.updatedAt || t.createdAt || 0;
      return updatedAt < stalledCutoff;
    });
    observation.stalledItems = stalledRaw.length;

    observation.stalledTasks = stalledRaw
      .map((t): AgentTaskItem => {
        const updatedAt = t.updatedAt || t.createdAt || 0;
        const daysSinceUpdate = Math.ceil((now - updatedAt) / DAY_MS);
        return {
          id:              t.id,
          title:           t.title || t.name || '(untitled)',
          status:          t.status,
          priority:        t.priority || null,
          dueDate:         t.dueDate || null,
          daysSinceUpdate,
          description:     t.description ? String(t.description).slice(0, 120) : undefined,
          assignee:        t.assignee || undefined,
        };
      })
      .sort((a, b) => (b.daysSinceUpdate ?? 0) - (a.daysSinceUpdate ?? 0))
      .slice(0, 8);

    // ── Upcoming tasks (due within 7 days, still owed) ───────────────────────
    const upcomingRaw = tasks.filter((t) => {
      if (!t.dueDate || !isOpenTask(t)) return false;
      const due = new Date(t.dueDate).getTime();
      return due >= now && due <= now + WEEK_MS;
    });

    observation.deadlineSummary.upcoming7d = upcomingRaw.length;
    observation.deadlineSummary.upcoming30d = tasks.filter((t) => {
      if (!t.dueDate || !isOpenTask(t)) return false;
      const due = new Date(t.dueDate).getTime();
      return due >= now && due <= now + MONTH_MS;
    }).length;

    observation.upcomingTasks = upcomingRaw
      .map((t): AgentTaskItem => {
        const due = new Date(t.dueDate).getTime();
        const daysUntilDue = Math.ceil((due - now) / DAY_MS);
        return {
          id:           t.id,
          title:        t.title || t.name || '(untitled)',
          status:       t.status,
          priority:     t.priority || null,
          dueDate:      t.dueDate,
          daysUntilDue,
          description:  t.description ? String(t.description).slice(0, 120) : undefined,
        };
      })
      .sort((a, b) => (a.daysUntilDue ?? 99) - (b.daysUntilDue ?? 99))
      .slice(0, 8);

  } catch (err) {
    appWarn('[ObservationLayer]', 'Failed to get tasks', { error: String(err) });
  }

  // ── Knowledge bases (count only — no per-KB doc queries to avoid N+1) ────────
  try {
    const linkedKbs = await tauriAdapter
      .invoke<Array<{ id: string }>>('project:getLinkedKnowledgeBases', { id: projectId })
      .catch(() => []);
    observation.docSummary.kbCount = linkedKbs?.length ?? 0;
    // docCount intentionally omitted here — N+1 queries across all KBs are too expensive
    // in a multi-project scan. kbCount alone is sufficient for the planning prompt.
    observation.docSummary.docCount = 0;
  } catch (err) {
    appWarn('[ObservationLayer]', 'Failed to get KB info', { error: String(err) });
  }

  // ── RFIs ─────────────────────────────────────────────────────────────────────
  try {
    const rfis: any[] = await tauriAdapter.invoke<any[]>('rfi:list', { projectId }).catch(() => []) || [];
    // `isAwaitingResponse`, never a hand-rolled exclusion list. The old
    // `!['closed','answered']` counted a REJECTED or CANCELLED RFI as open, so a
    // dead RFI past its response date inflated `overdueCount` — which feeds the
    // urgency score directly, and made the loop chase RFIs nobody owes an answer on.
    const openRfis = rfis.filter(isAwaitingResponse);
    observation.rfiSummary.openCount = openRfis.length;

    const overdueRfis = openRfis.filter((r) => isOverdueRfi(r, now));
    observation.rfiSummary.overdueCount = overdueRfis.length;
    observation.rfiSummary.topOverdue = overdueRfis
      .map((r) => ({
        id: r.id,
        subject: r.subject || r.rfiNo || '(no subject)',
        daysOverdue: Math.ceil((now - r.responseDue) / DAY_MS),
      }))
      .sort((a, b) => b.daysOverdue - a.daysOverdue)
      .slice(0, 5);
  } catch (err) {
    appWarn('[ObservationLayer]', 'Failed to get RFIs', { error: String(err) });
  }

  // ── Transmittals (schema v18 — proper table) ─────────────────────────────────
  try {
    const transmittals: any[] = await tauriAdapter
      .invoke<any[]>('transmittal:list', { projectId })
      .catch(() => []) || [];
    // Pending = sent but not yet approved (still in transit)
    const pending = transmittals.filter((t) =>
      t.status === 'sent' || t.status === 'under_review'
    );
    observation.transmittalSummary.pendingCount = pending.length;
    observation.transmittalSummary.topPending = pending
      .map((t) => ({
        id: t.id,
        title: t.title || '(untitled)',
        daysSent: t.sentDate ? Math.ceil((now - t.sentDate) / DAY_MS) : 0,
      }))
      .sort((a, b) => b.daysSent - a.daysSent)
      .slice(0, 5);
  } catch (err) {
    appWarn('[ObservationLayer]', 'Failed to get transmittals', { error: String(err) });
  }

  // ── Brief status (legacy existence only; NOT authoritative context) ────────
  //
  // Phase 5: the living brief is a transient projection, not project truth. A
  // legacy `project_briefs` row is recorded as existing (informational) so the
  // brief stays inspectable, but its persisted prose is NEVER used as the
  // project's phase — that comes from canonical project state above.
  try {
    const briefData = await ipc.projectBrief.load<any>(projectId).catch(() => null);
    if (briefData) {
      observation.briefSummary.hasBrief = true;
      observation.briefSummary.lastUpdated = briefData.updatedAt || briefData.lastUpdated || null;
    }
  } catch {
    // Brief may not exist yet — not an error
  }

  // ── Discipline hours health ─────────────────────────────────────────────────
  try {
    const summary = await tauriAdapter
      .invoke<any>('discipline:get_summary', { projectId })
      .catch(() => null);
    if (summary && summary.totalBudgetHours > 0) {
      const budgetTotal = summary.totalBudgetHours as number;
      const actualSpend = summary.totalActualHours as number;
      const variancePercent = budgetTotal > 0
        ? ((actualSpend - budgetTotal) / budgetTotal) * 100
        : 0;
      observation.financeHealth = {
        budgetTotal,
        actualSpend,
        variancePercent: Math.round(variancePercent * 10) / 10,
        overrun: summary.overrun as boolean || variancePercent > 15,
      };
    }
  } catch {
    // Discipline table may not exist for this project — not an error
  }

  // ── Risks ──────────────────────────────────────────────────────────────────
  try {
    const risks: any[] = await tauriAdapter.invoke<any[]>('risk:list', { projectId }).catch(() => []) || [];
    // `isOpenRisk`, not `status === 'open'` — a risk under active mitigation
    // must still drive urgency, or the loop never escalates the worst exposure.
    const openRisks = risks.filter(isOpenRisk);
    const riskScore = (r: any): number => riskScoreOf(r);
    observation.riskSummary = {
      openCount: openRisks.length,
      criticalCount: openRisks.filter((r) => riskScore(r) >= 15).length,
      highCount: openRisks.filter((r) => { const s = riskScore(r); return s >= 9 && s < 15; }).length,
      topRisks: openRisks
        .filter((r) => riskScore(r) >= 9)
        .sort((a, b) => riskScore(b) - riskScore(a))
        .slice(0, 5)
        .map((r) => ({ id: r.id, title: r.title || '(untitled)', score: riskScore(r) })),
    };
  } catch {
    // Risk table may not exist yet — not an error
  }

  // ── Submittals ─────────────────────────────────────────────────────────────
  try {
    const submittals: any[] = await tauriAdapter.invoke<any[]>('submittal:list', { projectId }).catch(() => []) || [];
    const overdueSubmittals = submittals.filter((s) => isOverdueSubmittal(s, now));
    const pendingReview = submittals.filter((s) =>
      s.status === 'submitted' || s.status === 'under_review'
    );
    observation.submittalSummary = {
      pendingReviewCount: pendingReview.length,
      overdueCount: overdueSubmittals.length,
      topOverdue: overdueSubmittals
        .map((s) => ({
          id: s.id,
          title: s.title || s.submittalNumber || '(untitled)',
          daysOverdue: Math.ceil((now - s.dueDate) / DAY_MS),
        }))
        .sort((a, b) => b.daysOverdue - a.daysOverdue)
        .slice(0, 5),
    };
  } catch {
    // Submittal table may not exist yet — not an error
  }


  // ── Correspondence (email intel) ───────────────────────────────────────────
  // Four registers the loop never read: the inbox, the meeting record, the
  // deliverables board and the calendar. "What will burn me this week?" was
  // being answered without looking at any of them — on the live project that
  // hid 18 email-intel rows and 34 notes while the agent re-nudged one task
  // fifteen times. Each block renders ids, so the signal is actionable.
  try {
    const emails: any[] = await tauriAdapter.invoke<any[]>('emailIntel:list', { projectId }).catch(() => []) || [];
    // Via `emailStatus.ts`, not a string compare: a row carrying `medium` (or
    // any other unrecognised urgency) was counted as neither action-required nor
    // urgent, so it dropped out of the loop's urgency score entirely — the same
    // silent zero `riskStatus.ts` and `rfiStatus.ts` were written to stop.
    const live = emails.filter((e) => isActionableEmail(e.urgency));
    if (emails.length > 0) {
      observation.emailSummary = {
        actionRequiredCount: emails.filter((e) => displayEmailUrgency(e.urgency) === 'action_required').length,
        urgentCount: emails.filter((e) => isUrgentEmail(e.urgency)).length,
        topSignals: live
          .map((e) => ({
            id: e.id,
            subject: e.subject || '(no subject)',
            sender: e.senderName || e.senderCompany || 'unknown sender',
            daysOld: Math.max(0, Math.floor((now - (e.receivedAt ?? e.createdAt ?? now)) / DAY_MS)),
            urgency: displayEmailUrgency(e.urgency),
          }))
          .sort((a, b) => b.daysOld - a.daysOld)
          .slice(0, 5),
      };
    }
  } catch {
    // email_intel may not exist yet — not an error
  }

  // ── Meeting commitments ────────────────────────────────────────────────────
  try {
    const meetings: any[] = await tauriAdapter.invoke<any[]>('meetingMinutes:list', { projectId }).catch(() => []) || [];
    if (meetings.length > 0) {
      const sorted = [...meetings].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      const lastAt = sorted[0]?.createdAt ?? null;

      // Action items live in the `data` JSON blob (FS-013-05 shape). Read the
      // two most recent meetings — older commitments belong to the task board.
      const openActionItems: Array<{ meetingNo: string; text: string; owner: string }> = [];
      for (const m of sorted.slice(0, 2)) {
        let data: any = {};
        try { data = typeof m.data === 'string' ? JSON.parse(m.data) : (m.data ?? {}); } catch { data = {}; }
        const items = Array.isArray(data.actionItems) ? data.actionItems : [];
        for (const it of items) {
          const done = it?.status === 'done' || it?.completed === true;
          if (done) continue;
          const text = String(it?.text ?? it?.description ?? it?.title ?? '').trim();
          if (!text) continue;
          openActionItems.push({
            meetingNo: m.meetingNo || m.meetingTitle || '(meeting)',
            text: text.slice(0, 120),
            owner: String(it?.owner ?? it?.assignee ?? '').trim(),
          });
          if (openActionItems.length >= 6) break;
        }
        if (openActionItems.length >= 6) break;
      }

      observation.meetingSummary = {
        recordedCount: meetings.length,
        daysSinceLast: lastAt ? Math.floor((now - lastAt) / DAY_MS) : null,
        openActionItems,
      };
    }
  } catch {
    // meeting_minutes may not exist yet — not an error
  }

  // ── Deliverables (Afurðir) ─────────────────────────────────────────────────
  try {
    const dels: any[] = await tauriAdapter.invoke<any[]>('deliverable_list', { projectId }).catch(() => []) || [];
    if (dels.length > 0) {
      const open = dels.filter(isOpenDeliverable);
      const overdue = open.filter((d) => isOverdueDeliverable(d, now));
      observation.deliverableSummary = {
        openCount: open.length,
        overdueCount: overdue.length,
        topOverdue: overdue
          .map((d) => ({
            id: d.id,
            title: d.title || '(untitled)',
            code: d.code || '',
            daysOverdue: Math.ceil((now - d.plannedDue) / DAY_MS),
          }))
          .sort((a, b) => b.daysOverdue - a.daysOverdue)
          .slice(0, 5),
      };
    }
  } catch {
    // project_deliverables may not exist yet — not an error
  }

  // ── Calendar (what is about to land) ───────────────────────────────────────
  try {
    const events: any[] = await tauriAdapter.invoke<any[]>('event:list', { projectId }).catch(() => []) || [];
    const horizon = now + 7 * DAY_MS;
    const upcoming = events
      .filter((e) => {
        const startMs = typeof e.startDate === 'number' ? e.startDate : new Date(e.startDate).getTime();
        return Number.isFinite(startMs) && startMs >= now && startMs <= horizon;
      })
      .map((e) => {
        const startMs = typeof e.startDate === 'number' ? e.startDate : new Date(e.startDate).getTime();
        return {
          id: e.id,
          title: e.title || '(untitled)',
          daysUntil: Math.max(0, Math.ceil((startMs - now) / DAY_MS)),
          type: e.type || 'other',
        };
      })
      .sort((a, b) => a.daysUntil - b.daysUntil);

    if (upcoming.length > 0) {
      observation.calendarSummary = { next7dCount: upcoming.length, upcoming: upcoming.slice(0, 6) };
    }
  } catch {
    // events may not exist yet — not an error
  }

  // ── Recorded connections between records (entity_links, v25) ───────────────
  // Atlas could CREATE a link and never read one back, which leaves downstream
  // impact exactly as inferable-from-prose as before the table existed. Labels
  // are resolved here so the prompt says "RFI-007 affects Steypuvinna", not two
  // UUIDs the model cannot reason about.
  try {
    const links: any[] = (await tauriAdapter.invoke<any[]>('entity_link_list', { projectId }).catch(() => [])) || [];
    if (links.length > 0) {
      const label = async (type: string, id: string): Promise<string> => {
        try {
          if (type === 'task') {
            const t = await tauriAdapter.invoke<any>('task:get', { id }).catch(() => null);
            return t?.title ?? id.slice(0, 8);
          }
          if (type === 'rfi') {
            const rs = (await tauriAdapter.invoke<any[]>('rfi:list', { projectId }).catch(() => [])) || [];
            const r = rs.find((x: any) => x.id === id);
            return r ? (r.rfiNo || r.subject || id.slice(0, 8)) : id.slice(0, 8);
          }
          if (type === 'deliverable') {
            const ds = (await tauriAdapter.invoke<any[]>('deliverable_list', { projectId }).catch(() => [])) || [];
            const d = ds.find((x: any) => x.id === id);
            return d ? (d.code || d.title || id.slice(0, 8)) : id.slice(0, 8);
          }
        } catch { /* fall through to the id fragment */ }
        return id.slice(0, 8);
      };

      const edges = [];
      for (const l of links.slice(0, 8)) {
        edges.push({
          fromType: l.fromType,
          fromLabel: await label(l.fromType, l.fromId),
          relation: l.relation,
          toType: l.toType,
          toLabel: await label(l.toType, l.toId),
        });
      }
      observation.linkSummary = { count: links.length, edges };
    }
  } catch {
    // entity_links may not exist yet on an un-migrated DB — not an error
  }

  // ── Change Orders / Tilkynningar (contract variations awaiting client) ──────
  // Money awaiting a client decision. A submitted CO/Tilkynning that sits for weeks
  // is unconfirmed revenue + open scope — exactly what a PM assistant should chase.
  try {
    const cos: any[] = await tauriAdapter.invoke<any[]>('co:list', { projectId }).catch(() => []) || [];
    const pending = cos.filter((c) => c.status === 'submitted' || c.status === 'under_review');
    const STALE_CO_DAYS = 14;
    const isTilk = (c: any): boolean => {
      try { return JSON.parse(c.notes || '{}').subtype === 'tilkynning'; } catch { return false; }
    };
    const withWait = pending.map((c) => {
      const daysWaiting = c.dateRaised ? Math.ceil((now - c.dateRaised) / DAY_MS) : 0;
      const num = c.coNumber ? String(c.coNumber) : '';
      const title = c.title || '(untitled)';
      return {
        id: c.id,
        label: num ? `${num} — ${title}` : title,
        costImpact: typeof c.costImpact === 'number' ? c.costImpact : 0,
        daysWaiting,
        isTilkynning: isTilk(c),
      };
    });
    observation.changeOrderSummary = {
      pendingCount: pending.length,
      stalePendingCount: withWait.filter((c) => c.daysWaiting > STALE_CO_DAYS).length,
      pendingCostImpact: withWait.reduce((sum, c) => sum + c.costImpact, 0),
      topPending: withWait.sort((a, b) => b.daysWaiting - a.daysWaiting).slice(0, 5),
    };
  } catch {
    // change_orders table may not exist yet — not an error
  }

  // ── Procurement (tendering) — bid validity is the key risk signal ──────────
  // Cheap-first: one package-list query. Only when a project actually HAS tender
  // packages do we pay for the bidder query + the procurement module import + the
  // traffic-light maths. Projects with no procurement cost just one empty list read.
  try {
    const pkgsRaw = await tauriAdapter.invoke<any[]>('procurementPackage:list', { projectId }).catch(() => []);
    if (pkgsRaw && pkgsRaw.length > 0) {
      const { toProcPackage, toProcBidder, calculateProcurementKPIs, collectProcurementRiskSignals } =
        await import('../procurement');
      const bidsRaw = await tauriAdapter.invoke<any[]>('procurementBidder:list', { projectId }).catch(() => []);
      const pkgs = pkgsRaw.map((p) => toProcPackage(p));
      const bids = (bidsRaw || []).map(toProcBidder);
      const kpis = calculateProcurementKPIs(pkgs, bids);
      const signals = collectProcurementRiskSignals(pkgs, bids);
      observation.procurementSummary = {
        packageCount: kpis.totalPackages,
        packagesAtRisk: kpis.packagesAtRisk,
        bidsExpiringSoon: kpis.bidsExpiringIn14Days,
        bidsExpired: kpis.bidsExpired,
        overdueQueries: kpis.overdueQueries,
        // Keep the bidder id — update_bidder is the suggested follow-up and needs it.
        topSignals: signals.slice(0, 5).map((s) => `[bidder id:${s.bidderId}] ${s.message}`),
      };
    }
  } catch {
    // Procurement tables may not exist yet — not an error
  }

  // ── Design coordination (Samræming) — blocked/overdue handoffs are the signal ──
  // Cheap-first: one interface-list query. Only when a project HAS interfaces do we
  // pay for the milestone list + traffic-light maths.
  try {
    const ifsRaw = await tauriAdapter.invoke<any[]>('coordinationInterface:list', { projectId }).catch(() => []);
    if (ifsRaw && ifsRaw.length > 0) {
      const { toCoordInterface, toCoordMilestone, calculateInterfaceTrafficLight, calculateGateTrafficLight, daysUntil } =
        await import('../coordination');
      const msRaw = await tauriAdapter.invoke<any[]>('coordinationMilestone:list', { projectId }).catch(() => []);
      const gates = (msRaw || []).map(toCoordMilestone);
      const gateById = new Map(gates.map((g: any) => [g.id, g]));
      const ifaces = ifsRaw.map((i) => toCoordInterface(i, i.milestoneId ? gateById.get(i.milestoneId)?.name : undefined));

      let blocked = 0, overdue = 0, dueSoon = 0;
      const signals: string[] = [];
      for (const i of ifaces) {
        const rag = calculateInterfaceTrafficLight(i, i.milestoneId ? gateById.get(i.milestoneId) : null);
        // The id travels with the signal: the planning prompt tells Atlas to clear a
        // blocked handoff with update_interface, which is uncallable without one.
        if (i.status === 'blocked') { blocked++; signals.push(`STOPP: [id:${i.id}] ${i.providerLabel}→${i.consumerLabel} "${i.title}"`); }
        else if (rag.status === 'red') { overdue++; signals.push(`Á eftir: [id:${i.id}] ${i.providerLabel}→${i.consumerLabel} "${i.title}" (${rag.reason})`); }
        else if (rag.status === 'yellow') { dueSoon++; }
      }
      const openGates = gates.filter((g: any) => g.status !== 'passed' && g.status !== 'closed');
      const gateAtRisk = openGates.filter((g: any) =>
        calculateGateTrafficLight(g, ifaces.filter((i: any) => i.milestoneId === g.id)).status === 'red').length;
      const next = openGates.filter((g: any) => g.targetDate).sort((a: any, b: any) => a.targetDate - b.targetDate)[0];

      observation.coordinationSummary = {
        interfaceCount: ifaces.length,
        blockedCount: blocked,
        overdueCount: overdue,
        dueSoonCount: dueSoon,
        gateAtRiskCount: gateAtRisk,
        nextGate: next ? { name: next.name, daysUntil: daysUntil(next.targetDate) } : null,
        topSignals: signals.slice(0, 5),
      };
    }
  } catch {
    // Coordination tables may not exist yet — not an error
  }

  // ── Site photos (safety/quality documentation) ─────────────────────────────
  try {
    const { listPhotos } = await import('../photoDocumentationService');
    const photos: any[] = await listPhotos({ projectId }).catch(() => []) || [];
    const criticalSafety = photos.filter((p) =>
      p.aiAnalysis?.safetyConcerns?.some((c: any) => c.severity === 'high' || c.severity === 'critical')
    );
    observation.photoSummary = {
      flaggedCount: photos.filter((p) => p.status === 'flagged').length,
      criticalSafetyCount: criticalSafety.length,
    };
  } catch {
    // Photo store may be empty — not an error
  }

  // ── Urgency score ───────────────────────────────────────────────────────────
  // Weights: overdue tasks ×3, stalled ×1, upcoming7d ×2, overdue RFIs ×4 (contract-level),
  // critical risks ×5, high risks ×2, overdue submittals ×2, critical-safety photos ×5 (safety-first),
  // flagged photos ×2, finance: graduated (15-25%→2, 25-40%→4, >40%→6), transmittals not scored
  const vp = observation.financeHealth?.variancePercent ?? 0;
  const financeUrgency = vp > 40 ? 6 : vp > 25 ? 4 : vp > 15 ? 2 : 0;
  const riskUrgency =
    (observation.riskSummary?.criticalCount ?? 0) * 5 +
    (observation.riskSummary?.highCount ?? 0) * 2;
  const submittalUrgency = (observation.submittalSummary?.overdueCount ?? 0) * 2;
  const photoUrgency =
    (observation.photoSummary?.criticalSafetyCount ?? 0) * 5 +
    (observation.photoSummary?.flaggedCount ?? 0) * 2;
  // Procurement: expired bid validity ×5 (irrecoverable — must re-tender), expiring ≤14d ×3,
  // overdue bidder query ×2. Mirrors the contract-critical weighting of RFIs/risks.
  const procurementUrgency =
    (observation.procurementSummary?.bidsExpired ?? 0) * 5 +
    (observation.procurementSummary?.bidsExpiringSoon ?? 0) * 3 +
    (observation.procurementSummary?.overdueQueries ?? 0) * 2;
  // Change orders: a variation awaiting a client decision >14d is unconfirmed
  // revenue/scope — worth a follow-up nudge (×2, same weight as an overdue submittal).
  const changeOrderUrgency = (observation.changeOrderSummary?.stalePendingCount ?? 0) * 2;
  // Coordination: a blocked/overdue cross-discipline handoff stalls another discipline
  // (contract-critical, like an overdue RFI) ×4; a gate at risk ×3; due-soon handoff ×1.
  const coordinationUrgency =
    (observation.coordinationSummary?.blockedCount ?? 0) * 4 +
    (observation.coordinationSummary?.overdueCount ?? 0) * 4 +
    (observation.coordinationSummary?.gateAtRiskCount ?? 0) * 3 +
    (observation.coordinationSummary?.dueSoonCount ?? 0) * 1;
  observation.urgencyScore =
    observation.taskSummary.overdue * 3 +
    observation.stalledItems * 1 +
    observation.deadlineSummary.upcoming7d * 2 +
    observation.rfiSummary.overdueCount * 4 +
    financeUrgency + riskUrgency + submittalUrgency + photoUrgency + procurementUrgency + changeOrderUrgency + coordinationUrgency;

  observation.healthScore = calculateHealthScore(observation);

  appLog(
    '[ObservationLayer]',
    `"${observation.projectName}": ${observation.taskSummary.total} tasks | ` +
    `${observation.taskSummary.overdue} overdue | ${observation.stalledItems} stalled | ` +
    `${observation.deadlineSummary.upcoming7d} due 7d | urgency=${observation.urgencyScore} | health=${observation.healthScore}`
  );

  // Record daily health snapshot — fire-and-forget, never blocks observation
  tauriAdapter.invoke('project_health_history_record', {
    projectId: observation.projectId,
    healthScore: observation.healthScore,
    urgencyScore: observation.urgencyScore,
    overdueTasks: observation.taskSummary.overdue,
    overdueRfis: observation.rfiSummary.overdueCount,
  }).catch(() => { /* non-fatal */ });

  // ── 7-day health trend (gives Atlas trajectory, not just today's snapshot) ──
  try {
    const history: any[] = await tauriAdapter
      .invoke<any[]>('project_health_history_get', { projectId, daysBack: 7 })
      .catch(() => []) || [];

    if (history.length >= 2) {
      const scores = history
        .sort((a, b) => (a.recordedDate > b.recordedDate ? 1 : -1))
        .map((h) => h.healthScore as number);

      const oldest = scores[0];
      const newest = scores[scores.length - 1];
      const delta = newest - oldest;

      // Count consecutive declining days (last N entries each lower than previous)
      let consecutiveDecliningDays = 0;
      for (let i = scores.length - 1; i > 0; i--) {
        if (scores[i] < scores[i - 1]) consecutiveDecliningDays++;
        else break;
      }

      observation.healthTrend = {
        scores,
        delta: Math.round(delta),
        direction: delta > 3 ? 'improving' : delta < -3 ? 'declining' : 'stable',
        worstScore: Math.min(...scores),
        consecutiveDecliningDays,
      };
    }
  } catch {
    // Non-fatal — trend is optional context
  }

  // ── Meeting action items from last meeting (Phase 1c) ────────────────────────
  // Pass ALL action items — Atlas has full project context and can judge which are done.
  // Fuzzy cross-referencing against task titles was too fragile and produced false negatives.
  // Meeting minutes live in the v21 `meeting_minutes` table; the agenda items[] array
  // (each with actionBy/dateRequired) is the action-item source.
  try {
    const records = (await ipc.meetingMinutes.list(projectId).catch(() => []))
      .slice()
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    if (records.length > 0) {
      const lastMeeting = records[0];
      const mm = (lastMeeting.data ?? {}) as any;
      const items: any[] = Array.isArray(mm.items) ? mm.items : [];

      if (items.length > 0) {
        const meetingDate = lastMeeting.meetingDate || mm.date || lastMeeting.createdAt;
        const daysAgo = meetingDate
          ? Math.floor((Date.now() - new Date(meetingDate).getTime()) / DAY_MS)
          : null;

        // Only surface meetings from the last 14 days — older ones are noise.
        // Prefer items that carry an owner or were carried forward (isNew === false).
        if (daysAgo === null || daysAgo <= 14) {
          const actionable = items.filter((i) => i.actionBy || i.isNew === false);
          observation.incompleteActionItems = (actionable.length ? actionable : items)
            .slice(0, 8)
            .map((item: any) => ({
              text: item.topic || item.content || item.text || '(unnamed)',
              assignedTo: item.actionBy || item.assignedTo || item.owner || undefined,
              dueDate: item.dateRequired || item.dueDate || item.deadline || undefined,
              _meetingDaysAgo: daysAgo,
            } as any));
        }
      }
    }
  } catch {
    // Non-fatal
  }

  return observation;
}

/**
 * Detect cross-project patterns from a set of observations.
 * Returns human-readable pattern strings for injection into the planning prompt.
 */
export function detectPortfolioPatterns(observations: AgentObservation[]): string[] {
  const patterns: string[] = [];
  if (observations.length < 2) return patterns;

  // Pattern 1: Multiple projects with overdue RFIs from the same general area
  const overdueRfiProjects = observations.filter((o) => o.rfiSummary.overdueCount > 0);
  if (overdueRfiProjects.length >= 2) {
    patterns.push(
      `${overdueRfiProjects.length} projects have overdue RFIs: ${overdueRfiProjects.map((o) => o.projectName).join(', ')} — may indicate systemic RFI response issue with a consultant.`
    );
  }

  // Pattern 2: Budget overrun in multiple projects
  const overBudgetProjects = observations.filter((o) => o.financeHealth?.overrun);
  if (overBudgetProjects.length >= 2) {
    patterns.push(
      `${overBudgetProjects.length} projects are over budget: ${overBudgetProjects.map((o) => o.projectName).join(', ')} — portfolio-wide budget pressure.`
    );
  }

  // Pattern 3: Multiple projects stalled (high stalled item count)
  const stalledProjects = observations.filter((o) => o.stalledItems >= 3);
  if (stalledProjects.length >= 2) {
    patterns.push(
      `${stalledProjects.length} projects have stalled tasks (3+): ${stalledProjects.map((o) => o.projectName).join(', ')} — possible resource constraint or blockers.`
    );
  }

  // Pattern 4: Critical risks across portfolio
  const criticalRiskProjects = observations.filter((o) => (o.riskSummary?.criticalCount ?? 0) > 0);
  if (criticalRiskProjects.length >= 2) {
    patterns.push(
      `Critical risks (score ≥15) in ${criticalRiskProjects.length} projects: ${criticalRiskProjects.map((o) => o.projectName).join(', ')}.`
    );
  }

  // Pattern 5: Multiple projects with overdue submittals
  const overdueSubmittalProjects = observations.filter((o) => (o.submittalSummary?.overdueCount ?? 0) > 0);
  if (overdueSubmittalProjects.length >= 2) {
    patterns.push(
      `Overdue submittals in ${overdueSubmittalProjects.length} projects: ${overdueSubmittalProjects.map((o) => o.projectName).join(', ')}.`
    );
  }

  return patterns;
}

/**
 * Portfolio overload detection — aggregates overdue + stalled tasks by assignee across all projects.
 * Returns formatted lines describing who is overloaded and on which projects.
 * Atlas injects this into its planning prompt so it can flag workload imbalance.
 */
export function detectPortfolioOverload(observations: AgentObservation[]): string[] {
  if (observations.length < 2) return [];

  // Map: assignee → { overdueCount, stalledCount, projects: Set<string> }
  const byAssignee = new Map<string, { overdueCount: number; stalledCount: number; projects: Set<string> }>();

  for (const obs of observations) {
    const allItems = [...obs.overdueTasks, ...obs.stalledTasks];
    for (const task of allItems) {
      if (!task.assignee) continue;
      const key = task.assignee.trim().toLowerCase();
      if (!key || key === 'unassigned') continue;
      const existing = byAssignee.get(key) ?? { overdueCount: 0, stalledCount: 0, projects: new Set<string>() };
      if (task.daysOverdue != null) existing.overdueCount++;
      if (task.daysSinceUpdate != null) existing.stalledCount++;
      existing.projects.add(obs.projectName);
      byAssignee.set(key, existing);
    }
  }

  const lines: string[] = [];
  for (const [assignee, data] of byAssignee) {
    const total = data.overdueCount + data.stalledCount;
    if (total < 3) continue; // Only flag when clearly overloaded

    const projectList = [...data.projects].join(', ');
    const parts: string[] = [];
    if (data.overdueCount > 0) parts.push(`${data.overdueCount} overdue`);
    if (data.stalledCount > 0) parts.push(`${data.stalledCount} stalled`);
    lines.push(
      `  • ${assignee} (${projectList}): ${parts.join(' + ')} tasks across ${data.projects.size} project(s) — possible overload`
    );
  }

  return lines;
}
