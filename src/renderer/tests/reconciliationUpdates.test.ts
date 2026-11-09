/**
 * Notebook-to-project reconciliation — EXISTING-record updates.
 *
 * The owner's instruction is not only "add what the documents add": it also
 * means "fix the rows that are now wrong". The create-only proposal narrated
 * those changes and then forgot them. This drives the REAL `toolExecutor`:
 *
 *   propose_canonical_records (updates[] + evidence) → review, ZERO writes
 *   apply_workflow_proposals (one bounded grant per update) → update_task
 *   → persisted row read back and verified
 *
 * The safety rules that must survive: an ambiguous/unknown target, a conflicting
 * source, a missing source, or "the document says it is done" never become an
 * applied write.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  resolveTaskUpdateProposal,
  verifyTaskUpdateApplied,
  isTaskUpdateStale,
} from '../lib/atlasRuntime/reconciliationUpdates';
import { buildProposalApplyGrants } from '../lib/atlasRuntime/proposalApplyAuthority';
import { createChatMutationAuthority } from '../lib/atlasRuntime/mutationAuthority';
import { clearWorkingSet } from '../lib/workingSet';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const TASK_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const TASK_B = 'bbbbbbbb-1111-4111-8111-111111111111';
const DOC = 'doc-honnunarfundur-006';

describe('existing-task update proposal — pure rules', () => {
  const task = {
    id: TASK_A,
    projectId: PROJECT,
    title: 'Steypa í kjallara',
    status: 'todo',
    priority: 'medium',
    assignee: 'Anna Jónsdóttir',
    dueDate: Date.parse('2026-12-01T00:00:00Z'),
    updatedAt: 1000,
  };
  const tasks = [task, { ...task, id: TASK_B, title: 'Burðarveggur' }];
  const authoritative = [
    { documentId: DOC, documentName: 'Hönnunarfundur 006', excerpt: 'Nýr skiladagur er 15. desember.', sourceClass: 'authoritative' },
  ];

  it('resolves the exact existing row and captures the original value', () => {
    const r = resolveTaskUpdateProposal(
      { targetId: TASK_A, changes: { dueDate: '2026-12-15' }, evidence: authoritative },
      { tasks, contacts: [{ name: 'Anna Jónsdóttir' }], projectId: PROJECT }
    );
    expect(r.ok).toBe(true);
    expect(r.targetId).toBe(TASK_A);
    expect(r.payload.dueDate).toBe('2026-12-15');
    expect(r.currentValues.dueDate).toBe(task.dueDate);
    expect(r.baseUpdatedAt).toBe(1000);
  });

  it('resolves by exact title, never by a guess', () => {
    const r = resolveTaskUpdateProposal(
      { targetName: 'Burðarveggur', changes: { priority: 'high' }, evidence: authoritative },
      { tasks, projectId: PROJECT }
    );
    expect(r.ok).toBe(true);
    expect(r.targetId).toBe(TASK_B);
  });

  it('refuses an unknown row and an ambiguous title', () => {
    const unknown = resolveTaskUpdateProposal(
      { targetName: 'Does not exist', changes: { priority: 'high' }, evidence: authoritative },
      { tasks }
    );
    expect(unknown.ok).toBe(false);
    expect(unknown.problems.join(' ')).toContain('No task matches');

    const ambiguous = resolveTaskUpdateProposal(
      { targetName: 'Steypa', changes: { priority: 'high' }, evidence: authoritative },
      { tasks: [task, { ...task, id: 'other', title: 'Steypa í kjallara 2' }] }
    );
    expect(ambiguous.ok).toBe(false);
    expect(ambiguous.problems.join(' ')).toMatch(/more than one|ambiguous/i);
  });

  it('refuses a field the workflow must not write', () => {
    const r = resolveTaskUpdateProposal(
      { targetId: TASK_A, changes: { projectId: 'other-project' }, evidence: authoritative },
      { tasks }
    );
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toContain('not a task field');
  });

  it('a document describing completion is NOT permission to mark done', () => {
    const r = resolveTaskUpdateProposal(
      { targetId: TASK_A, changes: { status: 'done' }, evidence: authoritative },
      { tasks }
    );
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toContain('document statement');
  });

  it('a non-terminal status still needs authoritative evidence', () => {
    const unverified = [
      { documentId: DOC, excerpt: 'Vinnan er hafin.', sourceClass: 'unverified' as const },
    ];
    const r = resolveTaskUpdateProposal(
      { targetId: TASK_A, changes: { status: 'in-progress' }, evidence: unverified },
      { tasks }
    );
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toContain('authoritative');
  });

  it('conflicting sources are shown, never chosen', () => {
    const r = resolveTaskUpdateProposal(
      {
        targetId: TASK_A,
        changes: { dueDate: '2026-12-15' },
        evidence: [
          ...authoritative,
          { documentId: 'doc-2', excerpt: 'Skiladagur er 20. desember.', sourceClass: 'conflicting' },
        ],
      },
      { tasks }
    );
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toContain('conflict');
  });

  it('an update with no source is refused', () => {
    const r = resolveTaskUpdateProposal(
      { targetId: TASK_A, changes: { priority: 'high' }, evidence: [] },
      { tasks }
    );
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toContain('no source');
  });

  it('an ambiguous owner is refused, not assigned', () => {
    const r = resolveTaskUpdateProposal(
      { targetId: TASK_A, changes: { assignee: 'Jón Jónsson' }, evidence: authoritative },
      // Two distinct contact RECORDS with the same name: the app cannot tell
      // which person is meant, so the owner is ambiguous.
      { tasks, contacts: [{ name: 'Jón Jónsson' }, { name: 'Jón Jónsson' }] }
    );
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toContain('ambiguous');
  });

  it('read-back verifies every requested field', () => {
    const payload = { dueDate: '2026-12-15', priority: 'high' };
    expect(
      verifyTaskUpdateApplied(payload, {
        dueDate: Date.parse('2026-12-15T00:00:00Z'),
        priority: 'high',
      }).ok
    ).toBe(true);
    expect(
      verifyTaskUpdateApplied(payload, {
        dueDate: Date.parse('2026-12-01T00:00:00Z'),
        priority: 'high',
      }).mismatches
    ).toContain('dueDate');
  });

  it('a row edited after the plan is stale and must be re-reviewed', () => {
    expect(isTaskUpdateStale(1000, { updatedAt: 1000 })).toBe(false);
    expect(isTaskUpdateStale(1000, { updatedAt: 2000 })).toBe(true);
  });

  it('the apply grants cover the coordinator plus exactly each reviewed update', () => {
    const grants = buildProposalApplyGrants(
      {
        setId: 'P1',
        kind: 'task',
        items: [
          { itemId: 'P1.1', kind: 'task', title: 'New', payload: { title: 'New' }, state: 'proposed' },
          {
            itemId: 'P1.2',
            kind: 'task',
            title: 'Steypa í kjallara',
            payload: { dueDate: '2026-12-15' },
            state: 'proposed',
            action: 'update',
            targetId: TASK_A,
            reviewProblems: [],
          },
          {
            itemId: 'P1.3',
            kind: 'task',
            title: 'Blocked update',
            payload: { dueDate: '2026-12-20' },
            state: 'proposed',
            action: 'update',
            targetId: TASK_B,
            reviewProblems: ['no evidence'],
          },
        ],
      },
      ['P1.1', 'P1.2', 'P1.3'],
      { clause: 'apply', instruction: 'apply', start: 0, end: 5 }
    );
    expect(grants).toHaveLength(2);
    expect(grants[0].cardinality).toBe('batch');
    expect(grants[1]).toMatchObject({
      operation: 'update',
      exactTargetId: TASK_A,
      allowedFields: ['dueDate'],
      cardinality: 'single',
    });
    // A blocked update gets NO authority.
    expect(grants.some((g) => g.exactTargetId === TASK_B)).toBe(false);
  });
});

// ── The real executor ─────────────────────────────────────────────────────────

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => mockInvoke(command, args),
    listen: async () => () => {},
  },
}));

let appState: Record<string, string> = {};
let tasks: any[] = [];
let taskUpdateCalls: any[] = [];
let createCalls: any[] = [];

const mockInvoke = vi.fn(async (command: string, args: any) => {
  const id = typeof args === 'string' ? args : args?.id ?? args?.projectId;
  switch (command) {
    case 'appState:get':
      return appState[args?.key] ?? null;
    case 'appState:set':
      appState[args.key] = args.value;
      return undefined;
    case 'project:list':
      return [{ id: PROJECT, name: 'G9 - Ölgerðin', lifecycle: 'active', status: 'active' }];
    case 'project:get':
      return { id: PROJECT, name: 'G9 - Ölgerðin', lifecycle: 'active', status: 'active' };
    case 'project:getLinkedKnowledgeBases':
      return [{ id: 'kb-1', name: 'Fundargerðir', documentCount: 2 }];
    case 'knowledgebase:listDocuments':
      return [
        { id: DOC, name: 'G9 - Hönnunarfundur - nr 006', metadata: { assetId: 'asset-006' } },
        { id: 'doc-spec', name: 'Verkefnalýsing', metadata: { assetId: 'asset-spec' } },
      ];
    case 'contact:list':
      return [{ id: 'c1', name: 'Anna Jónsdóttir' }];
    case 'task:list':
      return [...tasks];
    case 'task:get':
      return tasks.find((t) => t.id === id) ?? null;
    case 'task:update': {
      taskUpdateCalls.push(args);
      const current = tasks.find((t) => t.id === args?.id);
      if (!current) return null;
      const updated = { ...current, ...(args?.data ?? {}), updatedAt: current.updatedAt + 1 };
      tasks = tasks.map((t) => (t.id === updated.id ? updated : t));
      return updated;
    }
    case 'task:create':
    case 'task:createBatch':
      createCalls.push(args);
      return null;
    default:
      return null;
  }
});

function seedTasks() {
  tasks = [
    {
      id: TASK_A,
      projectId: PROJECT,
      title: 'Steypa í kjallara',
      status: 'todo',
      priority: 'medium',
      assignee: 'Anna Jónsdóttir',
      dueDate: Date.parse('2026-12-01T00:00:00Z'),
      updatedAt: 1000,
    },
    {
      id: TASK_B,
      projectId: PROJECT,
      title: 'Burðarveggur',
      status: 'todo',
      priority: 'medium',
      assignee: '',
      dueDate: Date.parse('2026-11-20T00:00:00Z'),
      updatedAt: 1000,
    },
  ];
}

beforeEach(() => {
  appState = {};
  taskUpdateCalls = [];
  createCalls = [];
  clearWorkingSet();
  seedTasks();
  mockInvoke.mockClear();
});

const propose = async (updates: any[], items: any[] = []) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  return toolExecutor.execute(
    { name: 'propose_canonical_records', args: { register: 'task', items, updates } } as any,
    {
      sessionId: 'conv-reconcile',
      projectId: PROJECT,
      turnId: 'turn_1',
      trustedUserMessage:
        'Uppfærðu verkefnið með þeim nýju upplýsingum sem hafa verið uppfærðar með nýjum skjölum.',
      mutationAuthority: testAuthority(['propose_canonical_records']),
    } as any
  );
};

const apply = async (setId: string, itemIds: string[], authority?: any) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { loadWorkflowState } = await import('../lib/assistant/workingMemory');
  const { classifyTurn } = await import('../lib/atlasRuntime/intent');
  const { deriveWriteEnvelope } = await import('../lib/atlasRuntime/writeEnvelope');
  const state = await loadWorkflowState('conv-reconcile');
  const set = state?.proposalSets.find((s) => s.setId === setId);
  if (!set) throw new Error('proposal set missing');
  const message = 'Apply the changes.';
  return toolExecutor.execute(
    { name: 'apply_workflow_proposals', args: { setId, itemIds } } as any,
    {
      sessionId: 'conv-reconcile',
      projectId: PROJECT,
      turnId: 'turn_2',
      rawUserMessage: message,
      writeEnvelope: deriveWriteEnvelope(message, classifyTurn(message)),
      mutationAuthority:
        authority ??
        createChatMutationAuthority({
          projectBinding: PROJECT,
          grants: buildProposalApplyGrants(set, itemIds, {
            clause: message,
            instruction: message,
            start: 0,
            end: message.length,
          }),
        }),
      workflowSelection: { setId, itemIds },
    } as any
  );
};

describe('reconciliation updates through the ONE executor', () => {
  const update = {
    targetId: TASK_A,
    changes: { dueDate: '2026-12-15' },
    evidence: [
      {
        documentId: DOC,
        documentName: 'G9 - Hönnunarfundur - nr 006',
        excerpt: 'Nýr skiladagur er 15. desember.',
        sourceClass: 'authoritative',
      },
    ],
  };

  it('records the update as a REVIEWABLE item and writes nothing', async () => {
    const res = await propose([update], [{ title: 'Nýr verkþáttur sem skjölin krefjast' }]);
    expect(taskUpdateCalls).toHaveLength(0);
    expect(createCalls).toHaveLength(0);
    expect(res.content).toContain('UPDATE "Steypa í kjallara"');
    expect(res.content).toContain('dueDate:');
    // Dates render as dates, not raw epoch milliseconds.
    expect(res.content).toContain('15.12.2026');
    expect(res.content).toContain('Hönnunarfundur - nr 006');
    expect(res.content).toContain('NOTHING was created or changed');
  });

  it('resolves a dependency named by an existing task title (live 2026-11-09)', async () => {
    const proposed = await propose(
      [],
      [{ title: 'Klára brunahólfun í kjallara', dependencies: ['Steypa í kjallara'] }]
    );
    expect(createCalls).toHaveLength(0);
    const { loadWorkflowState } = await import('../lib/assistant/workingMemory');
    const state = await loadWorkflowState('conv-reconcile');
    const set = state!.proposalSets.find((s) => s.setId === proposed.metadata?.workflowReferent?.setId)!;
    const item = set.items.find((i) => /brunah/i.test(i.title))!;
    // The title is the app-resolved canonical id, not a dangling string.
    expect(item.payload.dependencies).toEqual([TASK_A]);
  });

  it('applies the reviewed update through update_task and verifies the stored row', async () => {
    const proposed = await propose([update]);
    const setId = proposed.metadata?.workflowReferent?.setId;
    const itemId = proposed.metadata?.workflowReferent?.items.find(
      (i: any) => i.title === 'Steypa í kjallara'
    )?.itemId;
    const res = await apply(setId, [itemId]);
    expect(taskUpdateCalls).toHaveLength(1);
    expect(taskUpdateCalls[0]).toMatchObject({ id: TASK_A, data: { dueDate: expect.any(Number) } });
    const stored = new Date(tasks.find((t) => t.id === TASK_A)!.dueDate);
    expect([stored.getFullYear(), stored.getMonth() + 1, stored.getDate()]).toEqual([2026, 12, 15]);
    expect(res.content).toContain('1 existing task updated');
    expect(res.metadata?.workflowApply?.updateResults?.[0]).toMatchObject({
      status: 'updated',
      id: TASK_A,
      evidence: [expect.objectContaining({ documentId: DOC })],
    });
  });

  it('a replay applies nothing and creates no duplicate', async () => {
    const proposed = await propose([update]);
    const setId = proposed.metadata?.workflowReferent?.setId;
    const itemId = proposed.metadata?.workflowReferent?.items.find(
      (i: any) => i.title === 'Steypa í kjallara'
    )?.itemId;
    await apply(setId, [itemId]);
    const before = taskUpdateCalls.length;
    const replay = await apply(setId, [itemId]);
    expect(taskUpdateCalls.length).toBe(before);
    expect(replay.content).toMatch(/already|nothing was changed/i);
  });

  it('denial: the coordinator grant alone cannot authorise the inner update', async () => {
    const proposed = await propose([update]);
    const setId = proposed.metadata?.workflowReferent?.setId;
    const itemId = proposed.metadata?.workflowReferent?.items.find(
      (i: any) => i.title === 'Steypa í kjallara'
    )?.itemId;
    // Only the coordinator grant — no bounded update grant.
    const coordinatorOnly = createChatMutationAuthority({
      projectBinding: PROJECT,
      grants: [
        {
          operation: 'create',
          family: 'task',
          register: 'task',
          cardinality: 'batch',
          batch: { tool: 'apply_workflow_proposals', maxItems: 1, setId, itemIds: [itemId] },
          clauseProvenance: { clause: 'apply', instruction: 'apply', start: 0, end: 5 },
        },
      ],
    });
    const res = await apply(setId, [itemId], coordinatorOnly);
    expect(taskUpdateCalls).toHaveLength(0);
    expect(res.content).toMatch(/not covered|refus|Nothing was changed/i);
  });

  it('a document-described completion is reviewed as a problem and never written', async () => {
    const proposed = await propose([
      { ...update, changes: { status: 'done' } },
    ]);
    expect(taskUpdateCalls).toHaveLength(0);
    expect(proposed.content).toContain('document statement');
    const setId = proposed.metadata?.workflowReferent?.setId;
    const itemId = proposed.metadata?.workflowReferent?.items[0]?.itemId;
    const res = await apply(setId, [itemId]);
    expect(taskUpdateCalls).toHaveLength(0);
    expect(res.content).toMatch(/refused|Nothing was changed/i);
  });

  it('a cited document outside the project notebooks is not accepted as evidence', async () => {
    const proposed = await propose([
      {
        ...update,
        evidence: [
          { documentId: 'invented-doc', documentName: 'Invented', excerpt: 'x', sourceClass: 'authoritative' },
        ],
      },
    ]);
    expect(taskUpdateCalls).toHaveLength(0);
    expect(proposed.content).toContain('not a document in this project');
  });

  it('an update to another project’s task is not bound', async () => {
    const proposed = await propose([
      { targetId: 'foreign-task-id', changes: { priority: 'high' }, evidence: update.evidence },
    ]);
    expect(taskUpdateCalls).toHaveLength(0);
    expect(proposed.content).toContain('No task matches');
  });
});
