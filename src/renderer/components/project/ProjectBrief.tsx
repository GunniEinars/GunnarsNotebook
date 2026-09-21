/**
 * ProjectBrief — Live-data command center for a single project.
 *
 * Layout:
 *   1. Attention panel — ranked list of items needing action right now (live data)
 *   2. Register health strip — clickable tiles per register, link to each tab
 *   3. AI Brief — collapsible; secondary narrative generated on demand
 */

import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { motion, AnimatePresence } from 'framer-motion';
import {
  AlertTriangle,
  CheckCircle2,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Sparkles,
  CheckSquare,
  FileQuestion,
  ShieldAlert,
  ClipboardList,
  GitPullRequest,
  DollarSign,
  CalendarClock,
  TrendingUp,
  TrendingDown,
  Minus,
} from 'lucide-react';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Progress } from '../ui/progress';
import { tauriAdapter } from '../../lib/tauriAdapter';
import {
  getProjectBrief,
  initializeProjectBrief,
  refreshBriefFromData,
  type ProjectBrief as BriefData,
} from '../../lib/livingProjectBrief';
import type { Project } from '@/shared/types';
import { formatDate } from '../../lib/dateFormat';
import { isOpenTask, isCompletedTask } from '../../lib/taskStatus';
import { isOpenRisk, isCriticalOpenRisk, isHighOpenRisk } from '../../lib/riskStatus';
import { ProjectProfileCard } from './ProjectProfileCard';
import { AtlasReviews } from './AtlasReviews';
import { ProjectPulseCard } from './ProjectPulseCard';
import { AtlasMonitoringSetup } from './AtlasMonitoringSetup';
import { isOverdueRfi, isAwaitingResponse } from '../../lib/rfiStatus';
import { isOverdueSubmittal } from '../../lib/registerStatus';

// ── Types ──────────────────────────────────────────────────────────────────────

interface AttentionItem {
  id: string;
  type: 'task' | 'rfi' | 'risk' | 'submittal' | 'co';
  title: string;
  detail: string;
  severity: 'critical' | 'high' | 'medium';
  tab: string;
  daysOverdue?: number;
}

interface RegisterHealth {
  tasks: { total: number; done: number; inProgress: number; overdue: number };
  rfis: { open: number; overdue: number };
  risks: { critical: number; high: number; open: number };
  submittals: { pendingReview: number; overdue: number };
  cos: { open: number; pendingCost: number };
  finance: { budgetTotal: number; actualSpend: number; variancePercent: number; overrun: boolean } | null;
}

interface ProjectBriefProps {
  projectId: string;
  projectName: string;
  project?: Project;
  onTabChange?: (tab: string) => void;
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function daysAgo(ts: number | null | undefined): number {
  if (!ts) return 0;
  return Math.floor((Date.now() - ts) / 86_400_000);
}


function severityColor(s: AttentionItem['severity']) {
  if (s === 'critical') return 'border-l-red-500 bg-red-500/5';
  if (s === 'high') return 'border-l-amber-500 bg-amber-500/5';
  return 'border-l-blue-500 bg-blue-500/5';
}

function severityDot(s: AttentionItem['severity']) {
  if (s === 'critical') return 'bg-red-500';
  if (s === 'high') return 'bg-amber-500';
  return 'bg-blue-500';
}

const SEVERITY_LABEL_KEY: Record<AttentionItem['severity'], string> = {
  critical: 'project:severityCritical',
  high: 'project:severityHigh',
  medium: 'project:severityMedium',
};

// ── Main component ─────────────────────────────────────────────────────────────

export function ProjectBrief({ projectId, projectName, project, onTabChange }: ProjectBriefProps) {
  const { t } = useTranslation(['project', 'common']);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [briefOpen, setBriefOpen] = useState(false);
  const [brief, setBrief] = useState<BriefData | null>(null);

  const [attention, setAttention] = useState<AttentionItem[]>([]);
  const [health, setHealth] = useState<RegisterHealth | null>(null);
  const [tasks, setTasks] = useState<any[]>([]);
  const [notes, setNotes] = useState<any[]>([]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [taskList, rfiList, riskList, subList, coList, financeSummary, noteList] =
        await Promise.all([
          tauriAdapter.invoke<any[]>('task:list', { projectId }).catch(() => []),
          tauriAdapter.invoke<any[]>('rfi:list', { projectId }).catch(() => []),
          tauriAdapter.invoke<any[]>('risk:list', { projectId }).catch(() => []),
          tauriAdapter.invoke<any[]>('submittal:list', { projectId }).catch(() => []),
          tauriAdapter.invoke<any[]>('co:list', { projectId }).catch(() => []),
          tauriAdapter.invoke<any>('discipline:get_summary', { projectId }).catch(() => null),
          tauriAdapter.invoke<any[]>('note:list', { projectId }).catch(() => []),
        ]);

      setTasks(taskList ?? []);
      setNotes(noteList ?? []);

      // ── Register health ──────────────────────────────────────────────────────
      const now = Date.now();
      const tsk = taskList ?? [];
      const r = rfiList ?? [];
      const ri = riskList ?? [];
      const s = subList ?? [];
      const co = coList ?? [];

      const taskOverdue = tsk.filter(
        (x: any) => x.dueDate && new Date(x.dueDate).getTime() < now && isOpenTask(x)
      );
      // `RFI_RESOLVED` was declared here and never read; `RFI_AWAITING` omitted
      // `draft`, so an RFI written but never sent could sit past its response
      // date and register as nothing at all. One predicate owns this.
      const rfiOverdue = r.filter((x: any) => isOverdueRfi(x, now));
      const riskOpen = ri.filter(isOpenRisk);
      const riskCritical = ri.filter(isCriticalOpenRisk);
      const riskHigh = ri.filter(isHighOpenRisk);
      const subPending = s.filter((x: any) => x.status === 'submitted' || x.status === 'under_review');
      const subOverdue = s.filter((x: any) => isOverdueSubmittal(x, now));
      // CO statuses: draft | submitted | under_review | approved | rejected | withdrawn
      const coOpen = co.filter((x: any) => !x.dateApproved && x.status !== 'approved' && x.status !== 'rejected' && x.status !== 'withdrawn');
      const coPendingCost = coOpen.reduce((sum: number, x: any) => sum + (x.costImpact || 0), 0);

      const newHealth: RegisterHealth = {
        tasks: {
          total: tsk.length,
          done: tsk.filter((x: any) => isCompletedTask(x)).length,
          inProgress: tsk.filter((x: any) => x.status === 'in-progress').length,
          overdue: taskOverdue.length,
        },
        rfis: { open: r.filter(isAwaitingResponse).length, overdue: rfiOverdue.length },
        risks: { critical: riskCritical.length, high: riskHigh.length, open: riskOpen.length },
        submittals: { pendingReview: subPending.length, overdue: subOverdue.length },
        cos: { open: coOpen.length, pendingCost: coPendingCost },
        finance: financeSummary?.totalBudgetHours > 0
          ? {
              budgetTotal: financeSummary.totalBudgetHours,
              actualSpend: financeSummary.totalActualHours,
              variancePercent: Math.round(
                ((financeSummary.totalActualHours - financeSummary.totalBudgetHours) /
                  financeSummary.totalBudgetHours) * 1000
              ) / 10,
              overrun: financeSummary.overrun || false,
            }
          : null,
      };
      setHealth(newHealth);

      // ── Attention items ──────────────────────────────────────────────────────
      const items: AttentionItem[] = [];

      // Critical risks with no mitigation
      riskCritical
        .filter((x: any) => !x.mitigation?.trim())
        .slice(0, 3)
        .forEach((x: any) => {
          items.push({
            id: x.id, type: 'risk', tab: 'risks',
            title: x.title,
            detail: t('project:briefRiskNoMitigation', { score: x.riskScore }),
            severity: 'critical',
          });
        });

      // RFIs overdue > 14 days
      rfiOverdue
        .filter((x: any) => daysAgo(x.responseDue) > 14)
        .slice(0, 3)
        .forEach((x: any) => {
          items.push({
            id: x.id, type: 'rfi', tab: 'rfi',
            title: x.subject,
            detail: t('project:briefRfiOverdueNoReply', { n: daysAgo(x.responseDue) }),
            severity: 'critical',
            daysOverdue: daysAgo(x.responseDue),
          });
        });

      // Overdue tasks with high priority
      taskOverdue
        .filter((x: any) => x.priority === 'high' || x.priority === 'critical')
        .slice(0, 3)
        .forEach((x: any) => {
          const days = daysAgo(new Date(x.dueDate).getTime());
          items.push({
            id: x.id, type: 'task', tab: 'tasks',
            title: x.title,
            detail: t('project:briefTaskOverdueStatus', { n: days, status: x.status }),
            severity: days > 7 ? 'critical' : 'high',
            daysOverdue: days,
          });
        });

      // High risks with no mitigation
      riskHigh
        .filter((x: any) => !x.mitigation?.trim())
        .slice(0, 2)
        .forEach((x: any) => {
          items.push({
            id: x.id, type: 'risk', tab: 'risks',
            title: x.title,
            detail: t('project:briefRiskMitigationNeeded', { score: x.riskScore }),
            severity: 'high',
          });
        });

      // RFIs overdue ≤ 14 days
      rfiOverdue
        .filter((x: any) => daysAgo(x.responseDue) <= 14)
        .slice(0, 2)
        .forEach((x: any) => {
          items.push({
            id: x.id, type: 'rfi', tab: 'rfi',
            title: x.subject,
            detail: t('project:briefRfiOverdue', { n: daysAgo(x.responseDue) }),
            severity: 'high',
            daysOverdue: daysAgo(x.responseDue),
          });
        });

      // Remaining overdue tasks (medium priority)
      taskOverdue
        .filter((x: any) => x.priority !== 'high' && x.priority !== 'critical')
        .slice(0, 2)
        .forEach((x: any) => {
          const days = daysAgo(new Date(x.dueDate).getTime());
          items.push({
            id: x.id, type: 'task', tab: 'tasks',
            title: x.title,
            detail: t('project:briefTaskOverdue', { n: days }),
            severity: 'medium',
            daysOverdue: days,
          });
        });

      // Submittals overdue
      subOverdue.slice(0, 2).forEach((x: any) => {
        items.push({
          id: x.id, type: 'submittal', tab: 'submittals',
          title: x.title,
          detail: t('project:briefSubmittalOverdue'),
          severity: 'medium',
        });
      });

      // Change orders open > 21 days
      coOpen
        .filter((x: any) => x.dateRaised && daysAgo(x.dateRaised) > 21)
        .slice(0, 2)
        .forEach((x: any) => {
          const costPart = x.costImpact
            ? t('project:briefCostImpactHours', { sign: x.costImpact > 0 ? '+' : '', n: x.costImpact })
            : t('project:briefNoCostImpact');
          items.push({
            id: x.id, type: 'co', tab: 'change-orders',
            title: x.title,
            detail: t('project:briefCoAwaitingApproval', { n: daysAgo(x.dateRaised), costPart }),
            severity: 'medium',
          });
        });

      // Sort: critical first, then high, then medium; within same severity by daysOverdue desc
      items.sort((a, b) => {
        const sOrder = { critical: 0, high: 1, medium: 2 };
        if (sOrder[a.severity] !== sOrder[b.severity]) return sOrder[a.severity] - sOrder[b.severity];
        return (b.daysOverdue ?? 0) - (a.daysOverdue ?? 0);
      });

      setAttention(items.slice(0, 8));

      // ── Brief (lazy) ─────────────────────────────────────────────────────────
      let briefData = getProjectBrief(projectId);
      if (!briefData) briefData = await initializeProjectBrief(projectId, projectName);
      setBrief(briefData);

    } finally {
      setLoading(false);
    }
  }, [projectId, projectName, t]);

  useEffect(() => { void loadAll(); }, [loadAll]);

  const handleAiRefresh = async () => {
    setRefreshing(true);
    try {
      const refreshed = await refreshBriefFromData(projectId, tasks, notes);
      if (refreshed) {
        setBrief(refreshed);
        setBriefOpen(true);
      }
    } catch (e) {
      console.error('[ProjectBrief] AI refresh failed:', e);
    } finally {
      setRefreshing(false);
    }
  };

  const goTo = (tab: string) => onTabChange?.(tab);

  // ── Timeline progress ──────────────────────────────────────────────────────
  const timelineProgress = (() => {
    if (!project?.startDate || !project?.endDate) return null;
    const start = new Date(project.startDate).getTime();
    const end = new Date(project.endDate).getTime();
    const now = Date.now();
    const pct = Math.min(100, Math.max(0, Math.round(((now - start) / (end - start)) * 100)));
    const daysLeft = Math.max(0, Math.ceil((end - now) / 86_400_000));
    const totalDays = Math.ceil((end - start) / 86_400_000);
    return { pct, daysLeft, totalDays };
  })();

  if (loading) {
    return (
      <div className="flex items-center justify-center h-48 text-muted-foreground text-sm">
        <RefreshCw className="h-4 w-4 animate-spin mr-2" />
        {t('project:loadingProjectDataEllipsis')}
      </div>
    );
  }

  const criticalCount = attention.filter(a => a.severity === 'critical').length;
  const highCount = attention.filter(a => a.severity === 'high').length;
  const allClear = attention.length === 0;

  return (
    <div className="space-y-4">

      {project && <ProjectProfileCard project={project} />}

      {project && <AtlasReviews projectId={project.id} />}
      {project && <ProjectPulseCard projectId={project.id} />}
      {project && <AtlasMonitoringSetup projectId={project.id} />}

      {/* ── Attention Panel ──────────────────────────────────────────────────── */}
      <div className="rounded-xl border bg-card">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border/50">
          <div className="flex items-center gap-2">
            {allClear ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
            ) : criticalCount > 0 ? (
              <AlertTriangle className="h-4 w-4 text-red-500" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-amber-500" />
            )}
            <span className="text-sm font-semibold">
              {allClear ? t('project:allClearLabel') : t('project:needsAttentionLabel')}
            </span>
            {!allClear && (
              <div className="flex items-center gap-1.5 ml-1">
                {criticalCount > 0 && (
                  <Badge variant="destructive" className="text-[10px] h-4 px-1.5">
                    {t('project:criticalCountBadge', { n: criticalCount })}
                  </Badge>
                )}
                {highCount > 0 && (
                  <Badge variant="outline" className="text-[10px] h-4 px-1.5 text-amber-500 border-amber-500/40">
                    {t('project:highCountBadge', { n: highCount })}
                  </Badge>
                )}
              </div>
            )}
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-[11px] gap-1"
            onClick={() => void loadAll()}
          >
            <RefreshCw className="h-3 w-3" />
            {t('project:refreshButton')}
          </Button>
        </div>

        {allClear ? (
          <div className="px-4 py-6 flex items-center gap-3 text-emerald-500">
            <CheckCircle2 className="h-8 w-8 shrink-0" />
            <div>
              <p className="font-semibold">{t('project:noOutstandingIssues')}</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                {t('project:allClearDetail')}
              </p>
            </div>
          </div>
        ) : (
          <ul className="divide-y divide-border/30">
            {attention.map((item) => (
              <li key={item.id}>
                <button
                  onClick={() => goTo(item.tab)}
                  className={`w-full flex items-start gap-3 px-4 py-3 border-l-2 hover:bg-muted/40 transition-colors text-left ${severityColor(item.severity)}`}
                >
                  <div className={`mt-1.5 h-2 w-2 rounded-full shrink-0 ${severityDot(item.severity)}`} />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">{item.title}</p>
                    <p className="text-[11px] text-muted-foreground mt-0.5">{item.detail}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${
                      item.severity === 'critical' ? 'text-red-400 bg-red-500/10' :
                      item.severity === 'high' ? 'text-amber-400 bg-amber-500/10' :
                      'text-blue-400 bg-blue-500/10'
                    }`}>
                      {t(SEVERITY_LABEL_KEY[item.severity])}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 text-muted-foreground/50" />
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* ── Register Health Strip ─────────────────────────────────────────────── */}
      {health && (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2">
          {/* Tasks */}
          <HealthTile
            icon={<CheckSquare className="h-4 w-4" />}
            label={t('project:tasksLabel')}
            main={`${health.tasks.done}/${health.tasks.total}`}
            sub={health.tasks.overdue > 0 ? t('project:overdueSub', { n: health.tasks.overdue }) : t('project:activeSub', { n: health.tasks.inProgress })}
            status={health.tasks.overdue > 0 ? 'warn' : health.tasks.total === health.tasks.done && health.tasks.total > 0 ? 'ok' : 'neutral'}
            progress={health.tasks.total > 0 ? Math.round((health.tasks.done / health.tasks.total) * 100) : 0}
            onClick={() => goTo('tasks')}
          />

          {/* RFIs */}
          <HealthTile
            icon={<FileQuestion className="h-4 w-4" />}
            label={t('project:rfisLabel')}
            main={t('project:openSub', { n: health.rfis.open })}
            sub={health.rfis.overdue > 0 ? t('project:overdueSub', { n: health.rfis.overdue }) : t('project:allOnTimeSub')}
            status={health.rfis.overdue > 0 ? (health.rfis.overdue > 2 ? 'crit' : 'warn') : 'ok'}
            onClick={() => goTo('rfi')}
          />

          {/* Risks */}
          <HealthTile
            icon={<ShieldAlert className="h-4 w-4" />}
            label={t('project:risksLabel')}
            main={health.risks.open > 0 ? t('project:openSub', { n: health.risks.open }) : t('project:noneOpenSub')}
            sub={health.risks.critical > 0 ? t('project:criticalSub', { n: health.risks.critical }) : health.risks.high > 0 ? t('project:highSub', { n: health.risks.high }) : t('project:noCriticalRisksSub')}
            status={health.risks.critical > 0 ? 'crit' : health.risks.high > 0 ? 'warn' : 'ok'}
            onClick={() => goTo('risks')}
          />

          {/* Submittals */}
          <HealthTile
            icon={<ClipboardList className="h-4 w-4" />}
            label={t('project:submittalsTileLabel')}
            main={health.submittals.pendingReview > 0 ? t('project:pendingSub', { n: health.submittals.pendingReview }) : t('project:nonePendingSub')}
            sub={health.submittals.overdue > 0 ? t('project:overdueSub', { n: health.submittals.overdue }) : t('project:onScheduleSub')}
            status={health.submittals.overdue > 0 ? 'crit' : health.submittals.pendingReview > 0 ? 'warn' : 'ok'}
            onClick={() => goTo('submittals')}
          />

          {/* Change Orders */}
          <HealthTile
            icon={<GitPullRequest className="h-4 w-4" />}
            label={t('project:changeOrdersTileLabel')}
            main={health.cos.open > 0 ? t('project:openSub', { n: health.cos.open }) : t('project:noneOpenSub')}
            sub={health.cos.pendingCost !== 0 ? t('project:pendingCostHoursSub', { sign: health.cos.pendingCost > 0 ? '+' : '', n: health.cos.pendingCost }) : t('project:briefNoCostImpact')}
            status={health.cos.open > 3 ? 'warn' : health.cos.open > 0 ? 'neutral' : 'ok'}
            onClick={() => goTo('change-orders')}
          />

          {/* Budget or Timeline */}
          {health.finance ? (
            <HealthTile
              icon={<DollarSign className="h-4 w-4" />}
              label={t('project:budgetTileLabel')}
              main={t('project:variancePctMain', { sign: health.finance.variancePercent > 0 ? '+' : '', pct: health.finance.variancePercent })}
              sub={health.finance.overrun ? t('project:overBudgetSub') : health.finance.variancePercent < 0 ? t('project:underBudgetSub') : t('project:onBudgetSub')}
              status={health.finance.variancePercent > 25 ? 'crit' : health.finance.overrun ? 'warn' : 'ok'}
              trendIcon={
                health.finance.variancePercent > 5 ? <TrendingUp className="h-3 w-3" /> :
                health.finance.variancePercent < -5 ? <TrendingDown className="h-3 w-3" /> :
                <Minus className="h-3 w-3" />
              }
              onClick={() => goTo('finance')}
            />
          ) : timelineProgress ? (
            <HealthTile
              icon={<CalendarClock className="h-4 w-4" />}
              label={t('project:timelineTileLabel')}
              main={`${timelineProgress.pct}%`}
              sub={t('project:daysRemainingSub', { n: timelineProgress.daysLeft })}
              status={timelineProgress.daysLeft < 14 ? 'warn' : 'neutral'}
              progress={timelineProgress.pct}
              onClick={() => goTo('gantt')}
            />
          ) : (
            <HealthTile
              icon={<CalendarClock className="h-4 w-4" />}
              label={t('project:timelineTileLabel')}
              main={t('project:noDataDash')}
              sub={t('project:noDatesSetSub')}
              status="neutral"
              onClick={() => goTo('gantt')}
            />
          )}
        </div>
      )}

      {/* ── Timeline bar (if project has dates) ──────────────────────────────── */}
      {timelineProgress && (
        <div className="rounded-xl border bg-card px-4 py-3">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2 text-sm font-medium">
              <CalendarClock className="h-4 w-4 text-muted-foreground" />
              {t('project:projectTimelineLabel')}
            </div>
            <div className="text-xs text-muted-foreground">
              {timelineProgress.daysLeft > 0
                ? t('project:daysRemainingOfTotal', { days: timelineProgress.daysLeft, total: timelineProgress.totalDays })
                : t('project:projectPastEndDate')}
            </div>
          </div>
          <Progress value={timelineProgress.pct} className="h-2" />
          <div className="flex justify-between text-[10px] text-muted-foreground mt-1.5">
            <span>{project?.startDate ? formatDate(project.startDate) : ''}</span>
            <span className="font-medium">{t('project:percentElapsed', { pct: timelineProgress.pct })}</span>
            <span>{project?.endDate ? formatDate(project.endDate) : ''}</span>
          </div>
        </div>
      )}

      {/* ── AI Brief (collapsible) ────────────────────────────────────────────── */}
      <div className="rounded-xl border bg-card">
        <button
          className="w-full flex items-center justify-between px-4 py-3 text-left hover:bg-muted/20 transition-colors"
          onClick={() => setBriefOpen(!briefOpen)}
        >
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-violet-400" />
            <span className="text-sm font-semibold">{t('project:aiProjectBriefTitle')}</span>
            {brief && (
              <Badge variant="outline" className="text-[10px] h-4 px-1.5">
                v{brief.version}
              </Badge>
            )}
            {brief?.lastUpdated && (
              <span className="text-[11px] text-muted-foreground/60">
                {t('project:updatedDateLabel', { date: formatDate(brief.lastUpdated) })}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2" onClick={e => e.stopPropagation()}>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-[11px] gap-1"
              disabled={refreshing}
              onClick={handleAiRefresh}
            >
              <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
              {refreshing ? t('project:generating') : t('project:aiRefreshButton')}
            </Button>
            {briefOpen
              ? <ChevronUp className="h-4 w-4 text-muted-foreground" />
              : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
          </div>
        </button>

        <AnimatePresence>
          {briefOpen && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="overflow-hidden"
            >
              <div className="px-4 pb-4 space-y-3 border-t border-border/40 pt-3">
                {brief ? (
                  <>
                    {brief.overview && brief.overview !== 'Project created.' && !brief.overview.startsWith('**UPDATED') ? (
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground/60 mb-1">{t('project:overviewLabel')}</p>
                        <p className="text-sm text-foreground/80 leading-relaxed">{brief.overview}</p>
                      </div>
                    ) : (
                      <p className="text-sm text-muted-foreground/60 italic">
                        {t('project:noAiSummaryYet')}
                      </p>
                    )}
                    {brief.currentStatus && brief.currentStatus !== 'Updated' && (
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground/60 mb-1">{t('project:currentStatusLabel')}</p>
                        <p className="text-sm text-foreground/80">{brief.currentStatus}</p>
                      </div>
                    )}
                    {brief.goals.length > 0 && (
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground/60 mb-1">{t('project:goalsLabel')}</p>
                        <ul className="space-y-1">
                          {brief.goals.slice(0, 4).map((g, i) => (
                            <li key={i} className="text-sm text-foreground/70 flex items-start gap-1.5">
                              <span className="text-muted-foreground/40 mt-0.5 shrink-0">·</span>
                              {g}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground/60">{t('project:briefNotAvailable')}</p>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

    </div>
  );
}

// ── HealthTile sub-component ───────────────────────────────────────────────────

interface HealthTileProps {
  icon: React.ReactNode;
  label: string;
  main: string;
  sub: string;
  status: 'ok' | 'warn' | 'crit' | 'neutral';
  progress?: number;
  trendIcon?: React.ReactNode;
  onClick?: () => void;
}

function HealthTile({ icon, label, main, sub, status, progress, trendIcon, onClick }: HealthTileProps) {
  const borderColor = {
    ok:      'border-emerald-500/30',
    warn:    'border-amber-500/30',
    crit:    'border-red-500/40',
    neutral: 'border-border',
  }[status];

  const iconColor = {
    ok:      'text-emerald-400',
    warn:    'text-amber-400',
    crit:    'text-red-400',
    neutral: 'text-muted-foreground',
  }[status];

  const mainColor = {
    ok:      'text-emerald-400',
    warn:    'text-amber-400',
    crit:    'text-red-400',
    neutral: 'text-foreground',
  }[status];

  return (
    <button
      onClick={onClick}
      className={`rounded-xl border bg-card p-3 text-left hover:bg-muted/40 active:scale-[0.98] transition-all ${borderColor} group`}
    >
      <div className="flex items-center justify-between mb-1.5">
        <span className={iconColor}>{icon}</span>
        {trendIcon && <span className={iconColor}>{trendIcon}</span>}
        <ArrowRight className="h-3 w-3 text-muted-foreground/30 group-hover:text-muted-foreground/70 transition-colors" />
      </div>
      <p className={`text-base font-bold leading-none mb-1 ${mainColor}`}>{main}</p>
      <p className="text-[11px] text-muted-foreground leading-tight">{sub}</p>
      {progress !== undefined && (
        <Progress value={progress} className="h-1 mt-2" />
      )}
      <p className="text-[10px] text-muted-foreground/50 mt-1.5 uppercase tracking-wide">{label}</p>
    </button>
  );
}

export default ProjectBrief;
