/**
 * `reschedule_project` through the real executor.
 *
 * The scheduling rules are unit-tested in `scheduling.test.ts`; this pins the
 * wiring — that a preview writes nothing, that a cycle refuses, and that an
 * applied re-baseline actually lands on the rows.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

// This suite dynamically imports the real executor/scheduler per test. On a
// loaded machine (a native acceptance build plus llama.cpp), that import can
// exceed the 30 s default and the first timeout cascades into "undefined
// execute" for the rest. A 60 s bound keeps the suite honest — a genuine hang
// still fails — without turning machine load into a product failure.
vi.setConfig({ testTimeout: 60_000 });

const PROJECT = '64517cf7-c161-4300-b131-af1733ba92c4';
const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;

const at = (isoDate: string) => {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
};

let tasks: any[] = [];

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'task:list':
      return args?.projectId ? tasks.filter((t) => t.projectId === args.projectId) : [...tasks];
    case 'project:list':
      return [{ id: PROJECT, name: 'Ölgerðin' }];
    case 'task:update': {
      const row = tasks.find((t) => t.id === args.id);
      if (!row) throw new Error('Task not found');
      Object.assign(row, args.data);
      return { ...row };
    }
    case 'task:get':
      return tasks.find((t) => t.id === args) ?? null;
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

beforeEach(() => {
  tasks = [
    { id: id(1), title: 'Forhönnun og teikningar', status: 'todo', startDate: at('2026-02-01'), dueDate: at('2026-02-20'), dependencies: [], projectId: PROJECT },
    { id: id(2), title: 'Útboð og samningagerð', status: 'todo', startDate: at('2026-03-01'), dueDate: at('2026-03-20'), dependencies: [id(1)], projectId: PROJECT },
    { id: id(3), title: 'Grunnvinnu og steypuvinna', status: 'todo', startDate: at('2026-04-01'), dueDate: at('2026-04-10'), dependencies: [id(2)], projectId: PROJECT },
  ];
  invoke.mockClear();
});

const run = async (name: string, args: Record<string, unknown>) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  return toolExecutor.execute({ name, args } as any, {
    mutationAuthority: testAuthority(['reschedule_project']),
  });
};

describe('reschedule_project', () => {
  it('writes a chain where each task follows the one it waits on', async () => {
    const res = await run('reschedule_project', { _projectName: 'Ölgerðin', startFrom: '2026-09-01' });

    expect(res.content).toContain('Re-baselined 3 task(s)');
    expect(tasks[1].startDate).toBeGreaterThan(tasks[0].dueDate);
    expect(tasks[2].startDate).toBeGreaterThan(tasks[1].dueDate);
    // And nothing is left in the past.
    for (const t of tasks) expect(t.dueDate).toBeGreaterThan(at('2026-08-31'));
  });

  it('preview shows the chain and writes nothing', async () => {
    const before = tasks.map((t) => ({ ...t }));
    const res = await run('reschedule_project', {
      _projectName: 'Ölgerðin',
      startFrom: '2026-09-01',
      preview: true,
    });

    expect(res.content).toContain('would move');
    expect(res.content).toContain('Nothing was changed');
    expect(res.metadata?.notApplied).toBe(true);
    expect(tasks).toEqual(before);
  });

  it('refuses a dependency loop and leaves every date alone', async () => {
    tasks[0].dependencies = [id(3)]; // close the loop
    const before = tasks.map((t) => ({ ...t }));

    const res = await run('reschedule_project', { _projectName: 'Ölgerðin', startFrom: '2026-09-01' });

    expect(res.content).toMatch(/loop/i);
    expect(res.content).toContain('Nothing was changed');
    expect(res.metadata?.notApplied).toBe(true);
    expect(tasks).toEqual(before);
  });

  it('leaves a done task in place while still scheduling around it', async () => {
    tasks[0].status = 'done';
    tasks[0].dueDate = at('2026-10-15');
    const doneStart = tasks[0].startDate;

    await run('reschedule_project', { _projectName: 'Ölgerðin', startFrom: '2026-09-01' });

    expect(tasks[0].startDate).toBe(doneStart);
    expect(tasks[0].dueDate).toBe(at('2026-10-15'));
    expect(tasks[1].startDate).toBeGreaterThan(at('2026-10-15'));
  });

  it('with no project named, refuses rather than re-baselining the only project', async () => {
    // P2-3 (3.79.20): a project-less global write must not silently pick the
    // only project in the workspace. An Active lifecycle is not user selection,
    // so the "one project exists, therefore resolve it" tier is gone. Naming the
    // project (or running from its page) still works — see the cases above.
    const res = await run('reschedule_project', { startFrom: '2026-09-01' });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed\.$/);
  });

  it('refuses an unreadable start date', async () => {
    const res = await run('reschedule_project', { _projectName: 'Ölgerðin', startFrom: 'whenever' });
    expect(res.metadata?.notApplied).toBe(true);
  });
});

describe('check_schedule', () => {
  it('names a task that starts before its predecessor finishes', async () => {
    tasks[1].startDate = at('2026-02-10'); // overlaps Forhönnun
    const res = await run('check_schedule', { _projectName: 'Ölgerðin' });

    expect(res.content).toContain('Starts before its predecessor finishes');
    expect(res.content).toContain('Útboð og samningagerð');
  });

  it('says so when no dependencies are set, instead of implying a re-baseline would be sound', async () => {
    for (const t of tasks) t.dependencies = [];
    const res = await run('check_schedule', { _projectName: 'Ölgerðin' });

    expect(res.content).toContain('No task has a predecessor set');
    expect(res.content).toMatch(/guesswork/i);
  });

  it('reports a clean programme plainly', async () => {
    for (const t of tasks) {
      t.startDate = at('2027-01-04');
      t.dueDate = at('2027-01-08');
      t.dependencies = [];
    }
    const res = await run('check_schedule', { _projectName: 'Ölgerðin' });
    expect(res.content).toContain('No inconsistencies found');
  });
});
