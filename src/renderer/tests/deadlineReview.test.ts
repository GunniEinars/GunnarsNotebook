/**
 * `deadline_review` — deterministic Skill. No model call in this file at all;
 * the arithmetic is TypeScript, exactly `scheduling.ts`'s own rule ("computed,
 * never chosen") applied to due-date review. ATLAS_EVOLUTION_PLAN.md Delivery 3.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

let tasks: any[] = [];
let rfis: any[] = [];
let deliverables: any[] = [];

vi.mock('../lib/ipc', () => ({
  ipc: {
    task: { list: async () => tasks },
    rfi: { list: async () => rfis },
  },
}));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (cmd: string) => {
      if (cmd === 'deliverable_list') return deliverables;
      return null;
    },
  },
}));

import { deadlineReviewSkill, renderDeadlineReview } from '../lib/skills/deadlineReview';

const DAY = 86_400_000;
const NOW_ISH = Date.now();
const ctx = { projectId: 'p1', source: 'interactive' as const };

beforeEach(() => {
  tasks = [];
  rfis = [];
  deliverables = [];
});

describe('deadline_review — classification', () => {
  it('finds an overdue open task, with days-overdue computed', async () => {
    tasks = [{ id: 't1', title: 'Steypuvinna', status: 'todo', dueDate: NOW_ISH - 3 * DAY }];
    const out = await deadlineReviewSkill.execute({ lookaheadDays: 14 }, ctx);
    expect(out.summary.overdueCount).toBe(1);
    expect(out.overdue[0]).toMatchObject({ id: 't1', type: 'task', daysOverdue: 3 });
  });

  it('excludes a done or archived task even if its due date has passed', async () => {
    tasks = [
      { id: 't1', title: 'Finished', status: 'done', dueDate: NOW_ISH - 3 * DAY },
      { id: 't2', title: 'Shelved', status: 'archived', dueDate: NOW_ISH - 3 * DAY },
    ];
    const out = await deadlineReviewSkill.execute({ lookaheadDays: 14 }, ctx);
    expect(out.summary.overdueCount).toBe(0);
  });

  it('finds a task due within the lookahead window as upcoming, not overdue', async () => {
    tasks = [{ id: 't1', title: 'Next week', status: 'todo', dueDate: NOW_ISH + 5 * DAY }];
    const out = await deadlineReviewSkill.execute({ lookaheadDays: 14 }, ctx);
    expect(out.summary.overdueCount).toBe(0);
    expect(out.summary.upcomingCount).toBe(1);
    expect(out.upcoming[0].daysUntil).toBe(5);
  });

  it('excludes a task due AFTER the lookahead window', async () => {
    tasks = [{ id: 't1', title: 'Far future', status: 'todo', dueDate: NOW_ISH + 60 * DAY }];
    const out = await deadlineReviewSkill.execute({ lookaheadDays: 14 }, ctx);
    expect(out.summary.overdueCount).toBe(0);
    expect(out.summary.upcomingCount).toBe(0);
  });

  it('finds an overdue RFI still awaiting a response, using responseDue not dueDate', async () => {
    rfis = [{ id: 'r1', rfiNo: 'RFI-004', subject: 'Loftræsing', status: 'submitted', responseDue: NOW_ISH - 2 * DAY }];
    const out = await deadlineReviewSkill.execute({ lookaheadDays: 14 }, ctx);
    expect(out.overdue).toHaveLength(1);
    expect(out.overdue[0].type).toBe('rfi');
    expect(out.overdue[0].label).toContain('RFI-004');
  });

  it('excludes an answered RFI even with a past responseDue', async () => {
    rfis = [{ id: 'r1', rfiNo: 'RFI-004', subject: 'Loftræsing', status: 'answered', responseDue: NOW_ISH - 2 * DAY }];
    const out = await deadlineReviewSkill.execute({ lookaheadDays: 14 }, ctx);
    expect(out.summary.overdueCount).toBe(0);
  });

  it('finds an overdue open deliverable, using plannedDue', async () => {
    deliverables = [{ id: 'd1', code: 'A-101', title: 'Floor plan', status: 'in_progress', plannedDue: NOW_ISH - 1 * DAY }];
    const out = await deadlineReviewSkill.execute({ lookaheadDays: 14 }, ctx);
    expect(out.overdue).toHaveLength(1);
    expect(out.overdue[0].type).toBe('deliverable');
  });

  it('excludes a delivered deliverable', async () => {
    deliverables = [{ id: 'd1', code: 'A-101', title: 'Floor plan', status: 'delivered', plannedDue: NOW_ISH - 1 * DAY }];
    const out = await deadlineReviewSkill.execute({ lookaheadDays: 14 }, ctx);
    expect(out.summary.overdueCount).toBe(0);
  });

  it('returns all-empty summary for a project with nothing outstanding', async () => {
    const out = await deadlineReviewSkill.execute({ lookaheadDays: 14 }, ctx);
    expect(out).toEqual({ overdue: [], upcoming: [], summary: { overdueCount: 0, upcomingCount: 0 } });
  });

  it('sorts overdue most-overdue-first and upcoming soonest-first', async () => {
    tasks = [
      { id: 't-a', title: 'A', status: 'todo', dueDate: NOW_ISH - 1 * DAY },
      { id: 't-b', title: 'B', status: 'todo', dueDate: NOW_ISH - 10 * DAY },
    ];
    rfis = [
      { id: 'r-a', rfiNo: 'RFI-1', subject: 'A', status: 'submitted', responseDue: NOW_ISH + 10 * DAY },
      { id: 'r-b', rfiNo: 'RFI-2', subject: 'B', status: 'submitted', responseDue: NOW_ISH + 2 * DAY },
    ];
    const out = await deadlineReviewSkill.execute({ lookaheadDays: 14 }, ctx);
    expect(out.overdue.map((f) => f.id)).toEqual(['t-b', 't-a']); // 10d overdue before 1d overdue
    expect(out.upcoming.map((f) => f.id)).toEqual(['r-b', 'r-a']); // 2d away before 10d away
  });
});

describe('deadline_review — input bounds (zod schema, enforced by the executor at fire time)', () => {
  it('accepts 1-30 and defaults to 14', () => {
    expect(deadlineReviewSkill.inputSchema.safeParse({}).success && deadlineReviewSkill.inputSchema.parse({}).lookaheadDays).toBe(14);
    expect(deadlineReviewSkill.inputSchema.safeParse({ lookaheadDays: 1 }).success).toBe(true);
    expect(deadlineReviewSkill.inputSchema.safeParse({ lookaheadDays: 30 }).success).toBe(true);
  });

  it('rejects out-of-range or non-integer values rather than clamping', () => {
    expect(deadlineReviewSkill.inputSchema.safeParse({ lookaheadDays: 0 }).success).toBe(false);
    expect(deadlineReviewSkill.inputSchema.safeParse({ lookaheadDays: 31 }).success).toBe(false);
    expect(deadlineReviewSkill.inputSchema.safeParse({ lookaheadDays: 3.5 }).success).toBe(false);
  });
});

describe('renderDeadlineReview', () => {
  it('says nothing outstanding when both lists are empty', () => {
    expect(renderDeadlineReview({ overdue: [], upcoming: [], summary: { overdueCount: 0, upcomingCount: 0 } })).toMatch(/no overdue/i);
  });

  it('names overdue items with how many days overdue', () => {
    const text = renderDeadlineReview({
      overdue: [{ id: 't1', type: 'task', label: 'Steypuvinna', dueAt: NOW_ISH, daysOverdue: 4 }],
      upcoming: [],
      summary: { overdueCount: 1, upcomingCount: 0 },
    });
    expect(text).toContain('Steypuvinna');
    expect(text).toContain('4d overdue');
  });
});
