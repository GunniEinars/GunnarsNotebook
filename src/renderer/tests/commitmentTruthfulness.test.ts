/**
 * P1-03 — commitment truthfulness.
 *
 * A Mission or event Watch is a stored INTENT. It becomes an armed observer only
 * when the runtime that evaluates it is actually running. These cases drive the
 * REAL projection, the REAL executor handlers and the REAL display shaping.
 *
 * The regression is the old behaviour: `create_mission` replied "I'll keep on …"
 * and `watch_for_event` replied "Watching … I'll let you know …" unconditionally,
 * while proactive monitoring is OFF by default and evaluates neither. Every
 * "inactive" case below failed against that implementation.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  createChatMutationAuthority,
  type TurnMutationAuthority,
} from '../lib/atlasRuntime/mutationAuthority';
import { resolveChatMutationAuthority } from '../lib/atlasRuntime/chatAuthority';
import { findExplicitWriteCandidates } from '../lib/atlasRuntime/writeBasis';
import type { ResolvedEntity } from '../lib/atlasRuntime/entityPreflight';
import { commitmentFact } from '../lib/assistant/stateEvidence';
import { buildDisplayCommitments } from '../lib/autonomousAgent/commitmentsDisplay';
import {
  deriveCommitmentTruth,
  type CommitmentRuntimeSnapshot,
} from '../lib/autonomousAgent/commitmentStatus';
import { startEventTriggers, stopEventTriggers } from '../lib/autonomousAgent/eventTriggers';

const P1 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const RFI_777 = '11111111-1111-4111-8111-111111111777';
const TASK_A = 'bbbbbbbb-2222-4222-8222-222222222222';
const TASK_TITLE = 'Steypuvinna';

let rfis: any[] = [];
let tasks: any[] = [];
let intents: any[] = [];
let nextId = 1;

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'project:list':
      return [{ id: P1, name: 'Alpha', lifecycle: 'active', status: 'active' }];
    case 'project:get':
      return { id: P1, name: 'Alpha', lifecycle: 'active', status: 'active', metadata: {} };
    case 'rfi:list':
      return rfis.filter((r) => !args?.projectId || r.projectId === args.projectId);
    case 'task:list':
      return tasks.filter((t) => !args?.projectId || t.projectId === args.projectId);
    case 'deliverable_list':
      return [];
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
    {
      id: RFI_777,
      projectId: P1,
      rfiNo: 'RFI-777',
      subject: 'Steypa í varðveisluhúsi',
      status: 'under_review',
    },
  ];
  tasks = [{ id: TASK_A, projectId: P1, title: TASK_TITLE, status: 'in-progress' }];
  intents = [];
  nextId = 1;
  invoke.mockClear();
  stopEventTriggers();
});

afterEach(async () => {
  stopEventTriggers();
  const { useAiSettingsStore } = await import('../store/useAiSettingsStore');
  const { useAutonomousAgentStore } = await import('../store/useAutonomousAgentStore');
  useAiSettingsStore.setState({ autonomousAgentEnabled: false } as any);
  useAutonomousAgentStore.setState({ loopState: 'stopped', pauseReason: null } as any);
});

async function setRuntime(over: { enabled: boolean; loopState: string }) {
  const { useAiSettingsStore } = await import('../store/useAiSettingsStore');
  const { useAutonomousAgentStore } = await import('../store/useAutonomousAgentStore');
  useAiSettingsStore.setState({ autonomousAgentEnabled: over.enabled } as any);
  useAutonomousAgentStore.setState({ loopState: over.loopState, pauseReason: null } as any);
  if (over.enabled && over.loopState !== 'stopped') startEventTriggers();
  else stopEventTriggers();
}

const runtime = (over: Partial<CommitmentRuntimeSnapshot> = {}): CommitmentRuntimeSnapshot => ({
  monitoringEnabled: false,
  loopState: 'stopped',
  pauseReason: null,
  eventTriggersRunning: false,
  commitmentRuntimeRunning: false,
  projectLifecycleKnown: true,
  manageableProjectIds: new Set([P1]),
  unrecognisedProjectIds: new Set<string>(),
  ...over,
});

const missionRow = (over: Partial<any> = {}) => ({
  id: 'm1',
  projectId: P1,
  kind: 'reminder',
  title: 'Resolve RFI-777',
  status: 'pending',
  conditionType: 'always',
  fireAt: 0,
  action: 'notify',
  commitmentKind: 'mission',
  triggerKind: 'mission',
  missionKind: 'rfi_resolution',
  missionStatus: 'active',
  missionTargetType: 'rfi',
  missionTargetId: RFI_777,
  ...over,
});

const watchRow = (over: Partial<any> = {}) => ({
  id: 'w1',
  projectId: P1,
  kind: 'followup',
  title: 'Notify when the task completes',
  status: 'pending',
  conditionType: 'always',
  fireAt: 0,
  action: 'notify',
  commitmentKind: 'routine',
  triggerKind: 'event',
  eventType: 'task.completed',
  eventFilter: JSON.stringify({ entityId: TASK_A, entityType: 'task' }),
  action: 'notify',
  ...over,
});

const entity = (): ResolvedEntity => ({
  reference: 'RFI-777',
  register: 'rfi',
  id: RFI_777,
  label: 'Steypa í varðveisluhúsi',
  status: 'under_review',
  via: 'reference',
  projectId: P1,
});

const taskEntity = (): ResolvedEntity => ({
  reference: '',
  register: 'task',
  id: TASK_A,
  label: TASK_TITLE,
  status: 'in-progress',
  via: 'title',
  projectId: P1,
});

const authorityFor = (message: string, entities: ResolvedEntity[]): TurnMutationAuthority =>
  createChatMutationAuthority({
    turnId: 'turn_p103',
    projectBinding: P1,
    projectBindingName: 'Alpha',
    grants: resolveChatMutationAuthority({
      userMessage: message,
      writeBasisCandidates: findExplicitWriteCandidates(message),
      establishedProjectContext: { projectId: P1 },
      entityResolution: entities,
      turnIdentity: 'turn_p103',
    }),
  } as any);

const ctx = (message: string, authority: any) => ({
  projectId: P1,
  projectScope: { kind: 'trusted' as const, projectId: P1, projectName: 'Alpha' },
  namedProjectId: P1,
  rawUserMessage: message,
  trustedUserMessage: message,
  mutationAuthority: authority,
});

const executor = async () => (await import('../lib/toolExecutor')).toolExecutor;

describe('the status projection distinguishes saved from armed', () => {
  it('a pending Mission with monitoring OFF is saved, not monitoring', () => {
    const truth = deriveCommitmentTruth(missionRow(), runtime());
    expect(truth.active).toBe(false);
    expect(truth.activation).toBe('saved');
    expect(truth.reason).toBe('monitoring-off');
    expect(truth.label).toMatch(/saved/i);
    expect(truth.label).not.toMatch(/^monitoring$/i);
  });

  it('a pending event Watch with monitoring OFF is saved, not watching', () => {
    const truth = deriveCommitmentTruth(watchRow(), runtime());
    expect(truth.active).toBe(false);
    expect(truth.activation).toBe('saved');
    expect(truth.label).not.toMatch(/^watching$/i);
  });

  it('the same rows are armed only when their real evaluator is live', () => {
    expect(
      deriveCommitmentTruth(
        missionRow(),
        runtime({ monitoringEnabled: true, loopState: 'idle', eventTriggersRunning: true }),
      ).activation,
    ).toBe('monitoring');
    expect(
      deriveCommitmentTruth(
        watchRow(),
        runtime({ monitoringEnabled: true, loopState: 'idle', eventTriggersRunning: true }),
      ).activation,
    ).toBe('monitoring');
  });

  it('a Mission on a Frozen/Closed project is saved even when the loop is live', () => {
    const truth = deriveCommitmentTruth(
      missionRow(),
      runtime({
        monitoringEnabled: true,
        loopState: 'idle',
        eventTriggersRunning: true,
        projectLifecycleKnown: true,
        manageableProjectIds: new Set(['some-other-project']),
      }),
    );
    expect(truth.active).toBe(false);
    expect(truth.activation).toBe('saved');
    expect(truth.reason).toBe('project-parked');
    expect(truth.label).toMatch(/parked/i);
  });

  it('an UNREADABLE project state withholds Monitoring (fail-closed)', () => {
    const truth = deriveCommitmentTruth(
      missionRow(),
      runtime({
        monitoringEnabled: true,
        loopState: 'idle',
        eventTriggersRunning: true,
        projectLifecycleKnown: false,
        manageableProjectIds: new Set(),
      }),
    );
    expect(truth.active).toBe(false);
    expect(truth.activation).toBe('saved');
    expect(truth.reason).toBe('project-state-unknown');
  });

  it('an UNRECOGNISED lifecycle is reported as unknown, not as frozen or closed', () => {
    const truth = deriveCommitmentTruth(
      missionRow(),
      runtime({
        monitoringEnabled: true,
        loopState: 'idle',
        eventTriggersRunning: true,
        projectLifecycleKnown: true,
        manageableProjectIds: new Set(),
        unrecognisedProjectIds: new Set([P1]),
      }),
    );
    expect(truth.active).toBe(false);
    expect(truth.reason).toBe('project-state-unknown');
    expect(truth.label).toMatch(/state unknown/i);
    expect(truth.label).not.toMatch(/parked|frozen|closed/i);
  });

  it('monitoring enabled but stopped is still not armed', () => {
    const truth = deriveCommitmentTruth(
      missionRow(),
      runtime({ monitoringEnabled: true, loopState: 'stopped' }),
    );
    expect(truth.active).toBe(false);
    expect(truth.reason).toBe('monitoring-not-running');
  });

  it('a time reminder runs on the app heartbeat even with monitoring OFF', () => {
    const truth = deriveCommitmentTruth(
      { ...missionRow(), commitmentKind: 'deferred', triggerKind: 'schedule', missionKind: '', missionStatus: '' } as any,
      runtime({ commitmentRuntimeRunning: true }),
    );
    expect(truth.active).toBe(true);
    expect(truth.label).toBe('Scheduled');
  });

  it('terminal rows are never active', () => {
    expect(deriveCommitmentTruth(missionRow({ status: 'cancelled' }), runtime()).active).toBe(false);
    expect(
      deriveCommitmentTruth(missionRow({ missionStatus: 'completed' }), runtime()).activation,
    ).toBe('completed');
  });
});

describe('the Commitments display and current-state facts use the same truth', () => {
  it('renders a pending Mission as Saved when monitoring is off', () => {
    const [row] = buildDisplayCommitments([missionRow()], [], undefined, runtime());
    expect(row.statusLabel).toMatch(/saved/i);
    expect(row.activeNow).toBe(false);
    expect(row.activation).toBe('saved');
  });

  it('renders it as Monitoring only when the runtime is live', () => {
    const [row] = buildDisplayCommitments(
      [missionRow()],
      [],
      undefined,
      runtime({ monitoringEnabled: true, loopState: 'idle', eventTriggersRunning: true }),
    );
    expect(row.statusLabel).toBe('Monitoring');
    expect(row.activeNow).toBe(true);
  });

  it('a JARVIS fact says a saved Watch is not active', () => {
    const fact = commitmentFact(watchRow(), runtime());
    expect(fact.status).toMatch(/saved/i);
    expect(fact.detail).toMatch(/proactive monitoring/i);
  });
});

describe('the create handlers never promise work the runtime cannot do', () => {
  it('Mission with monitoring OFF states dormancy and drops the monitoring promise', async () => {
    await setRuntime({ enabled: false, loopState: 'stopped' });
    const ex = await executor();
    const message = 'Fylgdu RFI-777 eftir þar til hún er svarað';
    const res = await ex.execute(
      {
        name: 'create_mission',
        args: {
          missionType: 'rfi_resolution',
          entityName: 'RFI-777',
          objective: 'RFI-777 resolved before the pour',
        },
      } as any,
      ctx(message, authorityFor(message, [entity()])) as any,
    );

    expect(res.metadata?.notApplied).toBeUndefined();
    expect(intents).toHaveLength(1);
    expect(res.content).toMatch(/Mission created/i);
    expect(res.content).toMatch(/proactive monitoring is currently OFF/i);
    expect(res.content).not.toMatch(/I'll keep on/i);
  });

  it('Watch with monitoring OFF states dormancy and promises no notification', async () => {
    await setRuntime({ enabled: false, loopState: 'stopped' });
    const ex = await executor();
    const message = `Segðu mér þegar ${TASK_TITLE} er lokið`;
    const res = await ex.execute(
      {
        name: 'watch_for_event',
        args: {
          title: `Notify me about ${TASK_TITLE}`,
          eventType: 'task.completed',
          entityName: TASK_TITLE,
          action: 'notify',
        },
      } as any,
      ctx(message, authorityFor(message, [taskEntity()])) as any,
    );

    expect(res.metadata?.notApplied).toBeUndefined();
    expect(intents).toHaveLength(1);
    expect(res.content).toMatch(/saved/i);
    expect(res.content).toMatch(/proactive monitoring/i);
    expect(res.content).toMatch(/No notification will run/i);
    expect(res.content).not.toMatch(/I'll let you know/i);
  });

  it('the same Watch is armed when the event runtime is genuinely running', async () => {
    await setRuntime({ enabled: true, loopState: 'idle' });
    const ex = await executor();
    const message = `Segðu mér þegar ${TASK_TITLE} er lokið`;
    const res = await ex.execute(
      {
        name: 'watch_for_event',
        args: {
          title: `Notify me about ${TASK_TITLE}`,
          eventType: 'task.completed',
          entityName: TASK_TITLE,
          action: 'notify',
        },
      } as any,
      ctx(message, authorityFor(message, [taskEntity()])) as any,
    );

    expect(res.metadata?.notApplied).toBeUndefined();
    expect(res.content).toMatch(/Watching/i);
    expect(res.content).toMatch(/I'll let you know/i);
  });

  it('`list_reminders` reports the activation, not just the persisted status', async () => {
    await setRuntime({ enabled: false, loopState: 'stopped' });
    intents = [watchRow()];
    const ex = await executor();
    const res = await ex.execute({ name: 'list_reminders', args: { projectId: P1 } } as any, {});
    expect(res.content).toMatch(/activation: Saved — monitoring off/i);
    expect(res.content).toMatch(/Proactive monitoring: OFF/i);
  });
});
