import { useEffect, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { CreateProjectDialog } from '../components/project/CreateProjectDialog';
import { ProjectCard } from '../components/project/ProjectCard';
import type { Project } from '@/shared/types';
import { DATA_CHANGED_EVENT, DataChangedDetail } from '../lib/toolExecutor';
import { useToast } from '../components/ui/toast';
import { tauriAdapter } from '../lib/tauriAdapter';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { FolderOpen, Plus, Search, Sparkles } from 'lucide-react';
import { NewProjectWithAI } from '../components/project/NewProjectWithAI';
import { isCompletedTask } from '../lib/taskStatus';
import { isManageableProject, lifecycleOf } from '../lib/projectLifecycle';
export interface ProjectTaskStats {
  total: number;
  done: number;
  overdue: number;
}

/**
 * The lifecycle views the list page offers.
 *
 * `active` is the DEFAULT — and it means "Atlas manages this", which is the
 * question a PM scanning the page is actually asking. `frozen` and `closed` are
 * one click away so a project is never hidden for ever; `all` exists for the
 * "where is that project" case and for someone doing a portfolio review.
 */
type LifecycleFilter = 'active' | 'frozen' | 'closed' | 'unknown' | 'all';
const LIFECYCLE_FILTERS: readonly LifecycleFilter[] = ['active', 'frozen', 'closed', 'unknown', 'all'];

function lifecycleFilterLabelKey(value: LifecycleFilter): string {
  switch (value) {
    case 'frozen':
      return 'projectsFilterFrozen';
    case 'closed':
      return 'projectsFilterClosed';
    case 'unknown':
      // An unrecognised stored value has its own view so the project is
      // FINDABLE while it is unmanageable — the "visible for recovery" half of
      // failing closed.
      return 'projectsFilterUnknown';
    case 'all':
      return 'projectsFilterAll';
    case 'active':
    default:
      return 'projectsFilterActive';
  }
}

function matchesLifecycleFilter(project: Project, filter: LifecycleFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'frozen':
      return lifecycleOf(project) === 'frozen';
    case 'closed':
      return lifecycleOf(project) === 'closed';
    case 'unknown':
      return lifecycleOf(project) === 'unknown';
    case 'active':
    default:
      // The shared predicate, not a second definition of "live": a frozen or
      // archived project must not appear in the default view as work in hand.
      return isManageableProject(project);
  }
}

export function Projects() {
  const { t } = useTranslation(['project', 'common']);
  const [projects, setProjects] = useState<Project[]>([]);
  const [aiWizardOpen, setAiWizardOpen] = useState(false);
  const [taskStats, setTaskStats] = useState<Record<string, ProjectTaskStats>>({});
  const [loading, setLoading] = useState(true);
  const [lifecycleFilter, setLifecycleFilter] = useState<LifecycleFilter>('active');
  const [search, setSearch] = useState('');
  const navigate = useNavigate();
  const toasts = useToast();

  const countFor = useCallback(
    (filter: LifecycleFilter) => projects.filter((p) => matchesLifecycleFilter(p, filter)).length,
    [projects],
  );

  // Search spans EVERYTHING, deliberately: a name typed into a search box is a
  // question about where a project is, not a question about live work.
  const visibleProjects = (() => {
    const query = search.trim().toLowerCase();
    const inFilter = projects.filter((p) => matchesLifecycleFilter(p, lifecycleFilter));
    if (!query) return inFilter;
    return projects.filter((p) => {
      const haystack = `${p.name} ${(p as any).projectNr ?? ''} ${p.description ?? ''}`.toLowerCase();
      return haystack.includes(query);
    });
  })();

  const loadProjects = useCallback(async () => {
    try {
      setLoading(true);
      const [projectList, taskList] = await Promise.all([
        tauriAdapter.invoke<any>('project:list', undefined),
        tauriAdapter.invoke<any[]>('task:list', {}).catch(() => []),
      ]);
      setProjects(projectList || []);

      // Build per-project task stats (total / done / overdue)
      const now = Date.now();
      const stats: Record<string, ProjectTaskStats> = {};
      for (const t of taskList || []) {
        const pid = t.projectId;
        if (!pid) continue;
        if (!stats[pid]) stats[pid] = { total: 0, done: 0, overdue: 0 };
        stats[pid].total++;
        if (isCompletedTask(t)) stats[pid].done++;
        else if (t.dueDate && new Date(t.dueDate).getTime() < now) stats[pid].overdue++;
      }
      setTaskStats(stats);
      console.log('[Projects] Loaded', projectList?.length || 0, 'projects');
    } catch (error) {
      console.error('Failed to load projects:', error);
      toasts.error(t('project:loadProjectsFailed'));
    } finally {
      setLoading(false);
      console.log('[Projects] Loading complete');
    }
  }, []);

  // Handle data change events from AI tool execution
  useEffect(() => {
    const handleDataChange = (event: Event) => {
      const customEvent = event as CustomEvent<DataChangedDetail>;
      const t = customEvent.detail?.type;
      if (t === 'project' || t === 'task' || t === 'all') {
        console.log('[Projects] Data changed event received:', customEvent.detail);
        loadProjects();
      }
    };

    window.addEventListener(DATA_CHANGED_EVENT, handleDataChange);
    console.log('[Projects] Registered data change listener');

    // Initial load
    loadProjects();

    return () => {
      window.removeEventListener(DATA_CHANGED_EVENT, handleDataChange);
    };
  }, [loadProjects]);

  const handleProjectClick = (projectId: string) => {
    navigate(`/projects/${projectId}`);
  };

  return (
    <main aria-label={t('project:projectsPageAriaLabel')}>
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold">{t('project:projectsPageTitle')}</h1>
          <p className="text-muted-foreground">{t('project:projectsPageSubtitle')}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            className="gap-2 border-primary/30 text-primary hover:bg-primary/10"
            onClick={() => setAiWizardOpen(true)}
          >
            <Sparkles className="h-4 w-4" />
            {t('project:newProjectWithAi')}
          </Button>
          <CreateProjectDialog onProjectCreated={loadProjects} />
        </div>
      </div>

      {loading ? (
        <div role="status" aria-live="polite" className="flex items-center justify-center p-12">
          <p className="text-muted-foreground">{t('project:loadingProjects')}</p>
        </div>
      ) : projects.length === 0 ? (
        <div
          role="status"
          aria-live="polite"
          className="text-center py-12 rounded-lg border border-dashed border-muted-foreground/25"
        >
          <FolderOpen className="mx-auto h-12 w-12 text-gray-400" />
          <h3 className="mt-2 text-sm font-semibold text-gray-900">{t('project:noProjectsTitle')}</h3>
          <p className="mt-1 text-sm text-gray-500">
            {t('project:noProjectsDescription')}
          </p>
          <div className="mt-6">
            <CreateProjectDialog
              onProjectCreated={loadProjects}
              trigger={
                <Button className="gap-2">
                  <Plus className="h-4 w-4" />
                  {t('project:createFirstProject')}
                </Button>
              }
            />
          </div>
        </div>
      ) : (
        <section aria-label={t('project:projectsListAriaLabel')}>
          {/* Lifecycle filter and search.
              A Frozen or Closed project must stay FINDABLE — hiding it would
              make "where did that project go" a support question — but it must
              not be counted as live work either. So the default view is Active
              projects and the others are one click away, rather than the whole
              portfolio mixed together (which is what made a frozen project look
              managed). Search is always across everything: someone typing a name
              is looking for a project, not for live work. */}
          <div className="mb-4 flex flex-wrap items-center gap-3" data-testid="project-lifecycle-filters">
            <div className="flex gap-1 rounded-md border p-0.5" role="tablist">
              {LIFECYCLE_FILTERS.map((value) => (
                <button
                  key={value}
                  role="tab"
                  aria-selected={lifecycleFilter === value}
                  onClick={() => setLifecycleFilter(value)}
                  className={`rounded px-3 py-1 text-xs transition-colors ${
                    lifecycleFilter === value
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {t(`project:${lifecycleFilterLabelKey(value)}`)}
                  <span className="ml-1 opacity-70">{countFor(value)}</span>
                </button>
              ))}
            </div>
            <div className="relative ml-auto w-full max-w-xs">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('project:searchProjectsPlaceholder')}
                className="h-8 pl-8 text-xs"
                aria-label={t('project:searchProjectsAriaLabel')}
              />
            </div>
          </div>
          {visibleProjects.length === 0 ? (
            <div
              role="status"
              aria-live="polite"
              className="rounded-lg border border-dashed border-muted-foreground/25 py-10 text-center"
            >
              <p className="text-sm text-muted-foreground">
                {search.trim()
                  ? t('project:noProjectsMatchSearch', { query: search.trim() })
                  : t('project:noProjectsInLifecycle')}
              </p>
            </div>
          ) : (
            <ul role="list" className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
              {visibleProjects.map((project) => (
                <li key={project.id}>
                  <ProjectCard
                    project={project}
                    taskStats={taskStats[project.id]}
                    onClick={() => handleProjectClick(project.id)}
                    onProjectUpdated={loadProjects}
                    onProjectDeleted={loadProjects}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <NewProjectWithAI
        open={aiWizardOpen}
        onOpenChange={setAiWizardOpen}
        onProjectCreated={loadProjects}
      />
    </main>
  );
}
