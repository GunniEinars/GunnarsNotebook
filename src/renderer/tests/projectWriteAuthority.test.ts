/**
 * PROJECT IDENTITY RESOLUTION is not PROJECT WRITE AUTHORITY — v3.79.20 HIGH-1.
 *
 * The adversarial review reproduced: on a turn whose scope was `none` — no
 * project open, no project named by the user — the model could supply a project
 * in its OWN tool arguments (a name in `_projectName`, a name in `projectId`, or
 * a real UUID borrowed from `list_projects` / context) and the write LANDED and
 * reported success.
 *
 * These tests drive the REAL `toolExecutor.execute` against an in-memory
 * adapter and read the row that was actually written. They are the RED-first
 * proof: on the pre-fix build each "REFUSE" case wrote the row.
 *
 * `isUserTurnContext` is what turns the boundary on: an interactive chat/operator
 * turn always carries `rawUserMessage`/`projectScope`, while the autonomous
 * loop, a playbook and the Telegram bridge carry their own authority and are
 * unchanged.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

import { projectWriteAuthorityOf, verdictForProjectTarget } from '../lib/atlasRuntime/projectWriteAuthority';

const P1 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0'; // the open project
const P2 = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d'; // the OTHER real project
const GHOST = 'ffffffff-0000-4000-8000-000000000000'; // model-invented UUID

type Store = Record<string, any[]>;
let db: Store = {};
const writes: Array<{ channel: string; row: any }> = [];

const invoke = vi.fn(async (command: string, args: any) => {
  if (command === 'project:list') return [...db.project];
  const key = command.split(':')[0].replace(/_create$/, 'create');
  if (command.endsWith(':create') || command.endsWith('_create')) {
    const base = command.split(':')[0];
    const storeKey = base === 'task' ? 'task' : base;
    const data = args && typeof args === 'object' && 'data' in args ? args.data : args;
    if (!db[storeKey]) db[storeKey] = [];
    const row = { id: `${storeKey}-${db[storeKey].length + 1}`, ...data };
    db[storeKey].push(row);
    writes.push({ channel: command, row });
    return row;
  }
  if (command === 'task:list') return db.task || [];
  if (key) return null;
  return null;
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

const run = async (name: string, args: Record<string, unknown>, context?: any) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  return toolExecutor.execute({ name, args } as any, {
    mutationAuthority: testAuthority(['create_rfi', 'create_task', 'link_notebook_to_project']),
    ...(context ?? {}),
  });
};

beforeEach(() => {
  db = {
    project: [
      { id: P1, name: 'Menningarhúsið', lifecycle: 'active', status: 'active' },
      { id: P2, name: 'Ölgerðin', lifecycle: 'active', status: 'active' },
    ],
    task: [],
  };
  writes.length = 0;
  invoke.mockClear();
});

/** A project-less interactive turn: no open project, no project named. */
const projectLessTurn = (message = 'Búðu til verkþátt') => ({
  sessionId: 's',
  rawUserMessage: message,
  projectScope: { kind: 'none' as const },
});

describe('HIGH-1 — a model-supplied project may not authorise a project-less write', () => {
  it('REFUSES a model-supplied project NAME (_projectName) on a project-less turn', async () => {
    const res = await run(
      'create_task',
      { title: 'Verk', _projectName: 'Ölgerðin' },
      projectLessTurn()
    );
    expect(db.task, 'no task may be written').toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed\.$/);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('REFUSES a model-supplied project NAME in projectId', async () => {
    const res = await run(
      'create_task',
      { title: 'Verk', projectId: 'Ölgerðin' },
      projectLessTurn()
    );
    expect(db.task).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('REFUSES a model-supplied REAL UUID from context (the list_projects attack)', async () => {
    const res = await run(
      'create_task',
      { title: 'Verk', projectId: P2 },
      projectLessTurn()
    );
    expect(db.task).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('REFUSES the same attack on a register create (create_rfi)', async () => {
    const res = await run(
      'create_rfi',
      { subject: 'Verk', projectId: P2 },
      projectLessTurn('Búðu til fyrirspurn')
    );
    expect(db.rfi ?? []).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('REFUSES a model-supplied project that disagrees with the OPEN project', async () => {
    const res = await run(
      'create_task',
      { title: 'Verk', projectId: P2 },
      { sessionId: 's', projectId: P1, rawUserMessage: 'Búðu til verkþátt', projectScope: { kind: 'none' as const } }
    );
    expect(db.task, 'a model id may not redirect a write away from the open project').toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
  });
});

describe('HIGH-1 — user authority still works', () => {
  it('ALLOWS a create in the OPEN project (active project is user authority)', async () => {
    const res = await run(
      'create_task',
      { title: 'Verk' },
      { sessionId: 's', projectId: P1, rawUserMessage: 'Búðu til verkþátt', projectScope: { kind: 'none' as const } }
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(db.task).toHaveLength(1);
    expect(db.task[0].projectId).toBe(P1);
  });

  it('ALLOWS a create in a project the USER NAMED in the request', async () => {
    const res = await run(
      'create_task',
      { title: 'Verk', _projectName: 'Ölgerðin' },
      {
        sessionId: 's',
        projectId: P1,
        rawUserMessage: 'Búðu til verkþátt í Ölgerðin',
        projectScope: { kind: 'trusted' as const, projectId: P2, projectName: 'Ölgerðin' },
        namedProjectId: P2,
        namedProjectName: 'Ölgerðin',
      }
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(db.task).toHaveLength(1);
    expect(db.task[0].projectId).toBe(P2);
  });
});

describe('LOW-2 — USE_CREATED_PROJECT is valid only for a same-turn create', () => {
  it('REFUSES USE_CREATED_PROJECT when no project was created this turn', async () => {
    const res = await run(
      'create_task',
      { title: 'Verk', projectId: 'USE_CREATED_PROJECT' },
      projectLessTurn('Búðu til verkþátt')
    );
    expect(db.task).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/no project was created/i);
  });

  it('REFUSES even when other projects exist (no historical "most recent" fallback)', async () => {
    // The old code picked the newest project in the workspace. Two real projects
    // exist here; neither may be chosen.
    const res = await run(
      'create_task',
      { title: 'Verk', projectId: 'USE_CREATED_PROJECT' },
      { sessionId: 's', projectId: P1, rawUserMessage: 'Búðu til verkþátt', projectScope: { kind: 'none' as const } }
    );
    expect(db.task).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('RESOLVES USE_CREATED_PROJECT to the project created in THIS execution', async () => {
    const res = await run(
      'create_task',
      { title: 'Verk', projectId: 'USE_CREATED_PROJECT' },
      {
        sessionId: 's',
        projectId: P1,
        rawUserMessage: 'Búðu til verkþátt í nýja verkefninu',
        projectScope: { kind: 'none' as const },
        lastCreatedProjectId: P2,
        createdProjectThisTurnId: P2,
      }
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(db.task).toHaveLength(1);
    expect(db.task[0].projectId).toBe(P2);
  });
});

describe('projectWriteAuthorityOf — the shared decision', () => {
  it('is empty when nothing was opened or named', () => {
    const a = projectWriteAuthorityOf({ scope: { kind: 'none' } });
    expect(a.ids.size).toBe(0);
    expect(verdictForProjectTarget(a, P2)).toBe('no-authority');
  });

  it('covers the open project and the named project', () => {
    const a = projectWriteAuthorityOf({
      scope: { kind: 'trusted', projectId: P2, projectName: 'Ölgerðin' },
      activeProjectId: P1,
    });
    expect(verdictForProjectTarget(a, P1)).toBe('authorized');
    expect(verdictForProjectTarget(a, P2)).toBe('authorized');
    expect(verdictForProjectTarget(a, GHOST)).toBe('not-authorized');
  });

  it('a same-turn create is authority; a managed execution project is authority', () => {
    const a = projectWriteAuthorityOf({ createdProjectThisTurnId: P2, executionProjectId: P1 });
    expect(verdictForProjectTarget(a, P2)).toBe('authorized');
    expect(verdictForProjectTarget(a, P1)).toBe('authorized');
  });
});

// ── RC cleanup — link_notebook_to_project was the last HIGH-1 caller missed ──
//
// The v3.79.20 boundary was applied to `resolveTargetProject` /
// `scopeTasksToNamedProject` / `resolveProjectRef` / `resolveRegisterTarget` and
// the `update_project` container writes — but `link_notebook_to_project`
// resolves identity through `matchProjectIdentity` directly and did not apply
// `projectAuthorityRefusal`. On a project-less turn the model could therefore
// create and link a notebook to a project the user never named. These drive the
// REAL handler and assert the notebook was never created and no link was made.
describe('RC cleanup — link_notebook_to_project obeys the shared project write authority', () => {
  const linkedCalls = () => invoke.mock.calls.filter(([c]) => c === 'project:linkKnowledgeBase');
  const kbCreateCalls = () => invoke.mock.calls.filter(([c]) => c === 'knowledgebase:create');

  it('REFUSES a model-supplied project NAME on a project-less turn — no notebook, no link', async () => {
    const res = await run(
      'link_notebook_to_project',
      { knowledgeBaseId: 'kb-1', _projectName: 'Ölgerðin' },
      projectLessTurn('Tengdu skýrslu við verkefnið')
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed\.$/);
    expect(db.knowledgebase ?? []).toHaveLength(0);
    expect(kbCreateCalls()).toHaveLength(0);
    expect(linkedCalls()).toHaveLength(0);
  });

  it('REFUSES a model-supplied REAL UUID on a project-less turn', async () => {
    const res = await run(
      'link_notebook_to_project',
      { knowledgeBaseId: 'kb-1', projectId: P2 },
      projectLessTurn('Tengdu skýrslu við verkefnið')
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(kbCreateCalls()).toHaveLength(0);
    expect(linkedCalls()).toHaveLength(0);
  });

  it('ALLOWS the link when the USER names the project in the request', async () => {
    const res = await run(
      'link_notebook_to_project',
      { knowledgeBaseId: 'kb-1', _projectName: 'Ölgerðin' },
      {
        sessionId: 's',
        projectId: P1,
        rawUserMessage: 'Tengdu skýrslu við Ölgerðin',
        projectScope: { kind: 'trusted' as const, projectId: P2, projectName: 'Ölgerðin' },
        namedProjectId: P2,
        namedProjectName: 'Ölgerðin',
      }
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(kbCreateCalls()).toHaveLength(1);
    const link = linkedCalls()[0];
    expect(link?.[1]?.projectId).toBe(P2);
  });

  it('ALLOWS the link when the resolved target is the OPEN project', async () => {
    const res = await run(
      'link_notebook_to_project',
      { knowledgeBaseId: 'kb-1', projectId: P1 },
      {
        sessionId: 's',
        projectId: P1,
        rawUserMessage: 'Tengdu skýrslu við verkefnið',
        projectScope: { kind: 'none' as const },
      }
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(kbCreateCalls()).toHaveLength(1);
    const link = linkedCalls()[0];
    expect(link?.[1]?.projectId).toBe(P1);
  });
});
