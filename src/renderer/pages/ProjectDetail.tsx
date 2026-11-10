import { useEffect, useState, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '../components/ui/button';
import { Badge } from '../components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs';
import { CreateTaskDialog } from '../components/task/CreateTaskDialog';
import { EditTaskDialog } from '../components/task/EditTaskDialog';
import { TaskList } from '../components/task/TaskList';
import { EditProjectDialog } from '../components/project/EditProjectDialog';
import { EventList } from '../components/calendar/EventList';
import { CreateEventDialog } from '../components/calendar/CreateEventDialog';
import { ConfirmDialog } from '../components/ui/confirm-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '../components/ui/dropdown-menu';
import { GanttChart } from '../components/project/GanttChart';
import { RFITracker } from '../components/project/RFITracker';
import { ChangeOrderRegister } from './ChangeOrderRegister';
import { RiskRegister } from './RiskRegister';
import { SubmittalRegister } from './SubmittalRegister';
import { ContactsRegister } from './ContactsRegister';
import { ProcurementRegister } from './ProcurementRegister';
import CoordinationRegister from './CoordinationRegister';
import { TransmittalRegister } from './TransmittalRegister';
import { PhotoDocumentation } from '../components/project/PhotoDocumentation';
import { TimeTracker } from '../components/project/TimeTracker';
import { ProjectBrief } from '../components/project/ProjectBrief';
import { FinanceTracker } from '../components/project/FinanceTracker';
import { DeliverablesTracker } from '../components/project/DeliverablesTracker';
import { HandoverDialog } from '../components/project/HandoverDialog';
import { ProjectRiskNarrative } from '../components/project/ProjectRiskNarrative';
import { WeeklyStatusDialog } from '../components/project/WeeklyStatusDialog';
import { MeetingIntelligence } from '../components/project/MeetingIntelligence';
import { HandoverView } from '../components/project/HandoverView';
import { CostEstimatePanel } from '../components/cost-estimate/CostEstimatePanel';
import { FolderBrowser } from '../components/project/FolderBrowser';
import { ArtifactWorkspace } from '../components/artifacts/ArtifactWorkspace';
import { EmailRegister } from './EmailRegister';
import { useToast } from '../components/ui/toast';
import { useAtlasPanelStore } from '../store/useAtlasPanelStore';
import type { Project, Task, Note, CalendarEvent, KnowledgeBase } from '@/shared/types';
import { DATA_CHANGED_EVENT, DataChangedDetail } from '../lib/toolExecutor';
import { eventBus } from '../lib/eventBus';
import { tauriAdapter } from '../lib/tauriAdapter';
import {
  ArrowLeft,
  Calendar,
  DollarSign,
  Pencil,
  Trash2,
  FileText,
  BookOpen,
  ListTodo,
  CalendarDays,
  Plus,
  Link2,
  Unlink,
  GanttChart as GanttIcon,
  ClipboardList,
  Camera,
  Clock,
  Sparkles,
  Package,
  FileOutput,
  Brain,
  Calculator,
  FolderOpen,
  FileSignature,
  Shield,
  BrickWall,
  Loader2,
  Bookmark,
  Send,
  Bot,
  ToggleLeft,
  ToggleRight,
  Mail,
  FileCheck,
  Layers,
  Gavel,
  GitMerge,
  Users,
  Archive,
  MoreHorizontal,
  Snowflake,
  AlertTriangle,
} from 'lucide-react';
import {
  ProjectLifecycleBadge,
  ProjectLifecycleDialog,
  ProjectLifecycleMenuItems,
} from '../components/project/ProjectLifecycleActions';
import type { ProjectLifecycleAction } from '../lib/projectLifecycle';
import { lifecycleOf } from '../lib/projectLifecycle';
import { ScaffoldReviewModal } from '../components/project/ScaffoldReviewModal';
import { createAndExtractSession, listSessions, type ScaffoldSession } from '../lib/scaffoldSessionService';
import { formatDate } from '../lib/dateFormat';
import { isCompletedTask } from '../lib/taskStatus';
import { formatCurrency } from '../lib/currencyFormat';

const projectTypeLabelKeys: Record<string, string> = {
  construction: 'project:projectTypeConstruction',
  software: 'project:projectTypeSoftware',
  general: 'project:projectTypeGeneral',
  research: 'project:projectTypeResearch',
  design: 'project:projectTypeDesign',
};

const statusLabelKeys: Record<
  string,
  { labelKey: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }
> = {
  planning: { labelKey: 'project:projectStatusPlanning', variant: 'secondary' },
  active: { labelKey: 'project:projectStatusActive', variant: 'default' },
  'on-hold': { labelKey: 'project:projectStatusOnHold', variant: 'outline' },
  on_hold: { labelKey: 'project:projectStatusOnHold', variant: 'outline' },
  completed: { labelKey: 'project:projectStatusCompleted', variant: 'outline' },
  archived: { labelKey: 'project:projectStatusArchived', variant: 'outline' },
  cancelled: { labelKey: 'project:projectStatusCancelled', variant: 'destructive' },
};

export function ProjectDetail() {
  const { t } = useTranslation(['project', 'tasks', 'common']);
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const toast = useToast();
  const [activeTab, setActiveTab] = useState(() => searchParams.get('tab') || 'brief');
  const [project, setProject] = useState<Project | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [linkedKnowledgeBases, setLinkedKnowledgeBases] = useState<KnowledgeBase[]>([]);
  const [allKnowledgeBases, setAllKnowledgeBases] = useState<KnowledgeBase[]>([]);
  const [loading, setLoading] = useState(true);
  /**
   * The loading state is a FIRST-PAINT gate, not a refresh gate.
   *
   * This page reloads on every `DATA_CHANGED_EVENT`, and it used to set `loading`
   * and render a spinner instead of the whole page each time — so every Atlas
   * write unmounted the tab content and remounted it (measured: a data-change
   * event replaced the Project Pulse card's and the onboarding card's DOM nodes).
   * That is what discarded the Pulse result and the onboarding confirmation, and
   * what flashed the page on every write.
   *
   * Refreshing still fetches and still updates state — it simply stops tearing the
   * page down while it does. Navigation between projects still gets the spinner,
   * because the id it tracks changes.
   */
  const loadedIdRef = useRef<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [ganttEditTask, setGanttEditTask] = useState<Task | null>(null);
  const [ganttEditOpen, setGanttEditOpen] = useState(false);
  const [statusReportOpen, setStatusReportOpen] = useState(false);
  const [handoverOpen, setHandoverOpen] = useState(false);
  const [lifecycleAction, setLifecycleAction] = useState<ProjectLifecycleAction | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [scaffoldOpen, setScaffoldOpen] = useState(false);
  const [scaffoldSession, setScaffoldSession] = useState<ScaffoldSession | null>(null);
  const [scaffolding, setScaffolding] = useState(false);
  const [scaffoldProgress, setScaffoldProgress] = useState<string>('');
  const [resumableSession, setResumableSession] = useState<ScaffoldSession | null>(null);

  /**
   * The id the page is showing NOW. A reply for any other id is discarded:
   * navigating A → B while A's load is still in flight otherwise let A's
   * slower reply land after B's and show project A's name, tasks and
   * lifecycle under B's URL — the project-switch leakage the release review
   * was asked to look for.
   */
  const currentIdRef = useRef<string | undefined>(id);
  currentIdRef.current = id;

  const loadProjectData = useCallback(async () => {
    if (!id) return;
    const stale = () => currentIdRef.current !== id;

    try {
      setLoading(true);
      const [projectData, taskList, noteList, eventList] = await Promise.all([
        tauriAdapter.invoke<Project>('project:get', id),
        tauriAdapter.invoke<Task[]>('task:list', { projectId: id }),
        tauriAdapter.invoke<Note[]>('note:list', { projectId: id }),
        tauriAdapter.invoke<CalendarEvent[]>('event:list', { projectId: id }),
      ]);
      if (stale()) return;
      setProject(projectData || null);
      setTasks(taskList || []);
      setNotes(noteList || []);
      setEvents(eventList || []);

      // Load linked knowledge bases
      try {
        const linked = await tauriAdapter.invoke<KnowledgeBase[]>(
          'project:getLinkedKnowledgeBases',
          id
        );
        if (stale()) return;
        setLinkedKnowledgeBases(linked || []);
      } catch (e) {
        // Handler might not exist yet
        console.log('Linked knowledge bases not available:', e);
      }

      // Load all knowledge bases for linking
      const allKb = await tauriAdapter.invoke<KnowledgeBase[]>('knowledgebase:list', undefined);
      if (stale()) return;
      setAllKnowledgeBases(allKb || []);

      // Check for any unfinished scaffold sessions (user navigated away mid-run)
      if (id) {
        try {
          const sessions = await listSessions(id);
          if (stale()) return;
          const pending = sessions.find((s) => s.status === 'reviewing' || s.status === 'extracting');
          if (pending) {
            // Reconstruct synthesisResult from extractionJson so the modal can render it
            if (pending.status === 'reviewing' && pending.extractionJson && pending.extractionJson !== '{}') {
              try {
                const synthesis = JSON.parse(pending.extractionJson);
                pending.synthesisResult = { synthesis, projectId: id, projectName: '', perDocExtractions: [], processingTimeMs: 0 };
              } catch {
                // extractionJson malformed — modal will fall back to pendingItems
              }
            }
            setResumableSession(pending);
          } else {
            setResumableSession(null);
          }
        } catch {
          // Non-critical
        }
      }
    } catch (error) {
      console.error('Failed to load project data:', error);
    } finally {
      // A stale reply must not mark the NEW project's first paint as done.
      if (!stale()) {
        loadedIdRef.current = id ?? null;
        setLoading(false);
      }
    }
  }, [id]);

  // Handle data change events from AI tool execution
  const handleDataChange = useCallback(
    (event: CustomEvent<DataChangedDetail>) => {
      console.log('[ProjectDetail] Data changed, refreshing...', event.detail);
      loadProjectData();
    },
    [loadProjectData]
  );

  // Sync active tab whenever the ?tab= URL param changes (e.g. from alert navigation)
  useEffect(() => {
    const tabFromUrl = searchParams.get('tab');
    if (tabFromUrl) setActiveTab(tabFromUrl);
  }, [searchParams]);

  useEffect(() => {
    loadProjectData();

    // Emit project:viewed event for context prefetching
    if (id) {
      eventBus.emit('project:viewed', { projectId: id }, id);
    }

    // Listen for data changes from AI tool execution
    window.addEventListener(DATA_CHANGED_EVENT, handleDataChange as EventListener);

    return () => {
      window.removeEventListener(DATA_CHANGED_EVENT, handleDataChange as EventListener);
    };
  }, [id, loadProjectData, handleDataChange]);

  // Poll SQLite every 5s while a scaffold session is still extracting.
  // Handles the case where the user navigated away and came back — the async
  // Promise is still running in the background and will eventually update the
  // session to 'reviewing'. Without polling the banner would stay stuck on
  // "still running" forever.
  useEffect(() => {
    if (!resumableSession || resumableSession.status !== 'extracting' || !id) return;

    const interval = setInterval(async () => {
      try {
        const sessions = await listSessions(id);
        const updated = sessions.find((s) => s.id === resumableSession.id);
        if (!updated) { clearInterval(interval); return; }

        if (updated.status === 'reviewing') {
          if (updated.extractionJson && updated.extractionJson !== '{}') {
            try {
              const synthesis = JSON.parse(updated.extractionJson);
              updated.synthesisResult = { synthesis, projectId: id, projectName: '', perDocExtractions: [], processingTimeMs: 0 };
            } catch { /* fall back to pendingItems */ }
          }
          setResumableSession(updated);
          clearInterval(interval);
        } else if (updated.status === 'discarded') {
          setResumableSession(null);
          clearInterval(interval);
        }
      } catch { /* non-critical */ }
    }, 5000);

    return () => clearInterval(interval);
  }, [resumableSession?.id, resumableSession?.status, id]);

  const handleDelete = async () => {
    if (!project) return;
    setDeleting(true);
    try {
      // project:delete returns the real rows-affected count (Stage 1I) —
      // a stale/already-gone project must not be reported as deleted, and
      // must not navigate away as if this page's own delete had worked.
      const rowsDeleted = (await tauriAdapter.invoke<number>('project:delete', project.id)) ?? 0;
      if (rowsDeleted === 0) {
        toast.error(t('project:deleteFailedTitle'), t('project:deleteProjectFailedDetail'));
        return;
      }
      toast.success(t('project:projectDeleted'), t('project:pdProjectDeletedDetail'));
      navigate('/projects');
    } catch (error) {
      console.error('Failed to delete project:', error);
      toast.error(t('project:deleteFailedTitle'), t('project:deleteProjectFailedDetail'));
    } finally {
      setDeleting(false);
    }
  };

  const handleAutopilotToggle = async () => {
    if (!project) return;
    const current = (project.metadata as Record<string, unknown>)?.autopilot === true;
    const newMeta = { ...(project.metadata as Record<string, unknown> ?? {}), autopilot: !current };
    try {
      await tauriAdapter.invoke('project:update', { id: project.id, data: { metadata: newMeta } });
      setProject({ ...project, metadata: newMeta } as Project);
      toast.success(!current ? t('project:pdAutopilotAutonomousToastTitle') : t('project:pdAutopilotSupervisedToastTitle'), !current ? t('project:pdAutopilotAutonomousDetail') : t('project:pdAutopilotSupervisedDetail'));
    } catch {
      toast.error(t('project:pdUpdateFailedToast'), t('project:pdAutopilotSaveFailedDetail'));
    }
  };

  // Scaffold project from linked documents
  const handleScaffoldProject = async () => {
    if (!id || !project) return;
    setScaffolding(true);
    setScaffoldProgress(t('project:pdScaffoldStartingEllipsis'));
    try {
      const templateId = project.type === 'construction' ? 'standard-construction' : undefined;
      const session = await createAndExtractSession(
        id,
        project.name,
        { templateId, projectType: project.type, surface: 'interactive' },
        (msg) => setScaffoldProgress(msg)
      );

      if (session.status === 'discarded') {
        toast.error(t('project:pdScaffoldFailedToast'), session.error || t('project:pdScaffoldExtractFailedDetail'));
        return;
      }

      const itemCount = session.synthesisResult?.synthesis?.allItems?.length ?? session.pendingItems?.length ?? 0;
      if (itemCount === 0) {
        toast.error(t('project:pdScaffoldNoItemsToast'), t('project:pdScaffoldNoItemsDetail'));
        return;
      }

      setResumableSession(null);
      setScaffoldSession(session);
      setScaffoldOpen(true);
    } catch (error) {
      console.error('Failed to scaffold project:', error);
      toast.error(t('project:pdScaffoldFailedToast'), t('project:pdScaffoldExtractFailedDetail2'));
    } finally {
      setScaffolding(false);
      setScaffoldProgress('');
    }
  };

  const handleSaveAsTemplate = async () => {
    if (!id || !project) return;
    try {
      const { createTemplateFromProject } = await import('../lib/projectTemplateEngine');
      // Map project.type to template engine's ProjectType ('software' → 'software-waterfall')
      const typeMap: Record<string, string> = {
        software: 'software-waterfall',
        construction: 'construction',
        'software-waterfall': 'software-waterfall',
        'software-agile': 'software-agile',
        research: 'research',
        general: 'general',
      };
      const templateType = typeMap[project.type] || 'general';
      const template = await createTemplateFromProject(id, project.name, templateType as any);
      if (template) {
        toast.success(t('project:pdTemplateSavedToast'), t('project:pdTemplateSavedDetail', { name: template.name, tasks: template.defaultTasks.length, phases: template.phases.length }));
      } else {
        toast.warning(t('project:pdNoTasksFoundToast'), t('project:pdNoTasksFoundDetail'));
      }
    } catch (error) {
      console.error('Failed to save as template:', error);
      toast.error(t('project:pdSaveTemplateFailedToast'));
    }
  };

  const handleLinkKnowledgeBase = async (kbId: string) => {
    if (!id) return;
    try {
      await tauriAdapter.invoke<any>('project:linkKnowledgeBase', {
        projectId: id,
        knowledgeBaseId: kbId,
      });
      loadProjectData();
    } catch (error) {
      console.error('Failed to link knowledge base:', error);
    }
  };

  const handleUnlinkKnowledgeBase = async (kbId: string) => {
    if (!id) return;
    try {
      await tauriAdapter.invoke<any>('project:unlinkKnowledgeBase', {
        projectId: id,
        knowledgeBaseId: kbId,
      });
      loadProjectData();
    } catch (error) {
      console.error('Failed to unlink knowledge base:', error);
    }
  };

  const showBlockingLoading = loading && loadedIdRef.current !== (id ?? null);

  if (showBlockingLoading) {
    return (
      <div className="flex items-center justify-center p-12">
        <p className="text-muted-foreground">{t('project:pdLoadingProject')}</p>
      </div>
    );
  }

  if (!project) {
    return (
      <div className="text-center p-12">
        <p className="text-muted-foreground mb-4">{t('project:pdProjectNotFound')}</p>
        <Button onClick={() => navigate('/projects')}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          {t('project:pdBackToProjects')}
        </Button>
      </div>
    );
  }

  const statusInfo = statusLabelKeys[project.status] || {
    labelKey: '',
    variant: 'outline' as const,
  };
  const linkedKbIds = new Set(linkedKnowledgeBases.map((kb) => kb.id));
  const unlinkedKnowledgeBases = allKnowledgeBases.filter((kb) => !linkedKbIds.has(kb.id));

  // Task stats
  const taskStats = {
    total: tasks.length,
    todo: tasks.filter((t) => t.status === 'todo').length,
    inProgress: tasks.filter((t) => t.status === 'in-progress').length,
    done: tasks.filter((t) => isCompletedTask(t)).length,
  };

  return (
    <div data-testid="project-page">
      <div className="mb-6">
        <div className="flex items-center justify-between mb-4">
          <Button variant="ghost" onClick={() => navigate('/projects')}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            {t('project:pdBackToProjects')}
          </Button>
          <div className="flex gap-2 items-center">
            {/* Autopilot toggle */}
            {(() => {
              const autopilotOn = (project.metadata as Record<string, unknown>)?.autopilot === true;
              return (
                <button
                  onClick={handleAutopilotToggle}
                  title={autopilotOn ? t('project:pdAutopilotAutonomousTooltip') : t('project:pdAutopilotSupervisedTooltip')}
                  className="flex items-center gap-1.5 px-2 py-1 rounded-md border border-white/10 text-xs text-white/60 hover:text-white/85 hover:border-white/25 transition-colors"
                >
                  <Bot className="w-3.5 h-3.5" />
                  {autopilotOn
                    ? <><ToggleRight className="w-4 h-4 text-emerald-400" /><span className="text-emerald-400">{t('project:pdAutonomousLabel')}</span></>
                    : <><ToggleLeft className="w-4 h-4" /><span>{t('project:pdSupervisedLabel')}</span></>
                  }
                </button>
              );
            })()}
            <Button variant="outline" size="sm" onClick={() => setEditOpen(true)}>
              <Pencil className="mr-2 h-4 w-4" />
              {t('common:edit')}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setStatusReportOpen(true)}>
              <FileText className="mr-2 h-4 w-4" />
              {t('project:pdStatusUpdateButton')}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setHandoverOpen(true)}>
              <FileOutput className="mr-2 h-4 w-4" />
              {t('project:pdHandOverButton')}
            </Button>
            {/* Freeze / Close / Reactivate / Reopen. A dropdown rather than
                four buttons: these are rare, consequential and mutually
                exclusive per state, and each one opens a confirmation that
                spells out the Atlas consequence before it happens. */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" data-testid="project-lifecycle-menu">
                  <MoreHorizontal className="mr-2 h-4 w-4" />
                  {t('project:pdLifecycleButton')}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <ProjectLifecycleMenuItems project={project} onSelect={setLifecycleAction} />
              </DropdownMenuContent>
            </DropdownMenu>
            {/* A sibling of the menu, never inside it: a closed menu unmounts
                its content, which is how the confirmation used to vanish. */}
            <ProjectLifecycleDialog
              project={project}
              action={lifecycleAction}
              onOpenChange={(open) => !open && setLifecycleAction(null)}
              onChanged={(updated) => {
                setProject(updated);
                void loadProjectData();
              }}
            />
            <Button
              variant="outline"
              size="sm"
              className="text-destructive"
              onClick={() => setDeleteOpen(true)}
            >
              <Trash2 className="mr-2 h-4 w-4" />
              {t('common:delete')}
            </Button>
          </div>
        </div>

        <div
          className="p-6 rounded-lg border-l-4 bg-card"
          style={{ borderLeftColor: project.color || '#6366f1' }}
        >
          <div className="flex items-start justify-between mb-4">
            <div>
              <h1 className="text-3xl font-bold mb-2">{project.name}</h1>
              <div className="flex gap-2 mb-3">
                <Badge variant="secondary">{projectTypeLabelKeys[project.type] ? t(projectTypeLabelKeys[project.type]) : project.type}</Badge>
                <Badge variant={statusInfo.variant}>{statusInfo.labelKey ? t(statusInfo.labelKey) : project.status}</Badge>
                <ProjectLifecycleBadge project={project} />
              </div>
              {project.description && (
                <p className="text-muted-foreground">{project.description}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-6 text-sm text-muted-foreground">
            {project.budget && (
              <div className="flex items-center gap-2">
                <DollarSign className="h-4 w-4" />
                <span>{t('project:pdBudgetLabel', { amount: formatCurrency(project.budget) })}</span>
              </div>
            )}
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4" />
              <span>{t('project:pdCreatedLabel', { date: formatDate(project.createdAt) })}</span>
            </div>
          </div>

          {/* The Atlas consequence, stated where the state is visible rather
              than only in the dialog that set it. A PM returning to a frozen
              project a week later must not have to infer why Atlas is quiet. */}
          {lifecycleOf(project) !== 'active' && (
            <div
              role="status"
              data-testid="project-lifecycle-banner"
              className="mt-4 flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs leading-relaxed"
            >
              {lifecycleOf(project) === 'frozen' ? (
                <Snowflake className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
              ) : lifecycleOf(project) === 'unknown' ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
              ) : (
                <Archive className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
              )}
              <span className="flex-1">
                {lifecycleOf(project) === 'frozen'
                  ? t('project:lifecycleFrozenBanner')
                  : lifecycleOf(project) === 'unknown'
                    ? t('project:lifecycleUnknownBanner')
                    : t('project:lifecycleClosedBanner')}
              </span>
              {/* The way back, where the state is stated — not only in the
                  Lifecycle menu. Opens the SAME confirmation (and audit note)
                  as the menu; a closed project can always be reopened. */}
              <Button
                variant="outline"
                size="sm"
                className="h-7 shrink-0 text-xs"
                data-testid="project-lifecycle-banner-action"
                onClick={() => setLifecycleAction(lifecycleOf(project) === 'frozen' ? 'reactivate' : 'reopen')}
              >
                {lifecycleOf(project) === 'frozen' ? t('project:reactivateProject') : t('project:reopenProject')}
              </Button>
            </div>
          )}

          {/* Quick Stats */}
          <div className="grid grid-cols-4 gap-4 mt-6">
            <div className="text-center p-3 bg-muted rounded-lg">
              <div className="text-2xl font-bold">{taskStats.total}</div>
              <div className="text-xs text-muted-foreground">{t('project:pdTotalTasksLabel')}</div>
            </div>
            <div className="text-center p-3 bg-muted rounded-lg">
              <div className="text-2xl font-bold text-yellow-600">{taskStats.inProgress}</div>
              <div className="text-xs text-muted-foreground">{t('tasks:statusInProgressOption')}</div>
            </div>
            <div className="text-center p-3 bg-muted rounded-lg">
              <div className="text-2xl font-bold text-green-600">{taskStats.done}</div>
              <div className="text-xs text-muted-foreground">{t('project:pdCompletedLabel')}</div>
            </div>
            <div className="text-center p-3 bg-muted rounded-lg">
              <div className="text-2xl font-bold">{notes.length}</div>
              <div className="text-xs text-muted-foreground">{t('project:pdNotesLabel')}</div>
            </div>
          </div>
        </div>
      </div>

      {/* Atlas Risk Assessment — collapsible, on-demand */}
      <ProjectRiskNarrative
        projectId={id || ''}
        projectName={project.name}
      />

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList className="flex-wrap h-auto gap-1">
          <TabsTrigger value="brief" className="gap-2">
            <Sparkles className="h-4 w-4" />
            {t('project:pdTabBrief')}
          </TabsTrigger>
          <TabsTrigger value="tasks" className="gap-2">
            <ListTodo className="h-4 w-4" />
            {t('project:pdTabTasksCount', { n: tasks.length })}
          </TabsTrigger>
          <TabsTrigger value="gantt" className="gap-2">
            <GanttIcon className="h-4 w-4" />
            {t('project:pdTabGantt')}
          </TabsTrigger>
          <TabsTrigger value="rfi" className="gap-2">
            <ClipboardList className="h-4 w-4" />
            {t('project:pdTabRfi')}
          </TabsTrigger>
          <TabsTrigger value="transmittals" className="gap-2">
            <Send className="h-4 w-4" />
            {t('project:pdTabTransmittals')}
          </TabsTrigger>
<TabsTrigger value="photos" className="gap-2">
             <Camera className="h-4 w-4" />
             {t('project:pdTabPhotos')}
           </TabsTrigger>
           <TabsTrigger value="folder" className="gap-2">
             <FolderOpen className="h-4 w-4" />
             {t('project:pdTabFolder')}
           </TabsTrigger>
          <TabsTrigger value="time" className="gap-2">
            <Clock className="h-4 w-4" />
            {t('project:pdTabTime')}
          </TabsTrigger>
          <TabsTrigger value="notes" className="gap-2">
            <FileText className="h-4 w-4" />
            {t('project:pdTabNotesCount', { n: notes.length })}
          </TabsTrigger>
          <TabsTrigger value="events" className="gap-2">
            <CalendarDays className="h-4 w-4" />
            {t('project:pdTabEventsCount', { n: events.length })}
          </TabsTrigger>
          <TabsTrigger value="work-products" className="gap-2">
            <Layers className="h-4 w-4" />
            {t('project:pdTabWorkProducts')}
          </TabsTrigger>
          <TabsTrigger value="knowledge" className="gap-2">
            <BookOpen className="h-4 w-4" />
            {t('project:pdTabKnowledgeCount', { n: linkedKnowledgeBases.length })}
          </TabsTrigger>
          <TabsTrigger value="finance" className="gap-2">
            <DollarSign className="h-4 w-4" />
            {t('project:pdTabFinance')}
          </TabsTrigger>
          <TabsTrigger value="deliverables" className="gap-2">
            <Package className="h-4 w-4" />
            {t('project:pdTabDeliverables')}
          </TabsTrigger>
          <TabsTrigger value="meetings" className="gap-2">
            <Brain className="h-4 w-4" />
            {t('project:pdTabMeetings')}
          </TabsTrigger>
          <TabsTrigger value="handover" className="gap-2">
            <FileOutput className="h-4 w-4" />
            {t('project:pdTabHandOver')}
          </TabsTrigger>
          <TabsTrigger value="costs" className="gap-2">
            <Calculator className="h-4 w-4" />
            {t('project:pdTabCosts')}
          </TabsTrigger>
          <TabsTrigger value="change-orders" className="gap-2">
            <FileSignature className="h-4 w-4" />
            {t('project:pdTabChangeOrders')}
          </TabsTrigger>
           <TabsTrigger value="risks" className="gap-2">
             <Shield className="h-4 w-4" />
             {t('project:pdTabRisks')}
           </TabsTrigger>
          <TabsTrigger value="submittals" className="gap-2">
            <FileCheck className="h-4 w-4" />
            {t('project:pdTabSubmittals')}
          </TabsTrigger>
          <TabsTrigger value="contacts" className="gap-2">
            <Users className="h-4 w-4" />
            {t('project:pdTabContacts')}
          </TabsTrigger>
          <TabsTrigger value="procurement" className="gap-2">
            <Gavel className="h-4 w-4" />
            {t('project:pdTabProcurement')}
          </TabsTrigger>
          <TabsTrigger value="coordination" className="gap-2">
            <GitMerge className="h-4 w-4" />
            Samræming
          </TabsTrigger>
          <TabsTrigger value="emails" className="gap-2">
            <Mail className="h-4 w-4" />
            {t('project:pdTabEmails')}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="brief" className="space-y-4">
          <ProjectBrief projectId={project.id} projectName={project.name} project={project} onTabChange={setActiveTab} />
        </TabsContent>

        <TabsContent value="tasks" className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-semibold">{t('project:pdTasksTitle')}</h2>
              <p className="text-sm text-muted-foreground">
                {t('project:pdTasksCompletedSubtitle', { done: taskStats.done, total: taskStats.total })}
              </p>
            </div>
            <CreateTaskDialog projectId={id!} onTaskCreated={loadProjectData} />
          </div>
          <TaskList
            tasks={tasks}
            onTaskUpdated={loadProjectData}
            onTaskDeleted={(taskId) => {
              // Optimistically remove the deleted task from local state
              setTasks((prev) => prev.filter((t) => t.id !== taskId));
            }}
          />
        </TabsContent>

        <TabsContent value="gantt" className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-semibold">{t('project:pdGanttTitle')}</h2>
              <p className="text-sm text-muted-foreground">{t('project:pdGanttSubtitle')}</p>
            </div>
            <CreateTaskDialog
              projectId={id}
              onTaskCreated={loadProjectData}
              availableTasks={tasks}
              trigger={
                <Button size="sm" className="gap-2">
                  <Plus className="h-4 w-4" />
                  {t('project:pdNewTaskButton')}
                </Button>
              }
            />
          </div>
          {tasks.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center text-muted-foreground">
                {t('project:pdNoTasksForGantt')}
              </CardContent>
            </Card>
          ) : (
            <GanttChart
              tasks={tasks}
              projectId={id}
              projectName={project.name}
              onTaskClick={(task) => {
                setGanttEditTask(task);
                setGanttEditOpen(true);
              }}
              onTaskUpdate={async (taskId, startDate, dueDate) => {
                try {
                  await tauriAdapter.invoke('task:update', { id: taskId, data: { startDate, dueDate } });
                  await loadProjectData();
                } catch (err) {
                  // A drag that did not save must SAY so — the bar springs back
                  // on reload and, with only a console line, nothing explained
                  // why. (The write itself now accepts the ISO dates the Gantt
                  // sends; this is the honest failure path for anything else.)
                  console.error('[Gantt] reschedule failed:', err);
                  toast.error(t('project:ganttRescheduleFailedTitle'), String(err));
                }
              }}
              onRefresh={loadProjectData}
            />
          )}
        </TabsContent>

        <TabsContent value="rfi" className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-semibold">{t('project:pdRfiTrackerTitle')}</h2>
              <p className="text-sm text-muted-foreground">{t('project:pdRfiTrackerSubtitle')}</p>
            </div>
          </div>
          <RFITracker project={project} />
        </TabsContent>

<TabsContent value="photos" className="space-y-4">
           <div className="flex items-center justify-between">
             <div>
               <h2 className="text-xl font-semibold">{t('project:pdPhotoDocTitle')}</h2>
               <p className="text-sm text-muted-foreground">
                 {t('project:pdPhotoDocSubtitle')}
               </p>
             </div>
           </div>
           <PhotoDocumentation project={project} />
         </TabsContent>

         <TabsContent value="folder" className="space-y-4">
           <div>
             <h2 className="text-xl font-semibold mb-2">{t('project:pdProjectFolderTitle')}</h2>
             <p className="text-sm text-muted-foreground mb-4">
               {t('project:pdProjectFolderSubtitle')}
             </p>
           </div>
           <FolderBrowser projectId={id!} />
         </TabsContent>

        <TabsContent value="time" className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-semibold">{t('project:pdTimeTrackingTitle')}</h2>
              <p className="text-sm text-muted-foreground">{t('project:pdTimeTrackingSubtitle')}</p>
            </div>
          </div>
          <TimeTracker
            projectId={project.id}
            hourlyRate={project.budget ? project.budget / 1000 : undefined}
          />
        </TabsContent>

        <TabsContent value="notes" className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-semibold">{t('project:pdNotesLabel')}</h2>
              <p className="text-sm text-muted-foreground">{t('project:pdNotesSubtitle')}</p>
            </div>
            <Button onClick={() => navigate('/notes')}>
              <Plus className="mr-2 h-4 w-4" />
              {t('project:pdNewNoteButton')}
            </Button>
          </div>
          {notes.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center text-muted-foreground">
                {t('project:pdNoNotesLinked')}
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {notes.map((note) => (
                <Card
                  key={note.id}
                  className="cursor-pointer hover:shadow-md transition-shadow"
                  onClick={() => navigate('/notes')}
                >
                  <CardHeader className="pb-2">
                    <CardTitle className="text-lg">{note.title}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm text-muted-foreground line-clamp-2">
                      {note.plainText || t('project:pdNoPreviewAvailable')}
                    </p>
                    <p className="text-xs text-muted-foreground mt-2">
                      {t('project:pdUpdatedLabel', { date: formatDate(note.updatedAt) })}
                    </p>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="work-products" className="space-y-4">
          {/* Project-owned work products. A saved report is owned by its
              PROJECT, not by a Notebook, so this is the surface that finds and
              reopens it when no notebook is linked. */}
          <div className="flex h-[70vh] min-h-[520px] flex-col overflow-hidden rounded-md border">
            <ArtifactWorkspace projectId={project.id} />
          </div>
        </TabsContent>

        <TabsContent value="events" className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-semibold">{t('project:pdEventsTitle')}</h2>
              <p className="text-sm text-muted-foreground">{t('project:pdEventsSubtitle')}</p>
            </div>
            <div className="flex gap-2">
              <CreateEventDialog
                projectId={id}
                onEventCreated={loadProjectData}
                trigger={
                  <Button size="sm">
                    <Plus className="mr-2 h-4 w-4" />
                    {t('project:pdNewEventButton')}
                  </Button>
                }
              />
              <Button variant="outline" size="sm" onClick={() => navigate('/calendar')}>
                <CalendarDays className="mr-2 h-4 w-4" />
                {t('project:pdCalendarViewButton')}
              </Button>
            </div>
          </div>

          <EventList
            events={events}
            onEventUpdated={loadProjectData}
            onEventDeleted={loadProjectData}
          />
        </TabsContent>

        <TabsContent value="knowledge" className="space-y-4">
          {/* Resume banner — shown when a scaffold session was left incomplete */}
          {resumableSession && (
            <div className="flex items-center justify-between rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3">
              <div className="flex items-center gap-2 text-sm text-amber-300">
                {resumableSession.status === 'extracting' ? (
                  <><Loader2 className="h-4 w-4 animate-spin" /><span>{t('project:pdScaffoldStillRunning')}</span></>
                ) : (
                  <><BrickWall className="h-4 w-4" /><span>{t('project:pdScaffoldReadyToApply', { n: resumableSession.pendingItems?.length ?? 0 })}</span></>
                )}
              </div>
              {resumableSession.status === 'reviewing' && (
                <Button
                  size="sm"
                  variant="outline"
                  className="border-amber-500/50 text-amber-300 hover:bg-amber-500/20"
                  onClick={() => {
                    setScaffoldSession(resumableSession);
                    setScaffoldOpen(true);
                  }}
                >
                  {t('project:pdResumeReviewButton')}
                </Button>
              )}
            </div>
          )}
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-semibold">{t('project:pdKnowledgeBasesTitle')}</h2>
              <p className="text-sm text-muted-foreground">
                {t('project:pdKnowledgeBasesSubtitle')}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {linkedKnowledgeBases.length > 0 && (
                <div className="flex flex-col items-end gap-1">
                  <Button
                    variant="outline"
                    onClick={handleScaffoldProject}
                    disabled={scaffolding}
                  >
                    {scaffolding ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <BrickWall className="mr-2 h-4 w-4" />
                    )}
                    {scaffolding ? t('project:pdExtractingEllipsis') : t('project:pdScaffoldProjectButton')}
                  </Button>
                  {scaffolding && scaffoldProgress && (
                    <p className="text-xs text-muted-foreground max-w-xs text-right truncate" title={scaffoldProgress}>
                      {scaffoldProgress}
                    </p>
                  )}
                </div>
              )}
              <Button
                variant="ghost"
                size="sm"
                onClick={handleSaveAsTemplate}
                className="text-xs gap-1.5"
                title={t('project:pdSaveAsTemplateTooltip')}
              >
                <Bookmark className="h-3.5 w-3.5" />
                {t('project:pdSaveAsTemplateButton')}
              </Button>
              <Button onClick={() => navigate('/notebook')}>
                <Plus className="mr-2 h-4 w-4" />
                {t('project:pdGoToNotebookButton')}
              </Button>
            </div>
          </div>

          {/* Linked Knowledge Bases */}
          {linkedKnowledgeBases.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-sm font-medium">{t('project:pdLinkedLibrariesTitle')}</h3>
              <div className="grid gap-3 md:grid-cols-2">
                {linkedKnowledgeBases.map((kb) => (
                  <Card key={kb.id}>
                    <CardContent className="p-4 flex items-center justify-between">
                      <div>
                        <h4 className="font-medium">{kb.name}</h4>
                        <p className="text-sm text-muted-foreground">
                          {kb.documentCount === 1 ? t('project:pdDocumentCountOne', { n: kb.documentCount }) : t('project:pdDocumentCountOther', { n: kb.documentCount })}
                        </p>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleUnlinkKnowledgeBase(kb.id)}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Unlink className="h-4 w-4" />
                      </Button>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </div>
          )}

          {/* Available Knowledge Bases to Link */}
          {unlinkedKnowledgeBases.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-sm font-medium text-muted-foreground">{t('project:pdAvailableLibrariesTitle')}</h3>
              <div className="grid gap-3 md:grid-cols-2">
                {unlinkedKnowledgeBases.map((kb) => (
                  <Card key={kb.id} className="border-dashed">
                    <CardContent className="p-4 flex items-center justify-between">
                      <div>
                        <h4 className="font-medium text-muted-foreground">{kb.name}</h4>
                        <p className="text-sm text-muted-foreground">
                          {kb.documentCount === 1 ? t('project:pdDocumentCountOne', { n: kb.documentCount }) : t('project:pdDocumentCountOther', { n: kb.documentCount })}
                        </p>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleLinkKnowledgeBase(kb.id)}
                      >
                        <Link2 className="h-4 w-4 mr-1" />
                        {t('project:pdLinkButton')}
                      </Button>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </div>
          )}

          {linkedKnowledgeBases.length === 0 && unlinkedKnowledgeBases.length === 0 && (
            <Card>
              <CardContent className="p-8 text-center text-muted-foreground">
                {t('project:pdNoKnowledgeBasesAvailable')}
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="finance" className="space-y-4">
          <FinanceTracker projectId={project.id} projectName={project.name} />
        </TabsContent>

        <TabsContent value="deliverables" className="space-y-4">
          <DeliverablesTracker projectId={project.id} projectName={project.name} />
        </TabsContent>

        <TabsContent value="meetings" className="space-y-4">
          {/* The SAME global Atlas, with this project's meeting context. It
              pre-fills the composer and sends nothing on its own. */}
          <div className="flex justify-end">
            <Button
              variant="outline"
              size="sm"
              className="gap-2"
              data-testid="project-ask-atlas-meetings"
              onClick={() =>
                useAtlasPanelStore
                  .getState()
                  .openPanel(t('project:pdAskAtlasMeetingsPrefill', { project: project.name }))
              }
            >
              <Sparkles className="h-4 w-4" />
              {t('project:pdAskAtlasMeetings')}
            </Button>
          </div>
          <MeetingIntelligence projectId={project.id} projectName={project.name} projectNr={(project as any).projectNr || ''} />
        </TabsContent>

        <TabsContent value="handover" className="space-y-4">
          <HandoverView project={project} />
        </TabsContent>

        <TabsContent value="costs" className="space-y-4">
          <CostEstimatePanel projectId={project.id} projectName={project.name} />
        </TabsContent>

        <TabsContent value="change-orders" className="space-y-4">
          <ChangeOrderRegister projectId={project.id} />
        </TabsContent>

        <TabsContent value="risks" className="space-y-4">
          <RiskRegister projectId={project.id} />
        </TabsContent>

        <TabsContent value="submittals" className="space-y-4">
          <SubmittalRegister projectId={project.id} />
        </TabsContent>

        <TabsContent value="contacts" className="space-y-4">
          <ContactsRegister projectId={project.id} />
        </TabsContent>

        <TabsContent value="procurement" className="space-y-4">
          <ProcurementRegister projectId={project.id} />
        </TabsContent>

        <TabsContent value="coordination" className="space-y-4">
          <CoordinationRegister fixedProjectId={project.id} />
        </TabsContent>

        <TabsContent value="transmittals" className="space-y-4">
          <TransmittalRegister projectId={project.id} />
        </TabsContent>

        <TabsContent value="emails" className="space-y-4">
          <EmailRegister lockedProjectId={project.id} />
        </TabsContent>
      </Tabs>

      <EditProjectDialog
        project={project}
        open={editOpen}
        onOpenChange={setEditOpen}
        onProjectUpdated={loadProjectData}
      />

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={t('project:pdDeleteProjectTitle')}
        description={t('project:pdDeleteProjectConfirmDescription', { name: project.name })}
        confirmText={t('common:delete')}
        variant="destructive"
        onConfirm={handleDelete}
        loading={deleting}
      />

      <HandoverDialog
        isOpen={handoverOpen}
        onClose={() => setHandoverOpen(false)}
        projectId={id || ''}
        projectName={project.name}
      />

      {/* Weekly Status Report dialog */}
      <WeeklyStatusDialog
        open={statusReportOpen}
        onOpenChange={setStatusReportOpen}
        onOpenWorkProducts={() => {
          setStatusReportOpen(false);
          setActiveTab('work-products');
        }}
        projectId={id || ''}
        projectName={project.name}
      />

      {/* Gantt task edit — opens when a bar is clicked in the Gantt tab */}
      <EditTaskDialog
        task={ganttEditTask}
        open={ganttEditOpen}
        onOpenChange={(open) => {
          setGanttEditOpen(open);
          if (!open) setGanttEditTask(null);
        }}
        onTaskUpdated={loadProjectData}
        availableTasks={tasks}
      />

      <ScaffoldReviewModal
        open={scaffoldOpen}
        onOpenChange={(open) => {
          setScaffoldOpen(open);
          if (!open) setResumableSession(null);
        }}
        session={scaffoldSession}
        projectName={project.name}
        onApplied={() => {
          loadProjectData();
          setScaffoldOpen(false);
          setResumableSession(null);
        }}
      />
    </div>
  );
}
