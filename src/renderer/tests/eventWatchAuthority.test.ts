/**
 * ONE ATLAS — EVENT-WATCH chat authority (`watch_for_event`).
 *
 * The native Part 18 asks, verbatim, "Segðu mér þegar E2E-STEYPA — Ljúka steypu
 * er lokið" and queues `watch_for_event`. Until this increment the chat
 * authority issued NO grant for that tool (there was no `watch` register, no
 * write language and no `REGISTER_GRANTS` family), so the ONE executor refused
 * the call with NO_MATCHING_GRANT.
 *
 * What is authorised is deliberately smaller than "a watch may be created":
 *
 *   • an explicit watch command, in the user's own words;
 *   • ONE app-resolved target row in the turn's project;
 *   • an event the target entity can actually emit, narrowed by the event
 *     concept the user named;
 *   • `action: notify` (the user asked to be told, not for a Skill run);
 *   • single-use, and a duplicate observer is not created twice.
 *
 * Every positive assertion reads the fixture row the handler persisted AFTER
 * its own read-back. These cases do not simulate a successful write.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  createChatMutationAuthority,
  type TurnMutationAuthority,
} from '../lib/atlasRuntime/mutationAuthority';
import { deniedWriteGate, gateWriteGrants } from '../lib/atlasRuntime/instructionWriteGate';
import { resolveChatMutationAuthority } from '../lib/atlasRuntime/chatAuthority';
import { findExplicitWriteCandidates } from '../lib/atlasRuntime/writeBasis';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import { preflightEntities } from '../lib/atlasRuntime/entityPreflight';
import type { ResolvedEntity } from '../lib/atlasRuntime/entityPreflight';

const P1 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const P2 = '1a2b3c4d-6b5a-4948-8736-251403f2e1d0';
const TASK_A = '33333333-1111-4111-8111-111111111111';
const TASK_B = '33333333-1111-4111-8111-111111111222';
const RFI_701 = '11111111-1111-4111-8111-111111111701';
const RISK_1 = '44444444-1111-4111-8111-111111111111';

const TASK_TITLE = 'E2E-STEYPA — Ljúka steypu';

let intents: any[] = [];
let lifecycle = 'active';
const calls: Array<{ command: string; args: any }> = [];

let seq = 0;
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
    case 'task:list':
      return [
        { id: TASK_A, projectId: P1, title: TASK_TITLE, status: 'todo' },
        { id: TASK_B, projectId: P1, title: 'Önnur verkþáttur', status: 'todo' },
      ];
    case 'risk:list':
      return [{ id: RISK_1, projectId: P1, title: 'Veður seinkar steypu', status: 'open' }];
    case 'rfi:list':
      return [
        {
          id: RFI_701,
          projectId: P1,
          rfiNo: 'RFI-701',
          subject: 'Steypa í varðveisluhúsi',
          status: 'under_review',
        },
      ];
    case 'deliverable_list':
      return [];
    case 'scheduled_intent_create': {
      const data = args?.data ?? {};
      const row = {
        id: `si_test_${++seq}`,
        status: 'pending',
        firedAt: null,
        resultSummary: '',
        ...data,
      };
      intents.push(row);
      return row;
    }
    case 'scheduled_intent_list': {
      const projectId = args?.projectId;
      const status = args?.status;
      return intents.filter(
        (r) => (!projectId || r.projectId === projectId) && (!status || r.status === status)
      );
    }
    case 'task:update': {
      const row = [
        { id: TASK_A, projectId: P1, title: TASK_TITLE, status: 'todo' },
        { id: TASK_B, projectId: P1, title: 'Önnur verkþáttur', status: 'todo' },
      ].find((r) => r.id === args?.id);
      if (!row) throw new Error('task not found');
      Object.assign(row, args?.data);
      return { ...row };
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
  intents = [];
  lifecycle = 'active';
  calls.length = 0;
  seq = 0;
  invoke.mockClear();
});

const executor = async () => (await import('../lib/toolExecutor')).toolExecutor;

const taskEntity = (over: Partial<ResolvedEntity> = {}): ResolvedEntity => ({
  reference: TASK_TITLE,
  register: 'task',
  id: TASK_A,
  label: TASK_TITLE,
  status: 'todo',
  via: 'title',
  projectId: P1,
  ...over,
});

const rfiEntity = (over: Partial<ResolvedEntity> = {}): ResolvedEntity => ({
  reference: 'RFI-701',
  register: 'rfi',
  id: RFI_701,
  label: 'Steypa í varðveisluhúsi',
  status: 'under_review',
  via: 'reference',
  projectId: P1,
  ...over,
});

const riskEntity = (over: Partial<ResolvedEntity> = {}): ResolvedEntity => ({
  reference: 'Veður seinkar steypu',
  register: 'risk',
  id: RISK_1,
  label: 'Veður seinkar steypu',
  status: 'open',
  via: 'title',
  projectId: P1,
  ...over,
});

const grantsFor = (
  message: string,
  entities: ResolvedEntity[] = [],
  projectId: string | undefined = P1
) =>
  resolveChatMutationAuthority({
    userMessage: message,
    writeBasisCandidates: findExplicitWriteCandidates(message),
    establishedProjectContext: { projectId },
    entityResolution: entities,
    turnIdentity: 'turn_watch',
  });

const authorityFor = (
  message: string,
  entities: ResolvedEntity[] = [],
  projectBinding: string | undefined = P1
): TurnMutationAuthority =>
  createChatMutationAuthority({
    turnId: 'turn_watch',
    projectBinding,
    projectBindingName: projectBinding === P1 ? 'Alpha' : undefined,
    grants: grantsFor(message, entities, projectBinding),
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

const watchCall = (args: Record<string, unknown>) => ({ name: 'watch_for_event', args } as any);

const baseArgs = (over: Record<string, unknown> = {}) => ({
  title: `Notify me about ${TASK_TITLE}`,
  eventType: 'task.completed',
  entityName: TASK_TITLE,
  action: 'notify',
  ...over,
});

const creates = () => calls.filter((c) => c.command === 'scheduled_intent_create');

describe('an explicit watch request binds ONE row and ONE supported event', () => {
  it('classifies the request as a WRITE in the watch register, and preflights the title', async () => {
    const message = `Segðu mér þegar ${TASK_TITLE} er lokið`;
    const intent = classifyTurn(message);
    expect(intent.verb).toBe('write');
    expect(intent.writeKind).toBe('create');
    expect(intent.registers.has('watch')).toBe(true);

    const resolved = await preflightEntities(message, intent, { projectId: P1 });
    const task = resolved.find((e) => e.register === 'task' && e.id === TASK_A);
    expect(task, JSON.stringify(resolved)).toBeTruthy();
    expect(task?.label).toBe(TASK_TITLE);
  });

  it('creates the watch the user asked for, and reads the row back', async () => {
    const ex = await executor();
    const message = `Segðu mér þegar ${TASK_TITLE} er lokið`;
    const auth = authorityFor(message, [taskEntity()]);
    expect(auth.grants).toHaveLength(1);
    expect(auth.grants[0]).toMatchObject({
      operation: 'create',
      family: 'watch_for_event',
      register: 'watch',
      exactTargetId: TASK_A,
    });
    expect(auth.grants[0].allowedValues?.get('eventType')).toEqual(['task.completed']);

    const res = await ex.execute(watchCall(baseArgs()), ctx(message, auth) as any);
    expect(res.metadata?.notApplied).toBeUndefined();
    // P1-03 — the confirmation is truthful about the runtime. This suite runs
    // with the fail-closed default (proactive monitoring OFF), so the row is
    // saved and NOT promised as an armed watch.
    expect(res.content).toMatch(/Watch saved/i);
    expect(res.content).toMatch(/proactive monitoring is currently OFF/i);
    expect(res.content).toMatch(/No notification will run/i);
    expect(res.content).not.toMatch(/I'll let you know/i);
    expect(res.content).toContain(TASK_TITLE);

    expect(intents).toHaveLength(1);
    const row = intents[0];
    expect(row.triggerKind).toBe('event');
    expect(row.eventType).toBe('task.completed');
    expect(row.action).toBe('notify');
    expect(JSON.parse(row.eventFilter)).toEqual({ entityId: TASK_A, entityType: 'task' });
    expect(row.projectId).toBe(P1);
  });

  it('accepts an OMITTED action — the handler default is notify', async () => {
    const ex = await executor();
    const message = `Segðu mér þegar ${TASK_TITLE} er lokið`;
    const auth = authorityFor(message, [taskEntity()]);
    const res = await ex.execute(watchCall(baseArgs({ action: undefined })), ctx(message, auth) as any);
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(intents).toHaveLength(1);
    expect(intents[0].action).toBe('notify');
  });

  it('binds an RFI status change by its canonical reference', async () => {
    const ex = await executor();
    const message = 'Segðu mér þegar RFI-701 er svarað';
    const auth = authorityFor(message, [rfiEntity()]);
    expect(auth.grants).toHaveLength(1);
    expect(auth.grants[0].allowedValues?.get('eventType')).toEqual(['rfi.status_changed']);
    const res = await ex.execute(
      watchCall({
        title: 'Notify me when RFI-701 is answered',
        eventType: 'rfi.status_changed',
        entityName: 'RFI-701',
      }),
      ctx(message, auth) as any
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(intents[0].eventType).toBe('rfi.status_changed');
    expect(JSON.parse(intents[0].eventFilter).entityId).toBe(RFI_701);
  });

  it('a dash-split title does not also authorise a task UPDATE', async () => {
    // The sentence contains the word "lokið" after the em dash; the clause
    // splitter cuts there. Only the WATCH may be authorised — never a task
    // status write the user did not ask for.
    const message = `Segðu mér þegar ${TASK_TITLE} er lokið`;
    const grants = grantsFor(message, [taskEntity()]);
    expect(grants).toHaveLength(1);
    expect(grants[0].register).toBe('watch');
    expect(grants.some((g) => g.register === 'task')).toBe(false);
  });
});

describe('questions, statements, negations and quotes grant nothing', () => {
  const noWatchGrant = (message: string, entities: ResolvedEntity[] = [taskEntity()]) => {
    expect(grantsFor(message, entities)).toEqual([]);
  };

  it('a read-only question grants nothing', () => {
    noWatchGrant(`Hvað er staðan á ${TASK_TITLE}?`);
  });

  it('a state report grants nothing', () => {
    noWatchGrant(`${TASK_TITLE} er lokið`);
  });

  it('a negated request grants nothing', () => {
    noWatchGrant(`Ekki segja mér þegar ${TASK_TITLE} er lokið`);
  });

  it('a quoted request is content, not a command', () => {
    noWatchGrant(`Skrifaðu í minnisblað: "Segðu mér þegar ${TASK_TITLE} er lokið"`);
  });

  it('a watch with no app-established project grants nothing', () => {
    const message = `Segðu mér þegar ${TASK_TITLE} er lokið`;
    expect(
      resolveChatMutationAuthority({
        userMessage: message,
        writeBasisCandidates: findExplicitWriteCandidates(message),
        establishedProjectContext: {},
        entityResolution: [taskEntity()],
      })
    ).toEqual([]);
  });

  it('a target resolved in ANOTHER project grants nothing', () => {
    expect(
      grantsFor(`Segðu mér þegar ${TASK_TITLE} er lokið`, [taskEntity({ projectId: P2 })])
    ).toEqual([]);
  });

  it('no resolved target grants nothing — a watch is on ONE specific row', () => {
    expect(grantsFor(`Segðu mér þegar ${TASK_TITLE} er lokið`, [])).toEqual([]);
  });

  it('an ambiguous target (two rows with the same title) grants nothing', () => {
    expect(
      grantsFor(`Segðu mér þegar ${TASK_TITLE} er lokið`, [
        taskEntity(),
        taskEntity({ id: TASK_B }),
      ])
    ).toEqual([]);
  });

  it('a named event the entity cannot emit grants nothing', () => {
    // A risk has created/status events, not a completion event.
    expect(grantsFor('Segðu mér þegar Veður seinkar steypu er lokið', [riskEntity()])).toEqual([]);
  });
});

describe('the grant is bound to ONE row, ONE event, ONE use', () => {
  it('refuses a model-chosen DIFFERENT event', async () => {
    const ex = await executor();
    const message = `Segðu mér þegar ${TASK_TITLE} er lokið`;
    const auth = authorityFor(message, [taskEntity()]);
    const res = await ex.execute(
      watchCall(baseArgs({ eventType: 'task.updated' })),
      ctx(message, auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(creates()).toHaveLength(0);
  });

  it('refuses a model-chosen DIFFERENT target', async () => {
    const ex = await executor();
    const message = `Segðu mér þegar ${TASK_TITLE} er lokið`;
    const auth = authorityFor(message, [taskEntity()]);
    const res = await ex.execute(
      watchCall(baseArgs({ entityName: 'Önnur verkþáttur' })),
      ctx(message, auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(creates()).toHaveLength(0);
  });

  it('refuses a model-chosen DIFFERENT project', async () => {
    const ex = await executor();
    const message = `Segðu mér þegar ${TASK_TITLE} er lokið`;
    const auth = authorityFor(message, [taskEntity()]);
    const res = await ex.execute(
      watchCall(baseArgs({ projectId: P2 })),
      ctx(message, auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(creates()).toHaveLength(0);
  });

  it('refuses an action=run_skill watch', async () => {
    const ex = await executor();
    const message = `Segðu mér þegar ${TASK_TITLE} er lokið`;
    const auth = authorityFor(message, [taskEntity()]);
    const res = await ex.execute(
      watchCall(baseArgs({ action: 'run_skill', skillId: 'deadline_review' })),
      ctx(message, auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(creates()).toHaveLength(0);
  });

  it('refuses a sibling field beside the authorised ones', async () => {
    const ex = await executor();
    const message = `Segðu mér þegar ${TASK_TITLE} er lokið`;
    const auth = authorityFor(message, [taskEntity()]);
    const res = await ex.execute(
      watchCall(baseArgs({ skillLookaheadDays: 30 })),
      ctx(message, auth) as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(creates()).toHaveLength(0);
  });

  it('a single-use grant cannot create a second observer by replay', async () => {
    const ex = await executor();
    const message = `Segðu mér þegar ${TASK_TITLE} er lokið`;
    const auth = authorityFor(message, [taskEntity()]);
    const first = await ex.execute(watchCall(baseArgs()), ctx(message, auth) as any);
    const second = await ex.execute(watchCall(baseArgs()), ctx(message, auth) as any);
    expect(first.metadata?.notApplied).toBeUndefined();
    expect(second.metadata?.notApplied).toBe(true);
    expect(intents).toHaveLength(1);
  });

  it('a second explicit request for the SAME watch does not duplicate the observer', async () => {
    const ex = await executor();
    const message = `Segðu mér þegar ${TASK_TITLE} er lokið`;
    const first = await ex.execute(
      watchCall(baseArgs()),
      ctx(message, authorityFor(message, [taskEntity()])) as any
    );
    expect(first.metadata?.notApplied).toBeUndefined();

    // A later turn is a NEW grant (grants are per turn), but the row identity
    // is the (event, target, action) triple — so the handler reports it.
    const second = await ex.execute(
      watchCall(baseArgs()),
      ctx(message, authorityFor(message, [taskEntity()])) as any
    );
    expect(second.metadata?.notApplied).toBe(true);
    // P1-03 — the row exists, but the reply may not claim an armed watch when
    // the event layer is not running.
    expect(second.content).toContain('is already saved');
    expect(second.content).not.toContain('Already watching');
    expect(second.content).not.toContain('It is watching');
    expect(intents).toHaveLength(1);
  });

  it('the shared instruction gate removes a granted watch', async () => {
    const ex = await executor();
    const message = `Segðu mér þegar ${TASK_TITLE} er lokið`;
    const resolved = grantsFor(message, [taskEntity()]);
    const auth = createChatMutationAuthority({
      projectBinding: P1,
      grants: gateWriteGrants(resolved, deniedWriteGate('pasted content')),
    });
    const res = await ex.execute(watchCall(baseArgs()), ctx(message, auth) as any);
    expect(res.metadata?.notApplied).toBe(true);
    expect(creates()).toHaveLength(0);
  });

  it('no authority refuses before any IPC', async () => {
    const ex = await executor();
    const message = `Segðu mér þegar ${TASK_TITLE} er lokið`;
    const res = await ex.execute(watchCall(baseArgs()), ctx(message, undefined) as any);
    expect(res.metadata?.notApplied).toBe(true);
    expect(creates()).toHaveLength(0);
  });
});

describe('the activation mutation a watch depends on', () => {
  it('a title-named task update via targetName is authorised', async () => {
    const ex = await executor();
    const message = `Lokaðu ${TASK_TITLE}`;
    const auth = authorityFor(message, [taskEntity()]);
    const res = await ex.execute(
      { name: 'update_task', args: { targetName: TASK_TITLE, projectId: P1, status: 'done' } } as any,
      ctx(message, auth) as any
    );
    expect(res.content, res.content).not.toMatch(/no trusted mutation authority/i);
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(calls.some((c) => c.command === 'task:update')).toBe(true);
  });

  it('the harness marker does not change the task update grant', async () => {
    const ex = await executor();
    const message = `Lokaðu ${TASK_TITLE} (CASE-ACTIVATE projectId=${P1} otherId=${P2} taskId=${TASK_A} siblingId=${TASK_B})`;
    const auth = authorityFor(message, [taskEntity()]);
    expect(auth.grants.some((g) => g.register === 'task'), JSON.stringify(auth.grants)).toBe(true);
    const res = await ex.execute(
      { name: 'update_task', args: { targetName: TASK_TITLE, projectId: P1, status: 'done' } } as any,
      ctx(message, auth) as any
    );
    expect(res.content, res.content).not.toMatch(/no trusted mutation authority/i);
    expect(res.metadata?.notApplied).toBeUndefined();
  });
});

describe('the watch never spreads into another surface', () => {
  it('writes only the commitment row — no task, mission, proposal or Playbook action', async () => {
    const ex = await executor();
    const message = `Segðu mér þegar ${TASK_TITLE} er lokið`;
    const auth = authorityFor(message, [taskEntity()]);
    await ex.execute(watchCall(baseArgs()), ctx(message, auth) as any);

    const writes = calls
      .map((c) => c.command)
      .filter(
        (c) =>
          ![
            'project:list',
            'project:get',
            'task:list',
            'rfi:list',
            'risk:list',
            'deliverable_list',
            'scheduled_intent_list',
          ].includes(c)
      );
    expect(writes).toEqual(['scheduled_intent_create']);
  });
});
