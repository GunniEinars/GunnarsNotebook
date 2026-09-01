/**
 * "Who's working on what" is a name match against free-text `assignee`, not a
 * foreign key. These tests pin the exact matching rule (trim + lowercase,
 * never accent-stripped) and the split into open/overdue/completed-this-week
 * that the Team page renders per contact.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  taskMatchesContact,
  tasksForContact,
  unmatchedTasks,
  workloadForContact,
} from '../lib/teamRollup';
import type { Task } from '@/shared/types';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 7, 26);

function task(overrides: Partial<Task>): Task {
  return {
    id: overrides.id ?? 'task-1',
    projectId: 'proj-1',
    title: 'Task',
    description: '',
    status: 'todo',
    priority: 'medium',
    assignee: null,
    estimatedHours: null,
    actualHours: null,
    dependencies: [],
    tags: [],
    dueDate: null,
    startDate: null,
    kanbanColumn: 'todo',
    sortOrder: 0,
    completedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    metadata: undefined,
    ...overrides,
  };
}

describe('taskMatchesContact', () => {
  it('matches trimmed, case-insensitive', () => {
    expect(taskMatchesContact(task({ assignee: '  Jón Sigurðsson ' }), 'jón sigurðsson')).toBe(true);
    expect(taskMatchesContact(task({ assignee: 'JÓN SIGURÐSSON' }), 'Jón Sigurðsson')).toBe(true);
  });

  it('does not strip accents — different spelling is a different person until proven otherwise', () => {
    expect(taskMatchesContact(task({ assignee: 'Jon Sigurdsson' }), 'Jón Sigurðsson')).toBe(false);
  });

  it('never matches a blank assignee', () => {
    expect(taskMatchesContact(task({ assignee: null }), '')).toBe(false);
    expect(taskMatchesContact(task({ assignee: '' }), 'Anyone')).toBe(false);
  });
});

describe('tasksForContact / unmatchedTasks', () => {
  const tasks = [
    task({ id: 't1', assignee: 'Jón Sigurðsson' }),
    task({ id: 't2', assignee: 'jón sigurðsson' }),
    task({ id: 't3', assignee: 'Páll Vídalín' }),
    task({ id: 't4', assignee: null }),
    task({ id: 't5', assignee: 'Ónefndur Verktaki' }),
  ];

  it('collects every task matching the contact, regardless of case', () => {
    const mine = tasksForContact(tasks, 'Jón Sigurðsson');
    expect(mine.map((t) => t.id).sort()).toEqual(['t1', 't2']);
  });

  it('surfaces unassigned AND unrecognised-name tasks separately, never silently drops them', () => {
    const known = ['Jón Sigurðsson', 'Páll Vídalín'];
    const unmatched = unmatchedTasks(tasks, known);
    expect(unmatched.map((t) => t.id).sort()).toEqual(['t4', 't5']);
  });
});

describe('workloadForContact', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('splits into open, overdue and completed-this-week using taskStatus.ts, never a bare status check', () => {
    const tasks = [
      task({ id: 'open', assignee: 'Jón', status: 'todo' }),
      task({ id: 'overdue', assignee: 'Jón', status: 'todo', dueDate: NOW - 5 * DAY }),
      task({ id: 'done-recent', assignee: 'Jón', status: 'done', completedAt: NOW - 2 * DAY }),
      task({ id: 'done-old', assignee: 'Jón', status: 'done', completedAt: NOW - 30 * DAY }),
      task({ id: 'archived', assignee: 'Jón', status: 'archived' }),
      task({ id: 'not-mine', assignee: 'Someone Else', status: 'todo', dueDate: NOW - 5 * DAY }),
    ];

    const workload = workloadForContact(tasks, 'Jón');
    expect(workload.open.map((t) => t.id).sort()).toEqual(['open', 'overdue']);
    expect(workload.overdue.map((t) => t.id)).toEqual(['overdue']);
    expect(workload.completedThisWeek.map((t) => t.id)).toEqual(['done-recent']);
    // archived is terminal but not completed — it must appear in neither bucket.
    expect(workload.open.some((t) => t.id === 'archived')).toBe(false);
    expect(workload.completedThisWeek.some((t) => t.id === 'archived')).toBe(false);
  });
});
