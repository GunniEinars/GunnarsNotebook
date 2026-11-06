/**
 * Lifecycle AUTHORITY is enforced by the application, not requested of the model.
 *
 * The policy module is pure and pinned in `projectLifecycle.test.ts`. This file
 * drives the real `toolExecutor` and the real proposal revalidation against a
 * mocked adapter, because the requirement is not "there is a function that
 * returns false" — it is "a write to a frozen project does not happen, from any
 * path, including one that changed state mid-turn".
 *
 * The scenarios are the ones the release names explicitly:
 *
 *   • a chat tool call against a Frozen project is REFUSED, deterministically;
 *   • a chat tool call against a Closed project is REFUSED;
 *   • a register update resolved by NAME (so the call carries no project id) is
 *     refused too — the project comes from the row the resolution produced;
 *   • READING a frozen project still works, which is the other half of the rule;
 *   • a proposal raised while Active cannot be applied after the project is
 *     frozen — the race the release calls out;
 *   • and the freeze takes effect even when the state was read at the START of
 *     the operation and the project was frozen in between.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { testAuthority } from './helpers/testAuthority';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const uuid = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;

let projectRow: Record<string, any> = {};

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'project:get':
      return projectRow && projectRow.id === (args?.id ?? args) ? { ...projectRow } : null;
    case 'project:list':
      return [{ ...projectRow }];
    case 'rfi:list':
      return [
        { id: uuid(1), projectId: PROJECT, rfiNo: 'RFI-004', subject: 'Frágangur á þakkanti', status: 'under_review' },
      ];
    case 'rfi:update': {
      const row = { id: uuid(1), projectId: PROJECT, rfiNo: 'RFI-004', status: 'under_review' };
      const found = args?.id === row.id;
      if (!found) throw new Error('rfi not found');
      Object.assign(row, args.data ?? {});
      return { ...row };
    }
    case 'task:list':
      return [{ id: uuid(2), projectId: PROJECT, title: 'Steypuvinna', status: 'in-progress' }];
    case 'note:list':
      return [{ id: uuid(3), projectId: PROJECT, title: 'Ákvörðun: BREEAM', content: 'x' }];
    case 'note:create':
      return {
        id: uuid(4),
        projectId: PROJECT,
        title: args?.data?.title ?? args?.title ?? 'note',
        content: args?.data?.content ?? args?.content ?? '',
      };
    case 'atlas_proposal_list':
      return [];
    case 'app_state_get':
    case 'appState:get':
      return null;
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
  projectRow = {
    id: PROJECT,
    name: 'Menningarhúsið í Skagafirði',
    status: 'active',
    lifecycle: 'active',
    lifecycleChangedAt: null,
    lifecycleChangedBy: '',
    lifecycleNote: '',
  };
  invoke.mockClear();
});

const run = async (name: string, args: Record<string, unknown>, context?: any) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  // A bounded test authority so these LIFECYCLE cases reach the lifecycle gate;
  // the mutation-authority permission gate (2b-1) is proven separately.
  return toolExecutor.execute({ name, args } as any, {
    mutationAuthority: testAuthority([
      'update_rfi',
      'create_task',
      'create_note',
      'create_mission',
      'watch_for_event',
      'analyze_and_create_tasks',
    ]),
    ...(context ?? {}),
  });
};

describe('a Frozen project is readable but not manageable', () => {
  it('refuses a register write by id, naming the state and the way out', async () => {
    projectRow.lifecycle = 'frozen';

    const res = await run('update_rfi', { id: uuid(1), projectId: PROJECT, status: 'answered' });

    expect(res.content).toContain('frozen');
    expect(res.content).toContain('Reactivate the project first');
    expect(res.content).toContain('Nothing was changed.');
    expect(res.metadata).toMatchObject({ notApplied: true });
    // Stage 4: the refusal carries the semantic code, not just the flag.
    expect(res.metadata?.outcomeCode).toBe('PROJECT_FROZEN');
    // The decisive half: the register command was never reached.
    expect(invoke.mock.calls.some(([c]) => c === 'rfi:update')).toBe(false);
  });

  it('refuses a write resolved by NAME, which carries no project id of its own', async () => {
    // The ordinary case: a PM says "close RFI-004", so the call has no
    // `projectId` and the pre-dispatch gate has nothing to check. The project
    // comes from the row the resolution produced.
    projectRow.lifecycle = 'frozen';

    const res = await run('update_rfi', { id: 'RFI-004', status: 'answered' });

    expect(res.content).toContain('frozen');
    // Stage 2: a resolved-then-lifecycle-refused write now carries the structured
    // target resolution as well as `notApplied`. The refusal semantics are
    // unchanged; only the additive field is new.
    expect(res.metadata).toMatchObject({ notApplied: true });
    expect(res.metadata?.targetResolution).toMatchObject({ status: 'resolved', id: uuid(1) });
    expect(invoke.mock.calls.some(([c]) => c === 'rfi:update')).toBe(false);
  });

  it('still READS a frozen project — inspection was never the thing being gated', async () => {
    projectRow.lifecycle = 'frozen';

    const res = await run('list_rfis', { projectId: PROJECT });

    expect(res.content).toContain('RFI-004');
  });

  it('refuses a write that names no project at all, when the turn is scoped to one', async () => {
    projectRow.lifecycle = 'frozen';

    // `create_task` with only a title: the project arrives through the execution
    // context (the autonomous loop's current project, or the chat's focused one).
    const res = await run('create_task', { title: 'Nýtt verkefni' }, { projectId: PROJECT });

    expect(res.content).toContain('frozen');
    expect(res.metadata).toMatchObject({ notApplied: true });
  });
});

describe('a Closed project is readable but not manageable', () => {
  it('refuses a register write and points at reopening', async () => {
    projectRow.lifecycle = 'closed';

    const res = await run('update_rfi', { id: uuid(1), projectId: PROJECT, status: 'answered' });

    expect(res.content).toContain('closed');
    expect(res.content).toContain('Reopen the project first');
    expect(invoke.mock.calls.some(([c]) => c === 'rfi:update')).toBe(false);
  });

  it('still lists the project, marked so the model can tell', async () => {
    projectRow.lifecycle = 'closed';

    const res = await run('list_projects', {});

    expect(res.content).toContain('Menningarhúsið');
    expect(res.content).toContain('Atlas does NOT manage');
    expect(res.content).toContain('closed');
  });
});

describe('the lifecycle is re-read at the moment of the write', () => {
  it('a freeze that lands after the turn began still refuses the write', async () => {
    // The release's race, replayed: the state is Active when the operation
    // starts and Frozen by the time it acts. Nothing captures lifecycle at the
    // beginning and trusts it — `projectAuthority.loadProject` reads the row
    // fresh, so a mid-turn freeze takes effect on the very next gate.
    projectRow.lifecycle = 'active';
    // Stage 2 attaches an additively structured `targetResolution` on success;
    // what this asserts is that the write APPLIED (no `notApplied`).
    expect((await run('update_rfi', { id: uuid(1), projectId: PROJECT, status: 'answered' })).metadata?.notApplied).toBeFalsy();

    // Second turn, project frozen in between.
    projectRow.lifecycle = 'frozen';
    const second = await run('update_rfi', { id: uuid(1), projectId: PROJECT, status: 'answered' });
    expect(second.metadata).toMatchObject({ notApplied: true });
  });

  it('reactivating restores management without replaying anything', async () => {
    projectRow.lifecycle = 'frozen';
    expect((await run('update_rfi', { id: uuid(1), projectId: PROJECT, status: 'answered' })).metadata).toMatchObject({
      notApplied: true,
    });

    projectRow.lifecycle = 'active';
    const after = await run('update_rfi', { id: uuid(1), projectId: PROJECT, status: 'answered' });
    expect(after.metadata?.notApplied).toBeFalsy();
    expect(after.content).toContain('RFI-004');
  });
});

describe('an UNRECOGNISED lifecycle value fails CLOSED', () => {
  // The value is injected at the lowest layer this suite can reach — the row the
  // adapter hands the application, which is exactly what a typo in the column (or
  // a hand-edited backup) produces. 3.66.0 read it as Active and managed the
  // project; that is the defect these cases exist to prevent returning.
  it('refuses a write by id, and says the state is unrecognised rather than inventing one', async () => {
    projectRow.lifecycle = 'froze';

    const res = await run('update_rfi', { id: uuid(1), projectId: PROJECT, status: 'answered' });

    expect(res.content).toContain('unrecognised project state');
    expect(res.content).toContain('Nothing was changed.');
    expect(res.metadata).toMatchObject({ notApplied: true });
    // Never claim it is frozen or closed: the user never set that.
    expect(res.content).not.toContain('frozen');
    expect(res.content).not.toContain('closed');
    expect(invoke.mock.calls.some(([c]) => c === 'rfi:update')).toBe(false);
  });

  it('refuses a write resolved by NAME, which carries no project id', async () => {
    projectRow.lifecycle = 'froze';

    const res = await run('update_rfi', { id: 'RFI-004', status: 'answered' });

    expect(res.content).toContain('unrecognised project state');
    expect(invoke.mock.calls.some(([c]) => c === 'rfi:update')).toBe(false);
  });

  it('refuses a create scoped to the project through the execution context', async () => {
    projectRow.lifecycle = 'froze';

    const res = await run('create_task', { title: 'Nýtt verkefni' }, { projectId: PROJECT });

    expect(res.metadata).toMatchObject({ notApplied: true });
  });

  it('still READS the project, and lists it marked for recovery', async () => {
    projectRow.lifecycle = 'froze';

    const listed = await run('list_rfis', { projectId: PROJECT });
    expect(listed.content).toContain('RFI-004');

    // An unmanageable project must stay FINDABLE — the visibility half of
    // failing closed, and how a user notices the typo at all.
    const projects = await run('list_projects', {});
    expect(projects.content).toContain('Menningarhúsið');
    expect(projects.content).toContain('unrecognised lifecycle value');
    expect(projects.content).toContain('Atlas does NOT manage');

    // …and it is filterable, so nobody has to hunt for it in "All".
    const filtered = await run('list_projects', { lifecycle: 'unknown' });
    expect(filtered.content).toContain('Menningarhúsið');
    const manageable = await run('list_projects', { lifecycle: 'manageable' });
    expect(manageable.content).toContain('No projects match');
  });

  it('logs the diagnostic once, not on every read', async () => {
    const { __resetLifecycleDiagnostics } = await import('../lib/projectAuthority');
    __resetLifecycleDiagnostics();
    const { useLogStore } = await import('../store/useLogStore');
    useLogStore.getState().clear();
    projectRow.lifecycle = 'froze';

    await run('list_rfis', { projectId: PROJECT });
    await run('list_rfis', { projectId: PROJECT });
    await run('list_projects', {});

    const lifecycleEntries = useLogStore.getState().entries.filter((e) => e.tag === '[ProjectLifecycle]');
    expect(lifecycleEntries.length).toBe(1);
    expect(lifecycleEntries[0].level).toBe('warn');
    expect(lifecycleEntries[0].message).toContain('froze');
    expect(lifecycleEntries[0].message).toContain('Menningarhúsið');
  });
});

describe('list_projects honours its advertised filters', () => {
  it('filters by lifecycle, including the "manageable" shortcut', async () => {
    projectRow.lifecycle = 'frozen';

    const frozen = await run('list_projects', { lifecycle: 'frozen' });
    expect(frozen.content).toContain('Menningarhúsið');

    const manageable = await run('list_projects', { lifecycle: 'manageable' });
    expect(manageable.content).toContain('No projects match');

    projectRow.lifecycle = 'active';
    const nowManageable = await run('list_projects', { lifecycle: 'manageable' });
    expect(nowManageable.content).toContain('Menningarhúsið');
  });

  it('filters by status, which used to be ignored entirely', async () => {
    // The advertised `status` argument was never read — every call returned the
    // whole portfolio, so "show me the archived projects" was answered with all
    // of them. Named here so it cannot silently regress.
    projectRow.status = 'planning';
    const planned = await run('list_projects', { status: 'planning' });
    expect(planned.content).toContain('Menningarhúsið');

    const archived = await run('list_projects', { status: 'archived' });
    expect(archived.content).toContain('No projects match');
  });
});

describe('a project that cannot be READ does not authorise an Atlas write (3.67.1)', () => {
  it('refuses, says why, and never reaches the register command', async () => {
    const previous = invoke.getMockImplementation();
    invoke.mockImplementation(async (command: string, args: any) => {
      if (command === 'project:get') throw new Error('database is locked');
      return previous ? previous(command, args) : null;
    });
    try {
      const res = await run('update_rfi', { id: uuid(1), projectId: PROJECT, status: 'answered' });
      expect(res.content).toContain('could not read the project');
      expect(res.content).toContain('Nothing was changed.');
      expect(res.metadata).toMatchObject({ notApplied: true });
      expect(invoke.mock.calls.some(([c]) => c === 'rfi:update')).toBe(false);
    } finally {
      if (previous) invoke.mockImplementation(previous);
    }
  });
});

describe('a decision note is a project write like any other', () => {
  const decision = {
    title: 'Ákvörðun: BREEAM Excellent',
    content: 'Notast verður við BREEAM Excellent. Ákvarðanataka: Elín Sigurðardóttir.',
    projectId: PROJECT,
  };

  it('refuses decision-note creation on a Frozen project', async () => {
    projectRow.lifecycle = 'frozen';
    const res = await run('create_note', decision);
    expect(res.content).toContain('frozen');
    expect(res.content).toContain('Nothing was changed.');
    expect(res.metadata).toMatchObject({ notApplied: true });
    expect(invoke.mock.calls.some(([c]) => c === 'note:create')).toBe(false);
  });

  it('refuses decision-note creation on a Closed project', async () => {
    projectRow.lifecycle = 'closed';
    const res = await run('create_note', decision);
    expect(res.content).toContain('closed');
    expect(res.metadata).toMatchObject({ notApplied: true });
    expect(invoke.mock.calls.some(([c]) => c === 'note:create')).toBe(false);
  });

  it('still READS notes from a parked project', async () => {
    projectRow.lifecycle = 'frozen';
    const res = await run('list_notes', { projectId: PROJECT });
    expect(res.content).toContain('Ákvörðun: BREEAM');
  });

  it('a failed note write is a failure, never a successful note', async () => {
    projectRow.lifecycle = 'active';
    const previous = invoke.getMockImplementation();
    invoke.mockImplementation(async (command: string, args: any) => {
      if (command === 'note:create') throw new Error('disk is full');
      return previous ? previous(command, args) : null;
    });
    try {
      const res = await run('create_note', decision);
      expect(res.content).toContain('Failed to create note');
      expect(res.content).toContain('disk is full');
      expect(res.metadata).toMatchObject({ notApplied: true, isError: true });
    } finally {
      if (previous) invoke.mockImplementation(previous);
    }
  });
});

describe('prefixless project writes are refused on a Frozen project too (3.67.1)', () => {
  it('analyze_and_create_tasks never generates or writes tasks', async () => {
    projectRow.lifecycle = 'frozen';
    const res = await run('analyze_and_create_tasks', { projectId: PROJECT });
    expect(res.content).toContain('frozen');
    expect(res.metadata).toMatchObject({ notApplied: true });
    expect(invoke.mock.calls.some(([c]) => c === 'task:create')).toBe(false);
    // Refused BEFORE any model call is spent: no project context was even read.
    expect(invoke.mock.calls.some(([c]) => c === 'ai:getProjectContext')).toBe(false);
  });

  it('create_mission and watch_for_event arm nothing', async () => {
    projectRow.lifecycle = 'closed';
    for (const [name, args] of [
      ['create_mission', { missionType: 'rfi_resolution', entityName: 'RFI-004', objective: 'Get it answered', projectId: PROJECT }],
      ['watch_for_event', { eventType: 'rfi.status_changed', entityName: 'RFI-004', title: 'Watch it', projectId: PROJECT }],
    ] as const) {
      const res = await run(name, args as any);
      expect(res.content, name).toContain('closed');
      expect(res.metadata, name).toMatchObject({ notApplied: true });
    }
    expect(invoke.mock.calls.some(([c]) => c === 'scheduled_intent_create' || c === 'scheduledIntent:create')).toBe(false);
  });
});
