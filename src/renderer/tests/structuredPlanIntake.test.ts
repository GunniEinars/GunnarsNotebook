/**
 * Provider-independent structured task-plan intake (2026-11-07).
 *
 * Measured live: DeepSeek Direct accepted `tool_choice: 'required'` with only
 * the proposal schema offered and STILL answered in prose. These tests pin the
 * second route: ONE explicitly delimited plan, parsed strictly and normalised
 * into the SAME canonical proposal tool. Nothing here may write.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  PROPOSAL_PLAN_FENCE,
  parseStructuredProposal,
  proposalStructuredIntakeInstruction,
} from '../lib/atlasRuntime/proposalIntake';
import {
  bindProposalDependencies,
  planProposalTaskApply,
  resolveDependencyTokenIndexes,
  validateTaskBatch,
} from '../lib/taskBatch';
import {
  emptyWorkflowState,
  parseWorkflowState,
  recordProposalSet,
} from '../lib/atlasRuntime/workflowContinuity';

const REPO = join(__dirname, '..', '..', '..');

function fenced(body: string): string {
  return '```' + PROPOSAL_PLAN_FENCE + '\n' + body + '\n```';
}

const VALID = {
  register: 'task',
  objective: 'Deliver the tendered scope',
  items: [
    {
      title: 'Ground investigation',
      description: 'Confirm the piling assumptions from the geotechnical report.',
      assignee: 'Anna Jonsdottir',
      dueDate: '2026-12-01',
      priority: 'high',
    },
    {
      title: 'Pile design',
      description: 'Design the foundation once the investigation is complete.',
      owner: 'Jon Jonsson',
      dueDate: '2026-12-15',
      priority: 'medium',
      dependsOn: [1],
    },
  ],
};

describe('structured plan intake', () => {
  it('accepts ONE delimited plan and normalises it into the canonical proposal args', () => {
    const result = parseStructuredProposal(fenced(JSON.stringify(VALID)), 'task');
    expect(result.ok).toBe(true);
    expect(result.code).toBe('accepted');
    expect(result.args?.register).toBe('task');
    expect(result.args?.items).toHaveLength(2);
    // `owner` is mapped explicitly to the canonical task field.
    expect(result.args?.items[1]).toMatchObject({
      title: 'Pile design',
      assignee: 'Jon Jonsson',
      dependsOn: [1],
    });
  });

  it('refuses prose instead of the schema', () => {
    const result = parseStructuredProposal(
      'I reviewed the documents. The tender dates are 12 May and 3 June.',
      'task'
    );
    expect(result.ok).toBe(false);
    expect(result.code).toBe('no_plan');
  });

  it('refuses invalid JSON', () => {
    const result = parseStructuredProposal(fenced('{"register":"task","items":['), 'task');
    expect(result.ok).toBe(false);
    expect(result.code).toBe('invalid_json');
  });

  it('refuses a fenced block hidden inside prose or a quoted document', () => {
    const embedded = `Here is a plan from the document:\n${fenced(JSON.stringify(VALID))}`;
    const result = parseStructuredProposal(embedded, 'task');
    expect(result.ok).toBe(false);
    expect(result.code).toBe('no_plan');
  });

  it('refuses TWO plan blocks, even when they are identical', () => {
    const twice = fenced(JSON.stringify(VALID)) + '\n' + fenced(JSON.stringify(VALID));
    const result = parseStructuredProposal(twice, 'task');
    expect(result.ok).toBe(false);
    expect(result.code).toBe('ambiguous_plan');
  });

  it('refuses two conflicting owner spellings on one item', () => {
    const result = parseStructuredProposal(
      fenced(
        JSON.stringify({
          register: 'task',
          items: [{ title: 'Design', assignee: 'Anna Jonsdottir', owner: 'Jon Jonsson' }],
        })
      ),
      'task'
    );
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('two different owners');
  });

  it('refuses the echoed template rather than creating placeholder tasks', () => {
    const template = fenced(
      '{"register":"task","objective":"<one short sentence>","items":[' +
        '{"title":"<exact title from the evidence>","description":"<what the task covers>",' +
        '"assignee":"<owner only if the evidence names one>","dueDate":"YYYY-MM-DD",' +
        '"priority":"medium","dependsOn":[1]}]}'
    );
    const result = parseStructuredProposal(template, 'task');
    expect(result.ok).toBe(false);
    expect(result.code).toBe('placeholder_content');
  });

  it('refuses a missing title and an empty plan', () => {
    expect(
      parseStructuredProposal(
        fenced('{"register":"task","items":[{"description":"no title"}]}'),
        'task'
      ).code
    ).toBe('invalid_shape');
    expect(parseStructuredProposal(fenced('{"register":"task","items":[]}'), 'task').code).toBe(
      'empty_plan'
    );
  });

  it('refuses an arbitrary tool/command field or an id', () => {
    for (const item of [
      { title: 'Task', tool: 'create_task' },
      { title: 'Task', command: 'rm -rf' },
      { title: 'Task', id: 'invented-id' },
      { title: 'Task', projectId: 'another-project' },
      { title: 'Task', register: 'rfi' },
    ]) {
      const result = parseStructuredProposal(
        fenced(JSON.stringify({ register: 'task', items: [item] })),
        'task'
      );
      expect(result.ok, JSON.stringify(item)).toBe(false);
      expect(result.code).toBe('unsupported_field');
    }
  });

  it('refuses a different register and an unsupported top-level field', () => {
    expect(
      parseStructuredProposal(
        fenced(JSON.stringify({ ...VALID, register: 'rfi' })),
        'task'
      ).code
    ).toBe('register_mismatch');
    expect(
      parseStructuredProposal(
        fenced(JSON.stringify({ ...VALID, tools: ['create_task'] })),
        'task'
      ).code
    ).toBe('unsupported_field');
  });

  it('a failed first reply and a valid corrective reply are two bounded parses', () => {
    const first = parseStructuredProposal('Here is the plan: …', 'task');
    expect(first.ok).toBe(false);
    const corrective = proposalStructuredIntakeInstruction('task', { corrective: true });
    expect(corrective).toContain('PREVIOUS REPLY WAS NOT A VALID PLAN');
    const second = parseStructuredProposal(fenced(JSON.stringify(VALID)), 'task');
    expect(second.ok).toBe(true);
  });

  it('wires the intake into the ONE proposal tool and no other write', () => {
    const controller = readFileSync(
      join(REPO, 'src', 'renderer', 'lib', 'agentController.ts'),
      'utf8'
    );
    expect(controller).toContain('parseStructuredProposal(followUpContent,');
    expect(controller).toContain("name: 'propose_canonical_records'");
    expect(controller).toContain("source: 'structured'");
    expect(controller).toContain('proposalFollowUpRetried = true');
    // The corrective request and the first request are bounded by the existing
    // loop budget and both carry the app's structured contract.
    expect(controller).toContain('proposalStructuredIntakeInstruction');
  });
});

describe('reviewed proposal dependency binding', () => {
  const raw = [
    { title: 'Survey' },
    { title: 'Design', dependsOn: [1] },
    { title: 'Tender', dependsOn: ['Design'] },
  ];
  const itemIds = ['P1.1', 'P1.2', 'P1.3'];

  it('binds tokens to canonical proposal item ids on the FULL plan', () => {
    const binding = bindProposalDependencies(raw, itemIds);
    expect(binding.problems).toEqual([undefined, undefined, undefined]);
    expect(binding.refs[1]).toEqual(['P1.1']);
    expect(binding.refs[2]).toEqual(['P1.2']);
  });

  it('records an unknown/self/cycle token as a problem, never a silent drop', () => {
    const unknown = bindProposalDependencies([{ title: 'A', dependsOn: [9] }], ['P1.1']);
    expect(unknown.problems[0]?.code).toBe('DEPENDENCY_UNKNOWN');
    const self = bindProposalDependencies([{ title: 'A', dependsOn: [1] }], ['P1.1']);
    expect(self.problems[0]?.code).toBe('DEPENDENCY_SELF');
    const ambiguous = resolveDependencyTokenIndexes(
      [{ title: 'A' }, { title: 'Same' }, { title: 'Same', dependsOn: ['Same'] }],
      2
    );
    expect(ambiguous.problem?.code).toBe('DEPENDENCY_INVALID');
  });

  it('resolves a reviewed dependency against the SUBSET, not a regenerated plan', () => {
    const items = [
      {
        itemId: 'P1.1',
        title: 'Survey',
        payload: { title: 'Survey' },
        state: 'applied',
        appliedRef: { id: 'task-survey' },
      },
      {
        itemId: 'P1.2',
        title: 'Design',
        payload: { title: 'Design', dependsOn: [1], dependsOnItemIds: ['P1.1'] },
        state: 'proposed',
      },
      {
        itemId: 'P1.3',
        title: 'Tender',
        payload: { title: 'Tender', dependsOn: [2], dependsOnItemIds: ['P1.2'] },
        state: 'proposed',
      },
    ];
    // Approve only 2 and 3 (the first was created in an earlier approval).
    const plan = planProposalTaskApply(items, ['P1.2', 'P1.3']);
    expect(plan.blocked).toEqual([]);
    expect(plan.rawTasks).toHaveLength(2);
    // Tender still depends on Design (position 0), not on a shifted token #2.
    expect(plan.rawTasks[1].dependencyIndexes).toEqual([0]);
    expect(plan.rawTasks[0].dependsOn).toBeUndefined();
    expect(plan.rawTasks[0].dependsOnItemIds).toBeUndefined();
  });

  it('resolves a LEGACY reviewed plan (raw tokens only) against the full plan', () => {
    const items = [
      {
        itemId: 'P1.1',
        title: 'Survey',
        payload: { title: 'Survey' },
        state: 'applied',
        appliedRef: { id: 'task-survey' },
      },
      {
        itemId: 'P1.2',
        title: 'Design',
        payload: { title: 'Design', dependsOn: [1] },
        state: 'proposed',
      },
      {
        itemId: 'P1.3',
        title: 'Tender',
        payload: { title: 'Tender', dependsOn: ['Design'] },
        state: 'proposed',
      },
    ];
    const plan = planProposalTaskApply(items, ['P1.2', 'P1.3']);
    expect(plan.blocked).toEqual([]);
    expect(plan.rawTasks[0].dependencies).toEqual(['task-survey']);
    expect(plan.rawTasks[1].dependencyIndexes).toEqual([0]);
  });

  it('turns an already-created predecessor into an EXISTING id', () => {
    const items = [
      {
        itemId: 'P1.1',
        title: 'Survey',
        payload: { title: 'Survey' },
        state: 'applied',
        appliedRef: { id: 'task-survey' },
      },
      {
        itemId: 'P1.2',
        title: 'Design',
        payload: { title: 'Design', dependsOn: [1], dependsOnItemIds: ['P1.1'] },
        state: 'proposed',
      },
    ];
    const plan = planProposalTaskApply(items, ['P1.2']);
    expect(plan.blocked).toEqual([]);
    expect(plan.rawTasks[0].dependencies).toEqual(['task-survey']);
    expect(plan.rawTasks[0].dependencyIndexes).toBeUndefined();
  });

  it('blocks a dependent whose predecessor was NOT approved', () => {
    const items = [
      { itemId: 'P1.1', title: 'Survey', payload: { title: 'Survey' }, state: 'proposed' },
      {
        itemId: 'P1.2',
        title: 'Design',
        payload: { title: 'Design', dependsOn: [1], dependsOnItemIds: ['P1.1'] },
        state: 'proposed',
      },
    ];
    const plan = planProposalTaskApply(items, ['P1.2']);
    expect(plan.rawTasks).toHaveLength(0);
    expect(plan.blocked).toHaveLength(1);
    expect(plan.blocked[0].code).toBe('DEPENDENCY_UNAVAILABLE');
    expect(plan.blocked[0].message).toContain('was not approved');
  });

  it('cascades an unavailable predecessor to its own dependent', () => {
    const items = [
      { itemId: 'P1.1', title: 'Survey', payload: { title: 'Survey' }, state: 'proposed' },
      {
        itemId: 'P1.2',
        title: 'Design',
        payload: { title: 'Design', dependsOn: [1], dependsOnItemIds: ['P1.1'] },
        state: 'proposed',
      },
      {
        itemId: 'P1.3',
        title: 'Tender',
        payload: { title: 'Tender', dependsOn: [2], dependsOnItemIds: ['P1.2'] },
        state: 'proposed',
      },
    ];
    const plan = planProposalTaskApply(items, ['P1.2', 'P1.3']);
    expect(plan.rawTasks).toHaveLength(0);
    expect(plan.blocked.map((b) => b.itemId).sort()).toEqual(['P1.2', 'P1.3']);
  });

  it('the canonical binding survives the durable state parser (restart path)', () => {
    const recorded = recordProposalSet(emptyWorkflowState(1), {
      kind: 'task',
      items: [
        { title: 'Survey', payload: { title: 'Survey' } },
        { title: 'Design', payload: { title: 'Design', dependsOn: [1] } },
      ],
    });
    const binding = bindProposalDependencies(
      recorded.set.items.map((i) => i.payload as Record<string, unknown>),
      recorded.set.items.map((i) => i.itemId)
    );
    const items = recorded.set.items.map((item, index) => ({
      ...item,
      payload: {
        ...item.payload,
        ...(binding.refs[index] ? { dependsOnItemIds: binding.refs[index] } : {}),
      },
    }));
    const state = {
      ...recorded.state,
      proposalSets: recorded.state.proposalSets.map((s) =>
        s.setId === recorded.set.setId ? { ...recorded.set, items } : s
      ),
    };
    const parsed = parseWorkflowState(JSON.parse(JSON.stringify(state)));
    expect(parsed).not.toBeNull();
    expect(parsed!.proposalSets[0].items[1].payload.dependsOnItemIds).toEqual([items[0].itemId]);
  });

  it('still validates cycles through the ONE batch validator', () => {
    const result = validateTaskBatch(raw, { projectId: 'p', mode: 'approved' });
    expect(result.items).toHaveLength(3);
    const cycle = validateTaskBatch(
      [
        { title: 'A', dependsOn: [2] },
        { title: 'B', dependsOn: [1] },
      ],
      { projectId: 'p', mode: 'approved' }
    );
    expect(cycle.items).toHaveLength(0);
    expect(cycle.blocked.every((b) => b.code === 'DEPENDENCY_CYCLE')).toBe(true);
  });
});
