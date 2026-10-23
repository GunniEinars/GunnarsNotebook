/**
 * Phase C M0 — a resumed Playbook must continue from the approved step.
 *
 * v3.79.35's `resumeExecution()` always called `runExecution()` from step 0, so
 * approving a manual playbook re-ran every earlier tool step. A playbook with
 * [write A] → [approval] → [write B] executed A twice, which is exactly the
 * "no duplicate execution" property a safety hotfix must hold.
 *
 * v3.79.36 starts after a pure approval step (or at an approved action step)
 * and marks only that step as approved. This file replays both shapes.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PlaybookEngine } from '../lib/playbooks/PlaybookEngine';
import { ToolExecutor } from '../lib/toolExecutor';
import { usePlaybookStore } from '../store/usePlaybookStore';
import { notifyPlaybookApproval } from '../lib/playbooks/approvalBridge';
import type { Playbook } from '../lib/playbooks/types';

function playbook(id: string, approvalType: 'approval' | 'requiresApproval'): Playbook {
  return {
    id,
    name: `Resume ${id}`,
    description: 'test',
    category: 'project',
    trigger: { type: 'manual', config: {} },
    steps: [
      {
        id: 'write-a',
        name: 'Write A',
        type: 'tool_call',
        config: { toolName: 'create_task', toolArgs: { title: 'A' } },
        requiresApproval: false,
      },
      {
        id: 'gate',
        name: 'Gate',
        type: approvalType,
        config: {},
        requiresApproval: true,
      },
      {
        id: 'write-b',
        name: 'Write B',
        type: 'tool_call',
        config: { toolName: 'update_task', toolArgs: { title: 'B' } },
        requiresApproval: false,
      },
    ],
    enabled: true,
  };
}

describe('Playbook resume — no duplicate execution', () => {
  const engine = PlaybookEngine.getInstance();

  beforeEach(() => {
    usePlaybookStore.setState({ playbooks: [], activeExecutions: {}, pendingApprovals: [] });
    (engine as any).loggedGateRefusals.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    usePlaybookStore.setState({ playbooks: [], activeExecutions: {}, pendingApprovals: [] });
  });

  it('continues AFTER a pure approval step without re-running the earlier write', async () => {
    const execute = vi
      .spyOn(ToolExecutor.prototype, 'execute')
      .mockResolvedValue({ content: 'applied', metadata: {} } as any);
    engine.registerPlaybook(playbook('resume-approval', 'approval'));

    const execution = await engine.executePlaybook('resume-approval', { trigger: 'manual' });
    expect(execution.status).toBe('paused');
    expect(execute).toHaveBeenCalledTimes(1); // write A only

    const approval = usePlaybookStore.getState().pendingApprovals[0];
    expect(approval?.step.id).toBe('gate');

    engine.approveStep(execution.id, 'gate');
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(2));

    const calledTools = execute.mock.calls.map((call) => (call[0] as any).name);
    expect(calledTools).toEqual(['create_task', 'update_task']);
    expect(calledTools.filter((n) => n === 'create_task')).toHaveLength(1);
    await vi.waitFor(() =>
      expect(usePlaybookStore.getState().activeExecutions[execution.id]?.status).toBe('completed'),
    );
  });

  it('continues AT an approved action step, and only that step skips its pause', async () => {
    const execute = vi
      .spyOn(ToolExecutor.prototype, 'execute')
      .mockResolvedValue({ content: 'applied', metadata: {} } as any);
    engine.registerPlaybook(playbook('resume-action', 'requiresApproval'));

    // `requiresApproval` on an action step pauses BEFORE the action. Give it a
    // real action so the pause has something to release.
    const stored = usePlaybookStore.getState().getPlaybook('resume-action')!;
    usePlaybookStore.getState().registerPlaybook({
      ...stored,
      steps: [
        stored.steps[0],
        { ...stored.steps[1], type: 'tool_call', config: { toolName: 'create_rfi', toolArgs: {} } },
        stored.steps[2],
      ],
    });

    const execution = await engine.executePlaybook('resume-action', { trigger: 'manual' });
    expect(execution.status).toBe('paused');
    expect(execute).toHaveBeenCalledTimes(1); // write A only

    engine.approveStep(execution.id, 'gate');
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(3));

    const calledTools = execute.mock.calls.map((call) => (call[0] as any).name);
    expect(calledTools).toEqual(['create_task', 'create_rfi', 'update_task']);
    expect(calledTools.filter((n) => n === 'create_task')).toHaveLength(1);
  });

  it('rejecting the pause changes nothing further and loses no earlier result', async () => {
    const execute = vi
      .spyOn(ToolExecutor.prototype, 'execute')
      .mockResolvedValue({ content: 'applied', metadata: {} } as any);
    engine.registerPlaybook(playbook('resume-reject', 'approval'));

    const execution = await engine.executePlaybook('resume-reject', { trigger: 'manual' });
    engine.rejectStep(execution.id, 'gate');
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(execute).toHaveBeenCalledTimes(1);
    expect(usePlaybookStore.getState().activeExecutions[execution.id]?.status).toBe('cancelled');
  });

  function durablePlaybook(): Playbook {
    return {
      id: 'resume-durable',
      name: 'Durable approval',
      description: 'test',
      category: 'project',
      trigger: { type: 'manual', config: {} },
      steps: [
        {
          id: 'create',
          name: 'Create a register row',
          type: 'tool_call',
          config: { toolName: 'create_rfi', toolArgs: {} },
          requiresApproval: false,
        },
        {
          id: 'after',
          name: 'Continue after approval',
          type: 'tool_call',
          config: { toolName: 'update_rfi', toolArgs: {} },
          requiresApproval: false,
        },
      ],
      enabled: true,
    };
  }

  function mockDurableThenApplied() {
    return vi
      .spyOn(ToolExecutor.prototype, 'execute')
      .mockResolvedValueOnce({
        content: 'Approval required. Nothing was changed.',
        metadata: { requiresApproval: true, notApplied: true, approvalId: 'appr-durable' },
      } as any)
      .mockResolvedValue({ content: 'applied', metadata: {} } as any);
  }

  it('pauses on a durable card and continues AFTER it, exactly once', async () => {
    const execute = mockDurableThenApplied();
    engine.registerPlaybook(durablePlaybook());

    const execution = await engine.executePlaybook('resume-durable', { trigger: 'manual' });
    expect(execution.status).toBe('paused');
    expect(execute).toHaveBeenCalledTimes(1);

    notifyPlaybookApproval('appr-durable', { status: 'applied', content: 'created' });
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
    await vi.waitFor(() =>
      expect(usePlaybookStore.getState().activeExecutions[execution.id]?.status).toBe('completed'),
    );

    const calledTools = execute.mock.calls.map((call) => (call[0] as any).name);
    expect(calledTools).toEqual(['create_rfi', 'update_rfi']); // the approved step did NOT re-run

    // Repeated callback: no third execution, no second continuation.
    notifyPlaybookApproval('appr-durable', { status: 'applied', content: 'created' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it('requires a card for EACH write step in a manual multi-step run, in order', async () => {
    const execute = vi
      .spyOn(ToolExecutor.prototype, 'execute')
      .mockResolvedValueOnce({
        content: 'Approval required for create_rfi. Nothing was changed.',
        metadata: { requiresApproval: true, notApplied: true, approvalId: 'appr-step-a' },
      } as any)
      .mockResolvedValueOnce({
        content: 'Approval required for update_rfi. Nothing was changed.',
        metadata: { requiresApproval: true, notApplied: true, approvalId: 'appr-step-b' },
      } as any);

    engine.registerPlaybook(durablePlaybook());
    const execution = await engine.executePlaybook('resume-durable', { trigger: 'manual' });
    expect(execution.status).toBe('paused');
    expect(execute).toHaveBeenCalledTimes(1);

    notifyPlaybookApproval('appr-step-a', { status: 'applied', content: 'created' });
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
    await vi.waitFor(() =>
      expect(usePlaybookStore.getState().activeExecutions[execution.id]?.status).toBe('paused'),
    );

    // The SECOND step paused on its own card; the first was not re-run.
    const calledTools = execute.mock.calls.map((call) => (call[0] as any).name);
    expect(calledTools).toEqual(['create_rfi', 'update_rfi']);

    notifyPlaybookApproval('appr-step-b', { status: 'applied', content: 'updated' });
    await vi.waitFor(() =>
      expect(usePlaybookStore.getState().activeExecutions[execution.id]?.status).toBe('completed'),
    );
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it('a run stopped at the step cap is FAILED, never reported as completed', async () => {
    const execute = vi
      .spyOn(ToolExecutor.prototype, 'execute')
      .mockResolvedValue({ content: 'read', metadata: {} } as any);

    engine.registerPlaybook({
      id: 'resume-step-cap',
      name: 'Step cap',
      description: 'test',
      category: 'project',
      trigger: { type: 'manual', config: {} },
      steps: Array.from({ length: 51 }, (_, i) => ({
        id: `step-${i}`,
        name: `Step ${i}`,
        type: 'tool_call' as const,
        config: { toolName: 'list_tasks', toolArgs: {} },
        requiresApproval: false,
      })),
      enabled: true,
    });

    const execution = await engine.executePlaybook('resume-step-cap', { trigger: 'manual' });
    expect(execution.status).toBe('failed');
    expect(execution.results.length).toBeLessThanOrEqual(50);
    expect(execute.mock.calls.length).toBe(50);
  });

  it('a cancelled execution cannot be continued by a stale durable callback', async () => {
    const execute = mockDurableThenApplied();
    engine.registerPlaybook(durablePlaybook());

    const execution = await engine.executePlaybook('resume-durable', { trigger: 'manual' });
    expect(execution.status).toBe('paused');

    engine.cancelExecution(execution.id);
    notifyPlaybookApproval('appr-durable', { status: 'applied', content: 'created' });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(execute).toHaveBeenCalledTimes(1);
    expect(usePlaybookStore.getState().activeExecutions[execution.id]?.status).toBe('cancelled');
  });

  it('a rejected durable card cancels the run and writes nothing further', async () => {
    const execute = mockDurableThenApplied();
    engine.registerPlaybook(durablePlaybook());

    const execution = await engine.executePlaybook('resume-durable', { trigger: 'manual' });
    notifyPlaybookApproval('appr-durable', { status: 'rejected', reason: 'no' });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(execute).toHaveBeenCalledTimes(1);
    expect(usePlaybookStore.getState().activeExecutions[execution.id]?.status).toBe('cancelled');
  });

  it('a restart loses the continuation, so a late callback cannot write again', async () => {
    const execute = mockDurableThenApplied();
    engine.registerPlaybook(durablePlaybook());

    const execution = await engine.executePlaybook('resume-durable', { trigger: 'manual' });
    expect(execution.status).toBe('paused');

    // A restart: the in-memory execution and continuation are gone.
    usePlaybookStore.setState({ activeExecutions: {} });
    notifyPlaybookApproval('appr-durable', { status: 'applied', content: 'created' });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('refuses to guess a resume point when no verified approval exists', async () => {
    const execute = vi
      .spyOn(ToolExecutor.prototype, 'execute')
      .mockResolvedValue({ content: 'applied', metadata: {} } as any);
    engine.registerPlaybook(playbook('resume-no-approval', 'approval'));

    const execution = await engine.executePlaybook('resume-no-approval', { trigger: 'manual' });
    expect(execution.status).toBe('paused');

    // No verified pause remains (e.g. it was consumed or lost). Resume must
    // refuse rather than guess a step index.
    usePlaybookStore.setState({ pendingApprovals: [] });
    await expect(engine.resumeExecution(execution.id)).rejects.toThrow(
      /No verified pending step/,
    );
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('resolves {{context.*}} and {{steps.*}} into the next tool call', async () => {
    const execute = vi
      .spyOn(ToolExecutor.prototype, 'execute')
      .mockResolvedValueOnce({
        content: '{"title":"Resolved step title","id":"t1"}',
        metadata: {},
      } as any)
      .mockResolvedValue({ content: 'applied', metadata: {} } as any);

    engine.registerPlaybook({
      id: 'resume-templates',
      name: 'Template resolution',
      description: 'test',
      category: 'project',
      trigger: { type: 'manual', config: {} },
      steps: [
        {
          id: 'one',
          name: 'First',
          type: 'tool_call',
          config: { toolName: 'create_task', toolArgs: { title: 'x' } },
          requiresApproval: false,
        },
        {
          id: 'two',
          name: 'Second',
          type: 'tool_call',
          config: {
            toolName: 'update_task',
            toolArgs: {
              projectId: '{{context.projectId}}',
              title: '{{steps.one.title}}',
            },
          },
          requiresApproval: false,
        },
      ],
      enabled: true,
    });

    await engine.executePlaybook('resume-templates', {
      trigger: 'manual',
      projectId: 'project-from-context',
    });

    expect(execute).toHaveBeenCalledTimes(2);
    expect((execute.mock.calls[1][0] as any).args).toEqual({
      projectId: 'project-from-context',
      title: 'Resolved step title',
    });
  });

  it('refuses a tool step whose template cannot resolve', async () => {
    const execute = vi
      .spyOn(ToolExecutor.prototype, 'execute')
      .mockResolvedValue({ content: 'applied', metadata: {} } as any);

    engine.registerPlaybook({
      id: 'resume-unresolved',
      name: 'Unresolved template',
      description: 'test',
      category: 'project',
      trigger: { type: 'manual', config: {} },
      steps: [
        {
          id: 'write',
          name: 'Would write a literal placeholder',
          type: 'tool_call',
          config: {
            toolName: 'create_task',
            toolArgs: { title: '{{steps.missing.title}}' },
          },
          requiresApproval: false,
        },
      ],
      enabled: true,
    });

    const execution = await engine.executePlaybook('resume-unresolved', {
      trigger: 'manual',
      projectId: 'p-unresolved',
    });

    expect(execution.status).toBe('failed');
    expect(execution.results[0]?.error).toMatch(/Could not resolve title/);
    expect(execute).not.toHaveBeenCalled();
  });

  it('settles a step cancelled while it was awaiting as cancelled, not failed/completed', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const execute = vi
      .spyOn(ToolExecutor.prototype, 'execute')
      .mockImplementation(async () => {
        await gate;
        return { content: 'applied', metadata: {} } as any;
      });

    engine.registerPlaybook({
      id: 'resume-cancel-inflight',
      name: 'Cancel in flight',
      description: 'test',
      category: 'project',
      trigger: { type: 'manual', config: {} },
      steps: [
        {
          id: 'read',
          name: 'Slow read',
          type: 'tool_call',
          config: { toolName: 'list_tasks', toolArgs: {} },
          requiresApproval: false,
        },
      ],
      enabled: true,
    });

    const run = engine.executePlaybook('resume-cancel-inflight', { trigger: 'manual' });
    await vi.waitFor(() => expect(execute).toHaveBeenCalled());
    const executionId = Object.keys(usePlaybookStore.getState().activeExecutions)[0];
    engine.cancelExecution(executionId);
    release();

    const execution = await run;
    expect(execution.status).toBe('cancelled');
  });

  it('refuses a NESTED unresolved template before the tool boundary', async () => {
    const execute = vi
      .spyOn(ToolExecutor.prototype, 'execute')
      .mockResolvedValue({ content: 'applied', metadata: {} } as any);

    engine.registerPlaybook({
      id: 'resume-nested-unresolved',
      name: 'Nested unresolved template',
      description: 'test',
      category: 'project',
      trigger: { type: 'manual', config: {} },
      steps: [
        {
          id: 'write',
          name: 'Nested placeholder',
          type: 'tool_call',
          config: {
            toolName: 'create_task',
            toolArgs: { metadata: { title: '{{steps.missing.title}}' } },
          },
          requiresApproval: false,
        },
      ],
      enabled: true,
    });

    const execution = await engine.executePlaybook('resume-nested-unresolved', {
      trigger: 'manual',
      projectId: 'p-nested',
    });

    expect(execution.status).toBe('failed');
    expect(execution.results[0]?.error).toMatch(/Could not resolve metadata\.title/);
    expect(execute).not.toHaveBeenCalled();
  });

  it('settles a THROWING step cancelled in flight as cancelled, not failed', async () => {
    let rejectStep!: (error: Error) => void;
    const gate = new Promise<void>((_resolve, reject) => {
      rejectStep = reject;
    });
    const execute = vi
      .spyOn(ToolExecutor.prototype, 'execute')
      .mockImplementation(async () => {
        await gate;
        throw new Error('model call failed');
      });

    engine.registerPlaybook({
      id: 'resume-cancel-throwing',
      name: 'Cancel throwing step',
      description: 'test',
      category: 'project',
      trigger: { type: 'manual', config: {} },
      steps: [
        {
          id: 'read',
          name: 'Throwing read',
          type: 'tool_call',
          config: { toolName: 'list_tasks', toolArgs: {} },
          requiresApproval: false,
        },
      ],
      enabled: true,
    });

    const run = engine.executePlaybook('resume-cancel-throwing', { trigger: 'manual' });
    await vi.waitFor(() => expect(execute).toHaveBeenCalled());
    const executionId = Object.keys(usePlaybookStore.getState().activeExecutions)[0];
    engine.cancelExecution(executionId);
    rejectStep(new Error('model call failed'));

    const execution = await run;
    expect(execution.status).toBe('cancelled');
  });

  it('a restart cannot reconcile the in-memory queue, so the continuation refuses', async () => {
    // A fresh process has no active executions. This is the restart boundary:
    // nothing writes, and the caller gets a truthful "not found".
    usePlaybookStore.setState({ activeExecutions: {} });
    await expect(engine.resumeExecution('exec-from-a-previous-process')).rejects.toThrow(
      /Execution not found/,
    );
  });
});
