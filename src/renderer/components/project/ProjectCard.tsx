import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Progress } from '../ui/progress';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { EditProjectDialog } from './EditProjectDialog';
import {
  ProjectLifecycleBadge,
  ProjectLifecycleDialog,
  ProjectLifecycleMenuItems,
} from './ProjectLifecycleActions';
import type { ProjectLifecycleAction } from '../../lib/projectLifecycle';
import { useToast } from '../ui/toast';
import type { Project } from '@/shared/types';
import { Calendar, Coins, MoreVertical, Pencil, Trash2, CheckSquare, AlertTriangle } from 'lucide-react';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { useProjectHealthStore } from '../../store/useProjectHealthStore';
import { cn } from '@/shared/utils/cn';
import { formatDate } from '../../lib/dateFormat';
import { formatCurrency } from '../../lib/currencyFormat';

interface ProjectTaskStats {
  total: number;
  done: number;
  overdue: number;
}

interface ProjectCardProps {
  project: Project;
  taskStats?: ProjectTaskStats;
  onClick?: () => void;
  onProjectUpdated?: () => void;
  /**
   * A lifecycle transition landed; receives the canonical row. The list uses it
   * to follow the project into the view that now holds it — otherwise a card
   * frozen from the default Active view simply vanishes, which reads exactly
   * like the change being undone.
   */
  onLifecycleChanged?: (updated: Project) => void;
  onProjectDeleted?: () => void;
}

/** Health score → color band (matches ProjectHealthCard on the Dashboard). */
function healthStyle(score: number, t: (key: string) => string): { dot: string; text: string; label: string } {
  if (score >= 80) return { dot: 'bg-emerald-500', text: 'text-emerald-500', label: t('project:healthHealthy') };
  if (score >= 60) return { dot: 'bg-amber-500', text: 'text-amber-500', label: t('project:healthWatch') };
  if (score >= 40) return { dot: 'bg-orange-500', text: 'text-orange-500', label: t('project:healthAtRisk') };
  return { dot: 'bg-red-500', text: 'text-red-500', label: t('project:healthCritical') };
}

function getProjectTypeLabels(t: (key: string) => string): Record<string, string> {
  return {
    construction: t('project:projectTypeConstruction'),
    software: t('project:projectTypeSoftware'),
    general: t('project:projectTypeGeneral'),
    research: t('project:projectTypeResearch'),
    design: t('project:projectTypeDesign'),
  };
}

function getStatusLabels(t: (key: string) => string): Record<
  string,
  { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }
> {
  return {
    planning: { label: t('project:projectStatusPlanning'), variant: 'secondary' },
    active: { label: t('project:projectStatusActive'), variant: 'default' },
    'on-hold': { label: t('project:projectStatusOnHold'), variant: 'outline' },
    on_hold: { label: t('project:projectStatusOnHold'), variant: 'outline' },
    completed: { label: t('project:projectStatusCompleted'), variant: 'outline' },
    archived: { label: t('project:projectStatusArchived'), variant: 'outline' },
    cancelled: { label: t('project:projectStatusCancelled'), variant: 'destructive' },
  };
}

export function ProjectCard({
  project,
  taskStats,
  onClick,
  onProjectUpdated,
  onLifecycleChanged,
  onProjectDeleted,
}: ProjectCardProps) {
  const toast = useToast();
  const { t } = useTranslation(['project', 'common']);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [lifecycleAction, setLifecycleAction] = useState<ProjectLifecycleAction | null>(null);

  const healthEntry = useProjectHealthStore((s) => s.scores[project.id]);

  const projectTypeLabels = getProjectTypeLabels(t);
  const statusLabels = getStatusLabels(t);
  const statusInfo = statusLabels[project.status] || {
    label: project.status,
    variant: 'outline' as const,
  };

  const taskPct =
    taskStats && taskStats.total > 0
      ? Math.round((taskStats.done / taskStats.total) * 100)
      : 0;
  const health = healthEntry ? healthStyle(healthEntry.healthScore, t) : null;

  const handleDelete = async () => {
    setDeleting(true);
    try {
      // project:delete returns the real rows-affected count (Stage 1I) —
      // a stale/already-gone project must not be reported as deleted.
      const rowsDeleted = (await tauriAdapter.invoke<number>('project:delete', project.id)) ?? 0;
      if (rowsDeleted === 0) {
        toast.error(t('common:deleteFailed'), t('project:deleteProjectFailedDetail'));
        return;
      }
      toast.success(t('project:projectDeleted'), t('project:projectDeletedDetail'));
      onProjectDeleted?.();
    } catch (error) {
      console.error('Failed to delete project:', error);
      toast.error(t('common:deleteFailed'), t('project:deleteProjectFailedDetail'));
    } finally {
      setDeleting(false);
    }
  };

  const handleCardClick = (e: React.MouseEvent) => {
    // Don't trigger card click when clicking dropdown
    if ((e.target as HTMLElement).closest('[data-dropdown-trigger]')) {
      return;
    }
    onClick?.();
  };

  return (
    <>
      <Card
        role="article"
        aria-label={t('project:projectAriaLabel', { name: project.name })}
        className="cursor-pointer transition-all hover:shadow-md hover:scale-[1.02] relative"
        onClick={handleCardClick}
        style={{ borderLeftColor: project.color || '#6366f1', borderLeftWidth: '4px' }}
      >
        <CardHeader>
          <div className="flex items-start justify-between gap-2">
            <div className="flex-1 min-w-0">
              <CardTitle className="text-xl">{project.name}</CardTitle>
              {project.projectNr && (
                <p className="text-xs font-mono text-muted-foreground mt-0.5">#{project.projectNr}</p>
              )}
              <div className="flex gap-2 mt-2 flex-wrap" role="list" aria-label={t('project:projectBadgesAriaLabel')}>
                <Badge variant="secondary">{projectTypeLabels[project.type] || project.type}</Badge>
                <Badge variant={statusInfo.variant}>{statusInfo.label}</Badge>
                {/* Frozen / Closed renders nothing for an Active project — a
                    badge that appears on every card carries no information. */}
                <ProjectLifecycleBadge project={project} />
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {/* Health score — only when Atlas has computed a score */}
              {health && healthEntry && (
                <div
                  className="flex items-center gap-1.5 px-2 py-1 rounded-full bg-muted/50"
                  title={t('project:healthScoreTooltip', { score: healthEntry.healthScore, label: health.label })}
                  aria-label={t('project:healthScoreAriaLabel', { score: healthEntry.healthScore })}
                >
                  <span className={cn('h-2 w-2 rounded-full', health.dot)} />
                  <span className={cn('text-xs font-bold', health.text)}>{healthEntry.healthScore}</span>
                </div>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild data-dropdown-trigger>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    onClick={(e) => e.stopPropagation()}
                    aria-label={t('project:projectActionsAriaLabel')}
                  >
                    <MoreVertical className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditOpen(true);
                    }}
                  >
                    <Pencil className="h-4 w-4 mr-2" aria-hidden="true" />
                    {t('project:editProject')}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <ProjectLifecycleMenuItems
                    project={project}
                    onSelect={setLifecycleAction}
                    stopPropagation
                  />
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={(e) => {
                      e.stopPropagation();
                      setDeleteOpen(true);
                    }}
                    className="text-destructive focus:text-destructive"
                  >
                    <Trash2 className="h-4 w-4 mr-2" aria-hidden="true" />
                    {t('project:deleteProject')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
          {project.description && (
            <CardDescription className="line-clamp-2">{project.description}</CardDescription>
          )}
        </CardHeader>
        <CardContent className="space-y-3">
          {/* Task progress bar + overdue count */}
          {taskStats && taskStats.total > 0 && (
            <div>
              <div className="flex items-center justify-between text-xs mb-1.5">
                <span className="flex items-center gap-1 text-muted-foreground">
                  <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
                  {t('project:taskProgressLabel', { done: taskStats.done, total: taskStats.total })}
                </span>
                <div className="flex items-center gap-2">
                  {taskStats.overdue > 0 && (
                    <span className="flex items-center gap-1 font-medium text-red-500">
                      <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                      {t('project:overdueCount', { n: taskStats.overdue })}
                    </span>
                  )}
                  <span className="text-muted-foreground">{taskPct}%</span>
                </div>
              </div>
              <Progress value={taskPct} className="h-1.5" />
            </div>
          )}

          {/* Meta row */}
          <div
            className="flex items-center gap-4 text-sm text-muted-foreground"
            role="list"
            aria-label={t('project:projectDetailsAriaLabel')}
          >
            {project.budget && (
              <div className="flex items-center gap-1" role="listitem">
                <Coins className="h-4 w-4" aria-hidden="true" />
                <span>{formatCurrency(project.budget)}</span>
              </div>
            )}
            <div className="flex items-center gap-1" role="listitem">
              <Calendar className="h-4 w-4" aria-hidden="true" />
              <span>{formatDate(project.createdAt)}</span>
            </div>
          </div>
        </CardContent>
      </Card>

      <EditProjectDialog
        project={project}
        open={editOpen}
        onOpenChange={setEditOpen}
        onProjectUpdated={onProjectUpdated}
      />

      {/* Outside the <Card> AND outside the menu: a closed menu unmounts its
          content, and a click inside a portalled dialog still bubbles through
          the React tree to the card's onClick. */}
      <ProjectLifecycleDialog
        project={project}
        action={lifecycleAction}
        onOpenChange={(open) => !open && setLifecycleAction(null)}
        onChanged={(updated) => {
          if (onLifecycleChanged) onLifecycleChanged(updated);
          else onProjectUpdated?.();
        }}
      />

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={t('project:deleteProject')}
        description={t('project:deleteProjectConfirmDescription', { name: project.name })}
        confirmText={t('common:delete')}
        variant="destructive"
        onConfirm={handleDelete}
        loading={deleting}
      />
    </>
  );
}
