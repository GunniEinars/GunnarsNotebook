/**
 * `list_reminders` must be able to explain what a Mission / Watch actually is.
 *
 * Live workday acceptance: asked to explain an existing Mission and event watch,
 * the model called `list_reminders`, received only title/date/status, and
 * correctly refused to guess the objective, the target and the trigger. The app
 * then looked unable to explain its own responsibilities. Those fields are on
 * the same `scheduled_intents` row; the read tool now states them, plus the
 * proactive-monitoring state that decides whether a watch can fire.
 *
 * Read-only: this changes no authority and writes nothing.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const RFI = 'aaaaaaaa-1111-4111-8111-111111111111';
const TASK = 'bbbbbbbb-2222-4222-8222-222222222222';

let intents: any[] = [];

const invoke = vi.fn(async (command: string) => {
  switch (command) {
    case 'project:list':
      return [{ id: PROJECT, name: 'Norðurljós — Aðalbygging', status: 'active', lifecycle: 'active' }];
    case 'scheduled_intent_list':
      return intents.map((r) => ({ ...r }));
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

vi.mock('../store/useAutonomousAgentStore', () => ({
  useAutonomousAgentStore: {
    getState: () => ({ isEnabled: false, loopState: 'idle', pauseReason: null }),
  },
}));

beforeEach(() => {
  intents = [
    {
      id: 'si-mission',
      projectId: PROJECT,
      kind: 'reminder',
      title: 'RFI-312',
      detail: 'Fylgjast með svari',
      fireAt: 0,
      conditionType: 'always',
      action: 'notify',
      status: 'pending',
      commitmentKind: 'mission',
      triggerKind: 'mission',
      eventType: '',
      eventFilter: '{}',
      missionKind: 'rfi_resolution',
      missionStatus: 'needs_attention',
      missionObjective: 'Fá svar við RFI-312',
      missionTargetType: 'rfi',
      missionTargetId: RFI,
      missionDeadlineAt: null,
      recurrenceRule: null,
    },
    {
      id: 'si-watch',
      projectId: PROJECT,
      kind: 'followup',
      title: 'Tilkynna þegar útboðsgögn eru send',
      detail: '',
      fireAt: 0,
      conditionType: 'always',
      action: 'notify',
      status: 'pending',
      commitmentKind: 'deferred',
      triggerKind: 'event',
      eventType: 'task.completed',
      eventFilter: JSON.stringify({ entityId: TASK, entityType: 'task' }),
      missionKind: '',
      missionStatus: '',
      missionObjective: '',
      missionTargetType: '',
      missionTargetId: '',
      missionDeadlineAt: null,
      recurrenceRule: null,
    },
  ];
  invoke.mockClear();
});

const run = async () => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  return toolExecutor.execute({ name: 'list_reminders', args: { projectId: PROJECT } } as any, {});
};

describe('list_reminders explains Missions and event watches', () => {
  it('states the Mission status, objective and canonical target', async () => {
    const res = await run();
    expect(res.content).toContain('MISSION [needs_attention]');
    expect(res.content).toContain('objective: Fá svar við RFI-312');
    expect(res.content).toContain(`target: rfi ${RFI}`);
    expect(res.content).toContain('evaluated by the Mission sweep');
  });

  it('states the event watch trigger, bound entity and action', async () => {
    const res = await run();
    expect(res.content).toContain('WATCH — "Tilkynna þegar útboðsgögn eru send"');
    expect(res.content).toContain('event trigger task.completed task ' + TASK);
    expect(res.content).toContain('action notify');
  });

  it('states that proactive monitoring is OFF, so nothing is evaluated', async () => {
    const res = await run();
    expect(res.content).toMatch(/Proactive monitoring: OFF/);
    expect(res.content).toMatch(/not evaluated until proactive monitoring is enabled/);
  });

  it('writes nothing', async () => {
    await run();
    const writes = invoke.mock.calls.filter(([command]) =>
      /_(create|update|delete|set_status)$/.test(String(command))
    );
    expect(writes).toEqual([]);
  });
});
