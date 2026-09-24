import { useEffect, useState, useCallback, useRef, lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
// Lazy-load chart components so recharts stays out of the initial bundle
const TasksByStatusChart = lazy(() =>
  import('../components/charts/TasksByStatusChart').then((m) => ({ default: m.TasksByStatusChart }))
);
const TasksByPriorityChart = lazy(() =>
  import('../components/charts/TasksByPriorityChart').then((m) => ({
    default: m.TasksByPriorityChart,
  }))
);
const ProjectProgressChart = lazy(() =>
  import('../components/charts/ProjectProgressChart').then((m) => ({
    default: m.ProjectProgressChart,
  }))
);
import { CreateEventDialog } from '../components/calendar/CreateEventDialog';
import { CreateProjectDialog } from '../components/project/CreateProjectDialog';
import { DashboardInsights } from '../components/DashboardInsights';
import { DashboardFilterBar } from '../components/dashboard/DashboardFilterBar';
import { PmBriefingWidget } from '../components/dashboard/PmBriefingWidget';
import { AutonomousAgentPanel } from '../components/dashboard/AutonomousAgentPanel';
import { AtlasBriefingCard } from '../components/dashboard/AtlasBriefingCard';
import { ProjectHealthCard } from '../components/dashboard/ProjectHealthCard';
import { RegisterSummaryRow } from '../components/dashboard/RegisterSummaryRow';
import { FinanceOverviewWidget } from '../components/dashboard/FinanceOverviewWidget';
import { DeliverablesOverviewWidget } from '../components/dashboard/DeliverablesOverviewWidget';
import { Button } from '../components/ui/button';
import {
  PlusCircle,
  Calendar as CalendarIcon,
  CheckSquare,
  FileOutput,
  FolderOpen,
  CalendarCheck,
  HelpCircle,
  CheckCircle2,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { Project, Task } from '@/shared/types';
import type { DashboardFilters } from '@/shared/types/dashboard';
import { DEFAULT_FILTERS } from '@/shared/types/dashboard';
import { DATA_CHANGED_EVENT, DataChangedDetail } from '../lib/toolExecutor';
import { tauriAdapter } from '../lib/tauriAdapter';
import { useToast } from '../components/ui/toast';
import { HandoverDialog } from '../components/project/HandoverDialog';
import { MorningBriefBanner } from '../components/ai/MorningBriefBanner';
import { MorningBriefingCard } from '../components/dashboard/MorningBriefingCard';
import { ParkedProjectsNotice } from '../components/project/ParkedProjectsNotice';
import { useProjectVisibilityStore } from '../store/useProjectVisibilityStore';
import { parkedProjectIds, partitionByProjectVisibility, visibleProjects } from '../lib/projectVisibility';
import { ProjectIntelligencePanel } from '../components/communications/ProjectIntelligencePanel';
import { useProjectHealthStore } from '../store/useProjectHealthStore';
import { cn } from '@/shared/utils/cn';
import { formatDate } from '../lib/dateFormat';
import { isOpenTask, isCompletedTask } from '../lib/taskStatus';
import { isAwaitingResponse } from '../lib/rfiStatus';

// ── health score helpers (mirrors ProjectHealthCard) ─────────────────────────

function healthDotColor(score: number): string {
  if (score >= 80) return 'bg-emerald-500';
  if (score >= 60) return 'bg-amber-500';
  if (score >= 40) return 'bg-orange-500';
  return 'bg-red-500';
}

function healthLabel(score: number, t: (key: string, opts?: any) => string): { text: string; class: string } {
  if (score >= 80) return { text: t('dashboard:healthHealthy'), class: 'text-emerald-400' };
  if (score >= 60) return { text: t('dashboard:healthWatch'),   class: 'text-amber-400' };
  if (score >= 40) return { text: t('dashboard:healthAtRisk'),  class: 'text-orange-400' };
  return               { text: t('dashboard:healthCritical'), class: 'text-red-400' };
}

const PRIORITY_LABEL_KEY: Record<string, string> = {
  critical: 'dashboard:priorityCritical',
  high: 'dashboard:priorityHigh',
  medium: 'dashboard:priorityMedium',
  low: 'dashboard:priorityLow',
};

export function Dashboard() {
  const navigate = useNavigate();
  const toasts = useToast();
  const { t } = useTranslation(['dashboard', 'common']);
  const { scores: healthScores } = useProjectHealthStore();

  const [stats, setStats] = useState({
    totalProjects: 0,
    activeTasks: 0,
    completedTasks: 0,
    openRfis: 0,
  });
  const [recentProjects, setRecentProjects] = useState<Project[]>([]);
  const [allProjects, setAllProjects] = useState<Project[]>([]);
  const [upcomingTasks, setUpcomingTasks] = useState<Task[]>([]);
  const [allTasks, setAllTasks] = useState<Task[]>([]);
  // Frozen/closed projects are set aside from every dashboard number and list,
  // exactly as on the pages those numbers link to.
  const showParked = useProjectVisibilityStore((s) => s.showParked);
  const [parkedHidden, setParkedHidden] = useState({ count: 0, hasParked: false });
    const [loading, setLoading] = useState(true);
    /**
     * First-paint gate only — see ProjectDetail's equivalent comment.
     *
     * The dashboard reloads on every `DATA_CHANGED_EVENT`, and it used to render a
     * full-page spinner each time, which unmounted `AutonomousAgentPanel` and
     * reset its expansion state. That is why approving a proposal collapsed the
     * Atlas panel: the approval succeeded, the refresh arrived, and the panel was
     * recreated collapsed. Refreshing still updates every value; it no longer
     * destroys the page to do it.
     */
    const hasLoadedRef = useRef(false);
  const [filters, setFilters] = useState<DashboardFilters>(DEFAULT_FILTERS);
  const [handoverOpen, setHandoverOpen] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [selectedProjectName, setSelectedProjectName] = useState<string>('');

  const loadDashboardData = async () => {
    try {
      setLoading(true);
      const [allProjectRows, allTaskRows, allRfiRows] = await Promise.all([
        tauriAdapter.invoke<Project[]>('project:list', undefined),
        tauriAdapter.invoke<Task[]>('task:list', {}),
        tauriAdapter.invoke<any[]>('rfi:list', {}).catch(() => [] as any[]),
      ]);
      // Read at load time (this loader is a plain closure); flipping the switch
      // re-runs it through the effect below.
      const visibilityOptions = { showParked: useProjectVisibilityStore.getState().showParked };
      const parked = parkedProjectIds(allProjectRows || []);
      const projects = visibleProjects(allProjectRows || [], visibilityOptions).visible;
      const taskVisibility = partitionByProjectVisibility(allTaskRows || [], (task) => task.projectId, parked, visibilityOptions);
      const rfiVisibility = partitionByProjectVisibility(allRfiRows || [], (r: any) => r.projectId, parked, visibilityOptions);
      const tasksList = taskVisibility.visible;
      const rfis = rfiVisibility.visible;
      setParkedHidden({ count: taskVisibility.hiddenCount + rfiVisibility.hiddenCount, hasParked: parked.size > 0 });

      setAllProjects(projects || []);
      setAllTasks(tasksList || []);

      // "Active" = still owed, asked of the module that owns the answer.
      // A local todo|in-progress test dropped `review` and `blocked` from the
      // count, so the number went DOWN when work got blocked.
      const activeTasks    = (tasksList || []).filter((t: Task) => isOpenTask(t));
      const completedTasks = (tasksList || []).filter((t: Task) => isCompletedTask(t));

      // "Open RFIs" = awaiting a response, through rfiStatus.ts — the local
      // copy of the set would miss the legacy `open`/`pending` rows the module
      // normalises in.
      const openRfis = (rfis || []).filter((r: any) => isAwaitingResponse(r)).length;

      // Upcoming tasks sorted by due date
      const tasksWithDates = (tasksList || []).filter((t: Task) => t.dueDate && isOpenTask(t));
      const sortedTasks = tasksWithDates.sort(
        (a: Task, b: Task) => new Date(a.dueDate!).getTime() - new Date(b.dueDate!).getTime()
      );
      setUpcomingTasks(sortedTasks.slice(0, 5) as Task[]);

      // "Needs Attention" projects: sort by health score ascending (worst first).
      // Fall back to natural order when Atlas hasn't scored yet.
      const scored = (projects || []).map((p) => ({
        project: p,
        score: healthScores[p.id]?.healthScore ?? 999,
      }));
      scored.sort((a, b) => a.score - b.score);
      setRecentProjects(scored.slice(0, 5).map((s) => s.project));

      setStats({
        totalProjects:  (projects || []).length,
        activeTasks:    activeTasks.length,
        completedTasks: completedTasks.length,
        openRfis,
      });
    } catch (error) {
      console.error('Failed to load dashboard data:', error);
      toasts.error(t('dashboard:loadDashboardDataFailed'));
    } finally {
      hasLoadedRef.current = true;
      setLoading(false);
    }
  };

  const handleDataChange = useCallback((_event: CustomEvent<DataChangedDetail>) => {
    loadDashboardData();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    loadDashboardData();
    window.addEventListener(DATA_CHANGED_EVENT, handleDataChange as EventListener);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, handleDataChange as EventListener);
  }, [handleDataChange]);

  // The app-wide "show frozen and closed projects" switch changes every number.
  const firstVisibilityRun = useRef(true);
  useEffect(() => {
    if (firstVisibilityRun.current) {
      firstVisibilityRun.current = false;
      return;
    }
    loadDashboardData();
  }, [showParked]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading && !hasLoadedRef.current) {
    return (
      <div role="status" aria-live="polite" className="flex items-center justify-center p-12">
        <div className="text-center">
          <div
            className="w-8 h-8 border-4 border-primary/20 border-t-primary rounded-full animate-spin mx-auto mb-4"
            aria-hidden="true"
          />
          <p className="text-muted-foreground text-sm">{t('dashboard:loadingDashboard')}</p>
        </div>
      </div>
    );
  }

  // ── project completion data (with projectId for navigation) ───────────────
  const progressData = allProjects.map((project) => {
    const projectTasks = allTasks.filter((t) => t.projectId === project.id);
    const completedCount = projectTasks.filter((t) => isCompletedTask(t)).length;
    return {
      name: project.name.length > 20 ? project.name.slice(0, 20) + '…' : project.name,
      completed: completedCount,
      total: projectTasks.length,
      projectId: project.id,
    };
  }).filter((d) => d.total > 0);

  return (
    <main aria-label="Dashboard page" className="space-y-8">
      {/* Morning brief auto-generated on app startup */}
      <MorningBriefBanner />

      {/* Live Communications Intelligence: what arrived since yesterday, what it
          changed, and what Atlas has already proposed. Counted from real rows —
          no score, no synthesised judgement. */}
      <MorningBriefingCard />

      <ParkedProjectsNotice hiddenCount={parkedHidden.count} hasParked={parkedHidden.hasParked} />

      {/* ── Header ── */}
      <div className="flex justify-between items-start">
        <div>
          <h1 className="text-4xl font-bold bg-gradient-to-r from-primary to-primary/80 bg-clip-text text-transparent tracking-tight">
            {t('dashboard:pageTitle')}
          </h1>
          <p className="text-muted-foreground mt-1">{t('dashboard:welcomeMessage')}</p>
        </div>

        <div className="flex gap-3">
          <CreateEventDialog
            onEventCreated={loadDashboardData}
            trigger={
              <Button
                variant="outline"
                size="sm"
                className="bg-gradient-to-r from-background to-background/95 backdrop-blur-sm border-primary/20 hover:border-primary/40 transition-all duration-200 hover:scale-105"
                aria-label={t('dashboard:quickEventAriaLabel')}
              >
                <CalendarIcon className="h-4 w-4 mr-2" aria-hidden="true" />
                {t('dashboard:quickEvent')}
              </Button>
            }
          />
          <Button
            size="sm"
            onClick={() => {
              if (filters.projectId && filters.projectId !== 'all') {
                const project = allProjects.find((p) => p.id === filters.projectId);
                setSelectedProjectId(filters.projectId);
                setSelectedProjectName(project?.name || 'Project');
                setHandoverOpen(true);
              } else {
                toasts.warning(t('dashboard:handOverNoProjectWarning'));
              }
            }}
            className="bg-gradient-to-r from-primary to-primary/90 shadow-lg shadow-primary/20 hover:shadow-xl hover:shadow-primary/30 transition-all duration-200 hover:scale-105"
          >
            <FileOutput className="h-4 w-4 mr-2" />
            {t('dashboard:handOver')}
          </Button>
          <Button
            size="sm"
            onClick={() => navigate('/projects')}
            className="bg-gradient-to-r from-primary to-primary/90 shadow-lg shadow-primary/20 hover:shadow-xl hover:shadow-primary/30 transition-all duration-200 hover:scale-105"
            aria-label={t('dashboard:newProjectAriaLabel')}
          >
            <PlusCircle className="h-4 w-4 mr-2" aria-hidden="true" />
            {t('dashboard:newProject')}
          </Button>
        </div>
      </div>

      {/* ── PM Briefing Alert Strip ── */}
      <PmBriefingWidget />

      {/* ── Portfolio Health ── */}
      <ProjectHealthCard />

      {/* ── KPI Stat Cards ── */}
      <div
        className="grid gap-5 md:grid-cols-2 lg:grid-cols-4"
        role="list"
        aria-label="Dashboard statistics"
      >
        <div
          role="listitem"
          className="rounded-xl border-l-4 border-l-blue-500 border bg-card p-5 hover:shadow-md transition-all duration-200 cursor-pointer group"
          onClick={() => navigate('/projects')}
        >
          <div className="flex items-start justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/70 mb-1">{t('dashboard:statProjects')}</p>
              <div className="text-4xl font-bold tabular-nums tracking-tight" aria-label={t('dashboard:statProjectsAriaLabel', { n: stats.totalProjects })}>
                {stats.totalProjects}
              </div>
            </div>
            <div className="p-2 rounded-lg bg-blue-500/10 group-hover:bg-blue-500/20 transition-colors">
              <FolderOpen className="h-5 w-5 text-blue-500" aria-hidden="true" />
            </div>
          </div>
        </div>

        <div
          role="listitem"
          className="rounded-xl border-l-4 border-l-amber-500 border bg-card p-5 hover:shadow-md transition-all duration-200 cursor-pointer group"
          onClick={() => navigate('/tasks')}
        >
          <div className="flex items-start justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/70 mb-1">{t('dashboard:statActiveTasks')}</p>
              <div className="text-4xl font-bold tabular-nums tracking-tight" aria-label={t('dashboard:statActiveTasksAriaLabel', { n: stats.activeTasks })}>
                {stats.activeTasks}
              </div>
            </div>
            <div className="p-2 rounded-lg bg-amber-500/10 group-hover:bg-amber-500/20 transition-colors">
              <CheckSquare className="h-5 w-5 text-amber-500" aria-hidden="true" />
            </div>
          </div>
        </div>

        <div
          role="listitem"
          className="rounded-xl border-l-4 border-l-green-500 border bg-card p-5 hover:shadow-md transition-all duration-200 cursor-pointer group"
          onClick={() => navigate('/tasks?status=done')}
        >
          <div className="flex items-start justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/70 mb-1">{t('dashboard:statCompleted')}</p>
              <div className="text-4xl font-bold tabular-nums tracking-tight text-green-500" aria-label={t('dashboard:statCompletedAriaLabel', { n: stats.completedTasks })}>
                {stats.completedTasks}
              </div>
            </div>
            <div className="p-2 rounded-lg bg-green-500/10 group-hover:bg-green-500/20 transition-colors">
              <CheckCircle2 className="h-5 w-5 text-green-500" aria-hidden="true" />
            </div>
          </div>
        </div>

        <div
          role="listitem"
          className="rounded-xl border-l-4 border-l-purple-500 border bg-card p-5 hover:shadow-md transition-all duration-200 cursor-pointer group"
          onClick={() => navigate('/rfis')}
        >
          <div className="flex items-start justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/70 mb-1">{t('dashboard:statOpenRfis')}</p>
              <div className="text-4xl font-bold tabular-nums tracking-tight" aria-label={t('dashboard:statOpenRfisAriaLabel', { n: stats.openRfis })}>
                {stats.openRfis}
              </div>
            </div>
            <div className="p-2 rounded-lg bg-purple-500/10 group-hover:bg-purple-500/20 transition-colors">
              <HelpCircle className="h-5 w-5 text-purple-500" aria-hidden="true" />
            </div>
          </div>
        </div>
      </div>

      {/* ── Register Summary ── */}
      <RegisterSummaryRow />

      {/* ── Atlas (merged briefing + today card, yesterday bug fixed) ── */}
      <AtlasBriefingCard />

      {/* ── Autonomous Agent Panel ── */}
      <AutonomousAgentPanel />

      {/* ── New project information: what Atlas read, understood, and proposes ── */}
      <ProjectIntelligencePanel />

      <div className="h-px bg-border/40" />

      {/* ── Filter + AI Insights ── */}
      <DashboardFilterBar filters={filters} onFiltersChange={setFilters} projects={allProjects} />

      <DashboardInsights
        filters={filters}
        projectName={
          filters.projectId !== 'all'
            ? allProjects.find((p) => p.id === filters.projectId)?.name
            : undefined
        }
      />

      <div className="h-px bg-border/40" />

      {/* ── Needs Attention + Upcoming Tasks ── */}
      <div className="grid gap-6 lg:grid-cols-2">

        {/* Needs Attention — projects sorted by health score (worst first) */}
        <section aria-labelledby="needs-attention-heading" className="rounded-xl border bg-card p-6">
          <div className="flex items-center justify-between mb-5">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/60 mb-0.5">{t('common:project')}</p>
              <h2 id="needs-attention-heading" className="text-lg font-semibold">{t('dashboard:needsAttention')}</h2>
            </div>
            <Button variant="ghost" size="sm" className="text-xs h-7 text-muted-foreground" onClick={() => navigate('/projects')}>
              {t('dashboard:viewAll')} →
            </Button>
          </div>

          {recentProjects.length === 0 ? (
            <div role="status" aria-live="polite" className="text-center py-8">
              <FolderOpen className="mx-auto h-12 w-12 text-gray-400" />
              <h3 className="mt-2 text-sm font-semibold text-gray-900">{t('dashboard:noProjectsYet')}</h3>
              <p className="mt-1 text-sm text-gray-500">{t('dashboard:noProjectsHint')}</p>
              <div className="mt-6">
                <CreateProjectDialog
                  onProjectCreated={loadDashboardData}
                  trigger={
                    <Button size="sm" className="gap-2">
                      <PlusCircle className="h-4 w-4" />
                      {t('dashboard:createProject')}
                    </Button>
                  }
                />
              </div>
            </div>
          ) : (
            <ul role="list" className="space-y-2">
              {recentProjects.map((project) => {
                const projectTasks = allTasks.filter((t) => t.projectId === project.id);
                const doneTasks    = projectTasks.filter((t) => isCompletedTask(t)).length;
                const openTasks    = projectTasks.filter((t) => isOpenTask(t)).length;
                const pct          = projectTasks.length > 0 ? Math.round((doneTasks / projectTasks.length) * 100) : 0;
                const hs           = healthScores[project.id];
                const dotColor     = hs ? healthDotColor(hs.healthScore) : 'bg-muted-foreground/30';
                const lbl          = hs ? healthLabel(hs.healthScore, t) : null;

                return (
                  <li
                    key={project.id}
                    className="flex items-center gap-3 px-3 py-2.5 rounded-lg bg-muted/40 hover:bg-muted/70 transition-colors cursor-pointer"
                    onClick={() => navigate(`/projects/${project.id}`)}
                  >
                    {/* Health dot */}
                    <div className={cn('h-2.5 w-2.5 rounded-full shrink-0', dotColor)} aria-hidden="true" />

                    {/* Name + health label */}
                    <div className="flex-1 min-w-0">
                      <p className="font-medium text-sm truncate">{project.name}</p>
                      <p className={cn('text-xs', lbl ? lbl.class : 'text-muted-foreground capitalize')}>
                        {lbl ? lbl.text : project.status.replace('_', ' ')}
                      </p>
                    </div>

                    {/* Completion % */}
                    {projectTasks.length > 0 && (
                      <div className="flex items-center gap-2 shrink-0">
                        <div className="w-16 h-1.5 bg-muted rounded-full overflow-hidden">
                          <div
                            className="h-full bg-primary/60 rounded-full"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="text-xs text-muted-foreground tabular-nums w-8 text-right">{pct}%</span>
                      </div>
                    )}

                    {/* Open task count */}
                    {openTasks > 0 && (
                      <span className="text-xs bg-amber-500/10 text-amber-600 dark:text-amber-400 px-1.5 py-0.5 rounded font-medium shrink-0">
                        {openTasks} {t('dashboard:openSuffix')}
                      </span>
                    )}

                    <span className="text-xs text-muted-foreground/50 shrink-0 ml-1">→</span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Upcoming Tasks */}
        <section aria-labelledby="upcoming-tasks-heading" className="rounded-xl border bg-card p-6">
          <div className="flex items-center justify-between mb-5">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/60 mb-0.5">{t('dashboard:upcomingLabel')}</p>
              <h2 id="upcoming-tasks-heading" className="text-lg font-semibold">{t('dashboard:tasksHeading')}</h2>
            </div>
            <Button variant="ghost" size="sm" className="text-xs h-7 text-muted-foreground" onClick={() => navigate('/tasks')}>
              {t('dashboard:viewAll')} →
            </Button>
          </div>

          {upcomingTasks.length === 0 ? (
            <div role="status" aria-live="polite" className="text-center py-8">
              <CalendarCheck className="mx-auto h-12 w-12 text-gray-400" />
              <h3 className="mt-2 text-sm font-semibold text-gray-900">{t('dashboard:noUpcomingTasks')}</h3>
              <p className="mt-1 text-sm text-gray-500">{t('dashboard:noUpcomingTasksHint')}</p>
              <div className="mt-6">
                <Button size="sm" onClick={() => navigate('/tasks')}>{t('dashboard:viewTasks')}</Button>
              </div>
            </div>
          ) : (
            <ul role="list" className="space-y-2">
              {upcomingTasks.map((task) => {
                const isOverdue = new Date(task.dueDate!) < new Date();
                return (
                  <li
                    key={task.id}
                    className="flex items-center justify-between px-3 py-2.5 rounded-lg bg-muted/40 hover:bg-muted/70 transition-colors cursor-pointer"
                    onClick={() => navigate(
                      task.projectId
                        ? `/tasks?projectId=${task.projectId}`
                        : isOverdue ? '/tasks?dateFilter=overdue' : '/tasks?dateFilter=due_soon'
                    )}
                  >
                    <div className="flex-1 min-w-0">
                      <p className="font-medium text-sm truncate">{task.title}</p>
                      <p className={`text-xs ${isOverdue ? 'text-red-500 font-medium' : 'text-muted-foreground'}`}>
                        {isOverdue ? `${t('dashboard:overduePrefix')} · ` : `${t('dashboard:duePrefix')} `}{formatDate(task.dueDate!)}
                      </p>
                    </div>
                    <div className={cn(
                      'text-xs px-2 py-0.5 rounded-full font-medium ml-2 shrink-0',
                      task.priority === 'critical' || task.priority === 'urgent'
                        ? 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                        : task.priority === 'high'
                          ? 'bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300'
                          : 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/40 dark:text-yellow-300'
                    )}>
                      {PRIORITY_LABEL_KEY[task.priority] ? t(PRIORITY_LABEL_KEY[task.priority]) : task.priority}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <div className="h-px bg-border/40" />

      {/* ── Finance & Deliverables ── */}
      <div>
        <div className="mb-5">
          <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/60 mb-0.5">{t('dashboard:overviewLabel')}</p>
          <h2 className="text-xl font-semibold">{t('dashboard:financeAndDeliverables')}</h2>
        </div>
        <div className="grid gap-6 lg:grid-cols-2">
          <FinanceOverviewWidget />
          <DeliverablesOverviewWidget />
        </div>
      </div>

      <div className="h-px bg-border/40" />

      {/* ── Analytics ── */}
      <div>
        <div className="mb-5">
          <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/60 mb-0.5">{t('dashboard:insightsLabel')}</p>
          <h2 className="text-xl font-semibold">{t('dashboard:analyticsHeading')}</h2>
        </div>
        <div className="grid gap-6 lg:grid-cols-2">
          <Suspense fallback={null}>
            <TasksByStatusChart
              data={[
                { name: t('dashboard:statusTodo'),       value: allTasks.filter((t) => t.status === 'todo').length },
                { name: t('dashboard:statusInProgress'), value: allTasks.filter((t) => t.status === 'in-progress').length },
                { name: t('dashboard:statusReview'),      value: allTasks.filter((t) => t.status === 'review').length },
                { name: t('dashboard:statusDone'),        value: allTasks.filter((t) => isCompletedTask(t)).length },
              ].filter((d) => d.value > 0)}
            />
          </Suspense>
          <Suspense fallback={null}>
            <TasksByPriorityChart
              data={[
                { name: t('dashboard:priorityLow'),      count: allTasks.filter((t) => t.priority === 'low').length },
                { name: t('dashboard:priorityMedium'),   count: allTasks.filter((t) => t.priority === 'medium').length },
                { name: t('dashboard:priorityHigh'),     count: allTasks.filter((t) => t.priority === 'high').length },
                { name: t('dashboard:priorityCritical'), count: allTasks.filter((t) => t.priority === 'critical').length },
              ]}
            />
          </Suspense>
        </div>
      </div>

      {/* ── Project Completion ── */}
      {progressData.length > 0 && (
        <>
          <div className="h-px bg-border/40" />
          <div>
            <div className="mb-5">
              <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/60 mb-0.5">{t('dashboard:progressLabel')}</p>
              <h2 className="text-xl font-semibold">{t('dashboard:projectCompletionHeading')}</h2>
            </div>
            <Suspense fallback={null}>
              <ProjectProgressChart data={progressData} />
            </Suspense>
          </div>
        </>
      )}

      {/* ── Hand-Over Dialog ── */}
      {handoverOpen && selectedProjectId && (
        <HandoverDialog
          projectId={selectedProjectId}
          projectName={selectedProjectName}
          isOpen={handoverOpen}
          onClose={() => setHandoverOpen(false)}
        />
      )}
    </main>
  );
}
