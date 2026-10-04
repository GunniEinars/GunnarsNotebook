/**
 * ATLAS RUNTIME STAGE 6 — PHASE 2: WORKING-SET ISOLATION UNDER REAL OVERLAP.
 *
 * D2 (project stamp): `recordListing` / `recordCreated` must be stamped with the
 * project the EXECUTION is for, never a stale ambient chat project. A tool that
 * explicitly targets Project B (its own `projectId` arg, or a project the user's
 * message named) must never have its ids attributed to the ambient chat Project
 * A, where they would be offered to A's next prompt as "already looked up".
 *
 * D1 (async isolation): the old design swapped module-global `listings` /
 * `currentProjectId` across an `await`. Two isolated executions could overlap —
 * chat A sets, autonomous B starts, bridge C starts, B restores A while C is
 * still active, C writes into A, C restores B's snapshot — corrupting the chat
 * set and leaving the module stamped B. These tests drive the REAL
 * `toolExecutor.execute()` and hold EVERY call suspended inside its tool body
 * with controlled deferred promises, then release them in adversarial orders.
 * Nothing here relies on "JS is single-threaded" — the interleaving IS the bug.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJECT_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const PROJECT_B = 'bbbbbbbb-2222-4222-8222-222222222222';
const PROJECT_C = 'cccccccc-3333-4333-8333-333333333333';
const ALL = '__all__';
const CAP = 60;

const TASKS: Record<string, any[]> = {
  [PROJECT_A]: [{ id: 'task-a1', projectId: PROJECT_A, title: 'A task', status: 'todo' }],
  [PROJECT_B]: [
    { id: 'task-b1', projectId: PROJECT_B, title: 'B task', status: 'todo' },
    { id: 'task-b2', projectId: PROJECT_B, title: 'B task two', status: 'todo' },
  ],
  [PROJECT_C]: [{ id: 'task-c1', projectId: PROJECT_C, title: 'C task', status: 'todo' }],
};

interface Pending {
  projectId: string;
  resolve: () => void;
  reject: (e: unknown) => void;
}

/** Held calls: every `task:list` stays suspended until released by the test. */
let holdTaskLists = false;
let pending: Pending[] = [];

function rowsFor(pid: string): any[] {
  if (pid === ALL) return [...TASKS[PROJECT_A], ...TASKS[PROJECT_B], ...TASKS[PROJECT_C]];
  return [...(TASKS[pid] ?? [])];
}

const invoke = vi.fn(async (command: string, args: any) => {
  if (command === 'task:list') {
    const pid =
      typeof args?.projectId === 'string' && args.projectId ? args.projectId : ALL;
    if (!holdTaskLists) return rowsFor(pid);
    return new Promise<any>((resolve, reject) => {
      pending.push({ projectId: pid, resolve: () => resolve(rowsFor(pid)), reject });
    });
  }
  if (command === 'project:list') {
    return [
      { id: PROJECT_A, name: 'Project A', lifecycle: 'active' },
      { id: PROJECT_B, name: 'Project B', lifecycle: 'active' },
      { id: PROJECT_C, name: 'Project C', lifecycle: 'active' },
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
  getWorkingSetProject,
} from '../lib/workingSet';
import { toolExecutor } from '../lib/toolExecutor';

beforeEach(() => {
  clearWorkingSet();
  invoke.mockClear();
  holdTaskLists = false;
  pending = [];
});

/** Let every suspended call reach its tool body (and push its pending gate). */
const flush = async () => {
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
};

/** Resolve the oldest held `task:list` for a project (or the ALL listing). */
function release(projectId: string): void {
  const idx = pending.findIndex((p) => p.projectId === projectId);
  if (idx < 0) throw new Error(`no held task:list for ${projectId}`);
  const [held] = pending.splice(idx, 1);
  held.resolve();
}

/** Reject the oldest held `task:list` for a project. */
function fail(projectId: string): void {
  const idx = pending.findIndex((p) => p.projectId === projectId);
  if (idx < 0) throw new Error(`no held task:list for ${projectId}`);
  const [held] = pending.splice(idx, 1);
  held.reject(new Error('simulated tool failure'));
}

/** A chat surface declaring Project A, with A's ids already recalled. */
function beChattingInProjectA() {
  setWorkingSetProject(PROJECT_A);
  recordListing('task', [{ id: 'task-a1', label: 'A task' }], PROJECT_A);
}

function listing(toolName: string, projectId?: string) {
  return { name: toolName, args: projectId ? { projectId } : {} };
}

describe('working set — execution project stamp (B2 / D2)', () => {
  it('9. chat A → autonomous B → chat A: B ids never render under A (A survives)', async () => {
    beChattingInProjectA();
    expect(renderWorkingSet(CAP, PROJECT_A)).toContain('task-a1');

    const result = await toolExecutor.execute(listing('list_tasks', PROJECT_B) as any, {
      executionProjectId: PROJECT_B,
      isolateWorkingSet: true,
      aiSource: 'autonomous_agent',
    });
    expect(result.content).toContain('task-b1');

    const out = renderWorkingSet(CAP, PROJECT_A);
    expect(out, 'a Project-B id leaked into Project A').not.toContain('task-b1');
    expect(out).toContain('task-a1');
    expect(getWorkingSet('task').some((e) => e.id.startsWith('task-b'))).toBe(false);
  });

  it('10. chat A → bridge B → chat A: B ids never render under A', async () => {
    beChattingInProjectA();

    const result = await toolExecutor.execute(listing('list_tasks', PROJECT_B) as any, {
      aiSource: 'telegram',
      isolateWorkingSet: true,
    });
    expect(result.content).toContain('task-b1');

    const out = renderWorkingSet(CAP, PROJECT_A);
    expect(out).not.toContain('task-b1');
    expect(out).toContain('task-a1');
    expect(getWorkingSet('task').some((e) => e.id.startsWith('task-b'))).toBe(false);
  });

  it('11. chat A → autonomous B → chat B: B behavior remains correctly scoped', async () => {
    beChattingInProjectA();

    await toolExecutor.execute(listing('list_tasks', PROJECT_B) as any, {
      executionProjectId: PROJECT_B,
      isolateWorkingSet: true,
      aiSource: 'autonomous_agent',
    });

    setWorkingSetProject(PROJECT_B);
    expect(getWorkingSet('task')).toHaveLength(0);

    const listed = await toolExecutor.execute(listing('list_tasks', PROJECT_B) as any, {
      projectId: PROJECT_B,
    });
    expect(listed.content).toContain('task-b1');
    const out = renderWorkingSet(CAP, PROJECT_B);
    expect(out).toContain('task-b1');
    expect(out).not.toContain('task-a1');
  });

  it('12b. a same-project NON-chat execution still isolates (chat set untouched)', async () => {
    beChattingInProjectA();

    await toolExecutor.execute(listing('list_tasks', PROJECT_A) as any, {
      executionProjectId: PROJECT_A,
      isolateWorkingSet: true,
      aiSource: 'autonomous_agent',
    });

    const out = renderWorkingSet(CAP, PROJECT_A);
    expect(out).toContain('task-a1');
    expect(getWorkingSet('task')).toHaveLength(1);
  });

  it('13. same-project chat behavior is unchanged (records into the live set)', async () => {
    setWorkingSetProject(PROJECT_A);

    await toolExecutor.execute(listing('list_tasks', PROJECT_A) as any, {
      projectId: PROJECT_A,
    });

    const out = renderWorkingSet(CAP, PROJECT_A);
    expect(out).toContain('task-a1');
    expect(getWorkingSet('task')).toHaveLength(1);
  });
});

describe('working set — D1 async isolation under real overlap', () => {
  it('A/B→C: autonomous B and bridge C overlap, release B then C — chat A preserved', async () => {
    beChattingInProjectA();
    const chatBefore = JSON.stringify(getWorkingSet('task'));
    expect(chatBefore).toContain('task-a1');

    holdTaskLists = true;
    const b = toolExecutor.execute(listing('list_tasks', PROJECT_B) as any, {
      executionProjectId: PROJECT_B,
      isolateWorkingSet: true,
      aiSource: 'autonomous_agent',
    });
    const c = toolExecutor.execute(listing('list_tasks', PROJECT_C) as any, {
      aiSource: 'telegram',
      executionProjectId: PROJECT_C,
      isolateWorkingSet: true,
    });
    await flush();

    // BOTH are simultaneously suspended inside their tool body.
    expect(pending.filter((p) => p.projectId === PROJECT_B)).toHaveLength(1);
    expect(pending.filter((p) => p.projectId === PROJECT_C)).toHaveLength(1);

    release(PROJECT_B);
    const rb = await b;
    expect(rb.content).toContain('task-b1');

    // C was still in flight while B completed and restored.
    release(PROJECT_C);
    const rc = await c;
    expect(rc.content).toContain('task-c1');

    expect(JSON.stringify(getWorkingSet('task'))).toBe(chatBefore);
    expect(getWorkingSetProject()).toBe(PROJECT_A);
    const out = renderWorkingSet(CAP, PROJECT_A);
    expect(out).toContain('task-a1');
    expect(out).not.toContain('task-b1');
    expect(out).not.toContain('task-c1');
  });

  it('A/C→B: same overlap, release C then B — chat A preserved', async () => {
    beChattingInProjectA();
    const chatBefore = JSON.stringify(getWorkingSet('task'));

    holdTaskLists = true;
    const b = toolExecutor.execute(listing('list_tasks', PROJECT_B) as any, {
      executionProjectId: PROJECT_B,
      isolateWorkingSet: true,
      aiSource: 'autonomous_agent',
    });
    const c = toolExecutor.execute(listing('list_tasks', PROJECT_C) as any, {
      aiSource: 'telegram',
      executionProjectId: PROJECT_C,
      isolateWorkingSet: true,
    });
    await flush();
    expect(pending).toHaveLength(2);

    release(PROJECT_C);
    const rc = await c;
    expect(rc.content).toContain('task-c1');

    release(PROJECT_B);
    const rb = await b;
    expect(rb.content).toContain('task-b1');

    expect(JSON.stringify(getWorkingSet('task'))).toBe(chatBefore);
    expect(getWorkingSetProject()).toBe(PROJECT_A);
    expect(renderWorkingSet(CAP, PROJECT_A)).not.toContain('task-b1');
    expect(renderWorkingSet(CAP, PROJECT_A)).not.toContain('task-c1');
  });

  it('B. two overlapping bridge requests never cross-contaminate', async () => {
    beChattingInProjectA();
    const chatBefore = JSON.stringify(getWorkingSet('task'));

    holdTaskLists = true;
    const b1 = toolExecutor.execute(listing('list_tasks', PROJECT_B) as any, {
      aiSource: 'telegram',
      executionProjectId: PROJECT_B,
      isolateWorkingSet: true,
    });
    const b2 = toolExecutor.execute(listing('list_tasks', PROJECT_B) as any, {
      aiSource: 'telegram',
      executionProjectId: PROJECT_B,
      isolateWorkingSet: true,
    });
    await flush();
    expect(pending.filter((p) => p.projectId === PROJECT_B)).toHaveLength(2);

    // Release in reverse start order.
    release(PROJECT_B);
    release(PROJECT_B);
    const [r1, r2] = await Promise.all([b1, b2]);
    expect(r1.content).toContain('task-b1');
    expect(r2.content).toContain('task-b1');

    expect(JSON.stringify(getWorkingSet('task'))).toBe(chatBefore);
    expect(getWorkingSetProject()).toBe(PROJECT_A);
  });

  it('C. an isolated execution overlaps an ordinary chat A listing (chat records survive)', async () => {
    // A clean Project-A chat surface — the chat A listing below is the only
    // record that must survive the overlapping isolated call.
    setWorkingSetProject(PROJECT_A);
    expect(getWorkingSet('task')).toHaveLength(0);

    holdTaskLists = true;
    const isolated = toolExecutor.execute(listing('list_tasks', PROJECT_B) as any, {
      executionProjectId: PROJECT_B,
      isolateWorkingSet: true,
      aiSource: 'autonomous_agent',
    });
    const chat = toolExecutor.execute(listing('list_tasks', PROJECT_A) as any, {
      projectId: PROJECT_A,
    });
    await flush();
    expect(pending.filter((p) => p.projectId === PROJECT_B)).toHaveLength(1);
    expect(pending.filter((p) => p.projectId === PROJECT_A)).toHaveLength(1);

    release(PROJECT_A);
    const chatResult = await chat;
    expect(chatResult.content).toContain('task-a1');

    release(PROJECT_B);
    const isolatedResult = await isolated;
    expect(isolatedResult.content).toContain('task-b1');

    const out = renderWorkingSet(CAP, PROJECT_A);
    expect(out).toContain('task-a1');
    expect(out).not.toContain('task-b1');
    expect(getWorkingSet('task').every((e) => e.projectId === PROJECT_A)).toBe(true);
  });

  it('D. an isolated tool that throws leaves the chat set byte-identical', async () => {
    beChattingInProjectA();
    const chatBefore = JSON.stringify(getWorkingSet('task'));

    holdTaskLists = true;
    const b = toolExecutor.execute(listing('list_tasks', PROJECT_B) as any, {
      executionProjectId: PROJECT_B,
      isolateWorkingSet: true,
      aiSource: 'autonomous_agent',
    });
    await flush();
    expect(pending.filter((p) => p.projectId === PROJECT_B)).toHaveLength(1);

    fail(PROJECT_B);
    // The executor surfaces a thrown tool failure as an error result; the
    // isolated working set is discarded either way.
    const result = await b;
    expect(result.content).toContain('simulated tool failure');
    expect(result.metadata?.isError).toBe(true);

    expect(JSON.stringify(getWorkingSet('task'))).toBe(chatBefore);
    expect(getWorkingSetProject()).toBe(PROJECT_A);
    const out = renderWorkingSet(CAP, PROJECT_A);
    expect(out).toContain('task-a1');
    expect(out).not.toContain('task-b1');
  });

  it('E. one isolated throws while another succeeds — chat set unchanged', async () => {
    beChattingInProjectA();
    const chatBefore = JSON.stringify(getWorkingSet('task'));

    holdTaskLists = true;
    const failing = toolExecutor.execute(listing('list_tasks', PROJECT_B) as any, {
      executionProjectId: PROJECT_B,
      isolateWorkingSet: true,
      aiSource: 'autonomous_agent',
    });
    const ok = toolExecutor.execute(listing('list_tasks', PROJECT_C) as any, {
      aiSource: 'telegram',
      executionProjectId: PROJECT_C,
      isolateWorkingSet: true,
    });
    await flush();

    release(PROJECT_C);
    const okResult = await ok;
    expect(okResult.content).toContain('task-c1');

    fail(PROJECT_B);
    const failed = await failing;
    expect(failed.content).toContain('simulated tool failure');
    expect(failed.metadata?.isError).toBe(true);

    expect(JSON.stringify(getWorkingSet('task'))).toBe(chatBefore);
    expect(getWorkingSetProject()).toBe(PROJECT_A);
    expect(renderWorkingSet(CAP, PROJECT_A)).not.toContain('task-c1');
  });
});

describe('working set — D2 cross-project chat listing', () => {
  it('1. chat A → list_tasks { projectId: B }: B ids never render under A', async () => {
    beChattingInProjectA();

    await toolExecutor.execute(listing('list_tasks', PROJECT_B) as any, {
      projectId: PROJECT_A,
    });

    const out = renderWorkingSet(CAP, PROJECT_A);
    expect(out, 'a Project-B id was stamped with the ambient chat project').not.toContain(
      'task-b1'
    );
    expect(out).toContain('task-a1');
  });

  it('2. chat A → trusted named Project B target: B ids not stamped A', async () => {
    beChattingInProjectA();

    // The turn NAMED Project B (resolved before inference); the call also
    // carries B. C's ambient route is still A.
    await toolExecutor.execute(listing('list_tasks', PROJECT_B) as any, {
      projectId: PROJECT_A,
      namedProjectId: PROJECT_B,
    });

    const out = renderWorkingSet(CAP, PROJECT_A);
    expect(out).not.toContain('task-b1');
    expect(out).toContain('task-a1');
  });

  it('3. chat A → list B → switch to B: nothing is mis-stamped A (discarded or B)', async () => {
    beChattingInProjectA();

    await toolExecutor.execute(listing('list_tasks', PROJECT_B) as any, {
      projectId: PROJECT_A,
    });

    // B ids must not be recalled under A.
    expect(renderWorkingSet(CAP, PROJECT_A)).not.toContain('task-b1');

    // Navigating to B clears the set; it must never render B while A is active.
    setWorkingSetProject(PROJECT_B);
    expect(getWorkingSet('task')).toHaveLength(0);
  });

  it('4. chat A → same-project list A: A ids still render normally', async () => {
    setWorkingSetProject(PROJECT_A);

    await toolExecutor.execute(listing('list_tasks', PROJECT_A) as any, {
      projectId: PROJECT_A,
    });

    const out = renderWorkingSet(CAP, PROJECT_A);
    expect(out).toContain('task-a1');
    expect(getWorkingSet('task')).toHaveLength(1);
  });

  it('5. explicit executionProjectId B + context A: B wins for the working-set scope', async () => {
    beChattingInProjectA();
    const chatBefore = JSON.stringify(getWorkingSet('task'));

    await toolExecutor.execute(listing('list_tasks', PROJECT_B) as any, {
      projectId: PROJECT_A,
      executionProjectId: PROJECT_B,
    });

    expect(JSON.stringify(getWorkingSet('task'))).toBe(chatBefore);
    expect(getWorkingSetProject()).toBe(PROJECT_A);
    expect(renderWorkingSet(CAP, PROJECT_A)).not.toContain('task-b1');
  });

  it('6. a mixed/global list result is not attributed to A (fails closed)', async () => {
    beChattingInProjectA();

    // A projectless `list_tasks` returns rows from every project. The rows carry
    // their own canonical ownership, so the batch is NOT stamped A.
    const result = await toolExecutor.execute(listing('list_tasks') as any, {
      projectId: PROJECT_A,
    });
    expect(result.content).toContain('task-b1');
    expect(result.content).toContain('task-a1');

    const out = renderWorkingSet(CAP, PROJECT_A);
    expect(out, 'a foreign id was attributed to the ambient chat project').not.toContain(
      'task-b1'
    );
    // Fail closed: the mixed set is dropped whole rather than partially rendered.
    expect(out).toBe('');
    expect(getWorkingSet('task')).toHaveLength(0);
  });

  it('7. a projectless bridge call does not inherit the chat project', async () => {
    beChattingInProjectA();
    const chatBefore = JSON.stringify(getWorkingSet('task'));

    holdTaskLists = true;
    const bridge = toolExecutor.execute(listing('list_tasks') as any, {
      aiSource: 'telegram',
      isolateWorkingSet: true,
    });
    await flush();
    expect(pending.filter((p) => p.projectId === ALL)).toHaveLength(1);
    release(ALL);
    const result = await bridge;
    expect(result.content).toContain('task-b1');

    expect(JSON.stringify(getWorkingSet('task'))).toBe(chatBefore);
    expect(getWorkingSetProject()).toBe(PROJECT_A);
    expect(renderWorkingSet(CAP, PROJECT_A)).not.toContain('task-b1');
  });

  it('8. autonomous B does not enter the chat A set', async () => {
    beChattingInProjectA();

    await toolExecutor.execute(listing('list_tasks', PROJECT_B) as any, {
      executionProjectId: PROJECT_B,
      isolateWorkingSet: true,
      aiSource: 'autonomous_agent',
    });

    expect(getWorkingSet('task').some((e) => e.id.startsWith('task-b'))).toBe(false);
    expect(getWorkingSet('task').every((e) => e.projectId === PROJECT_A)).toBe(true);
  });
});
