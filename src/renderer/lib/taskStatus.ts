/**
 * What "open" means for a task — in one place.
 *
 * The check `task.status !== 'done'` was written out 51 times across the
 * renderer: overdue counts, health scores, the Atlas workspace snapshot, the
 * dashboard, the Gantt, every register widget. That duplication is not a style
 * problem, it is why the app had no way to shelve a task. Adding any second
 * terminal status would have silently made archived work count as open in all
 * 51 places at once — inflating overdue counts and dragging the health score
 * down for tasks nobody intends to do.
 *
 * So Atlas did the only thing it could when asked to clear a stale backlog: it
 * marked legacy tasks `done`. They were never done. That quietly corrupts
 * completion metrics, project health history, and any report built on them.
 *
 * `archived` is the honest terminal state: the work is off the board without
 * claiming it happened. Ask this module, never the string.
 */

export const TASK_STATUSES = ['todo', 'in-progress', 'review', 'blocked', 'done', 'archived'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/**
 * Statuses that take a task off the board.
 *   • `done`     — it happened.
 *   • `archived` — it will not happen, and that is a decision, not an outcome.
 * Neither is overdue, neither is open, and only `done` counts as completed.
 */
export const TERMINAL_STATUSES: ReadonlySet<string> = new Set(['done', 'archived']);

/** Off the board — do not count it as outstanding work. */
export function isTerminalStatus(status: string | null | undefined): boolean {
  return TERMINAL_STATUSES.has((status ?? '').trim().toLowerCase());
}

/** Still outstanding. The replacement for `status !== 'done'`. */
export function isOpenTask(task: { status?: string | null } | null | undefined): boolean {
  return !isTerminalStatus(task?.status);
}

/**
 * Completed work. Deliberately NOT the inverse of `isOpenTask` — an archived
 * task is neither open nor completed, and counting it as done is exactly the
 * corruption this module exists to stop.
 */
export function isCompletedTask(task: { status?: string | null } | null | undefined): boolean {
  return (task?.status ?? '').trim().toLowerCase() === 'done';
}

/** Past its due date and still outstanding. */
export function isOverdueTask(
  task: { status?: string | null; dueDate?: number | string | null } | null | undefined,
  now: number = Date.now()
): boolean {
  if (!task || !isOpenTask(task)) return false;
  const due = task.dueDate;
  if (due === null || due === undefined || due === '') return false;
  const ms = typeof due === 'number' ? due : new Date(due).getTime();
  return Number.isFinite(ms) && ms < now;
}

/** Map the many things a model or an import calls a status onto ours. */
export function normalizeTaskStatus(raw: string | undefined | null): TaskStatus {
  if (!raw) return 'todo';
  const s = String(raw).toLowerCase().replace(/_/g, '-').trim();
  if (s === 'in-progress' || s === 'in progress' || s === 'inprogress' || s === 'active' || s === 'doing')
    return 'in-progress';
  if (s === 'done' || s === 'completed' || s === 'complete' || s === 'finished' || s === 'closed')
    return 'done';
  if (s === 'archived' || s === 'archive' || s === 'shelved' || s === 'cancelled' || s === 'canceled' || s === 'dropped')
    return 'archived';
  if (s === 'review' || s === 'in-review' || s === 'in review' || s === 'reviewing') return 'review';
  if (s === 'blocked' || s === 'block' || s === 'on-hold' || s === 'on hold' || s === 'waiting')
    return 'blocked';
  return 'todo';
}
