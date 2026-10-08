/**
 * Stage 2 — "update this Risk" writes the grounded row, and ONLY when the model
 * named nothing.
 *
 * These drive the REAL `toolExecutor.execute()` against a mocked adapter, with
 * an `ExecutionContext.groundedObjects` produced by the pure
 * `atlasRuntime/turnContext.ts`. They prove the safety properties the mission
 * requires:
 *
 *   • an app-grounded object is used as the reference when the call names no
 *     target (the canonical id is application state, never model output);
 *   • a model-named id or title ALWAYS wins — no implicit substitution;
 *   • a deleted grounded object resolves to not-found; nothing is recreated;
 *   • an object from another project is not eligible after a switch;
 *   • the structured resolution reaches `metadata.targetResolution`.
 *
 * The grounded id is still resolved against the live rows, lifecycle-gated and
 * envelope-gated exactly as an explicit id is — context is never authority.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { scopeTurnContext, groundedObjects, EMPTY_RAW_TURN_CONTEXT, type TurnObject } from '../lib/atlasRuntime/turnContext';
import type { ExecutionContext } from '../lib/toolExecutor';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const OTHER = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const uuid = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;

let risks: any[] = [];
let tasks: any[] = [];
let rfis: any[] = [];

const invoke = vi.fn(async (command: string, args: any) => {
  const write = (rows: any[]) => {
    const row = rows.find((r) => r.id === args.id);
    if (!row) throw new Error(`${command}: row not found`);
    Object.assign(row, args.data);
    return { ...row };
  };
  switch (command) {
    case 'risk:list': return [...risks];
    case 'task:list': return [...tasks];
    case 'rfi:list': return [...rfis];
    case 'risk:update': return write(risks);
    case 'task:update': return write(tasks);
    case 'rfi:update': return write(rfis);
    case 'project:list': return [{ id: PROJECT, name: 'Menningarhúsið', lifecycle: 'active' }];
    case 'project:get': return { id: args ?? PROJECT, name: 'Menningarhúsið', lifecycle: 'active' };
    default: return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

beforeEach(() => {
  risks = [
    { id: uuid(1), projectId: PROJECT, title: 'Steypuvinna gæti tafist', status: 'open' },
    { id: uuid(2), projectId: PROJECT, title: 'Afhending stálgrindar', status: 'open' },
  ];
  tasks = [
    { id: uuid(3), projectId: PROJECT, title: 'Frágangur þakflatar', status: 'todo' },
    { id: uuid(4), projectId: PROJECT, title: 'Lagnaleiðir', status: 'todo' },
  ];
  rfis = [{ id: uuid(5), projectId: PROJECT, rfiNo: 'RFI-004', subject: 'Frágangur', status: 'open' }];
  invoke.mockClear();
});

const run = async (name: string, args: Record<string, unknown>, context: ExecutionContext) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  return toolExecutor.execute({ name, args } as any, {
    mutationAuthority: testAuthority(['update_rfi', 'update_risk', 'update_task']),
    ...(context ?? {}),
  } as any);
};

/** An ExecutionContext carrying the app-grounded objects for one turn. */
const ctxWith = (objects: TurnObject[]): ExecutionContext => ({ projectId: PROJECT, groundedObjects: objects });

const groundedRisk = (id: string): TurnObject => ({ kind: 'risk', id, projectId: PROJECT, source: 'open' });
const groundedTask = (id: string): TurnObject => ({ kind: 'task', id, projectId: PROJECT, source: 'open' });

describe('this Risk / this Task — app-grounded target', () => {
  it('update_risk with NO target writes the open/selected risk', async () => {
    const res = await run('update_risk', { status: 'mitigating' }, ctxWith([groundedRisk(uuid(1))]));

    expect(risks[0].status).toBe('mitigating');
    expect(risks[1].status).toBe('open'); // untouched
    expect(res.metadata?.targetResolution).toMatchObject({
      status: 'resolved',
      kind: 'risk',
      id: uuid(1),
      resolutionSource: 'current_object',
    });
  });

  it('update_task with NO target writes the open/selected task', async () => {
    const res = await run('update_task', { status: 'done' }, ctxWith([groundedTask(uuid(3))]));

    expect(tasks[0].status).toBe('done');
    expect(tasks[1].status).toBe('todo');
    expect(res.metadata?.targetResolution?.resolutionSource).toBe('current_object');
  });

  it('update_rfi with NO target writes the open RFI', async () => {
    const res = await run(
      'update_rfi',
      { status: 'answered' },
      ctxWith([{ kind: 'rfi', id: uuid(5), projectId: PROJECT, source: 'open' }])
    );

    expect(rfis[0].status).toBe('answered');
    expect(res.metadata?.targetResolution?.resolutionSource).toBe('current_object');
  });

  it('a model-NAMED row always wins over the grounded object (no substitution)', async () => {
    const res = await run(
      'update_risk',
      { targetName: 'Afhending stálgrindar', status: 'mitigating' },
      ctxWith([groundedRisk(uuid(1))])
    );

    expect(risks[0].status).toBe('open'); // the open risk was NOT used
    expect(risks[1].status).toBe('mitigating'); // the named row was
    expect(res.metadata?.targetResolution?.resolutionSource).toBe('explicit');
  });

  it('a grounded object of the wrong kind cannot satisfy a different register', async () => {
    const res = await run('update_task', { status: 'done' }, ctxWith([groundedRisk(uuid(1))]));

    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed.$/);
    expect(tasks.every((t) => t.status === 'todo')).toBe(true);
  });
});

describe('stale, missing and ambiguous grounding fail safe', () => {
  it('a DELETED grounded object refuses — it does not recreate the row', async () => {
    const res = await run('update_risk', { status: 'mitigating' }, ctxWith([groundedRisk(uuid(99))]));

    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.targetResolution?.status).toBe('not_found');
    expect(res.content).toMatch(/Nothing was changed.$/);
    expect(risks).toHaveLength(2); // nothing created
  });

  it('no grounded object at all refuses with the target-resolution contract', async () => {
    const res = await run('update_risk', { status: 'mitigating' }, { projectId: PROJECT });

    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.targetResolution?.status).toBe('not_found');
    expect(res.content).toMatch(/Nothing was changed.$/);
  });

  it('two selected risks are ambiguous, so the fallback is withheld and it refuses', async () => {
    const scoped = scopeTurnContext(
      {
        currentObjects: [],
        selectedObjects: [
          { kind: 'risk', id: uuid(1), projectId: PROJECT, source: 'selected' },
          { kind: 'risk', id: uuid(2), projectId: PROJECT, source: 'selected' },
        ],
        selectedEvidence: [],
      },
      PROJECT
    );
    const objects = groundedObjects(scoped);
    expect(objects).toEqual([]); // two selected of one kind => withheld

    const res = await run('update_risk', { status: 'mitigating' }, ctxWith(objects));
    expect(res.metadata?.notApplied).toBe(true);
    expect(risks[0].status).toBe('open');
    expect(risks[1].status).toBe('open');
  });

  it('a foreign-project object is discarded by the switch, so nothing is grounded', async () => {
    // Open Risk A under Project A, then switch to Project B.
    const scoped = scopeTurnContext(
      {
        currentObjects: [{ kind: 'risk', id: uuid(1), projectId: PROJECT, source: 'open' }],
        selectedObjects: [],
        selectedEvidence: [],
      },
      OTHER
    );
    expect(scoped.currentObjects).toEqual([]);

    const res = await run('update_risk', { status: 'mitigating' }, ctxWith(groundedObjects(scoped)));
    expect(res.metadata?.notApplied).toBe(true);
    expect(risks[0].status).toBe('open'); // no cross-project mutation
  });

  it('a no-op update still reports the resolved target and writes nothing', async () => {
    const res = await run('update_risk', { status: 'open' }, ctxWith([groundedRisk(uuid(1))]));

    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.targetResolution).toMatchObject({
      status: 'resolved',
      id: uuid(1),
      resolutionSource: 'current_object',
    });
  });
});

describe('a user-NAMED row is never replaced by the grounded row', () => {
  const ctxNamed = (
    named: Array<{ kind: 'risk' | 'task'; id: string; label?: string }>,
    objects: TurnObject[]
  ): ExecutionContext => ({ projectId: PROJECT, groundedObjects: objects, namedTargets: named });

  it('a title-named risk + model omits the target → refuse (fallback does not fire)', async () => {
    const res = await run(
      'update_risk',
      { status: 'mitigating' },
      ctxNamed([{ kind: 'risk', id: uuid(2), label: 'Afhending stálgrindar' }], [groundedRisk(uuid(1))])
    );

    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed.$/);
    expect(risks[0].status).toBe('open'); // the grounded (open) risk was NOT used
    expect(risks[1].status).toBe('open'); // the named risk was not written either (no target)
  });

  it('a title-named risk + model supplies the GROUNDED id → refuse (mismatch)', async () => {
    const res = await run(
      'update_risk',
      { id: uuid(1), status: 'mitigating' },
      ctxNamed([{ kind: 'risk', id: uuid(2), label: 'Afhending stálgrindar' }], [groundedRisk(uuid(1))])
    );

    expect(res.metadata?.notApplied).toBe(true);
    // The `wasApplied()` contract sentence is present (guidance may follow it).
    expect(res.content).toMatch(/Nothing was changed\./);
    expect(risks[0].status).toBe('open');
    expect(risks[1].status).toBe('open');
  });

  it('a title-named risk + model supplies the NAMED id → writes it', async () => {
    const res = await run(
      'update_risk',
      { id: uuid(2), status: 'mitigating' },
      ctxNamed([{ kind: 'risk', id: uuid(2), label: 'Afhending stálgrindar' }], [groundedRisk(uuid(1))])
    );

    expect(risks[1].status).toBe('mitigating');
    expect(risks[0].status).toBe('open');
    expect(res.metadata?.targetResolution?.resolutionSource).toBe('explicit');
  });

  it('a title-named task + model omits the target → refuse (no substitution)', async () => {
    const res = await run(
      'update_task',
      { status: 'done' },
      ctxNamed([{ kind: 'task', id: uuid(4), label: 'Lagnaleiðir' }], [groundedTask(uuid(3))])
    );

    expect(res.metadata?.notApplied).toBe(true);
    expect(tasks[0].status).toBe('todo');
    expect(tasks[1].status).toBe('todo');
  });

  it('the named row applies even when it is not the grounded one', async () => {
    const res = await run(
      'update_task',
      { id: uuid(4), status: 'done' },
      ctxNamed([{ kind: 'task', id: uuid(4), label: 'Lagnaleiðir' }], [groundedTask(uuid(3))])
    );
    expect(tasks[1].status).toBe('done');
    expect(tasks[0].status).toBe('todo');
    expect(res.metadata?.targetResolution?.resolutionSource).toBe('explicit');
  });
});

describe('no active project grounds nothing (fail closed)', () => {
  it('a project-owned object is discarded when the active project is unknown', async () => {
    // The store holds R1 in PROJECT, but the turn has NO active project.
    const scoped = scopeTurnContext(
      {
        currentObjects: [{ kind: 'risk', id: uuid(1), projectId: PROJECT, source: 'open' }],
        selectedObjects: [],
        selectedEvidence: [],
      },
      undefined
    );
    const objects = groundedObjects(scoped);
    expect(objects).toEqual([]);

    const res = await run('update_risk', { status: 'mitigating' }, { groundedObjects: objects });
    expect(res.metadata?.notApplied).toBe(true);
    expect(risks[0].status).toBe('open');
  });
});

describe('model-generated ids cannot establish authority', () => {
  it('an invented id that matches no row is refused', async () => {
    const res = await run('update_risk', { id: 'risk_123', status: 'mitigating' }, ctxWith([]));
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed.$/);
    expect(risks.every((r) => r.status === 'open')).toBe(true);
  });
});

describe('ambiguity carries candidates, never a guess', () => {
  it('an ambiguous title refuses and lists real candidate ids', async () => {
    tasks.push({ id: uuid(6), projectId: PROJECT, title: 'Frágangur þakflatar', status: 'todo' });
    const res = await run('update_task', { targetName: 'Frágangur þakflatar' }, ctxWith([]));

    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.targetResolution?.status).toBe('ambiguous');
    expect(res.metadata?.targetResolution?.candidates?.length).toBeGreaterThanOrEqual(2);
  });
});
