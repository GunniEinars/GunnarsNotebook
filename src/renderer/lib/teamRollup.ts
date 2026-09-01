/**
 * "Who's working on what" — task/contact rollup for the Team page.
 *
 * There is no `assigneeContactId` column linking a task to a contact row; a
 * task's `assignee` is a free-text field typed into EditTaskDialog. This is
 * option A from the Team page plan: match by name (trimmed, case-insensitive)
 * rather than adding a schema column and a picker UI everywhere a task is
 * edited. It is intentionally the cheap version — if free-text drift between
 * "Jón Sigurðsson" and "jon sigurdsson" (accents dropped) turns out to lose
 * real assignments, that is the signal to build option B (a real foreign key),
 * not a reason to add fuzzier matching here.
 *
 * Pure and IPC-free so the matching rule is unit-testable, same as
 * taskStatus.ts / riskStatus.ts.
 */

import type { Task } from '@/shared/types';
import { isOpenTask, isOverdueTask, isCompletedTask } from './taskStatus';

/** Trim + lowercase for a name comparison. Never strips accents — "Jón" and
 *  "jon" are different people until proven otherwise; silently merging them
 *  would misattribute work. */
function normalizeName(name: string | null | undefined): string {
  return (name ?? '').trim().toLowerCase();
}

/** Does this task's assignee refer to this contact? */
export function taskMatchesContact(
  task: Pick<Task, 'assignee'>,
  contactName: string
): boolean {
  const a = normalizeName(task.assignee);
  if (!a) return false;
  return a === normalizeName(contactName);
}

/** All tasks whose assignee (name-matched) is this contact. */
export function tasksForContact(tasks: Task[], contactName: string): Task[] {
  return tasks.filter((t) => taskMatchesContact(t, contactName));
}

/**
 * Tasks with an assignee that does not match any known internal contact —
 * either genuinely unassigned, or typed under a name/spelling the contact
 * register does not have. Surfaced separately so a typo doesn't just make
 * work disappear from the board.
 */
export function unmatchedTasks(tasks: Task[], contactNames: string[]): Task[] {
  const known = new Set(contactNames.map(normalizeName));
  return tasks.filter((t) => {
    const a = normalizeName(t.assignee);
    return !a || !known.has(a);
  });
}

export interface ContactWorkload {
  open: Task[];
  overdue: Task[];
  completedThisWeek: Task[];
}

/** One contact's current workload, split the same way the rest of the app
 *  counts "open"/"overdue"/"done" — never a bare `status !== 'done'` check. */
export function workloadForContact(tasks: Task[], contactName: string): ContactWorkload {
  const mine = tasksForContact(tasks, contactName);
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  return {
    open: mine.filter(isOpenTask),
    overdue: mine.filter((t) => isOverdueTask(t)),
    completedThisWeek: mine.filter(
      (t) => isCompletedTask(t) && typeof t.completedAt === 'number' && t.completedAt >= weekAgo
    ),
  };
}
