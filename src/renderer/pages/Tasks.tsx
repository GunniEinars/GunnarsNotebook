import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useProjectVisibility } from '../store/useProjectVisibilityStore';
import { useAtlasContextStore } from '../store/useAtlasContextStore';
import { AtlasCurrentTargetChip } from '../components/ai/AtlasCurrentTargetChip';
import { partitionByProjectVisibility } from '../lib/projectVisibility';
import { ParkedProjectsNotice, useProjectOptionLabel } from '../components/project/ParkedProjectsNotice';
import { useTranslation } from 'react-i18next';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs';
import { KanbanBoard } from '../components/kanban/KanbanBoard';
import { TaskList } from '../components/task/TaskList';
import { CreateTaskDialog } from '../components/task/CreateTaskDialog';
import { EditTaskDialog } from '../components/task/EditTaskDialog';
import { useToast } from '../components/ui/toast';
import type { Task, Project } from '@/shared/types';
import { LayoutGrid, List, Plus, Filter, X, CheckSquare, Upload, Trash2, Square, CheckSquare2, Layers, ChevronRight, Printer } from 'lucide-react';
import { printHtmlReport } from '../lib/exportUtils';
import { TaskIntelPanel } from '../components/task/TaskIntelPanel';
import { Progress } from '../components/ui/progress';
import { Button } from '../components/ui/button';
import { DATA_CHANGED_EVENT, DataChangedDetail, emitDataChanged } from '../lib/toolExecutor';
import { eventBus } from '../lib/eventBus';
import { tauriAdapter } from '../lib/tauriAdapter';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog';
import { formatDate } from '../lib/dateFormat';
import { isOpenTask, isCompletedTask, isOverdueTask } from '../lib/taskStatus';
import { resolveWriteTarget } from '../lib/targetResolution';

// Construction phase order — determines group sort order in list view
const PHASE_ORDER = [
  'Permits', 'Design', 'Procurement', 'Civil', 'Structural', 'MEP',
  'Site', 'Safety', 'QHSE', 'RFI', 'Submittal', 'Commissioning',
  'Handover', 'Client', 'Contract', 'Financial',
];

function getPhaseTag(task: Task): string {
  const tags = task.tags ?? [];
  return tags.find((t) => PHASE_ORDER.includes(t)) ?? 'Unassigned';
}

interface TaskGroup {
  phase: string;
  tasks: Task[];
  doneCount: number;
}

function groupTasksByPhase(tasks: Task[]): TaskGroup[] {
  const map = new Map<string, Task[]>();
  for (const t of tasks) {
    const phase = getPhaseTag(t);
    if (!map.has(phase)) map.set(phase, []);
    map.get(phase)!.push(t);
  }
  const groups: TaskGroup[] = [];
  // Sort: known phases first (in order), then Unassigned last
  for (const phase of PHASE_ORDER) {
    if (map.has(phase)) {
      const g = map.get(phase)!;
      groups.push({ phase, tasks: g, doneCount: g.filter((t) => isCompletedTask(t)).length });
    }
  }
  if (map.has('Unassigned')) {
    const g = map.get('Unassigned')!;
    groups.push({ phase: 'Unassigned', tasks: g, doneCount: g.filter((t) => isCompletedTask(t)).length });
  }
  return groups;
}

// ── Print report ──────────────────────────────────────────────────────────────

function buildTasksHtml(tasks: Task[], groups: TaskGroup[], t: (key: string, opts?: any) => string, projectName?: string): string {
  const now = formatDate(Date.now());
  const title = projectName ? t('tasks:printTitleWithProject', { project: projectName }) : t('tasks:printTitleDefault');
  const esc = (s: string) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const priorityColor: Record<string, string> = {
    critical: '#dc2626', high: '#d97706', medium: '#2563eb', low: '#64748b',
  };
  const priorityBg: Record<string, string> = {
    critical: '#fef2f2', high: '#fffbeb', medium: '#eff6ff', low: '#f8fafc',
  };
  const statusColor: Record<string, string> = {
    todo: '#64748b', 'in-progress': '#2563eb', review: '#7c3aed', done: '#16a34a',
  };
  const statusBg: Record<string, string> = {
    todo: '#f8fafc', 'in-progress': '#eff6ff', blocked: '#fef2f2', review: '#f5f3ff', done: '#f0fdf4', archived: '#f8fafc',
  };
  const statusLabel: Record<string, string> = {
    todo: t('tasks:statusTodoOption'), 'in-progress': t('tasks:statusInProgressOption'), blocked: t('tasks:statusBlockedOption'), review: t('tasks:statusReviewLabel'), done: t('tasks:statusDoneOption'), archived: t('tasks:statusArchivedOption'),
  };
  const priorityLabel: Record<string, string> = {
    critical: t('tasks:priorityCritical'), high: t('tasks:priorityHigh'), medium: t('tasks:priorityMedium'), low: t('tasks:priorityLow'),
  };

  const doneCount = tasks.filter(t => isCompletedTask(t)).length;
  const inProgressCount = tasks.filter(t => t.status === 'in-progress').length;
  const overdueCount = tasks.filter(t => t.dueDate && new Date(t.dueDate).getTime() < Date.now() && isOpenTask(t)).length;

  const fmtDate = (d: any) => {
    if (!d) return '';
    try { return formatDate(d); } catch { return String(d); }
  };

  const groupHtml = groups.map(g => {
    const pct = g.tasks.length > 0 ? Math.round((g.doneCount / g.tasks.length) * 100) : 0;
    const rowsHtml = g.tasks.map((t, i) => {
      const isOverdue = t.dueDate && new Date(t.dueDate).getTime() < Date.now() && isOpenTask(t);
      const pri = t.priority || 'medium';
      const sts = t.status || 'todo';
      return `<tr style="background:${i % 2 === 0 ? '#fff' : '#f8fafc'}${isCompletedTask(t) ? ';opacity:0.65' : ''}">
        <td style="padding:5px 8px;border-bottom:1px solid #f1f5f9;font-weight:600;font-size:8.5pt;color:#0f172a">${esc(t.title)}${t.description ? `<div style="font-size:7.5pt;color:#64748b;margin-top:2px;font-weight:400">${esc(t.description.slice(0, 120))}${t.description.length > 120 ? '…' : ''}</div>` : ''}</td>
        <td style="padding:5px 8px;border-bottom:1px solid #f1f5f9;white-space:nowrap"><span style="padding:1px 7px;border-radius:99px;font-size:7.5pt;font-weight:700;background:${statusBg[sts]};color:${statusColor[sts]};border:1px solid ${statusColor[sts]}40">${statusLabel[sts] || sts}</span></td>
        <td style="padding:5px 8px;border-bottom:1px solid #f1f5f9;white-space:nowrap"><span style="padding:1px 7px;border-radius:99px;font-size:7.5pt;font-weight:700;background:${priorityBg[pri]};color:${priorityColor[pri]};border:1px solid ${priorityColor[pri]}40">${priorityLabel[pri] || pri}</span></td>
        <td style="padding:5px 8px;border-bottom:1px solid #f1f5f9;font-size:8pt;color:${isOverdue ? '#dc2626' : '#475569'};white-space:nowrap;font-weight:${isOverdue ? '700' : '400'}">${fmtDate(t.dueDate)}${isOverdue ? ' ⚠' : ''}</td>
        <td style="padding:5px 8px;border-bottom:1px solid #f1f5f9;font-size:8pt;color:#64748b">${esc(t.assignee || '')}</td>
      </tr>`;
    }).join('');
    return `
    <div style="margin-bottom:16px;break-inside:avoid-page">
      <div style="display:flex;align-items:center;gap:10px;padding:6px 10px;background:#f1f5f9;border-radius:6px 6px 0 0;border:1px solid #e2e8f0;border-bottom:none">
        <span style="font-size:9pt;font-weight:700;color:#0f172a;flex:1">${esc(g.phase)}</span>
        <span style="font-size:8pt;color:#64748b">${g.doneCount}/${g.tasks.length} done</span>
        <div style="width:80px;height:6px;background:#e2e8f0;border-radius:99px;overflow:hidden"><div style="height:100%;width:${pct}%;background:${pct === 100 ? '#16a34a' : '#2563eb'};border-radius:99px"></div></div>
        <span style="font-size:8pt;color:#64748b;min-width:30px;text-align:right">${pct}%</span>
      </div>
      <table style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0;border-top:none">
        <thead><tr style="background:#f8fafc">
          <th style="padding:4px 8px;text-align:left;font-size:7.5pt;font-weight:600;text-transform:uppercase;letter-spacing:.07em;color:#64748b;border-bottom:1px solid #e2e8f0">${t('tasks:printColTask')}</th>
          <th style="padding:4px 8px;text-align:left;font-size:7.5pt;font-weight:600;text-transform:uppercase;letter-spacing:.07em;color:#64748b;border-bottom:1px solid #e2e8f0;white-space:nowrap;width:90px">${t('common:status')}</th>
          <th style="padding:4px 8px;text-align:left;font-size:7.5pt;font-weight:600;text-transform:uppercase;letter-spacing:.07em;color:#64748b;border-bottom:1px solid #e2e8f0;white-space:nowrap;width:80px">${t('common:priority')}</th>
          <th style="padding:4px 8px;text-align:left;font-size:7.5pt;font-weight:600;text-transform:uppercase;letter-spacing:.07em;color:#64748b;border-bottom:1px solid #e2e8f0;white-space:nowrap;width:90px">${t('tasks:printColDue')}</th>
          <th style="padding:4px 8px;text-align:left;font-size:7.5pt;font-weight:600;text-transform:uppercase;letter-spacing:.07em;color:#64748b;border-bottom:1px solid #e2e8f0;width:100px">${t('common:assignee')}</th>
        </tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>`;
  }).join('');

  return `<!DOCTYPE html><html lang="en"><head>
<meta charset="UTF-8">
<title>${title}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  @page{size:A4;margin:0}
  body{margin:12mm 14mm;font-family:'Segoe UI',system-ui,Arial,sans-serif;font-size:9.5pt;color:#1e293b;background:#fff}
  @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style>
</head><body>
<div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:16px;padding-bottom:12px;border-bottom:2px solid #0f172a">
  <div>
    <div style="font-size:20pt;font-weight:800;color:#0f172a;letter-spacing:-0.5px">${title}</div>
    <div style="font-size:9pt;color:#64748b;margin-top:3px">${tasks.length === 1 ? t('tasks:printTasksCountOne', { n: tasks.length }) : t('tasks:printTasksCountOther', { n: tasks.length })} · ${t('tasks:printGeneratedLabel', { date: now })}</div>
  </div>
</div>
<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:18px">
  <div style="padding:8px 12px;border-radius:6px;border:1px solid #e2e8f0;background:#f8fafc"><div style="font-size:18pt;font-weight:800;color:#0f172a">${tasks.length}</div><div style="font-size:7.5pt;font-weight:600;text-transform:uppercase;letter-spacing:.07em;color:#94a3b8;margin-top:2px">${t('tasks:printStatTotal')}</div></div>
  <div style="padding:8px 12px;border-radius:6px;border:1px solid #bfdbfe;background:#eff6ff"><div style="font-size:18pt;font-weight:800;color:#2563eb">${inProgressCount}</div><div style="font-size:7.5pt;font-weight:600;text-transform:uppercase;letter-spacing:.07em;color:#2563eb;margin-top:2px">${t('tasks:statusInProgressOption')}</div></div>
  <div style="padding:8px 12px;border-radius:6px;border:1px solid #bbf7d0;background:#f0fdf4"><div style="font-size:18pt;font-weight:800;color:#16a34a">${doneCount}</div><div style="font-size:7.5pt;font-weight:600;text-transform:uppercase;letter-spacing:.07em;color:#16a34a;margin-top:2px">${t('tasks:statusDoneOption')}</div></div>
  <div style="padding:8px 12px;border-radius:6px;border:1px solid ${overdueCount > 0 ? '#fecaca' : '#e2e8f0'};background:${overdueCount > 0 ? '#fef2f2' : '#f8fafc'}"><div style="font-size:18pt;font-weight:800;color:${overdueCount > 0 ? '#dc2626' : '#94a3b8'}">${overdueCount}</div><div style="font-size:7.5pt;font-weight:600;text-transform:uppercase;letter-spacing:.07em;color:${overdueCount > 0 ? '#dc2626' : '#94a3b8'};margin-top:2px">${t('tasks:overdueOption')}</div></div>
</div>
${groupHtml}
<div style="margin-top:20px;padding-top:8px;border-top:1px solid #e2e8f0;display:flex;justify-content:space-between;font-size:7.5pt;color:#94a3b8">
  <span>${t('tasks:printTitleDefault')}${projectName ? ` — ${projectName}` : ''}</span>
  <span>GunnarsNotebook · ${now}</span>
</div>
</body></html>`;
}

export function Tasks() {
  const toast = useToast();
  const { t } = useTranslation(['tasks', 'common']);
  const [allTasks, setAllTasks] = useState<Task[]>([]); // Store unfiltered tasks
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<string>>(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);

  // Stage 2 — ground "this task" from the focused/selected task. CONTEXT only.
  // Deselecting (or deleting) a task clears the kind so it cannot linger as a
  // target; the page's unmount clears it too.
  useEffect(() => {
    const store = useAtlasContextStore.getState();
    if (selectedTask) {
      store.publishCurrentObject({
        kind: 'task',
        id: selectedTask.id,
        projectId: selectedTask.projectId,
        title: selectedTask.title,
        source: 'open',
      });
    } else {
      store.clearCurrentObject('task');
    }
    const selected = allTasks
      .filter((t) => selectedTaskIds.has(t.id))
      .map((t) => ({
        kind: 'task' as const,
        id: t.id,
        projectId: t.projectId,
        title: t.title,
        source: 'selected' as const,
      }));
    store.setSelectedObjectsForKind('task', selected);
    const surfaceProject = selectedTask?.projectId ?? (selected.length === 1 ? selected[0].projectId : null);
    store.setSurfaceProject(surfaceProject ?? null);
  }, [selectedTask, selectedTaskIds, allTasks]);

  useEffect(
    () => () => {
      const store = useAtlasContextStore.getState();
      store.clearKind('task');
      store.setSurfaceProject(null);
    },
    []
  );

  // Phase grouping state — default ON, persisted
  const [groupByPhase, setGroupByPhase] = useState<boolean>(() => {
    try { return localStorage.getItem('tasks_groupByPhase') !== 'false'; } catch { return true; }
  });
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem('tasks_collapsedGroups') || '[]')); } catch { return new Set(); }
  });

  const toggleGroupCollapse = (phase: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(phase)) next.delete(phase); else next.add(phase);
      try { localStorage.setItem('tasks_collapsedGroups', JSON.stringify([...next])); } catch { /* localStorage unavailable (private window); the preference is not critical */ }
      return next;
    });
  };
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvRows, setCsvRows] = useState<Record<string, string>[]>([]);
  const [csvImporting, setCsvImporting] = useState(false);

  // Filter state
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<string>('all');
  const [dateFilter, setDateFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [tagFilter, setTagFilter] = useState<string>('all');

  // Load projects for filter dropdown
  const loadProjects = useCallback(async () => {
    try {
      const projectList: Project[] = (await tauriAdapter.invoke<any>('project:list', {})) || [];
      setProjects(projectList);
    } catch (error) {
      console.error('Failed to load projects:', error);
    }
  }, []);

  // Frozen/closed projects are set aside unless the user asks for them — by
  // the app-wide switch, or by picking the project in the filter.
  const { parked, showParked } = useProjectVisibility(projects);
  const projectOptionLabel = useProjectOptionLabel();
  const visibility = useMemo(
    () => partitionByProjectVisibility(allTasks, (task) => task.projectId, parked, { showParked, explicitProjectId: projectFilter }),
    [allTasks, parked, showParked, projectFilter],
  );

  // Apply filters to tasks
  const filteredTasks = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    return visibility.visible.filter((task) => {
      // Apply project filter
      if (projectFilter !== 'all' && task.projectId !== projectFilter) {
        return false;
      }
      // Apply priority filter
      if (priorityFilter !== 'all' && task.priority !== priorityFilter) {
        return false;
      }
      // Apply date filter — as dates of WORK, not as raw date fields.
      //
      // `due_today` used to match a done task due today and `overdue` matched
      // finished and shelved work, so the one filter a PM uses to answer "what
      // do I owe?" answered "what did I already do?" as well. Completion is
      // decided by `taskStatus.ts`, never by comparing a date and hoping.
      if (dateFilter !== 'all') {
        if (!task.dueDate) return false;
        const dueDate = new Date(task.dueDate);
        dueDate.setHours(0, 0, 0, 0);

        switch (dateFilter) {
          case 'due_today':
            if (!isOpenTask(task)) return false;
            if (dueDate.getTime() !== today.getTime()) return false;
            break;
          case 'overdue':
            if (!isOverdueTask(task)) return false;
            break;
          case 'due_soon':
            // Open, not yet late, and due by tomorrow — the "coming up" list.
            if (!isOpenTask(task)) return false;
            if (dueDate < today) return false;
            if (dueDate > tomorrow) return false;
            break;
        }
      }
      // Apply status filter
      if (statusFilter !== 'all' && task.status !== statusFilter) {
        return false;
      }
      // Apply tag filter
      if (tagFilter !== 'all' && !(task.tags ?? []).includes(tagFilter)) {
        return false;
      }
      return true;
    });
  }, [visibility, projectFilter, priorityFilter, dateFilter, statusFilter, tagFilter]);

  // Initialize filters from URL query params
  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.split('?')[1] || '');
    const urlProject = params.get('projectId');
    const urlPriority = params.get('priority');
    const urlDate = params.get('dateFilter');
    const urlStatus = params.get('status');

    if (urlProject) setProjectFilter(urlProject);
    if (urlPriority) setPriorityFilter(urlPriority);
    if (urlDate) setDateFilter(urlDate);
    if (urlStatus) setStatusFilter(urlStatus);

    // Clear URL params after reading
    if (urlProject || urlPriority || urlDate || urlStatus) {
      window.location.hash = '#/tasks';
    }
  }, []);

  const loadAllTasks = async (isInitial = false) => {
    try {
      if (isInitial) setLoading(true);
      const taskList: Task[] = (await tauriAdapter.invoke<any>('task:list', {})) || [];
      setAllTasks(taskList);
      // Keep selectedTask fresh — update in-place if it still exists
      setSelectedTask((prev) => prev ? (taskList.find((t) => t.id === prev.id) ?? null) : null);
    } catch (error) {
      console.error('Failed to load tasks:', error);
      toast.error(t('tasks:loadTasksFailedTitle'), t('tasks:loadTasksFailedDetail'));
    } finally {
      if (isInitial) setLoading(false);
    }
  };

  // Handle data change events from AI tool execution
  const handleDataChange = useCallback((event: CustomEvent<DataChangedDetail>) => {
    if (
      event.detail.type === 'task' ||
      event.detail.type === 'project' ||
      event.detail.type === 'all'
    ) {
      console.log('[Tasks] Data changed, refreshing...', event.detail);
      loadAllTasks(false); // soft refresh — no loading spinner, Tabs stays mounted
    }
  }, []);

  // Restore scroll position on mount and cleanup on unmount
  useEffect(() => {
    const savedScrollPos = sessionStorage.getItem('scrollPos_taskList');
    if (savedScrollPos && scrollContainerRef.current) {
      const container = scrollContainerRef.current.closest('main') || window;
      if (container === window) {
        window.scrollTo(0, parseInt(savedScrollPos));
      } else {
        (container as any).scrollTop = parseInt(savedScrollPos);
      }
    }

    return () => {
      // Save scroll position on unmount
      const container = scrollContainerRef.current?.closest('main') || window;
      const currentPos = container === window ? window.scrollY : (container as any).scrollTop;
      sessionStorage.setItem('scrollPos_taskList', currentPos.toString());
    };
  }, []);

  useEffect(() => {
    loadAllTasks(true); // initial load — show spinner
    loadProjects(); // load projects for filter

    // Listen for data changes from AI tool execution
    window.addEventListener(DATA_CHANGED_EVENT, handleDataChange as EventListener);

    return () => {
      window.removeEventListener(DATA_CHANGED_EVENT, handleDataChange as EventListener);
    };
  }, [handleDataChange, loadProjects]);

  // Clear filters
  const clearFilters = () => {
    setProjectFilter('all');
    setPriorityFilter('all');
    setDateFilter('all');
    setStatusFilter('all');
    setTagFilter('all');
  };

  const hasActiveFilters =
    projectFilter !== 'all' || priorityFilter !== 'all' || dateFilter !== 'all' || statusFilter !== 'all' || tagFilter !== 'all';

  // Notify the legacy agent pool (ScheduleAgent critical-path / TaskAgent dependency
  // warnings) when a task's status changes. Runs on idle — no AI cost.
  const emitTaskStatusChanged = (taskId: string, newStatus: string) => {
    const projectId = allTasks.find((t) => t.id === taskId)?.projectId;
    if (!projectId) return;
    eventBus.emit('task:status_changed', { taskId, newStatus, projectId }, projectId);
  };

  const handleTaskUpdate = async (taskId: string, updates: Partial<Task>) => {
    try {
      await tauriAdapter.invoke<any>('task:update', { id: taskId, data: updates });
      // Kanban drop / checkbox completion. Without this the row changed and
      // every listener that does not own this screen — Dashboard counts, the
      // Calendar health dot, the Briefing — kept the old value until the next
      // unrelated event refreshed them.
      const projectId = allTasks.find((t) => t.id === taskId)?.projectId;
      emitDataChanged({ type: 'task', action: 'update', id: taskId, projectId });
      if (updates.status) emitTaskStatusChanged(taskId, updates.status);
      await loadAllTasks(false); // soft refresh after update
    } catch (error) {
      console.error('Failed to update task:', error);
      toast.error(t('tasks:updateTaskFailedTitle'), t('tasks:updateTaskFailedDetail'));
    }
  };

  // Single click → select into right panel. Double-click (or Edit button) → open dialog.
  const handleTaskClick = (task: Task) => {
    setSelectedTask((prev) => prev?.id === task.id ? null : task);
  };

  const handleTaskEdit = (task: Task) => {
    setEditingTask(task);
    setEditDialogOpen(true);
  };

  const handleTaskDeleteFromPanel = async (task: Task) => {
    try {
      await tauriAdapter.invoke<any>('task:delete', task.id);
      emitDataChanged({ type: 'task', action: 'delete', id: task.id });
      setSelectedTask(null);
      await loadAllTasks(false);
      toast.success(t('tasks:taskDeletedTitle'));
    } catch {
      toast.error(t('tasks:deleteTaskFailedTitle'));
    }
  };

  const handleStatusChangeFromPanel = async (taskId: string, status: string) => {
    try {
      await tauriAdapter.invoke<any>('task:update', { id: taskId, data: { status, kanbanColumn: status } });
      emitDataChanged({ type: 'task', action: 'update', id: taskId });
      emitTaskStatusChanged(taskId, status);
      await loadAllTasks(false);
      // Update selectedTask in-place so panel reflects new status immediately
      setSelectedTask((prev) => prev?.id === taskId ? { ...prev, status: status as any } : prev);
    } catch {
      toast.error(t('tasks:updateTaskFailedTitle'));
    }
  };

  const handleCsvFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const text = ev.target?.result as string;
      const lines = text.split(/\r?\n/).filter(Boolean);
      if (lines.length < 2) { toast.error(t('tasks:csvMissingRowsError')); return; }
      const headers = lines[0].split(',').map((h) => h.replace(/^"|"$/g, '').trim().toLowerCase());
      const rows = lines.slice(1).map((line) => {
        const vals = line.match(/(".*?"|[^,]+|(?<=,)(?=,)|(?<=,)$|^(?=,))/g) || [];
        const row: Record<string, string> = {};
        headers.forEach((h, i) => { row[h] = (vals[i] || '').replace(/^"|"$/g, '').trim(); });
        return row;
      }).filter((r) => r['title'] || r['task'] || r['name']);
      setCsvRows(rows);
      setCsvModalOpen(true);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleCsvImport = async () => {
    if (!csvRows.length) return;
    setCsvImporting(true);
    let created = 0;
    const defaultProjectId = projects[0]?.id || '';
    try {
      for (const row of csvRows) {
        const title = row['title'] || row['task'] || row['name'] || '';
        if (!title) continue;
        // FINAL_READINESS_AUDIT.md P1: `p.name.includes(projectName)` matches
        // EVERY project when the CSV's "project" column is blank (an empty
        // string is a substring of anything), so a row with no project cell
        // silently landed in `projects[0]`, and an ambiguous partial name
        // picked whichever project the array happened to return first.
        // Shares `resolveWriteTarget` with every other project-name
        // resolution in the app — exact name wins, a unique partial
        // resolves, anything else falls to the SAME default this page
        // already used for "no project column at all", never a guess.
        const projectNameRaw = row['project'] || row['project name'] || '';
        const projectMatch = projectNameRaw
          ? resolveWriteTarget(projects, projectNameRaw, (p: any) => p.name, 'project', 'project')
          : null;
        const projectId = (projectMatch?.kind === 'resolved' ? projectMatch.entity.id : null) || defaultProjectId;
        const parseDue = (val: string) => { const d = new Date(val); return isNaN(d.getTime()) ? null : d.getTime(); };
        await tauriAdapter.invoke('task:create', {
          title,
          description: row['description'] || row['notes'] || '',
          status: row['status'] || 'todo',
          priority: row['priority'] || 'medium',
          dueDate: parseDue(row['due date'] || row['due'] || row['duedate'] || ''),
          projectId,
        });
        created++;
      }
      emitDataChanged({ type: 'task', action: 'create', id: '' });
      toast.success(created === 1 ? t('tasks:importedTasksOne', { n: created }) : t('tasks:importedTasksOther', { n: created }));
      setCsvModalOpen(false);
      setCsvRows([]);
      loadAllTasks(false);
    } catch (err) {
      toast.error(t('tasks:importFailedTitle'));
      console.error('[Tasks] CSV import error:', err);
    } finally {
      setCsvImporting(false);
    }
  };

  const taskGroups = useMemo(() => groupTasksByPhase(filteredTasks), [filteredTasks]);

  const allListSelected = filteredTasks.length > 0 && filteredTasks.every((t) => selectedTaskIds.has(t.id));

  const toggleSelectAll = () => {
    if (allListSelected) {
      setSelectedTaskIds(new Set());
    } else {
      setSelectedTaskIds(new Set(filteredTasks.map((t) => t.id)));
    }
  };

  const handleBulkDelete = async () => {
    if (!selectedTaskIds.size) return;
    setBulkDeleting(true);
    try {
      for (const id of selectedTaskIds) {
        await tauriAdapter.invoke<any>('task:delete', id);
      }
      emitDataChanged({ type: 'task', action: 'delete', id: '' });
      toast.success(selectedTaskIds.size === 1 ? t('tasks:deletedTasksOne', { n: selectedTaskIds.size }) : t('tasks:deletedTasksOther', { n: selectedTaskIds.size }));
      setSelectedTaskIds(new Set());
      await loadAllTasks(false);
    } catch (err) {
      console.error('[Tasks] Bulk delete error:', err);
      toast.error(t('tasks:bulkDeleteFailedTitle'));
    } finally {
      setBulkDeleting(false);
    }
  };

  const handleBulkMarkDone = async () => {
    if (!selectedTaskIds.size) return;
    try {
      for (const id of selectedTaskIds) {
        await tauriAdapter.invoke<any>('task:update', { id, data: { status: 'done' } });
      }
      emitDataChanged({ type: 'task', action: 'update', id: '' });
      toast.success(selectedTaskIds.size === 1 ? t('tasks:markedDoneOne', { n: selectedTaskIds.size }) : t('tasks:markedDoneOther', { n: selectedTaskIds.size }));
      setSelectedTaskIds(new Set());
      await loadAllTasks(false);
    } catch (err) {
      console.error('[Tasks] Bulk mark done error:', err);
      toast.error(t('tasks:failedToUpdateTasksTitle'));
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center p-12">
        <p className="text-muted-foreground">{t('tasks:loadingTasksText')}</p>
      </div>
    );
  }

  return (
    <main aria-label="Tasks page" ref={scrollContainerRef} className="flex gap-6">
    {/* ── LEFT COLUMN: board + filters ─────────────────────────────────── */}
    <div className="flex-1 min-w-0">
      <AtlasCurrentTargetChip
        projectId={projectFilter !== 'all' ? projectFilter : undefined}
        kinds={['task']}
      />
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold mb-2">{t('tasks:pageTitle')}</h1>
          <p className="text-muted-foreground">
            {t('tasks:pageSubtitle')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label title={t('tasks:importCsvTooltip')}>
            <Button variant="outline" className="gap-2 pointer-events-none" asChild>
              <span><Upload className="h-4 w-4" />{t('tasks:importCsv')}</span>
            </Button>
            <input type="file" accept=".csv" className="hidden" onChange={handleCsvFile} />
          </label>
          <CreateTaskDialog
            onTaskCreated={loadAllTasks}
            trigger={
              <Button className="gap-2" aria-label={t('tasks:newTaskAriaLabel')}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                {t('tasks:newTask')}
              </Button>
            }
          />
        </div>
      </div>

      {/* Filters — sticky so they stay visible when the page scrolls */}
      <fieldset className="sticky top-0 z-20 bg-background mb-4 pb-2 flex items-center gap-3 flex-wrap border-0 p-0 m-0">
        <legend className="sr-only">{t('tasks:filtersGroupAriaLabel')}</legend>
        <div
          role="group"
          aria-label={t('tasks:filtersGroupAriaLabel')}
          className="flex items-center gap-3 flex-wrap w-full"
        >
          <span id="filter-label" className="flex items-center gap-2">
            <Filter className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <span className="text-sm font-medium">{t('tasks:filtersLabel')}</span>
          </span>

          {/* Project Filter */}
          <Select value={projectFilter} onValueChange={setProjectFilter}>
            <SelectTrigger className="w-[180px] h-8" aria-label={t('tasks:filterByProjectAriaLabel')}>
              <SelectValue placeholder={t('tasks:allProjectsOption')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('tasks:allProjectsOption')}</SelectItem>
              {projects.map((project) => (
                <SelectItem key={project.id} value={project.id}>
                  {projectOptionLabel(project)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* Priority Filter */}
          <Select value={priorityFilter} onValueChange={setPriorityFilter}>
            <SelectTrigger className="w-[150px] h-8" aria-label={t('tasks:filterByPriorityAriaLabel')}>
              <SelectValue placeholder={t('tasks:allPrioritiesOption')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('tasks:allPrioritiesOption')}</SelectItem>
              <SelectItem value="low">{t('tasks:priorityLow')}</SelectItem>
              <SelectItem value="medium">{t('tasks:priorityMedium')}</SelectItem>
              <SelectItem value="high">{t('tasks:priorityHigh')}</SelectItem>
              <SelectItem value="critical">{t('tasks:priorityCritical')}</SelectItem>
              <SelectItem value="urgent">{t('tasks:priorityUrgent')}</SelectItem>
            </SelectContent>
          </Select>

          {/* Date Filter */}
          <Select value={dateFilter} onValueChange={setDateFilter}>
            <SelectTrigger className="w-[150px] h-8" aria-label={t('tasks:filterByDueDateAriaLabel')}>
              <SelectValue placeholder={t('tasks:allDatesOption')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('tasks:allDatesOption')}</SelectItem>
              <SelectItem value="due_today">{t('tasks:dueTodayOption')}</SelectItem>
              <SelectItem value="due_soon">{t('tasks:dueSoonOption')}</SelectItem>
              <SelectItem value="overdue">{t('tasks:overdueOption')}</SelectItem>
            </SelectContent>
          </Select>

          {/* Status Filter */}
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-[140px] h-8" aria-label={t('tasks:filterByStatusAriaLabel')}>
              <SelectValue placeholder={t('tasks:allStatusesOption')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('tasks:allStatusesOption')}</SelectItem>
              <SelectItem value="todo">{t('tasks:statusTodoOption')}</SelectItem>
              <SelectItem value="in-progress">{t('tasks:statusInProgressOption')}</SelectItem>
              <SelectItem value="blocked">{t('tasks:statusBlockedOption')}</SelectItem>
              <SelectItem value="review">{t('tasks:statusReviewLabel')}</SelectItem>
              <SelectItem value="done">{t('tasks:statusDoneOption')}</SelectItem>
              <SelectItem value="archived">{t('tasks:statusArchivedOption')}</SelectItem>
            </SelectContent>
          </Select>

          {/* Tag Filter */}
          <Select value={tagFilter} onValueChange={setTagFilter}>
            <SelectTrigger className="w-[160px] h-8" aria-label={t('tasks:filterByTagAriaLabel')}>
              <SelectValue placeholder={t('tasks:allTagsOption')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('tasks:allTagsOption')}</SelectItem>
              <SelectItem value="RFI">RFI</SelectItem>
              <SelectItem value="Submittal">Submittal</SelectItem>
              <SelectItem value="Meeting Action">Meeting Action</SelectItem>
              <SelectItem value="Site Issue">Site Issue</SelectItem>
              <SelectItem value="Procurement">Procurement</SelectItem>
              <SelectItem value="Design">Design</SelectItem>
              <SelectItem value="Safety">Safety</SelectItem>
              <SelectItem value="Commissioning">Commissioning</SelectItem>
            </SelectContent>
          </Select>

          {/* Clear Filters Button */}
          {hasActiveFilters && (
            <Button
              variant="ghost"
              size="sm"
              onClick={clearFilters}
              className="h-8 gap-1"
              aria-label={t('tasks:clearFiltersAriaLabel')}
            >
              <X className="h-3 w-3" aria-hidden="true" />
              {t('common:clear')}
            </Button>
          )}

          {/* Results count */}
          <span className="text-sm text-muted-foreground ml-auto">
            {t('tasks:resultsCountLabel', { filtered: filteredTasks.length, total: allTasks.length })}
          </span>
        </div>
      </fieldset>

      <ParkedProjectsNotice hiddenCount={visibility.hiddenCount} hasParked={parked.size > 0} className="mb-4" />

      {/* Filtered Empty State - show when filters are active but no results */}
      {hasActiveFilters && filteredTasks.length === 0 && allTasks.length > 0 && (
        <div
          role="status"
          aria-live="polite"
          className="text-center py-12 rounded-lg border border-dashed border-muted-foreground/25"
        >
          <Filter className="mx-auto h-12 w-12 text-gray-400" />
          <h3 className="mt-2 text-sm font-semibold text-gray-900">{t('tasks:noMatchingTasksTitle')}</h3>
          <p className="mt-1 text-sm text-gray-500">{t('tasks:noMatchingTasksHint')}</p>
          <div className="mt-6">
            <Button variant="outline" onClick={clearFilters}>
              {t('tasks:clearFiltersButton')}
            </Button>
          </div>
        </div>
      )}

      {/* Bulk action bar — only shown in list view when items are selected */}
      {selectedTaskIds.size > 0 && (
        <div className="mb-3 flex items-center gap-3 px-3 py-2 rounded-lg bg-primary/5 border border-primary/20">
          <span className="text-sm font-medium text-primary">{t('tasks:selectedCountLabel', { n: selectedTaskIds.size })}</span>
          <Button size="sm" variant="outline" onClick={toggleSelectAll} className="h-7 gap-1 text-xs">
            {allListSelected ? <Square className="h-3 w-3" /> : <CheckSquare2 className="h-3 w-3" />}
            {allListSelected ? t('tasks:deselectAll') : t('tasks:selectAll')}
          </Button>
          <Button size="sm" variant="outline" onClick={handleBulkMarkDone} className="h-7 gap-1 text-xs">
            <CheckSquare className="h-3 w-3" />
            {t('tasks:markDone')}
          </Button>
          <Button
            size="sm"
            variant="destructive"
            onClick={handleBulkDelete}
            disabled={bulkDeleting}
            className="h-7 gap-1 text-xs ml-auto"
          >
            <Trash2 className="h-3 w-3" />
            {bulkDeleting ? t('common:deleting') : t('tasks:deleteCountLabel', { n: selectedTaskIds.size })}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSelectedTaskIds(new Set())} className="h-7 text-xs">
            <X className="h-3 w-3" />
          </Button>
        </div>
      )}

      <Tabs defaultValue="kanban" className="w-full">
        <TabsList aria-label="Task view options" className="sticky top-10 z-10 bg-background mb-6">
          <TabsTrigger value="kanban" className="gap-2">
            <LayoutGrid className="h-4 w-4" aria-hidden="true" />
            {t('tasks:kanbanBoardTab')}
          </TabsTrigger>
          <TabsTrigger value="list" className="gap-2" onClick={() => setSelectedTaskIds(new Set())}>
            <List className="h-4 w-4" aria-hidden="true" />
            {t('tasks:listViewTab')}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="kanban">
          {filteredTasks.length === 0 ? (
            <div
              role="status"
              aria-live="polite"
              className="text-center py-12 rounded-lg border border-dashed border-muted-foreground/25"
            >
              <CheckSquare className="mx-auto h-12 w-12 text-gray-400" />
              <h3 className="mt-2 text-sm font-semibold text-gray-900">{t('tasks:noTasksTitle')}</h3>
              <p className="mt-1 text-sm text-gray-500">{t('tasks:noTasksHint')}</p>
              <div className="mt-6">
                <CreateTaskDialog
                  onTaskCreated={loadAllTasks}
                  trigger={
                    <Button className="gap-2">
                      <Plus className="h-4 w-4" />
                      {t('tasks:createTaskButton')}
                    </Button>
                  }
                />
              </div>
            </div>
          ) : (
            <KanbanBoard
              tasks={filteredTasks}
              onTaskUpdate={handleTaskUpdate}
              onTaskClick={handleTaskClick}
            />
          )}
        </TabsContent>

        <TabsContent value="list">
          {filteredTasks.length === 0 ? (
            <div
              role="status"
              aria-live="polite"
              className="text-center py-12 rounded-lg border border-dashed border-muted-foreground/25"
            >
              <CheckSquare className="mx-auto h-12 w-12 text-gray-400" />
              <h3 className="mt-2 text-sm font-semibold text-gray-900">{t('tasks:noTasksTitle')}</h3>
              <p className="mt-1 text-sm text-gray-500">{t('tasks:noTasksHint')}</p>
              <div className="mt-6">
                <CreateTaskDialog
                  onTaskCreated={loadAllTasks}
                  trigger={
                    <Button className="gap-2">
                      <Plus className="h-4 w-4" />
                      {t('tasks:createTaskButton')}
                    </Button>
                  }
                />
              </div>
            </div>
          ) : (
            <>
              {/* List view toolbar */}
              <div className="flex items-center justify-between mb-3 gap-2">
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1.5 text-xs"
                    onClick={toggleSelectAll}
                  >
                    {allListSelected ? <Square className="h-3 w-3" /> : <CheckSquare2 className="h-3 w-3" />}
                    {allListSelected ? t('tasks:deselectAll') : t('tasks:selectAll')}
                  </Button>
                  {selectedTaskIds.size > 0 && (
                    <span className="text-xs text-muted-foreground">{t('tasks:selectedCountLabel', { n: selectedTaskIds.size })}</span>
                  )}
                </div>
                {/* Group-by-phase toggle */}
                <Button
                  variant={groupByPhase ? 'default' : 'outline'}
                  size="sm"
                  className="h-7 gap-1.5 text-xs"
                  onClick={() => {
                    const next = !groupByPhase;
                    setGroupByPhase(next);
                    try { localStorage.setItem('tasks_groupByPhase', String(next)); } catch { /* localStorage unavailable (private window); the preference is not critical */ }
                  }}
                >
                  <Layers className="h-3 w-3" />
                  {t('tasks:groupByPhase')}
                </Button>
                {/* Print list view */}
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 gap-1.5 text-xs"
                  onClick={() => {
                    const projName = projects.find(p => p.id === projectFilter)?.name;
                    const printGroups = groupByPhase ? taskGroups : [{ phase: t('tasks:allTasksBackLabel'), tasks: filteredTasks, doneCount: filteredTasks.filter(t => isCompletedTask(t)).length }];
                    const ok = printHtmlReport(buildTasksHtml(filteredTasks, printGroups, t, projName));
                    if (ok) toast.success(filteredTasks.length === 1 ? t('tasks:printingTasksOne', { n: filteredTasks.length }) : t('tasks:printingTasksOther', { n: filteredTasks.length }));
                    else toast.error(t('tasks:printDialogFailed'));
                  }}
                >
                  <Printer className="h-3 w-3" />
                  {t('common:print')}
                </Button>
              </div>

              {/* Grouped or flat list */}
              {groupByPhase ? (
                <div className="space-y-4">
                  {taskGroups.map((group) => {
                    const pct = group.tasks.length > 0
                      ? Math.round((group.doneCount / group.tasks.length) * 100)
                      : 0;
                    const collapsed = collapsedGroups.has(group.phase);
                    return (
                      <div key={group.phase} className="rounded-lg border border-border/60">
                        {/* Group header */}
                        <button
                          className="w-full flex items-center gap-3 px-4 py-2.5 bg-muted/40 hover:bg-muted/60 transition-colors rounded-t-lg"
                          onClick={() => toggleGroupCollapse(group.phase)}
                        >
                          <ChevronRight
                            className={`h-4 w-4 text-muted-foreground transition-transform ${collapsed ? '' : 'rotate-90'}`}
                          />
                          <span className="font-semibold text-sm">{group.phase}</span>
                          <span className="text-xs text-muted-foreground">
                            {t('tasks:doneCountOfTotal', { done: group.doneCount, total: group.tasks.length })}
                          </span>
                          <div className="flex-1 max-w-[120px]">
                            <Progress value={pct} className="h-1.5" />
                          </div>
                          <span className="text-xs text-muted-foreground ml-auto">{pct}%</span>
                        </button>
                        {/* Group tasks */}
                        {!collapsed && (
                          <div className="p-2">
                            <TaskList
                              tasks={group.tasks}
                              selectedIds={selectedTaskIds}
                              onSelectionChange={setSelectedTaskIds}
                              onTaskDeleted={(taskId) => {
                                setAllTasks((prev) => prev.filter((t) => t.id !== taskId));
                                setSelectedTaskIds((prev) => { const n = new Set(prev); if (taskId) n.delete(taskId); return n; });
                              }}
                              onTaskUpdated={loadAllTasks}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <TaskList
                  tasks={filteredTasks}
                  selectedIds={selectedTaskIds}
                  onSelectionChange={setSelectedTaskIds}
                  onTaskDeleted={(taskId) => {
                    setAllTasks((prev) => prev.filter((t) => t.id !== taskId));
                    setSelectedTaskIds((prev) => { const n = new Set(prev); if (taskId) n.delete(taskId); return n; });
                  }}
                  onTaskUpdated={loadAllTasks}
                />
              )}
            </>
          )}
        </TabsContent>
      </Tabs>

      {/* Edit Task Dialog */}
      <EditTaskDialog
        task={editingTask}
        open={editDialogOpen}
        onOpenChange={setEditDialogOpen}
        onTaskUpdated={loadAllTasks}
      />
    </div>{/* end left column */}

    {/* ── RIGHT COLUMN: Atlas Intelligence Panel ───────────────────────── */}
    <div className="hidden lg:block w-[340px] xl:w-[360px] shrink-0 sticky top-4 self-start max-h-[calc(100vh-6rem)] overflow-hidden rounded-xl border bg-card p-4 shadow-sm">
      <TaskIntelPanel
        selectedTask={selectedTask}
        allTasks={visibility.visible}
        projects={projects}
        onEdit={handleTaskEdit}
        onDelete={handleTaskDeleteFromPanel}
        onStatusChange={handleStatusChangeFromPanel}
        onTaskSelect={(task) => setSelectedTask(task)}
        onDeselect={() => setSelectedTask(null)}
      />
    </div>

      {/* CSV Import Preview Dialog */}
      <Dialog open={csvModalOpen} onOpenChange={(v) => !csvImporting && setCsvModalOpen(v)}>
        <DialogContent className="sm:max-w-2xl max-h-[80vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>{t('tasks:importTasksFromCsvTitle')}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{csvRows.length === 1 ? t('tasks:csvRowsDetectedOne', { n: csvRows.length }) : t('tasks:csvRowsDetectedOther', { n: csvRows.length })}</p>
          <div className="overflow-auto flex-1 rounded border text-xs">
            <table className="w-full">
              <thead className="bg-muted sticky top-0">
                <tr>
                  {[t('common:title'), t('common:status'), t('common:priority'), t('common:dueDate'), t('common:project')].map((h) => (
                    <th key={h} className="text-left px-3 py-2 font-semibold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {csvRows.slice(0, 20).map((row, i) => (
                  <tr key={i} className="border-t">
                    <td className="px-3 py-1.5 max-w-[200px] truncate">{row['title'] || row['task'] || row['name'] || '—'}</td>
                    <td className="px-3 py-1.5">{row['status'] || 'todo'}</td>
                    <td className="px-3 py-1.5">{row['priority'] || 'medium'}</td>
                    <td className="px-3 py-1.5">{row['due date'] || row['due'] || '—'}</td>
                    <td className="px-3 py-1.5 max-w-[120px] truncate">{row['project'] || row['project name'] || '(default)'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {csvRows.length > 20 && <p className="text-xs text-muted-foreground">{t('tasks:csvShowingFirstLabel', { n: csvRows.length })}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCsvModalOpen(false)} disabled={csvImporting}>{t('common:cancel')}</Button>
            <Button onClick={handleCsvImport} disabled={csvImporting}>
              {csvImporting ? t('tasks:importingEllipsis') : (csvRows.length === 1 ? t('tasks:importTasksOne', { n: csvRows.length }) : t('tasks:importTasksOther', { n: csvRows.length }))}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

    </main>
  );
}
