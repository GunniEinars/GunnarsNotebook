/**
 * v3.79.23 checkpoint 2b-2 — field-level and cardinality authority at the REAL
 * executor boundary.
 *
 * Two authorization bypasses were reported against the 2b-2 candidate:
 *
 *   DEFECT 1 — a status-constrained grant checked the permitted VALUE but not
 *   the set of FIELDS the call would write, so "Lokaðu RFI-002." with a correct
 *   `status: closed` PLUS any other writable field (costImpact, response, …)
 *   was allowed and persisted.
 *
 *   DEFECT 2 — a single-target grant matched on the TOP-LEVEL `id` only, so a
 *   batch tool (`update_tasks`) whose `updates[]` array names a DIFFERENT task
 *   was authorised by a grant that resolved a different row.
 *
 * Each case builds the turn's authority exactly as `agentController` does and
 * runs the production `toolExecutor.execute` with a mocked adapter. A refusal is
 * proven to have changed nothing (no mutating IPC, fixture rows unchanged); an
 * allow is proven against the persisted fixture.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createChatMutationAuthority } from '../lib/atlasRuntime/mutationAuthority';
import { resolveChatMutationAuthority } from '../lib/atlasRuntime/chatAuthority';
import { findExplicitWriteCandidates } from '../lib/atlasRuntime/writeBasis';
import type { ResolvedEntity } from '../lib/atlasRuntime/entityPreflight';
import { clearWorkingSet } from '../lib/workingSet';

const P1 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const P2 = '1a2b3c4d-6b5a-4948-8736-251403f2e1d0';
const RFI_1 = '11111111-1111-4111-8111-111111111111';
const RFI_2 = '22222222-2222-4222-8222-222222222222';
const TASK_1 = '33333333-3333-4333-8333-333333333333';
const TASK_2 = '44444444-4444-4444-8444-444444444444';

let tasks: any[] = [];
let rfis: any[] = [];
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
    case 'rfi:update': {
      const row = rfis.find((r) => r.id === args.id);
      if (row) Object.assign(row, args.data ?? {});
      return row;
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

beforeEach(() => {
  tasks = [];
  rfis = [];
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

const rfiEntity = (over: Partial<ResolvedEntity> = {}): ResolvedEntity => ({
  reference: 'RFI-002',
  register: 'rfi',
  id: RFI_1,
  label: 'Foundation detail clarification',
  status: 'submitted',
  via: 'reference',
  projectId: P1,
  ...over,
});

const taskEntity = (over: Partial<ResolvedEntity> = {}): ResolvedEntity => ({
  reference: 'Steypuvinna',
  register: 'task',
  id: TASK_1,
  label: 'Steypuvinna',
  status: 'todo',
  via: 'title',
  projectId: P1,
  ...over,
});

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

const seedRfi = (over: Record<string, unknown> = {}) =>
  rfis.push({ id: RFI_1, rfiNo: 'RFI-002', subject: 'Foundation detail', status: 'submitted', projectId: P1, ...over });

const seedTask = (id: string, title: string, over: Record<string, unknown> = {}) =>
  tasks.push({ id, title, status: 'todo', projectId: P1, ...over });

describe('CASE A — close RFI-002: the grant covers status ONLY', () => {
  it('1. status only → ALLOWED, and only the status changed', async () => {
    seedRfi();
    const ex = await executor();
    const auth = authorityFor('Lokaðu RFI-002.', [rfiEntity()]);
    const res = await ex.execute(
      { name: 'update_rfi', args: { id: RFI_1, status: 'closed' } } as any,
      ctx('Lokaðu RFI-002.', auth) as any
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(wasWritten('rfi:update')).toBe(true);
    expect(rfis[0].status).toBe('closed');
    expect(rfis[0].costImpact).toBeUndefined();
    expect(rfis[0].response).toBeUndefined();
    expect(rfis[0].priority).toBeUndefined();
  });

  it('2. correct status + unauthorized costImpact → REFUSED, nothing written', async () => {
    seedRfi();
    const ex = await executor();
    const auth = authorityFor('Lokaðu RFI-002.', [rfiEntity()]);
    const res = await ex.execute(
      { name: 'update_rfi', args: { id: RFI_1, status: 'closed', costImpact: true } } as any,
      ctx('Lokaðu RFI-002.', auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(wasWritten('rfi:update')).toBe(false);
    expect(rfis[0].status).toBe('submitted');
    expect(rfis[0].costImpact).toBeUndefined();
  });

  it('3. correct status + unauthorized response/priority → REFUSED', async () => {
    seedRfi();
    const ex = await executor();
    const auth = authorityFor('Lokaðu RFI-002.', [rfiEntity()]);
    const res = await ex.execute(
      { name: 'update_rfi', args: { id: RFI_1, status: 'closed', response: 'ákveðið', priority: 'high' } } as any,
      ctx('Lokaðu RFI-002.', auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(wasWritten('rfi:update')).toBe(false);
    expect(rfis[0].status).toBe('submitted');
    expect(rfis[0].response).toBeUndefined();
  });

  it('4. wrong status → REFUSED', async () => {
    seedRfi();
    const ex = await executor();
    const auth = authorityFor('Lokaðu RFI-002.', [rfiEntity()]);
    const res = await ex.execute(
      { name: 'update_rfi', args: { id: RFI_1, status: 'rejected' } } as any,
      ctx('Lokaðu RFI-002.', auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(rfis[0].status).toBe('submitted');
  });

  it('5. unrelated writable field only → REFUSED', async () => {
    seedRfi();
    const ex = await executor();
    const auth = authorityFor('Lokaðu RFI-002.', [rfiEntity()]);
    const res = await ex.execute(
      { name: 'update_rfi', args: { id: RFI_1, response: 'engar breytingar' } } as any,
      ctx('Lokaðu RFI-002.', auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(wasWritten('rfi:update')).toBe(false);
    expect(rfis[0].status).toBe('submitted');
    expect(rfis[0].response).toBeUndefined();
  });

  it('6. correct status + an unrelated nested object → REFUSED', async () => {
    seedRfi();
    const ex = await executor();
    const auth = authorityFor('Lokaðu RFI-002.', [rfiEntity()]);
    const res = await ex.execute(
      { name: 'update_rfi', args: { id: RFI_1, status: 'closed', data: { status: 'rejected' } } } as any,
      ctx('Lokaðu RFI-002.', auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(wasWritten('rfi:update')).toBe(false);
    expect(rfis[0].status).toBe('submitted');
  });

  it('allows a target selector (targetName) alongside the authorised field', async () => {
    seedRfi();
    const ex = await executor();
    const auth = authorityFor('Lokaðu RFI-002.', [rfiEntity()]);
    const res = await ex.execute(
      { name: 'update_rfi', args: { id: RFI_1, targetName: 'RFI-002', status: 'closed' } } as any,
      ctx('Lokaðu RFI-002.', auth) as any
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(rfis[0].status).toBe('closed');
  });

  it('tolerates the RFI lookup alias `subject` (a proven non-writable selector)', async () => {
    seedRfi();
    const ex = await executor();
    const auth = authorityFor('Lokaðu RFI-002.', [rfiEntity()]);
    const res = await ex.execute(
      { name: 'update_rfi', args: { id: RFI_1, subject: 'Foundation detail', status: 'closed' } } as any,
      ctx('Lokaðu RFI-002.', auth) as any
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(rfis[0].status).toBe('closed');
    expect(rfis[0].subject).toBe('Foundation detail');
  });

  it('does NOT exempt `subject` on a task grant — an alias is scoped to its register', async () => {
    seedTask(TASK_1, 'Steypuvinna');
    const ex = await executor();
    const auth = authorityFor('Lokaðu verkþættinum Steypuvinna.', [taskEntity()]);
    const res = await ex.execute(
      { name: 'update_task', args: { id: TASK_1, status: 'done', subject: 'Steypuvinna' } } as any,
      ctx('Lokaðu verkþættinum Steypuvinna.', auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(wasWritten('task:update')).toBe(false);
    expect(tasks.find((t) => t.id === TASK_1)!.status).toBe('todo');
  });
});

describe('CASE B — a single-target grant cannot authorise a batch tool', () => {
  const taskMessage = 'Lokaðu verkþættinum Steypuvinna.';

  it('8. update_tasks targeting a DIFFERENT task is REFUSED', async () => {
    seedTask(TASK_1, 'Steypuvinna');
    seedTask(TASK_2, 'Steypa');
    const ex = await executor();
    const auth = authorityFor(taskMessage, [taskEntity()]);
    const res = await ex.execute(
      {
        name: 'update_tasks',
        args: { id: TASK_1, status: 'done', updates: [{ id: TASK_2, status: 'done' }] },
      } as any,
      ctx(taskMessage, auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(wasWritten('task:update')).toBe(false);
    expect(tasks.find((t) => t.id === TASK_2)!.status).toBe('todo');
    expect(tasks.find((t) => t.id === TASK_1)!.status).toBe('todo');
  });

  it('9. update_tasks containing multiple rows is REFUSED', async () => {
    seedTask(TASK_1, 'Steypuvinna');
    seedTask(TASK_2, 'Steypa');
    const ex = await executor();
    const auth = authorityFor(taskMessage, [taskEntity()]);
    const res = await ex.execute(
      {
        name: 'update_tasks',
        args: {
          id: TASK_1,
          status: 'done',
          updates: [
            { id: TASK_1, status: 'done' },
            { id: TASK_2, status: 'done' },
          ],
        },
      } as any,
      ctx(taskMessage, auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(wasWritten('task:update')).toBe(false);
    expect(tasks.find((t) => t.id === TASK_1)!.status).toBe('todo');
  });

  it('10. update_tasks containing ONLY the bound row is still REFUSED (batch deferred to 2b-3)', async () => {
    seedTask(TASK_1, 'Steypuvinna');
    const ex = await executor();
    const auth = authorityFor(taskMessage, [taskEntity()]);
    const res = await ex.execute(
      {
        name: 'update_tasks',
        args: { id: TASK_1, status: 'done', updates: [{ id: TASK_1, status: 'done' }] },
      } as any,
      ctx(taskMessage, auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.outcomeCode).toBe('WRITE_NOT_AUTHORIZED');
    expect(wasWritten('task:update')).toBe(false);
    expect(tasks.find((t) => t.id === TASK_1)!.status).toBe('todo');
  });

  it('a single-row update_task on the bound row is still ALLOWED', async () => {
    seedTask(TASK_1, 'Steypuvinna');
    const ex = await executor();
    const auth = authorityFor(taskMessage, [taskEntity()]);
    const res = await ex.execute(
      { name: 'update_task', args: { id: TASK_1, status: 'done' } } as any,
      ctx(taskMessage, auth) as any
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(tasks.find((t) => t.id === TASK_1)!.status).toBe('done');
  });
});

describe('PART E — an underspecified update receives NO executable grant', () => {
  it('7. "Uppfærðu RFI-002." yields no grant and no write', async () => {
    const grants = resolveChatMutationAuthority({
      userMessage: 'Uppfærðu RFI-002.',
      writeBasisCandidates: findExplicitWriteCandidates('Uppfærðu RFI-002.'),
      establishedProjectContext: { projectId: P1 },
      entityResolution: [rfiEntity()],
    });
    expect(grants).toEqual([]);

    seedRfi();
    const ex = await executor();
    const auth = authorityFor('Uppfærðu RFI-002.', [rfiEntity()]);
    const res = await ex.execute(
      { name: 'update_rfi', args: { id: RFI_1, status: 'closed' } } as any,
      ctx('Uppfærðu RFI-002.', auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(wasWritten('rfi:update')).toBe(false);
    expect(rfis[0].status).toBe('submitted');
  });
});

describe('PART I — target/project binding, replay, compound, non-chat', () => {
  it('12. a different resolved row is REFUSED', async () => {
    seedRfi();
    rfis.push({ id: RFI_2, rfiNo: 'RFI-009', subject: 'B', status: 'submitted', projectId: P1 });
    const ex = await executor();
    const auth = authorityFor('Lokaðu RFI-002.', [rfiEntity()]);
    const res = await ex.execute(
      { name: 'update_rfi', args: { id: RFI_2, status: 'closed' } } as any,
      ctx('Lokaðu RFI-002.', auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(rfis.find((r) => r.id === RFI_2)!.status).toBe('submitted');
  });

  it('12b. a row in another project is REFUSED', async () => {
    rfis.push({ id: RFI_2, rfiNo: 'RFI-002', subject: 'B', status: 'submitted', projectId: P2 });
    const ex = await executor();
    const auth = authorityFor('Lokaðu RFI-002.', [rfiEntity({ id: RFI_2, projectId: P2 })]);
    const res = await ex.execute(
      { name: 'update_rfi', args: { id: RFI_2, status: 'closed' } } as any,
      ctx('Lokaðu RFI-002.', auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(rfis[0].status).toBe('submitted');
  });

  it('13. one applied update cannot replay', async () => {
    seedRfi();
    const ex = await executor();
    const auth = authorityFor('Lokaðu RFI-002.', [rfiEntity()]);
    const first = await ex.execute(
      { name: 'update_rfi', args: { id: RFI_1, status: 'closed' } } as any,
      ctx('Lokaðu RFI-002.', auth) as any
    );
    const second = await ex.execute(
      { name: 'update_rfi', args: { id: RFI_1, status: 'closed' } } as any,
      ctx('Lokaðu RFI-002.', auth) as any
    );
    expect(first.metadata?.notApplied).toBeUndefined();
    expect(second.metadata?.notApplied).toBe(true);
    expect(second.metadata?.mutationAuthority).toBe('REPLAY');
  });

  it('14. compound grants stay separate and never cross-match', async () => {
    seedRfi();
    const message = 'Lokaðu RFI-002 og búðu til verkþátt.';
    const ex = await executor();
    const auth = authorityFor(message, [rfiEntity()]);
    // The RFI update cannot be laundered into an unrelated field.
    const bad = await ex.execute(
      { name: 'update_rfi', args: { id: RFI_1, status: 'closed', costImpact: true } } as any,
      ctx(message, auth) as any
    );
    expect(bad.metadata?.notApplied).toBe(true);
    // The legitimate status change still lands.
    const good = await ex.execute(
      { name: 'update_rfi', args: { id: RFI_1, status: 'closed' } } as any,
      ctx(message, auth) as any
    );
    expect(good.metadata?.notApplied).toBeUndefined();
    expect(rfis[0].status).toBe('closed');
  });

  it('16. a non-chat system authority is unaffected (functionality preserved)', async () => {
    const { createSystemAuthority } = await import('../lib/atlasRuntime/mutationAuthority');
    const ex = await executor();
    const authority = createSystemAuthority({ subsystem: 'scaffold', projectId: P1, tools: ['create_task'] });
    const res = await ex.execute(
      { name: 'create_task', args: { projectId: P1, title: 'Scaffolded' } } as any,
      { projectId: P1, projectScope: { kind: 'trusted', projectId: P1, projectName: 'Alpha' }, mutationAuthority: authority } as any
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(tasks).toHaveLength(1);
  });

  it('17. a state report cannot issue a grant', async () => {
    seedRfi();
    const ex = await executor();
    const auth = authorityFor('RFI-002 er enn í vinnslu.', [rfiEntity()]);
    const res = await ex.execute(
      { name: 'update_rfi', args: { id: RFI_1, status: 'closed' } } as any,
      ctx('RFI-002 er enn í vinnslu.', auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(rfis[0].status).toBe('submitted');
  });

  it('18. a forged authority is refused before any IPC', async () => {
    seedRfi();
    const ex = await executor();
    const res = await ex.execute(
      { name: 'update_rfi', args: { id: RFI_1, status: 'closed' } } as any,
      { projectId: P1, mutationAuthority: { origin: 'chat', grants: [] } } as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.mutationAuthority).toBe('INVALID_AUTHORITY');
    expect(wasWritten('rfi:update')).toBe(false);
  });

  it('19. sandbox and a frozen project still refuse', async () => {
    const { useAiSettingsStore } = await import('../store/useAiSettingsStore');
    seedRfi();
    const ex = await executor();
    useAiSettingsStore.setState({ aiTrustLevel: 'sandbox' } as any);
    const sandboxed = await ex.execute(
      { name: 'update_rfi', args: { id: RFI_1, status: 'closed' } } as any,
      ctx('Lokaðu RFI-002.', authorityFor('Lokaðu RFI-002.', [rfiEntity()])) as any
    );
    expect(sandboxed.metadata?.notApplied).toBe(true);
    useAiSettingsStore.setState({ aiTrustLevel: 'supervised' } as any);

    lifecycle = 'frozen';
    const frozen = await ex.execute(
      { name: 'update_rfi', args: { id: RFI_1, status: 'closed' } } as any,
      ctx('Lokaðu RFI-002.', authorityFor('Lokaðu RFI-002.', [rfiEntity()])) as any
    );
    expect(frozen.metadata?.notApplied).toBe(true);
    expect(rfis[0].status).toBe('submitted');
  });

  it('20. a homograph/quoted read turn cannot authorise a write', async () => {
    seedRfi();
    const ex = await executor();
    for (const message of ['Hvað stendur í skránni?', 'Add the sentence: "Lokaðu RFI-002."']) {
      const auth = authorityFor(message, [rfiEntity()]);
      const res = await ex.execute(
        { name: 'update_rfi', args: { id: RFI_1, status: 'closed' } } as any,
        ctx(message, auth) as any
      );
      expect(res.metadata?.notApplied, message).toBe(true);
    }
    expect(rfis[0].status).toBe('submitted');
  });
});
