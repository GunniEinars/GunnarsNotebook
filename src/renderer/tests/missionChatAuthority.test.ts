/**
 * ONE ATLAS — Mission chat-creation authority.
 *
 * The legacy native suite (Parts 19–22) drives `create_mission` through a real
 * chat turn. The tool was advertised, gated and implemented, but the chat
 * authority could never issue an applicable grant: there was no `mission`
 * register, no mission write language and no `REGISTER_GRANTS` family, so the
 * ONE executor refused every call with NO_MATCHING_GRANT.
 *
 * These cases run the REAL resolver and the REAL executor with a mocked IPC
 * adapter — the user's own message becomes the grant; a model-supplied project,
 * target, kind or replay never widens it. They deliberately do NOT simulate a
 * successful write: every positive assertion reads the fixture row the handler
 * persisted and read back.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  createChatMutationAuthority,
  type TurnMutationAuthority,
} from '../lib/atlasRuntime/mutationAuthority';
import { deniedWriteGate, gateWriteGrants } from '../lib/atlasRuntime/instructionWriteGate';
import { resolveChatMutationAuthority } from '../lib/atlasRuntime/chatAuthority';
import { findExplicitWriteCandidates } from '../lib/atlasRuntime/writeBasis';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import type { ResolvedEntity } from '../lib/atlasRuntime/entityPreflight';
import { requiresHumanApprovalForOrigin } from '../lib/humanApproval';

const P1 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const P2 = '1a2b3c4d-6b5a-4948-8736-251403f2e1d0';
const RFI_777 = '11111111-1111-4111-8111-111111111777';
const RFI_888 = '11111111-1111-4111-8111-111111111888';
const DEL_102 = '22222222-2222-4222-8222-222222222102';

let rfis: any[] = [];
let deliverables: any[] = [];
let intents: any[] = [];
let lifecycle = 'active';
let nextId = 1;
const calls: Array<{ command: string; args: any }> = [];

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
    case 'scheduled_intent_create': {
      const row = { id: `intent_${nextId++}`, status: 'pending', ...args.data };
      intents.push(row);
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
  rfis = [
    { id: RFI_777, projectId: P1, rfiNo: 'RFI-777', subject: 'Steypa í varðveisluhúsi', status: 'under_review' },
    { id: RFI_888, projectId: P1, rfiNo: 'RFI-888', subject: 'Loftræsing', status: 'submitted' },
  ];
  deliverables = [
    { id: DEL_102, projectId: P1, code: 'AF-102', title: 'Burðarholshönnun', status: 'planned' },
  ];
  intents = [];
  lifecycle = 'active';
  nextId = 1;
  calls.length = 0;
  invoke.mockClear();
});

afterEach(async () => {
  const { useAiSettingsStore } = await import('../store/useAiSettingsStore');
  useAiSettingsStore.setState({ aiTrustLevel: 'supervised' } as any);
});

const executor = async () => (await import('../lib/toolExecutor')).toolExecutor;

const entity = (over: Partial<ResolvedEntity> = {}): ResolvedEntity => ({
  reference: 'RFI-777',
  register: 'rfi',
  id: RFI_777,
  label: 'Steypa í varðveisluhúsi',
  status: 'under_review',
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
    turnId: 'turn_mission',
    projectBinding,
    projectBindingName: projectBinding === P1 ? 'Alpha' : undefined,
    grants: resolveChatMutationAuthority({
      userMessage: message,
      writeBasisCandidates: findExplicitWriteCandidates(message),
      establishedProjectContext: { projectId: projectBinding },
      entityResolution: entities,
      turnIdentity: 'turn_mission',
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

const createMission = (
  args: Record<string, unknown> = {
    missionType: 'rfi_resolution',
    entityName: 'RFI-777',
    objective: 'RFI-777 resolved before the pour',
  }
) => ({ name: 'create_mission', args } as any);

const wasWritten = (command: string) => calls.some((c) => c.command === command);

describe('the message itself establishes a bounded Mission create grant', () => {
  it('classifies "Fylgdu RFI-777 eftir" as a mission CREATE, not an RFI create', () => {
    const intent = classifyTurn('Fylgdu RFI-777 eftir þar til hún er svarað');
    expect(intent.verb).toBe('write');
    expect(intent.writeKind).toBe('create');
    expect(intent.registers.has('mission')).toBe(true);
    const grants = resolveChatMutationAuthority({
      userMessage: 'Fylgdu RFI-777 eftir þar til hún er svarað',
      writeBasisCandidates: findExplicitWriteCandidates('Fylgdu RFI-777 eftir þar til hún er svarað'),
      establishedProjectContext: { projectId: P1 },
      entityResolution: [entity()],
    });
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({
      operation: 'create',
      family: 'mission',
      register: 'mission',
      exactTargetId: RFI_777,
      cardinality: 'single',
    });
    // The RFI is the SUBJECT the mission monitors, never a row to create.
    expect(grants.some((g) => g.register === 'rfi')).toBe(false);
  });

  it('creates ONE persisted Mission bound to the canonical target and the project', async () => {
    const ex = await executor();
    const message = 'Fylgdu RFI-777 eftir þar til hún er svarað';
    const auth = authorityFor(message, [entity()]);
    const res = await ex.execute(createMission(), ctx(message, auth) as any);

    expect(res.metadata?.notApplied).toBeUndefined();
    expect(res.content).toMatch(/Mission created/i);
    expect(intents).toHaveLength(1);
    expect(intents[0]).toMatchObject({
      projectId: P1,
      commitmentKind: 'mission',
      missionKind: 'rfi_resolution',
      missionStatus: 'active',
      missionTargetId: RFI_777,
      missionTargetType: 'rfi',
    });
    // Read-back is part of the handler: the list it verifies against is a real
    // call, not the create response.
    expect(wasWritten('scheduled_intent_list')).toBe(true);
    expect(wasWritten('scheduled_intent_create')).toBe(true);
  });

  it('binds a deliverable mission by the reference the user typed', async () => {
    const ex = await executor();
    const message = 'Fylgdu AF-102 eftir þar til hún er gefin út';
    const auth = authorityFor(message);
    const res = await ex.execute(
      createMission({ missionType: 'deliverable_issuance', entityName: 'AF-102', objective: 'AF-102 issued' }),
      ctx(message, auth) as any
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(intents).toHaveLength(1);
    expect(intents[0].missionTargetId).toBe(DEL_102);
    expect(intents[0].missionKind).toBe('deliverable_issuance');
  });

  it('accepts the app-resolved title as the target name for a title-bound RFI', async () => {
    const ex = await executor();
    const message = 'Fylgdu Steypa í varðveisluhúsi eftir þar til hún er svarað';
    const titleEntity = entity({ reference: '', via: 'title' });
    const auth = authorityFor(message, [titleEntity]);
    const res = await ex.execute(
      createMission({ missionType: 'rfi_resolution', entityName: 'Steypa í varðveisluhúsi', objective: 'x' }),
      ctx(message, auth) as any
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(intents[0].missionTargetId).toBe(RFI_777);
  });
});

describe('a read-only or ambiguous turn grants nothing', () => {
  const refuses = async (message: string, call: any, entities: ResolvedEntity[] = []) => {
    const ex = await executor();
    const auth = authorityFor(message, entities);
    const res = await ex.execute(call, ctx(message, auth) as any);
    expect(res.metadata?.notApplied).toBe(true);
    return res;
  };

  it('a question about Missions creates no grant and no row', async () => {
    const message = 'Hvaða Missions eru virkar?';
    expect(resolveChatMutationAuthority({ userMessage: message, writeBasisCandidates: findExplicitWriteCandidates(message) })).toEqual([]);
    await refuses(message, createMission());
    expect(intents).toHaveLength(0);
  });

  it('a how-to question ("Hvernig fylgi ég …") is not a command', async () => {
    const message = 'Hvernig fylgi ég RFI-777 eftir?';
    expect(resolveChatMutationAuthority({
      userMessage: message,
      writeBasisCandidates: findExplicitWriteCandidates(message),
      establishedProjectContext: { projectId: P1 },
      entityResolution: [entity()],
    })).toEqual([]);
    await refuses(message, createMission(), [entity()]);
    expect(intents).toHaveLength(0);
  });

  it('a negated mission frame grants nothing', async () => {
    const message = 'Ekki fylgja RFI-777 eftir.';
    expect(resolveChatMutationAuthority({
      userMessage: message,
      writeBasisCandidates: findExplicitWriteCandidates(message),
      establishedProjectContext: { projectId: P1 },
      entityResolution: [entity()],
    })).toEqual([]);
    expect(intents).toHaveLength(0);
  });

  it('two targets in one clause are ambiguous — no grant, no row', async () => {
    const message = 'Fylgdu RFI-777 og RFI-888 eftir.';
    const auth = authorityFor(message, [
      entity(),
      entity({ reference: 'RFI-888', id: RFI_888, label: 'Loftræsing' }),
    ]);
    const ex = await executor();
    const res = await ex.execute(createMission(), ctx(message, auth) as any);
    expect(res.metadata?.notApplied).toBe(true);
    expect(intents).toHaveLength(0);
  });

  it('a Mission command with no established project grants nothing', async () => {
    const message = 'Fylgdu RFI-777 eftir.';
    const auth = createChatMutationAuthority({
      turnId: 'turn_mission',
      projectBinding: undefined,
      grants: resolveChatMutationAuthority({
        userMessage: message,
        writeBasisCandidates: findExplicitWriteCandidates(message),
        establishedProjectContext: {},
        entityResolution: [entity()],
      }),
    });
    const ex = await executor();
    const res = await ex.execute(
      createMission(),
      ctx(message, auth, { projectScope: { kind: 'none' }, namedProjectId: undefined }) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(intents).toHaveLength(0);
  });

  it('a legacy/untrusted turn (no grants) refuses even an explicit Mission call', async () => {
    const ex = await executor();
    const auth = createChatMutationAuthority({ projectBinding: P1 });
    const res = await ex.execute(
      createMission(),
      ctx('Fylgdu RFI-777 eftir.', auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(intents).toHaveLength(0);
  });

  it('the shared instruction/content gate removes a Mission grant when it denies writes', async () => {
    const message = 'Fylgdu RFI-777 eftir.';
    const auth = authorityFor(message, [entity()]);
    expect(auth.grants).toHaveLength(1);
    const gated = createChatMutationAuthority({
      projectBinding: P1,
      grants: gateWriteGrants(auth.grants, deniedWriteGate('pasted content')),
    });
    const ex = await executor();
    const res = await ex.execute(createMission(), ctx(message, gated) as any);
    expect(res.metadata?.notApplied).toBe(true);
    expect(intents).toHaveLength(0);
  });
});

describe('the grant is bound to the project, the target, ONE kind and ONE use', () => {
  it('refuses a model-supplied different project', async () => {
    const ex = await executor();
    const message = 'Fylgdu RFI-777 eftir.';
    const auth = authorityFor(message, [entity()]);
    const res = await ex.execute(
      createMission({ missionType: 'rfi_resolution', entityName: 'RFI-777', objective: 'x', projectId: P2 }),
      ctx(message, auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(intents).toHaveLength(0);
  });

  it('a grant minted for one project/conversation cannot be reused in another', async () => {
    const ex = await executor();
    const message = 'Fylgdu RFI-777 eftir.';
    const auth = authorityFor(message, [entity()]); // bound to P1
    const res = await ex.execute(
      createMission(),
      ctx(message, auth, {
        projectId: P2,
        projectScope: { kind: 'trusted', projectId: P2, projectName: 'Beta' },
        namedProjectId: P2,
      }) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(intents).toHaveLength(0);
  });

  it('refuses a model-supplied different target in the same project', async () => {
    const ex = await executor();
    const message = 'Fylgdu RFI-777 eftir.';
    const auth = authorityFor(message, [entity()]);
    const res = await ex.execute(
      createMission({ missionType: 'rfi_resolution', entityName: 'RFI-888', objective: 'x' }),
      ctx(message, auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(intents).toHaveLength(0);
  });

  it('refuses a model-supplied different Mission kind for a bound RFI', async () => {
    const ex = await executor();
    const message = 'Fylgdu RFI-777 eftir.';
    const auth = authorityFor(message, [entity()]);
    const res = await ex.execute(
      createMission({ missionType: 'deliverable_issuance', entityName: 'RFI-777', objective: 'x' }),
      ctx(message, auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(intents).toHaveLength(0);
  });

  it('replays only once — the same single-use grant cannot create a second Mission', async () => {
    const ex = await executor();
    const message = 'Fylgdu RFI-777 eftir.';
    const auth = authorityFor(message, [entity()]);
    const first = await ex.execute(createMission(), ctx(message, auth) as any);
    const second = await ex.execute(createMission(), ctx(message, auth) as any);
    expect(first.metadata?.notApplied).toBeUndefined();
    expect(second.metadata?.notApplied).toBe(true);
    expect(intents).toHaveLength(1);
  });

  it('a re-resolved request after a "restart" is refused by the durable duplicate guard', async () => {
    const ex = await executor();
    const message = 'Fylgdu RFI-777 eftir.';
    const first = await ex.execute(createMission(), ctx(message, authorityFor(message, [entity()])) as any);
    expect(first.metadata?.notApplied).toBeUndefined();
    // Fresh authority (a new process would build exactly this), same durable row.
    const second = await ex.execute(createMission(), ctx(message, authorityFor(message, [entity()])) as any);
    expect(second.metadata?.notApplied).toBe(true);
    // P1-03 — the row exists, but the reply may not claim active monitoring.
    expect(second.content).toMatch(/is already saved/i);
    expect(second.content).not.toMatch(/Already monitoring/i);
    expect(intents).toHaveLength(1);
  });

  it('two explicitly requested Missions in separated clauses are each granted once', async () => {
    const ex = await executor();
    const message = 'Fylgdu RFI-777 eftir. Fylgdu AF-102 eftir.';
    const auth = authorityFor(message, [entity()]);
    const a = await ex.execute(createMission(), ctx(message, auth) as any);
    const b = await ex.execute(
      createMission({ missionType: 'deliverable_issuance', entityName: 'AF-102', objective: 'y' }),
      ctx(message, auth) as any
    );
    const c = await ex.execute(createMission(), ctx(message, auth) as any);
    expect(a.metadata?.notApplied).toBeUndefined();
    expect(b.metadata?.notApplied).toBeUndefined();
    expect(c.metadata?.notApplied).toBe(true);
    expect(intents).toHaveLength(2);
  });

  it('missing required fields refuse at the handler and create nothing', async () => {
    const ex = await executor();
    const message = 'Fylgdu RFI-777 eftir.';
    const auth = authorityFor(message, [entity()]);
    const res = await ex.execute(
      createMission({ missionType: 'rfi_resolution', entityName: 'RFI-777' }),
      ctx(message, auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/objective is required/i);
    expect(intents).toHaveLength(0);
  });
});

describe('creation is not execution', () => {
  it('a created Mission performs no worker, Playbook, message, task or register write', async () => {
    const ex = await executor();
    const message = 'Fylgdu RFI-777 eftir.';
    const auth = authorityFor(message, [entity()]);
    await ex.execute(createMission(), ctx(message, auth) as any);

    const writeCommands = calls
      .map((c) => c.command)
      .filter((c) => c !== 'project:list' && c !== 'project:get' && c !== 'rfi:list' && c !== 'deliverable_list' && c !== 'scheduled_intent_list');
    expect(writeCommands).toEqual(['scheduled_intent_create']);
    expect(intents[0]).toMatchObject({
      action: 'notify',
      triggerKind: 'mission',
      commitmentKind: 'mission',
    });
    expect(wasWritten('telegram:sendPush')).toBe(false);
    expect(wasWritten('scheduled_intent_claim')).toBe(false);
  });

  it('does not add a new human-approval requirement (the existing policy is unchanged)', () => {
    // Mission creation is not in the high-impact set. The assignment requires
    // existing approval rules to remain authoritative, NOT that a new card be
    // invented for a non-destructive commitment. A destructive operation still
    // requires one in the same policy.
    expect(requiresHumanApprovalForOrigin('create_mission', {}, 'chat')).toBe(false);
    expect(requiresHumanApprovalForOrigin('delete_task', {}, 'chat')).toBe(true);
  });
});
