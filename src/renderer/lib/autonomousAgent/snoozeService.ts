/**
 * Snooze Service — Task-level snooze for the autonomous agent
 *
 * When the agent repeatedly flags an overdue or stalled task, the user can snooze
 * it for N days. Snoozed tasks are excluded from the observation layer so the agent
 * won't act on them until the snooze expires.
 *
 * Storage: localStorage (small footprint, no Rust command needed)
 */

const SNOOZE_KEY = 'autonomous_agent_snoozed_tasks';

export interface SnoozedTask {
  taskId: string;
  projectId: string;
  taskTitle: string;
  snoozedUntil: number; // ms timestamp
  snoozedAt: number;
}

/** Snooze a task for `days` days. Overwrites any existing snooze for the same task. */
export function snoozeTask(
  taskId: string,
  projectId: string,
  taskTitle: string,
  days: number
): void {
  const all = _loadAll();
  const idx = all.findIndex((t) => t.taskId === taskId);
  const entry: SnoozedTask = {
    taskId,
    projectId,
    taskTitle,
    snoozedUntil: Date.now() + days * 24 * 60 * 60 * 1000,
    snoozedAt: Date.now(),
  };
  if (idx >= 0) {
    all[idx] = entry;
  } else {
    all.push(entry);
  }
  _save(all);
}

/** Remove a snooze for a task (wake it up early). */
export function unsnoozeTask(taskId: string): void {
  _save(_loadAll().filter((t) => t.taskId !== taskId));
}

/** Returns true if the task is currently snoozed (snooze not expired). */
export function isTaskSnoozed(taskId: string): boolean {
  const now = Date.now();
  return _loadAll().some((t) => t.taskId === taskId && t.snoozedUntil > now);
}

/** Returns all non-expired snoozed tasks. */
export function getSnoozedTasks(): SnoozedTask[] {
  const now = Date.now();
  return _loadAll().filter((t) => t.snoozedUntil > now);
}

/** Remove expired snooze entries from storage. */
export function purgeSnoozedTasks(): void {
  _save(getSnoozedTasks());
}

// ── Private helpers ────────────────────────────────────────────────────────────

function _loadAll(): SnoozedTask[] {
  try {
    const raw = localStorage.getItem(SNOOZE_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as SnoozedTask[];
  } catch {
    return [];
  }
}

function _save(tasks: SnoozedTask[]): void {
  try {
    localStorage.setItem(SNOOZE_KEY, JSON.stringify(tasks));
  } catch {
    // Non-critical
  }
}
