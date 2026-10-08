/**
 * P2-2A/2B (1B) — the executor drops model-inferred canonical fields on UPDATE,
 * and keeps them when the USER's own words support them.
 *
 * Drives the REAL `toolExecutor.execute` with a mocked adapter, so this proves
 * the wiring (the pure rules are covered by `fieldProvenance.test.ts`).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const P1 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const TASK_ID = '11111111-2222-3333-4444-555555555555';
const RFI_ID = '22222222-3333-4444-5555-666666666666';

let calls: Array<{ command: string; args: any }> = [];

const TASK_ROW = {
  id: TASK_ID,
  projectId: P1,
  title: 'Steypa kjallara',
  status: 'todo',
  priority: 'medium',
  assignee: '',
  dueDate: null,
  startDate: null,
  description: 'old',
};

const invoke = vi.fn(async (command: string, args: any) => {
  calls.push({ command, args });
  switch (command) {
    case 'project:list':
      return [{ id: P1, name: 'Menningarhúsið', lifecycle: 'active', status: 'active' }];
    case 'task:list':
      return [{ ...TASK_ROW }];
    case 'task:get':
      return { ...TASK_ROW };
    case 'task:update':
      return { ...TASK_ROW, ...args?.data };
    case 'task:create':
      return { id: 'task-new', ...args };
    case 'rfi:list':
      return [
        {
          id: RFI_ID,
          projectId: P1,
          rfiNo: 'RFI-004',
          subject: 'Burðarveggur',
          status: 'submitted',
          priority: 'medium',
          responseDue: null,
        },
      ];
    case 'rfi:create':
      return { id: 'rfi-new', ...args };
    case 'rfi:update':
      return { id: RFI_ID, ...args?.data };
    case 'risk:create':
      return { id: 'risk-1', ...(args?.data ?? {}) };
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
  calls = [];
  invoke.mockClear();
});

const run = async (name: string, args: Record<string, unknown>, rawUserMessage?: string) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  return toolExecutor.execute({ name, args } as any, {
    projectId: P1,
    rawUserMessage,
    mutationAuthority: testAuthority(['create_task', 'create_risk', 'update_rfi', 'update_task']),
  } as any);
};

const updateCall = (command: string) => calls.find((c) => c.command === command);

describe('P2 (1B) — update_task drops fields the user did not name', () => {
  it('drops an invented priority', async () => {
    await run(
      'update_task',
      { id: TASK_ID, description: 'ný lýsing', priority: 'high' },
      'uppfærðu lýsinguna á verkþættinum'
    );
    const called = updateCall('task:update');
    expect(called).toBeDefined();
    expect(called!.args.data.priority).toBeUndefined();
  });

  it('keeps a priority the user named', async () => {
    await run(
      'update_task',
      { id: TASK_ID, description: 'ný lýsing', priority: 'high' },
      'settu forgang háan og uppfærðu lýsinguna'
    );
    expect(updateCall('task:update')!.args.data.priority).toBe('high');
  });

  it('drops an invented assignee', async () => {
    await run(
      'update_task',
      { id: TASK_ID, description: 'ný lýsing', assignee: 'Jón Jónsson' },
      'uppfærðu lýsinguna'
    );
    expect(updateCall('task:update')!.args.data.assignee).toBeUndefined();
  });

  it('keeps an assignee the user named', async () => {
    await run(
      'update_task',
      { id: TASK_ID, description: 'ný lýsing', assignee: 'Jón Jónsson' },
      'settu Jón Jónsson á þetta og uppfærðu lýsinguna'
    );
    expect(updateCall('task:update')!.args.data.assignee).toBe('Jón Jónsson');
  });

  it('drops an invented status', async () => {
    await run(
      'update_task',
      { id: TASK_ID, description: 'ný lýsing', status: 'done' },
      'uppfærðu lýsinguna'
    );
    expect(updateCall('task:update')!.args.data.status).toBeUndefined();
  });

  it('keeps a status the user named', async () => {
    await run(
      'update_task',
      { id: TASK_ID, description: 'ný lýsing', status: 'done' },
      'merktu þetta sem lokið og uppfærðu lýsinguna'
    );
    expect(updateCall('task:update')!.args.data.status).toBe('done');
  });

  it('drops an invented date on an update', async () => {
    await run(
      'update_task',
      { id: TASK_ID, description: 'ný lýsing', dueDate: '2026-10-12' },
      'uppfærðu lýsinguna'
    );
    expect(updateCall('task:update')!.args.data.dueDate).toBeUndefined();
  });

  it('keeps a date the user named', async () => {
    await run(
      'update_task',
      { id: TASK_ID, description: 'ný lýsing', dueDate: '2026-10-12' },
      'kláraðu þetta 12. október og uppfærðu lýsinguna'
    );
    expect(updateCall('task:update')!.args.data.dueDate).toBeDefined();
  });

  it('an off-chat update (no user message) keeps the fields', async () => {
    await run(
      'update_task',
      { id: TASK_ID, description: 'x', status: 'done', dueDate: '2026-10-12' },
      undefined
    );
    const data = updateCall('task:update')!.args.data;
    expect(data.status).toBe('done');
    expect(data.dueDate).toBeDefined();
  });
});

describe('P2 (1A/1B) — create + register paths', () => {
  it('create_task drops an invented assignee', async () => {
    await run('create_task', { title: 'Nýr verkþáttur', assignee: 'Jón Jónsson' }, 'búðu til verkþátt');
    const data = updateCall('task:create')!.args;
    expect(data.assignee).toBeUndefined();
  });

  it('update_rfi drops an invented status and date', async () => {
    await run('update_rfi', { id: RFI_ID, status: 'closed', responseDue: '2026-10-12' }, 'uppfærðu RFI-004');
    const data = updateCall('rfi:update')!.args.data;
    expect(data.status).toBeUndefined();
    expect(data.responseDue).toBeUndefined();
  });

  it('update_rfi keeps a status the user named', async () => {
    await run('update_rfi', { id: RFI_ID, status: 'closed' }, 'lokaðu RFI-004');
    expect(updateCall('rfi:update')!.args.data.status).toBe('closed');
  });

  it('create_risk drops an invented owner and status', async () => {
    await run(
      'create_risk',
      { title: 'Seinkun', owner: 'Jón Jónsson', status: 'mitigating' },
      'skráðu áhættu um seinkun'
    );
    const data = updateCall('risk:create')!.args.data;
    expect(data.owner).toBe('');
    expect(data.status).toBe('open');
  });
});
