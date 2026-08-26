/**
 * A computed re-baseline, not a plausible one.
 *
 * Atlas used to pick dates that read well next to the titles, because no task
 * had a predecessor to reason from. These pin the rules that replace that: a
 * task starts after what it waits on, keeps the duration it already had, never
 * starts on a weekend, and a dependency loop is refused rather than quietly
 * broken to make the arithmetic work.
 */

import { describe, it, expect } from 'vitest';
import {
  rescheduleFrom,
  findViolations,
  topologicalOrder,
  nextWorkingDay,
  DAY_MS,
  type SchedulableTask,
} from '../lib/scheduling';

/** Local midnight for a plain date, so tests read like a calendar. */
const d = (iso: string) => {
  const [y, m, day] = iso.split('-').map(Number);
  return new Date(y, m - 1, day).getTime();
};
const iso = (ms: number) => {
  const x = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
};

const task = (
  id: string,
  title: string,
  start: string | null,
  due: string | null,
  dependencies: string[] = [],
  status = 'todo'
): SchedulableTask => ({
  id,
  title,
  startDate: start ? d(start) : null,
  dueDate: due ? d(due) : null,
  dependencies,
  status,
});

/** The Ölgerðin design→tender→build chain, all of it stale. */
const CHAIN: SchedulableTask[] = [
  task('t1', 'Forhönnun og teikningar', '2026-02-01', '2026-02-20'),
  task('t2', 'Útboð og samningagerð', '2026-03-01', '2026-03-20', ['t1']),
  task('t3', 'Grunnvinnu og steypuvinna', '2026-04-01', '2026-04-10', ['t2']),
];

describe('rescheduleFrom', () => {
  it('chains each task after the one it waits on', () => {
    const r = rescheduleFrom(CHAIN, d('2026-09-01'));
    expect(r.kind).toBe('ok');
    if (r.kind !== 'ok') return;

    const by = new Map(r.changes.map((c) => [c.id, c]));
    expect(iso(by.get('t1')!.toStart)).toBe('2026-09-01');
    // t2 cannot start until t1 has finished.
    expect(by.get('t2')!.toStart).toBeGreaterThan(by.get('t1')!.toDue);
    expect(by.get('t3')!.toStart).toBeGreaterThan(by.get('t2')!.toDue);
  });

  it('preserves each task’s duration instead of inventing one', () => {
    const r = rescheduleFrom(CHAIN, d('2026-09-01'));
    if (r.kind !== 'ok') throw new Error('expected ok');

    for (const c of r.changes) {
      const before = CHAIN.find((t) => t.id === c.id)!;
      const wasDays = Math.round((before.dueDate! - before.startDate!) / DAY_MS);
      const nowDays = Math.round((c.toDue - c.toStart) / DAY_MS);
      // Weekend snapping can add a day or two, never compress the activity.
      expect(nowDays).toBeGreaterThanOrEqual(wasDays);
      expect(nowDays).toBeLessThanOrEqual(wasDays + 3);
    }
  });

  it('never starts work on a weekend', () => {
    // 2026-09-05 is a Saturday.
    const r = rescheduleFrom(CHAIN, d('2026-09-05'));
    if (r.kind !== 'ok') throw new Error('expected ok');
    for (const c of r.changes) {
      expect([0, 6]).not.toContain(new Date(c.toStart).getDay());
    }
  });

  it('leaves a done task where it is, but still schedules around it', () => {
    const withDone: SchedulableTask[] = [
      task('t1', 'Forhönnun', '2026-02-01', '2026-10-15', [], 'done'),
      task('t2', 'Útboð', '2026-03-01', '2026-03-20', ['t1']),
    ];
    const r = rescheduleFrom(withDone, d('2026-09-01'));
    if (r.kind !== 'ok') throw new Error('expected ok');

    // History is untouched…
    expect(r.changes.find((c) => c.id === 't1')).toBeUndefined();
    expect(r.unchanged.some((t) => t.id === 't1')).toBe(true);
    // …and still gates the successor, which cannot start before 15 Oct.
    const t2 = r.changes.find((c) => c.id === 't2')!;
    expect(t2.toStart).toBeGreaterThan(d('2026-10-15'));
  });

  it('refuses a dependency loop rather than breaking one edge to make it fit', () => {
    const loop = [
      task('a', 'A', '2026-01-01', '2026-01-05', ['c']),
      task('b', 'B', '2026-01-06', '2026-01-10', ['a']),
      task('c', 'C', '2026-01-11', '2026-01-15', ['b']),
    ];
    const r = rescheduleFrom(loop, d('2026-09-01'));
    expect(r.kind).toBe('cycle');
    if (r.kind === 'cycle') {
      expect(r.message).toContain('Nothing was changed');
      expect(r.cycle).toHaveLength(3);
    }
  });

  it('ignores a dependency on a task outside the scope instead of stalling', () => {
    const orphan = [task('t9', 'Lagnir', '2026-04-01', '2026-04-20', ['deleted-task'])];
    const r = rescheduleFrom(orphan, d('2026-09-01'));
    expect(r.kind).toBe('ok');
    if (r.kind === 'ok') expect(iso(r.changes[0].toStart)).toBe('2026-09-01');
  });

  it('reports a task already sitting on the right dates as unchanged', () => {
    const first = rescheduleFrom(CHAIN, d('2026-09-01'));
    if (first.kind !== 'ok') throw new Error('expected ok');
    // Apply the result, then re-run: nothing should move a second time.
    const applied: SchedulableTask[] = CHAIN.map((t) => {
      const c = first.changes.find((x) => x.id === t.id);
      return c ? { ...t, startDate: c.toStart, dueDate: c.toDue } : t;
    });
    const second = rescheduleFrom(applied, d('2026-09-01'));
    if (second.kind !== 'ok') throw new Error('expected ok');
    expect(second.changes).toEqual([]);
  });

  it('only writes the tasks asked for, while the rest still constrain', () => {
    const r = rescheduleFrom(CHAIN, d('2026-09-01'), { only: new Set(['t3']) });
    if (r.kind !== 'ok') throw new Error('expected ok');
    expect(r.changes.map((c) => c.id)).toEqual(['t3']);
    // t3 is still placed after where t1→t2 would land, not at the floor.
    expect(r.changes[0].toStart).toBeGreaterThan(d('2026-09-20'));
  });
});

describe('findViolations', () => {
  it('names a task that starts before its predecessor finishes', () => {
    const bad = [
      task('t1', 'Forhönnun', '2026-09-01', '2026-10-30'),
      task('t2', 'Útboð', '2026-10-01', '2026-11-15', ['t1']),
    ];
    const v = findViolations(bad);
    expect(v).toHaveLength(1);
    expect(v[0].title).toBe('Útboð');
    expect(v[0].blockedByTitle).toBe('Forhönnun');
    expect(v[0].overlapDays).toBeGreaterThan(0);
  });

  it('says nothing about a schedule that is consistent', () => {
    expect(findViolations([
      task('t1', 'Forhönnun', '2026-09-01', '2026-09-30'),
      task('t2', 'Útboð', '2026-10-01', '2026-10-30', ['t1']),
    ])).toEqual([]);
  });
});

describe('topologicalOrder', () => {
  it('puts every predecessor before its dependent', () => {
    const r = topologicalOrder([CHAIN[2], CHAIN[0], CHAIN[1]]);
    expect(r.kind).toBe('ok');
    if (r.kind === 'ok') expect(r.order.map((t) => t.id)).toEqual(['t1', 't2', 't3']);
  });

  it('does not treat a self-dependency as a cycle', () => {
    // A model occasionally emits a task as its own predecessor. That is noise,
    // not a schedule with no solution.
    const r = topologicalOrder([task('t1', 'A', '2026-01-01', '2026-01-05', ['t1'])]);
    expect(r.kind).toBe('ok');
  });
});

describe('nextWorkingDay', () => {
  it('moves Saturday and Sunday to Monday and leaves weekdays alone', () => {
    expect(iso(nextWorkingDay(d('2026-09-05')))).toBe('2026-09-07'); // Sat → Mon
    expect(iso(nextWorkingDay(d('2026-09-06')))).toBe('2026-09-07'); // Sun → Mon
    expect(iso(nextWorkingDay(d('2026-09-04')))).toBe('2026-09-04'); // Fri stays
  });
});
