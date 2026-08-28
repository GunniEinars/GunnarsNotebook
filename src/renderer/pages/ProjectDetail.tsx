import { useEffect, useState, useCallback } from 'react';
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
import { EmailRegister } from './EmailRegister';
import { useToast } from '../components/ui/toast';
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
  Gavel,
  GitMerge,
  Users,
} from 'lucide-react';
import { ScaffoldReviewModal } from '../components/project/ScaffoldReviewModal';
import { createAndExtractSession, listSessions, type ScaffoldSession } from '../lib/scaffoldSessionService';
import { formatDate } from '../lib/dateFormat';
import { isCompletedTask } from '../lib/taskStatus';
import { formatCurrency } from '../lib/currencyFormat';

const projectTypeLabels: Record<string, string> = {
  construction: '🏗️ Construction',
  software: '💻 Software',
  general: '📋 General',
  research: '🔬 Research',
  design: '🎨 Design',
};

const statusLabels: Record<
  string,
  { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }
> = {
  planning: { label: 'Planning', variant: 'secondary' },
  active: { label: 'Active', variant: 'default' },
  'on-hold': { label: 'On Hold', variant: 'outline' },
  on_hold: { label: 'On Hold', variant: 'outline' },
  completed: { label: 'Completed', variant: 'outline' },
  archived: { label: 'Archived', variant: 'outline' },
  cancelled: { label: 'Cancelled', variant: 'destructive' },
};

export function ProjectDetail() {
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
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [ganttEditTask, setGanttEditTask] = useState<Task | null>(null);
  const [ganttEditOpen, setGanttEditOpen] = useState(false);
  const [statusReportOpen, setStatusReportOpen] = useState(false);
  const [handoverOpen, setHandoverOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [scaffoldOpen, setScaffoldOpen] = useState(false);
  const [scaffoldSession, setScaffoldSession] = useState<ScaffoldSession | null>(null);
  const [scaffolding, setScaffolding] = useState(false);
  const [scaffoldProgress, setScaffoldProgress] = useState<string>('');
  const [resumableSession, setResumableSession] = useState<ScaffoldSession | null>(null);

  const loadProjectData = useCallback(async () => {
    if (!id) return;

    try {
      setLoading(true);
      const [projectData, taskList, noteList, eventList] = await Promise.all([
        tauriAdapter.invoke<Project>('project:get', id),
        tauriAdapter.invoke<Task[]>('task:list', { projectId: id }),
        tauriAdapter.invoke<Note[]>('note:list', { projectId: id }),
        tauriAdapter.invoke<CalendarEvent[]>('event:list', { projectId: id }),
      ]);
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
        setLinkedKnowledgeBases(linked || []);
      } catch (e) {
        // Handler might not exist yet
        console.log('Linked knowledge bases not available:', e);
      }

      // Load all knowledge bases for linking
      const allKb = await tauriAdapter.invoke<KnowledgeBase[]>('knowledgebase:list', undefined);
      setAllKnowledgeBases(allKb || []);

      // Check for any unfinished scaffold sessions (user navigated away mid-run)
      if (id) {
        try {
          const sessions = await listSessions(id);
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
      setLoading(false);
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
      await tauriAdapter.invoke<any>('project:delete', project.id);
      toast.success('Project deleted', 'The project has been removed');
      navigate('/projects');
    } catch (error) {
      console.error('Failed to delete project:', error);
      toast.error('Delete failed', 'Could not delete project');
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
      toast.success(!current ? 'Atlas: Autonomous mode' : 'Atlas: Supervised mode', !current ? 'Atlas will act on this project without asking for approval.' : 'Atlas will ask for your approval before creating items on this project.');
    } catch {
      toast.error('Update failed', 'Could not save autopilot setting');
    }
  };

  // Scaffold project from linked documents
  const handleScaffoldProject = async () => {
    if (!id || !project) return;
    setScaffolding(true);
    setScaffoldProgress('Starting…');
    try {
      const templateId = project.type === 'construction' ? 'standard-construction' : undefined;
      const session = await createAndExtractSession(
        id,
        project.name,
        { templateId, projectType: project.type },
        (msg) => setScaffoldProgress(msg)
      );

      if (session.status === 'discarded') {
        toast.error('Scaffold failed', session.error || 'Could not extract project structure');
        return;
      }

      const itemCount = session.synthesisResult?.synthesis?.allItems?.length ?? session.pendingItems?.length ?? 0;
      if (itemCount === 0) {
        toast.error('Scaffold produced no items', 'The AI could not extract tasks from your documents. Ensure documents are ingested and contain project information.');
        return;
      }

      setResumableSession(null);
      setScaffoldSession(session);
      setScaffoldOpen(true);
    } catch (error) {
      console.error('Failed to scaffold project:', error);
      toast.error('Scaffold failed', 'Could not extract project structure from documents');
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
        toast.success('Template saved', `"${template.name}" with ${template.defaultTasks.length} tasks across ${template.phases.length} phases`);
      } else {
        toast.warning('No tasks found', 'Add tasks with phase tags to create a template');
      }
    } catch (error) {
      console.error('Failed to save as template:', error);
      toast.error('Failed to save template');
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

  if (loading) {
    return (
      <div className="flex items-center justify-center p-12">
        <p className="text-muted-foreground">Loading project...</p>
      </div>
    );
  }

  if (!project) {
    return (
      <div className="text-center p-12">
        <p className="text-muted-foreground mb-4">Project not found</p>
        <Button onClick={() => navigate('/projects')}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back to Projects
        </Button>
      </div>
    );
  }

  const statusInfo = statusLabels[project.status] || {
    label: project.status,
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
    <div>
      <div className="mb-6">
        <div className="flex items-center justify-between mb-4">
          <Button variant="ghost" onClick={() => navigate('/projects')}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Projects
          </Button>
          <div className="flex gap-2 items-center">
            {/* Autopilot toggle */}
            {(() => {
              const autopilotOn = (project.metadata as Record<string, unknown>)?.autopilot === true;
              return (
                <button
                  onClick={handleAutopilotToggle}
                  title={autopilotOn ? 'Atlas: Autonomous — acts without approval. Click to switch to supervised.' : 'Atlas: Supervised — asks before acting. Click to allow autonomous.'}
                  className="flex items-center gap-1.5 px-2 py-1 rounded-md border border-white/10 text-xs text-white/60 hover:text-white/85 hover:border-white/25 transition-colors"
                >
                  <Bot className="w-3.5 h-3.5" />
                  {autopilotOn
                    ? <><ToggleRight className="w-4 h-4 text-emerald-400" /><span className="text-emerald-400">Autonomous</span></>
                    : <><ToggleLeft className="w-4 h-4" /><span>Supervised</span></>
                  }
                </button>
              );
            })()}
            <Button variant="outline" size="sm" onClick={() => setEditOpen(true)}>
              <Pencil className="mr-2 h-4 w-4" />
              Edit
            </Button>
            <Button variant="outline" size="sm" onClick={() => setStatusReportOpen(true)}>
              <FileText className="mr-2 h-4 w-4" />
              Status Update
            </Button>
            <Button variant="outline" size="sm" onClick={() => setHandoverOpen(true)}>
              <FileOutput className="mr-2 h-4 w-4" />
              Hand-Over
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="text-destructive"
              onClick={() => setDeleteOpen(true)}
            >
              <Trash2 className="mr-2 h-4 w-4" />
              Delete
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
                <Badge variant="secondary">{projectTypeLabels[project.type] || project.type}</Badge>
                <Badge variant={statusInfo.variant}>{statusInfo.label}</Badge>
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
                <span>Budget: {formatCurrency(project.budget)}</span>
              </div>
            )}
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4" />
              <span>Created: {formatDate(project.createdAt)}</span>
            </div>
          </div>

          {/* Quick Stats */}
          <div className="grid grid-cols-4 gap-4 mt-6">
            <div className="text-center p-3 bg-muted rounded-lg">
              <div className="text-2xl font-bold">{taskStats.total}</div>
              <div className="text-xs text-muted-foreground">Total Tasks</div>
            </div>
            <div className="text-center p-3 bg-muted rounded-lg">
              <div className="text-2xl font-bold text-yellow-600">{taskStats.inProgress}</div>
              <div className="text-xs text-muted-foreground">In Progress</div>
            </div>
            <div className="text-center p-3 bg-muted rounded-lg">
              <div className="text-2xl font-bold text-green-600">{taskStats.done}</div>
              <div className="text-xs text-muted-foreground">Completed</div>
            </div>
            <div className="text-center p-3 bg-muted rounded-lg">
              <div className="text-2xl font-bold">{notes.length}</div>
              <div className="text-xs text-muted-foreground">Notes</div>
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
            Brief
          </TabsTrigger>
          <TabsTrigger value="tasks" className="gap-2">
            <ListTodo className="h-4 w-4" />
            Tasks ({tasks.length})
          </TabsTrigger>
          <TabsTrigger value="gantt" className="gap-2">
            <GanttIcon className="h-4 w-4" />
            Gantt
          </TabsTrigger>
          <TabsTrigger value="rfi" className="gap-2">
            <ClipboardList className="h-4 w-4" />
            RFI
          </TabsTrigger>
          <TabsTrigger value="transmittals" className="gap-2">
            <Send className="h-4 w-4" />
            Transmittals
          </TabsTrigger>
<TabsTrigger value="photos" className="gap-2">
             <Camera className="h-4 w-4" />
             Photos
           </TabsTrigger>
           <TabsTrigger value="folder" className="gap-2">
             <FolderOpen className="h-4 w-4" />
             Folder
           </TabsTrigger>
          <TabsTrigger value="time" className="gap-2">
            <Clock className="h-4 w-4" />
            Time
          </TabsTrigger>
          <TabsTrigger value="notes" className="gap-2">
            <FileText className="h-4 w-4" />
            Notes ({notes.length})
          </TabsTrigger>
          <TabsTrigger value="events" className="gap-2">
            <CalendarDays className="h-4 w-4" />
            Events ({events.length})
          </TabsTrigger>
          <TabsTrigger value="knowledge" className="gap-2">
            <BookOpen className="h-4 w-4" />
            Knowledge ({linkedKnowledgeBases.length})
          </TabsTrigger>
          <TabsTrigger value="finance" className="gap-2">
            <DollarSign className="h-4 w-4" />
            Finance
          </TabsTrigger>
          <TabsTrigger value="deliverables" className="gap-2">
            <Package className="h-4 w-4" />
            Deliverables
          </TabsTrigger>
          <TabsTrigger value="meetings" className="gap-2">
            <Brain className="h-4 w-4" />
            Meetings
          </TabsTrigger>
          <TabsTrigger value="handover" className="gap-2">
            <FileOutput className="h-4 w-4" />
            Hand-Over
          </TabsTrigger>
          <TabsTrigger value="costs" className="gap-2">
            <Calculator className="h-4 w-4" />
            Costs
          </TabsTrigger>
          <TabsTrigger value="change-orders" className="gap-2">
            <FileSignature className="h-4 w-4" />
            Change Orders
          </TabsTrigger>
           <TabsTrigger value="risks" className="gap-2">
             <Shield className="h-4 w-4" />
             Risks
           </TabsTrigger>
          <TabsTrigger value="submittals" className="gap-2">
            <FileCheck className="h-4 w-4" />
            Submittals
          </TabsTrigger>
          <TabsTrigger value="contacts" className="gap-2">
            <Users className="h-4 w-4" />
            Contacts
          </TabsTrigger>
          <TabsTrigger value="procurement" className="gap-2">
            <Gavel className="h-4 w-4" />
            Procurement
          </TabsTrigger>
          <TabsTrigger value="coordination" className="gap-2">
            <GitMerge className="h-4 w-4" />
            Samræming
          </TabsTrigger>
          <TabsTrigger value="emails" className="gap-2">
            <Mail className="h-4 w-4" />
            Emails
          </TabsTrigger>
        </TabsList>

        <TabsContent value="brief" className="space-y-4">
          <ProjectBrief projectId={project.id} projectName={project.name} project={project} onTabChange={setActiveTab} />
        </TabsContent>

        <TabsContent value="tasks" className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-semibold">Tasks</h2>
              <p className="text-sm text-muted-foreground">
                {taskStats.done}/{taskStats.total} completed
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
              <h2 className="text-xl font-semibold">Gantt Chart</h2>
              <p className="text-sm text-muted-foreground">Visual timeline and task dependencies</p>
            </div>
            <CreateTaskDialog
              projectId={id}
              onTaskCreated={loadProjectData}
              availableTasks={tasks}
              trigger={
                <Button size="sm" className="gap-2">
                  <Plus className="h-4 w-4" />
                  New Task
                </Button>
              }
            />
          </div>
          {tasks.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center text-muted-foreground">
                No tasks to display. Create tasks with start and due dates to see them on the Gantt chart.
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
                  console.error('[Gantt] reschedule failed:', err);
                }
              }}
              onRefresh={loadProjectData}
            />
          )}
        </TabsContent>

        <TabsContent value="rfi" className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-semibold">RFI Tracker</h2>
              <p className="text-sm text-muted-foreground">Request for Information management</p>
            </div>
          </div>
          <RFITracker project={project} />
        </TabsContent>

<TabsContent value="photos" className="space-y-4">
           <div className="flex items-center justify-between">
             <div>
               <h2 className="text-xl font-semibold">Photo Documentation</h2>
               <p className="text-sm text-muted-foreground">
                 Site photos and progress documentation
               </p>
             </div>
           </div>
           <PhotoDocumentation project={project} />
         </TabsContent>

         <TabsContent value="folder" className="space-y-4">
           <div>
             <h2 className="text-xl font-semibold mb-2">Project Folder</h2>
             <p className="text-sm text-muted-foreground mb-4">
               Attach a system folder for Atlas to read, write, and manage files.
             </p>
           </div>
           <FolderBrowser projectId={id!} />
         </TabsContent>

        <TabsContent value="time" className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-semibold">Time Tracking</h2>
              <p className="text-sm text-muted-foreground">Track time spent on project tasks</p>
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
              <h2 className="text-xl font-semibold">Notes</h2>
              <p className="text-sm text-muted-foreground">Project documentation and notes</p>
            </div>
            <Button onClick={() => navigate('/notes')}>
              <Plus className="mr-2 h-4 w-4" />
              New Note
            </Button>
          </div>
          {notes.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center text-muted-foreground">
                No notes linked to this project yet.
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
                      {note.plainText || 'No preview available'}
                    </p>
                    <p className="text-xs text-muted-foreground mt-2">
                      Updated: {formatDate(note.updatedAt)}
                    </p>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="events" className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-semibold">Events & Meetings</h2>
              <p className="text-sm text-muted-foreground">Scheduled events for this project</p>
            </div>
            <div className="flex gap-2">
              <CreateEventDialog
                projectId={id}
                onEventCreated={loadProjectData}
                trigger={
                  <Button size="sm">
                    <Plus className="mr-2 h-4 w-4" />
                    New Event
                  </Button>
                }
              />
              <Button variant="outline" size="sm" onClick={() => navigate('/calendar')}>
                <CalendarDays className="mr-2 h-4 w-4" />
                Calendar View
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
                  <><Loader2 className="h-4 w-4 animate-spin" /><span>Scaffold extraction is still running in the background…</span></>
                ) : (
                  <><BrickWall className="h-4 w-4" /><span>A scaffold review is waiting — {resumableSession.pendingItems?.length ?? 0} items extracted and ready to apply.</span></>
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
                  Resume Review
                </Button>
              )}
            </div>
          )}
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-semibold">Knowledge Bases</h2>
              <p className="text-sm text-muted-foreground">
                Document libraries linked to this project for AI context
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
                    {scaffolding ? 'Extracting…' : '🧱 Scaffold Project'}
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
                title="Save this project's structure as a reusable template"
              >
                <Bookmark className="h-3.5 w-3.5" />
                Save as Template
              </Button>
              <Button onClick={() => navigate('/notebook')}>
                <Plus className="mr-2 h-4 w-4" />
                Go to Notebook
              </Button>
            </div>
          </div>

          {/* Linked Knowledge Bases */}
          {linkedKnowledgeBases.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-sm font-medium">Linked Libraries</h3>
              <div className="grid gap-3 md:grid-cols-2">
                {linkedKnowledgeBases.map((kb) => (
                  <Card key={kb.id}>
                    <CardContent className="p-4 flex items-center justify-between">
                      <div>
                        <h4 className="font-medium">{kb.name}</h4>
                        <p className="text-sm text-muted-foreground">
                          {kb.documentCount} document{kb.documentCount !== 1 ? 's' : ''}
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
              <h3 className="text-sm font-medium text-muted-foreground">Available Libraries</h3>
              <div className="grid gap-3 md:grid-cols-2">
                {unlinkedKnowledgeBases.map((kb) => (
                  <Card key={kb.id} className="border-dashed">
                    <CardContent className="p-4 flex items-center justify-between">
                      <div>
                        <h4 className="font-medium text-muted-foreground">{kb.name}</h4>
                        <p className="text-sm text-muted-foreground">
                          {kb.documentCount} document{kb.documentCount !== 1 ? 's' : ''}
                        </p>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleLinkKnowledgeBase(kb.id)}
                      >
                        <Link2 className="h-4 w-4 mr-1" />
                        Link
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
                No knowledge bases available. Create one in the Notebook section.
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
        title="Delete Project"
        description={`Are you sure you want to delete "${project.name}"? This will also delete all associated tasks, notes, and events. This action cannot be undone.`}
        confirmText="Delete"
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
