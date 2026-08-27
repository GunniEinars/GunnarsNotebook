import { useState } from 'react';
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
  onProjectDeleted?: () => void;
}

/** Health score → color band (matches ProjectHealthCard on the Dashboard). */
function healthStyle(score: number): { dot: string; text: string; label: string } {
  if (score >= 80) return { dot: 'bg-emerald-500', text: 'text-emerald-500', label: 'Healthy' };
  if (score >= 60) return { dot: 'bg-amber-500', text: 'text-amber-500', label: 'Watch' };
  if (score >= 40) return { dot: 'bg-orange-500', text: 'text-orange-500', label: 'At Risk' };
  return { dot: 'bg-red-500', text: 'text-red-500', label: 'Critical' };
}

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

export function ProjectCard({
  project,
  taskStats,
  onClick,
  onProjectUpdated,
  onProjectDeleted,
}: ProjectCardProps) {
  const toast = useToast();
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const healthEntry = useProjectHealthStore((s) => s.scores[project.id]);

  const statusInfo = statusLabels[project.status] || {
    label: project.status,
    variant: 'outline' as const,
  };

  const taskPct =
    taskStats && taskStats.total > 0
      ? Math.round((taskStats.done / taskStats.total) * 100)
      : 0;
  const health = healthEntry ? healthStyle(healthEntry.healthScore) : null;

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await tauriAdapter.invoke<any>('project:delete', project.id);
      toast.success('Project deleted', 'The project has been removed');
      onProjectDeleted?.();
    } catch (error) {
      console.error('Failed to delete project:', error);
      toast.error('Delete failed', 'Could not delete project');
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
        aria-label={`Project: ${project.name}`}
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
              <div className="flex gap-2 mt-2 flex-wrap" role="list" aria-label="Project badges">
                <Badge variant="secondary">{projectTypeLabels[project.type] || project.type}</Badge>
                <Badge variant={statusInfo.variant}>{statusInfo.label}</Badge>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {/* Health score — only when Atlas has computed a score */}
              {health && healthEntry && (
                <div
                  className="flex items-center gap-1.5 px-2 py-1 rounded-full bg-muted/50"
                  title={`Health: ${healthEntry.healthScore}/100 (${health.label})`}
                  aria-label={`Health score ${healthEntry.healthScore} of 100`}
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
                    aria-label="Project actions"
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
                    Edit Project
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={(e) => {
                      e.stopPropagation();
                      setDeleteOpen(true);
                    }}
                    className="text-destructive focus:text-destructive"
                  >
                    <Trash2 className="h-4 w-4 mr-2" aria-hidden="true" />
                    Delete Project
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
                  {taskStats.done}/{taskStats.total} tasks
                </span>
                <div className="flex items-center gap-2">
                  {taskStats.overdue > 0 && (
                    <span className="flex items-center gap-1 font-medium text-red-500">
                      <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                      {taskStats.overdue} overdue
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
            aria-label="Project details"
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
    </>
  );
}
