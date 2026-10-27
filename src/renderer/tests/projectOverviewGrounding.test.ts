/**
 * B2 reliability closeout — grounded project answers and the deterministic
 * presentation contract.
 *
 * Gate 2 separates FACTS (records), PRIORITIES (deterministic calculation),
 * RECOMMENDATIONS (AI suggestions; withheld here) and UNKNOWN. It also fixes
 * the LOW findings: a phase's earliest open due date is labelled as such (it
 * may be in the past), a missing dependency id is not printed, and a date-only
 * task due today is not overdue at 00:01.
 */
import { describe, expect, it } from 'vitest';
import {
  buildProjectOverview,
  renderProjectOverview,
} from '../lib/projectIntelligence';
import { ALPHA_ID, makeOverviewInput } from './fixtures/projectOverviewFixture';

describe('the deterministic project answer separates its kinds of statement', () => {
  const text = renderProjectOverview(buildProjectOverview(makeOverviewInput()));

  it('labels FACTS, PRIORITIES, RECOMMENDATIONS and UNKNOWN', () => {
    expect(text).toContain('FACTS — from project records');
    expect(text).toContain('FACTS — COUNTS FROM PROJECT RECORDS');
    expect(text).toContain('PRIORITIES — deterministic calculation');
    expect(text).toContain('RECOMMENDATIONS — AI suggestions');
    expect(text).toContain('UNKNOWN — missing or unverified information');
  });

  it('never invents a completion percentage', () => {
    expect(text).not.toContain('%');
    expect(text).toContain('No project completion percentage is computed');
  });

  it('does not print an unresolved dependency identifier', () => {
    expect(text).not.toContain('missing-task-id');
    expect(text).toContain('dependency reference');
  });

  it('labels the earliest open due date without calling a past date "next"', () => {
    expect(text).toContain('earliest open due');
    expect(text).not.toContain('; next due');
  });

  it('shows the owner/assignee the records actually carry, and UNKNOWN when they do not', () => {
    // Known task assignee (task-a4), known risk owner (risk-a1), and a risk whose
    // owner field is empty (risk-a2) — all from the fixture's own rows.
    expect(text).toContain('assignee: Gunnar');
    expect(text).toContain('owner: Anna');
    expect(text).toContain('owner: UNKNOWN');
    expect(text).toContain('assigned to: Anna');
    expect(text).toContain('action owner: Anna');
  });

  it('never infers a deliverable owner from a user id or leaks another project', () => {
    const deliverableLines = text
      .split('\n')
      .filter((line) => line.includes('(ID: del-'));
    expect(deliverableLines.length).toBeGreaterThan(0);
    for (const line of deliverableLines) {
      // Deliverables carry `ownerUserId`, an id, not a person name. Presenting
      // it as an owner would be an inferred responsibility.
      expect(line).not.toMatch(/owner:|assignee:/);
    }
    expect(text).not.toContain('ownerUserId');
    expect(text).not.toContain('owner: anna');
    expect(text).not.toContain('assignee: anna');
    expect(text).not.toContain('Beta Person');
    expect(text).not.toContain('BETA-ONLY');
  });

  it('keeps delivered and approved distinct in a phase roll-up', () => {
    const overview = buildProjectOverview(makeOverviewInput());
    const phase = overview.phases.find((p) => p.approvedDeliverableCount > 0);
    expect(phase).toBeTruthy();
    const line = text.split('\n').find((l) => l.startsWith(`- ${phase!.name} [`));
    expect(line).toBeTruthy();
    expect(line).toContain('approved');
    expect(line).toContain('delivered');
  });
});

describe('date-only task due semantics', () => {
  it('a date-only task due today is not overdue at 00:01', () => {
    const dueToday = new Date(2026, 9, 25, 0, 0, 0, 0).getTime();
    const now = new Date(2026, 9, 25, 0, 1, 0, 0).getTime();
    const overview = buildProjectOverview(
      makeOverviewInput({
        now,
        tasks: [
          {
            id: 'task-today',
            projectId: ALPHA_ID,
            title: 'Due today',
            status: 'todo',
            dueDate: dueToday,
            tags: ['phase:Hönnun'],
            dependencies: [],
          },
        ],
        deliverables: [],
        risks: [],
        rfis: [],
        changeOrders: [],
        meetingMinutes: [],
        coordinationMilestones: [],
        coordinationInterfaces: [],
        entityLinks: [],
      })
    );
    expect(overview.counts.tasks.overdue).toBe(0);
    expect(overview.overdue.tasks).toHaveLength(0);
  });

  it('the same date-only task IS overdue after its local day ends', () => {
    const dueToday = new Date(2026, 9, 25, 0, 0, 0, 0).getTime();
    const tomorrow = new Date(2026, 9, 26, 0, 0, 1, 0).getTime();
    const overview = buildProjectOverview(
      makeOverviewInput({
        now: tomorrow,
        tasks: [
          {
            id: 'task-yesterday',
            projectId: ALPHA_ID,
            title: 'Due yesterday',
            status: 'todo',
            dueDate: dueToday,
            tags: ['phase:Hönnun'],
            dependencies: [],
          },
        ],
        deliverables: [],
        risks: [],
        rfis: [],
        changeOrders: [],
        meetingMinutes: [],
        coordinationMilestones: [],
        coordinationInterfaces: [],
        entityLinks: [],
      })
    );
    expect(overview.counts.tasks.overdue).toBe(1);
  });

  it('a due value carrying a time is compared exactly', () => {
    const due = new Date(2026, 9, 25, 9, 0, 0, 0).getTime();
    const now = new Date(2026, 9, 25, 10, 0, 0, 0).getTime();
    const overview = buildProjectOverview(
      makeOverviewInput({
        now,
        tasks: [
          {
            id: 'task-time',
            projectId: ALPHA_ID,
            title: 'Due at 09:00',
            status: 'todo',
            dueDate: due,
            tags: ['phase:Hönnun'],
            dependencies: [],
          },
        ],
        deliverables: [],
        risks: [],
        rfis: [],
        changeOrders: [],
        meetingMinutes: [],
        coordinationMilestones: [],
        coordinationInterfaces: [],
        entityLinks: [],
      })
    );
    expect(overview.counts.tasks.overdue).toBe(1);
  });
});
