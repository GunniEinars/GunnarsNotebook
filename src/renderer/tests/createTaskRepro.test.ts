/**
 * Delivery 9 blocker — reproduction matrix for the failing native `create_task`.
 *
 * Diagnostic harness, kept as a regression: it runs the REAL `toolExecutor`
 * (not the Mission flow) against controlled project data and records the exact
 * failing case. The native proposal produced:
 *
 *   "Failed to create task: t.includes is not a function"
 *
 * which is `execute()`'s generic wrapper, so the stage was unknown. This pins it.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJECT = '11111111-1111-4111-8111-111111111111';
let existingTasks: any[] = [];
const created: any[] = [];

vi.mock('../lib/ipc', () => ({
  ipc: {
    project: { list: async () => [{ id: PROJECT, name: 'P', status: 'active', updatedAt: 1 }] },
    task: { list: async () => existingTasks },
    entityLink: { list: async () => [] },
  },
}));

vi.mock('../store/useLogStore', () => ({ appLog: () => {}, appError: () => {}, appWarn: () => {} }));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (channel: string, args: any) => {
      if (channel === 'task:list') return existingTasks;
      if (channel === 'project:list' || channel === 'project_list') return [{ id: PROJECT, name: 'P' }];
      if (channel === 'task:create') {
        const row = { id: `t_created_${created.length + 1}`, ...args };
        created.push(row);
        return row;
      }
      return null;
    },
  },
}));

import { toolExecutor } from '../lib/toolExecutor';

const run = async () => {
  created.length = 0;
  const result = await toolExecutor.execute(
    { id: 'call-1', name: 'create_task', args: { title: 'Follow up AF-202 — Burðarþolshönnun', description: 'd', dueDate: Date.now() + 86_400_000, priority: 'high', status: 'todo', projectId: PROJECT } },
    { sessionId: 's', projectId: PROJECT, mutationAuthority: (await import('./helpers/testAuthority')).testAuthority(['create_task']) } as any,
  );
  return result;
};

beforeEach(() => {
  existingTasks = [];
  created.length = 0;
});

describe('create_task reproduction matrix', () => {
  it('Case A — empty project: creates', async () => {
    const r = await run();
    console.log('[matrix A]', r.content, '| created:', created.length);
    expect(created).toHaveLength(1);
  });

  it('Case B — one normal existing task: creates', async () => {
    existingTasks = [{ id: 'e1', projectId: PROJECT, title: 'Steypa í kjallara', status: 'todo', tags: [] }];
    const r = await run();
    console.log('[matrix B]', r.content, '| created:', created.length);
    expect(created).toHaveLength(1);
  });

  it('Case C — several plain-title tasks: creates', async () => {
    existingTasks = [
      { id: 'e1', projectId: PROJECT, title: 'Steypa í kjallara', status: 'todo', tags: [] },
      { id: 'e2', projectId: PROJECT, title: 'Málun innandyra', status: 'todo', tags: [] },
      { id: 'e3', projectId: PROJECT, title: 'Hellulagning gangstéttar', status: 'todo', tags: [] },
    ];
    const r = await run();
    console.log('[matrix C]', r.content, '| created:', created.length);
    expect(created).toHaveLength(1);
  });

  it('Case D — a task with a NULL/undefined title does not crash the create', async () => {
    existingTasks = [
      { id: 'e1', projectId: PROJECT, title: null, status: 'todo', tags: [] },
      { id: 'e2', projectId: PROJECT, status: 'todo', tags: [] },
    ];
    const r = await run();
    console.log('[matrix D]', r.content, '| created:', created.length);
    expect(created).toHaveLength(1);
  });

  it('Case E — legacy edge-shaped fields do not crash the create', async () => {
    existingTasks = [
      { id: 'e1', projectId: PROJECT, title: ['An array title'], status: 'todo', tags: [] },
      { id: 'e2', projectId: PROJECT, title: 'Numero', status: 42, tags: 'not-an-array' },
      { id: 'e3', projectId: PROJECT, title: 'Objekt', status: 'todo', tags: { a: 1 } },
      { id: 'e4', projectId: PROJECT, title: 'Serialiserad', status: 'todo', tags: '["x","y"]' },
    ];
    const r = await run();
    console.log('[matrix E]', r.content, '| created:', created.length);
    expect(created).toHaveLength(1);
  });
});
