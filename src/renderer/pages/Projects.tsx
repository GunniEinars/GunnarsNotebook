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
import { FolderOpen, Plus, Sparkles } from 'lucide-react';
import { NewProjectWithAI } from '../components/project/NewProjectWithAI';
import { isCompletedTask } from '../lib/taskStatus';
export interface ProjectTaskStats {
  total: number;
  done: number;
  overdue: number;
}

export function Projects() {
  const { t } = useTranslation(['project', 'common']);
  const [projects, setProjects] = useState<Project[]>([]);
  const [aiWizardOpen, setAiWizardOpen] = useState(false);
  const [taskStats, setTaskStats] = useState<Record<string, ProjectTaskStats>>({});
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();
  const toasts = useToast();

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
          <ul role="list" className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {projects.map((project) => (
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
