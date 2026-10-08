/**
 * v3.79.23 checkpoint 2b-1 — the mutation-authority contract, Layer 1 (pure).
 *
 * These tests exercise the module directly: identity/non-forgeability, origin
 * classification, scope, one-shot/replay and the nested-state immutability the
 * design contract requires. `Object.freeze` alone is not enough, so each
 * "cannot widen authority" case mutates the EXPOSED object and then proves the
 * gate still refuses.
 */
import { describe, it, expect } from 'vitest';
import {
  authorizeMutation,
  createChatMutationAuthority,
  createSystemAuthority,
  createDevSeedAuthority,
  isTurnMutationAuthority,
  matchGrant,
  mutationFamilyOf,
  mutationOperationOf,
  finalizeMutationAuthority,
  __authorityStateOf,
  type ResolvedWriteGrant,
} from '../lib/atlasRuntime/mutationAuthority';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const OTHER = '1a2b3c4d-6b5a-4948-8736-251403f2e1d0';

const grant = (over: Partial<ResolvedWriteGrant> = {}): ResolvedWriteGrant => ({
  operation: 'update',
  family: 'rfi',
  register: 'rfi',
  cardinality: 'single',
  clauseProvenance: { clause: 'Lokaðu RFI-004', instruction: 'lokaðu RFI-004', start: 0, end: 13 },
  ...over,
});

const run = (
  name: string,
  args: Record<string, any> = {},
  context: any = {}
) => authorizeMutation({ name, args }, context);

describe('runtime authority identity is non-forgeable', () => {
  it('accepts only authority built by the factories', () => {
    expect(isTurnMutationAuthority(createChatMutationAuthority())).toBe(true);
    expect(isTurnMutationAuthority(createSystemAuthority({ subsystem: 'scaffold', tools: ['create_task'] }))).toBe(true);
  });

  it('rejects a plain object that merely has the right shape', () => {
    const forged = { origin: 'system', grants: [], toolFamilies: new Set(['task']), producedAt: Date.now() };
    expect(isTurnMutationAuthority(forged)).toBe(false);
    expect(run('create_task', { projectId: PROJECT }, { mutationAuthority: forged }).rule).toBe(
      'INVALID_AUTHORITY'
    );
  });

  it('rejects an origin-string spoof', () => {
    expect(run('create_task', { projectId: PROJECT }, { mutationAuthority: { origin: 'chat', grants: [] } }).rule).toBe(
      'INVALID_AUTHORITY'
    );
  });

  it('rejects a structuredClone of a real authority', () => {
    const real = createSystemAuthority({ subsystem: 'scaffold', projectId: PROJECT, tools: ['create_task'] });
    const clone = structuredClone(real);
    expect(isTurnMutationAuthority(clone)).toBe(false);
    expect(run('create_task', { projectId: PROJECT }, { mutationAuthority: clone }).rule).toBe('INVALID_AUTHORITY');
  });

  it('rejects a JSON round-trip (symbols and identity are dropped)', () => {
    const real = createSystemAuthority({ subsystem: 'scaffold', projectId: PROJECT, tools: ['create_task'] });
    const revived = JSON.parse(JSON.stringify(real));
    expect(run('create_task', { projectId: PROJECT }, { mutationAuthority: revived }).rule).toBe('INVALID_AUTHORITY');
  });

  it('rejects a spread copy', () => {
    const real = createSystemAuthority({ subsystem: 'scaffold', projectId: PROJECT, tools: ['create_task'] });
    const copy = { ...real };
    expect(run('create_task', { projectId: PROJECT }, { mutationAuthority: copy }).rule).toBe('INVALID_AUTHORITY');
  });
});

describe('reads are never judged; missing authority refuses a mutation', () => {
  it('a read with no authority continues', () => {
    expect(run('list_tasks').allowed).toBe(true);
    expect(run('list_rfis', { projectId: PROJECT }).allowed).toBe(true);
  });

  it('a mutation with no authority is refused', () => {
    const r = run('create_task', { projectId: PROJECT }, {});
    expect(r.allowed).toBe(false);
    expect(r.rule).toBe('NO_AUTHORITY');
  });
});

describe('chat origin: empty grants authorise nothing', () => {
  it('a chat authority with no grants refuses any write', () => {
    const auth = createChatMutationAuthority({ projectBinding: PROJECT });
    for (const tool of ['create_task', 'update_rfi', 'delete_rfi', 'edit_artifact', 'send_telegram_message']) {
      const r = run(tool, { projectId: PROJECT }, { mutationAuthority: auth });
      expect(r.allowed, tool).toBe(false);
      expect(r.rule, tool).toBe('NO_MATCHING_GRANT');
    }
  });

  it('a matching grant is honoured only with operation AND family AND target agreement', () => {
    const auth = createChatMutationAuthority({
      projectBinding: PROJECT,
      grants: [grant({ exactTargetId: 'row-1' })],
    });
    // matches
    expect(run('update_rfi', { id: 'row-1' }, { mutationAuthority: auth }).allowed).toBe(true);
    // operation mismatch
    expect(run('create_rfi', { projectId: PROJECT }, { mutationAuthority: auth }).rule).toBe('NO_MATCHING_GRANT');
    expect(run('delete_rfi', { id: 'row-1' }, { mutationAuthority: auth }).rule).toBe('NO_MATCHING_GRANT');
    // family mismatch
    expect(run('update_task', { id: 'row-1' }, { mutationAuthority: auth }).rule).toBe('NO_MATCHING_GRANT');
    // target mismatch (a call naming a DIFFERENT row than the resolved one)
    expect(run('update_rfi', { id: 'row-2' }, { mutationAuthority: auth }).rule).toBe('NO_MATCHING_GRANT');
  });

  it('an unknown-family grant authorises nothing', () => {
    const auth = createChatMutationAuthority({
      projectBinding: PROJECT,
      grants: [grant({ operation: 'update', family: 'unknown', register: 'rfi' })],
    });
    expect(run('update_rfi', { id: 'row-1' }, { mutationAuthority: auth }).rule).toBe('NO_MATCHING_GRANT');
  });

  it('matchGrant never unions independent operations', () => {
    const grants = [grant({ operation: 'update', family: 'rfi' })];
    expect(matchGrant(grants, 'update_rfi', {}, PROJECT).ok).toBe(true);
    expect(matchGrant(grants, 'create_rfi', {}, PROJECT).ok).toBe(false);
    expect(matchGrant(grants, 'update_task', {}, PROJECT).ok).toBe(false);
  });
});

describe('trusted non-chat origin: bounded by its declared scope', () => {
  it('allows a tool inside its scope', () => {
    const auth = createSystemAuthority({ subsystem: 'scaffold', projectId: PROJECT, tools: ['create_task'] });
    expect(run('create_task', { projectId: PROJECT }, { mutationAuthority: auth }).allowed).toBe(true);
  });

  it('refuses a tool outside its scope', () => {
    const auth = createSystemAuthority({ subsystem: 'scaffold', projectId: PROJECT, tools: ['create_rfi'] });
    const r = run('create_task', { projectId: PROJECT }, { mutationAuthority: auth });
    expect(r.allowed).toBe(false);
    expect(r.rule).toBe('OUT_OF_SCOPE');
  });

  it('refuses a call bound to a different project', () => {
    const auth = createSystemAuthority({ subsystem: 'scaffold', projectId: PROJECT, tools: ['create_task'] });
    const r = run('create_task', { projectId: OTHER }, { mutationAuthority: auth });
    expect(r.allowed).toBe(false);
    expect(r.rule).toBe('PROJECT_MISMATCH');
  });

  it('binds to the exact approved arguments when content-bound', () => {
    const auth = createSystemAuthority({
      subsystem: 'approved-proposal',
      projectId: PROJECT,
      tools: ['create_task'],
      boundArgs: { projectId: PROJECT, title: 'Approved' },
    });
    expect(run('create_task', { projectId: PROJECT, title: 'Approved' }, { mutationAuthority: auth }).allowed).toBe(true);
    const r = run('create_task', { projectId: PROJECT, title: 'Substituted' }, { mutationAuthority: auth });
    expect(r.allowed).toBe(false);
    expect(r.rule).toBe('ARGS_MISMATCH');
  });

  it('an authority with an empty declared scope refuses (fails closed)', () => {
    const auth = createSystemAuthority({ subsystem: 'scaffold', projectId: PROJECT });
    expect(run('create_task', { projectId: PROJECT }, { mutationAuthority: auth }).rule).toBe('OUT_OF_SCOPE');
  });

  it('refuses to mint a chat origin through createSystemAuthority', () => {
    expect(() => createSystemAuthority({ subsystem: 'chat' as never, tools: ['create_task'] })).toThrow();
  });
});

describe('one-shot / replay', () => {
  it('refuses a second use after an APPLIED write', () => {
    const auth = createSystemAuthority({
      subsystem: 'approved-proposal',
      projectId: PROJECT,
      tools: ['create_task'],
      oneShot: true,
    });
    expect(run('create_task', { projectId: PROJECT }, { mutationAuthority: auth }).allowed).toBe(true);
    finalizeMutationAuthority({ mutationAuthority: auth }, true);
    const replay = run('create_task', { projectId: PROJECT }, { mutationAuthority: auth });
    expect(replay.allowed).toBe(false);
    expect(replay.rule).toBe('REPLAY');
  });

  it('releases the reservation when nothing applied, so a retry is allowed', () => {
    const auth = createSystemAuthority({
      subsystem: 'approved-proposal',
      projectId: PROJECT,
      tools: ['create_task'],
      oneShot: true,
    });
    expect(run('create_task', { projectId: PROJECT }, { mutationAuthority: auth }).allowed).toBe(true);
    finalizeMutationAuthority({ mutationAuthority: auth }, false);
    expect(run('create_task', { projectId: PROJECT }, { mutationAuthority: auth }).allowed).toBe(true);
  });

  it('a concurrent second attempt is refused while the first is reserved', () => {
    const auth = createSystemAuthority({
      subsystem: 'approved-proposal',
      projectId: PROJECT,
      tools: ['create_task'],
      oneShot: true,
    });
    expect(run('create_task', { projectId: PROJECT }, { mutationAuthority: auth }).allowed).toBe(true);
    // No finalize yet — the first has reserved it.
    expect(run('create_task', { projectId: PROJECT }, { mutationAuthority: auth }).rule).toBe('REPLAY');
  });
});

describe('nested state cannot be mutated to widen authority', () => {
  it('adding to the exposed toolFamilies Set does not expand scope', () => {
    const auth = createSystemAuthority({ subsystem: 'scaffold', projectId: PROJECT, tools: ['create_task'] });
    (auth.toolFamilies as Set<string>).add('delete_project');
    expect(run('delete_project', { id: 'p' }, { mutationAuthority: auth }).rule).toBe('OUT_OF_SCOPE');
    // The private state is unchanged.
    expect(__authorityStateOf(auth)?.tools).toEqual(['create_task']);
  });

  it('an attempt to reassign the project binding cannot move the authority', () => {
    const auth = createSystemAuthority({ subsystem: 'scaffold', projectId: PROJECT, tools: ['create_task'] });
    try {
      (auth as any).projectBinding = OTHER;
    } catch {
      /* frozen — assignment throws in strict mode */
    }
    const r = run('create_task', { projectId: OTHER }, { mutationAuthority: auth });
    expect(r.allowed).toBe(false);
    expect(r.rule).toBe('PROJECT_MISMATCH');
    expect(__authorityStateOf(auth)?.projectBinding).toBe(PROJECT);
  });

  it('pushing onto the exposed grants array cannot add a grant', () => {
    const auth = createChatMutationAuthority({ projectBinding: PROJECT });
    try {
      (auth.grants as ResolvedWriteGrant[]).push(grant({ family: 'task', register: 'task' }));
    } catch {
      /* frozen */
    }
    expect(run('update_rfi', { id: 'row-1' }, { mutationAuthority: auth }).rule).toBe('NO_MATCHING_GRANT');
    expect(__authorityStateOf(auth)?.grants.length).toBe(0);
  });

  it('the consumption marker is private — a caller cannot reset it', () => {
    const auth = createSystemAuthority({
      subsystem: 'approved-proposal',
      projectId: PROJECT,
      tools: ['create_task'],
      oneShot: true,
    });
    expect(run('create_task', { projectId: PROJECT }, { mutationAuthority: auth }).allowed).toBe(true);
    finalizeMutationAuthority({ mutationAuthority: auth }, true);
    // No public field exists to reset; the snapshot only reports it.
    expect(__authorityStateOf(auth)?.consumed).toBe(true);
    expect((auth as any).consumed).toBeUndefined();
    expect(run('create_task', { projectId: PROJECT }, { mutationAuthority: auth }).rule).toBe('REPLAY');
  });
});

describe('operation / family derivation', () => {
  it('classifies the written verbs and prefixless mutators', () => {
    expect(mutationOperationOf('create_task')).toBe('create');
    expect(mutationOperationOf('update_rfi')).toBe('update');
    expect(mutationOperationOf('delete_risk')).toBe('delete');
    expect(mutationOperationOf('edit_artifact')).toBe('update');
    expect(mutationOperationOf('publish_artifact')).toBe('update');
    expect(mutationOperationOf('send_telegram_message')).toBe('create');
    expect(mutationOperationOf('promote_memory')).toBe('create');
    expect(mutationOperationOf('retract_memory')).toBe('delete');
    expect(mutationOperationOf('apply_workflow_proposals')).toBe('create');
  });

  it('derives the family from the canonical tool-group key', () => {
    expect(mutationFamilyOf('create_task')).toBe('task');
    expect(mutationFamilyOf('update_rfis')).toBe('rfi');
  });
});

describe('dev-seed authority is bounded and dev-gated', () => {
  it('is issued in the test/dev runtime and scoped to the seeder tools', () => {
    const auth = createDevSeedAuthority({ tools: ['create_project', 'create_task'] });
    expect(isTurnMutationAuthority(auth)).toBe(true);
    expect(run('create_task', { projectId: PROJECT }, { mutationAuthority: auth }).allowed).toBe(true);
    expect(run('delete_project', { id: PROJECT }, { mutationAuthority: auth }).rule).toBe('OUT_OF_SCOPE');
  });
});
