/**
 * A READ must never turn "I could not identify the project" into "there are no
 * tasks".
 *
 * Reported live, global Atlas, read-only question:
 *
 *   "Hversu morg opin verkefni eru a G9 - Olgerdin? Ekki breyta neinu, bara svara."
 *
 * Atlas ran `list_tasks`, echoed the project name back correctly, and answered
 * that G9 had NO open tasks. The project held 34 tasks (14 todo, 12 in-progress,
 * 8 done). The Tasks page and `task:list` both returned the real rows.
 *
 * The cause was in the renderer, not the database: `list_tasks` resolved a
 * project name with `resolveWriteTarget`, and when that refused (the user's
 * ASCII "Olgerdin" does not match the stored "Ölgerðin"; "G9" alone matches two
 * projects) the handler SILENTLY left the unresolved name in `projectId` and
 * called `task:list` with it. SQLite compared `project_id = 'G9 - Olgerdin'`,
 * matched nothing, and the tool answered "No tasks found." — a valid-looking
 * empty result built on a failed resolution.
 *
 * These tests pin the contract: resolve exactly or refuse, filter statuses in
 * the app, state the counts explicitly, and never turn a failure into a zero.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const G9 = '64517cf7-c161-4300-b131-af1733ba92c4';
const OTHER_G9 = '222b0aa7-a5fb-4c0f-aa8c-f60461478fd1';
const EMPTY = '11111111-1111-4111-8111-111111111111';

const projects = [
  { id: G9, name: 'G9 - Ölgerðin' },
  { id: OTHER_G9, name: 'G9 - Framleiðslusalur Endurnýjun á framleiðslusal' },
  { id: EMPTY, name: 'Empty Project' },
];

const mkTask = (n: number, status: string, projectId = G9) => ({
  id: `${String(n).padStart(8, '0')}-1111-4111-8111-111111111111`,
  projectId,
  title: `Task ${n}`,
  status,
  priority: 'medium',
  dueDate: null,
});

let tasks: any[] = [];
let backendFailure: string | null = null;

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'project:list':
      return projects.map((p) => ({ ...p }));
    case 'task:list': {
      if (backendFailure) throw new Error(backendFailure);
      const rows = args?.projectId
        ? tasks.filter((t) => t.projectId === args.projectId)
        : [...tasks];
      return rows.map((t) => ({ ...t }));
    }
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

beforeEach(async () => {
  const { __resetReadRetryGuardForTests } = await import('../lib/atlasRuntime/readRetryGuard');
  __resetReadRetryGuardForTests();
  backendFailure = null;
  let n = 0;
  tasks = [
    ...Array.from({ length: 14 }, () => mkTask(++n, 'todo')),
    ...Array.from({ length: 12 }, () => mkTask(++n, 'in-progress')),
    ...Array.from({ length: 8 }, () => mkTask(++n, 'done')),
    ...Array.from({ length: 5 }, () => mkTask(++n, 'todo', OTHER_G9)),
  ];
  tasks[0].priority = 'high';
  invoke.mockClear();
});

const run = async (args: Record<string, unknown>, context: Record<string, unknown> = {}) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  return toolExecutor.execute({ name: 'list_tasks', args } as any, {
    turnId: `turn-${Math.random()}`,
    ...context,
  });
};

describe('list_tasks: project identity and grounded counts', () => {
  it('resolves the ASCII spelling of an Icelandic project name and returns its real rows', async () => {
    const res = await run({ projectId: 'G9 - Olgerdin' });

    expect(res.content).not.toContain('No tasks found');
    expect(res.content).toContain('Total 34');
    expect(res.content).toContain('OPEN 26');
    expect(res.content).toContain('todo 14');
    expect(res.content).toContain('in-progress 12');
    expect(res.content).toContain('done 8');
    // The OTHER project's five tasks must never be counted.
    expect(res.content).not.toContain('Task 39');
  });

  it('refuses an ambiguous project reference instead of querying with a name', async () => {
    const res = await run({ projectId: 'G9' });

    expect(res.content).toContain('Could not identify which project');
    expect(res.content).toContain('Which project');
    expect(res.content).toContain(G9);
    expect(res.content).toContain(OTHER_G9);
    expect(res.content).not.toContain('No tasks found');
    // A failed resolution must not reach the database as a fake project id.
    const taskCalls = invoke.mock.calls.filter(([c]) => c === 'task:list');
    expect(taskCalls).toHaveLength(0);
  });

  it('refuses an unknown project loudly and never reports zero', async () => {
    const res = await run({ projectId: 'No Such Project' });

    expect(res.content).toContain('Could not identify the project');
    expect(res.content).not.toContain('No tasks found');
    expect(invoke.mock.calls.filter(([c]) => c === 'task:list')).toHaveLength(0);
  });

  it('filters open work with the shared status predicate', async () => {
    const res = await run({ projectId: G9, status: 'open' });

    expect(res.content).toContain('Found 26 tasks');
    expect(res.content).toContain('todo 14');
    expect(res.content).toContain('in-progress 12');
    expect(res.content).not.toMatch(/^- \[done\]/m);
  });

  it('normalises the model spelling "in_progress" to the canonical status', async () => {
    const res = await run({ projectId: G9, status: 'in_progress' });

    expect(res.content).toContain('Found 12 tasks');
    expect(res.content).toContain('in-progress 12');
  });

  it('filters priority against the register vocabulary', async () => {
    const res = await run({ projectId: G9, priority: 'high' });

    expect(res.content).toContain('Found 1 tasks');
    expect(res.content).toContain('priority high');
    expect(res.content).toContain('Task 1');
  });

  it('refuses an invented priority instead of silently returning everything', async () => {
    const res = await run({ projectId: G9, priority: 'extremely-urgent' });

    expect(res.content).toContain('is not a task priority');
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('states a genuine empty project as empty, not as a lookup failure', async () => {
    const res = await run({ projectId: EMPTY });

    expect(res.content).toContain('Total 0');
    expect(res.content).toContain('This project has no tasks');
    expect(res.content).toContain('Empty Project');
    expect(res.metadata?.isError).not.toBe(true);
  });

  it('reports a backend failure as a failure, never as zero tasks', async () => {
    backendFailure = 'database is locked';
    const res = await run({ projectId: G9 });

    expect(res.content).toMatch(/Failed to list tasks/i);
    expect(res.content).toContain('database is locked');
    expect(res.content).not.toContain('No tasks found');
    expect(res.metadata?.isError).toBe(true);
  });

  it('uses the project the USER named when the model omits projectId', async () => {
    const res = await run({}, { namedProjectId: G9, namedProjectName: 'G9 - Ölgerðin' });

    expect(res.content).toContain('Total 34');
    expect(res.content).toContain('OPEN 26');
  });

  it('does not mutate anything for a read-only question', async () => {
    await run({ projectId: G9 });
    const writes = invoke.mock.calls.filter(([c]) =>
      /create|update|delete/i.test(String(c)),
    );
    expect(writes).toHaveLength(0);
  });
});
