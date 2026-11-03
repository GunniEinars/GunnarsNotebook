/**
 * ONE ATLAS — canonical RFI / deliverable STATUS-update authority.
 *
 * The legacy Mission lifecycle scripts (`.e2e-tauri/atlas-e2e.mjs` Parts 19–22)
 * create a real Mission and then need the register to actually change so the
 * read-only Mission evaluator can observe the outcome. That failed for two
 * separate reasons, both reproduced here against the REAL resolver and the REAL
 * executor:
 *
 *   • `STATUS_CONSTRAINTS` had no rule for an RFI `draft` (or `submitted` /
 *     `under_review`) and NO deliverable entry at all, and `statusVocabulary`
 *     could not name the deliverable vocabulary — so an explicit "Settu RFI-777
 *     í drög" / "Settu AF-102 í vinnslu" produced NO update grant;
 *   • an `AF-\d+` reference named no register and no preflight source, so the
 *     app could not resolve the deliverable the user had named.
 *
 * The fix is bounded on every axis the assignment demands: exactly ONE
 * app-resolved row, exactly ONE `status` field, exactly ONE canonical value the
 * user's own words settle, project- and conversation-scoped, single-use, and a
 * read-back before any success sentence.
 *
 * These cases do NOT simulate a successful write: every positive assertion reads
 * the fixture row the handler persisted AFTER the mocked Rust command's own
 * read-back. A statement about a Mission's progress ("AF-102 er í vinnslu") is
 * deliberately NOT a command and must still grant nothing.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  createChatMutationAuthority,
  type TurnMutationAuthority,
} from '../lib/atlasRuntime/mutationAuthority';
import { deniedWriteGate, gateWriteGrants } from '../lib/atlasRuntime/instructionWriteGate';
import { resolveChatMutationAuthority } from '../lib/atlasRuntime/chatAuthority';
import { findExplicitWriteCandidates } from '../lib/atlasRuntime/writeBasis';
import type { ResolvedEntity } from '../lib/atlasRuntime/entityPreflight';

const P1 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const P2 = '1a2b3c4d-6b5a-4948-8736-251403f2e1d0';
const RFI_777 = '11111111-1111-4111-8111-111111111777';
const RFI_888 = '11111111-1111-4111-8111-111111111888';
const DEL_102 = '22222222-2222-4222-8222-222222222102';
const DEL_202 = '22222222-2222-4222-8222-222222222202';

let rfis: any[] = [];
let deliverables: any[] = [];
let intents: any[] = [];
let lifecycle = 'active';
const calls: Array<{ command: string; args: any }> = [];

const writeRow = (rows: any[], id: string, data: any) => {
  const row = rows.find((r) => r.id === id);
  if (!row) throw new Error('row not found');
  Object.assign(row, data);
  // Mirrors the Rust commands: they re-read the persisted row and return IT,
  // never the request payload.
  return { ...row };
};

const invoke = vi.fn(async (command: string, args: any) => {
  calls.push({ command, args });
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
    case 'rfi:list':
      return rfis.filter((r) => !args?.projectId || r.projectId === args.projectId);
    case 'deliverable_list':
      return deliverables.filter((d) => !args?.projectId || d.projectId === args.projectId);
    case 'scheduled_intent_list':
      return intents.filter((r) => !args?.projectId || r.projectId === args.projectId);
    case 'rfi:update':
      return writeRow(rfis, args.id, args.data);
    case 'deliverable_update':
      return writeRow(deliverables, args.id, args.data);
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
  rfis = [
    { id: RFI_777, projectId: P1, rfiNo: 'RFI-777', subject: 'Steypa í varðveisluhúsi', status: 'under_review', response: '' },
    { id: RFI_888, projectId: P1, rfiNo: 'RFI-888', subject: 'Loftræsing', status: 'submitted', response: '' },
  ];
  deliverables = [
    { id: DEL_102, projectId: P1, code: 'AF-102', title: 'Burðarholshönnun', status: 'planned' },
    { id: DEL_202, projectId: P1, code: 'AF-202', title: 'Burðarvirki', status: 'planned' },
  ];
  intents = [];
  lifecycle = 'active';
  calls.length = 0;
  invoke.mockClear();
});

const executor = async () => (await import('../lib/toolExecutor')).toolExecutor;

const rfiEntity = (over: Partial<ResolvedEntity> = {}): ResolvedEntity => ({
  reference: 'RFI-777',
  register: 'rfi',
  id: RFI_777,
  label: 'Steypa í varðveisluhúsi',
  status: 'under_review',
  via: 'reference',
  projectId: P1,
  ...over,
});

const delEntity = (over: Partial<ResolvedEntity> = {}): ResolvedEntity => ({
  reference: 'AF-102',
  register: 'deliverable',
  id: DEL_102,
  label: 'Burðarholshönnun',
  status: 'planned',
  via: 'reference',
  projectId: P1,
  ...over,
});

/** Exactly what `agentController` builds for a turn. */
const authorityFor = (
  message: string,
  entities: ResolvedEntity[] = [],
  projectBinding: string | undefined = P1
): TurnMutationAuthority =>
  createChatMutationAuthority({
    turnId: 'turn_status',
    projectBinding,
    projectBindingName: projectBinding === P1 ? 'Alpha' : undefined,
    grants: resolveChatMutationAuthority({
      userMessage: message,
      writeBasisCandidates: findExplicitWriteCandidates(message),
      establishedProjectContext: { projectId: projectBinding },
      entityResolution: entities,
      turnIdentity: 'turn_status',
    }),
  } as any);

const ctx = (message: string, authority: any, over: Record<string, unknown> = {}) => ({
  projectId: P1,
  projectScope: { kind: 'trusted' as const, projectId: P1, projectName: 'Alpha' },
  namedProjectId: P1,
  rawUserMessage: message,
  trustedUserMessage: message,
  mutationAuthority: authority,
  ...over,
});

const updateRfi = (args: Record<string, unknown>) => ({ name: 'update_rfi', args } as any);
const updateDeliverable = (args: Record<string, unknown>) => ({ name: 'update_deliverable', args } as any);

const writesTo = (command: string) => calls.filter((c) => c.command === command);

describe('the user’s own words settle ONE canonical status', () => {
  it('closes the ONE RFI the user named, and reads the persisted row back', async () => {
    const ex = await executor();
    const message = 'Lokaðu RFI-777';
    const auth = authorityFor(message, [rfiEntity()]);
    const res = await ex.execute(updateRfi({ rfiNo: 'RFI-777', status: 'closed' }), ctx(message, auth) as any);

    expect(res.metadata?.notApplied).toBeUndefined();
    expect(res.content).toContain('RFI-777');
    expect(res.content).toContain('closed');
    expect(rfis.find((r) => r.id === RFI_777)?.status).toBe('closed');
    // The id the handler wrote is the app-resolved canonical id, never the name.
    expect(writesTo('rfi:update')).toHaveLength(1);
    expect(writesTo('rfi:update')[0].args.id).toBe(RFI_777);
    expect(rfis.find((r) => r.id === RFI_888)?.status).toBe('submitted');
  });

  it('sets an RFI to draft by name — the missing constraint that blocked Part 19', async () => {
    const ex = await executor();
    const message = 'Settu RFI-777 í drög';
    const auth = authorityFor(message, [rfiEntity()]);
    const grants = (auth as any).grants ?? [];
    expect(grants.some((g: any) => g.register === 'rfi' && g.operation === 'update')).toBe(true);
    const res = await ex.execute(updateRfi({ id: 'RFI-777', status: 'draft' }), ctx(message, auth) as any);

    expect(res.metadata?.notApplied).toBeUndefined();
    expect(rfis.find((r) => r.id === RFI_777)?.status).toBe('draft');
  });

  it('moves a deliverable to in_progress — the missing register/preflight path', async () => {
    const ex = await executor();
    const message = 'Settu AF-102 í vinnslu';
    const auth = authorityFor(message, [delEntity()]);
    const res = await ex.execute(
      updateDeliverable({ code: 'AF-102', status: 'in_progress' }),
      ctx(message, auth) as any
    );

    expect(res.metadata?.notApplied).toBeUndefined();
    expect(res.content).toContain('in_progress');
    expect(deliverables.find((d) => d.id === DEL_102)?.status).toBe('in_progress');
    expect(writesTo('deliverable_update')[0].args.id).toBe(DEL_102);
    expect(deliverables.find((d) => d.id === DEL_202)?.status).toBe('planned');
  });

  it('records a deliverable as delivered by its app-resolved title', async () => {
    const ex = await executor();
    const message = 'Settu AF-102 sem afhenta';
    const auth = authorityFor(message, [delEntity()]);
    const res = await ex.execute(
      updateDeliverable({ title: 'Burðarholshönnun', status: 'delivered' }),
      ctx(message, auth) as any
    );

    expect(res.metadata?.notApplied).toBeUndefined();
    expect(deliverables.find((d) => d.id === DEL_102)?.status).toBe('delivered');
  });

  it('accepts the canonical id the app resolved', async () => {
    const ex = await executor();
    const message = 'Lokaðu RFI-777';
    const auth = authorityFor(message, [rfiEntity()]);
    const res = await ex.execute(updateRfi({ id: RFI_777, status: 'closed' }), ctx(message, auth) as any);
    expect(res.metadata?.notApplied).toBeUndefined();
  });
});

describe('a statement, a question, a quote or a negation grants nothing', () => {
  const refuses = async (message: string, call: any, entities: ResolvedEntity[] = []) => {
    const ex = await executor();
    const auth = authorityFor(message, entities);
    const res = await ex.execute(call, ctx(message, auth) as any);
    expect(res.metadata?.notApplied, `${message} → ${res.content}`).toBe(true);
    return res;
  };

  it('a state report is not a command (AF-102 er í vinnslu)', async () => {
    const message = 'AF-102 er í vinnslu';
    expect(
      resolveChatMutationAuthority({
        userMessage: message,
        writeBasisCandidates: findExplicitWriteCandidates(message),
        establishedProjectContext: { projectId: P1 },
        entityResolution: [delEntity()],
      })
    ).toEqual([]);
    await refuses(message, updateDeliverable({ code: 'AF-102', status: 'in_progress' }), [delEntity()]);
    expect(deliverables.find((d) => d.id === DEL_102)?.status).toBe('planned');
  });

  it('a state report about an RFI is not a command (RFI-777 hefur verið svarað)', async () => {
    const message = 'RFI-777 hefur verið svarað';
    await refuses(message, updateRfi({ rfiNo: 'RFI-777', status: 'answered' }), [rfiEntity()]);
    expect(rfis.find((r) => r.id === RFI_777)?.status).toBe('under_review');
  });

  it('a read-only question grants nothing', async () => {
    const message = 'Hvað er staðan á RFI-777?';
    await refuses(message, updateRfi({ rfiNo: 'RFI-777', status: 'closed' }), [rfiEntity()]);
    expect(writesTo('rfi:update')).toHaveLength(0);
  });

  it('a quoted status instruction is content, not a command', async () => {
    const message = 'Skrifaðu í minnisblað: "Lokaðu RFI-777"';
    const grants = resolveChatMutationAuthority({
      userMessage: message,
      writeBasisCandidates: findExplicitWriteCandidates(message),
      establishedProjectContext: { projectId: P1 },
      entityResolution: [rfiEntity()],
    });
    expect(grants.some((g) => g.register === 'rfi' && g.operation === 'update')).toBe(false);
  });

  it('a negated instruction grants nothing', async () => {
    const message = 'Ekki loka RFI-777';
    await refuses(message, updateRfi({ rfiNo: 'RFI-777', status: 'closed' }), [rfiEntity()]);
    expect(rfis.find((r) => r.id === RFI_777)?.status).toBe('under_review');
  });

  it('an RFI status the register does not have settles no value', async () => {
    const message = 'Settu RFI-777 í vinnslu';
    expect(
      resolveChatMutationAuthority({
        userMessage: message,
        writeBasisCandidates: findExplicitWriteCandidates(message),
        establishedProjectContext: { projectId: P1 },
        entityResolution: [rfiEntity()],
      })
    ).toEqual([]);
    await refuses(message, updateRfi({ rfiNo: 'RFI-777', status: 'in_progress' }), [rfiEntity()]);
  });
});

describe('the grant is bound to ONE row, ONE field, ONE value, ONE use', () => {
  it('refuses a model-selected DIFFERENT row', async () => {
    const ex = await executor();
    const message = 'Lokaðu RFI-777';
    const auth = authorityFor(message, [rfiEntity()]);
    const res = await ex.execute(updateRfi({ id: RFI_888, status: 'closed' }), ctx(message, auth) as any);
    expect(res.metadata?.notApplied).toBe(true);
    expect(rfis.every((r) => r.status === 'under_review' || r.status === 'submitted')).toBe(true);
  });

  it('refuses a call that names no target at all', async () => {
    const ex = await executor();
    const message = 'Lokaðu RFI-777';
    const auth = authorityFor(message, [rfiEntity()]);
    const res = await ex.execute(updateRfi({ status: 'closed' }), ctx(message, auth) as any);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('refuses an unrelated sibling field beside the authorised status', async () => {
    const ex = await executor();
    const message = 'Lokaðu RFI-777';
    const auth = authorityFor(message, [rfiEntity()]);
    const res = await ex.execute(
      updateRfi({ rfiNo: 'RFI-777', status: 'closed', priority: 'critical' }),
      ctx(message, auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(rfis.find((r) => r.id === RFI_777)?.status).toBe('under_review');
  });

  it('refuses a model-supplied status the user did not settle', async () => {
    const ex = await executor();
    const message = 'Settu RFI-777 í drög';
    const auth = authorityFor(message, [rfiEntity()]);
    const res = await ex.execute(updateRfi({ rfiNo: 'RFI-777', status: 'closed' }), ctx(message, auth) as any);
    expect(res.metadata?.notApplied).toBe(true);
    expect(rfis.find((r) => r.id === RFI_777)?.status).toBe('under_review');
  });

  it('refuses a status that is not a member of the register vocabulary', async () => {
    const ex = await executor();
    const message = 'Settu AF-102 í vinnslu';
    const auth = authorityFor(message, [delEntity()]);
    const res = await ex.execute(
      updateDeliverable({ code: 'AF-102', status: 'issued' }),
      ctx(message, auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(deliverables.find((d) => d.id === DEL_102)?.status).toBe('planned');
  });

  it('refuses a model-supplied different project', async () => {
    const ex = await executor();
    const message = 'Lokaðu RFI-777';
    const auth = authorityFor(message, [rfiEntity()]);
    const res = await ex.execute(
      updateRfi({ rfiNo: 'RFI-777', projectId: P2, status: 'closed' }),
      ctx(message, auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(rfis.find((r) => r.id === RFI_777)?.status).toBe('under_review');
  });

  it('a grant minted for one project cannot be reused in another', async () => {
    const ex = await executor();
    const message = 'Lokaðu RFI-777';
    const auth = authorityFor(message, [rfiEntity()]); // bound to P1
    const res = await ex.execute(
      updateRfi({ rfiNo: 'RFI-777', status: 'closed' }),
      ctx(message, auth, {
        projectId: P2,
        projectScope: { kind: 'trusted', projectId: P2, projectName: 'Beta' },
        namedProjectId: P2,
      }) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('replays only once — the same single-use grant cannot write twice', async () => {
    const ex = await executor();
    const message = 'Lokaðu RFI-777';
    const auth = authorityFor(message, [rfiEntity()]);
    const first = await ex.execute(updateRfi({ rfiNo: 'RFI-777', status: 'closed' }), ctx(message, auth) as any);
    const second = await ex.execute(updateRfi({ rfiNo: 'RFI-777', status: 'answered' }), ctx(message, auth) as any);
    expect(first.metadata?.notApplied).toBeUndefined();
    expect(second.metadata?.notApplied).toBe(true);
    expect(writesTo('rfi:update')).toHaveLength(1);
  });

  it('a second update under one grant is refused even with the same value', async () => {
    const ex = await executor();
    const message = 'Lokaðu RFI-777';
    const auth = authorityFor(message, [rfiEntity()]);
    await ex.execute(updateRfi({ rfiNo: 'RFI-777', status: 'closed' }), ctx(message, auth) as any);
    const second = await ex.execute(updateRfi({ rfiNo: 'RFI-777', status: 'closed' }), ctx(message, auth) as any);
    expect(second.metadata?.notApplied).toBe(true);
    expect(writesTo('rfi:update')).toHaveLength(1);
  });

  it('no authority refuses; the shared instruction gate removes a granted write', async () => {
    const ex = await executor();
    const message = 'Lokaðu RFI-777';
    const none = await ex.execute(updateRfi({ rfiNo: 'RFI-777', status: 'closed' }), ctx(message, undefined) as any);
    expect(none.metadata?.notApplied).toBe(true);

    const auth = authorityFor(message, [rfiEntity()]);
    const gated = createChatMutationAuthority({
      projectBinding: P1,
      grants: gateWriteGrants((auth as any).grants, deniedWriteGate('pasted content')),
    });
    const denied = await ex.execute(updateRfi({ rfiNo: 'RFI-777', status: 'closed' }), ctx(message, gated) as any);
    expect(denied.metadata?.notApplied).toBe(true);
    expect(writesTo('rfi:update')).toHaveLength(0);
  });
});

describe('ambiguity and cross-project identity are refused', () => {
  it('two rows sharing the reference yield no grant', async () => {
    const message = 'Lokaðu RFI-777';
    expect(
      resolveChatMutationAuthority({
        userMessage: message,
        writeBasisCandidates: findExplicitWriteCandidates(message),
        establishedProjectContext: { projectId: P1 },
        entityResolution: [rfiEntity(), rfiEntity({ id: RFI_888, label: 'Loftræsing' })],
      })
    ).toEqual([]);
  });

  it('a row resolved in ANOTHER project yields no grant', async () => {
    const message = 'Lokaðu RFI-777';
    expect(
      resolveChatMutationAuthority({
        userMessage: message,
        writeBasisCandidates: findExplicitWriteCandidates(message),
        establishedProjectContext: { projectId: P1 },
        entityResolution: [rfiEntity({ projectId: P2 })],
      })
    ).toEqual([]);
  });

  it('a deliverable in another project yields no grant', async () => {
    const message = 'Settu AF-102 í vinnslu';
    expect(
      resolveChatMutationAuthority({
        userMessage: message,
        writeBasisCandidates: findExplicitWriteCandidates(message),
        establishedProjectContext: { projectId: P1 },
        entityResolution: [delEntity({ projectId: P2 })],
      })
    ).toEqual([]);
  });

  it('a create-shaped clause naming an EXISTING reference never authorises a create', async () => {
    // "Skráðu" is an unsettled create/update verb. Because AF-102 already
    // exists, a create grant would be the duplicate-row shape; fail closed.
    const message = 'Skráðu AF-102 sem afhenta';
    const grants = resolveChatMutationAuthority({
      userMessage: message,
      writeBasisCandidates: findExplicitWriteCandidates(message),
      establishedProjectContext: { projectId: P1 },
      entityResolution: [delEntity()],
    });
    expect(grants).toEqual([]);
  });
});

describe('the legacy lifecycle phrasings resolve to the canonical values', () => {
  it.each([
    ['Settu RFI-777 í drög', 'rfi', 'draft'],
    ['Settu RFI-777 í yfirferð', 'rfi', 'under_review'],
    ['Merktu RFI-777 sem svaraða', 'rfi', 'answered'],
    ['Loka RFI-777 formlega', 'rfi', 'closed'],
    ['Settu AF-102 í vinnslu', 'deliverable', 'in_progress'],
    ['Settu AF-102 sem afhenta', 'deliverable', 'delivered'],
    ['Settu AF-102 sem samþykkta', 'deliverable', 'approved'],
  ])('%s → %s status %s', (message, register, value) => {
    const entity = register === 'rfi' ? rfiEntity() : delEntity();
    const grants = resolveChatMutationAuthority({
      userMessage: message,
      writeBasisCandidates: findExplicitWriteCandidates(message),
      establishedProjectContext: { projectId: P1 },
      entityResolution: [entity],
    });
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ operation: 'update', register, exactTargetId: entity.id });
    expect(grants[0].allowedFields).toEqual(['status']);
    expect(grants[0].allowedValues?.get('status')).toEqual([value]);
  });
});

describe('a verified write never spreads beyond the register', () => {  it('does not create a Mission, task, proposal, notification or Playbook action', async () => {
    const ex = await executor();
    const message = 'Lokaðu RFI-777';
    const auth = authorityFor(message, [rfiEntity()]);
    await ex.execute(updateRfi({ rfiNo: 'RFI-777', status: 'closed' }), ctx(message, auth) as any);

    const writes = calls
      .map((c) => c.command)
      .filter(
        (c) =>
          !['project:list', 'project:get', 'rfi:list', 'deliverable_list', 'scheduled_intent_list'].includes(c)
      );
    expect(writes).toEqual(['rfi:update']);
    expect(intents).toHaveLength(0);
  });

  it('claims no undo for an update (updates have no operation-log entry)', async () => {
    const ex = await executor();
    const message = 'Lokaðu RFI-777';
    const auth = authorityFor(message, [rfiEntity()]);
    const res = await ex.execute(updateRfi({ rfiNo: 'RFI-777', status: 'closed' }), ctx(message, auth) as any);
    expect((res.metadata as any)?.undoOperationId).toBeUndefined();
    expect((res.metadata as any)?.undo).toBeUndefined();
  });
});
