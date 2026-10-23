/**
 * Phase C M0 — Playbook automatic-execution safety hotfix (v3.79.36).
 *
 * The confirmed defects this file must fail against v3.79.35:
 *   1. `evaluateThresholds()` called `executePlaybook()` with no quarantine,
 *      master-switch, hydration, test-provider, runtime-pause or cancellation
 *      check. With proactive monitoring ON it was a second automatic writer.
 *   2. `executePlaybook()` defaulted a MISSING trigger to `manual`, so a future
 *      direct/internal caller was treated as a user action.
 *   3. Playbook tool calls carried `subsystem: 'playbook'`, which
 *      `originRequiresHumanApproval()` did not include, and they bypassed the
 *      loop's `APPROVAL_REQUIRED_TOOLS` policy.
 *   4. The threshold path was fire-and-forget and received no cancellation token.
 *
 * The quarantine itself stays `true`; this suite grants nothing.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { join } from 'node:path';

import {
  decideAutomaticPlaybookExecution,
  readPlaybookRuntimeStatus,
  setPlaybookRuntimeStatusProvider,
  type AutomaticPlaybookGate,
} from '../lib/playbooks/automaticExecutionGate';
import { PlaybookEngine } from '../lib/playbooks/PlaybookEngine';
import { ToolExecutor } from '../lib/toolExecutor';
import type { Playbook } from '../lib/playbooks/types';
import { usePlaybookStore } from '../store/usePlaybookStore';
import { CancellationToken } from '../lib/autonomousAgent/cancellation';

const LIB = join(process.cwd(), 'src', 'renderer', 'lib');
const read = (relative: string): string => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return fs.readFileSync(join(LIB, relative), 'utf8');
};

const RUNNING: AutomaticPlaybookGate = {
  quarantined: false,
  trigger: 'threshold',
  autonomy: { start: true },
  runtimeStatus: 'running',
  cancellationRequested: false,
};

// ── The pure gate ────────────────────────────────────────────────────────────

describe('decideAutomaticPlaybookExecution — fail closed', () => {
  it('refuses a missing/blank trigger instead of assuming a manual run', () => {
    expect(decideAutomaticPlaybookExecution({ ...RUNNING, trigger: undefined })).toEqual({
      allowed: false,
      reason: 'missing-trigger',
    });
    expect(decideAutomaticPlaybookExecution({ ...RUNNING, trigger: '   ' }).allowed).toBe(false);
    expect(decideAutomaticPlaybookExecution({ ...RUNNING, trigger: null }).allowed).toBe(false);
  });

  it('keeps the quarantine above every other automatic condition', () => {
    for (const trigger of ['scheduled', 'threshold', 'event', 'note:created', 'task:created', 'unknown']) {
      const decision = decideAutomaticPlaybookExecution({
        ...RUNNING,
        quarantined: true,
        trigger,
      });
      expect(decision, trigger).toEqual({ allowed: false, reason: 'quarantined' });
    }
  });

  it('allows an explicitly manual run even while the quarantine is in place', () => {
    expect(
      decideAutomaticPlaybookExecution({ ...RUNNING, quarantined: true, trigger: 'manual' }),
    ).toEqual({ allowed: true, reason: 'manual' });
  });

  it('refuses a cancelled manual run', () => {
    expect(
      decideAutomaticPlaybookExecution({
        ...RUNNING,
        quarantined: true,
        trigger: 'manual',
        cancellationRequested: true,
      }),
    ).toEqual({ allowed: false, reason: 'cancelled' });
  });

  it('refuses every condition that cannot prove background authority', () => {
    expect(
      decideAutomaticPlaybookExecution({
        ...RUNNING,
        autonomy: { start: false, reason: 'hydration_failed' },
      }).reason,
    ).toBe('settings-unreadable');
    expect(
      decideAutomaticPlaybookExecution({
        ...RUNNING,
        autonomy: { start: false, reason: 'external_suppressed' },
      }).reason,
    ).toBe('test-provider');
    expect(
      decideAutomaticPlaybookExecution({
        ...RUNNING,
        autonomy: { start: false, reason: 'disabled' },
      }).reason,
    ).toBe('autonomy-off');
    expect(decideAutomaticPlaybookExecution({ ...RUNNING, runtimeStatus: null }).reason).toBe(
      'runtime-unknown',
    );
    // A stopped provider is cleared, and a disabled provider is already caught
    // by the shared autonomy decision; both read as unknown, never as running.
    for (const status of ['disabled', 'stopped'] as const) {
      expect(
        decideAutomaticPlaybookExecution({ ...RUNNING, runtimeStatus: status }).reason,
        status,
      ).toBe('runtime-unknown');
    }
    for (const status of ['auto-paused', 'manual-paused', 'cancelling'] as const) {
      expect(
        decideAutomaticPlaybookExecution({ ...RUNNING, runtimeStatus: status }).reason,
        status,
      ).toBe(`runtime-${status}`);
    }
    expect(decideAutomaticPlaybookExecution({ ...RUNNING, cancellationRequested: true }).reason).toBe(
      'cancelled',
    );
  });

  it('allows exactly the fully-established automatic case (so the guard is not vacuous)', () => {
    expect(decideAutomaticPlaybookExecution(RUNNING)).toEqual({ allowed: true, reason: 'running' });
  });

  it('reads a missing runtime-status provider as unknown, never as running', () => {
    setPlaybookRuntimeStatusProvider(null);
    expect(readPlaybookRuntimeStatus()).toBeNull();

    setPlaybookRuntimeStatusProvider(() => 'running');
    expect(readPlaybookRuntimeStatus()).toBe('running');

    setPlaybookRuntimeStatusProvider(() => {
      throw new Error('provider failed');
    });
    expect(readPlaybookRuntimeStatus()).toBeNull();
  });
});

// ── The engine ───────────────────────────────────────────────────────────────

function thresholdPlaybook(id: string, value = 0, toolName = 'create_rfi'): Playbook {
  return {
    id,
    name: `Threshold ${id}`,
    description: 'test',
    category: 'project',
    trigger: {
      type: 'threshold',
      config: { threshold: { field: 'taskSummary.overdue', operator: 'gt', value } },
    },
    steps: [
      {
        id: 'step-1',
        name: 'Sensitive register action',
        type: 'tool_call',
        config: { toolName, toolArgs: {} },
        requiresApproval: false,
      },
    ],
    enabled: true,
  };
}

const observation = (projectId: string) =>
  ({
    projectId,
    projectName: `Project ${projectId}`,
    taskSummary: { overdue: 10 },
  }) as any;

describe('PlaybookEngine — automatic execution is inside the gate', () => {
  const engine = PlaybookEngine.getInstance();

  beforeEach(() => {
    setPlaybookRuntimeStatusProvider(null);
    usePlaybookStore.setState({ playbooks: [], activeExecutions: {}, pendingApprovals: [] });
    (engine as any).thresholdCooldowns.clear();
    (engine as any).thresholdInFlight.clear();
    (engine as any).loggedGateRefusals.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setPlaybookRuntimeStatusProvider(null);
    usePlaybookStore.setState({ playbooks: [], activeExecutions: {}, pendingApprovals: [] });
  });

  it('the quarantine alone executes zero threshold playbooks and zero tool calls', async () => {
    engine.registerPlaybook(thresholdPlaybook('pb-quarantine'));
    const executeSpy = vi.spyOn(engine, 'executePlaybook');

    await engine.evaluateThresholds([observation('p-quarantine')]);

    expect(executeSpy).not.toHaveBeenCalled();
  });

  it('an allowed gate really does execute once (proves the previous case is not vacuous)', async () => {
    engine.registerPlaybook(thresholdPlaybook('pb-allowed'));
    vi.spyOn(engine as any, 'automaticExecutionDecision').mockReturnValue({
      allowed: true,
      reason: 'running',
    });
    const executeSpy = vi.spyOn(engine, 'executePlaybook').mockResolvedValue({} as any);

    await engine.evaluateThresholds([observation('p-allowed')]);

    expect(executeSpy).toHaveBeenCalledTimes(1);
    expect(executeSpy.mock.calls[0][1]).toMatchObject({ trigger: 'threshold' });
  });

  it.each(['create_rfi', 'delete_task'])(
    'quarantine blocks a threshold-triggered %s at the real tool boundary; an open gate reaches it once',
    async (toolName) => {
      engine.registerPlaybook(thresholdPlaybook(`pb-threshold-${toolName}`, 0, toolName));
      const execute = vi
        .spyOn(ToolExecutor.prototype, 'execute')
        .mockResolvedValue({ content: 'applied', metadata: {} } as any);

      // Closed gate: the threshold path must not reach the tool at all.
      await engine.evaluateThresholds([observation(`p-threshold-blocked-${toolName}`)]);
      expect(execute).not.toHaveBeenCalled();

      // Open gate (the quarantine is otherwise immutable in this build): the
      // same threshold run reaches the tool EXACTLY once, proving the previous
      // assertion is not vacuous.
      vi.spyOn(engine as any, 'automaticExecutionDecision').mockReturnValue({
        allowed: true,
        reason: 'running',
      });
      await engine.evaluateThresholds([observation(`p-threshold-open-${toolName}`)]);
      expect(execute).toHaveBeenCalledTimes(1);
      expect((execute.mock.calls[0][0] as any).name).toBe(toolName);
    },
  );

  it('a direct automatic executePlaybook call is refused before an execution record exists', async () => {
    engine.registerPlaybook({
      ...thresholdPlaybook('pb-direct'),
      trigger: { type: 'manual', config: {} },
    });

    await expect(
      engine.executePlaybook('pb-direct', { trigger: 'threshold', projectId: 'p-direct' }),
    ).rejects.toThrow(/Automatic Playbook execution refused \(quarantined\)/);

    expect(usePlaybookStore.getState().activeExecutions).toEqual({});
  });

  it('a missing trigger is refused rather than being treated as manual', async () => {
    engine.registerPlaybook({
      ...thresholdPlaybook('pb-missing-trigger'),
      trigger: { type: 'manual', config: {} },
    });

    await expect(engine.executePlaybook('pb-missing-trigger', {})).rejects.toThrow(
      /Automatic Playbook execution refused \(missing-trigger\)/,
    );
    expect(usePlaybookStore.getState().activeExecutions).toEqual({});
  });

  it('still allows an explicitly manual run while automatic execution is quarantined', async () => {
    engine.registerPlaybook({
      ...thresholdPlaybook('pb-manual'),
      trigger: { type: 'manual', config: {} },
      steps: [],
    });

    const execution = await engine.executePlaybook('pb-manual', {
      trigger: 'manual',
      projectId: 'p-manual',
    });

    expect(execution.status).toBe('completed');
    expect(execution.playbookId).toBe('pb-manual');
  });

  it('stops between playbooks when the cancellation token is cancelled', async () => {
    engine.registerPlaybook(thresholdPlaybook('pb-cancel-1'));
    engine.registerPlaybook(thresholdPlaybook('pb-cancel-2'));
    const token = new CancellationToken('playbook-gate-test');
    vi.spyOn(engine as any, 'automaticExecutionDecision').mockReturnValue({
      allowed: true,
      reason: 'running',
    });
    const executeSpy = vi.spyOn(engine, 'executePlaybook').mockImplementation(async () => {
      token.cancel('manual-pause');
      return {} as any;
    });

    await engine.evaluateThresholds([observation('p-cancel')], token);

    expect(executeSpy).toHaveBeenCalledTimes(1);
  });

  it('never runs the same threshold playbook twice concurrently', async () => {
    engine.registerPlaybook(thresholdPlaybook('pb-dedupe'));
    vi.spyOn(engine as any, 'automaticExecutionDecision').mockReturnValue({
      allowed: true,
      reason: 'running',
    });
    const executeSpy = vi.spyOn(engine, 'executePlaybook').mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve({} as any), 20)),
    );

    await Promise.all([
      engine.evaluateThresholds([observation('p-dedupe')]),
      engine.evaluateThresholds([observation('p-dedupe')]),
    ]);

    expect(executeSpy).toHaveBeenCalledTimes(1);
  });

  it('stops before the next playbook when the gate closes mid-evaluation', async () => {
    engine.registerPlaybook(thresholdPlaybook('pb-close-1'));
    engine.registerPlaybook(thresholdPlaybook('pb-close-2'));
    vi.spyOn(engine as any, 'automaticExecutionDecision')
      .mockReturnValueOnce({ allowed: true, reason: 'running' }) // entry
      .mockReturnValueOnce({ allowed: true, reason: 'running' }) // before pb-close-1
      .mockReturnValueOnce({ allowed: false, reason: 'runtime-manual-paused' }); // before pb-close-2
    const executeSpy = vi.spyOn(engine, 'executePlaybook').mockResolvedValue({} as any);

    await engine.evaluateThresholds([observation('p-close')]);

    expect(executeSpy).toHaveBeenCalledTimes(1);
  });

  it('refuses a scaffold step before any session or register write', async () => {
    engine.registerPlaybook({
      id: 'pb-scaffold-refused',
      name: 'Scaffold refused',
      description: 'test',
      category: 'project',
      trigger: { type: 'manual', config: {} },
      steps: [
        {
          id: 'scaffold',
          name: 'Bulk scaffold',
          type: 'scaffold',
          config: { templateId: 'project-management', autoApplyThreshold: 0.1 },
          requiresApproval: false,
        },
      ],
      enabled: true,
    });

    const execution = await engine.executePlaybook('pb-scaffold-refused', {
      trigger: 'manual',
      projectId: 'p-scaffold',
    });

    expect(execution.status).toBe('failed');
    expect(execution.results[0]?.status).toBe('failed');
    expect(execution.results[0]?.error).toMatch(/not supported in Playbook execution/);
    expect(execution.results[0]?.error).toMatch(/Nothing was changed/);
  });

  it('refuses an indirect brief_update step in an automatic run', async () => {
    vi.spyOn(engine as any, 'automaticExecutionDecision').mockReturnValue({
      allowed: true,
      reason: 'running',
    });

    const result = await engine.executeStep(
      {
        id: 'brief-update',
        name: 'Update the living brief',
        type: 'brief_update',
        config: {},
        requiresApproval: false,
      },
      { trigger: 'threshold', projectId: 'p-brief' },
      'exec-brief',
    );

    expect(result.status).toBe('failed');
    expect(result.error).toMatch(/automatic Playbook cannot update the living brief/);
    expect(result.error).toMatch(/Nothing was changed/);
  });

  it('an automatic approval step refuses instead of pausing on the in-memory store', async () => {
    vi.spyOn(engine as any, 'automaticExecutionDecision').mockReturnValue({
      allowed: true,
      reason: 'running',
    });

    const result = await engine.executeStep(
      {
        id: 'approval-step',
        name: 'Approve',
        type: 'approval',
        config: {},
        requiresApproval: true,
      },
      { trigger: 'threshold', projectId: 'p-approval' },
      'exec-approval',
    );

    expect(result.status).toBe('failed');
    expect(result.error).toMatch(/cannot be satisfied during automatic execution/);
    expect(usePlaybookStore.getState().pendingApprovals).toEqual([]);
  });
});

// ── The approval policy ──────────────────────────────────────────────────────

describe('Playbook tool actions use the shared human-approval policy', () => {
  it("a playbook origin requires approval for the high-impact set", async () => {
    const { originRequiresHumanApproval, requiresHumanApprovalForOrigin } = await import(
      '../lib/humanApproval'
    );

    expect(originRequiresHumanApproval('playbook')).toBe(true);
    for (const tool of [
      'delete_task',
      'delete_rfi',
      'delete_project',
      'publish_artifact',
      'folder_delete',
      'folder_write_file',
      'folder_create_directory',
    ]) {
      expect(requiresHumanApprovalForOrigin(tool, {}, 'playbook'), tool).toBe(true);
    }
    expect(requiresHumanApprovalForOrigin('sync_calendar', { preview: false }, 'playbook')).toBe(true);
    expect(requiresHumanApprovalForOrigin('sync_calendar', { preview: true }, 'playbook')).toBe(false);
  });

  it("a playbook register CREATE uses the loop's APPROVAL_REQUIRED_TOOLS list", async () => {
    const { requiresHumanApprovalForOrigin } = await import('../lib/humanApproval');
    const { APPROVAL_REQUIRED_TOOLS } = await import('../lib/autonomousAgent/types');

    for (const tool of APPROVAL_REQUIRED_TOOLS) {
      expect(requiresHumanApprovalForOrigin(tool, {}, 'playbook'), tool).toBe(true);
      // The loop path is unchanged: executionLayer still owns that card.
      expect(requiresHumanApprovalForOrigin(tool, {}, 'autonomous'), tool).toBe(false);
    }

    // Register creators OUTSIDE the loop's shortlist are still Playbook writes.
    for (const tool of [
      'create_interface',
      'create_deliverable',
      'create_meeting_minutes',
      'create_contact',
      'add_bidder',
      'apply_workflow_proposals',
      'analyze_and_create_tasks',
      'update_task',
      'create_task',
    ]) {
      expect(requiresHumanApprovalForOrigin(tool, {}, 'playbook'), tool).toBe(true);
    }
    expect(requiresHumanApprovalForOrigin('list_tasks', {}, 'playbook')).toBe(false);
  });

  it('the card and the execution path share ONE bound-approval predicate', async () => {
    const { requiresBoundHumanApproval } = await import('../lib/humanApproval');
    const { APPROVAL_REQUIRED_TOOLS } = await import('../lib/autonomousAgent/types');

    for (const tool of APPROVAL_REQUIRED_TOOLS) {
      expect(requiresBoundHumanApproval(tool, {}), tool).toBe(true);
    }
    for (const tool of ['delete_task', 'publish_artifact', 'folder_write_file']) {
      expect(requiresBoundHumanApproval(tool, {}), tool).toBe(true);
    }
    // Every write is a bound card; a missed register creator cannot slip by.
    for (const tool of [
      'create_interface',
      'create_deliverable',
      'create_contact',
      'add_bidder',
      'apply_workflow_proposals',
      'analyze_and_create_tasks',
      'update_task',
      'create_task',
    ]) {
      expect(requiresBoundHumanApproval(tool, {}), tool).toBe(true);
    }
    expect(requiresBoundHumanApproval('list_tasks', {})).toBe(false);
  });

  it('the executor asks the shared origin-aware predicate, not the narrow set', () => {
    const src = read('toolExecutor.ts');
    expect(src).toContain('requiresHumanApprovalForOrigin(toolCall.name, toolCall.args, origin)');
    expect(src).not.toContain(
      'isWriteOperationName(toolCall.name) && requiresHumanApproval(toolCall.name, toolCall.args)',
    );
  });

  it('the approval card and execution layer use the bound predicate, not the narrow one', () => {
    const card = fs.readFileSync(
      join(process.cwd(), 'src', 'renderer', 'components', 'ai', 'ApprovalCard.tsx'),
      'utf8',
    );
    const execution = read('autonomousAgent/executionLayer.ts');
    expect(card).toContain('requiresBoundHumanApproval(request.toolName, request.args)');
    expect(card).not.toContain('requiresHumanApproval(request.toolName, request.args)');
    expect(execution).toContain('requiresBoundHumanApproval(step.toolName, step.args)');
  });
});

// ── Structural guarantees no runtime assertion can see ───────────────────────

describe('every automatic entry point asks the ONE gate', () => {
  const src = read('playbooks/PlaybookEngine.ts');

  it('keeps the quarantine in place', () => {
    expect(src).toContain('AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED = true');
  });

  it('no longer defaults a missing trigger to manual', () => {
    expect(src).not.toContain("context.trigger || 'manual'");
    expect(src).toContain('AutomaticPlaybookRefusedError');
  });

  it('guards the scheduler, scheduled checks, events, timer, threshold and both boundaries', () => {
    const signatures: Array<[string, string]> = [
      ['startScheduler', 'startScheduler(): void {'],
      ['runScheduledChecks', 'runScheduledChecks(): Promise<void> {'],
      ['onEvent', 'onEvent(eventType: string'],
      ['onTimerEvent', 'onTimerEvent(_timerType: string): void {'],
      ['evaluateThresholds', 'async evaluateThresholds('],
      ['executePlaybook', 'async executePlaybook('],
      ['executeStep', 'async executeStep('],
      ['executeToolCall', 'private async executeToolCall('],
    ];
    for (const [method, signature] of signatures) {
      const start = src.indexOf(signature);
      expect(start, `${method} missing`).toBeGreaterThan(-1);
      const window = src.slice(start, start + 2200);
      expect(window, `${method} does not consult the gate`).toContain('automaticExecutionDecision');
    }
  });

  it('passes cancellation into the execution and the tool boundary', () => {
    expect(src).toContain('context.cancellation?.isCancelled()');
    expect(src).toContain('...(context.cancellation ? { cancellation: context.cancellation } : {})');
    expect(src).toContain("status: 'waiting_approval'");
  });

  it('the loop passes its cycle token and registers the runtime-status provider', () => {
    const agent = read('autonomousAgent/AutonomousAgent.ts');
    expect(agent).toContain('engine.evaluateThresholds(allObs, cancellation)');
    expect(agent).toContain('setPlaybookRuntimeStatusProvider(() => this.getRuntimeStatus())');
    expect(agent).toContain('setPlaybookRuntimeStatusProvider(null)');
  });

  it('a playbook execution context can carry the cancellation token', () => {
    const types = read('playbooks/types.ts');
    expect(types).toContain('cancellation?: CancellationToken');
  });
});
