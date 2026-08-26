/**
 * Forward-pass scheduling from real task dependencies.
 *
 * Atlas used to "re-sequence the critical path" by picking dates that looked
 * plausible next to the titles — because no task had a predecessor to reason
 * from (`task_create` hardcoded an empty list, `task_update` dropped incoming
 * ones). Now that dependencies are writable, a re-baseline can be COMPUTED: each
 * task starts after everything it waits on has finished, and keeps the duration
 * it already had.
 *
 * The rules this encodes, and why:
 *
 *   • A `done` or `archived` task never moves. It is settled, and settled work
 *     still constrains what follows it.
 *   • Duration is preserved, not invented. If "Útboð" was a 45-day activity it
 *     stays a 45-day activity when it slides.
 *   • Work does not start on a weekend. A construction programme that has a
 *     package starting on a Sunday is one nobody trusts.
 *   • A dependency cycle is REFUSED, never broken arbitrarily. Silently
 *     dropping an edge to make the maths work would produce a schedule that
 *     looks authoritative and is wrong.
 *
 * Pure by design — no IPC, no clock beyond what the caller passes — so every
 * rule above is unit-testable.
 */

import { isTerminalStatus } from './taskStatus';

export const DAY_MS = 86_400_000;

export interface SchedulableTask {
  id: string;
  title: string;
  startDate: number | null;
  dueDate: number | null;
  dependencies?: string[];
  status?: string;
}

export interface ScheduleChange {
  id: string;
  title: string;
  fromStart: number | null;
  fromDue: number | null;
  toStart: number;
  toDue: number;
}

export interface DependencyViolation {
  id: string;
  title: string;
  /** The predecessor that finishes too late. */
  blockedBy: string;
  blockedByTitle: string;
  /** How many days the successor starts before its predecessor ends. */
  overlapDays: number;
}

export type ScheduleResult =
  | { kind: 'ok'; changes: ScheduleChange[]; unchanged: SchedulableTask[] }
  | { kind: 'cycle'; message: string; cycle: string[] };

/** Default span for a task with no usable dates, in days. */
const DEFAULT_DURATION_DAYS = 5;

/**
 * Off the board, so it does not move — but its finish date still gates what
 * follows. `archived` counts here as well as `done`: shelved work is not
 * rescheduled, and pretending otherwise would drag live tasks out behind it.
 */
const isFixed = (t: SchedulableTask) => isTerminalStatus(t.status);

/** Midnight local, so day arithmetic never drifts on a DST boundary. */
function atMidnight(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Push Sat/Sun to the following Monday. */
export function nextWorkingDay(ms: number): number {
  const d = new Date(atMidnight(ms));
  const day = d.getDay();
  if (day === 6) d.setDate(d.getDate() + 2); // Saturday
  else if (day === 0) d.setDate(d.getDate() + 1); // Sunday
  return d.getTime();
}

/** Calendar-day span a task currently occupies; never less than one day. */
function durationDays(t: SchedulableTask): number {
  if (typeof t.startDate === 'number' && typeof t.dueDate === 'number' && t.dueDate >= t.startDate) {
    return Math.max(1, Math.round((atMidnight(t.dueDate) - atMidnight(t.startDate)) / DAY_MS));
  }
  return DEFAULT_DURATION_DAYS;
}

/**
 * Order tasks so every predecessor comes before its dependents.
 * Returns the cycle instead when one exists — Kahn's algorithm leaves exactly
 * the cyclic nodes unemitted.
 */
export function topologicalOrder(
  tasks: SchedulableTask[]
): { kind: 'ok'; order: SchedulableTask[] } | { kind: 'cycle'; cycle: string[] } {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const indegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const t of tasks) {
    // Only edges to tasks in this set count — a dependency on a deleted or
    // out-of-scope task must not stall the whole schedule.
    const deps = (t.dependencies ?? []).filter((d) => byId.has(d) && d !== t.id);
    indegree.set(t.id, deps.length);
    for (const d of deps) {
      const list = dependents.get(d);
      if (list) list.push(t.id);
      else dependents.set(d, [t.id]);
    }
  }

  const queue = tasks.filter((t) => (indegree.get(t.id) ?? 0) === 0).map((t) => t.id);
  const order: SchedulableTask[] = [];

  while (queue.length > 0) {
    const id = queue.shift()!;
    order.push(byId.get(id)!);
    for (const next of dependents.get(id) ?? []) {
      const left = (indegree.get(next) ?? 0) - 1;
      indegree.set(next, left);
      if (left === 0) queue.push(next);
    }
  }

  if (order.length !== tasks.length) {
    const cycle = tasks.filter((t) => !order.includes(t)).map((t) => t.id);
    return { kind: 'cycle', cycle };
  }
  return { kind: 'ok', order };
}

/**
 * Tasks that start on or before a predecessor's finish. Read-only — this is
 * what makes a bad hand-entered date visible without moving anything.
 */
export function findViolations(tasks: SchedulableTask[]): DependencyViolation[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const out: DependencyViolation[] = [];

  for (const t of tasks) {
    if (typeof t.startDate !== 'number') continue;
    for (const depId of t.dependencies ?? []) {
      const dep = byId.get(depId);
      if (!dep || typeof dep.dueDate !== 'number') continue;
      const gap = atMidnight(t.startDate) - atMidnight(dep.dueDate);
      if (gap <= 0) {
        out.push({
          id: t.id,
          title: t.title,
          blockedBy: dep.id,
          blockedByTitle: dep.title,
          overlapDays: Math.round(-gap / DAY_MS) + 1,
        });
      }
    }
  }
  return out;
}

/**
 * Re-baseline forward from a date.
 *
 * @param tasks     the scope being re-baselined (usually one project)
 * @param startFrom earliest date any movable task may start
 * @param opts.only restrict writes to these ids; others still constrain
 */
export function rescheduleFrom(
  tasks: SchedulableTask[],
  startFrom: number,
  opts?: { only?: Set<string> }
): ScheduleResult {
  const sorted = topologicalOrder(tasks);
  if (sorted.kind === 'cycle') {
    const names = sorted.cycle
      .map((id) => tasks.find((t) => t.id === id)?.title ?? id)
      .slice(0, 6);
    return {
      kind: 'cycle',
      cycle: sorted.cycle,
      message:
        `These tasks depend on each other in a loop, so there is no order that satisfies them: ` +
        `${names.map((n) => `"${n}"`).join(' → ')}. Nothing was changed. ` +
        `Remove one of the dependencies and ask again.`,
    };
  }

  const floor = nextWorkingDay(startFrom);
  // Finish date per task as scheduled so far, so successors can read it.
  const finishAt = new Map<string, number>();
  const changes: ScheduleChange[] = [];
  const unchanged: SchedulableTask[] = [];

  for (const t of sorted.order) {
    // History does not move, but it still gates what comes after it.
    if (isFixed(t)) {
      if (typeof t.dueDate === 'number') finishAt.set(t.id, atMidnight(t.dueDate));
      unchanged.push(t);
      continue;
    }

    let earliest = floor;
    for (const depId of t.dependencies ?? []) {
      const depFinish = finishAt.get(depId);
      if (typeof depFinish === 'number') earliest = Math.max(earliest, depFinish + DAY_MS);
    }
    const newStart = nextWorkingDay(earliest);
    const newDue = nextWorkingDay(newStart + durationDays(t) * DAY_MS);
    finishAt.set(t.id, newDue);

    if (opts?.only && !opts.only.has(t.id)) {
      unchanged.push(t);
      continue;
    }
    // Nothing to write if it already sits exactly there.
    if (
      typeof t.startDate === 'number' &&
      typeof t.dueDate === 'number' &&
      atMidnight(t.startDate) === newStart &&
      atMidnight(t.dueDate) === newDue
    ) {
      unchanged.push(t);
      continue;
    }

    changes.push({
      id: t.id,
      title: t.title,
      fromStart: t.startDate,
      fromDue: t.dueDate,
      toStart: newStart,
      toDue: newDue,
    });
  }

  return { kind: 'ok', changes, unchanged };
}
