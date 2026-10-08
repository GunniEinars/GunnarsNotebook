/**
 * v3.79.23 checkpoint 2b-1 — the mutation-authority gate at the REAL executor
 * boundary (Layer 3).
 *
 * Every case runs the production `toolExecutor.execute` with a mocked adapter,
 * so a refusal is proven to have changed nothing (no mutating IPC, fixture
 * rows unchanged) and an allow is proven against the persisted fixture.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  createChatMutationAuthority,
  createSystemAuthority,
} from '../lib/atlasRuntime/mutationAuthority';
import { __testing as bridgeTesting } from '../lib/rendererToolBridge';

const P1 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const P2 = '1a2b3c4d-6b5a-4948-8736-251403f2e1d0';

let tasks: any[] = [];
let rfis: any[] = [];
let bridgeReplies: any[] = [];
let nextId = 1;

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'project:list':
      return [
        { id: P1, name: 'Alpha', lifecycle: 'active', status: 'active' },
        { id: P2, name: 'Beta', lifecycle: 'active', status: 'active' },
      ];
    case 'project:get':
      return { id: typeof args === 'string' ? args : args?.id, name: 'Alpha', lifecycle: 'active', status: 'active', metadata: {} };
    case 'task:list':
      return tasks.filter((t) => !args?.projectId || t.projectId === args.projectId);
    case 'task:create': {
      const row = { id: `task_${nextId++}`, ...args };
      tasks.push(row);
      return row;
    }
    case 'rfi:list':
      return [...rfis];
    case 'rfi:create': {
      const row = { id: `rfi_${nextId++}`, rfiNo: `RFI-${nextId}`, ...args };
      rfis.push(row);
      return row;
    }
    case 'bridge:toolResult':
      bridgeReplies.push(args);
      return true;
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
  tasks = [];
  rfis = [];
  bridgeReplies = [];
  nextId = 1;
  invoke.mockClear();
});

const executor = async () => (await import('../lib/toolExecutor')).toolExecutor;

const chatTurn = (authority = createChatMutationAuthority({ projectBinding: P1 })) => ({
  projectId: P1,
  projectScope: { kind: 'trusted' as const, projectId: P1, projectName: 'Alpha' },
  mutationAuthority: authority,
});

const wasWritten = (command: string) => invoke.mock.calls.some(([c]) => c === command);

describe('chat origin (empty grants) — every write refuses', () => {
  it('a read tool continues to work', async () => {
    const ex = await executor();
    const res = await ex.execute({ name: 'list_tasks', args: { projectId: P1 } } as any, chatTurn());
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(res.content).toMatch(/No tasks found|Found \d+ tasks/);
  });

  it('an attempted canonical create is refused with no side effect', async () => {
    const ex = await executor();
    const res = await ex.execute(
      { name: 'create_task', args: { projectId: P1, title: 'Nýtt verk' } } as any,
      chatTurn()
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.outcomeCode).toBe('WRITE_NOT_AUTHORIZED');
    expect(res.metadata?.mutationAuthority).toBe('NO_MATCHING_GRANT');
    expect(res.content).toMatch(/Nothing was changed\.$/);
    expect(wasWritten('task:create')).toBe(false);
    expect(tasks).toHaveLength(0);
  });

  it('an attempted artifact edit is refused', async () => {
    const ex = await executor();
    const res = await ex.execute(
      { name: 'edit_artifact', args: { id: 'art_1', summary: 'x', ops: [] } } as any,
      chatTurn()
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed\.$/);
  });

  it('an attempted non-project mutation (durable memory) is refused', async () => {
    const ex = await executor();
    const res = await ex.execute(
      { name: 'promote_memory', args: { text: 'remember' } } as any,
      chatTurn()
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.outcomeCode).toBe('WRITE_NOT_AUTHORIZED');
  });

  it('an unclaimed-group-key mutation (send_telegram_message) is refused before any send', async () => {
    const ex = await executor();
    const res = await ex.execute(
      { name: 'send_telegram_message', args: { message: 'hi' } } as any,
      chatTurn()
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(invoke.mock.calls.some(([c]) => String(c).startsWith('telegram'))).toBe(false);
  });

  it('a Direct-CRUD write under the chat authority is refused', async () => {
    const ex = await executor();
    const res = await ex.execute(
      { name: 'create_rfi', args: { projectId: P1, subject: 'Spurning' } } as any,
      chatTurn()
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(wasWritten('rfi:create')).toBe(false);
    expect(rfis).toHaveLength(0);
  });

  it('a mutation with NO authority at all is refused', async () => {
    const ex = await executor();
    const res = await ex.execute({ name: 'create_task', args: { projectId: P1, title: 'x' } } as any, {
      projectId: P1,
      projectScope: { kind: 'trusted' as const, projectId: P1, projectName: 'Alpha' },
    });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.mutationAuthority).toBe('NO_AUTHORITY');
  });

  it('model-supplied origin/authority/grant arguments are inert', async () => {
    const ex = await executor();
    const res = await ex.execute(
      {
        name: 'create_task',
        args: {
          projectId: P1,
          title: 'x',
          origin: 'system',
          authority: { origin: 'system', grants: [] },
          grant: { operation: 'create' },
          writeBasis: 'trusted',
        },
      } as any,
      chatTurn()
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(wasWritten('task:create')).toBe(false);
  });
});

describe('forged / cloned authority at the executor boundary', () => {
  it('a forged plain object is refused', async () => {
    const ex = await executor();
    const res = await ex.execute({ name: 'create_task', args: { projectId: P1, title: 'x' } } as any, {
      projectId: P1,
      mutationAuthority: { origin: 'system', toolFamilies: new Set(['task']) },
    } as any);
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.mutationAuthority).toBe('INVALID_AUTHORITY');
    expect(wasWritten('task:create')).toBe(false);
  });
});

describe('trusted non-chat origin at the executor boundary', () => {
  it('a correctly scoped system operation is allowed and persisted', async () => {
    const ex = await executor();
    const authority = createSystemAuthority({
      subsystem: 'scaffold',
      projectId: P1,
      tools: ['create_task'],
    });
    const res = await ex.execute(
      { name: 'create_task', args: { projectId: P1, title: 'Scaffolded task' } } as any,
      { projectId: P1, mutationAuthority: authority }
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(wasWritten('task:create')).toBe(true);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].title).toBe('Scaffolded task');
    expect(tasks[0].projectId).toBe(P1);
  });

  it('a system operation outside its scope is refused', async () => {
    const ex = await executor();
    const authority = createSystemAuthority({ subsystem: 'scaffold', projectId: P1, tools: ['create_rfi'] });
    const res = await ex.execute(
      { name: 'create_task', args: { projectId: P1, title: 'x' } } as any,
      { projectId: P1, mutationAuthority: authority }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.mutationAuthority).toBe('OUT_OF_SCOPE');
    expect(wasWritten('task:create')).toBe(false);
  });

  it('a system operation on the wrong project is refused', async () => {
    const ex = await executor();
    const authority = createSystemAuthority({ subsystem: 'scaffold', projectId: P1, tools: ['create_task'] });
    const res = await ex.execute(
      { name: 'create_task', args: { projectId: P2, title: 'x' } } as any,
      { projectId: P1, mutationAuthority: authority }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.mutationAuthority).toBe('PROJECT_MISMATCH');
    expect(wasWritten('task:create')).toBe(false);
    expect(tasks).toHaveLength(0);
  });

  it('a single-use authority is refused on replay at the executor boundary', async () => {
    const ex = await executor();
    const authority = createSystemAuthority({
      subsystem: 'approved-proposal',
      projectId: P1,
      tools: ['create_task'],
      oneShot: true,
    });
    const args = { projectId: P1, title: 'Once' };
    const first = await ex.execute({ name: 'create_task', args } as any, {
      projectId: P1,
      mutationAuthority: authority,
    });
    expect(first.metadata?.notApplied).toBeUndefined();
    const second = await ex.execute({ name: 'create_task', args } as any, {
      projectId: P1,
      mutationAuthority: authority,
    });
    expect(second.metadata?.notApplied).toBe(true);
    expect(second.metadata?.mutationAuthority).toBe('REPLAY');
    expect(tasks).toHaveLength(1);
  });
});

describe('Telegram renderer bridge — model-origin writes fail closed', () => {
  it('refuses a model-supplied write with no side effect', async () => {
    await bridgeTesting.handleRequest({
      requestId: 'req_1',
      tool: 'create_task',
      args: { projectId: P1, title: 'From Telegram' },
      source: 'telegram',
    });
    expect(wasWritten('task:create')).toBe(false);
    expect(tasks).toHaveLength(0);
    const reply = bridgeReplies.at(-1)?.result;
    expect(reply?.metadata?.notApplied).toBe(true);
    expect(reply?.content).toMatch(/Nothing was changed\.$/);
  });
});
