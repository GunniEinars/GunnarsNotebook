/**
 * Reproduces the Ölgerðin incident against the real executor.
 *
 * Sixteen `update_task` calls, each naming a different task by title and none
 * carrying an id. Every one of them reported success — and every one wrote to
 * the same row, because the resolver fell back to "the most recently updated
 * task" and each write made that row the most recent. One task was renamed and
 * re-dated sixteen times; fifteen were never touched.
 *
 * The resolver is unit-tested separately; this pins the wiring inside
 * toolExecutor, which is where the bug actually lived.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

interface Row {
  id: string;
  title: string;
  projectId: string;
  dueDate: number | null;
  updatedAt: number;
}

let tasks: Row[] = [];
let projects: Array<{ id: string; name: string; updatedAt: number }> = [];
let clock = 1000;

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'task:list': {
      if (args?.projectId) return tasks.filter((t) => t.projectId === args.projectId);
      return [...tasks];
    }
    case 'project:list':
      return [...projects];
    case 'task:update': {
      const row = tasks.find((t) => t.id === args.id);
      if (!row) return null;
      Object.assign(row, args.data);
      row.updatedAt = ++clock; // the write makes this row the most recent
      return { ...row };
    }
    case 'task:get':
      return tasks.find((t) => t.id === args) ?? null;
    default:
      return null;
  }
});

import { testAuthority } from './helpers/testAuthority';

const withAuth = (exec: any, call: any, ctx: any = {}) =>
  exec.execute(call, { mutationAuthority: testAuthority(['update_task', 'update_tasks', 'create_task']), ...(ctx ?? {}) });

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

const OLGERDIN = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
/** Real ids are UUIDs. A non-UUID in the id field is deliberately treated as a
 *  name, because models routinely put a title there. */
const taskId = (i: number) => `${String(i).repeat(8)}-1111-4111-8111-111111111111`;
const TITLES = [
  'Forhönnun og frumhönnun',
  'Vinnuteikningar og sérhönnun',
  'Útboð og samningagerð',
  'Innkaup á efni og búnaði',
  'Jarðvinna og undirstöður',
  'Stálgrind og útveggir',
];
const NEW_DUE = [
  '2026-09-15',
  '2026-10-15',
  '2026-10-30',
  '2026-11-15',
  '2026-12-15',
  '2027-01-30',
];

beforeEach(() => {
  clock = 1000;
  projects = [{ id: OLGERDIN, name: 'Ölgerðin', updatedAt: 1 }];
  tasks = TITLES.map((title, i) => ({
    id: taskId(i),
    title,
    projectId: OLGERDIN,
    dueDate: 1_700_000_000_000, // the stale 2023-era baseline
    updatedAt: 100 + i,
  }));
  invoke.mockClear();
});

describe('update_task targeting', () => {
  it('writes each title-only update to its own row', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');

    for (let i = 0; i < TITLES.length; i++) {
      const res = await withAuth(toolExecutor, {
        name: 'update_task',
        args: { title: TITLES[i], dueDate: NEW_DUE[i], _projectName: 'Ölgerðin' },
      } as any);
      expect(res.content, `call ${i} failed: ${res.content}`).toContain('Updated');
    }

    // The bug: one row written six times, five untouched.
    const written = tasks.filter((t) => t.dueDate !== 1_700_000_000_000);
    expect(written).toHaveLength(TITLES.length);

    // Every row keeps its own title — a lookup title must never be applied as a rename.
    expect(tasks.map((t) => t.title)).toEqual(TITLES);

    // And every row got a distinct new date, in order.
    const dates = tasks.map((t) => new Date(t.dueDate as number).toISOString().split('T')[0]);
    expect(dates).toEqual(NEW_DUE);
  });

  it('refuses an ambiguous title instead of guessing a row', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    tasks.push({
      id: taskId(7),
      title: 'Úttekt á lagnakerfum',
      projectId: OLGERDIN,
      dueDate: 1_700_000_000_000,
      updatedAt: 500,
    });
    tasks.push({
      id: taskId(8),
      title: 'Úttekt á rafkerfum',
      projectId: OLGERDIN,
      dueDate: 1_700_000_000_000,
      updatedAt: 501,
    });

    const res = await withAuth(toolExecutor, {
      name: 'update_task',
      args: { title: 'Úttekt', dueDate: '2027-04-30' },
    } as any);

    expect(res.content).toContain('matches 2');
    expect(res.content).toContain(taskId(7));
    // Nothing may have been written.
    expect(tasks.every((t) => t.dueDate === 1_700_000_000_000)).toBe(true);
  });

  it('says nothing was changed when the title matches no task', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const before = tasks.map((t) => ({ ...t }));

    const res = await withAuth(toolExecutor, {
      name: 'update_task',
      args: { title: 'Verk sem er ekki til', dueDate: '2027-01-01' },
    } as any);

    expect(res.content).toContain('Nothing was changed');
    expect(tasks).toEqual(before);
  });

  it('renames only when an id identifies the row', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, {
      name: 'update_task',
      args: { id: taskId(2), title: 'Útboð og samningagerð (endurskoðað)' },
    } as any);

    expect(res.content).toContain('renamed to');
    expect(tasks.find((t) => t.id === taskId(2))!.title).toBe(
      'Útboð og samningagerð (endurskoðað)'
    );
    // Every other row keeps its original title.
    const others = tasks.filter((t) => t.id !== taskId(2));
    expect(others.map((t) => t.title)).toEqual(TITLES.filter((_, i) => i !== 2));
  });

  it('reports dates as dates, not raw epoch milliseconds', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, {
      name: 'update_task',
      args: { targetName: TITLES[0], dueDate: '2026-09-15' },
    } as any);

    expect(res.content).toContain('2026-09-15');
    expect(res.content).not.toMatch(/\b1\d{12}\b/);
  });
});
