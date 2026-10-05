/**
 * PmBriefingWidget — Proactive PM situational awareness strip
 *
 * Shows at the top of the Dashboard whenever there is something that
 * needs the PM's attention:
 *   - Overdue tasks (red)        — past their due date and not done
 *   - Due today (amber)          — due today and not done
 *   - Blocked tasks (orange)     — status === 'blocked'
 *   - Today's events (blue)      — within the next 8 hours
 *   - Scaffold sessions (violet) — pending review sessions
 *   - Phase progress (green)    — from Living Brief phase tracking
 *
 * Hidden entirely when everything is on track (zero alerts).
 * Refreshes on DATA_CHANGED_EVENT so it stays in sync with AI tool actions.
 * Clicking an item navigates to the relevant page.
 */

import { useEffect, useState, useCallback } from 'react';
import { useProjectVisibilityStore } from '../../store/useProjectVisibilityStore';
import { parkedProjectIds, partitionByProjectVisibility } from '../../lib/projectVisibility';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Clock, Ban, CalendarDays, CheckCircle2, HelpCircle, Send, Layers, Sparkles, ShieldAlert, FileWarning } from 'lucide-react';
import { DATA_CHANGED_EVENT } from '../../lib/toolExecutor';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { isOverdueRfi } from '../../lib/rfiStatus';
import { derivePhaseProgressFromTasks } from '../../lib/livingProjectBrief';
import type { Task } from '@/shared/types';
import { isOpenTask } from '../../lib/taskStatus';
import { isCriticalOpenRisk } from '../../lib/riskStatus';
import { isOverdueSubmittal } from '../../lib/registerStatus';

interface BriefingData {
  overdue: Task[];
  dueToday: Task[];
  blocked: Task[];
  todayEvents: Array<{ id: string; title: string; startTime?: string }>;
  overdueRfis: number;
  staleTransmittals: number;
  criticalRisks: number;
  overdueSubmittals: number;
  /** Scaffold sessions awaiting review */
  pendingScaffolds: Array<{ id: string; projectId: string; projectName: string; itemCount: number }>;
  /** Phase progress from Living Brief */
  phaseAlerts: Array<{ projectId: string; projectName: string; phaseName: string; status: string }>;
  /** Extracted deadlines from scaffold that are approaching */
  extractedDeadlines: Array<{ title: string; date: string; daysAway: number }>;
}

async function fetchBriefingData(showParked: boolean): Promise<BriefingData> {
  const todayMidnight = new Date();
  todayMidnight.setHours(0, 0, 0, 0);
  const todayEnd = new Date();
  todayEnd.setHours(23, 59, 59, 999);
  const staleThreshold = Date.now() - 14 * 24 * 60 * 60 * 1000;

  const [tasks, events, rfis, scaffoldSessions, projects, allRisks, allSubmittals, allTransmittals] = await Promise.all([
    tauriAdapter.invoke<Task[]>('task:list', {}).catch(() => [] as Task[]),
    tauriAdapter.invoke<any[]>('event:list', {
      startDate: todayMidnight.getTime(),
      endDate: todayEnd.getTime(),
    }).catch(() => [] as any[]),
    tauriAdapter.invoke<any[]>('rfi:list', {}).catch(() => [] as any[]),
    tauriAdapter.invoke<any[]>('scaffold:listSessions', {}).catch(() => []),
    tauriAdapter.invoke<any[]>('project:list', undefined).catch(() => []),
    tauriAdapter.invoke<any[]>('risk:list', {}).catch(() => [] as any[]),
    tauriAdapter.invoke<any[]>('submittal:list', {}).catch(() => [] as any[]),
    tauriAdapter.invoke<any[]>('transmittal:list', {}).catch(() => [] as any[]),
  ]);

  // A frozen or closed project's overdue work must not keep this briefing
  // lit — the same rule the registers apply, and the same app-wide switch.
  const parked = parkedProjectIds(projects || []);
  const inView = <T,>(rows: T[] | null | undefined, projectIdOf: (row: T) => string | null | undefined): T[] =>
    partitionByProjectVisibility(rows ?? [], projectIdOf, parked, { showParked }).visible;
  const tasksInView = inView(tasks, (t) => t.projectId);
  const eventsInView = inView(events, (e: any) => e.projectId);
  const rfisInView = inView(rfis, (r: any) => r.projectId ?? r.project_id);
  const risksInView = inView(allRisks, (r: any) => r.projectId ?? r.project_id);
  const submittalsInView = inView(allSubmittals, (s: any) => s.projectId ?? s.project_id);
  const transmittalsInView = inView(allTransmittals, (t: any) => t.projectId ?? t.project_id);
  const sessionsInView = inView(scaffoldSessions, (s: any) => s.project_id ?? s.projectId);
  const projectsInView = inView(projects, (p: any) => p.id);

  const openTasks = tasksInView.filter((t) => isOpenTask(t));
  const now = new Date();
  now.setHours(0, 0, 0, 0);

  const overdue  = openTasks.filter((t) => t.dueDate && new Date(t.dueDate) < now);
  const dueToday = openTasks.filter((t) => {
    if (!t.dueDate) return false;
    const d = new Date(t.dueDate);
    return (
      d.getFullYear() === todayMidnight.getFullYear() &&
      d.getMonth()    === todayMidnight.getMonth() &&
      d.getDate()     === todayMidnight.getDate()
    );
  });
  const blocked = openTasks.filter((t) => t.status === 'blocked');

  // Was a hand-rolled copy of the open set; now shared so it cannot drift.
  const overdueRfis = rfisInView.filter((r: any) =>
    isOverdueRfi(r)
  ).length;

  const criticalRisks = risksInView.filter(isCriticalOpenRisk).length;

  const overdueSubmittals = submittalsInView.filter((s: any) => {
    const due = s.due_date ?? s.dueDate;
    return isOverdueSubmittal({ ...s, dueDate: due });
  }).length;

  const staleTransmittals = transmittalsInView.filter((t: any) =>
    t.status === 'sent' && t.sentDate && t.sentDate < staleThreshold
  ).length;

  // ── Scaffold sessions awaiting review ────────────────────────────────
  const pendingScaffolds: BriefingData['pendingScaffolds'] = [];
  const projectMap = new Map((projects || []).map((p: any) => [p.id, p.name]));
  for (const session of sessionsInView) {
    if (session.status === 'reviewing') {
      const itemCount = session.pending_items
        ? (typeof session.pending_items === 'string' ? JSON.parse(session.pending_items) : session.pending_items).length
        : 0;
      pendingScaffolds.push({
        id: session.id,
        projectId: session.project_id,
        projectName: projectMap.get(session.project_id) || 'Unknown',
        itemCount,
      });
    }
  }

  // ── Phase progress derived at read time from canonical task tags ──────
  // Stage 6 Phase 5: the living brief is a transient projection, not a source
  // of truth. Phases are computed from the tasks in view so this widget can
  // never present a stale persisted brief snapshot as current.
  const phaseAlerts: BriefingData['phaseAlerts'] = [];
  const tasksByProject = new Map<string, any[]>();
  for (const task of tasksInView) {
    const pid = (task as any).projectId;
    if (!pid) continue;
    const existing = tasksByProject.get(pid);
    if (existing) existing.push(task);
    else tasksByProject.set(pid, [task]);
  }
  for (const project of projectsInView) {
    for (const phase of derivePhaseProgressFromTasks(tasksByProject.get(project.id) ?? [])) {
      if (phase.status === 'in_progress' && phase.progressPercent < 20 && phase.taskCount > 0) {
        phaseAlerts.push({
          projectId: project.id,
          projectName: project.name,
          phaseName: phase.name,
          status: `${Math.round(phase.progressPercent)}%`,
        });
      }
    }
  }

  // ── Extracted deadlines from scaffold-extracted tasks (phase-tagged, due soon) ──
  const extractedDeadlines: BriefingData['extractedDeadlines'] = [];
  const nextWeek = new Date();
  nextWeek.setDate(nextWeek.getDate() + 7);
  for (const task of openTasks) {
    if (task.dueDate && task.tags?.some((t: string) => t.startsWith('phase:'))) {
      const due = new Date(task.dueDate);
      const daysAway = Math.ceil((due.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
      if (daysAway >= 0 && daysAway <= 7) {
        extractedDeadlines.push({
          title: task.title,
          date: task.dueDate != null ? new Date(task.dueDate).toISOString() : '',
          daysAway,
        });
      }
    }
  }
  extractedDeadlines.sort((a, b) => a.daysAway - b.daysAway);

  return {
    overdue,
    dueToday,
    blocked,
    todayEvents: eventsInView.slice(0, 5).map((e: any) => ({
      id: e.id,
      title: e.title,
      startTime: e.startTime,
    })),
    overdueRfis,
    staleTransmittals,
    criticalRisks,
    overdueSubmittals,
    pendingScaffolds,
    phaseAlerts: phaseAlerts.slice(0, 3),
    extractedDeadlines: extractedDeadlines.slice(0, 5),
  };
}

export function PmBriefingWidget() {
  const navigate = useNavigate();
  const { t } = useTranslation(['dashboard']);
  const [data, setData] = useState<BriefingData>({
    overdue: [],
    dueToday: [],
    blocked: [],
    todayEvents: [],
    overdueRfis: 0,
    staleTransmittals: 0,
    criticalRisks: 0,
    overdueSubmittals: 0,
    pendingScaffolds: [],
    phaseAlerts: [],
    extractedDeadlines: [],
  });
  const [loaded, setLoaded] = useState(false);

  const showParked = useProjectVisibilityStore((s) => s.showParked);
  const refresh = useCallback(async () => {
    const result = await fetchBriefingData(showParked);
    setData(result);
    setLoaded(true);
  }, [showParked]);

  useEffect(() => {
    refresh();
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    const debouncedRefresh = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        refresh();
      }, 500);
    };

    window.addEventListener(DATA_CHANGED_EVENT, debouncedRefresh);
    return () => {
      window.removeEventListener(DATA_CHANGED_EVENT, debouncedRefresh);
      if (debounceTimer) clearTimeout(debounceTimer);
    };
  }, [refresh]);

  const total = data.overdue.length + data.dueToday.length + data.blocked.length + data.todayEvents.length + data.overdueRfis + data.staleTransmittals + data.criticalRisks + data.overdueSubmittals + data.pendingScaffolds.length + data.phaseAlerts.length + data.extractedDeadlines.length;

  // Nothing to surface — stay invisible
  if (!loaded || total === 0) {
    return null;
  }

  // All clear bar (no alerts but events)
  const noProblems = data.overdue.length === 0 && data.dueToday.length === 0 && data.blocked.length === 0 && data.overdueRfis === 0 && data.staleTransmittals === 0 && data.criticalRisks === 0 && data.overdueSubmittals === 0 && data.pendingScaffolds.length === 0 && data.phaseAlerts.length === 0;

  return (
    <div
      className={`rounded-lg border px-4 py-3 mb-6 flex flex-wrap gap-3 items-center text-sm
        ${noProblems
          ? 'bg-green-50 dark:bg-green-950/30 border-green-200 dark:border-green-800'
          : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800'
        }`}
      aria-label={t('dashboard:pmStatusBriefingAriaLabel')}
    >
      {/* Overdue — highest urgency */}
      {data.overdue.length > 0 && (
        <button
          onClick={() => navigate('/tasks?dateFilter=overdue')}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-red-100 dark:bg-red-900/40 text-red-800 dark:text-red-300 hover:bg-red-200 dark:hover:bg-red-900/60 transition-colors font-medium"
          title={data.overdue.map((t) => t.title).join(', ')}
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          {t('dashboard:overdueCountLabel', { n: data.overdue.length })}
        </button>
      )}

      {/* Due today */}
      {data.dueToday.length > 0 && (
        <button
          onClick={() => navigate('/tasks?dateFilter=due_today')}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 hover:bg-amber-200 dark:hover:bg-amber-900/60 transition-colors font-medium"
          title={data.dueToday.map((t) => t.title).join(', ')}
        >
          <Clock className="h-3.5 w-3.5 shrink-0" />
          {t('dashboard:dueTodayCountLabel', { n: data.dueToday.length })}
        </button>
      )}

      {/* Blocked */}
      {data.blocked.length > 0 && (
        <button
          onClick={() => navigate('/tasks?status=blocked')}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-orange-100 dark:bg-orange-900/40 text-orange-800 dark:text-orange-300 hover:bg-orange-200 dark:hover:bg-orange-900/60 transition-colors font-medium"
          title={data.blocked.map((t) => t.title).join(', ')}
        >
          <Ban className="h-3.5 w-3.5 shrink-0" />
          {t('dashboard:blockedCountLabel', { n: data.blocked.length })}
        </button>
      )}

      {/* Overdue RFIs */}
      {data.overdueRfis > 0 && (
        <button
          onClick={() => navigate('/rfis?overdue=true')}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-purple-100 dark:bg-purple-900/40 text-purple-800 dark:text-purple-300 hover:bg-purple-200 dark:hover:bg-purple-900/60 transition-colors font-medium"
          title={t('dashboard:rfisOverdueTooltip')}
        >
          <HelpCircle className="h-3.5 w-3.5 shrink-0" />
          {data.overdueRfis === 1
            ? t('dashboard:overdueRfiOne', { n: data.overdueRfis })
            : t('dashboard:overdueRfiOther', { n: data.overdueRfis })}
        </button>
      )}

      {/* Stale transmittals */}
      {data.staleTransmittals > 0 && (
        <button
          onClick={() => navigate('/transmittals?stale=true')}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-teal-100 dark:bg-teal-900/40 text-teal-800 dark:text-teal-300 hover:bg-teal-200 dark:hover:bg-teal-900/60 transition-colors font-medium"
          title={t('dashboard:staleTransmittalsTooltip')}
        >
          <Send className="h-3.5 w-3.5 shrink-0" />
          {data.staleTransmittals === 1
            ? t('dashboard:staleTransmittalOne', { n: data.staleTransmittals })
            : t('dashboard:staleTransmittalOther', { n: data.staleTransmittals })}
        </button>
      )}

      {/* Critical risks */}
      {data.criticalRisks > 0 && (
        <button
          onClick={() => navigate('/risks?level=critical')}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-red-100 dark:bg-red-900/40 text-red-800 dark:text-red-300 hover:bg-red-200 dark:hover:bg-red-900/60 transition-colors font-medium"
          title={t('dashboard:criticalRisksTooltip')}
        >
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
          {data.criticalRisks === 1
            ? t('dashboard:criticalRiskOne', { n: data.criticalRisks })
            : t('dashboard:criticalRiskOther', { n: data.criticalRisks })}
        </button>
      )}

      {/* Overdue submittals */}
      {data.overdueSubmittals > 0 && (
        <button
          onClick={() => navigate('/submittals?overdue=true')}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 hover:bg-amber-200 dark:hover:bg-amber-900/60 transition-colors font-medium"
          title={t('dashboard:overdueSubmittalsTooltip')}
        >
          <FileWarning className="h-3.5 w-3.5 shrink-0" />
          {data.overdueSubmittals === 1
            ? t('dashboard:overdueSubmittalOne', { n: data.overdueSubmittals })
            : t('dashboard:overdueSubmittalOther', { n: data.overdueSubmittals })}
        </button>
      )}

      {/* Today's events */}
      {data.todayEvents.length > 0 && (
        <button
          onClick={() => navigate('/calendar')}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-blue-100 dark:bg-blue-900/40 text-blue-800 dark:text-blue-300 hover:bg-blue-200 dark:hover:bg-blue-900/60 transition-colors font-medium"
          title={data.todayEvents.map((e) => `${e.title}${e.startTime ? ` @ ${e.startTime}` : ''}`).join(', ')}
        >
          <CalendarDays className="h-3.5 w-3.5 shrink-0" />
          {data.todayEvents.length === 1
            ? t('dashboard:eventsTodayOne', { n: data.todayEvents.length })
            : t('dashboard:eventsTodayOther', { n: data.todayEvents.length })}
        </button>
      )}

      {/* Scaffold sessions awaiting review */}
      {data.pendingScaffolds.length > 0 && (
        <button
          onClick={() => navigate(`/projects/${data.pendingScaffolds[0].projectId}?tab=knowledge`)}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-violet-100 dark:bg-violet-900/40 text-violet-800 dark:text-violet-300 hover:bg-violet-200 dark:hover:bg-violet-900/60 transition-colors font-medium"
          title={data.pendingScaffolds.length === 1
            ? t('dashboard:scaffoldSessionsTooltipOne', { n: data.pendingScaffolds.length })
            : t('dashboard:scaffoldSessionsTooltipOther', { n: data.pendingScaffolds.length })}
        >
          <Sparkles className="h-3.5 w-3.5 shrink-0" />
          {data.pendingScaffolds.length === 1
            ? t('dashboard:scaffoldToReviewOne', { n: data.pendingScaffolds.length })
            : t('dashboard:scaffoldToReviewOther', { n: data.pendingScaffolds.length })}
        </button>
      )}

      {/* Phase progress alerts — navigate to project tasks tab */}
      {data.phaseAlerts.map((alert, i) => (
        <button
          key={i}
          onClick={() => navigate(`/projects/${alert.projectId}?tab=tasks`)}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-100 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-200 dark:hover:bg-emerald-900/60 transition-colors font-medium"
          title={t('dashboard:phaseSlowTooltip', { name: alert.projectName, phase: alert.phaseName, status: alert.status })}
        >
          <Layers className="h-3.5 w-3.5 shrink-0" />
          {t('dashboard:phaseSlowLabel', { name: alert.projectName, phase: alert.phaseName, status: alert.status })}
        </button>
      ))}

      {/* Extracted deadlines from scaffold */}
      {data.extractedDeadlines.length > 0 && (
        <button
          onClick={() => navigate('/tasks?dateFilter=due_soon')}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-sky-100 dark:bg-sky-900/40 text-sky-800 dark:text-sky-300 hover:bg-sky-200 dark:hover:bg-sky-900/60 transition-colors font-medium"
          title={data.extractedDeadlines.map((d) => `${d.title} (${d.daysAway}d)`).join(', ')}
        >
          <CalendarDays className="h-3.5 w-3.5 shrink-0" />
          {data.extractedDeadlines.length === 1
            ? t('dashboard:extractedDeadlinesOne', { n: data.extractedDeadlines.length })
            : t('dashboard:extractedDeadlinesOther', { n: data.extractedDeadlines.length })}
        </button>
      )}

      {/* All-clear message when only events are present */}
      {noProblems && (
        <span className="flex items-center gap-1.5 text-green-700 dark:text-green-400 font-medium">
          <CheckCircle2 className="h-3.5 w-3.5" />
          {t('dashboard:allOnTrackLabel')}
        </span>
      )}

      {/* First overdue task name as a hint */}
      {data.overdue.length > 0 && (
        <span className="text-muted-foreground text-xs ml-1 hidden sm:block truncate max-w-[260px]">
          {t('dashboard:mostUrgentLabel', { title: data.overdue[0].title })}
        </span>
      )}
    </div>
  );
}
