import { useDrag } from 'react-dnd';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, GripVertical } from 'lucide-react';
import type { Task } from '@/shared/types';
import { isOverdueTask } from '../../lib/taskStatus';
import { formatDate } from '../../lib/dateFormat';

interface TeamTaskChipProps {
  task: Task;
  projectName?: string;
  onClick?: (task: Task) => void;
}

/**
 * Draggable task row for the Team page. Shares the `TASK` drag type with
 * KanbanCard (drag={{ id, status }}) so a drop target only needs `id` — the
 * Team page's own useDrop reads it the same way KanbanColumn does, just to
 * set `assignee` instead of `status`.
 */
export function TeamTaskChip({ task, projectName, onClick }: TeamTaskChipProps) {
  const { t } = useTranslation(['team', 'common']);
  const [{ isDragging }, drag] = useDrag({
    type: 'TASK',
    item: { id: task.id, status: task.status },
    collect: (monitor) => ({ isDragging: monitor.isDragging() }),
  });

  const overdue = isOverdueTask(task);

  return (
    <div
      ref={drag as any}
      onClick={() => onClick?.(task)}
      style={{ touchAction: 'none' }}
      className={`flex items-center gap-1.5 px-2 py-1.5 rounded-md border text-xs cursor-grab active:cursor-grabbing transition-opacity ${
        isDragging ? 'opacity-40' : 'opacity-100'
      } ${overdue ? 'border-red-400/40 bg-red-500/5' : 'border-border/40 bg-card/60'} ${
        onClick ? 'hover:bg-muted/60' : ''
      }`}
      title={projectName ? t('team:taskProjectTooltip', { project: projectName }) : undefined}
    >
      <GripVertical className="h-3 w-3 text-muted-foreground/50 shrink-0" />
      <span className="flex-1 min-w-0 truncate">{task.title}</span>
      {overdue && <AlertTriangle className="h-3 w-3 text-red-500 shrink-0" />}
      {task.dueDate && (
        <span className={`shrink-0 ${overdue ? 'text-red-500 font-medium' : 'text-muted-foreground'}`}>
          {formatDate(task.dueDate)}
        </span>
      )}
    </div>
  );
}
