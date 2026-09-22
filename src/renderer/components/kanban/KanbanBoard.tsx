import { useState, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { KanbanColumn } from './KanbanColumn';
import type { Task, TaskStatus } from '@/shared/types';

interface KanbanBoardProps {
  tasks: Task[];
  onTaskUpdate: (taskId: string, updates: Partial<Task>) => Promise<void>;
  onTaskClick?: (task: Task) => void;
}

function getColumns(t: (key: string, opts?: any) => string): { id: TaskStatus; title: string; color: string }[] {
  return [
    { id: 'todo', title: t('tasks:statusTodoOption'), color: '#6366f1' },
    { id: 'in-progress', title: t('tasks:statusInProgressOption'), color: '#f59e0b' },
    { id: 'blocked', title: t('tasks:statusBlockedOption'), color: '#ef4444' },
    { id: 'review', title: t('tasks:statusReviewLabel'), color: '#8b5cf6' },
    { id: 'done', title: t('tasks:statusDoneOption'), color: '#10b981' },
  ];
}

export function KanbanBoard({ tasks, onTaskUpdate, onTaskClick }: KanbanBoardProps) {
  const { t } = useTranslation(['tasks', 'common']);
  const columns = useMemo(() => getColumns(t), [t]);
  const [isDragging, setIsDragging] = useState(false);

  // Stable drop handler — only recreated when onTaskUpdate identity changes
  const handleDrop = useCallback(
    async (taskId: string, newStatus: TaskStatus) => {
      await onTaskUpdate(taskId, { status: newStatus, kanbanColumn: newStatus });
    },
    [onTaskUpdate]
  );

  // Single O(n) pass to group tasks by status — avoids 4 separate .filter() calls per render
  const tasksByStatus = useMemo(() => {
    const map: Partial<Record<TaskStatus, Task[]>> = {};
    for (const col of columns) map[col.id] = [];
    for (const task of tasks) {
      const bucket = map[task.status];
      if (bucket) bucket.push(task);
    }
    return map as Record<TaskStatus, Task[]>;
  }, [tasks]);

  return (
    <section aria-label={t('tasks:kanbanBoardTab')} className="flex gap-4 overflow-x-auto pb-4">
      {columns.map((column) => (
        <KanbanColumn
          key={column.id}
          status={column.id}
          title={column.title}
          color={column.color}
          tasks={tasksByStatus[column.id]}
          onDrop={handleDrop}
          isDragging={isDragging}
          setIsDragging={setIsDragging}
          onTaskClick={onTaskClick}
        />
      ))}
    </section>
  );
}
