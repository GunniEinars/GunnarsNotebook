/**
 * Batch task creation, driven through the REAL `toolExecutor.execute`.
 *
 * Two entry points share one persistence path:
 *   • `create_tasks` — the user named the tasks in their own message;
 *   • `apply_workflow_proposals` — the user approved a reviewed TASK plan.
 *
 * The mock below is a faithful STAND-IN for the native transaction (stable
 * batch id, all-or-nothing on a refusal, replay returns the rows it created).
 * The real atomicity/idempotency is proved in Rust
 * (`commands::entities::task_create_batch_tests`); these tests prove the
 * application contract above it: validation, per-item truth, the plan, and the
 * "Nothing was changed" sentence when nothing was.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { clearWorkingSet } from '../lib/workingSet';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const OTHER = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';

let appState: Record<string, string> = {};
let tasks: any[] = [];
let contacts: any[] = [];
let lifecycle = 'active';
let batchCalls: any[] = [];
let opCalls: any[] = [];

const LIST = `Atlas, create these eight project tasks:
1. Survey the north quay — owner Anna Jónsdóttir, due 2026-12-01, priority high
2. Ground investigation — owner Jón Jónsson, due 2026-12-08, priority high
3. Piling design — owner Anna Jónsdóttir, due 2026-12-15, priority medium
4. Tender documents — owner Jón Jónsson, due 2026-12-20, priority medium
5. Tender issue — owner Anna Jónsdóttir, due 2027-01-10, priority high
6. Bid evaluation — owner Jón Jónsson, due 2027-01-24, priority medium
7. Award recommendation — owner Anna Jónsdóttir, due 2027-02-01, priority high
8. Contract signing — owner Jón Jónsson, due 2027-02-10, priority high`;

const TASK_ROWS = [
  { title: 'Survey the north quay', assignee: 'Anna Jónsdóttir', dueDate: '2026-12-01', priority: 'high' },
  { title: 'Ground investigation', assignee: 'Jón Jónsson', dueDate: '2026-12-08', priority: 'high' },
  { title: 'Piling design', assignee: 'Anna Jónsdóttir', dueDate: '2026-12-15', priority: 'medium' },
  { title: 'Tender documents', assignee: 'Jón Jónsson', dueDate: '2026-12-20', priority: 'medium' },
  { title: 'Tender issue', assignee: 'Anna Jónsdóttir', dueDate: '2027-01-10', priority: 'high' },
  { title: 'Bid evaluation', assignee: 'Jón Jónsson', dueDate: '2027-01-24', priority: 'medium' },
  { title: 'Award recommendation', assignee: 'Anna Jónsdóttir', dueDate: '2027-02-01', priority: 'high' },
  { title: 'Contract signing', assignee: 'Jón Jónsson', dueDate: '2027-02-10', priority: 'high' },
];

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'appState:get':
      return appState[args?.key] ?? null;
    case 'appState:set':
      appState[args.key] = args.value;
      return undefined;
    case 'project:list':
      return [
        { id: PROJECT, name: 'North Harbor', lifecycle, status: 'active' },
        { id: OTHER, name: 'Other project', lifecycle: 'active', status: 'active' },
      ];
    case 'project:get': {
      const id = typeof args === 'string' ? args : args?.id;
      return { id, name: 'North Harbor', lifecycle, status: 'active' };
    }
    case 'task:list':
      return tasks.filter((t) => t.projectId === (args?.projectId ?? PROJECT));
    case 'contact:list':
      return contacts;
    case 'task:createBatch': {
      batchCalls.push(args);
      const existing = tasks.filter((t) => t.metadata?.batchId === args.batchId);
      if (existing.length > 0) {
        if (existing.length !== args.tasks.length) throw new Error('partial batch state');
        return { batchId: args.batchId, created: [], existing, replayed: true };
      }
      const created = args.tasks.map((task: any, index: number) => {
        const due = typeof task.dueDate === 'string' ? task.dueDate : undefined;
        if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) throw new Error('invalid date');
        return {
          id: `task-${tasks.length + index + 1}`,
          projectId: args.projectId,
          status: task.status ?? 'todo',
          ...task,
          metadata: { batchId: args.batchId, batchIndex: index },
        };
      });
      tasks.push(...created);
      return { batchId: args.batchId, created, existing: [], replayed: false };
    }
    case 'ai:opLogAppend':
      opCalls.push(args);
      return undefined;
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
  appState = {};
  tasks = [];
  contacts = [
    { name: 'Anna Jónsdóttir' },
    { name: 'Jón Jónsson' },
    { name: 'Jónína Sveinsdóttir' },
  ];
  lifecycle = 'active';
  batchCalls = [];
  opCalls = [];
  clearWorkingSet();
  invoke.mockClear();
});

const run = async (name: string, args: Record<string, unknown>, context: any = {}) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  return toolExecutor.execute({ name, args } as any, {
    mutationAuthority: testAuthority(['create_tasks', 'apply_workflow_proposals'], PROJECT),
    sessionId: 'conv-batch',
    projectId: PROJECT,
    turnId: 'turn-batch-1',
    ...context,
  });
};

const direct = (rawTasks: unknown[], message = LIST) =>
  run('create_tasks', { projectId: PROJECT, tasks: rawTasks }, { rawUserMessage: message });

async function proposePlan(items: unknown[]) {
  return run(
    'propose_canonical_records',
    { register: 'task', objective: 'North Harbor task plan', items },
    { rawUserMessage: 'Review these requirements and prepare a project task plan.' }
  );
}

function storedWorkflow(): any {
  const raw = appState['assistant_focus_v1:conv-batch'];
  return raw ? JSON.parse(raw).workflow : null;
}

describe('create_tasks — a fully named batch', () => {
  it('creates all eight in ONE native batch with the exact owner/date/priority', async () => {
    const res = await direct(TASK_ROWS);
    expect(batchCalls).toHaveLength(1);
    expect(tasks).toHaveLength(8);
    expect(tasks.map((t) => t.title)).toEqual(TASK_ROWS.map((t) => t.title));
    expect(tasks[0].assignee).toBe('Anna Jónsdóttir');
    const due = new Date(tasks[0].dueDate);
    expect([due.getFullYear(), due.getMonth() + 1, due.getDate()]).toEqual([2026, 12, 1]);
    expect(tasks[0].priority).toBe('high');
    expect(res.metadata?.taskBatch?.createdCount).toBe(8);
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(res.content).toMatch(/Created 8 tasks/);
    // One operation-log row per created task, each with a delete-undo.
    expect(opCalls).toHaveLength(8);
    expect(opCalls.every((op) => JSON.parse(op.undoData).entityType === 'task')).toBe(true);
    expect(opCalls.every((op) => JSON.parse(op.undoData).undoAction === 'delete')).toBe(true);
    // Undo is scoped to the created rows: one distinct entityId per task, and
    // those ids are the rows the database returned.
    const loggedIds = opCalls.map((op) => op.entityId).sort();
    expect(new Set(loggedIds).size).toBe(8);
    expect(loggedIds).toEqual(tasks.map((t) => t.id).sort());
  });

  it('replaying the same batch creates nothing and says so', async () => {
    await direct(TASK_ROWS);
    const before = tasks.length;
    const replay = await direct(TASK_ROWS);
    expect(tasks).toHaveLength(before);
    expect(replay.metadata?.notApplied).toBe(true);
    expect(replay.content).toMatch(/No new tasks were created/i);
    expect(replay.content).toMatch(/already existed/i);
  });

  it('blocks a title the user did not name and creates only the rest', async () => {
    const res = await direct([
      { title: 'Survey the north quay', assignee: 'Anna Jónsdóttir', dueDate: '2026-12-01' },
      { title: 'Buy a yacht' },
    ]);
    expect(tasks.map((t) => t.title)).toEqual(['Survey the north quay']);
    expect(res.metadata?.taskBatch?.blockedCount).toBe(1);
    expect(res.content).toContain('Buy a yacht');
    expect(res.content).toMatch(/not in your request/i);
  });

  it('never persists an impossible date', async () => {
    const res = await direct(
      [
        { title: 'Survey the north quay' },
        { title: 'Ground investigation', dueDate: '2026-02-31' },
      ],
      'Atlas, create these two project tasks:\n1. Survey the north quay\n2. Ground investigation, due 2026-02-31'
    );
    expect(tasks).toHaveLength(1);
    expect(tasks[0].title).toBe('Survey the north quay');
    expect(res.metadata?.taskBatch?.blockedCount).toBe(1);
    expect(res.content).toMatch(/not a real calendar day/i);
  });

  it('blocks an ambiguous owner before persistence', async () => {
    const res = await direct(
      [
        { title: 'Survey the north quay', assignee: 'Jón' },
        { title: 'Ground investigation', assignee: 'Anna Jónsdóttir', dueDate: '2026-12-08' },
      ],
      'Atlas, create these two project tasks:\n1. Survey the north quay — owner Jón\n2. Ground investigation — owner Anna Jónsdóttir, due 2026-12-08'
    );
    expect(tasks.map((t) => t.title)).toEqual(['Ground investigation']);
    expect(res.metadata?.taskBatch?.blockedCount).toBe(1);
    expect(res.content).toMatch(/Jón Jónsson/);
    expect(res.content).toMatch(/Jónína Sveinsdóttir/);
  });

  it('refuses the whole batch on a Frozen project', async () => {
    lifecycle = 'frozen';
    const res = await direct(TASK_ROWS);
    expect(tasks).toHaveLength(0);
    expect(batchCalls).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/frozen/i);
  });

  it('a changed field is a NEW batch, never a silent replay of the old rows', async () => {
    await direct([
      { title: 'Survey the north quay', assignee: 'Anna Jónsdóttir', dueDate: '2026-12-01' },
      { title: 'Ground investigation', assignee: 'Jón Jónsson', dueDate: '2026-12-08' },
    ]);
    const before = tasks.length;

    const changed = await direct(
      [
        { title: 'Survey the north quay', assignee: 'Anna Jónsdóttir', dueDate: '2026-12-02' },
        { title: 'Ground investigation', assignee: 'Jón Jónsson', dueDate: '2026-12-08' },
      ],
      'Create these two tasks:\n1. Survey the north quay — owner Anna Jónsdóttir, due 2026-12-02\n2. Ground investigation — owner Jón Jónsson, due 2026-12-08'
    );

    // The re-dated task is a genuinely different task; the unchanged sibling is
    // skipped as an existing row. Nothing inherited the earlier batch's result.
    expect(tasks).toHaveLength(before + 1);
    expect(
      tasks.some(
        (t) =>
          t.title === 'Survey the north quay' &&
          new Date(t.dueDate).getDate() === 2 &&
          new Date(t.dueDate).getMonth() + 1 === 12
      )
    ).toBe(true);
    expect(changed.metadata?.taskBatch?.createdCount).toBe(1);
    expect(changed.metadata?.taskBatch?.existingCount).toBe(1);
  });

  it('skips an existing row instead of duplicating it', async () => {
    tasks.push({
      id: 'existing-1',
      projectId: PROJECT,
      title: 'Survey the north quay',
      assignee: 'Anna Jónsdóttir',
      dueDate: '2026-12-01',
      status: 'todo',
    });
    const res = await direct([
      { title: 'Survey the north quay', assignee: 'Anna Jónsdóttir', dueDate: '2026-12-01' },
      { title: 'Ground investigation', assignee: 'Jón Jónsson', dueDate: '2026-12-08' },
    ]);
    expect(tasks).toHaveLength(2);
    expect(tasks[1].title).toBe('Ground investigation');
    expect(res.metadata?.taskBatch?.existingCount).toBe(1);
    expect(res.metadata?.taskBatch?.createdCount).toBe(1);
  });
});

describe('the reviewable plan and its approved batch', () => {
  it('proposes eight tasks with owner/date/priority and creates NOTHING', async () => {
    const res = await proposePlan(TASK_ROWS);
    expect(tasks).toHaveLength(0);
    expect(batchCalls).toHaveLength(0);
    expect(res.content).toMatch(/Proposed 8 new tasks for "North Harbor"/);
    expect(res.content).toMatch(/NOTHING was created or changed yet/);
    expect(res.content).toMatch(/owner Anna Jónsdóttir/);
    expect(res.content).toMatch(/due 01\.12\.2026/);
    expect(res.content).toMatch(/priority high/);
    const workflow = storedWorkflow();
    expect(workflow.proposalSets[0].kind).toBe('task');
    expect(workflow.proposalSets[0].items).toHaveLength(8);
  });

  it('applies the approved plan exactly once, then reports the replay truthfully', async () => {
    await proposePlan(TASK_ROWS);
    const ids = storedWorkflow().proposalSets[0].items.map((i: any) => i.itemId);
    const first = await run(
      'apply_workflow_proposals',
      { setId: 'P1', itemIds: ids },
      { workflowSelection: { setId: 'P1', itemIds: ids } }
    );
    expect(tasks).toHaveLength(8);
    expect(first.content).toMatch(/Created 8 tasks/);
    expect(first.metadata?.taskBatch?.createdCount).toBe(8);
    expect(storedWorkflow().proposalSets[0].items.every((i: any) => i.state === 'applied')).toBe(true);

    const replay = await run(
      'apply_workflow_proposals',
      { setId: 'P1', itemIds: ids },
      { workflowSelection: { setId: 'P1', itemIds: ids } }
    );
    expect(tasks).toHaveLength(8);
    expect(replay.metadata?.notApplied).toBe(true);
    expect(replay.content).toMatch(/already been applied|already been created/i);
  });

  it('a dismissed proposal creates ZERO tasks', async () => {
    await proposePlan(TASK_ROWS.slice(0, 3));
    const items = storedWorkflow().proposalSets[0].items;
    // Dismiss all three through the real continuity owner.
    const { dismissProposalItem } = await import('../lib/atlasRuntime/workflowContinuity');
    let workflow = storedWorkflow();
    for (let i = 0; i < 3; i += 1) workflow = dismissProposalItem(workflow, 'P1', i);
    appState['assistant_focus_v1:conv-batch'] = JSON.stringify({
      ...JSON.parse(appState['assistant_focus_v1:conv-batch']),
      workflow,
    });
    const res = await run(
      'apply_workflow_proposals',
      { setId: 'P1', itemIds: items.map((i: any) => i.itemId) },
      { workflowSelection: { setId: 'P1', itemIds: items.map((i: any) => i.itemId) } }
    );
    expect(tasks).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/dismissed/i);
  });

  it('flags ambiguous owners and impossible dates in the plan, and blocks them on apply', async () => {
    const plan = await proposePlan([
      { title: 'Survey the north quay', assignee: 'Anna Jónsdóttir', dueDate: '2026-12-01' },
      { title: 'Piling design', assignee: 'Jón', dueDate: '2026-12-15' },
      { title: 'Tender issue', dueDate: '2026-02-31' },
    ]);
    expect(plan.content).toMatch(/⚠/);
    expect(plan.content).toMatch(/more than one contact/i);
    expect(plan.content).toMatch(/not a real calendar day/i);
    // The impossible day is shown VERBATIM, never rolled forward by a Date
    // constructor ("2026-02-31" must not render as 03.03.2026).
    expect(plan.content).toContain('2026-02-31');
    expect(plan.content).not.toContain('03.03.2026');

    const ids = storedWorkflow().proposalSets[0].items.map((i: any) => i.itemId);
    const applied = await run(
      'apply_workflow_proposals',
      { setId: 'P1', itemIds: ids },
      { workflowSelection: { setId: 'P1', itemIds: ids } }
    );
    expect(tasks.map((t) => t.title)).toEqual(['Survey the north quay']);
    expect(applied.metadata?.taskBatch?.blockedCount).toBe(2);
    expect(applied.content).toMatch(/1 could not be created|2 could not be created/);
    const failed = storedWorkflow().proposalSets[0].items.filter((i: any) => i.state !== 'applied');
    expect(failed).toHaveLength(2);
    expect(failed.every((i: any) => typeof i.failReason === 'string')).toBe(true);
  });

  it('refuses a model-invented item id', async () => {
    await proposePlan(TASK_ROWS.slice(0, 2));
    const res = await run(
      'apply_workflow_proposals',
      { setId: 'P1', itemIds: ['made_up_9'] },
      { workflowSelection: { setId: 'P1', itemIds: ['made_up_9'] } }
    );
    expect(tasks).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('never applies a Project-A plan while Project B is active', async () => {
    await proposePlan(TASK_ROWS.slice(0, 2));
    const ids = storedWorkflow().proposalSets[0].items.map((i: any) => i.itemId);
    const res = await run(
      'apply_workflow_proposals',
      { setId: 'P1', itemIds: ids },
      { projectId: OTHER, workflowSelection: { setId: 'P1', itemIds: ids } }
    );
    expect(tasks).toHaveLength(0);
    expect(res.metadata?.notApplied).toBe(true);
  });
});
