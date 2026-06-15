import { useState, useCallback, useMemo } from 'react';
import { KanbanColumn } from './KanbanColumn';
import type { Task, TaskStatus } from '@/shared/types';

interface KanbanBoardProps {
  tasks: Task[];
  onTaskUpdate: (taskId: string, updates: Partial<Task>) => Promise<void>;
  onTaskClick?: (task: Task) => void;
}

const columns: { id: TaskStatus; title: string; color: string }[] = [
  { id: 'todo', title: 'To Do', color: '#6366f1' },
  { id: 'in-progress', title: 'In Progress', color: '#f59e0b' },
  { id: 'review', title: 'Review', color: '#8b5cf6' },
  { id: 'done', title: 'Done', color: '#10b981' },
];

export function KanbanBoard({ tasks, onTaskUpdate, onTaskClick }: KanbanBoardProps) {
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
    <section aria-label="Kanban board" className="flex gap-4 overflow-x-auto pb-4">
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
