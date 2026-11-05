/**
 * N-01 — project lifecycle write authority follows the VERIFIED TARGET project.
 *
 * The audit recorded two related defects on the same boundary:
 *
 *   1. `update_project` / `update_project_profile` are advertised, implemented
 *      and lifecycle-gated, but no `project` chat grant could ever be issued —
 *      so a legitimate project update was refused with "not covered by the
 *      request's authority", and a frozen project's refusal never named the
 *      frozen state that actually applied.
 *   2. The chat authority's context check compared the authority binding with
 *      `context.projectId` (the page the user is on) rather than the project the
 *      request NAMED. A frozen project on screen therefore denied a write to a
 *      different, explicitly named ACTIVE project.
 *
 * These cases drive the REAL `resolveChatMutationAuthority`, the REAL
 * `authorizeMutation` gate and the REAL `toolExecutor` against a mocked
 * adapter. The written row (or its absence) is the proof.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { findExplicitWriteCandidates } from '../lib/atlasRuntime/writeBasis';
import { resolveChatMutationAuthority } from '../lib/atlasRuntime/chatAuthority';
import { authorizeMutation, createChatMutationAuthority } from '../lib/atlasRuntime/mutationAuthority';

const ACTIVE = 'aaaaaaaa-1111-4111-8111-111111111111';
const FROZEN = 'bbbbbbbb-2222-4222-8222-222222222222';
const UNKNOWN = 'cccccccc-3333-4333-8333-333333333333';
const MISSING = 'dddddddd-4444-4444-8444-444444444444';

let projects: any[] = [];
let tasks: any[] = [];
let projectGetOverride: ((id: string) => any) | null = null;

const invoke = vi.fn(async (command: string, args: any) => {
  const idOf = () => (typeof args === 'string' ? args : args?.id);
  switch (command) {
    case 'project:list':
      return projects.map((p) => ({ ...p }));
    case 'project:get': {
      const id = idOf();
      if (projectGetOverride) return projectGetOverride(id);
      const row = projects.find((p) => p.id === id);
      return row ? { ...row } : null;
    }
    case 'project:update': {
      const row = projects.find((p) => p.id === args?.id);
      if (!row) return null;
      Object.assign(row, args.data ?? {});
      return { ...row };
    }
    case 'task:list':
      return tasks.filter((t) => !args?.projectId || t.projectId === args.projectId);
    case 'task:create': {
      const row = {
        id: `task-${tasks.length + 1}`,
        projectId: args?.projectId ?? args?.data?.projectId,
        title: args?.title ?? args?.data?.title,
        status: args?.status ?? args?.data?.status ?? 'todo',
      };
      tasks.push(row);
      return row;
    }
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
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

vi.mock('../store/useLogStore', () => ({ appLog: () => {}, appWarn: () => {}, appError: () => {} }));

beforeEach(() => {
  projects = [
    { id: ACTIVE, name: 'Active Project', lifecycle: 'active', status: 'active', metadata: {} },
    { id: FROZEN, name: 'Frozen Project', lifecycle: 'frozen', status: 'active', metadata: {} },
    { id: UNKNOWN, name: 'Typo Project', lifecycle: 'froze', status: 'active', metadata: {} },
  ];
  tasks = [];
  projectGetOverride = null;
  invoke.mockClear();
});

/** A chat grant set resolved from the user's OWN message. */
function chatGrants(message: string, binding: string) {
  return resolveChatMutationAuthority({
    userMessage: message,
    writeBasisCandidates: findExplicitWriteCandidates(message),
    establishedProjectContext: { projectId: binding },
  });
}

function chatAuthority(binding: string, name: string, message: string) {
  return createChatMutationAuthority({
    projectBinding: binding,
    projectBindingName: name,
    grants: chatGrants(message, binding),
  });
}

function scope(projectId: string, projectName: string) {
  return { kind: 'trusted' as const, projectId, projectName };
}

describe('N-01 — a project update earns the grant the advertised tools need', () => {
  it('issues an UPDATE project grant for "uppfærðu rekstrarprófíl verkefnisins"', () => {
    const grants = chatGrants('Uppfærðu rekstrarprófíl verkefnisins.', ACTIVE);
    const projectGrant = grants.find((g) => g.register === 'project');
    expect(projectGrant).toBeTruthy();
    expect(projectGrant!.operation).toBe('update');
  });

  it('does NOT grant project READ clauses or project DELETE', () => {
    expect(chatGrants('Hvað er prófíll verkefnisins?', ACTIVE)).toHaveLength(0);
    expect(chatGrants('Eyða verkefninu.', ACTIVE).some((g) => g.register === 'project')).toBe(false);
  });

  it('allows update_project_profile on the bound project and refuses another id', () => {
    const authority = chatAuthority(ACTIVE, 'Active Project', 'Uppfærðu rekstrarprófíl verkefnisins.');
    const ctx = { mutationAuthority: authority, projectId: ACTIVE, projectScope: scope(ACTIVE, 'Active Project') };

    const allowed = authorizeMutation(
      { name: 'update_project_profile', args: { id: ACTIVE, contractType: 'Fixed-price' } },
      ctx,
    );
    expect(allowed.allowed).toBe(true);

    // A fresh authority: the first call reserved its single-cardinality grant.
    const wrongAuthority = chatAuthority(ACTIVE, 'Active Project', 'Uppfærðu rekstrarprófíl verkefnisins.');
    const wrong = authorizeMutation(
      { name: 'update_project_profile', args: { id: FROZEN, contractType: 'Fixed-price' } },
      { ...ctx, mutationAuthority: wrongAuthority },
    );
    expect(wrong.allowed).toBe(false);
    expect(wrong.rule).toBe('PROJECT_MISMATCH');
  });

  it('accepts a project NAME as the selector, and refuses a name that disagrees', () => {
    const ctx = { projectId: ACTIVE, projectScope: scope(ACTIVE, 'Active Project') };
    const fresh = () =>
      chatAuthority(ACTIVE, 'Active Project', 'Uppfærðu rekstrarprófíl verkefnisins.');

    expect(
      authorizeMutation(
        { name: 'update_project_profile', args: { id: 'Active Project', contractType: 'x' } },
        { ...ctx, mutationAuthority: fresh() },
      ).allowed,
    ).toBe(true);
    const disagreeing = authorizeMutation(
      { name: 'update_project_profile', args: { id: 'Frozen Project', contractType: 'x' } },
      { ...ctx, mutationAuthority: fresh() },
    );
    expect(disagreeing.allowed).toBe(false);
    expect(disagreeing.rule).toBe('PROJECT_MISMATCH');
  });
});

describe('N-01 — the verified TARGET governs, not an unrelated context project', () => {
  it('FROZEN context → explicitly named ACTIVE target: the project profile update APPLIES', async () => {
    const message = 'Uppfærðu rekstrarprófíl Active Project.';
    const authority = chatAuthority(ACTIVE, 'Active Project', message);
    const { toolExecutor } = await import('../lib/toolExecutor');

    const result = await toolExecutor.execute(
      { name: 'update_project_profile', args: { id: ACTIVE, contractType: 'E2E active target' } } as any,
      {
        projectId: FROZEN,
        projectScope: scope(ACTIVE, 'Active Project'),
        namedProjectId: ACTIVE,
        namedProjectName: 'Active Project',
        mutationAuthority: authority,
      } as any,
    );

    expect(result.metadata?.notApplied).toBeUndefined();
    const row = projects.find((p) => p.id === ACTIVE)!;
    expect(row.metadata?.profile?.contractType).toBe('E2E active target');
    expect(invoke.mock.calls.some(([c]) => c === 'project:update')).toBe(true);
  });

  it('ACTIVE context → explicitly named FROZEN target: refused with the FROZEN state', async () => {
    const message = 'Uppfærðu rekstrarprófíl Frozen Project.';
    const authority = chatAuthority(FROZEN, 'Frozen Project', message);
    const { toolExecutor } = await import('../lib/toolExecutor');

    const result = await toolExecutor.execute(
      { name: 'update_project_profile', args: { id: FROZEN, contractType: 'must not land' } } as any,
      {
        projectId: ACTIVE,
        projectScope: scope(FROZEN, 'Frozen Project'),
        namedProjectId: FROZEN,
        namedProjectName: 'Frozen Project',
        mutationAuthority: authority,
      } as any,
    );

    expect(result.metadata).toMatchObject({ notApplied: true });
    expect(result.content).toMatch(/frozen/i);
    expect(result.content).toMatch(/Nothing was changed\./);
    expect(projects.find((p) => p.id === FROZEN)!.metadata?.profile).toBeUndefined();
    expect(invoke.mock.calls.some(([c]) => c === 'project:update')).toBe(false);
  });

  it('FROZEN context → explicit ACTIVE target for a REGISTER write also succeeds', async () => {
    const message = 'Búðu til verkþátt í Active Project.';
    const authority = chatAuthority(ACTIVE, 'Active Project', message);
    const { toolExecutor } = await import('../lib/toolExecutor');

    const result = await toolExecutor.execute(
      { name: 'create_task', args: { projectId: ACTIVE, title: 'Active-project task' } } as any,
      {
        projectId: FROZEN,
        projectScope: scope(ACTIVE, 'Active Project'),
        namedProjectId: ACTIVE,
        namedProjectName: 'Active Project',
        mutationAuthority: authority,
      } as any,
    );

    expect(result.metadata?.notApplied).toBeUndefined();
    expect(tasks.filter((t) => t.projectId === ACTIVE)).toHaveLength(1);
  });

  it('an authority bound to the frozen context still cannot write the active project', async () => {
    // The same turn, but the user named NOTHING: binding stays the frozen
    // context. A model-supplied active id is not user authority.
    const authority = chatAuthority(FROZEN, 'Frozen Project', 'Uppfærðu prófíl verkefnisins.');
    const { toolExecutor } = await import('../lib/toolExecutor');

    const result = await toolExecutor.execute(
      { name: 'update_project_profile', args: { id: ACTIVE, contractType: 'model chose' } } as any,
      {
        projectId: FROZEN,
        projectScope: { kind: 'none' },
        mutationAuthority: authority,
      } as any,
    );

    expect(result.metadata).toMatchObject({ notApplied: true });
    expect(projects.find((p) => p.id === ACTIVE)!.metadata?.profile).toBeUndefined();
    expect(invoke.mock.calls.some(([c]) => c === 'project:update')).toBe(false);
  });
});

describe('N-01 — ambiguity and a missing/stale target fail closed', () => {
  it('refuses a write when the named project is ambiguous', async () => {
    const message = 'Uppfærðu rekstrarprófíl verkefnisins.';
    const authority = chatAuthority(ACTIVE, 'Active Project', message);
    const { toolExecutor } = await import('../lib/toolExecutor');

    const result = await toolExecutor.execute(
      { name: 'update_project_profile', args: { id: ACTIVE, contractType: 'nope' } } as any,
      {
        projectId: ACTIVE,
        projectScope: {
          kind: 'ambiguous',
          candidates: [
            { id: ACTIVE, name: 'Active Project' },
            { id: FROZEN, name: 'Frozen Project' },
          ],
        },
        mutationAuthority: authority,
      } as any,
    );

    expect(result.metadata).toMatchObject({ notApplied: true });
    expect(result.content).toMatch(/more than one project/i);
    expect(invoke.mock.calls.some(([c]) => c === 'project:update')).toBe(false);
  });

  it('refuses an id that does not exist', async () => {
    const authority = chatAuthority(ACTIVE, 'Active Project', 'Uppfærðu rekstrarprófíl verkefnisins.');
    const { toolExecutor } = await import('../lib/toolExecutor');

    const result = await toolExecutor.execute(
      { name: 'update_project_profile', args: { id: MISSING, contractType: 'nope' } } as any,
      { projectId: ACTIVE, projectScope: scope(ACTIVE, 'Active Project'), mutationAuthority: authority } as any,
    );

    expect(result.metadata).toMatchObject({ notApplied: true });
    expect(invoke.mock.calls.some(([c]) => c === 'project:update')).toBe(false);
  });

  it('refuses when the resolved project disappears before the write (stale target)', async () => {
    // `project:list` still sees it (the target was resolved), but the fresh read
    // at write time does not. The handler must refuse, not resurrect a guess.
    projectGetOverride = (id) => (id === ACTIVE ? null : projects.find((p) => p.id === id) ?? null);
    const authority = chatAuthority(ACTIVE, 'Active Project', 'Uppfærðu rekstrarprófíl verkefnisins.');
    const { toolExecutor } = await import('../lib/toolExecutor');

    const result = await toolExecutor.execute(
      { name: 'update_project_profile', args: { id: ACTIVE, contractType: 'nope' } } as any,
      { projectId: ACTIVE, projectScope: scope(ACTIVE, 'Active Project'), mutationAuthority: authority } as any,
    );

    expect(result.metadata).toMatchObject({ notApplied: true });
    expect(invoke.mock.calls.some(([c]) => c === 'project:update')).toBe(false);
  });
});
