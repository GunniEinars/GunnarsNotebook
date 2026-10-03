/**
 * TaskIntelPanel — Atlas-powered right panel for the Tasks page.
 *
 * Two modes:
 *   Overview  — shown when no task is selected. Displays Focus Today (urgency-ranked),
 *               stats strip, and recent activity — all client-side, no AI call.
 *   Detail    — shown when a task is selected. Full task info + related RFIs/risks/notes
 *               from the same project, plus quick actions (status change, edit, done).
 *
 * All data flows through the parent's allTasks/filteredTasks state which already
 * refreshes on DATA_CHANGED_EVENT — so CatchUp, the local API, and Atlas autonomous
 * agent actions all cascade into this panel automatically.
 */

import { useEffect, useState, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Brain, AlertTriangle, CheckCircle2, Circle,
  ArrowRight, Pencil, Trash2, CalendarDays, FolderOpen,
  Zap, TrendingUp, AlertCircle, Activity, ChevronRight, Archive,
} from 'lucide-react';
import { Button } from '../ui/button';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { isAwaitingResponse } from '../../lib/rfiStatus';
import type { Task, Project } from '@/shared/types';
import { formatDateShort } from '../../lib/dateFormat';
import { isOpenTask, isCompletedTask } from '../../lib/taskStatus';
import { isOpenRisk, riskScoreOf } from '../../lib/riskStatus';

// ── Urgency scoring ───────────────────────────────────────────────────────────

function urgencyScore(task: Task): number {
  const now = Date.now();
  let score = 0;
  const due = task.dueDate ? new Date(task.dueDate).getTime() : null;
  if (due && due < now)                    score += 50; // overdue
  else if (due && due - now < 86_400_000)  score += 30; // due today
  else if (due && due - now < 7 * 86_400_000) score += 15; // due this week
  if (task.priority === 'critical')        score += 25;
  else if (task.priority === 'urgent')     score += 20;
  else if (task.priority === 'high')       score += 10;
  if (task.status === 'blocked')           score += 15;
  if (task.status === 'in-progress')       score += 5;
  return score;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function fmtDate(d: Date | string | number | null | undefined): string {
  if (!d) return '';
  try {
    return formatDateShort(d);
  } catch { return ''; }
}

function daysLabel(task: Task, t: (key: string, opts?: any) => string): { label: string; color: string } | null {
  if (!task.dueDate) return null;
  const now = Date.now();
  const due = new Date(task.dueDate).getTime();
  const diff = due - now;
  const days = Math.ceil(diff / 86_400_000);
  if (days < 0) return { label: t('tasks:daysOverdueLabel', { n: Math.abs(days) }), color: 'text-red-500' };
  if (days === 0) return { label: t('tasks:dueTodayInline'), color: 'text-amber-500' };
  if (days === 1) return { label: t('tasks:dueTomorrowLabel'), color: 'text-amber-400' };
  if (days <= 7)  return { label: t('tasks:dueInDaysLabel', { n: days }), color: 'text-blue-500' };
  return { label: t('tasks:dueOnDateLabel', { date: fmtDate(task.dueDate) }), color: 'text-muted-foreground' };
}

function getStatusMeta(t: (key: string, opts?: any) => string): Record<string, { label: string; icon: React.ReactNode; cls: string }> {
  return {
    'todo':        { label: t('tasks:statusTodoOption'),       icon: <Circle className="h-3.5 w-3.5" />,         cls: 'text-slate-500 bg-slate-100 dark:bg-slate-800' },
    'in-progress': { label: t('tasks:statusInProgressOption'), icon: <Activity className="h-3.5 w-3.5" />,       cls: 'text-blue-600 bg-blue-100 dark:bg-blue-900/40' },
    'blocked':     { label: t('tasks:statusBlockedOption'),    icon: <AlertCircle className="h-3.5 w-3.5" />,    cls: 'text-red-600 bg-red-100 dark:bg-red-900/40' },
    'review':      { label: t('tasks:statusReviewLabel'),      icon: <ChevronRight className="h-3.5 w-3.5" />,   cls: 'text-purple-600 bg-purple-100 dark:bg-purple-900/40' },
    'done':        { label: t('tasks:statusDoneOption'),       icon: <CheckCircle2 className="h-3.5 w-3.5" />,   cls: 'text-emerald-600 bg-emerald-100 dark:bg-emerald-900/40' },
    // Shelved, NOT completed — see taskStatus.ts. Without this entry the chip
    // fell through to Todo, which mis-states the row's own status.
    'archived':    { label: t('tasks:statusArchivedOption'),   icon: <Archive className="h-3.5 w-3.5" />,        cls: 'text-slate-500 bg-slate-100 dark:bg-slate-800' },
  };
}

const PRIORITY_LABEL_KEY: Record<string, string> = {
  critical: 'tasks:priorityCritical',
  urgent: 'tasks:priorityUrgent',
  high: 'tasks:priorityHigh',
  medium: 'tasks:priorityMedium',
  low: 'tasks:priorityLow',
};

const PRIORITY_CLS: Record<string, string> = {
  critical: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
  urgent:   'bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300',
  high:     'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
  medium:   'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
  low:      'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400',
};

// ── Sub-components ────────────────────────────────────────────────────────────

function StatCard({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className="rounded-lg border bg-card p-3 text-center">
      <div className={`text-2xl font-bold ${color}`}>{value}</div>
      <div className="text-[10px] text-muted-foreground mt-0.5 font-medium uppercase tracking-wide">{label}</div>
    </div>
  );
}

function FocusTaskRow({ task, project, onClick }: { task: Task; project?: Project; onClick: () => void }) {
  const { t } = useTranslation(['tasks', 'common']);
  const days = daysLabel(task, t);
  const statusMeta = getStatusMeta(t);
  const sm = statusMeta[task.status] ?? statusMeta['todo'];
  return (
    <button
      onClick={onClick}
      className="w-full text-left flex items-start gap-2.5 p-2.5 rounded-lg hover:bg-muted/60 transition-colors group"
    >
      <div className={`mt-0.5 shrink-0 ${sm.cls} rounded p-1`}>{sm.icon}</div>
      <div className="flex-1 min-w-0">
        <div className="text-sm font-medium truncate">{task.title}</div>
        <div className="flex items-center gap-2 mt-0.5 flex-wrap">
          {project && (
            <span className="text-[10px] text-muted-foreground flex items-center gap-0.5">
              <FolderOpen className="h-2.5 w-2.5" />{project.name}
            </span>
          )}
          {days && <span className={`text-[10px] font-medium ${days.color}`}>{days.label}</span>}
        </div>
      </div>
      <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/0 group-hover:text-muted-foreground transition-colors shrink-0 mt-1" />
    </button>
  );
}

// ── Overview panel (no task selected) ────────────────────────────────────────

function OverviewPanel({ allTasks, projects, onTaskSelect }: {
  allTasks: Task[];
  projects: Project[];
  onTaskSelect: (task: Task) => void;
}) {
  const { t } = useTranslation(['tasks', 'common']);
  const now = Date.now();

  const activeTasks = allTasks.filter(t => isOpenTask(t));
  const overdue     = activeTasks.filter(t => t.dueDate && new Date(t.dueDate).getTime() < now);
  const dueToday    = activeTasks.filter(t => {
    if (!t.dueDate) return false;
    const d = new Date(t.dueDate); d.setHours(0,0,0,0);
    const today = new Date(); today.setHours(0,0,0,0);
    return d.getTime() === today.getTime();
  });
  const inProgress  = allTasks.filter(t => t.status === 'in-progress');
  const doneRecent  = allTasks.filter(t => isCompletedTask(t) && t.updatedAt && now - new Date(t.updatedAt).getTime() < 86_400_000);

  const focusTasks = useMemo(() => {
    return [...activeTasks]
      .sort((a, b) => urgencyScore(b) - urgencyScore(a))
      .slice(0, 5);
  }, [allTasks]);

  // Recent activity: any task updated in last 48h, newest first
  const recentActivity = useMemo(() => {
    return [...allTasks]
      .filter(t => t.updatedAt && now - new Date(t.updatedAt).getTime() < 48 * 3600_000)
      .sort((a, b) => new Date(b.updatedAt!).getTime() - new Date(a.updatedAt!).getTime())
      .slice(0, 5);
  }, [allTasks]);

  return (
    <div className="space-y-5">
      {/* Stats strip */}
      <div>
        <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">{t('tasks:overviewLabel')}</div>
        <div className="grid grid-cols-2 gap-2">
          <StatCard label={t('tasks:overdueOption')}     value={overdue.length}    color={overdue.length > 0 ? 'text-red-500' : 'text-emerald-500'} />
          <StatCard label={t('tasks:dueTodayOption')}   value={dueToday.length}   color={dueToday.length > 0 ? 'text-amber-500' : 'text-slate-400'} />
          <StatCard label={t('tasks:statusInProgressOption')} value={inProgress.length} color="text-blue-500" />
          <StatCard label={t('tasks:statDoneToday')}  value={doneRecent.length} color="text-emerald-500" />
        </div>
      </div>

      {/* Focus Today */}
      <div>
        <div className="flex items-center gap-1.5 mb-2">
          <Zap className="h-3.5 w-3.5 text-amber-500" />
          <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('tasks:focusNowLabel')}</span>
        </div>
        {focusTasks.length === 0 ? (
          <p className="text-xs text-muted-foreground py-2">{t('tasks:allCaughtUpHint')}</p>
        ) : (
          <div className="space-y-0.5">
            {focusTasks.map(t => (
              <FocusTaskRow
                key={t.id}
                task={t}
                project={projects.find(p => p.id === t.projectId)}
                onClick={() => onTaskSelect(t)}
              />
            ))}
          </div>
        )}
      </div>

      {/* Recent activity */}
      {recentActivity.length > 0 && (
        <div>
          <div className="flex items-center gap-1.5 mb-2">
            <Activity className="h-3.5 w-3.5 text-blue-500" />
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('tasks:recentActivityLabel')}</span>
          </div>
          <div className="space-y-0.5">
            {recentActivity.map(rt => {
              const statusMeta = getStatusMeta(t);
              const sm = statusMeta[rt.status] ?? statusMeta['todo'];
              return (
                <button
                  key={rt.id}
                  onClick={() => onTaskSelect(rt)}
                  className="w-full text-left flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-muted/60 transition-colors"
                >
                  <span className={`${sm.cls} rounded p-0.5`}>{sm.icon}</span>
                  <span className="text-xs truncate flex-1">{rt.title}</span>
                  <span className="text-[10px] text-muted-foreground shrink-0">
                    {rt.updatedAt ? fmtDate(rt.updatedAt) : ''}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Atlas tip */}
      <div className="rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/30 p-3">
        <div className="flex items-center gap-1.5 mb-1.5">
          <Brain className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
          <span className="text-xs font-semibold text-indigo-700 dark:text-indigo-300">Atlas</span>
        </div>
        <p className="text-xs text-indigo-700 dark:text-indigo-300 leading-relaxed">
          {overdue.length > 0
            ? (overdue.length === 1 ? t('tasks:atlasTipOverdueOne', { n: overdue.length }) : t('tasks:atlasTipOverdueOther', { n: overdue.length }))
            : inProgress.length > 0
              ? (inProgress.length === 1 ? t('tasks:atlasTipInProgressOne', { n: inProgress.length }) : t('tasks:atlasTipInProgressOther', { n: inProgress.length }))
              : t('tasks:atlasTipAllOnTrack')}
        </p>
      </div>
    </div>
  );
}

// ── Detail panel (task selected) ─────────────────────────────────────────────

interface RelatedItem {
  kind: 'rfi' | 'risk' | 'note';
  id: string;
  label: string;
  sub?: string;
}

const STATUS_CYCLE: Record<string, string> = {
  'todo': 'in-progress',
  'in-progress': 'review',
  'review': 'done',
  'done': 'todo',
};

function DetailPanel({ task, projects, onEdit, onDelete, onStatusChange, onDeselect }: {
  task: Task;
  projects: Project[];
  onEdit: () => void;
  onDelete: () => void;
  onStatusChange: (status: string) => void;
  onDeselect: () => void;
}) {
  const { t } = useTranslation(['tasks', 'common']);
  const [related, setRelated] = useState<RelatedItem[]>([]);
  const [loadingRelated, setLoadingRelated] = useState(false);

  const project = projects.find(p => p.id === task.projectId);
  const days = daysLabel(task, t);
  const statusMeta = getStatusMeta(t);
  const sm = statusMeta[task.status] ?? statusMeta['todo'];
  const nextStatus = STATUS_CYCLE[task.status] ?? 'todo';
  const nextSm = statusMeta[nextStatus] ?? statusMeta['todo'];

  // Fetch related items when task or project changes
  useEffect(() => {
    if (!task.projectId) { setRelated([]); return; }
    setLoadingRelated(true);
    const projId = task.projectId;

    Promise.allSettled([
      tauriAdapter.invoke<any[]>('rfi:list', { projectId: projId }),
      tauriAdapter.invoke<any[]>('risk:list', { projectId: projId }),
      tauriAdapter.invoke<any[]>('note:list', { projectId: projId }),
    ]).then(([rfis, risks, notes]) => {
      const items: RelatedItem[] = [];

      // Open RFIs (up to 3)
      const rfiList = rfis.status === 'fulfilled' ? (rfis.value ?? []) : [];
      rfiList
        // Was ![closed,answered], which let a REJECTED RFI show as
        // still needing attention. Ask the shared predicate instead.
        .filter((r: any) => isAwaitingResponse(r))
        .slice(0, 3)
        .forEach((r: any) => items.push({
          kind: 'rfi', id: r.id,
          label: r.subject || r.rfiNo || 'RFI',
          sub: r.status,
        }));

      // Critical/high risks (up to 2)
      const riskList = risks.status === 'fulfilled' ? (risks.value ?? []) : [];
      riskList
        .filter((r: any) => isOpenRisk(r) && riskScoreOf(r) >= 9)
        .slice(0, 2)
        .forEach((r: any) => items.push({
          kind: 'risk', id: r.id,
          label: r.title || 'Risk',
          sub: `score ${r.riskScore ?? r.risk_score ?? 0}`,
        }));

      // Recent notes (up to 2)
      const noteList = notes.status === 'fulfilled' ? (notes.value ?? []) : [];
      noteList
        .filter((n: any) => {
          try {
            const m = typeof n.metadata === 'string' ? JSON.parse(n.metadata) : (n.metadata ?? {});
            return !['transmittal','email_intel','atlas_memory','meeting_minutes'].includes(m.type);
          } catch { return true; }
        })
        .sort((a: any, b: any) => (b.updatedAt || 0) - (a.updatedAt || 0))
        .slice(0, 2)
        .forEach((n: any) => items.push({
          kind: 'note', id: n.id,
          label: n.title || 'Note',
          sub: fmtDate(n.updatedAt),
        }));

      setRelated(items);
    }).finally(() => setLoadingRelated(false));
  }, [task.id, task.projectId]);

  const ICON_MAP = {
    rfi:  <AlertTriangle className="h-3 w-3 text-amber-500" />,
    risk: <TrendingUp className="h-3 w-3 text-red-500" />,
    note: <Brain className="h-3 w-3 text-indigo-500" />,
  };

  return (
    <div className="space-y-4">
      {/* Back button */}
      <button
        onClick={onDeselect}
        className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1 transition-colors"
      >
        ← {t('tasks:allTasksBackLabel')}
      </button>

      {/* Task header */}
      <div className="space-y-2">
        <h3 className="font-semibold text-base leading-snug">{task.title}</h3>
        <div className="flex items-center gap-2 flex-wrap">
          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${sm.cls}`}>
            {sm.icon}{sm.label}
          </span>
          {task.priority && (
            <span className={`px-2 py-0.5 rounded-full text-xs font-semibold capitalize ${PRIORITY_CLS[task.priority] ?? ''}`}>
              {PRIORITY_LABEL_KEY[task.priority] ? t(PRIORITY_LABEL_KEY[task.priority]) : task.priority}
            </span>
          )}
        </div>
      </div>

      {/* Meta */}
      <div className="space-y-1.5 text-sm">
        {project && (
          <div className="flex items-center gap-2 text-muted-foreground">
            <div className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: project.color || '#6366f1' }} />
            <span className="text-xs">{project.name}</span>
          </div>
        )}
        {days && (
          <div className={`flex items-center gap-1.5 text-xs ${days.color}`}>
            <CalendarDays className="h-3.5 w-3.5" />
            {days.label}
            {task.dueDate && <span className="text-muted-foreground">· {fmtDate(task.dueDate)}</span>}
          </div>
        )}
      </div>

      {/* Description */}
      {task.description && (
        <div className="text-sm text-muted-foreground leading-relaxed border-l-2 border-muted pl-3">
          {task.description.slice(0, 300)}{task.description.length > 300 ? '…' : ''}
        </div>
      )}

      {/* Quick actions */}
      <div className="flex flex-col gap-2">
        <Button
          size="sm"
          variant="outline"
          className="w-full justify-start gap-2 h-8 text-xs"
          onClick={() => onStatusChange(nextStatus)}
        >
          <span className={`${(statusMeta[nextStatus] ?? statusMeta['todo']).cls} rounded p-0.5`}>
            {nextSm.icon}
          </span>
          {t('tasks:moveToPrefix')} {nextSm.label}
          <ArrowRight className="h-3 w-3 ml-auto" />
        </Button>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" className="flex-1 gap-1.5 h-8 text-xs" onClick={onEdit}>
            <Pencil className="h-3 w-3" /> {t('common:edit')}
          </Button>
          {isOpenTask(task) && (
            <Button
              size="sm"
              variant="outline"
              className="flex-1 gap-1.5 h-8 text-xs text-emerald-600 border-emerald-200 hover:bg-emerald-50 dark:border-emerald-800 dark:hover:bg-emerald-950/30"
              onClick={() => onStatusChange('done')}
            >
              <CheckCircle2 className="h-3 w-3" /> {t('common:done')}
            </Button>
          )}
        </div>
        <Button size="sm" variant="ghost" className="w-full gap-1.5 h-7 text-xs text-destructive hover:text-destructive" onClick={onDelete}>
          <Trash2 className="h-3 w-3" /> {t('tasks:deleteTaskButton')}
        </Button>
      </div>

      {/* Related items */}
      <div>
        <div className="flex items-center gap-1.5 mb-2">
          <Brain className="h-3.5 w-3.5 text-indigo-500" />
          <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
            {task.projectId ? t('tasks:atlasSeesInProjectLabel') : t('tasks:atlasIntelligenceLabel')}
          </span>
        </div>
        {loadingRelated ? (
          <p className="text-xs text-muted-foreground">{t('common:loading')}</p>
        ) : related.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {task.projectId ? t('tasks:noOpenItemsHint') : t('tasks:linkTaskToProjectHint')}
          </p>
        ) : (
          <div className="space-y-1">
            {related.map((item) => (
              <div key={item.id} className="flex items-center gap-2 px-2 py-1.5 rounded-md bg-muted/40 text-xs">
                {ICON_MAP[item.kind]}
                <span className="truncate flex-1">{item.label}</span>
                {item.sub && <span className="text-muted-foreground shrink-0">{item.sub}</span>}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Atlas commentary */}
      <div className="rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/30 p-3">
        <div className="flex items-center gap-1.5 mb-1">
          <Brain className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
          <span className="text-xs font-semibold text-indigo-700 dark:text-indigo-300">Atlas</span>
        </div>
        <p className="text-xs text-indigo-700 dark:text-indigo-300 leading-relaxed">
          {isCompletedTask(task)
            ? t('tasks:taskCompletedAtlasNote')
            : days && days.color === 'text-red-500'
              ? t('tasks:taskOverdueAtlasNote')
              : task.status === 'blocked'
                ? t('tasks:taskBlockedAtlasNote')
                : related.filter(r => r.kind === 'risk').length > 0
                  ? (related.filter(r => r.kind === 'risk').length === 1
                      ? t('tasks:taskRisksAtlasNoteOne', { n: related.filter(r => r.kind === 'risk').length })
                      : t('tasks:taskRisksAtlasNoteOther', { n: related.filter(r => r.kind === 'risk').length }))
                  : t('tasks:taskOnTrackAtlasNote')}
        </p>
      </div>

      {/* Timestamps */}
      <div className="text-[10px] text-muted-foreground/60 space-y-0.5 pt-1 border-t">
        {task.createdAt && <div>{t('common:created')} {fmtDate(task.createdAt)}</div>}
        {task.updatedAt && <div>{t('common:updated')} {fmtDate(task.updatedAt)}</div>}
      </div>
    </div>
  );
}

// ── Main export ───────────────────────────────────────────────────────────────

interface Props {
  selectedTask: Task | null;
  allTasks: Task[];
  projects: Project[];
  onEdit: (task: Task) => void;
  onDelete: (task: Task) => void;
  onStatusChange: (taskId: string, status: string) => void;
  onTaskSelect: (task: Task) => void;
  onDeselect: () => void;
}

export function TaskIntelPanel({
  selectedTask, allTasks, projects,
  onEdit, onDelete, onStatusChange, onTaskSelect, onDeselect,
}: Props) {
  const { t } = useTranslation(['tasks', 'common']);
  return (
    <div className="h-full flex flex-col">
      {/* Panel header */}
      <div className="flex items-center gap-2 px-1 pb-4 border-b mb-4 shrink-0">
        <Brain className="h-4 w-4 text-indigo-500" />
        <span className="text-sm font-semibold">
          {selectedTask ? t('tasks:taskDetailsLabel') : t('tasks:atlasIntelligenceLabel')}
        </span>
      </div>

      {/* Scrollable content */}
      <div className="flex-1 overflow-y-auto pr-1">
        <AnimatePresence mode="wait">
          {selectedTask ? (
            <motion.div
              key={selectedTask.id}
              initial={{ opacity: 0, x: 12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -12 }}
              transition={{ duration: 0.15 }}
            >
              <DetailPanel
                task={selectedTask}
                projects={projects}
                onEdit={() => onEdit(selectedTask)}
                onDelete={() => onDelete(selectedTask)}
                onStatusChange={(status) => onStatusChange(selectedTask.id, status)}
                onDeselect={onDeselect}
              />
            </motion.div>
          ) : (
            <motion.div
              key="overview"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
            >
              <OverviewPanel
                allTasks={allTasks}
                projects={projects}
                onTaskSelect={onTaskSelect}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
