import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { useDrag } from 'react-dnd';
import { Card, CardContent } from '../ui/card';
import { Badge } from '../ui/badge';
import type { Task } from '@/shared/types';
import { Calendar, Clock, GripVertical } from 'lucide-react';

interface KanbanCardProps {
  task: Task;
  setIsDragging: (dragging: boolean) => void;
  onTaskClick?: (task: Task) => void;
}

import { priorityColors } from '../../lib/statusColors';
import { formatDate } from '../../lib/dateFormat';
import { isOpenTask } from '../../lib/taskStatus';

const PRIORITY_LABEL_KEY: Record<string, string> = {
  low: 'tasks:priorityLow',
  medium: 'tasks:priorityMedium',
  high: 'tasks:priorityHigh',
  critical: 'tasks:priorityCritical',
  urgent: 'tasks:priorityUrgent',
};
const PRIORITY_EMOJI: Record<string, string> = {
  low: '🟢', medium: '🟡', high: '🟠', critical: '🔴', urgent: '🔴',
};

export const KanbanCard = memo(function KanbanCard({
  task,
  setIsDragging,
  onTaskClick,
}: KanbanCardProps) {
  const { t } = useTranslation(['tasks', 'common']);
  const [{ isDragging }, drag] = useDrag({
    type: 'TASK',
    item: () => {
      setIsDragging(true);
      return { id: task.id, status: task.status };
    },
    end: () => {
      setIsDragging(false);
    },
    collect: (monitor) => ({
      isDragging: monitor.isDragging(),
    }),
  });

  const priority = priorityColors[task.priority] || priorityColors.medium;
  const priorityKey = PRIORITY_LABEL_KEY[task.priority] ? task.priority : 'medium';
  const priorityLabel = `${PRIORITY_EMOJI[priorityKey]} ${t(PRIORITY_LABEL_KEY[priorityKey])}`;
  const isOverdue = task.dueDate && new Date(task.dueDate) < new Date() && isOpenTask(task);

  const handleClick = (_e: React.MouseEvent) => {
    if (!isDragging && onTaskClick) {
      onTaskClick(task);
    }
  };

  return (
    <div ref={drag as any} style={{ touchAction: 'none' }}>
      <Card
        role="article"
        aria-label={`${t('tasks:kanbanTaskPrefix')}: ${task.title}, ${t('common:priority')}: ${priorityLabel}${task.dueDate ? ', ' + t('tasks:printColDue') + ': ' + formatDate(task.dueDate) : ''}`}
        className={`cursor-grab active:cursor-grabbing transition-all hover:shadow-md select-none ${
          isDragging ? 'opacity-50 rotate-2 scale-95 shadow-lg' : 'opacity-100'
        } ${onTaskClick ? 'cursor-pointer hover:border-primary/50' : ''}`}
        onClick={handleClick}
      >
        <CardContent className="p-4">
          <div className="space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 flex-1">
                <GripVertical
                  className="h-4 w-4 text-muted-foreground flex-shrink-0"
                  aria-hidden="true"
                />
                <h4 className="font-semibold text-sm leading-tight flex-1">{task.title}</h4>
              </div>
              <Badge
                className={priority.color}
                variant="outline"
                aria-label={`${t('common:priority')}: ${priorityLabel}`}
              >
                {priorityLabel}
              </Badge>
            </div>

            {task.description && (
              <p className="text-xs text-muted-foreground line-clamp-2 pl-6">{task.description}</p>
            )}

            <div
              className="flex items-center gap-3 text-xs text-muted-foreground pt-2 pl-6"
              role="list"
              aria-label={t('tasks:taskDetailsLabel')}
            >
              {task.dueDate && (
                <div
                  className={`flex items-center gap-1 ${isOverdue ? 'text-red-500 font-semibold' : ''}`}
                  role="listitem"
                >
                  <Calendar className="h-3 w-3" aria-hidden="true" />
                  <span>{formatDate(task.dueDate)}</span>
                  {isOverdue && (
                    <span className="text-red-500" aria-label={t('tasks:overdueOption')}>
                      ⚠️
                    </span>
                  )}
                </div>
              )}
              {task.estimatedHours && (
                <div className="flex items-center gap-1" role="listitem">
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  <span>{task.estimatedHours}h</span>
                </div>
              )}
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
});
