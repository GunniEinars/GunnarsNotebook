/**
 * The batch task contract: what the parser will authorise, and what the
 * validator will persist.
 *
 * These are the two halves the authority depends on. Every refusal here is a
 * write the app will NOT make, so the cases are written as refusals first.
 */
import { describe, it, expect } from 'vitest';
import { parseTaskBatchRequest, TASK_BATCH_MAX } from '../lib/atlasRuntime/taskBatchRequest';
import { validateTaskBatch } from '../lib/taskBatch';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const LIST = `Atlas, create these eight project tasks:
1. Survey the north quay — owner Anna Jónsdóttir, due 2026-12-01, priority high
2. Ground investigation — owner Jón Jónsson, due 2026-12-08, priority high
3. Piling design — owner Anna Jónsdóttir, due 2026-12-15, priority medium
4. Tender documents — owner Jón Jónsson, due 2026-12-20, priority medium
5. Tender issue — owner Anna Jónsdóttir, due 2027-01-10, priority high
6. Bid evaluation — owner Jón Jónsson, due 2027-01-24, priority medium
7. Award recommendation — owner Anna Jónsdóttir, due 2027-02-01, priority high
8. Contract signing — owner Jón Jónsson, due 2027-02-10, priority high`;

describe('parseTaskBatchRequest — the count is a CAP from concrete items', () => {
  it('reads the eight-item list and caps at eight', () => {
    const estimate = parseTaskBatchRequest(LIST);
    expect(estimate.isBatch).toBe(true);
    expect(estimate.listItems).toBe(8);
    expect(estimate.maxItems).toBe(8);
    expect(estimate.statedCount).toBe(8);
  });

  it('a count word alone is NOT an authorisation to invent rows', () => {
    const estimate = parseTaskBatchRequest(
      'Create these eight project tasks, assign the specified owners and due dates, and organize them by priority.'
    );
    expect(estimate.isBatch).toBe(false);
    expect(estimate.maxItems).toBe(0);
    expect(estimate.statedCount).toBe(8);
  });

  it('ignores a numbered list inside a quoted span', () => {
    const estimate = parseTaskBatchRequest(
      'Review this:\n"1. Plant trees\\n2. Build a shed\\n3. Paint the fence" and summarise it.'
    );
    expect(estimate.isBatch).toBe(false);
  });

  it('reads several quoted titles only with an explicit multi-task cue', () => {
    const noCue = parseTaskBatchRequest('Create a task called "Survey" in "North Harbor".');
    expect(noCue.isBatch).toBe(false);

    const withCount = parseTaskBatchRequest('Create these 3 tasks: "Survey"; "Design"; "Tender".');
    expect(withCount.isBatch).toBe(true);
    expect(withCount.maxItems).toBe(3);

    const withCue = parseTaskBatchRequest('Create tasks "Survey", "Design" and "Tender".');
    expect(withCue.isBatch).toBe(true);
    expect(withCue.maxItems).toBe(3);

    const icelandic = parseTaskBatchRequest('Búðu til verkþætti "Könnun", "Hönnun" og "Útboð".');
    expect(icelandic.isBatch).toBe(true);
    expect(icelandic.maxItems).toBe(3);
  });

  it('never exceeds the hard cap', () => {
    const lines = Array.from({ length: 40 }, (_, i) => `${i + 1}. Task ${i + 1}`).join('\n');
    const estimate = parseTaskBatchRequest(`Create these tasks:\n${lines}`);
    expect(estimate.isBatch).toBe(true);
    expect(estimate.maxItems).toBe(TASK_BATCH_MAX);
  });
});

describe('validateTaskBatch — direct mode binds every task to the user', () => {
  const raw = [
    {
      title: 'Survey the north quay',
      assignee: 'Anna Jónsdóttir',
      dueDate: '2026-12-01',
      priority: 'high',
    },
    {
      title: 'Ground investigation',
      assignee: 'Jón Jónsson',
      dueDate: '2026-12-08',
      priority: 'medium',
    },
  ];
  const message = LIST;

  it('accepts two fully bound tasks and stores canonical values', () => {
    const result = validateTaskBatch(raw, { projectId: PROJECT, mode: 'direct', userMessage: message });
    expect(result.ok).toBe(true);
    expect(result.items).toHaveLength(2);
    expect(result.items[0].priority).toBe('high');
    expect(result.items[0].status).toBe('todo');
    expect(result.items[0].dueDate).toBeTypeOf('number');
    expect(result.blocked).toHaveLength(0);
  });

  it('blocks a title the user did not name', () => {
    const result = validateTaskBatch(
      [{ title: 'Buy a yacht' }, { title: 'Survey the north quay' }],
      { projectId: PROJECT, mode: 'direct', userMessage: message }
    );
    expect(result.items).toHaveLength(1);
    expect(result.blocked[0].code).toBe('TITLE_NOT_IN_REQUEST');
  });

  it('blocks an owner the user did not name', () => {
    const result = validateTaskBatch(
      [{ title: 'Survey the north quay', assignee: 'Guðrún Ólafsdóttir' }],
      { projectId: PROJECT, mode: 'direct', userMessage: message }
    );
    expect(result.items).toHaveLength(0);
    expect(result.blocked[0].code).toBe('OWNER_NOT_IN_REQUEST');
  });

  it('blocks a due date the user did not give', () => {
    const result = validateTaskBatch(
      [{ title: 'Survey the north quay', dueDate: '2027-06-01' }],
      { projectId: PROJECT, mode: 'direct', userMessage: message, now: new Date(2026, 10, 6).getTime() }
    );
    expect(result.items).toHaveLength(0);
    expect(result.blocked[0].code).toBe('DATE_NOT_IN_REQUEST');
  });

  it('refuses an impossible calendar day in EVERY mode', () => {
    const direct = validateTaskBatch(
      [{ title: 'Survey the north quay', dueDate: '2026-02-31' }],
      { projectId: PROJECT, mode: 'direct', userMessage: message }
    );
    expect(direct.blocked[0].code).toBe('INVALID_DATE');
    const approved = validateTaskBatch(
      [{ title: 'Survey the north quay', dueDate: '2026-02-31' }],
      { projectId: PROJECT, mode: 'approved' }
    );
    expect(approved.blocked[0].code).toBe('INVALID_DATE');
  });

  it('refuses an unknown priority or status rather than coercing it', () => {
    const priority = validateTaskBatch(
      [{ title: 'Survey the north quay', priority: 'urgent-ish' }],
      { projectId: PROJECT, mode: 'direct', userMessage: message }
    );
    expect(priority.blocked[0].code).toBe('INVALID_PRIORITY');
    const status = validateTaskBatch(
      [{ title: 'Survey the north quay', status: 'almost done' }],
      { projectId: PROJECT, mode: 'direct', userMessage: message }
    );
    expect(status.blocked[0].code).toBe('INVALID_STATUS');
  });

  it('blocks an owner that matches two project contacts', () => {
    const result = validateTaskBatch(
      [{ title: 'Survey the north quay', assignee: 'Jón' }],
      {
        projectId: PROJECT,
        mode: 'direct',
        userMessage: message,
        contacts: [{ name: 'Jón Jónsson' }, { name: 'Jónína Sveinsdóttir' }],
      }
    );
    expect(result.blocked[0].code).toBe('OWNER_AMBIGUOUS');
    expect(result.blocked[0].message).toContain('Jón Jónsson');
    expect(result.blocked[0].message).toContain('Jónína Sveinsdóttir');
  });

  it('accepts an owner that matches exactly one contact', () => {
    const result = validateTaskBatch(
      [{ title: 'Survey the north quay', assignee: 'Anna Jónsdóttir' }],
      {
        projectId: PROJECT,
        mode: 'direct',
        userMessage: message,
        contacts: [{ name: 'Anna Jónsdóttir' }, { name: 'Jón Jónsson' }],
      }
    );
    expect(result.ok).toBe(true);
  });

  it('blocks a duplicate inside the batch and skips one that already exists', () => {
    const within = validateTaskBatch(
      [
        { title: 'Survey the north quay', dueDate: '2026-12-01' },
        { title: 'Survey the north quay', dueDate: '2026-12-01' },
      ],
      { projectId: PROJECT, mode: 'direct', userMessage: message }
    );
    expect(within.items).toHaveLength(1);
    expect(within.blocked[0].code).toBe('DUPLICATE_IN_BATCH');

    const existing = validateTaskBatch(
      [{ title: 'Survey the north quay', dueDate: '2026-12-01' }],
      {
        projectId: PROJECT,
        mode: 'direct',
        userMessage: message,
        existingTasks: [
          { id: 'task-1', title: 'Survey the north quay', dueDate: '2026-12-01' },
        ],
      }
    );
    expect(existing.items).toHaveLength(0);
    expect(existing.duplicates[0].existingId).toBe('task-1');
  });
});

describe('validateTaskBatch — approved mode trusts the reviewed plan, not the confirmer', () => {
  it('accepts fields the confirming sentence does not repeat', () => {
    const result = validateTaskBatch(
      [
        {
          title: 'A plan task the user approved',
          assignee: 'Somebody Not In The Confirmation',
          dueDate: '2027-03-04',
          priority: 'critical',
        },
      ],
      { projectId: PROJECT, mode: 'approved' }
    );
    expect(result.ok).toBe(true);
    expect(result.items[0].priority).toBe('critical');
  });

  it('still refuses an impossible date and an ambiguous owner', () => {
    const badDate = validateTaskBatch(
      [{ title: 'Task', dueDate: '2027-02-30' }],
      { projectId: PROJECT, mode: 'approved' }
    );
    expect(badDate.blocked[0].code).toBe('INVALID_DATE');
    const ambiguous = validateTaskBatch(
      [{ title: 'Task', assignee: 'Jón' }],
      {
        projectId: PROJECT,
        mode: 'approved',
        contacts: [{ name: 'Jón Jónsson' }, { name: 'Jónína Sveinsdóttir' }],
      }
    );
    expect(ambiguous.blocked[0].code).toBe('OWNER_AMBIGUOUS');
  });
});

describe('validateTaskBatch - structured dependencies (Part C)', () => {
  it('resolves a sibling by 1-based item number and by title', () => {
    const result = validateTaskBatch(
      [
        { title: 'Survey the north quay' },
        { title: 'Pile design', dependsOn: [1] },
        { title: 'Tender issue', dependsOn: ['Pile design'] },
      ],
      { projectId: PROJECT, mode: 'approved' }
    );
    expect(result.blocked).toEqual([]);
    expect(result.items).toHaveLength(3);
    expect(result.items[1].dependencyIndexes).toEqual([0]);
    expect(result.items[2].dependencyIndexes).toEqual([1]);
  });

  it('passes existing-task ids through untouched', () => {
    const result = validateTaskBatch(
      [{ title: 'Next', dependencies: ['existing-task-id'] }],
      { projectId: PROJECT, mode: 'approved' }
    );
    expect(result.items[0].dependencies).toEqual(['existing-task-id']);
  });

  it('blocks a dependent when its predecessor was not accepted', () => {
    const result = validateTaskBatch(
      [
        { title: 'Survey' },
        { title: 'Survey' },
        { title: 'Design', dependsOn: [2] },
      ],
      { projectId: PROJECT, mode: 'approved' }
    );
    // item 2 duplicates item 1, so Design's predecessor is unavailable.
    expect(result.blocked.some((b) => b.code === 'DUPLICATE_IN_BATCH')).toBe(true);
    expect(result.blocked.some((b) => b.code === 'DEPENDENCY_UNAVAILABLE')).toBe(true);
  });

  it('refuses an unknown predecessor and a self dependency', () => {
    const unknown = validateTaskBatch(
      [{ title: 'Design', dependsOn: [9] }],
      { projectId: PROJECT, mode: 'approved' }
    );
    expect(unknown.items).toHaveLength(0);
    expect(unknown.blocked[0].code).toBe('DEPENDENCY_UNKNOWN');
    const self = validateTaskBatch(
      [{ title: 'Design', dependsOn: [1] }],
      { projectId: PROJECT, mode: 'approved' }
    );
    expect(self.blocked[0].code).toBe('DEPENDENCY_SELF');
  });

  it('refuses a dependency cycle rather than breaking it', () => {
    const result = validateTaskBatch(
      [
        { title: 'A', dependsOn: [2] },
        { title: 'B', dependsOn: [1] },
      ],
      { projectId: PROJECT, mode: 'approved' }
    );
    expect(result.items).toHaveLength(0);
    expect(result.blocked.every((b) => b.code === 'DEPENDENCY_CYCLE')).toBe(true);
  });
});
