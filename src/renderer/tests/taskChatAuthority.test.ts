/**
 * ONE ATLAS — bounded chat authority for an EXISTING task update.
 *
 * The closeout defect: a user can name a task by its visible title, but the
 * chat authority resolver bound no row, because `entityPreflight` never looked
 * at task titles on an update turn and a task carries no reference number. The
 * executor's name tier (`resolveWriteTarget`) was therefore unreachable — it
 * refused every legitimate title-addressed update with NO_MATCHING_GRANT before
 * the handler ever ran.
 *
 * These are the rules, driven through the REAL preflight, the REAL resolver,
 * the REAL authority gate and the REAL executor. They are deliberately
 * adversarial: a title is never authority on its own, and every uncertain shape
 * fails closed.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { classifyTurn } from '../lib/atlasRuntime';
import { findExplicitWriteCandidates } from '../lib/atlasRuntime/writeBasis';
import { preflightEntities } from '../lib/atlasRuntime/entityPreflight';
import { resolveChatMutationAuthority } from '../lib/atlasRuntime/chatAuthority';
import {
  createChatMutationAuthority,
  matchGrant,
} from '../lib/atlasRuntime/mutationAuthority';
import { REGISTER_KINDS, type ResolvedEntity } from '../lib/atlasRuntime';

const P1 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const P2 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d1';

const T1 = '11111111-1111-4111-8111-111111111111';
const T2 = '22222222-2222-4222-8222-222222222222';
const T3 = '33333333-3333-4333-8333-333333333333';
const T4 = '44444444-4444-4444-8444-444444444444';

interface TaskRow {
  id: string;
  projectId: string;
  title: string;
  status: string;
  dueDate: number | null;
  updatedAt: number;
}

let projects: Array<Record<string, any>>;
let tasks: TaskRow[];
let writes: Array<{ channel: string; args: any }>;

function project(id: string, name: string) {
  return { id, name, status: 'active', lifecycle: 'active' };
}

const invoke = vi.fn(async (channel: string, args: any) => {
  switch (channel) {
    case 'project:list':
      return [...projects];
    case 'project:get': {
      const id = typeof args === 'string' ? args : args?.id;
      return projects.find((p) => p.id === id) ?? null;
    }
    case 'task:list':
      return tasks
        .filter((t) => !args?.projectId || t.projectId === args.projectId)
        .map((t) => ({ ...t }));
    case 'task:get': {
      // A snapshot, exactly as IPC returns one: `fetchPreviousState` must see
      // the row BEFORE this handler mutates the stored object.
      const id = typeof args === 'string' ? args : args?.id;
      const row = tasks.find((t) => t.id === id);
      return row ? { ...row } : null;
    }
    case 'task:update': {
      const row = tasks.find((t) => t.id === args.id);
      if (!row) return null;
      Object.assign(row, args.data);
      row.updatedAt = row.updatedAt + 1;
      writes.push({ channel, args });
      return { ...row };
    }
    case 'ai:opLogAppend':
      writes.push({ channel, args });
      return null;
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (channel: string, args: any) => invoke(channel, args),
    listen: async () => () => {},
  },
}));

beforeEach(() => {
  projects = [
    project(P1, 'E2E Atlas — Authority Project'),
    project(P2, 'E2E Atlas — Other Project'),
  ];
  tasks = [
    {
      id: T1,
      projectId: P1,
      title: 'E2E-AUTH — Yfirfara teikningar',
      status: 'todo',
      dueDate: null,
      updatedAt: 1,
    },
    {
      id: T2,
      projectId: P1,
      title: 'E2E-AUTH — Frágangur',
      status: 'todo',
      dueDate: null,
      updatedAt: 2,
    },
    {
      id: T3,
      projectId: P2,
      title: 'E2E-AUTH — Yfirfara teikningar',
      status: 'todo',
      dueDate: null,
      updatedAt: 3,
    },
  ];
  writes = [];
  invoke.mockClear();
});

/**
 * The production chain, in order: classify → preflight (project-scoped) →
 * trusted grants → turn authority. Nothing here is mocked except IPC.
 */
async function authorityFor(
  message: string,
  opts: { projectId?: string; projectBinding?: string; projectName?: string } = {}
) {
  const projectId = opts.projectId;
  const binding = opts.projectBinding ?? projectId;
  const bindingName =
    opts.projectName ?? projects.find((p) => p.id === binding)?.name;
  const intent = classifyTurn(message);
  const entities = await preflightEntities(message, intent, { projectId });
  const grants = resolveChatMutationAuthority({
    userMessage: message,
    writeBasisCandidates: findExplicitWriteCandidates(message),
    establishedProjectContext: { projectId: binding },
    entityResolution: entities,
    turnIdentity: 'turn_task_authority',
  });
  const authority = createChatMutationAuthority({
    projectBinding: binding,
    projectBindingName: bindingName,
    grants,
    turnId: 'turn_task_authority',
  });
  return { intent, entities, grants, authority };
}

function namedTargets(entities: readonly ResolvedEntity[]) {
  return entities
    .map((e) => {
      const kind = REGISTER_KINDS[e.register];
      return kind ? { kind, id: e.id, label: e.label } : null;
    })
    .filter((t): t is { kind: 'task'; id: string; label: string } => t !== null);
}

async function executeUpdate(
  message: string,
  args: Record<string, any>,
  chain: Awaited<ReturnType<typeof authorityFor>>,
  projectId: string
) {
  const { toolExecutor } = await import('../lib/toolExecutor');
  return toolExecutor.execute(
    { id: 'call-1', name: 'update_task', args },
    {
      mutationAuthority: chain.authority,
      projectId,
      projectScope: { kind: 'trusted', projectId, projectName: 'E2E' },
      rawUserMessage: message,
      namedTargets: namedTargets(chain.entities),
    } as any
  );
}

describe('an existing task named by its full title', () => {
  it('binds the ONE canonical id and updates exactly that row', async () => {
    const message = 'Mark "E2E-AUTH — Yfirfara teikningar" as done.';
    const chain = await authorityFor(message, { projectId: P1 });

    expect(chain.entities).toHaveLength(1);
    expect(chain.entities[0]).toMatchObject({ register: 'task', id: T1, via: 'title' });

    expect(chain.grants).toHaveLength(1);
    expect(chain.grants[0]).toMatchObject({
      operation: 'update',
      family: 'task',
      exactTargetId: T1,
      targetName: 'E2E-AUTH — Yfirfara teikningar',
    });
    expect(chain.grants[0].allowedFields).toEqual(['status']);
    expect(chain.grants[0].allowedValues?.get('status')).toEqual(['done']);

    const res = await executeUpdate(
      message,
      { targetName: 'E2E-AUTH — Yfirfara teikningar', status: 'done' },
      chain,
      P1
    );

    expect(res.metadata?.notApplied).not.toBe(true);
    expect(res.content).toContain('Updated');
    expect(tasks.find((t) => t.id === T1)!.status).toBe('done');
    expect(tasks.find((t) => t.id === T2)!.status).toBe('todo');
    // The identical title in the OTHER project is untouched.
    expect(tasks.find((t) => t.id === T3)!.status).toBe('todo');
    expect(writes.filter((w) => w.channel === 'task:update')).toHaveLength(1);
  });

  it('accepts the canonical id as well as the bound name — and both must agree', async () => {
    const message = 'Mark "E2E-AUTH — Yfirfara teikningar" as done.';
    const chain = await authorityFor(message, { projectId: P1 });

    const byId = await executeUpdate(message, { id: T1, status: 'done' }, chain, P1);
    expect(byId.metadata?.notApplied).not.toBe(true);
    expect(tasks.find((t) => t.id === T1)!.status).toBe('done');

    const second = await authorityFor(message, { projectId: P1 });
    const contradicting = await executeUpdate(
      message,
      { id: T2, targetName: 'E2E-AUTH — Yfirfara teikningar', status: 'done' },
      second,
      P1
    );
    expect(contradicting.metadata?.notApplied).toBe(true);
    expect(tasks.find((t) => t.id === T2)!.status).toBe('todo');
  });

  it('does not treat title equality alone as authority: no settled change, no grant', async () => {
    const message = 'Update "E2E-AUTH — Yfirfara teikningar".';
    const chain = await authorityFor(message, { projectId: P1 });
    expect(chain.grants).toEqual([]);

    const res = await executeUpdate(message, { targetName: 'E2E-AUTH — Yfirfara teikningar', status: 'done' }, chain, P1);
    expect(res.metadata?.notApplied).toBe(true);
    expect(tasks.find((t) => t.id === T1)!.status).toBe('todo');
    expect(writes.filter((w) => w.channel === 'task:update')).toHaveLength(0);
  });

  it('a read-only question about the same title yields no grant', async () => {
    const chain = await authorityFor('What is the status of "E2E-AUTH — Yfirfara teikningar"?', {
      projectId: P1,
    });
    expect(chain.grants).toEqual([]);
  });
});

describe('ambiguity and cross-project scope fail closed', () => {
  it('duplicate titles in ONE project yield no grant and write nothing', async () => {
    tasks.push({
      id: T4,
      projectId: P1,
      title: 'E2E-AUTH — Yfirfara teikningar',
      status: 'todo',
      dueDate: null,
      updatedAt: 4,
    });
    const message = 'Mark "E2E-AUTH — Yfirfara teikningar" as done.';
    const chain = await authorityFor(message, { projectId: P1 });
    expect(chain.entities.filter((e) => e.register === 'task')).toHaveLength(0);
    expect(chain.grants).toEqual([]);

    const res = await executeUpdate(message, { targetName: 'E2E-AUTH — Yfirfara teikningar', status: 'done' }, chain, P1);
    expect(res.metadata?.notApplied).toBe(true);
    expect(tasks.filter((t) => t.title === 'E2E-AUTH — Yfirfara teikningar').every((t) => t.status === 'todo')).toBe(true);
    expect(writes.filter((w) => w.channel === 'task:update')).toHaveLength(0);
  });

  it('the same title in another project resolves only inside the established project', async () => {
    const message = 'Mark "E2E-AUTH — Yfirfara teikningar" as done.';
    const chain = await authorityFor(message, { projectId: P2 });
    expect(chain.entities.map((e) => e.id)).toEqual([T3]);
    expect(chain.grants[0].exactTargetId).toBe(T3);

    const res = await executeUpdate(message, { targetName: 'E2E-AUTH — Yfirfara teikningar', status: 'done' }, chain, P2);
    expect(res.metadata?.notApplied).not.toBe(true);
    expect(tasks.find((t) => t.id === T3)!.status).toBe('done');
    expect(tasks.find((t) => t.id === T1)!.status).toBe('todo');
  });

  it('portfolio scope (no established project) refuses a cross-project duplicate', async () => {
    const message = 'Mark "E2E-AUTH — Yfirfara teikningar" as done.';
    const chain = await authorityFor(message);
    expect(chain.entities.filter((e) => e.register === 'task')).toHaveLength(0);
    expect(chain.grants).toEqual([]);
    expect(writes.filter((w) => w.channel === 'task:update')).toHaveLength(0);
  });

  it('an explicit project name scopes the resolution to that project', async () => {
    const message = 'Mark "E2E-AUTH — Yfirfara teikningar" as done in E2E Atlas — Other Project.';
    const chain = await authorityFor(message, { projectId: P2 });
    expect(chain.entities.map((e) => e.id)).toEqual([T3]);
    expect(chain.grants[0].exactTargetId).toBe(T3);
  });

  it('a call that names the BOUND project by its app-established name is authorised', async () => {
    const message = 'Mark "E2E-AUTH — Yfirfara teikningar" as done in E2E Atlas — Other Project.';
    const chain = await authorityFor(message, { projectId: P2 });

    // The model repeats the name the user/app established rather than the id.
    const res = await executeUpdate(
      message,
      {
        targetName: 'E2E-AUTH — Yfirfara teikningar',
        _projectName: 'E2E Atlas — Other Project',
        status: 'done',
      },
      chain,
      P2
    );
    expect(res.metadata?.notApplied).not.toBe(true);
    expect(tasks.find((t) => t.id === T3)!.status).toBe('done');
    expect(tasks.find((t) => t.id === T1)!.status).toBe('todo');
  });

  it('a call that names a DIFFERENT project is refused, even with the right task title', async () => {
    const message = 'Mark "E2E-AUTH — Yfirfara teikningar" as done in E2E Atlas — Other Project.';
    const chain = await authorityFor(message, { projectId: P2 });

    const res = await executeUpdate(
      message,
      {
        targetName: 'E2E-AUTH — Yfirfara teikningar',
        _projectName: 'E2E Atlas — Authority Project',
        status: 'done',
      },
      chain,
      P2
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(tasks.find((t) => t.id === T3)!.status).toBe('todo');
    expect(tasks.find((t) => t.id === T1)!.status).toBe('todo');
    expect(writes.filter((w) => w.channel === 'task:update')).toHaveLength(0);
  });

  it('a similar but non-identical title resolves nothing', async () => {
    const message = 'Mark "E2E-AUTH — Yfirfara" as done.';
    const chain = await authorityFor(message, { projectId: P1 });
    expect(chain.entities).toEqual([]);
    expect(chain.grants).toEqual([]);
  });

  it('a missing task resolves nothing', async () => {
    const message = 'Mark "E2E-AUTH — Engin slík" as done.';
    const chain = await authorityFor(message, { projectId: P1 });
    expect(chain.entities).toEqual([]);
    expect(chain.grants).toEqual([]);
  });
});

describe('the TITLE never supplies the status value', () => {
  it('a task called "Done deal" is not marked done by a bare update request', async () => {
    tasks = [
      {
        id: T1,
        projectId: P1,
        title: 'Done deal',
        status: 'todo',
        dueDate: null,
        updatedAt: 1,
      },
    ];
    const chain = await authorityFor('Update "Done deal".', { projectId: P1 });
    expect(chain.entities.map((e) => e.id)).toEqual([T1]);
    expect(chain.grants).toEqual([]);
    expect(tasks[0].status).toBe('todo');
  });

  it('a task called "Loka verkþætti" still gets "done" from the instruction, not its title', async () => {
    tasks = [
      {
        id: T1,
        projectId: P1,
        title: 'Loka verkþætti',
        status: 'todo',
        dueDate: null,
        updatedAt: 1,
      },
    ];
    const message = 'Mark "Loka verkþætti" as done.';
    const chain = await authorityFor(message, { projectId: P1 });
    expect(chain.grants).toHaveLength(1);
    expect(chain.grants[0].allowedValues?.get('status')).toEqual(['done']);
    const res = await executeUpdate(
      message,
      { targetName: 'Loka verkþætti', status: 'done' },
      chain,
      P1
    );
    expect(res.metadata?.notApplied).not.toBe(true);
    expect(tasks[0].status).toBe('done');
  });

  it('an unquoted title is removed before matching, so its word cannot act as the change', async () => {
    tasks = [
      {
        id: T1,
        projectId: P1,
        title: 'Done deal',
        status: 'todo',
        dueDate: null,
        updatedAt: 1,
      },
    ];
    const chain = await authorityFor('Mark Done deal as done.', { projectId: P1 });
    expect(chain.grants).toHaveLength(1);
    expect(chain.grants[0].allowedValues?.get('status')).toEqual(['done']);
  });

  it('removes an unquoted dash-variant title, so "Done — deal" cannot authorise a status', async () => {
    tasks = [
      {
        id: T1,
        projectId: P1,
        title: 'Done — deal',
        status: 'todo',
        dueDate: null,
        updatedAt: 1,
      },
    ];
    const chain = await authorityFor('Update Done – deal.', { projectId: P1 });
    expect(chain.entities.map((e) => e.id)).toEqual([T1]);
    expect(chain.grants).toEqual([]);
    expect(tasks[0].status).toBe('todo');
  });
});

describe('an explicit project name that differs only by dash', () => {
  it('resolves the LONG project, binds its row and authorises a dash-variant call', async () => {
    const EXACT = 'aaaaaaaa-1111-4111-8111-111111111111';
    const LONG = 'bbbbbbbb-2222-4222-8222-222222222222';
    projects = [
      project(EXACT, 'E2E Atlas — Hverfisgata 12'),
      project(LONG, 'E2E Atlas — Hverfisgata 12 - viðbygging'),
    ];
    tasks = [
      {
        id: T1,
        projectId: LONG,
        title: 'E2E-DASH — Frágangur',
        status: 'todo',
        dueDate: null,
        updatedAt: 1,
      },
      {
        id: T2,
        projectId: EXACT,
        title: 'E2E-DASH — Frágangur',
        status: 'todo',
        dueDate: null,
        updatedAt: 2,
      },
    ];
    const message =
      'Mark "E2E-DASH — Frágangur" as done in E2E Atlas — Hverfisgata 12 – viðbygging.';
    // The controller preflights the project the MESSAGE names (LONG, via the
    // dash variant) and scopes task resolution to it — not to the page on
    // screen. `preflightProject`'s own dash-variant resolution is covered by
    // entityPreflight.test.ts; this case pins the authority/executor half.
    const chain = await authorityFor(message, { projectId: LONG });
    expect(chain.entities.map((e) => e.id)).toEqual([T1]);

    const res = await executeUpdate(
      message,
      {
        targetName: 'E2E-DASH — Frágangur',
        _projectName: 'E2E Atlas — Hverfisgata 12 – viðbygging',
        status: 'done',
      },
      chain,
      LONG
    );
    expect(res.metadata?.notApplied).not.toBe(true);
    expect(tasks.find((t) => t.id === T1)!.status).toBe('done');
    expect(tasks.find((t) => t.id === T2)!.status).toBe('todo');
  });
});

describe('the bound target survives to execution and cannot be substituted', () => {
  it('a model-supplied wrong canonical id is refused', async () => {
    const message = 'Mark "E2E-AUTH — Yfirfara teikningar" as done.';
    const chain = await authorityFor(message, { projectId: P1 });

    const res = await executeUpdate(message, { id: T2, status: 'done' }, chain, P1);
    expect(res.metadata?.notApplied).toBe(true);
    expect(tasks.find((t) => t.id === T2)!.status).toBe('todo');
    expect(writes.filter((w) => w.channel === 'task:update')).toHaveLength(0);

    // The gate itself names the failure, not the handler.
    expect(
      matchGrant(chain.grants, 'update_task', { id: T2, status: 'done' }, P1).ok
    ).toBe(false);
  });

  it('a rename after resolution cannot redirect the write to a different row', async () => {
    const message = 'Mark "E2E-AUTH — Yfirfara teikningar" as done.';
    const chain = await authorityFor(message, { projectId: P1 });

    // Between resolution and execution: the named row is renamed, and a
    // DIFFERENT row now carries the old title.
    tasks.find((t) => t.id === T1)!.title = 'E2E-AUTH — Yfirfara teikningar (endurskoðað)';
    tasks.find((t) => t.id === T2)!.title = 'E2E-AUTH — Yfirfara teikningar';

    const res = await executeUpdate(
      message,
      { targetName: 'E2E-AUTH — Yfirfara teikningar', status: 'done' },
      chain,
      P1
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed/i);
    expect(tasks.find((t) => t.id === T2)!.status).toBe('todo');
    expect(writes.filter((w) => w.channel === 'task:update')).toHaveLength(0);
  });

  it('an unrelated field on an authorised update is refused', async () => {
    const message = 'Mark "E2E-AUTH — Yfirfara teikningar" as done.';
    const chain = await authorityFor(message, { projectId: P1 });

    const res = await executeUpdate(
      message,
      { targetName: 'E2E-AUTH — Yfirfara teikningar', status: 'done', dueDate: '2027-01-01' },
      chain,
      P1
    );
    expect(res.metadata?.notApplied).toBe(true);
    const row = tasks.find((t) => t.id === T1)!;
    expect(row.status).toBe('todo');
    expect(row.dueDate).toBeNull();
    expect(writes.filter((w) => w.channel === 'task:update')).toHaveLength(0);
  });

  it('a second call on the same single-use grant is a replay, not a second write', async () => {
    const message = 'Mark "E2E-AUTH — Yfirfara teikningar" as done.';
    const chain = await authorityFor(message, { projectId: P1 });
    const args = { targetName: 'E2E-AUTH — Yfirfara teikningar', status: 'done' };

    const first = await executeUpdate(message, args, chain, P1);
    expect(first.metadata?.notApplied).not.toBe(true);

    const second = await executeUpdate(message, args, chain, P1);
    expect(second.metadata?.notApplied).toBe(true);
    expect(second.content).toMatch(/already been used|Nothing was changed/i);
    expect(writes.filter((w) => w.channel === 'task:update')).toHaveLength(1);
  });

  it('a call under no authority at all is refused', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await toolExecutor.execute(
      { id: 'call-x', name: 'update_task', args: { id: T1, status: 'done' } },
      { projectId: P1, rawUserMessage: 'Mark it done.' } as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/no execution authority/i);
    expect(tasks.find((t) => t.id === T1)!.status).toBe('todo');
  });
});

describe('operation log and undo recipe', () => {
  it('records the applied update once, with the row it actually changed', async () => {
    const message = 'Mark "E2E-AUTH — Yfirfara teikningar" as done.';
    const chain = await authorityFor(message, { projectId: P1 });
    const res = await executeUpdate(
      message,
      { targetName: 'E2E-AUTH — Yfirfara teikningar', status: 'done' },
      chain,
      P1
    );

    // The executor returns the row read BEFORE the write; the controller turns
    // that into the undo recipe and binds `entityId` to that row, never the
    // project id (the old title-only update logged the project id and Undo
    // failed with "Task not found").
    expect((res.previousState as any)?.id).toBe(T1);
    expect((res.previousState as any)?.status).toBe('todo');

    const { toolExecutor } = await import('../lib/toolExecutor');
    await toolExecutor.logOperation({
      sessionId: 'conv-1',
      toolName: 'update_task',
      entityType: 'task',
      entityId: (res.previousState as any)?.id,
      action: 'update',
      args: { targetName: 'E2E-AUTH — Yfirfara teikningar', status: 'done' },
      result: res.content,
      undoData: { undoAction: 'update', entityType: 'task', previousState: res.previousState },
      metadata: res.metadata,
    });

    const logWrites = writes.filter((w) => w.channel === 'ai:opLogAppend');
    expect(logWrites).toHaveLength(1);
    expect(logWrites[0].args.entityId).toBe(T1);
    expect(JSON.parse(logWrites[0].args.undoData).previousState.status).toBe('todo');
  });

  it('never logs a refused write', async () => {
    const message = 'Update "E2E-AUTH — Yfirfara teikningar".';
    const chain = await authorityFor(message, { projectId: P1 });
    const res = await executeUpdate(
      message,
      { targetName: 'E2E-AUTH — Yfirfara teikningar', status: 'done' },
      chain,
      P1
    );

    const { toolExecutor } = await import('../lib/toolExecutor');
    await toolExecutor.logOperation({
      sessionId: 'conv-1',
      toolName: 'update_task',
      entityType: 'task',
      entityId: T1,
      action: 'update',
      args: {},
      result: res.content,
      metadata: res.metadata,
    });

    expect(writes.filter((w) => w.channel === 'ai:opLogAppend')).toHaveLength(0);
  });
});
