import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, CardContent } from '../ui/card';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { EditTaskDialog } from './EditTaskDialog';
import { useToast } from '../ui/toast';
import type { Task } from '@/shared/types';
import { Calendar, Clock, MoreVertical, Pencil, Trash2, CheckCircle2, Paperclip, Tag } from 'lucide-react';
import { emitDataChanged } from '../../lib/toolExecutor';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { formatDate } from '../../lib/dateFormat';
import { isOpenTask, isCompletedTask } from '../../lib/taskStatus';

interface TaskListProps {
  tasks: Task[];
  onTaskClick?: (task: Task) => void;
  onTaskUpdated?: () => void;
  onTaskDeleted?: (taskId?: string) => void;
  selectedIds?: Set<string>;
  onSelectionChange?: (ids: Set<string>) => void;
}

function getPriorityConfig(t: (key: string, opts?: any) => string): Record<string, { label: string; color: string }> {
  return {
    low: { label: `🟢 ${t('tasks:priorityLow')}`, color: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300' },
    medium: { label: `🟡 ${t('tasks:priorityMedium')}`, color: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-300' },
    high: { label: `🟠 ${t('tasks:priorityHigh')}`, color: 'bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-300' },
    critical: { label: `🔴 ${t('tasks:priorityCritical')}`, color: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300' },
    urgent: { label: `🔴 ${t('tasks:priorityUrgent')}`, color: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300' },
  };
}

function getStatusConfig(t: (key: string, opts?: any) => string): Record<string, { label: string; variant: 'default' | 'secondary' | 'outline' | 'destructive' }> {
  return {
    todo: { label: t('tasks:statusTodoOption'), variant: 'secondary' },
    'in-progress': { label: t('tasks:statusInProgressOption'), variant: 'default' },
    review: { label: t('tasks:statusReviewLabel'), variant: 'outline' },
    blocked: { label: t('tasks:statusBlockedOption'), variant: 'destructive' },
    done: { label: t('tasks:statusDoneOption'), variant: 'outline' },
    // Shelved, NOT completed. Without this entry the chip fell through to
    // `|| statusConfig.todo`, so archived work was labelled "To Do" in the
    // list — a status the row does not hold.
    archived: { label: t('tasks:statusArchivedOption'), variant: 'secondary' },
  };
}

export function TaskList({ tasks, onTaskClick, onTaskUpdated, onTaskDeleted, selectedIds, onSelectionChange }: TaskListProps) {
  const toast = useToast();
  const { t } = useTranslation(['tasks', 'common']);
  const priorityConfig = getPriorityConfig(t);
  const statusConfig = getStatusConfig(t);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [deletingTask, setDeletingTask] = useState<Task | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const selectionMode = selectedIds !== undefined && onSelectionChange !== undefined;

  const toggleSelect = (taskId: string, e: React.MouseEvent) => {
    if (!selectionMode) return;
    e.stopPropagation();
    const next = new Set(selectedIds);
    if (next.has(taskId)) next.delete(taskId);
    else next.add(taskId);
    onSelectionChange!(next);
  };

  const handleDelete = async () => {
    if (!deletingTask) return;
    setIsDeleting(true);
    try {
      await tauriAdapter.invoke<any>('task:delete', deletingTask.id);
      emitDataChanged({ type: 'task', action: 'delete', id: deletingTask.id });
      setDeletingTask(null);
      toast.success(t('tasks:taskDeletedTitle'), t('tasks:taskDeletedDetail'));
      onTaskDeleted?.(deletingTask.id);
    } catch (error) {
      console.error('Failed to delete task:', error);
      toast.error(t('tasks:deleteTaskFailedTitle'), t('tasks:deleteTaskFailedDetail'));
    } finally {
      setIsDeleting(false);
    }
  };

  const handleQuickComplete = async (task: Task, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await tauriAdapter.invoke<any>('task:update', {
        id: task.id,
        data: { status: isCompletedTask(task) ? 'todo' : 'done' }
      });
      // One checkbox must refresh the same surfaces a dialog edit does.
      emitDataChanged({ type: 'task', action: 'update', id: task.id, projectId: task.projectId });
      onTaskUpdated?.();
    } catch (error) {
      console.error('Failed to update task:', error);
      toast.error(t('tasks:updateTaskFailedTitle'), t('tasks:updateTaskFailedDetail'));
    }
  };

  if (tasks.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-muted-foreground/25 p-8 text-center">
        <p className="text-muted-foreground">
          {t('tasks:noTasksClickNewTask', { button: t('tasks:newTask') })}
        </p>
      </div>
    );
  }

  return (
    <>
      <div className="space-y-3">
        {tasks.map((task) => {
          const priority = priorityConfig[task.priority] || priorityConfig.medium;
          const status = statusConfig[task.status] || statusConfig.todo;
          const isOverdue = task.dueDate && new Date(task.dueDate) < new Date() && isOpenTask(task);
          const isSelected = selectionMode && selectedIds!.has(task.id);

          return (
            <Card
              key={task.id}
              className={`cursor-pointer transition-all hover:shadow-md ${isCompletedTask(task) ? 'opacity-60' : ''} ${isSelected ? 'ring-2 ring-primary' : ''}`}
              onClick={(e) => {
                if (selectionMode) { toggleSelect(task.id, e); return; }
                onTaskClick?.(task);
              }}
            >
              <CardContent className="p-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-start gap-3 flex-1 min-w-0">
                    {selectionMode ? (
                      <Checkbox
                        checked={isSelected}
                        onCheckedChange={() => {
                          const next = new Set(selectedIds);
                          if (next.has(task.id)) next.delete(task.id);
                          else next.add(task.id);
                          onSelectionChange!(next);
                        }}
                        onClick={(e) => e.stopPropagation()}
                        className="mt-1 shrink-0"
                      />
                    ) : (
                      <Button
                        variant="ghost"
                        size="icon"
                        className={`h-6 w-6 shrink-0 mt-0.5 ${isCompletedTask(task) ? 'text-green-500' : 'text-muted-foreground'}`}
                        onClick={(e) => handleQuickComplete(task, e)}
                      >
                        <CheckCircle2 className={`h-5 w-5 ${isCompletedTask(task) ? 'fill-green-500' : ''}`} />
                      </Button>
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <h3 className={`font-semibold truncate ${isCompletedTask(task) ? 'line-through' : ''}`}>
                          {task.title}
                        </h3>
                        {isOverdue && (
                          <Badge variant="destructive" className="text-xs">
                            {t('tasks:overdueOption')}
                          </Badge>
                        )}
                      </div>
                      {task.description && (
                        <p className="text-sm text-muted-foreground line-clamp-2 mb-2">
                          {task.description}
                        </p>
                      )}
                      <div className="flex items-center gap-3 text-xs text-muted-foreground">
                        {task.dueDate && (
                          <div className="flex items-center gap-1">
                            <Calendar className="h-3 w-3" />
                            <span>{formatDate(task.dueDate)}</span>
                          </div>
                        )}
                        <div className="flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          <span>{formatDate(task.createdAt)}</span>
                        </div>
                        {(task.metadata?.attachments?.length ?? 0) > 0 && (
                          <div className="flex items-center gap-1">
                            <Paperclip className="h-3 w-3" />
                            <span>{task.metadata!.attachments!.length}</span>
                          </div>
                        )}
                      </div>
                      {(task.tags?.length ?? 0) > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1.5">
                          {task.tags!.map((tag) => (
                            <span key={tag} className="inline-flex items-center gap-0.5 rounded-full bg-primary/10 text-primary px-2 py-0.5 text-[10px] font-medium">
                              <Tag className="h-2.5 w-2.5" />{tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <div className="flex flex-col gap-2 items-end">
                      <Badge variant={status.variant}>{status.label}</Badge>
                      <Badge className={priority.color} variant="outline">
                        {priority.label}
                      </Badge>
                    </div>
                    {!selectionMode && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <MoreVertical className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={(e: React.MouseEvent) => { e.stopPropagation(); setEditingTask(task); }}>
                            <Pencil className="h-4 w-4 mr-2" />
                            {t('tasks:editTaskMenuItem')}
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onClick={(e: React.MouseEvent) => { e.stopPropagation(); setDeletingTask(task); }}
                            className="text-destructive focus:text-destructive"
                          >
                            <Trash2 className="h-4 w-4 mr-2" />
                            {t('tasks:deleteTaskMenuItem')}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <EditTaskDialog
        task={editingTask}
        open={!!editingTask}
        onOpenChange={(open) => !open && setEditingTask(null)}
        onTaskUpdated={() => {
          setEditingTask(null);
          onTaskUpdated?.();
        }}
      />

      <ConfirmDialog
        open={!!deletingTask}
        onOpenChange={(open) => !open && setDeletingTask(null)}
        title={t('tasks:deleteTaskMenuItem')}
        description={t('tasks:deleteTaskConfirmDescription', { title: deletingTask?.title })}
        confirmText={t('common:delete')}
        variant="destructive"
        onConfirm={handleDelete}
        loading={isDeleting}
      />
    </>
  );
}
