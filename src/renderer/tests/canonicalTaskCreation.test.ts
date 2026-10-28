/**
 * P-3 boundary check — ordinary canonical task creation is untouched.
 *
 * Retiring the three meeting→task handlers must not disturb the ONE sanctioned
 * task writer. This drives the REAL `toolExecutor` `create_task` handler with a
 * user message that names the owner, and asserts the row is created through the
 * canonical `task:create` channel with `assignee` — the field Rust `task_create`
 * reads — and never `assignedTo` (the P-2 defect the retired dialog carried).
 *
 * Deliberately separate from `meetingTaskRouteRetirement.test.tsx`: that file
 * mocks `toolExecutor` for the UI tests, and a mocked executor cannot prove the
 * real writer still works.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const created: any[] = [];

vi.mock('../lib/ipc', () => ({
  ipc: {
    project: { list: async () => [{ id: PROJECT, name: 'Menningarhúsið', status: 'active', updatedAt: 1 }] },
    task: { list: async () => [] },
    entityLink: { list: async () => [] },
  },
}));

vi.mock('../store/useLogStore', () => ({ appLog: () => {}, appError: () => {}, appWarn: () => {} }));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (channel: string, args: any) => {
      if (channel === 'task:list') return [];
      if (channel === 'project:list' || channel === 'project_list') {
        return [{ id: PROJECT, name: 'Menningarhúsið' }];
      }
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

const CREATE_TASK = {
  name: 'create_task',
  args: {
    title: 'Steypa kjallara',
    assignee: 'Jón Jónsson',
    status: 'todo',
    priority: 'medium',
    projectId: PROJECT,
  },
};

async function run() {
  const { testAuthority } = await import('./helpers/testAuthority');
  return toolExecutor.execute(
    { id: 'call-b1-p3', ...CREATE_TASK } as any,
    {
      sessionId: 's',
      projectId: PROJECT,
      // The user names the owner, so the owner is not a model invention.
      rawUserMessage: 'Búðu til verkþátt fyrir Jón Jónsson sem heitir Steypa kjallara.',
      mutationAuthority: testAuthority(['create_task']),
    } as any,
  );
}

beforeEach(() => {
  created.length = 0;
});

describe('P-3 boundary — canonical task creation still works', () => {
  it('creates the task through task:create', async () => {
    const result = await run();
    expect(created).toHaveLength(1);
    expect(result.content).toContain('Steypa kjallara');
    expect(result.metadata?.createdId).toBe('t_created_1');
  });

  it('sends the owner as assignee, never assignedTo', async () => {
    await run();
    const payload = created[0];
    expect(payload.assignee).toBe('Jón Jónsson');
    expect(Object.prototype.hasOwnProperty.call(payload, 'assignedTo')).toBe(false);
  });
});
