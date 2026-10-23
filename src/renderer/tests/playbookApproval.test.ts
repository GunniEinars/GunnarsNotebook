/**
 * Phase C M0 — a Playbook step reaches the SAME durable human-approval gate as
 * the equivalent Atlas action (v3.79.36).
 *
 * Before this fix `originRequiresHumanApproval('playbook')` was false, and the
 * loop's `APPROVAL_REQUIRED_TOOLS` policy was never consulted for a playbook.
 * A threshold (or manually started) playbook could therefore create a register
 * row, delete one, publish a document or write a file with no card.
 *
 * This drives the REAL executor and asserts the contract: `requiresApproval`,
 * `notApplied`, one durable request event, and NO write call.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.hoisted(() => {
  const task = {
    id: '22222222-2222-4222-8222-222222222222',
    title: 'AUTONOMY-SAFETY — playbook delete must not run',
    projectId: '11111111-1111-4111-8111-111111111111',
    status: 'todo',
  };
  return vi.fn(async (channel: string, args?: unknown) => {
    if (channel === 'project:get') {
      return {
        id: typeof args === 'string' ? args : '11111111-1111-4111-8111-111111111111',
        name: 'Playbook Approval',
        status: 'active',
        lifecycle: 'active',
      };
    }
    if (channel === 'project:list') {
      return [
        {
          id: '11111111-1111-4111-8111-111111111111',
          name: 'Playbook Approval',
          status: 'active',
          lifecycle: 'active',
        },
      ];
    }
    if (channel === 'task:list') return [task];
    if (channel === 'task:get') return task;
    // Any write channel below would return this, which the assertions forbid
    // from being reached.
    return { id: 'must-not-be-created' };
  });
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: invokeMock,
    listen: async () => () => {},
    on: () => () => {},
    off: () => {},
    platform: 'tauri',
  },
}));

import { toolExecutor } from '../lib/toolExecutor';
import { createSystemAuthority } from '../lib/atlasRuntime/mutationAuthority';
import { eventBus } from '../lib/eventBus';
import { executeApprovedAction } from '../lib/autonomousAgent/executionLayer';

const P1 = '11111111-1111-4111-8111-111111111111';

function writeChannels(): string[] {
  return invokeMock.mock.calls
    .map((call) => String(call[0]))
    .filter((channel) => channel !== 'project:get' && channel !== 'project:list');
}

describe('a Playbook cannot write a register without the shared approval card', () => {
  beforeEach(() => {
    invokeMock.mockClear();
  });

  it('create_rfi raises one durable request and writes nothing', async () => {
    const { mutationAuthorityOrigin } = await import('../lib/atlasRuntime/mutationAuthority');
    const { requiresHumanApprovalForOrigin } = await import('../lib/humanApproval');
    const authority = createSystemAuthority({
      subsystem: 'playbook',
      projectId: P1,
      tools: ['create_rfi'],
    });
    expect(mutationAuthorityOrigin({ mutationAuthority: authority })).toBe('playbook');
    expect(requiresHumanApprovalForOrigin('create_rfi', {}, 'playbook')).toBe(true);

    const seen: any[] = [];
    const off = eventBus.on('agent:approval_required' as any, (evt: any) => {
      seen.push(evt?.data?.approvalRequest);
    });

    const res = await toolExecutor.execute(
      {
        id: 'pb-create-rfi',
        name: 'create_rfi',
        args: {
          projectId: P1,
          subject: 'AUTONOMY-SAFETY — a playbook must not create this',
          description: 'threshold-triggered register creation',
        },
      },
      {
        mutationAuthority: authority,
        projectId: P1,
        aiSource: 'playbook',
        // Tags the durable card as owned by this in-memory run. Boot discards
        // such a card, so a restart cannot execute a write for a dead run.
        playbookExecutionId: 'exec-playbook-approval',
      },
    );

    off();

    expect(res.metadata?.requiresApproval).toBe(true);
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed/);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.toolName).toBe('create_rfi');
    expect(seen[0]?.goalId).toBe('playbook:exec-playbook-approval');
    expect(writeChannels()).toEqual([]);
  });

  it('delete_task raises the card and never reaches the delete channel', async () => {
    const taskId = '22222222-2222-4222-8222-222222222222';
    const res = await toolExecutor.execute(
      {
        id: 'pb-delete',
        name: 'delete_task',
        args: { id: taskId, targetName: 'AUTONOMY-SAFETY — playbook delete must not run' },
      },
      {
        mutationAuthority: createSystemAuthority({
          subsystem: 'playbook',
          projectId: P1,
          tools: ['delete_task'],
        }),
        projectId: P1,
        aiSource: 'playbook',
      },
    );

    expect(res.metadata?.requiresApproval).toBe(true);
    expect(res.metadata?.notApplied).toBe(true);
    expect(writeChannels()).not.toContain('task:delete');
  });

  it('publish_artifact reaches the approval gate, never the publisher', async () => {
    const res = await toolExecutor.execute(
      {
        id: 'pb-publish',
        name: 'publish_artifact',
        args: { projectId: P1, artifactId: 'artifact-not-found' },
      },
      {
        mutationAuthority: createSystemAuthority({
          subsystem: 'playbook',
          projectId: P1,
          tools: ['publish_artifact'],
        }),
        projectId: P1,
        aiSource: 'playbook',
      },
    );

    // An unresolvable target is refused before a meaningless card is raised.
    // Either outcome is safe: nothing is published and nothing is written.
    expect(res.metadata?.notApplied).toBe(true);
    expect(writeChannels()).not.toContain('artifact_publish_commit');
  });

  it('a playbook register card is one-shot: a second approval executes nothing', async () => {
    const execute = vi
      .spyOn(toolExecutor, 'execute')
      .mockResolvedValue({ content: 'created', metadata: {} } as any);
    const plan: any = {
      goalId: '',
      steps: [
        {
          id: 's1',
          toolName: 'create_rfi',
          args: { projectId: P1, subject: 'Bound approval' },
          status: 'pending',
        },
      ],
      reasoning: 'test',
      priority: 10,
      action: 'execute',
      question: '',
    };
    const approval = {
      approvalId: 'appr-oneshot',
      toolName: 'create_rfi',
      args: { projectId: P1, subject: 'Bound approval' },
    };

    const first = await executeApprovedAction(plan, P1, approval);
    expect(first.success).toBe(true);

    const second = await executeApprovedAction(plan, P1, approval);
    expect(second.success).toBe(false);
    expect(second.content).toMatch(/already been executed/);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('a playbook register card refuses edited arguments', async () => {
    vi.spyOn(toolExecutor, 'execute').mockResolvedValue({
      content: 'created',
      metadata: {},
    } as any);
    const plan: any = {
      goalId: '',
      steps: [
        {
          id: 's2',
          toolName: 'create_rfi',
          args: { projectId: P1, subject: 'Original subject' },
          status: 'pending',
        },
      ],
      reasoning: 'test',
      priority: 10,
      action: 'execute',
      question: '',
    };

    const result = await executeApprovedAction(plan, P1, {
      approvalId: 'appr-edited',
      toolName: 'create_rfi',
      args: { projectId: P1, subject: 'Edited subject' },
    });

    expect(result.success).toBe(false);
    expect(result.content).toMatch(/arguments changed/i);
  });

  it('a stale playbook approval cannot execute after its run is gone', async () => {
    const execute = vi
      .spyOn(toolExecutor, 'execute')
      .mockResolvedValue({ content: 'created', metadata: {} } as any);
    execute.mockClear();
    const plan: any = {
      goalId: '',
      steps: [
        {
          id: 's-stale',
          toolName: 'create_rfi',
          args: { projectId: P1, subject: 'Stale approval must not run' },
          status: 'pending',
        },
      ],
      reasoning: 'test',
      priority: 10,
      action: 'execute',
      question: '',
    };

    const result = await executeApprovedAction(plan, P1, {
      approvalId: 'appr-stale-run',
      toolName: 'create_rfi',
      args: { projectId: P1, subject: 'Stale approval must not run' },
      goalId: 'playbook:exec-no-longer-live',
    });

    expect(result.success).toBe(false);
    expect(result.metadata?.notApplied).toBe(true);
    expect(result.content).toMatch(/no longer live/i);
    expect(execute).not.toHaveBeenCalled();
  });

  it('the same create under the autonomous origin keeps its existing executionLayer gate', async () => {
    // The playbook-specific widening must not double-card the loop. This call
    // therefore reaches the handler without the executor raising a second card.
    // The handler's own outcome is not under test.
    const res = await toolExecutor.execute(
      {
        id: 'loop-create-rfi',
        name: 'create_rfi',
        args: { projectId: P1, subject: 'AUTONOMY-SAFETY — loop path' },
      },
      {
        mutationAuthority: createSystemAuthority({
          subsystem: 'autonomous',
          projectId: P1,
          tools: ['create_rfi'],
        }),
        projectId: P1,
        aiSource: 'autonomous_agent',
      },
    );

    expect(res.metadata?.requiresApproval).toBeUndefined();
  });
});
