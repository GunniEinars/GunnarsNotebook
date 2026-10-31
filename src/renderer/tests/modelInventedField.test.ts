/**
 * P2-2A/2B — model-invented canonical fields must not be stored.
 *
 * The confirmed live case: a coordination gate created with name/order/status and
 * NO date stored a date the model supplied. These cases drive the REAL executor
 * and assert the created payload.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const P1 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';

let created: any[] = [];

const invoke = vi.fn(async (command: string, args: any) => {
  created.push({ command, args });
  if (command === 'coordinationMilestone:create') {
    return { id: 'gate-1', projectId: args?.data?.projectId, name: args?.data?.name };
  }
  if (command === 'coordinationInterface:create') {
    return { id: 'if-1', projectId: args?.data?.projectId, title: args?.data?.title };
  }
  if (command === 'task:list') return [];
  if (command === 'task:create') return { id: 't-1', ...args?.data };
  if (command === 'project:list') return [{ id: P1, name: 'Menningarhúsið', lifecycle: 'active', status: 'active' }];
  return null;
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

beforeEach(() => {
  created = [];
  invoke.mockClear();
});

const run = async (name: string, args: Record<string, unknown>, rawUserMessage?: string) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  return toolExecutor.execute({ name, args } as any, {
    projectId: P1,
    rawUserMessage,
    mutationAuthority: testAuthority(['create_task', 'create_event', 'create_coordination_milestone']),
  } as any);
};

const createdOf = (command: string) => created.find((c) => c.command === command);

describe('P2 — a model-invented date is not persisted (coordination gate)', () => {
  it('drops a supplied targetDate when the user named no date', async () => {
    const res = await run(
      'create_coordination_milestone',
      { name: 'Hlið', sequence: 1, status: 'upcoming', targetDate: '2026-10-12' },
      'stofnaðu hlið' // no date
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(createdOf('coordinationMilestone:create')?.args.data.targetDate).toBeNull();
  });

  it('keeps a targetDate the user actually named', async () => {
    await run(
      'create_coordination_milestone',
      { name: 'Hlið', sequence: 1, targetDate: '2026-10-12' },
      'stofnaðu hlið 12. október'
    );
    expect(createdOf('coordinationMilestone:create')?.args.data.targetDate).toBe(
      new Date('2026-10-12').getTime()
    );
  });
});

describe('P2 — create_event asks for a date rather than inventing one', () => {
  it('refuses to schedule a model-dated meeting on a date-less user turn', async () => {
    const res = await run(
      'create_event',
      { title: 'Fundur', startDate: '2026-10-12' },
      'bókaðu fund með Jóni'
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(createdOf('event_create')).toBeUndefined();
  });

  it('schedules when the user named the day', async () => {
    await run('create_event', { title: 'Fundur', startDate: '2026-10-12' }, 'bókaðu fund á mánudag');
    expect(createdOf('event_create')).toBeDefined();
  });

  it('an off-chat create (no user message) keeps its date', async () => {
    await run('create_event', { title: 'Fundur', startDate: '2026-10-12' }, undefined);
    expect(createdOf('event_create')).toBeDefined();
  });

  it('never lets a model-supplied outlookEntryId become provider identity', async () => {
    await run(
      'create_event',
      {
        title: 'Fundur',
        startDate: '2026-10-12',
        outlookEntryId: 'MODEL-INVENTED-SERIES-ID',
      },
      'bókaðu fund á mánudag'
    );
    const payload = createdOf('event_create')?.args;
    expect(payload).toBeDefined();
    // The key is removed before Rust sees it. Manual creation without an
    // identity remains available; an application sync supplies the real key by
    // calling `event_create` directly.
    expect(payload.outlookEntryId).toBeUndefined();
  });

  it('does not advertise outlookEntryId on create_event at all', async () => {
    const { getChatTools } = await import('../lib/toolSchemas');
    const tool = getChatTools().find((t) => t.function.name === 'create_event');
    expect(tool).toBeDefined();
    expect(Object.keys(tool!.function.parameters.properties ?? {})).not.toContain(
      'outlookEntryId'
    );
  });
});
