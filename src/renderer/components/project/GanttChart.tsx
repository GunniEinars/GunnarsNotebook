import { useMemo, useState, useRef, useEffect, useCallback } from 'react';
import {
  ChevronLeft, ChevronRight, ZoomIn, ZoomOut,
  Bookmark, BookmarkX, Diamond, Download, Printer,
  Sparkles, Check, X, Loader2, Link,
} from 'lucide-react';
import { Button } from '../ui/button';
import { useToast } from '../ui/toast';
import { printHtmlReport, downloadCSV } from '../../lib/exportUtils';
import type { Task } from '../../../shared/types';
import { calculateCriticalPath } from '../../lib/taskDependencyService';
import { addTaskDependency } from '../../lib/taskDependencyService';
import { analyzeTaskSchedule, type ProposedDependency } from '../../lib/atlasGanttService';

interface GanttChartProps {
  tasks: Task[];
  projectId?: string;
  projectName?: string;
  projectStartDate?: Date;
  projectEndDate?: Date;
  onTaskClick?: (task: Task) => void;
  onTaskUpdate?: (id: string, startDate: string, dueDate: string) => void;
  onRefresh?: () => void;
}

type ZoomLevel = 'day' | 'week' | 'month';

const ZOOM_CONFIG: Record<ZoomLevel, { pixelsPerDay: number; labelFormat: string }> = {
  day:   { pixelsPerDay: 40, labelFormat: 'MMM d' },
  week:  { pixelsPerDay: 15, labelFormat: 'MMM d' },
  month: { pixelsPerDay: 5,  labelFormat: 'MMM yyyy' },
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;

// ── helpers ──────────────────────────────────────────────────────────────────

function isMilestone(task: Task) {
  if (!task.startDate || !task.dueDate) return false;
  const s = new Date(task.startDate);
  const e = new Date(task.dueDate);
  return s.toDateString() === e.toDateString();
}

function baselineKey(projectId?: string) {
  return `gantt_baseline_${projectId || 'default'}`;
}

interface BaselineEntry { id: string; startDate?: string; dueDate?: string }

/** Effective start: explicit startDate → createdAt → today */
function effectiveStart(task: Task): Date {
  if (task.startDate) return new Date(task.startDate);
  if (task.createdAt) return new Date(task.createdAt);
  return new Date();
}

/** Whether a task actually participates in the dependency graph */
function isInDependencyGraph(task: { predecessors: string[]; successors: string[] }): boolean {
  return task.predecessors.length > 0 || task.successors.length > 0;
}

// ── Bar color logic ───────────────────────────────────────────────────────────
//
// COLOR PHILOSOPHY (intentional):
//   Status = bar fill color (the primary visual truth: is this done, running, or pending?)
//   Priority = ring/border overlay (a secondary signal: how important is this task?)
//   CPM critical path = red fill ONLY when actual dependencies are wired
//     (prevents the misleading "everything is red" that appears when no deps exist)

function barColor(task: { status: string; isCritical: boolean; predecessors: string[]; successors: string[] }): string {
  if (task.status === 'done')         return 'bg-emerald-500';
  if (task.status === 'in-progress')  return 'bg-blue-500';
  if (task.status === 'review')       return 'bg-violet-500';
  if (task.status === 'blocked')      return 'bg-orange-500';
  // CPM critical path: only red when this task is actually in a dependency chain
  if (task.isCritical && isInDependencyGraph(task)) return 'bg-red-500';
  return 'bg-slate-500'; // todo — plain slate, clearly visible but neutral
}

function priorityRing(priority: string | undefined): string {
  if (priority === 'critical' || priority === 'urgent') return 'ring-2 ring-red-400 ring-offset-0';
  if (priority === 'high') return 'ring-2 ring-orange-400 ring-offset-0';
  return '';
}

// ── Export helpers (unchanged) ────────────────────────────────────────────────

function exportGanttToCSV(tasks: Task[], pName = 'Project'): boolean {
  const headers = ['Task', 'Start Date', 'Due Date', 'Duration (days)', 'Status', 'Priority', 'Critical', 'Milestone'];
  const rows = tasks.map((t) => {
    const start = t.startDate ? new Date(t.startDate) : null;
    const end   = t.dueDate   ? new Date(t.dueDate)   : null;
    const days  = start && end ? Math.round((end.getTime() - start.getTime()) / MS_PER_DAY) : '';
    const ms    = start && end && start.getTime() === end.getTime();
    return [
      t.title || '',
      start ? start.toLocaleDateString('en-GB') : '',
      end   ? end.toLocaleDateString('en-GB')   : '',
      String(days),
      t.status   || '',
      t.priority || '',
      ms ? 'No' : (t as any).isCritical ? 'Yes' : 'No',
      ms ? 'Yes' : 'No',
    ];
  });
  return downloadCSV(headers, rows, `Gantt_${pName.replace(/[^a-z0-9]/gi, '_')}_${new Date().toISOString().slice(0, 10)}.csv`);
}

function printGanttReport(tasksWithDeps: (Task & { isCritical?: boolean })[], pName = 'Project'): boolean {
  const fmtDate = (d?: string | number | Date | null) =>
    d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
  const now = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' });
  const total      = tasksWithDeps.length;
  const critical   = tasksWithDeps.filter((t) => (t as any).isCritical).length;
  const done       = tasksWithDeps.filter((t) => t.status === 'done').length;
  const inProgress = tasksWithDeps.filter((t) => t.status === 'in-progress').length;
  const milestones = tasksWithDeps.filter((t) => {
    if (!t.startDate || !t.dueDate) return false;
    return new Date(t.startDate).getTime() === new Date(t.dueDate).getTime();
  }).length;

  const statusColors: Record<string, { bg: string; color: string }> = {
    todo: { bg: '#f1f5f9', color: '#475569' },
    'in-progress': { bg: '#dbeafe', color: '#1d4ed8' },
    done: { bg: '#dcfce7', color: '#166534' },
  };

  const rows = tasksWithDeps.map((t, i) => {
    const isMilestoneRow = t.startDate && t.dueDate && new Date(t.startDate).getTime() === new Date(t.dueDate).getTime();
    const isCritical = (t as any).isCritical;
    const sc = statusColors[t.status] || statusColors.todo;
    const start = t.startDate ? new Date(t.startDate) : null;
    const end   = t.dueDate   ? new Date(t.dueDate)   : null;
    const days  = start && end ? Math.round((end.getTime() - start.getTime()) / MS_PER_DAY) : '—';
    return `<tr style="background:${i % 2 === 0 ? '#fff' : '#f8fafc'}">
      <td style="font-weight:600;color:#0f172a">${t.title || '—'}</td>
      <td style="color:#475569;white-space:nowrap">${fmtDate(t.startDate)}</td>
      <td style="color:#475569;white-space:nowrap">${fmtDate(t.dueDate)}</td>
      <td style="text-align:center;color:#64748b">${isMilestoneRow ? '—' : days}</td>
      <td><span style="display:inline-block;padding:2px 8px;border-radius:99px;font-size:7.5pt;font-weight:700;background:${sc.bg};color:${sc.color}">${t.status === 'in-progress' ? 'In Progress' : t.status === 'done' ? 'Done' : 'Todo'}</span></td>
      <td style="text-align:center;color:${isCritical ? '#dc2626' : '#94a3b8'};font-weight:${isCritical ? '700' : '400'}">${isCritical ? '●' : ''}</td>
      <td style="text-align:center">${isMilestoneRow ? '◆' : ''}</td>
    </tr>`;
  }).join('');

  const html = `<!DOCTYPE html><html lang="en"><head>
<meta charset="UTF-8"><title>Gantt Chart — ${pName}</title>
<style>*{box-sizing:border-box;margin:0;padding:0}@page{size:A4 landscape;margin:12mm 14mm}body{font-family:'Segoe UI',system-ui,Arial,sans-serif;font-size:9.5pt;color:#1e293b;background:#fff}.report-header{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:16px;padding-bottom:12px;border-bottom:2px solid #0f172a}.report-title{font-size:20pt;font-weight:800;color:#0f172a;letter-spacing:-0.5px}.report-sub{font-size:9.5pt;color:#64748b;margin-top:3px}.report-date{font-size:8.5pt;color:#94a3b8;text-align:right;margin-top:4px}.stats{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin-bottom:18px}.stat{padding:8px 12px;border-radius:6px;border:1px solid #e2e8f0;background:#f8fafc}.stat-val{font-size:18pt;font-weight:800;line-height:1;color:#0f172a}.stat-lbl{font-size:7.5pt;font-weight:600;letter-spacing:.07em;text-transform:uppercase;color:#94a3b8;margin-top:2px}table{width:100%;border-collapse:collapse}th{background:#0f172a;color:#fff;text-align:left;padding:5px 8px;font-size:7.5pt;font-weight:600;letter-spacing:.07em;text-transform:uppercase;white-space:nowrap}td{padding:5px 8px;border-bottom:1px solid #f1f5f9;vertical-align:middle}.footer{margin-top:20px;padding-top:8px;border-top:1px solid #e2e8f0;display:flex;justify-content:space-between;font-size:7.5pt;color:#94a3b8}.legend{display:flex;gap:16px;margin-bottom:14px;font-size:8pt;color:#64748b}.legend-item{display:flex;align-items:center;gap:4px}@media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style>
</head><body>
<div class="report-header"><div><div class="report-title">Gantt Chart</div><div class="report-sub">${pName}</div></div><div class="report-date">Generated ${now}<br>${total} task${total !== 1 ? 's' : ''}</div></div>
<div class="stats"><div class="stat"><div class="stat-val">${total}</div><div class="stat-lbl">Total</div></div><div class="stat" style="background:#fef2f2;border-color:#fecaca"><div class="stat-val" style="color:#dc2626">${critical}</div><div class="stat-lbl">Critical</div></div><div class="stat" style="background:#dbeafe;border-color:#bfdbfe"><div class="stat-val" style="color:#2563eb">${inProgress}</div><div class="stat-lbl">In Progress</div></div><div class="stat" style="background:#dcfce7;border-color:#bbf7d0"><div class="stat-val" style="color:#16a34a">${done}</div><div class="stat-lbl">Done</div></div><div class="stat" style="background:#fef9c3;border-color:#fde68a"><div class="stat-val" style="color:#ca8a04">${milestones}</div><div class="stat-lbl">Milestones</div></div></div>
<div class="legend"><div class="legend-item"><span style="color:#dc2626">●</span> Critical path</div><div class="legend-item"><span style="color:#ca8a04">◆</span> Milestone</div></div>
<table><thead><tr><th>Task</th><th style="width:80px">Start</th><th style="width:80px">Due</th><th style="width:60px;text-align:center">Days</th><th style="width:90px">Status</th><th style="width:50px;text-align:center">Critical</th><th style="width:50px;text-align:center">Milestone</th></tr></thead>
<tbody>${rows || '<tr><td colspan="7" style="text-align:center;color:#94a3b8;font-style:italic;padding:16px">No tasks.</td></tr>'}</tbody></table>
<div class="footer"><span>Gantt Chart — ${pName}</span><span>GunnarsNotebook · ${now}</span></div>
</body></html>`;
  return printHtmlReport(html);
}

// ── Component ─────────────────────────────────────────────────────────────────

export function GanttChart({
  tasks,
  projectId,
  projectName,
  projectStartDate,
  projectEndDate,
  onTaskClick,
  onTaskUpdate,
  onRefresh,
}: GanttChartProps) {
  const toast = useToast();
  const [zoom, setZoom] = useState<ZoomLevel>('week');
  const [scrollOffset, setScrollOffset] = useState(0);
  const [baseline, setBaseline] = useState<BaselineEntry[] | null>(() => {
    try {
      const raw = localStorage.getItem(baselineKey(projectId));
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  });

  // Atlas scheduling state
  const [atlasLoading, setAtlasLoading]   = useState(false);
  const [proposals, setProposals]         = useState<ProposedDependency[] | null>(null);
  const [accepted, setAccepted]           = useState<Set<string>>(new Set());
  const [applyingDeps, setApplyingDeps]   = useState(false);

  // Drag state
  const dragging = useRef<{
    taskId: string; startMouseX: number;
    origLeft: number; origWidth: number;
    origStartMs: number; origEndMs: number;
  } | null>(null);
  const [dragOverlay, setDragOverlay] = useState<{ taskId: string; deltaX: number } | null>(null);

  const { pixelsPerDay } = ZOOM_CONFIG[zoom];
  // In month mode the timeline advances a week per column; day/week mode advances a day.
  // Bars are always positioned per-day (dayOffset × pixelsPerDay), so a column that spans
  // `stepDays` must be `stepDays × pixelsPerDay` wide for the grid to line up with the bars.
  const stepDays = zoom === 'month' ? 7 : 1;
  const columnWidth = pixelsPerDay * stepDays;

  const tasksWithDeps = useMemo(() => calculateCriticalPath(tasks), [tasks]);

  // ── Date range ────────────────────────────────────────────────────────────
  const dateRange = useMemo(() => {
    if (tasks.length === 0) {
      const now = new Date();
      return { start: new Date(now.getTime() - 7 * MS_PER_DAY), end: new Date(now.getTime() + 30 * MS_PER_DAY) };
    }
    let minDate = projectStartDate ? new Date(projectStartDate) : new Date();
    let maxDate = projectEndDate   ? new Date(projectEndDate)   : new Date();

    for (const task of tasks) {
      const s = effectiveStart(task);
      if (s < minDate) minDate = s;
      if (task.dueDate) {
        const e = new Date(task.dueDate);
        if (e > maxDate) maxDate = e;
      }
    }
    minDate = new Date(minDate.getTime() - 7 * MS_PER_DAY);
    maxDate = new Date(maxDate.getTime() + 14 * MS_PER_DAY);
    return { start: minDate, end: maxDate };
  }, [tasks, projectStartDate, projectEndDate]);

  // ── Timeline headers ──────────────────────────────────────────────────────
  const timelineHeaders = useMemo(() => {
    const headers: { date: Date; label: string; isWeekend: boolean }[] = [];
    const current  = new Date(dateRange.start);
    while (current <= dateRange.end) {
      headers.push({
        date: new Date(current),
        label: current.toLocaleDateString('en-US', {
          month: 'short',
          day:   zoom !== 'month' ? 'numeric' : undefined,
          year:  zoom === 'month' ? 'numeric' : undefined,
        }),
        // Weekend shading is per-day; in month mode every column is a full week, so skip it.
        isWeekend: zoom !== 'month' && (current.getDay() === 0 || current.getDay() === 6),
      });
      current.setDate(current.getDate() + stepDays);
    }
    return headers;
  }, [dateRange, zoom]);

  // ── Task bar positions ────────────────────────────────────────────────────
  const taskPositions = useMemo(() => {
    const startTimestamp = dateRange.start.getTime();
    return tasksWithDeps.map((task) => {
      const taskStart = effectiveStart(task);
      const taskEnd   = task.dueDate ? new Date(task.dueDate) : new Date(taskStart.getTime() + 7 * MS_PER_DAY);
      const milestone = isMilestone(task);

      const left  = (taskStart.getTime() - startTimestamp) / MS_PER_DAY * pixelsPerDay;
      const width = milestone
        ? pixelsPerDay
        : Math.max((taskEnd.getTime() - taskStart.getTime()) / MS_PER_DAY * pixelsPerDay, pixelsPerDay * 2);

      // Status-driven progress fill
      const progress = task.status === 'done' ? 100 : task.status === 'in-progress' ? 50 : task.status === 'review' ? 75 : 0;

      return { ...task, left, width, progress, taskStart, taskEnd, milestone };
    });
  }, [tasksWithDeps, dateRange, pixelsPerDay]);

  // ── Baseline positions ────────────────────────────────────────────────────
  const baselinePositions = useMemo(() => {
    if (!baseline) return null;
    const startTimestamp = dateRange.start.getTime();
    const map = new Map(baseline.map((b) => [b.id, b]));
    return taskPositions.map((task) => {
      const b = map.get(task.id);
      if (!b) return null;
      const bStart = b.startDate ? new Date(b.startDate).getTime() : task.taskStart.getTime();
      const bEnd   = b.dueDate   ? new Date(b.dueDate).getTime()   : task.taskEnd.getTime();
      const left   = (bStart - startTimestamp) / MS_PER_DAY * pixelsPerDay;
      const width  = Math.max((bEnd - bStart) / MS_PER_DAY * pixelsPerDay, pixelsPerDay * 2);
      return { left, width };
    });
  }, [baseline, taskPositions, dateRange, pixelsPerDay]);

  const totalWidth = timelineHeaders.length * columnWidth;

  // ── Drag ─────────────────────────────────────────────────────────────────
  const handleBarMouseDown = useCallback((e: React.MouseEvent, task: typeof taskPositions[number]) => {
    if (!onTaskUpdate || task.milestone) return;
    e.preventDefault();
    e.stopPropagation();
    dragging.current = {
      taskId: task.id, startMouseX: e.clientX,
      origLeft: task.left, origWidth: task.width,
      origStartMs: task.taskStart.getTime(), origEndMs: task.taskEnd.getTime(),
    };
    setDragOverlay({ taskId: task.id, deltaX: 0 });
  }, [onTaskUpdate]);

  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      if (!dragging.current) return;
      setDragOverlay({ taskId: dragging.current.taskId, deltaX: e.clientX - dragging.current.startMouseX });
    };
    const onMouseUp = (e: MouseEvent) => {
      if (!dragging.current) return;
      const d = dragging.current;
      const deltaDays = Math.round((e.clientX - d.startMouseX) / pixelsPerDay);
      if (deltaDays !== 0 && onTaskUpdate) {
        const fmt = (dt: Date) => dt.toISOString().slice(0, 10);
        onTaskUpdate(d.taskId, fmt(new Date(d.origStartMs + deltaDays * MS_PER_DAY)), fmt(new Date(d.origEndMs + deltaDays * MS_PER_DAY)));
      }
      dragging.current = null;
      setDragOverlay(null);
    };
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
    return () => { document.removeEventListener('mousemove', onMouseMove); document.removeEventListener('mouseup', onMouseUp); };
  }, [pixelsPerDay, onTaskUpdate]);

  // ── Baseline ──────────────────────────────────────────────────────────────
  const handleSetBaseline = () => {
    const entries: BaselineEntry[] = tasks.map((t) => ({ id: t.id, startDate: t.startDate ? String(t.startDate) : undefined, dueDate: t.dueDate ? String(t.dueDate) : undefined }));
    localStorage.setItem(baselineKey(projectId), JSON.stringify(entries));
    setBaseline(entries);
    toast.success('Baseline saved');
  };
  const handleClearBaseline = () => { localStorage.removeItem(baselineKey(projectId)); setBaseline(null); toast.success('Baseline cleared'); };

  // ── Scroll / Zoom ─────────────────────────────────────────────────────────
  const handleScroll = (dir: 'left' | 'right') => {
    const amt = ZOOM_CONFIG[zoom].pixelsPerDay * 7;
    setScrollOffset((p) => dir === 'left' ? Math.max(0, p - amt) : p + amt);
  };
  const handleZoom = (dir: 'in' | 'out') => {
    const levels: ZoomLevel[] = ['day', 'week', 'month'];
    const i = levels.indexOf(zoom);
    if (dir === 'in' && i > 0) setZoom(levels[i - 1]);
    else if (dir === 'out' && i < levels.length - 1) setZoom(levels[i + 1]);
  };

  // ── Atlas scheduling ──────────────────────────────────────────────────────
  const handleAtlasSchedule = async () => {
    setAtlasLoading(true);
    setProposals(null);
    try {
      const result = await analyzeTaskSchedule(tasks, projectName || 'Project');
      if (result.length === 0) {
        toast.success('Atlas analysis complete', 'No dependencies are needed — all tasks can run in parallel.');
        setProposals([]);
      } else {
        setProposals(result);
        // Pre-accept all by default — user can deselect
        setAccepted(new Set(result.map((p) => `${p.fromTaskId}→${p.toTaskId}`)));
        toast.success(`Atlas found ${result.length} dependency suggestion${result.length !== 1 ? 's' : ''}`);
      }
    } catch (err) {
      toast.error('Atlas scheduling failed', String(err));
    } finally {
      setAtlasLoading(false);
    }
  };

  const toggleAccepted = (key: string) => {
    setAccepted((prev) => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  };

  const handleApplyDependencies = async () => {
    if (!proposals) return;
    const toApply = proposals.filter((p) => accepted.has(`${p.fromTaskId}→${p.toTaskId}`));
    if (toApply.length === 0) { toast.error('No dependencies selected'); return; }

    setApplyingDeps(true);
    let applied = 0;
    const errors: string[] = [];

    for (const dep of toApply) {
      try {
        await addTaskDependency(dep.toTaskId, dep.fromTaskId, 'finish-to-start');
        applied++;
      } catch (err) {
        errors.push(`${dep.fromTaskTitle} → ${dep.toTaskTitle}: ${String(err)}`);
      }
    }

    setApplyingDeps(false);

    if (applied > 0) {
      toast.success(`Applied ${applied} of ${toApply.length} dependencies`);
      setProposals(null);
      onRefresh?.();
    }
    if (errors.length > 0) {
      toast.error(`${errors.length} failed`, errors[0]);
    }
  };

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="bg-card rounded-lg border border-border overflow-hidden select-none">

      {/* Toolbar */}
      <div className="flex items-center justify-between px-4 py-2 border-b border-border bg-muted flex-wrap gap-2">
        <h3 className="font-medium text-card-foreground">Gantt Chart</h3>
        <div className="flex items-center gap-2 flex-wrap">

          {/* Atlas Schedule button */}
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2.5 text-xs gap-1.5 border-violet-500/40 text-violet-400 hover:bg-violet-500/10 hover:text-violet-300"
            onClick={handleAtlasSchedule}
            disabled={atlasLoading || tasks.length < 2}
            title="Atlas analyses your tasks and proposes logical dependencies"
          >
            {atlasLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            {atlasLoading ? 'Analysing…' : 'Schedule with Atlas'}
          </Button>

          <div className="w-px h-4 bg-border" />

          {/* Baseline */}
          {baseline ? (
            <button onClick={handleClearBaseline} className="flex items-center gap-1 px-2 py-1 text-xs rounded bg-muted-foreground/20 hover:bg-muted-foreground/30 text-muted-foreground" title="Remove baseline">
              <BookmarkX className="w-3.5 h-3.5" />Clear Baseline
            </button>
          ) : (
            <button onClick={handleSetBaseline} className="flex items-center gap-1 px-2 py-1 text-xs rounded bg-muted-foreground/20 hover:bg-muted-foreground/30 text-muted-foreground" title="Save current schedule as baseline">
              <Bookmark className="w-3.5 h-3.5" />Set Baseline
            </button>
          )}

          <div className="w-px h-4 bg-border" />

          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs gap-1" onClick={() => { const ok = printGanttReport(tasksWithDeps, projectName || 'Project'); if (ok) toast.success('Report sent to printer'); else toast.error('Could not open print dialog'); }} disabled={tasks.length === 0}><Printer className="h-3.5 w-3.5" />Report</Button>
          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs gap-1" onClick={() => { const ok = exportGanttToCSV(tasks, projectName || 'Project'); if (ok) toast.success(`Exported ${tasks.length} tasks`); else toast.error('CSV export failed'); }} disabled={tasks.length === 0}><Download className="h-3.5 w-3.5" />CSV</Button>

          <div className="w-px h-4 bg-border" />
          <button onClick={() => handleZoom('in')} disabled={zoom === 'day'} className="p-1 text-muted-foreground hover:bg-muted-foreground/20 rounded disabled:opacity-50"><ZoomIn className="w-4 h-4" /></button>
          <span className="text-sm text-muted-foreground capitalize">{zoom}</span>
          <button onClick={() => handleZoom('out')} disabled={zoom === 'month'} className="p-1 text-muted-foreground hover:bg-muted-foreground/20 rounded disabled:opacity-50"><ZoomOut className="w-4 h-4" /></button>
          <div className="w-px h-4 bg-border" />
          <button onClick={() => handleScroll('left')} className="p-1 text-muted-foreground hover:bg-muted-foreground/20 rounded"><ChevronLeft className="w-4 h-4" /></button>
          <button onClick={() => handleScroll('right')} className="p-1 text-muted-foreground hover:bg-muted-foreground/20 rounded"><ChevronRight className="w-4 h-4" /></button>
        </div>
      </div>

      {/* Legend */}
      <div className="flex items-center gap-4 px-4 py-2 border-b border-border text-xs text-muted-foreground flex-wrap">
        <div className="flex items-center gap-1"><div className="w-4 h-2 bg-emerald-500 rounded" /><span>Done</span></div>
        <div className="flex items-center gap-1"><div className="w-4 h-2 bg-blue-500 rounded" /><span>In Progress</span></div>
        <div className="flex items-center gap-1"><div className="w-4 h-2 bg-violet-500 rounded" /><span>Review</span></div>
        <div className="flex items-center gap-1"><div className="w-4 h-2 bg-slate-500 rounded" /><span>Todo</span></div>
        <div className="flex items-center gap-1"><div className="w-4 h-2 bg-orange-500 rounded" /><span>Blocked</span></div>
        <div className="flex items-center gap-1"><div className="w-4 h-2 bg-red-500 rounded" /><span>Critical path</span></div>
        <div className="flex items-center gap-1"><div className="w-3.5 h-3.5 border-2 border-red-400 rounded-sm opacity-70" /><span>Urgent/Critical priority</span></div>
        <div className="flex items-center gap-1"><Diamond className="w-3 h-3 text-yellow-500 fill-yellow-500" /><span>Milestone</span></div>
        {baseline && <div className="flex items-center gap-1"><div className="w-4 h-2 bg-muted-foreground/20 border border-dashed border-muted-foreground/50 rounded" /><span>Baseline</span></div>}
        {onTaskUpdate && <span className="ml-auto text-muted-foreground/60 italic">Drag bars to reschedule</span>}
      </div>

      {/* Atlas proposals panel */}
      {proposals !== null && proposals.length > 0 && (
        <div className="border-b border-violet-500/30 bg-violet-500/5 px-4 py-3 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-violet-400" />
              <span className="text-sm font-semibold text-violet-300">Atlas Proposed Dependencies</span>
              <span className="text-xs text-muted-foreground">— review and accept/reject each connection</span>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs border-muted-foreground/30"
                onClick={() => setProposals(null)}
              >
                <X className="h-3 w-3 mr-1" />Dismiss
              </Button>
              <Button
                size="sm"
                className="h-7 text-xs bg-violet-600 hover:bg-violet-700 text-white"
                onClick={handleApplyDependencies}
                disabled={applyingDeps || accepted.size === 0}
              >
                {applyingDeps ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : <Check className="h-3 w-3 mr-1" />}
                Apply {accepted.size} selected
              </Button>
            </div>
          </div>

          <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
            {proposals.map((p) => {
              const key = `${p.fromTaskId}→${p.toTaskId}`;
              const isAccepted = accepted.has(key);
              return (
                <label
                  key={key}
                  className={`flex items-start gap-3 p-2.5 rounded-lg border cursor-pointer transition-colors ${isAccepted ? 'border-violet-500/40 bg-violet-500/10' : 'border-border bg-muted/40 opacity-60'}`}
                >
                  <input
                    type="checkbox"
                    checked={isAccepted}
                    onChange={() => toggleAccepted(key)}
                    className="mt-0.5 accent-violet-500 shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap text-sm">
                      <span className="font-medium text-foreground truncate max-w-[200px]" title={p.fromTaskTitle}>{p.fromTaskTitle}</span>
                      <Link className="h-3 w-3 text-violet-400 shrink-0" />
                      <span className="font-medium text-foreground truncate max-w-[200px]" title={p.toTaskTitle}>{p.toTaskTitle}</span>
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5">{p.reason}</p>
                  </div>
                </label>
              );
            })}
          </div>
        </div>
      )}

      {/* Chart */}
      <div className="flex">
        {/* Task name column */}
        <div className="w-48 flex-shrink-0 border-r border-border">
          <div className="h-8 border-b border-border bg-muted" />
          {taskPositions.map((task) => (
            <div
              key={task.id}
              className="h-8 flex items-center px-2 border-b border-border text-sm truncate cursor-pointer hover:bg-muted"
              onClick={() => onTaskClick?.(task)}
              title={task.title}
            >
              <span className={`truncate ${isInDependencyGraph(task) && task.isCritical ? 'font-medium text-red-400' : 'text-card-foreground'}`}>
                {task.milestone && <Diamond className="inline w-3 h-3 mr-1 text-yellow-500 fill-yellow-500" />}
                {task.title}
              </span>
            </div>
          ))}
        </div>

        {/* Timeline area */}
        <div className="flex-1 overflow-hidden">
          <div
            className="h-8 border-b border-border bg-muted flex"
            style={{ width: `${totalWidth}px`, transform: `translateX(-${scrollOffset}px)` }}
          >
            {timelineHeaders.map((header, i) => (
              <div
                key={i}
                className={`flex-shrink-0 text-xs text-muted-foreground flex items-center justify-center border-r border-border whitespace-nowrap overflow-visible ${header.isWeekend ? 'bg-muted/50' : ''}`}
                style={{ width: `${columnWidth}px` }}
              >
                {zoom === 'day' && header.label}
                {zoom === 'week' && (header.date.getDay() === 1 || i === 0) && header.label}
                {zoom === 'month' && header.date.getDate() <= 7 && header.label}
              </div>
            ))}
          </div>

          <div
            className="relative"
            style={{ width: `${totalWidth}px`, transform: `translateX(-${scrollOffset}px)` }}
          >
            {/* Grid lines */}
            <div className="absolute inset-0 flex">
              {timelineHeaders.map((header, i) => (
                <div
                  key={i}
                  className={`flex-shrink-0 border-r border-border ${header.isWeekend ? 'bg-muted/30' : ''}`}
                  style={{ width: `${columnWidth}px`, height: `${taskPositions.length * 32}px` }}
                />
              ))}
            </div>

            {/* Baseline ghost bars */}
            {baselinePositions && taskPositions.map((task, i) => {
              const bp = baselinePositions[i];
              if (!bp || task.milestone) return null;
              return (
                <div
                  key={`bl-${task.id}`}
                  className="absolute h-2 rounded border border-dashed border-muted-foreground/50 bg-muted-foreground/15 pointer-events-none"
                  style={{ left: `${bp.left}px`, width: `${bp.width}px`, top: `${i * 32 + 12}px` }}
                />
              );
            })}

            {/* Task bars */}
            {taskPositions.map((task, i) => {
              const isDragged  = dragOverlay?.taskId === task.id;
              const visualLeft = task.left + (isDragged ? dragOverlay!.deltaX : 0);
              const bg         = barColor(task);
              const ring       = priorityRing(task.priority);

              if (task.milestone) {
                const cx = task.left + pixelsPerDay / 2;
                return (
                  <div
                    key={task.id}
                    className="absolute flex items-center justify-center cursor-pointer"
                    style={{ left: `${cx - 9}px`, top: `${i * 32 + 4}px`, width: 18, height: 18 }}
                    onClick={() => onTaskClick?.(task)}
                    title={task.title}
                  >
                    <div className={`w-3.5 h-3.5 rotate-45 ${task.status === 'done' ? 'bg-emerald-500' : 'bg-yellow-500'} shadow`} />
                  </div>
                );
              }

              return (
                <div
                  key={task.id}
                  className={`absolute h-6 rounded transition-none ${ring} ${onTaskUpdate ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'} hover:brightness-110 ${isDragged ? 'opacity-90 shadow-lg z-10' : ''}`}
                  style={{ left: `${visualLeft}px`, width: `${task.width}px`, top: `${i * 32 + 4}px` }}
                  onMouseDown={(e) => handleBarMouseDown(e, task)}
                  onClick={() => !dragging.current && onTaskClick?.(task)}
                  title={`${task.title}\n${task.startDate ? `Start: ${new Date(task.startDate).toLocaleDateString()}` : task.createdAt ? `Created: ${new Date(task.createdAt).toLocaleDateString()}` : ''}\n${task.dueDate ? `Due: ${new Date(task.dueDate).toLocaleDateString()}` : ''}`}
                >
                  {/* Background track (60% opacity — clearly visible) */}
                  <div className={`h-full rounded ${bg} opacity-60`} />
                  {/* Progress fill (full opacity) */}
                  <div
                    className={`absolute top-0 left-0 h-full rounded ${bg}`}
                    style={{ width: `${task.progress}%` }}
                  />
                  {/* Label — shows when bar is wide enough */}
                  {task.width > 60 && (
                    <span className="absolute inset-0 flex items-center px-2 text-xs text-white font-medium truncate pointer-events-none drop-shadow">
                      {task.title}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Summary */}
      <div className="flex items-center justify-between px-4 py-2 border-t border-border bg-muted text-sm">
        <div className="text-muted-foreground">
          {tasks.length} tasks &nbsp;·&nbsp;
          {tasksWithDeps.filter((t) => isInDependencyGraph(t) && t.isCritical).length} on critical path &nbsp;·&nbsp;
          {taskPositions.filter((t) => t.milestone).length} milestones
        </div>
        <div className="text-muted-foreground">
          {dateRange.start.toLocaleDateString()} – {dateRange.end.toLocaleDateString()}
        </div>
      </div>
    </div>
  );
}

export default GanttChart;
