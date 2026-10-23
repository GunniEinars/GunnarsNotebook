/**
 * v3.79.33 — the Atlas autonomy-safety foundation.
 *
 * These tests guard the four contracts the JARVIS work depends on:
 *   1. Background autonomy is OFF unless explicitly enabled, and a corrupt
 *      permission value can only ever turn it OFF.
 *   2. Stop/pause uses ONE cooperative cancellation token; no new operation may
 *      start after cancellation, and "in-flight" is distinguishable from "done".
 *   3. A model cannot enable monitoring, add/complete its own goals, or route
 *      those management actions through the chat tool surface.
 *   4. Workflow rules cannot write around the one executor: no direct Tauri
 *      calls, a bounded project/tool authority, lifecycle and approval apply.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { join } from 'node:path';

const LIB = join(process.cwd(), 'src', 'renderer', 'lib');

const ruleMocks = vi.hoisted(() => ({
  list: vi.fn(),
  recordTrigger: vi.fn(),
  execute: vi.fn(),
}));

vi.mock('../lib/ipc', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/ipc')>();
  return {
    ...actual,
    ipc: {
      ...actual.ipc,
      rule: {
        ...actual.ipc.rule,
        list: ruleMocks.list,
        recordTrigger: ruleMocks.recordTrigger,
      },
    },
  };
});
vi.mock('../lib/toolExecutor', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/toolExecutor')>();
  return {
    ...actual,
    toolExecutor: {
      ...actual.toolExecutor,
      execute: ruleMocks.execute,
    },
  };
});

function read(path: string): string {
  return fs.readFileSync(path, 'utf8');
}

describe('cancellation contract', () => {
  it('refuses a new operation immediately after cancel and distinguishes in-flight', async () => {
    const { CancellationToken } = await import('../lib/autonomousAgent/cancellation');
    const token = new CancellationToken('test');
    const lease = token.begin('write');
    expect(token.getStatus().phase).toBe('active');

    token.cancel('stop');
    expect(token.getStatus().phase).toBe('cancelling-in-flight');
    expect(token.getStatus().inFlight).toBe(1);
    expect(() => token.begin('another write')).toThrow(/cancelled/i);

    lease.complete();
    expect(token.getStatus().phase).toBe('cancelled');
    await expect(token.whenComplete()).resolves.toMatchObject({ phase: 'cancelled' });
  });

  it('cancel with nothing in flight completes synchronously', async () => {
    const { CancellationToken } = await import('../lib/autonomousAgent/cancellation');
    const token = new CancellationToken('test');
    token.cancel('pause');
    expect(token.getStatus()).toMatchObject({
      phase: 'cancelled',
      reason: 'pause',
      inFlight: 0,
    });
  });

  it('run() refuses to start after cancellation and releases its lease on throw', async () => {
    const { CancellationToken } = await import('../lib/autonomousAgent/cancellation');
    const token = new CancellationToken('test');
    await expect(token.run('read', async () => 7)).resolves.toBe(7);
    token.cancel('disable');
    await expect(token.run('write', async () => 1)).rejects.toThrow(/cancelled/i);
  });
});

describe('permission settings fail closed', () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
  });

  it('a fresh store has proactive monitoring, both watchers and autonomy OFF', async () => {
    const mod = await import('../store/useAiSettingsStore');
    const state = mod.useAiSettingsStore.getState();
    expect(state.autonomousAgentEnabled).toBe(false);
    expect(state.inboxWatchEnabled).toBe(false);
    expect(state.calendarWatchEnabled).toBe(false);
    expect(state.aiTrustLevel).toBe('supervised');
  });

  it('corrupt types can never grant a permission or a higher trust level', async () => {
    const mod = await import('../store/useAiSettingsStore');
    const sanitized = mod.sanitizeAutonomySettings({
      autonomousAgentEnabled: 'true' as any,
      inboxWatchEnabled: 1 as any,
      calendarWatchEnabled: {} as any,
      aiTrustLevel: 'omnipotent' as any,
      autonomousActionsPerDay: -500 as any,
    });
    expect(sanitized.autonomousAgentEnabled).toBe(false);
    expect(sanitized.inboxWatchEnabled).toBe(false);
    expect(sanitized.calendarWatchEnabled).toBe(false);
    expect(sanitized.aiTrustLevel).toBe('supervised');
    expect(sanitized.autonomousActionsPerDay).toBeGreaterThanOrEqual(10);
  });

  it('an explicit stored true is still the user\'s permission', async () => {
    const mod = await import('../store/useAiSettingsStore');
    const sanitized = mod.sanitizeAutonomySettings({
      autonomousAgentEnabled: true,
      inboxWatchEnabled: true,
      aiTrustLevel: 'autonomous',
    });
    expect(sanitized.autonomousAgentEnabled).toBe(true);
    expect(sanitized.inboxWatchEnabled).toBe(true);
    expect(sanitized.aiTrustLevel).toBe('autonomous');
  });

  it('the durable record parser rejects corrupt JSON and sanitises an object', async () => {
    const mod = await import('../lib/autonomyPermissions');
    expect(mod.parseAutonomyPermissions('not json').ok).toBe(false);
    expect(mod.parseAutonomyPermissions('[]').ok).toBe(false);
    expect(mod.parseAutonomyPermissions('{"somethingElse":true}').ok).toBe(false);

    const parsed = mod.parseAutonomyPermissions('{"autonomousAgentEnabled":"true"}');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      const sanitized = (await import('../store/useAiSettingsStore')).sanitizeAutonomySettings(
        parsed.values,
      );
      expect(sanitized.autonomousAgentEnabled).toBe(false);
    }
  });
});

describe('the model cannot manage autonomy or its own permissions', () => {
  const names = ['autonomous_enable', 'autonomous_add_goal', 'autonomous_complete_goal'];

  it('none of the three management tools is advertised to the model', () => {
    const schemas = read(join(LIB, 'toolSchemas.ts'));
    for (const name of names) {
      expect(schemas, `${name} is still advertised`).not.toContain(`name: '${name}'`);
    }
    expect(schemas).toContain("name: 'autonomous_list_goals'");
  });

  it('none of the three is accepted by the model gate', () => {
    const src = read(join(LIB, 'agentController.ts'));
    const start = src.indexOf('private isValidToolName');
    const end = src.indexOf('return validTools', start);
    const gate = src.slice(start, end);
    for (const name of names) {
      expect(gate, `${name} is still gated`).not.toContain(`'${name}'`);
    }
    expect(gate).toContain("'autonomous_list_goals'");
  });

  it('the executor refuses a direct management call instead of acting on it', () => {
    const src = read(join(LIB, 'toolExecutor.ts'));
    expect(src).toContain('Autonomous-agent management is human-only');
    expect(src).toContain("toolCall.name === 'autonomous_enable'");
  });

  it('a human goal is canonicalised to the loop wildcard, not the dead `global`', () => {
    const src = read(join(LIB, 'autonomousAgent', 'AutonomousAgent.ts'));
    expect(src).toContain("projectId === 'global' ? '*'");
  });
});

describe('automatic playbook execution is quarantined', () => {
  it('the quarantine stays true and every automatic entry point asks the ONE gate', () => {
    const src = read(join(LIB, 'playbooks', 'PlaybookEngine.ts'));
    expect(src).toContain('AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED = true');
    // v3.79.36 — the four direct constant checks became one fail-closed gate,
    // also covering `evaluateThresholds` (the confirmed bypass), the public
    // `executePlaybook` boundary and the step/tool boundaries.
    for (const signature of [
      'startScheduler(): void {',
      'runScheduledChecks(): Promise<void> {',
      'onEvent(eventType: string',
      'onTimerEvent(_timerType: string): void {',
      'async evaluateThresholds(',
      'async executePlaybook(',
      'async executeStep(',
      'private async executeToolCall(',
    ]) {
      const start = src.indexOf(signature);
      expect(start, `${signature} missing`).toBeGreaterThan(-1);
      expect(src.slice(start, start + 2200), `${signature} is not gated`).toContain(
        'automaticExecutionDecision',
      );
    }
    // A missing trigger may never be mistaken for a user action.
    expect(src).not.toMatch(/trigger:\s*context\.trigger\s*\|\|/);
  });

  it('manual execution is preserved', () => {
    const src = read(join(LIB, 'playbooks', 'PlaybookEngine.ts'));
    expect(src).toContain('async executePlaybook(');
    expect(src).toContain("isManualPlaybookTrigger(context.trigger)");
  });
});

describe('autopilot duplicate monitoring is dormant', () => {
  it('start() returns before creating any timer', () => {
    const src = read(join(LIB, 'autopilotService.ts'));
    expect(src).toContain('AUTOPILOT_DUPLICATE_MONITORING_DISABLED = true');
    expect(src).toMatch(/start\(\): void \{\s*if \(AUTOPILOT_DUPLICATE_MONITORING_DISABLED\)/);
  });
});

describe('workflow rules go through the one executor', () => {
  const { list, recordTrigger, execute } = ruleMocks;

  beforeEach(() => {
    vi.resetModules();
    list.mockReset();
    recordTrigger.mockReset();
    execute.mockReset();
    recordTrigger.mockResolvedValue(undefined);
  });

  it('never writes directly to Tauri and passes a bounded authority', async () => {
    list.mockResolvedValue([
      {
        id: 'rule-1',
        name: 'Chase overdue',
        enabled: true,
        projectId: null,
        conditionType: 'task_overdue',
        conditionThreshold: 7,
        actionType: 'create_task',
        actionArgs: JSON.stringify({ title: 'Follow up', priority: 'high' }),
        lastTriggered: null,
        triggerCount: 0,
        createdAt: 0,
      },
    ]);
    execute.mockResolvedValue({ content: 'Created task "Follow up".', metadata: {} });

    const { evaluateRules } = await import('../lib/autonomousAgent/ruleEngine');
    await evaluateRules([
      {
        projectId: 'p1',
        projectName: 'Project One',
        overdueTasks: [{ daysOverdue: 10 }],
        rfiSummary: { topOverdue: [] },
        financeHealth: null,
        submittalSummary: null,
        riskSummary: null,
      } as any,
    ]);

    expect(execute).toHaveBeenCalledTimes(1);
    const [call, context] = execute.mock.calls[0];
    expect(call.name).toBe('create_task');
    expect(call.args.projectId).toBe('p1');
    expect(context.aiSource).toBe('workflow_rule');
    expect(context.mutationAuthority).toBeTruthy();
    expect(recordTrigger).toHaveBeenCalledTimes(1);

    const src = read(join(LIB, 'autonomousAgent', 'ruleEngine.ts'));
    expect(src).not.toContain("tauriAdapter.invoke('task:create'");
    expect(src).not.toContain("tauriAdapter.invoke('note:create'");
    expect(src).not.toContain("tauriAdapter.invoke('risk:create'");
  });

  it('cancellation prevents a second rule from starting', async () => {
    list.mockResolvedValue([
      {
        id: 'rule-1',
        name: 'First',
        enabled: true,
        projectId: null,
        conditionType: 'task_overdue',
        conditionThreshold: 7,
        actionType: 'create_task',
        actionArgs: '{}',
        lastTriggered: null,
        triggerCount: 0,
        createdAt: 0,
      },
      {
        id: 'rule-2',
        name: 'Second',
        enabled: true,
        projectId: null,
        conditionType: 'task_overdue',
        conditionThreshold: 7,
        actionType: 'create_task',
        actionArgs: '{}',
        lastTriggered: null,
        triggerCount: 0,
        createdAt: 0,
      },
    ]);
    const { CancellationToken } = await import('../lib/autonomousAgent/cancellation');
    const token = new CancellationToken('rules');
    execute.mockImplementation(async () => {
      token.cancel('stop');
      return { content: 'Created task "x".', metadata: {} };
    });

    const { evaluateRules } = await import('../lib/autonomousAgent/ruleEngine');
    await evaluateRules(
      [
        {
          projectId: 'p1',
          projectName: 'Project One',
          overdueTasks: [{ daysOverdue: 10 }],
          rfiSummary: { topOverdue: [] },
          financeHealth: null,
          submittalSummary: null,
          riskSummary: null,
        } as any,
      ],
      token,
    );

    expect(execute).toHaveBeenCalledTimes(1);
  });
});

describe('Settings and Dashboard share one proactive switch', () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
  });

  it('a Settings change updates the Dashboard-derived state and stops the runtime', async () => {
    const settings = await import('../store/useAiSettingsStore');
    const dashboard = await import('../store/useAutonomousAgentStore');
    const { autonomousAgent } = await import('../lib/autonomousAgent/AutonomousAgent');

    settings.useAiSettingsStore.getState().updateSettings({ autonomousAgentEnabled: false });
    expect(dashboard.useAutonomousAgentStore.getState().isEnabled).toBe(false);

    settings.useAiSettingsStore.getState().updateSettings({ autonomousAgentEnabled: true });
    expect(dashboard.useAutonomousAgentStore.getState().isEnabled).toBe(true);

    settings.useAiSettingsStore.getState().updateSettings({ autonomousAgentEnabled: false });
    expect(dashboard.useAutonomousAgentStore.getState().isEnabled).toBe(false);
    expect(autonomousAgent.getLoopState()).toBe('stopped');
  });
});
