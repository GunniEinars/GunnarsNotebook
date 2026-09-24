/**
 * Capacity Heat Map — Cross-project team capacity view.
 *
 * Rows = team members (derived from task.assignee across all active projects).
 * Columns = next 8 calendar weeks.
 * Cell color = workload for that person in that week:
 *   0 tasks   → grey/empty
 *   1–2 tasks → green (manageable)
 *   3–4 tasks → amber (busy)
 *   5+ tasks  → red (overloaded)
 *
 * Clicking a cell opens a popover listing the specific tasks.
 * Projects with status "completed" or "archived" are excluded.
 */

import { useProjectVisibility } from '../store/useProjectVisibilityStore';
import { partitionByProjectVisibility } from '../lib/projectVisibility';
import { isTerminalProjectStatus } from '../lib/projectLifecycle';
import { ParkedProjectsNotice } from '../components/project/ParkedProjectsNotice';
import { useEffect, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Users, ChevronLeft, ChevronRight, RefreshCw, ExternalLink } from 'lucide-react';
import { tauriAdapter } from '../lib/tauriAdapter';
import { Button } from '../components/ui/button';
import { useToast } from '../components/ui/toast';
import { EditTaskDialog } from '../components/task/EditTaskDialog';
import type { Task, Project } from '@/shared/types';
import { formatDateShort } from '../lib/dateFormat';
import { isOpenTask } from '../lib/taskStatus';

// ── helpers ───────────────────────────────────────────────────────────────────

const MS_PER_DAY  = 86_400_000;
const MS_PER_WEEK = 7 * MS_PER_DAY;

/** Monday of the week containing the given timestamp */
function weekStart(ts: number): number {
  const d = new Date(ts);
  const day = d.getDay();           // 0=Sun … 6=Sat
  const diff = (day === 0 ? -6 : 1 - day); // offset to Monday
  d.setDate(d.getDate() + diff);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function addWeeks(ts: number, n: number): number {
  return ts + n * MS_PER_WEEK;
}

function fmtWeek(ts: number): string {
  return formatDateShort(ts);
}

function cellColor(count: number): string {
  if (count === 0) return 'bg-muted/20 text-muted-foreground/30';
  if (count <= 2)  return 'bg-emerald-500/20 text-emerald-500 hover:bg-emerald-500/30';
  if (count <= 4)  return 'bg-amber-500/20   text-amber-500  hover:bg-amber-500/30';
  return               'bg-red-500/20    text-red-500   hover:bg-red-500/30';
}

function cellLabel(count: number): string {
  if (count === 0) return '';
  return String(count);
}

// ── types ─────────────────────────────────────────────────────────────────────

interface CellData {
  tasks: Task[];
  projectNames: Map<string, string>;
}

interface PopoverState {
  person: string;
  weekTs: number;
  data: CellData;
  rect: DOMRect;
}

// ── component ─────────────────────────────────────────────────────────────────

const NUM_WEEKS   = 8;
const UNASSIGNED  = '(Unassigned)';

export function CapacityView() {
  const { t } = useTranslation(['capacity', 'common']);
  const navigate   = useNavigate();
  const toast      = useToast();
  const [loading, setLoading]   = useState(true);
  const [loadedTasks, setTasks] = useState<Task[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectMap, setProjectMap] = useState<Map<string, string>>(new Map());
  const [weekOffset, setWeekOffset] = useState(0);
  const [popover, setPopover]   = useState<PopoverState | null>(null);
  const [editingTask, setEditingTask] = useState<Task | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [projects, allTasks] = await Promise.all([
        tauriAdapter.invoke<Project[]>('project:list', undefined).catch(() => []),
        tauriAdapter.invoke<Task[]>('task:list', {}).catch(() => []),
      ]);

      // The shared status predicate (the hand-rolled pair here missed
      // `cancelled`); the lifecycle half is applied at render, below, so the
      // app-wide "show frozen/closed" switch works without a reload.
      const activeProjects = (projects || []).filter((p) => !isTerminalProjectStatus(p.status));
      setProjects(activeProjects);
      const activeIds = new Set(activeProjects.map((p) => p.id));
      const pMap = new Map(activeProjects.map((p) => [p.id, p.name]));
      setProjectMap(pMap);

      const relevant = (allTasks || []).filter(
        (t) => isOpenTask(t) && t.projectId && activeIds.has(t.projectId)
      );
      setTasks(relevant);
    } catch (err) {
      toast.error(t('capacity:loadCapacityFailed'), String(err));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { load(); }, [load]);

  // ── Build grid data ──────────────────────────────────────────────────────
  const baseWeek = weekStart(Date.now() + weekOffset * MS_PER_WEEK);

  const weeks: number[] = Array.from({ length: NUM_WEEKS }, (_, i) => addWeeks(baseWeek, i));

  const { parked, showParked } = useProjectVisibility(projects);
  const taskVisibility = partitionByProjectVisibility(loadedTasks, (task) => task.projectId, parked, { showParked });
  const tasks = taskVisibility.visible;

  // Collect all assignees
  const allPeople = Array.from(
    new Set(tasks.map((t) => (t.assignee?.trim() || UNASSIGNED)))
  ).sort((a, b) => {
    if (a === UNASSIGNED) return 1;
    if (b === UNASSIGNED) return -1;
    return a.localeCompare(b);
  });

  // Build grid: person → week → tasks[]
  const grid = new Map<string, Map<number, Task[]>>();

  for (const person of allPeople) {
    const byWeek = new Map<number, Task[]>();
    for (const w of weeks) byWeek.set(w, []);
    grid.set(person, byWeek);
  }

  for (const task of tasks) {
    if (!task.dueDate) continue;
    const person = task.assignee?.trim() || UNASSIGNED;
    const ws = weekStart(typeof task.dueDate === 'number' ? task.dueDate : new Date(task.dueDate).getTime());
    if (!grid.has(person)) continue;
    const byWeek = grid.get(person)!;
    if (byWeek.has(ws)) byWeek.get(ws)!.push(task);
  }

  // Summary row: total tasks per week
  const totalsPerWeek: number[] = weeks.map((w) => {
    let sum = 0;
    for (const byWeek of grid.values()) sum += (byWeek.get(w) || []).length;
    return sum;
  });

  const handleCellClick = (e: React.MouseEvent<HTMLButtonElement>, person: string, week: number) => {
    const tasksInCell = grid.get(person)?.get(week) || [];
    if (tasksInCell.length === 0) { setPopover(null); return; }
    setPopover({ person, weekTs: week, data: { tasks: tasksInCell, projectNames: projectMap }, rect: e.currentTarget.getBoundingClientRect() });
  };

  return (
    <main aria-label={t('capacity:capacityHeatMapAria')} className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold flex items-center gap-3">
            <Users className="h-8 w-8 text-primary" />
            {t('capacity:teamCapacityTitle')}
          </h1>
          <p className="text-muted-foreground mt-1">{t('capacity:taskLoadSubtitle', { n: NUM_WEEKS })}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={load} className="gap-1.5">
            <RefreshCw className="h-4 w-4" />{t('common:refresh')}
          </Button>
          <Button variant="outline" size="icon" onClick={() => { setWeekOffset(0); }} title={t('capacity:jumpToCurrentWeekTooltip')}>
            {t('capacity:todayButton')}
          </Button>
          <Button variant="outline" size="icon" onClick={() => setWeekOffset((p) => p - 1)} disabled={weekOffset <= -4}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button variant="outline" size="icon" onClick={() => setWeekOffset((p) => p + 1)}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <ParkedProjectsNotice hiddenCount={taskVisibility.hiddenCount} hasParked={parked.size > 0} />

      {/* Legend */}
      <div className="flex items-center gap-4 text-xs text-muted-foreground">
        <span className="font-medium">{t('capacity:loadLabel')}</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-emerald-500/30 inline-block" />{t('capacity:oneToTwoTasksOk')}</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-amber-500/30 inline-block" />{t('capacity:threeToFourTasksBusy')}</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-red-500/30 inline-block" />{t('capacity:fivePlusTasksOverloaded')}</span>
        <span className="text-muted-foreground/50">{t('capacity:dueDatesOnlyHint')}</span>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-16 text-muted-foreground">
          <RefreshCw className="h-5 w-5 animate-spin mr-2" />
          {t('common:loading')}
        </div>
      ) : allPeople.length === 0 ? (
        <div className="text-center py-16 rounded-xl border border-dashed">
          <Users className="mx-auto h-10 w-10 text-muted-foreground/30 mb-3" />
          <p className="text-muted-foreground text-sm">{t('capacity:noAssignedTasksFound')}</p>
          <p className="text-muted-foreground/60 text-xs mt-1">{t('capacity:assignTeamMembersHint')}</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b bg-muted/40">
                <th className="text-left px-4 py-3 font-semibold text-muted-foreground w-44 sticky left-0 bg-muted/40">
                  {t('capacity:teamMemberColumn')}
                </th>
                {weeks.map((w) => (
                  <th key={w} className="px-2 py-3 text-center font-medium text-muted-foreground min-w-[80px]">
                    <div className="text-xs">{fmtWeek(w)}</div>
                    <div className="text-[10px] text-muted-foreground/50">
                      {w === weekStart(Date.now()) ? t('capacity:thisWeekArrow') : ''}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {/* Team member rows */}
              {allPeople.map((person, personIdx) => (
                <tr key={person} className={`border-b ${personIdx % 2 === 0 ? '' : 'bg-muted/10'}`}>
                  <td className="px-4 py-2.5 font-medium sticky left-0 bg-card text-sm truncate max-w-[176px]" title={person}>
                    {person === UNASSIGNED
                      ? <span className="text-muted-foreground/50 italic">{t('capacity:unassignedLabel')}</span>
                      : person}
                  </td>
                  {weeks.map((w) => {
                    const count = grid.get(person)?.get(w)?.length ?? 0;
                    return (
                      <td key={w} className="px-1 py-1.5 text-center">
                        <button
                          onClick={(e) => handleCellClick(e, person, w)}
                          className={`w-full h-9 rounded-lg text-sm font-semibold transition-colors ${cellColor(count)}`}
                          disabled={count === 0}
                          title={count > 0 ? (count === 1 ? t('capacity:taskDueThisWeekTooltipOne', { n: count }) : t('capacity:taskDueThisWeekTooltipOther', { n: count })) : ''}
                        >
                          {cellLabel(count)}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}

              {/* Totals row */}
              <tr className="border-t bg-muted/20">
                <td className="px-4 py-2.5 font-semibold text-xs text-muted-foreground sticky left-0 bg-muted/20">
                  {t('capacity:totalTasksDueLabel')}
                </td>
                {totalsPerWeek.map((total, i) => (
                  <td key={i} className="px-2 py-2 text-center">
                    <span className={`text-xs font-bold ${total === 0 ? 'text-muted-foreground/30' : total >= 10 ? 'text-red-400' : total >= 5 ? 'text-amber-400' : 'text-emerald-400'}`}>
                      {total > 0 ? total : '—'}
                    </span>
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {/* Task edit dialog — opened from popover task items */}
      <EditTaskDialog
        task={editingTask}
        open={!!editingTask}
        onOpenChange={(open) => { if (!open) setEditingTask(null); }}
        onTaskUpdated={() => { setEditingTask(null); load(); }}
      />

      {/* Cell popover */}
      {popover && (
        <>
          {/* Backdrop */}
          <div className="fixed inset-0 z-40" onClick={() => setPopover(null)} />
          {/* Panel */}
          <div
            className="fixed z-50 bg-popover border border-border rounded-xl shadow-xl p-4 w-80"
            style={{
              top:  Math.min(popover.rect.bottom + 8, window.innerHeight - 300),
              left: Math.min(popover.rect.left,       window.innerWidth  - 336),
            }}
          >
            <div className="flex items-center justify-between mb-3">
              <div>
                <p className="font-semibold text-sm">{popover.person}</p>
                <p className="text-xs text-muted-foreground">{t('capacity:weekOfLabel', { date: fmtWeek(popover.weekTs) })}</p>
              </div>
              <span className="text-xs text-muted-foreground">
                {popover.data.tasks.length === 1 ? t('capacity:taskCountOne', { n: popover.data.tasks.length }) : t('capacity:taskCountOther', { n: popover.data.tasks.length })}
              </span>
            </div>
            <ul className="space-y-1.5 max-h-52 overflow-y-auto">
              {popover.data.tasks.map((task) => (
                <li
                  key={task.id}
                  className="flex items-center gap-1 text-xs px-2 py-1.5 rounded-lg bg-muted/40 hover:bg-muted/60 transition-colors"
                >
                  {/* click task title to edit (assign, change status, etc.) */}
                  <button
                    className="flex items-start gap-2 flex-1 min-w-0 text-left"
                    onClick={() => { setEditingTask(task); setPopover(null); }}
                    title={t('capacity:editTaskTooltip')}
                  >
                    <div className={`mt-0.5 h-2 w-2 rounded-full shrink-0 ${
                      task.priority === 'critical' || task.priority === 'urgent' ? 'bg-red-500'
                      : task.priority === 'high' ? 'bg-orange-500'
                      : 'bg-slate-400'}`}
                    />
                    <div className="min-w-0">
                      <p className="font-medium truncate">{task.title}</p>
                      <p className="text-muted-foreground truncate">
                        {popover.data.projectNames.get(task.projectId || '') || t('capacity:unknownProjectFallback')}
                        {task.assignee ? ` · ${task.assignee}` : ` · ${t('capacity:unassignedInline')}`}
                      </p>
                    </div>
                  </button>
                  {/* icon button to navigate to the project */}
                  <button
                    className="shrink-0 p-1 rounded text-muted-foreground/50 hover:text-foreground hover:bg-muted transition-colors"
                    onClick={() => { navigate(`/projects/${task.projectId}`); setPopover(null); }}
                    title={t('capacity:goToProjectTooltip')}
                  >
                    <ExternalLink className="h-3 w-3" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </main>
  );
}
