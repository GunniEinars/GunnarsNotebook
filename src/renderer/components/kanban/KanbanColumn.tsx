import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { useDrop } from 'react-dnd';
import { KanbanCard } from './KanbanCard';
import type { Task, TaskStatus } from '@/shared/types';

interface KanbanColumnProps {
  status: TaskStatus;
  title: string;
  color: string;
  tasks: Task[];
  onDrop: (taskId: string, newStatus: TaskStatus) => Promise<void>;
  isDragging: boolean;
  setIsDragging: (dragging: boolean) => void;
  onTaskClick?: (task: Task) => void;
}

// memo prevents re-render when sibling columns change unrelated state.
// The custom comparator skips re-renders when isDragging flips but the
// column's own tasks and active state haven't changed.
export const KanbanColumn = memo(
  function KanbanColumn({
    status,
    title,
    color,
    tasks,
    onDrop,
    isDragging,
    setIsDragging,
    onTaskClick,
  }: KanbanColumnProps) {
    const { t } = useTranslation(['tasks', 'common']);
    const [{ isOver, canDrop }, drop] = useDrop({
      accept: 'TASK',
      drop: (item: { id: string; status: TaskStatus }) => {
        if (item.status !== status) {
          onDrop(item.id, status);
        }
      },
      collect: (monitor) => ({
        isOver: monitor.isOver(),
        canDrop: monitor.canDrop(),
      }),
    });

    const isActive = isOver && canDrop;

    return (
      <article
        aria-label={t('tasks:columnAriaLabel', { title, n: tasks.length })}
        className="flex-shrink-0 w-80 flex flex-col"
        style={{ height: 'calc(100vh - 260px)', minHeight: '320px' }}
      >
        {/* Sticky column header — stays in view as cards scroll */}
        <div
          className="flex-shrink-0 mb-3 flex items-center justify-between pb-2 bg-background"
          style={{ borderBottomColor: color, borderBottomWidth: '3px' }}
        >
          <h3 className="font-semibold text-lg">{title}</h3>
          <span
            className="text-sm text-muted-foreground bg-muted px-2 py-1 rounded"
            aria-label={t('tasks:tasksCountAriaLabel', { n: tasks.length })}
          >
            {tasks.length}
          </span>
        </div>

        {/* Independently scrollable card list */}
        <div
          ref={drop}
          role="list"
          aria-label={t('tasks:dropZoneAriaLabel', { title })}
          className={`flex-1 min-h-0 overflow-y-auto p-3 rounded-lg transition-colors ${
            isActive
              ? 'bg-primary/10 border-2 border-primary border-dashed'
              : isDragging
                ? 'bg-muted/50 border-2 border-dashed border-muted-foreground/25'
                : 'bg-muted/20'
          }`}
        >
          <div className="space-y-3">
            {tasks.length === 0 ? (
              <div role="status" className="text-center py-8 text-muted-foreground text-sm">
                {isDragging ? t('tasks:dropHereLabel') : t('tasks:noTasksTitle')}
              </div>
            ) : (
              tasks.map((task) => (
                <KanbanCard
                  key={task.id}
                  task={task}
                  setIsDragging={setIsDragging}
                  onTaskClick={onTaskClick}
                />
              ))
            )}
          </div>
        </div>
      </article>
    );
  },
  (prev, next) => {
    // Custom equality: skip re-render if only isDragging changed on a non-active column.
    // Columns that have the drag currently over them will re-render via useDrop collect.
    return (
      prev.tasks === next.tasks &&
      prev.isDragging === next.isDragging &&
      prev.status === next.status &&
      prev.title === next.title &&
      prev.color === next.color &&
      prev.onDrop === next.onDrop &&
      prev.onTaskClick === next.onTaskClick
    );
  }
);
