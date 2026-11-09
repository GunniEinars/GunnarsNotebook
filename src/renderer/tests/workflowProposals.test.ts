/**
 * Stage 3 — the proposal-set tools, driven through the REAL `toolExecutor.execute`.
 *
 * A proposal set is conversational state, never canonical truth: `propose_*`
 * creates no row, and `apply_workflow_proposals` creates exactly the resolved
 * subset through the same create path every other write uses. These tests use the
 * production shapes (the app_state owner, the real create command, the real
 * lifecycle gate) rather than a copied implementation.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { clearWorkingSet } from '../lib/workingSet';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const OTHER = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';

let appState: Record<string, string> = {};
let rfis: any[] = [];
let createCalls: any[] = [];
let lifecycle = 'active';
let failSubject: string | null = null;

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'appState:get':
      return appState[args?.key] ?? null;
    case 'appState:set':
      appState[args.key] = args.value;
      return undefined;
    case 'project:list':
      return [
        { id: PROJECT, name: 'Menningarhúsið', lifecycle, status: 'active' },
        { id: OTHER, name: 'Annað', lifecycle: 'active', status: 'active' },
      ];
    case 'project:get': {
      const id = typeof args === 'string' ? args : args?.id;
      return { id, name: 'Menningarhúsið', lifecycle, status: 'active' };
    }
    case 'rfi:list':
      return [...rfis];
    case 'rfi:create': {
      createCalls.push(args);
      if (failSubject && args.subject === failSubject) throw new Error('backend refused');
      const row = { id: `rfi-${rfis.length + 1}`, ...args };
      rfis.push(row);
      return row;
    }
    case 'risk:list':
      return [];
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
  rfis = [];
  createCalls = [];
  lifecycle = 'active';
  failSubject = null;
  clearWorkingSet();
  invoke.mockClear();
});

const run = async (name: string, args: Record<string, unknown>, context: any) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  return toolExecutor.execute({ name, args } as any, {
    mutationAuthority: testAuthority([
      'apply_workflow_proposals',
      'create_task',
      'create_rfi',
      'create_risk',
      'create_deliverable',
      'create_submittal',
      'create_transmittal',
      'create_change_order',
    ]),
    ...(context ?? {}),
  });
};

const ctx = (overrides: Record<string, unknown> = {}) => ({
  sessionId: 'conv-stage3',
  projectId: PROJECT,
  turnId: 'turn_1',
  rawUserMessage: 'suggest some RFIs',
  ...overrides,
});

async function proposeRfis(items: Array<{ subject: string }>, message = 'suggest some RFIs') {
  return run('propose_canonical_records', { register: 'rfi', objective: 'V02', items }, ctx({ rawUserMessage: message }));
}

function storedWorkflow(): any {
  const raw = appState['assistant_focus_v1:conv-stage3'];
  return raw ? JSON.parse(raw).workflow : null;
}

describe('Stage 3 — propose_canonical_records', () => {
  it('records a proposal set with application-owned ids and creates NO canonical row', async () => {
    const res = await proposeRfis([
      { subject: 'Confirm wall penetration dimensions' },
      { subject: 'Clarify fire stopping detail' },
      { subject: 'Confirm lift pit reinforcement' },
    ]);
    expect(rfis).toHaveLength(0);
    expect(createCalls).toHaveLength(0);
    expect(res.metadata?.workflowReferent?.setId).toBe('P1');
    expect(res.content).toContain('NOTHING was created');

    const workflow = storedWorkflow();
    expect(workflow.proposalSets[0].items.map((i: any) => i.itemId)).toEqual(['P1.1', 'P1.2', 'P1.3']);
  });

  it('refuses an unsupported register', async () => {
    const res = await run('propose_canonical_records', { register: 'unicorn', items: [{ title: 'x' }] }, ctx());
    expect(res.metadata?.notApplied).toBe(true);
    expect(rfis).toHaveLength(0);
  });
});

describe('Stage 3 — apply_workflow_proposals', () => {
  beforeEach(async () => {
    await proposeRfis([
      { subject: 'Confirm wall penetration dimensions' },
      { subject: 'Clarify fire stopping detail' },
      { subject: 'Confirm lift pit reinforcement' },
    ]);
  });

  it('creates exactly the app-resolved subset and records the mapping', async () => {
    const res = await run(
      'apply_workflow_proposals',
      { setId: 'P1', itemIds: ['P1.1', 'P1.2'] },
      ctx({ workflowSelection: { setId: 'P1', itemIds: ['P1.1', 'P1.2'] } })
    );
    expect(rfis).toHaveLength(2);
    expect(rfis.map((r) => r.subject)).toEqual([
      'Confirm wall penetration dimensions',
      'Clarify fire stopping detail',
    ]);
    expect(res.content).toMatch(/Created 2 rfi/);
    const workflow = storedWorkflow();
    expect(workflow.proposalSets[0].items[0].state).toBe('applied');
    expect(workflow.proposalSets[0].items[0].appliedRef?.id).toBe('rfi-1');
    expect(workflow.proposalSets[0].items[2].state).toBe('proposed');
  });

  it('the app-resolved selection is authoritative over a widened model selection', async () => {
    // The model tries to create all three; the app resolved the first two.
    const res = await run(
      'apply_workflow_proposals',
      { setId: 'P1', itemIds: ['P1.1', 'P1.2', 'P1.3'] },
      ctx({ workflowSelection: { setId: 'P1', itemIds: ['P1.1', 'P1.2'] } })
    );
    expect(rfis).toHaveLength(2);
    expect(res.content).toMatch(/Created 2 rfi/);
  });

  it('is idempotent — a repeated apply does not duplicate', async () => {
    await run('apply_workflow_proposals', { setId: 'P1', itemIds: ['P1.1', 'P1.2'] }, ctx({ workflowSelection: { setId: 'P1', itemIds: ['P1.1', 'P1.2'] } }));
    const second = await run('apply_workflow_proposals', { setId: 'P1', itemIds: ['P1.1', 'P1.2'] }, ctx({ workflowSelection: { setId: 'P1', itemIds: ['P1.1', 'P1.2'] } }));
    expect(rfis).toHaveLength(2);
    expect(second.content).toMatch(/already been applied|already been created/i);
  });

  it('refuses a model-invented item id', async () => {
    const res = await run('apply_workflow_proposals', { setId: 'P1', itemIds: ['made_up_9'] }, ctx());
    expect(res.metadata?.notApplied).toBe(true);
    expect(rfis).toHaveLength(0);
  });

  it('refuses a model-invented set id', async () => {
    const res = await run('apply_workflow_proposals', { setId: 'P999', itemIds: ['P1.1'] }, ctx());
    expect(res.metadata?.notApplied).toBe(true);
    expect(rfis).toHaveLength(0);
  });

  it('never creates a Project-A proposal while Project B is active', async () => {
    const res = await run(
      'apply_workflow_proposals',
      { setId: 'P1', itemIds: ['P1.1'] },
      ctx({ projectId: OTHER, workflowSelection: { setId: 'P1', itemIds: ['P1.1'] } })
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(rfis).toHaveLength(0);
  });

  it('refuses to create when the project is frozen (fresh lifecycle check)', async () => {
    lifecycle = 'frozen';
    const res = await run(
      'apply_workflow_proposals',
      { setId: 'P1', itemIds: ['P1.1', 'P1.2'] },
      ctx({ workflowSelection: { setId: 'P1', itemIds: ['P1.1', 'P1.2'] } })
    );
    expect(rfis).toHaveLength(0);
    expect(res.content).toMatch(/Nothing was changed|frozen|Frozen/i);
  });

  it('reports a partial failure honestly and does not retry the failed item', async () => {
    failSubject = 'Clarify fire stopping detail';
    const res = await run(
      'apply_workflow_proposals',
      { setId: 'P1', itemIds: ['P1.1', 'P1.2', 'P1.3'] },
      ctx({ workflowSelection: { setId: 'P1', itemIds: ['P1.1', 'P1.2', 'P1.3'] } })
    );
    expect(rfis.map((r) => r.subject)).toEqual([
      'Confirm wall penetration dimensions',
      'Confirm lift pit reinforcement',
    ]);
    expect(res.content).toMatch(/Created 2 rfi/);
    expect(res.content).toMatch(/1 could not be created/);
    const workflow = storedWorkflow();
    expect(workflow.proposalSets[0].items[1].state).toBe('proposed');
    expect(workflow.proposalSets[0].items[1].failReason).toBeTruthy();
  });

  it('marks nothing applied on a preview', async () => {
    const res = await run('apply_workflow_proposals', { setId: 'P1', itemIds: ['P1.1'], preview: true }, ctx());
    expect(res.metadata?.notApplied).toBe(true);
    expect(rfis).toHaveLength(0);
  });
});
