/**
 * Stage 1D — success claim invariant: two remaining concrete instances the
 * audit found where a tool that ran and REFUSED was still recorded/treated
 * as a success, because the caller checked for an "Error:" prefix instead of
 * asking wasApplied() (the shared predicate this codebase's own targetResolution
 * refusals were built to be read through — "No task matching …" starts with an
 * ordinary word, not "Error:").
 *
 *   1. PlaybookEngine.executeToolCall — recorded a refused write as a
 *      'completed' step.
 *   2. CatchUp's per-item Approve — called onApprove() (clearing the item
 *      from the review queue) unconditionally, so a refused write vanished
 *      from the queue looking exactly like a success. ("Accept All" already
 *      checked wasApplied; the single-item button did not.)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

let rows: Array<{ id: string; title: string; projectId: string }>;
const updated: any[] = [];

const invoke = vi.fn(async (channel: string, args: any) => {
  if (channel === 'project:list') return [{ id: 'p1', name: 'Project', updatedAt: 1 }];
  if (channel === 'task:list' && args?.projectId === 'boom') throw new Error('boom');
  if (channel === 'task:list') return args?.projectId ? rows.filter((r) => r.projectId === args.projectId) : [...rows];
  if (channel === 'task:update') {
    updated.push(args);
    return { ...rows.find((r) => r.id === args.id), ...args.data };
  }
  return null;
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

// Deliberately NOT mocking useAiSettingsStore: PlaybookEngine transitively
// imports agentController's singleton, which subscribes to this store in its
// constructor — a narrow `{ getState: ... }` mock breaks that with
// "subscribe is not a function". The real store's default aiTrustLevel is
// 'supervised', which is what this test needs anyway.

beforeEach(() => {
  updated.length = 0;
  rows = [];
});

describe('PlaybookEngine records a write honestly and never runs it before approval', () => {
  it('a Playbook write pauses for the durable card instead of executing', async () => {
    // v3.79.36 — a Playbook is a queued/unattended writer. Every write raises
    // the one durable card; the handler must not run and the step must never be
    // recorded as completed before approval.
    const { PlaybookEngine } = await import('../lib/playbooks/PlaybookEngine');
    const engine = PlaybookEngine.getInstance();

    const result = await engine.executeStep(
      {
        id: 'step-1',
        name: 'Update the task',
        type: 'tool_call',
        requiresApproval: false,
        config: {
          toolName: 'update_task',
          toolArgs: { targetName: 'Nonexistent Task Zzz', status: 'done' },
        },
      },
      { projectId: 'p1', trigger: 'manual' },
      'exec-1'
    );

    expect(result.status).toBe('waiting_approval');
    expect(result.approvalId).toBeTruthy();
    expect(updated).toHaveLength(0);
  });

  it('a read tool result still goes through wasApplied (error fails, success completes)', async () => {
    rows = [{ id: 't1', title: 'Real task', projectId: 'p1' }];
    const { PlaybookEngine } = await import('../lib/playbooks/PlaybookEngine');
    const engine = PlaybookEngine.getInstance();

    const ok = await engine.executeStep(
      {
        id: 'step-read-ok',
        name: 'Read tasks',
        type: 'tool_call',
        requiresApproval: false,
        config: { toolName: 'list_tasks', toolArgs: {} },
      },
      { projectId: 'p1', trigger: 'manual' },
      'exec-read-ok'
    );
    expect(ok.status).toBe('completed');

    const failed = await engine.executeStep(
      {
        id: 'step-read-error',
        name: 'Read tasks (error)',
        type: 'tool_call',
        requiresApproval: false,
        config: { toolName: 'list_tasks', toolArgs: { projectId: 'boom' } },
      },
      { projectId: 'p1', trigger: 'manual' },
      'exec-read-error'
    );
    expect(failed.status).toBe('failed');
  });
});

// ── CatchUp's per-item Approve ──────────────────────────────────────────────
//
// `ReviewQueueItem` is an internal, unexported function component with no
// React component-test harness available (no @testing-library/react
// dependency in this repo — see doubleToolExecution.test.ts for the same
// constraint on EnhancedChatPanel). The wiring is pinned narrowly and
// structurally instead: proving the specific refused-write branch exists
// and gates onApprove(), not a vague "the file mentions wasApplied"
// assertion. wasApplied() itself already has full unit coverage elsewhere
// (toolOutcome-adjacent tests); what was missing here was this ONE call
// site actually consulting it before clearing the queue item.
describe('CatchUp per-item Approve no longer clears a refused write from the queue', () => {
  const src = readFileSync(
    join(process.cwd(), 'src', 'renderer', 'pages', 'CatchUp.tsx'),
    'utf8'
  );

  it('handleApprove checks wasApplied before calling onApprove()', () => {
    const start = src.indexOf('const handleApprove = async () => {');
    expect(start, 'handleApprove was not found — check it was not renamed/removed').toBeGreaterThan(-1);
    const end = src.indexOf('\n  };', start);
    const body = src.slice(start, end);

    expect(body).toContain('wasApplied(');
    // onApprove() must be reachable only via the success path — i.e. it must
    // appear textually AFTER the wasApplied check that can `return` early,
    // not before it (which was the bug: onApprove() ran unconditionally).
    const wasAppliedAt = body.indexOf('wasApplied(');
    const onApproveAt = body.indexOf('onApprove();');
    expect(onApproveAt).toBeGreaterThan(wasAppliedAt);
  });

  it('the refusal reaches the user — an error state is set and rendered', () => {
    expect(src).toContain('setError(result.content)');
    expect(src).toMatch(/\{error && \(/);
  });
});
