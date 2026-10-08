/**
 * v3.79.23 checkpoint 2b-2 — the chat grant resolver at the REAL executor
 * boundary.
 *
 * Each case builds the turn's authority the way `agentController` does (the
 * resolver over the user's own message plus app-resolved rows) and runs the
 * production `toolExecutor.execute` with a mocked adapter. A refusal is proven
 * to have changed nothing (no mutating IPC, fixture rows unchanged); an allow is
 * proven against the persisted fixture.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  authorizeMutation,
  createChatMutationAuthority,
} from '../lib/atlasRuntime/mutationAuthority';
import { resolveChatMutationAuthority } from '../lib/atlasRuntime/chatAuthority';
import { findExplicitWriteCandidates } from '../lib/atlasRuntime/writeBasis';
import type { ResolvedEntity } from '../lib/atlasRuntime/entityPreflight';
import { __testing as bridgeTesting } from '../lib/rendererToolBridge';
import { clearWorkingSet } from '../lib/workingSet';

const P1 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const P2 = '1a2b3c4d-6b5a-4948-8736-251403f2e1d0';
// Canonical ids are UUIDs — `resolveWriteTarget` treats a non-UUID reference as
// a NAME, so fixtures must use the real shape.
const RFI_1 = '11111111-1111-4111-8111-111111111111';
const RFI_2 = '22222222-2222-4222-8222-222222222222';
const TASK_1 = '33333333-3333-4333-8333-333333333333';

let tasks: any[] = [];
let rfis: any[] = [];
let bridgeReplies: any[] = [];
let lifecycle = 'active';
let nextId = 1;

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'project:list':
      return [
        { id: P1, name: 'Alpha', lifecycle, status: 'active' },
        { id: P2, name: 'Beta', lifecycle: 'active', status: 'active' },
      ];
    case 'project:get': {
      const id = typeof args === 'string' ? args : args?.id ?? args?.projectId;
      return { id, name: id === P2 ? 'Beta' : 'Alpha', lifecycle, status: 'active', metadata: {} };
    }
    case 'task:list':
      return tasks.filter((t) => !args?.projectId || t.projectId === args.projectId);
    case 'task:create': {
      const row = { id: `task_${nextId++}`, status: 'todo', ...args };
      tasks.push(row);
      return row;
    }
    case 'task:update': {
      const row = tasks.find((t) => t.id === args.id);
      if (row) Object.assign(row, args.data ?? {});
      return row;
    }
    case 'rfi:list':
      return [...rfis];
    case 'rfi:create': {
      const row = { id: `rfi_${nextId++}`, status: 'draft', ...args };
      rfis.push(row);
      return row;
    }
    case 'rfi:update': {
      const row = rfis.find((r) => r.id === args.id);
      if (row) Object.assign(row, args.data ?? {});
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
  lifecycle = 'active';
  nextId = 1;
  clearWorkingSet();
  invoke.mockClear();
});

afterEach(async () => {
  const { useAiSettingsStore } = await import('../store/useAiSettingsStore');
  useAiSettingsStore.setState({ aiTrustLevel: 'supervised' } as any);
});

const executor = async () => (await import('../lib/toolExecutor')).toolExecutor;

const entity = (over: Partial<ResolvedEntity> = {}): ResolvedEntity => ({
  reference: 'RFI-002',
  register: 'rfi',
  id: RFI_1,
  label: 'Foundation detail clarification',
  status: 'submitted',
  via: 'reference',
  projectId: P1,
  ...over,
});

/** Exactly what agentController builds for a turn. */
const authorityFor = (message: string, entities: ResolvedEntity[] = []) =>
  createChatMutationAuthority({
    turnId: 'turn_test',
    projectBinding: P1,
    grants: resolveChatMutationAuthority({
      userMessage: message,
      writeBasisCandidates: findExplicitWriteCandidates(message),
      establishedProjectContext: { projectId: P1 },
      entityResolution: entities,
      turnIdentity: 'turn_test',
    }),
  });

const ctx = (message: string, authority: any, over: Record<string, unknown> = {}) => ({
  projectId: P1,
  projectScope: { kind: 'trusted' as const, projectId: P1, projectName: 'Alpha' },
  rawUserMessage: message,
  mutationAuthority: authority,
  ...over,
});

const wasWritten = (command: string) => invoke.mock.calls.some(([c]) => c === command);

describe('positive — an explicitly requested write is allowed and persisted', () => {
  it('creates a task (Icelandic) and reads it back', async () => {
    const ex = await executor();
    const message = 'Skráðu nýjan verkþátt sem heitir Steypuvinna.';
    const auth = authorityFor(message);
    const res = await ex.execute(
      { name: 'create_task', args: { projectId: P1, title: 'Steypuvinna' } } as any,
      ctx(message, auth) as any
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(wasWritten('task:create')).toBe(true);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].title).toBe('Steypuvinna');
    expect(tasks[0].projectId).toBe(P1);
  });

  it('creates an RFI and reads it back', async () => {
    const ex = await executor();
    const message = 'Create a new RFI about the lift pit.';
    const auth = authorityFor(message);
    const res = await ex.execute(
      { name: 'create_rfi', args: { projectId: P1, subject: 'Lift pit reinforcement' } } as any,
      ctx(message, auth) as any
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(wasWritten('rfi:create')).toBe(true);
    expect(rfis).toHaveLength(1);
    expect(rfis[0].subject).toBe('Lift pit reinforcement');
  });

  it('updates the resolved RFI row to closed (read-back proves it)', async () => {
    rfis.push({ id: RFI_1, rfiNo: 'RFI-002', subject: 'Foundation detail', status: 'submitted', projectId: P1 });
    const ex = await executor();
    const auth = authorityFor('Lokaðu RFI-002.', [entity()]);
    const res = await ex.execute(
      { name: 'update_rfi', args: { id: RFI_1, status: 'closed' } } as any,
      ctx('Lokaðu RFI-002.', auth) as any
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(wasWritten('rfi:update')).toBe(true);
    expect(rfis[0].status).toBe('closed');
  });

  it('refuses the same "close" when the model writes a different status', async () => {
    rfis.push({ id: RFI_1, rfiNo: 'RFI-002', subject: 'Foundation detail', status: 'submitted', projectId: P1 });
    const ex = await executor();
    const auth = authorityFor('Lokaðu RFI-002.', [entity()]);
    const res = await ex.execute(
      { name: 'update_rfi', args: { id: RFI_1, status: 'rejected' } } as any,
      ctx('Lokaðu RFI-002.', auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(wasWritten('rfi:update')).toBe(false);
    expect(rfis[0].status).toBe('submitted');
  });

  it('runs only the authorised clauses of a compound request', async () => {
    rfis.push({ id: RFI_1, rfiNo: 'RFI-002', subject: 'Foundation detail', status: 'submitted', projectId: P1 });
    const ex = await executor();
    const message = 'Lokaðu RFI-002 og búðu til verkþátt.';
    const auth = authorityFor(message, [entity()]);
    const close = await ex.execute(
      { name: 'update_rfi', args: { id: RFI_1, status: 'closed' } } as any,
      ctx(message, auth) as any
    );
    const create = await ex.execute(
      { name: 'create_task', args: { projectId: P1, title: 'Eftirfylgni' } } as any,
      ctx(message, auth) as any
    );
    expect(close.metadata?.notApplied).toBeUndefined();
    expect(create.metadata?.notApplied).toBeUndefined();
    expect(rfis[0].status).toBe('closed');
    expect(tasks).toHaveLength(1);
  });

  it('a lifecycle-frozen project still refuses the granted write', async () => {
    lifecycle = 'frozen';
    const ex = await executor();
    const auth = authorityFor('Skráðu nýjan verkþátt.');
    const res = await ex.execute(
      { name: 'create_task', args: { projectId: P1, title: 'Nýtt' } } as any,
      ctx('Skráðu nýjan verkþátt.', auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(wasWritten('task:create')).toBe(false);
    expect(tasks).toHaveLength(0);
  });

  it('sandbox mode still refuses the granted write', async () => {
    const { useAiSettingsStore } = await import('../store/useAiSettingsStore');
    useAiSettingsStore.setState({ aiTrustLevel: 'sandbox' } as any);
    const ex = await executor();
    const auth = authorityFor('Skráðu nýjan verkþátt.');
    const res = await ex.execute(
      { name: 'create_task', args: { projectId: P1, title: 'Nýtt' } } as any,
      ctx('Skráðu nýjan verkþátt.', auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(wasWritten('task:create')).toBe(false);
  });
});

describe('negative — a write with no matching grant changes nothing', () => {
  const refuses = async (message: string, call: any, entities: ResolvedEntity[] = []) => {
    const ex = await executor();
    const auth = authorityFor(message, entities);
    const res = await ex.execute(call, ctx(message, auth) as any);
    expect(res.metadata?.notApplied).toBe(true);
    return res;
  };

  it('a read prompt cannot authorise a create', async () => {
    await refuses('Sýndu mér RFI-002.', { name: 'create_rfi', args: { projectId: P1, subject: 'x' } });
    expect(rfis).toHaveLength(0);
  });

  it('a homograph read cannot authorise a create', async () => {
    await refuses('Hvað stendur í skránni?', { name: 'create_task', args: { projectId: P1, title: 'x' } });
    expect(tasks).toHaveLength(0);
  });

  it('a quoted command cannot authorise a create', async () => {
    await refuses('Add the sentence: "Create an RFI."', { name: 'create_rfi', args: { projectId: P1, subject: 'x' } });
    expect(rfis).toHaveLength(0);
  });

  it('a state report cannot authorise an update', async () => {
    rfis.push({ id: RFI_1, rfiNo: 'RFI-002', subject: 'Foundation detail', status: 'submitted', projectId: P1 });
    await refuses('RFI-002 er enn í vinnslu.', { name: 'update_rfi', args: { id: RFI_1, status: 'closed' } }, [entity()]);
    expect(rfis[0].status).toBe('submitted');
  });

  it('an unknown action family cannot authorise a mutation', async () => {
    const ex = await executor();
    const auth = createChatMutationAuthority({
      projectBinding: P1,
      grants: resolveChatMutationAuthority({
        userMessage: 'change RFI-002',
        writeBasisCandidates: [
          {
            kind: 'explicit_candidate',
            provenance: { source: 'current_user_message', clause: 'change RFI-002', instruction: 'change RFI-002', start: 0, end: 15 },
            actionFamily: 'unknown',
            register: 'rfi',
            reference: 'RFI-002',
          },
        ],
        establishedProjectContext: { projectId: P1 },
        entityResolution: [entity()],
      }),
    });
    const res = await ex.execute({ name: 'update_rfi', args: { id: RFI_1, status: 'closed' } } as any, ctx('change RFI-002', auth) as any);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('a missing target cannot authorise an update', async () => {
    await refuses('Uppfærðu RFI-002.', { name: 'update_rfi', args: { id: RFI_1, status: 'closed' } });
  });

  it('an ambiguous target cannot authorise an update', async () => {
    rfis.push({ id: RFI_1, rfiNo: 'RFI-002', subject: 'A', status: 'submitted', projectId: P1 });
    await refuses('Lokaðu RFI-002.', { name: 'update_rfi', args: { id: RFI_1, status: 'closed' } }, [entity(), entity({ id: RFI_2 })]);
    expect(rfis[0].status).toBe('submitted');
  });

  it('a row in another project cannot be written', async () => {
    rfis.push({ id: RFI_2, rfiNo: 'RFI-002', subject: 'B', status: 'submitted', projectId: P2 });
    await refuses('Lokaðu RFI-002.', { name: 'update_rfi', args: { id: RFI_2, status: 'closed' } }, [entity({ id: RFI_2, projectId: P2 })]);
    expect(rfis[0].status).toBe('submitted');
  });

  it('the wrong register is refused', async () => {
    const grants = resolveChatMutationAuthority({
      userMessage: 'Lokaðu RFI-002.',
      writeBasisCandidates: findExplicitWriteCandidates('Lokaðu RFI-002.'),
      establishedProjectContext: { projectId: P1 },
      entityResolution: [entity()],
    });
    const ex = await executor();
    const auth = createChatMutationAuthority({ projectBinding: P1, grants });
    const res = await ex.execute({ name: 'update_task', args: { id: RFI_1, status: 'done' } } as any, ctx('Lokaðu RFI-002.', auth) as any);
    expect(res.metadata?.notApplied).toBe(true);
    expect(wasWritten('task:update')).toBe(false);
  });

  it('the wrong operation is refused', async () => {
    const ex = await executor();
    const auth = authorityFor('Skráðu nýtt RFI.');
    const res = await ex.execute({ name: 'update_rfi', args: { id: RFI_1, status: 'closed' } } as any, ctx('Skráðu nýtt RFI.', auth) as any);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('a different resolved row is refused', async () => {
    rfis.push({ id: RFI_1, rfiNo: 'RFI-002', subject: 'A', status: 'submitted', projectId: P1 });
    rfis.push({ id: RFI_2, rfiNo: 'RFI-009', subject: 'B', status: 'submitted', projectId: P1 });
    const ex = await executor();
    const auth = authorityFor('Lokaðu RFI-002.', [entity()]);
    const res = await ex.execute({ name: 'update_rfi', args: { id: RFI_2, status: 'closed' } } as any, ctx('Lokaðu RFI-002.', auth) as any);
    expect(res.metadata?.notApplied).toBe(true);
    expect(rfis[1].status).toBe('submitted');
  });

  it('model-supplied origin/authority/grant arguments are inert', async () => {
    const ex = await executor();
    const auth = authorityFor('Skráðu nýtt RFI.');
    const res = await ex.execute(
      {
        name: 'update_rfi',
        args: { id: RFI_1, status: 'closed', origin: 'system', authority: { origin: 'system' }, grant: { operation: 'update' } },
      } as any,
      ctx('Skráðu nýtt RFI.', auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('a compound grant does not cross-combine into a third operation', async () => {
    rfis.push({ id: RFI_1, rfiNo: 'RFI-002', subject: 'A', status: 'submitted', projectId: P1 });
    const ex = await executor();
    const message = 'Lokaðu RFI-002 og búðu til verkþátt.';
    const auth = authorityFor(message, [entity()]);
    const res = await ex.execute({ name: 'create_rfi', args: { projectId: P1, subject: 'x' } } as any, ctx(message, auth) as any);
    expect(res.metadata?.notApplied).toBe(true);
    expect(wasWritten('rfi:create')).toBe(false);
    expect(rfis).toHaveLength(1);
  });

  it('a non-project mutation with no grant is refused', async () => {
    const ex = await executor();
    const auth = authorityFor('Skráðu nýtt RFI.');
    const res = await ex.execute({ name: 'promote_memory', args: { text: 'remember' } } as any, ctx('Skráðu nýtt RFI.', auth) as any);
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.outcomeCode).toBe('WRITE_NOT_AUTHORIZED');
  });

  it('an unrestricted envelope with no grant is still refused', async () => {
    const ex = await executor();
    const auth = authorityFor('Show me the RFIs.');
    const res = await ex.execute(
      { name: 'create_task', args: { projectId: P1, title: 'x' } } as any,
      ctx('Show me the RFIs.', auth, { writeEnvelope: { registers: new Set(['task']), groupKeys: new Set(['task']), kinds: new Set(), references: [], plurality: 'unknown', unrestricted: true } }) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(wasWritten('task:create')).toBe(false);
  });

  it('a forged authority object is refused before any IPC', async () => {
    const ex = await executor();
    const res = await ex.execute(
      { name: 'create_task', args: { projectId: P1, title: 'x' } } as any,
      { projectId: P1, mutationAuthority: { origin: 'chat', grants: [] } } as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.mutationAuthority).toBe('INVALID_AUTHORITY');
    expect(wasWritten('task:create')).toBe(false);
  });
});

describe('cardinality / replay', () => {
  it('a single create grant is consumed after one applied create', async () => {
    const ex = await executor();
    const auth = authorityFor('Skráðu nýjan verkþátt.');
    const first = await ex.execute({ name: 'create_task', args: { projectId: P1, title: 'Fyrsta' } } as any, ctx('Skráðu nýjan verkþátt.', auth) as any);
    const second = await ex.execute({ name: 'create_task', args: { projectId: P1, title: 'Önnur' } } as any, ctx('Skráðu nýjan verkþátt.', auth) as any);
    expect(first.metadata?.notApplied).toBeUndefined();
    expect(second.metadata?.notApplied).toBe(true);
    expect(second.metadata?.mutationAuthority).toBe('REPLAY');
    expect(tasks).toHaveLength(1);
  });

  it('a single update grant is consumed after one applied update', async () => {
    rfis.push({ id: RFI_1, rfiNo: 'RFI-002', subject: 'A', status: 'submitted', projectId: P1 });
    const ex = await executor();
    // A settled change ("close" ⇒ status closed) is what issues an update grant
    // at 2b-2; an underspecified "Uppfærðu" now yields none (PART E).
    const auth = authorityFor('Lokaðu RFI-002.', [entity()]);
    const first = await ex.execute({ name: 'update_rfi', args: { id: RFI_1, status: 'closed' } } as any, ctx('Lokaðu RFI-002.', auth) as any);
    const second = await ex.execute({ name: 'update_rfi', args: { id: RFI_1, status: 'closed' } } as any, ctx('Lokaðu RFI-002.', auth) as any);
    expect(first.metadata?.notApplied).toBeUndefined();
    expect(second.metadata?.notApplied).toBe(true);
    expect(second.metadata?.mutationAuthority).toBe('REPLAY');
  });

  it('a concurrent second use is refused before the first finalises', async () => {
    const auth = createChatMutationAuthority({
      projectBinding: P1,
      grants: resolveChatMutationAuthority({
        userMessage: 'Skráðu nýjan verkþátt.',
        writeBasisCandidates: findExplicitWriteCandidates('Skráðu nýjan verkþátt.'),
        establishedProjectContext: { projectId: P1 },
        entityResolution: [],
      }),
    });
    const a = authorizeMutation({ name: 'create_task', args: { projectId: P1, title: 'x' } }, { mutationAuthority: auth });
    const b = authorizeMutation({ name: 'create_task', args: { projectId: P1, title: 'y' } }, { mutationAuthority: auth });
    expect(a.allowed).toBe(true);
    expect(b.allowed).toBe(false);
    expect(b.rule).toBe('REPLAY');
  });

  it('a create that does NOT apply releases its grant, so a retry is allowed', async () => {
    const ex = await executor();
    const auth = authorityFor('Skráðu nýtt RFI.');
    // First attempt omits the required subject → the handler refuses, nothing applied.
    const first = await ex.execute({ name: 'create_rfi', args: { projectId: P1 } } as any, ctx('Skráðu nýtt RFI.', auth) as any);
    expect(first.content).toMatch(/subject is required/i);
    expect(rfis).toHaveLength(0);
    // The grant was released, so a corrected retry is allowed.
    const second = await ex.execute({ name: 'create_rfi', args: { projectId: P1, subject: 'Núna' } } as any, ctx('Skráðu nýtt RFI.', auth) as any);
    expect(second.metadata?.notApplied).toBeUndefined();
    expect(rfis).toHaveLength(1);
  });
});

describe('Telegram / non-chat origins remain fail-closed', () => {
  it('a model-origin write over the bridge is refused with no side effect', async () => {
    await bridgeTesting.handleRequest({
      requestId: 'req_2',
      tool: 'create_task',
      args: { projectId: P1, title: 'From Telegram' },
      source: 'telegram',
    });
    expect(wasWritten('task:create')).toBe(false);
    expect(tasks).toHaveLength(0);
    const reply = bridgeReplies.at(-1)?.result;
    expect(reply?.metadata?.notApplied).toBe(true);
  });
});
