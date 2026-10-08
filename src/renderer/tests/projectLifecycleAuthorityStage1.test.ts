/**
 * Stage 1 — project lifecycle authority closure, and semantics+authority together.
 *
 * Stage A found (docs/ATLAS_RUNTIME_AS_IS_AUDIT.md §9/§21) that the project
 * CONTAINER writes bypass the lifecycle gate: `update_project`,
 * `update_project_profile` and `delete_project` were excluded from
 * `PROJECT_SCOPED_REGISTERS` and called only the scope-only
 * `checkScopeBlocksWrite`, so a Frozen/Closed/unknown-lifecycle project could
 * still have its name, status or description changed, or be deleted, by Atlas.
 *
 * These tests drive the REAL `toolExecutor.execute()` against a mocked adapter
 * and assert the actual persisted rows — not the source text.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { testAuthority } from './helpers/testAuthority';
import {
  classifyTurn,
  routeCapability,
  deriveTurnMutationPolicy,
  deriveWriteEnvelope,
  envelopeHintFor,
} from '../lib/atlasRuntime';

const PROJECT = 'aaaaaaaa-1111-4111-8111-111111111111';

let projects: any[] = [];
let deleteReturn = 1;
const deleteCalls: string[] = [];

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'project:list':
      return projects.map((p) => ({ ...p }));
    case 'project:get': {
      const id = typeof args === 'string' ? args : args?.id;
      const row = projects.find((p) => p.id === id);
      return row ? { ...row } : null;
    }
    case 'project:update': {
      const row = projects.find((p) => p.id === args.id);
      if (!row) return null;
      Object.assign(row, args.data);
      if (args.data?.metadata) row.metadata = args.data.metadata;
      return { ...row };
    }
    case 'project:create': {
      const created = {
        id: 'cccccccc-4444-4444-8444-444444444444',
        name: args?.name ?? 'Nýtt verkefni',
        lifecycle: 'active',
        status: 'active',
        metadata: {},
      };
      projects.push(created);
      return { ...created };
    }
    case 'project:delete': {
      deleteCalls.push(args);
      if (deleteReturn > 0) projects = projects.filter((p) => p.id !== args);
      return deleteReturn;
    }
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

beforeEach(() => {
  projects = [
    { id: PROJECT, name: 'Menningarhúsið', lifecycle: 'active', status: 'active', metadata: {} },
    { id: 'bbbbbbbb-2222-4222-8222-222222222222', name: 'Ölgerðin', lifecycle: 'active', status: 'active', metadata: {} },
  ];
  deleteReturn = 1;
  deleteCalls.length = 0;
  invoke.mockClear();
});

async function run(name: string, args: Record<string, unknown>, context?: any) {
  const { toolExecutor } = await import('../lib/toolExecutor');
  // A bounded test authority so these LIFECYCLE cases reach the lifecycle /
  // project-authority gates; the mutation-authority permission gate is proven
  // separately in `mutationAuthorityExecutor.test.ts`.
  return toolExecutor.execute({ name, args } as any, {
    mutationAuthority: testAuthority([
      'create_project',
      'delete_project',
      'update_project',
      'update_project_profile',
    ]),
    ...(context ?? {}),
  });
}
const current = () => projects.find((p) => p.id === PROJECT)!;

/** The full turn context the controller builds, from the user's own message. */
function turnContext(message: string) {
  const intent = classifyTurn(message);
  const capability = routeCapability(message, intent, {});
  return {
    context: {
      mutationPolicy: deriveTurnMutationPolicy(message, intent),
      writeEnvelope: deriveWriteEnvelope(message, intent, envelopeHintFor(capability)),
      rawUserMessage: message,
    },
    intent,
  };
}

// ── Phase 5 — the lifecycle gate covers the container ────────────────────────

describe('project lifecycle authority covers the project container', () => {
  it('ACTIVE — update_project is allowed and the row is written', async () => {
    const res = await run('update_project', { id: 'Menningarhúsið', status: 'on_hold' });
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(current().status).toBe('on_hold');
  });

  it('ACTIVE — update_project_profile is allowed and the profile is written', async () => {
    const res = await run('update_project_profile', { id: 'Menningarhúsið', contractType: 'Fast verð' });
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(current().metadata.profile.contractType).toBe('Fast verð');
  });

  it('ACTIVE — delete_project deletes when the row exists', async () => {
    const res = await run('delete_project', { id: PROJECT });
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(deleteCalls).toEqual([PROJECT]);
  });

  for (const lifecycle of ['frozen', 'closed', 'typo-value'] as const) {
    it(`${lifecycle} — update_project is refused on the RESOLVED project`, async () => {
      current().lifecycle = lifecycle;
      const res = await run('update_project', { id: 'Menningarhúsið', status: 'on_hold' });
      expect(res.metadata?.notApplied).toBe(true);
      expect(res.content).toMatch(/Nothing was changed\.$/);
      expect(current().status).toBe('active'); // untouched
    });

    it(`${lifecycle} — update_project_profile is refused`, async () => {
      current().lifecycle = lifecycle;
      const res = await run('update_project_profile', { id: 'Menningarhúsið', contractType: 'Fast verð' });
      expect(res.metadata?.notApplied).toBe(true);
      expect(current().metadata.profile).toBeUndefined();
    });

    it(`${lifecycle} — delete_project is refused and never reaches project:delete`, async () => {
      current().lifecycle = lifecycle;
      const res = await run('delete_project', { id: PROJECT });
      expect(res.metadata?.notApplied).toBe(true);
      expect(res.content).toMatch(/Nothing was changed\.$/);
      expect(deleteCalls).toEqual([]);
      expect(projects.some((p) => p.id === PROJECT)).toBe(true);
    });
  }

  it('a terminal STATUS is protected by the same policy (archived/completed/cancelled)', async () => {
    current().status = 'completed';
    const res = await run('update_project', { id: 'Menningarhúsið', name: 'Renamed while finished' });
    expect(res.metadata?.notApplied).toBe(true);
    expect(current().name).toBe('Menningarhúsið');
  });

  it('no resolvable project — no accidental global write', async () => {
    const res = await run('update_project', { status: 'on_hold' });
    expect(res.metadata?.notApplied).toBe(true);
    expect(current().status).toBe('active');
  });

  it('an UNKNOWN project id is not silently treated as Active', async () => {
    const res = await run('update_project', { id: 'cccccccc-3333-4333-8333-333333333333', status: 'on_hold' });
    expect(res.metadata?.notApplied).toBe(true);
    expect(current().status).toBe('active');
  });

  it('creating a NEW project is not blocked by a frozen ROUTE project', async () => {
    // `create_project` is project-scoped (review-turn veto + subset) but there is
    // no EXISTING project whose lifecycle could refuse it; gating it on the
    // active route project would wrongly block creating while a frozen one is open.
    projects[1].lifecycle = 'frozen';
    const before = projects.length;
    const res = await run(
      'create_project',
      { name: 'Nýtt verkefni' },
      { projectId: projects[1].id }
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(projects.length).toBe(before + 1);
  });
});

// ── Phase 6 — negation + authority together ──────────────────────────────────

describe('negation and lifecycle authority combine', () => {
  it('FROZEN project + "Don\'t update this project." → zero write', async () => {
    current().lifecycle = 'frozen';
    const { context } = turnContext("Don't update this project.");
    const res = await run('update_project', { id: 'Menningarhúsið', status: 'on_hold' }, context);
    expect(res.metadata?.notApplied).toBe(true);
    expect(current().status).toBe('active');
  });

  it('FROZEN project + "Update this project." → lifecycle refusal, no write', async () => {
    current().lifecycle = 'frozen';
    const { context } = turnContext('Update this project.');
    // "this project" is the OPEN one: the real turn carries the active project
    // as user authority, which v3.79.20 requires before any project-scoped write.
    const res = await run('update_project', { id: 'Menningarhúsið', status: 'on_hold' }, { ...context, projectId: PROJECT });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/frozen/i);
    expect(current().status).toBe('active');
  });

  it('ACTIVE project + "Why did you update this project?" → zero write', async () => {
    const { context } = turnContext('Why did you update this project?');
    const res = await run('update_project', { id: 'Menningarhúsið', status: 'on_hold' }, context);
    expect(res.metadata?.notApplied).toBe(true);
    expect(current().status).toBe('active');
  });

  it('ACTIVE project + "Should I update this project?" → zero write', async () => {
    const { context } = turnContext('Should I update this project?');
    const res = await run('update_project', { id: 'Menningarhúsið', status: 'on_hold' }, context);
    expect(res.metadata?.notApplied).toBe(true);
    expect(current().status).toBe('active');
  });

  it('ACTIVE project + "Analyze the project but don\'t change anything." → zero write', async () => {
    const { context } = turnContext("Analyze the project but don't change anything.");
    const res = await run('update_project_profile', { id: 'Menningarhúsið', contractType: 'Fast verð' }, context);
    expect(res.metadata?.notApplied).toBe(true);
    expect(current().metadata.profile).toBeUndefined();
  });

  it('ACTIVE project + "Update this project." → normal write path', async () => {
    const { context } = turnContext('Update this project.');
    const res = await run('update_project', { id: 'Menningarhúsið', status: 'on_hold' }, { ...context, projectId: PROJECT });
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(current().status).toBe('on_hold');
  });

  it('authority follows the RESOLVED target, not the route project', async () => {
    // The route project (Ölgerðin) is frozen, but the call names the active one.
    projects[1].lifecycle = 'frozen';
    const { context } = turnContext('Update Menningarhúsið.');
    const res = await run('update_project', { id: 'Menningarhúsið', status: 'on_hold' }, {
      ...context,
      // The message NAMES Menningarhúsið: the real preflight resolves it into
      // the turn's scope, which is the user authority v3.79.20 requires.
      projectScope: { kind: 'trusted', projectId: PROJECT, projectName: 'Menningarhúsið' },
      namedProjectId: PROJECT,
      namedProjectName: 'Menningarhúsið',
      projectId: projects[1].id,
    });
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(current().status).toBe('on_hold');
    expect(projects[1].status).toBe('active'); // the frozen route project is untouched
  });
});
