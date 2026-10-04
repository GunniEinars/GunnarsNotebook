/**
 * ATLAS RUNTIME STAGE 6 — PHASE 2 (B2): the working-set project stamp comes from
 * the EXECUTION's resolved project, never a stale ambient chat project.
 *
 * The defect: `recordListing` / `recordCreated` stamped every id with the
 * module-global project set by `agentController.getContext`. That is correct for
 * a chat turn, but a NON-chat executor — the autonomous loop, the
 * Telegram/renderer bridge — can run a Project-B tool call while the global
 * still holds Project A, so B's ids would be MISATTRIBUTED to A and then offered
 * to A's next prompt as "already looked up". An explicit id is
 * `targetResolution`'s highest-priority signal, so a misattributed id is a write
 * hazard.
 *
 * These tests drive the REAL `toolExecutor.execute()` against a mocked adapter
 * (a real `list_tasks` call), which is the one path every executor shares. They
 * prove the exact interleavings the review calls out:
 *
 *   chat A → autonomous B → chat A   B ids never render under A (A's survive)
 *   chat A → bridge B     → chat A   B ids never render under A
 *   chat A → autonomous B → chat B   B behaves correctly, scoped to B
 *   same-project chat                unchanged
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJECT_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const PROJECT_B = 'bbbbbbbb-2222-4222-8222-222222222222';
const CAP = 60;

const TASKS: Record<string, any[]> = {
  [PROJECT_A]: [
    { id: 'task-a1', projectId: PROJECT_A, title: 'A task', status: 'todo' },
  ],
  [PROJECT_B]: [
    { id: 'task-b1', projectId: PROJECT_B, title: 'B task', status: 'todo' },
    { id: 'task-b2', projectId: PROJECT_B, title: 'B task two', status: 'todo' },
  ],
};

const invoke = vi.fn(async (command: string, args: any) => {
  if (command === 'task:list') {
    const pid = typeof args?.projectId === 'string' ? args.projectId : '';
    return [...(TASKS[pid] ?? [])];
  }
  if (command === 'project:list') {
    return [
      { id: PROJECT_A, name: 'Project A', lifecycle: 'active' },
      { id: PROJECT_B, name: 'Project B', lifecycle: 'active' },
    ];
  }
  return null;
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

import {
  recordListing,
  renderWorkingSet,
  clearWorkingSet,
  setWorkingSetProject,
  getWorkingSet,
} from '../lib/workingSet';
import { toolExecutor } from '../lib/toolExecutor';

beforeEach(() => {
  clearWorkingSet();
  invoke.mockClear();
});

/** A chat surface declaring Project A, with A's ids already recalled. */
function beChattingInProjectA() {
  setWorkingSetProject(PROJECT_A);
  recordListing('task', [{ id: 'task-a1', label: 'A task' }], PROJECT_A);
}

describe('working set — execution project stamp (B2)', () => {
  it('9. chat A → autonomous B → chat A: B ids never render under A (A survives)', async () => {
    beChattingInProjectA();
    expect(renderWorkingSet(CAP, PROJECT_A)).toContain('task-a1');

    // Autonomous execution for Project B, exactly as executionLayer calls it.
    const result = await toolExecutor.execute(
      { name: 'list_tasks', args: { projectId: PROJECT_B } },
      { executionProjectId: PROJECT_B, isolateWorkingSet: true, aiSource: 'autonomous_agent' }
    );
    expect(result.content).toContain('task-b1');

    // Back in Project A's chat.
    const out = renderWorkingSet(CAP, PROJECT_A);
    expect(out, 'a Project-B id leaked into Project A').not.toContain('task-b1');
    expect(out).toContain('task-a1');
    // The B entries were isolated, not stored as A's.
    expect(getWorkingSet('task').some((e) => e.id.startsWith('task-b'))).toBe(false);
  });

  it('10. chat A → bridge B → chat A: B ids never render under A', async () => {
    beChattingInProjectA();

    // The Telegram/bridge call carries only the tool's own project arg and the
    // non-chat isolation flag, exactly as `rendererToolBridge` sets it.
    const result = await toolExecutor.execute(
      { name: 'list_tasks', args: { projectId: PROJECT_B } },
      { aiSource: 'telegram', isolateWorkingSet: true }
    );
    expect(result.content).toContain('task-b1');

    const out = renderWorkingSet(CAP, PROJECT_A);
    expect(out).not.toContain('task-b1');
    expect(out).toContain('task-a1');
    expect(getWorkingSet('task').some((e) => e.id.startsWith('task-b'))).toBe(false);
  });

  it('11. chat A → autonomous B → chat B: B behavior remains correctly scoped', async () => {
    beChattingInProjectA();

    await toolExecutor.execute(
      { name: 'list_tasks', args: { projectId: PROJECT_B } },
      { executionProjectId: PROJECT_B, isolateWorkingSet: true, aiSource: 'autonomous_agent' }
    );

    // Navigate to Project B's chat: the project change clears the stale set.
    setWorkingSetProject(PROJECT_B);
    expect(getWorkingSet('task')).toHaveLength(0);

    // Listing for B in B's chat stamps B and renders B — nothing of A's.
    const listed = await toolExecutor.execute(
      { name: 'list_tasks', args: { projectId: PROJECT_B } },
      { projectId: PROJECT_B }
    );
    expect(listed.content).toContain('task-b1');
    const out = renderWorkingSet(CAP, PROJECT_B);
    expect(out).toContain('task-b1');
    expect(out).not.toContain('task-a1');
  });

  it('12b. a same-project NON-chat execution still isolates (chat set untouched)', async () => {
    beChattingInProjectA();

    // Ambient project A, execution project A — but the caller is a non-chat
    // executor, so `isolateWorkingSet` forces isolation rather than polluting
    // (or evicting) the chat's own recall set.
    await toolExecutor.execute(
      { name: 'list_tasks', args: { projectId: PROJECT_A } },
      { executionProjectId: PROJECT_A, isolateWorkingSet: true, aiSource: 'autonomous_agent' }
    );

    const out = renderWorkingSet(CAP, PROJECT_A);
    expect(out).toContain('task-a1');
    expect(getWorkingSet('task')).toHaveLength(1);
  });

  it('13. same-project chat behavior is unchanged (records into the live set)', async () => {
    setWorkingSetProject(PROJECT_A);

    await toolExecutor.execute(
      { name: 'list_tasks', args: { projectId: PROJECT_A } },
      { projectId: PROJECT_A }
    );

    const out = renderWorkingSet(CAP, PROJECT_A);
    expect(out).toContain('task-a1');
    expect(getWorkingSet('task')).toHaveLength(1);
  });
});
