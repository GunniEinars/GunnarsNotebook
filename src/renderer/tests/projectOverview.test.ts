/**
 * B2 — synthetic acceptance for the deterministic project roll-up.
 *
 * The ground truth below is MANUALLY SPECIFIED from the fixture, not read back
 * from the implementation. Every assertion is a fact about the fixture: counts,
 * which row is overdue, which task is blocked and by what, which phase has
 * which records, which contradictions are surfaced, and what is explicitly
 * UNKNOWN.
 *
 * The test also proves the two properties the mission turns on:
 *   • no false completion percentage exists anywhere in the output;
 *   • the second, unrelated project never leaks into the first project's
 *     overview, not even its label.
 */

import { describe, it, expect } from 'vitest';
import {
  buildProjectOverview,
  overviewHasNoCompletionPercentage,
  renderProjectOverview,
} from '../lib/projectIntelligence';
import type { ProjectOverview } from '../lib/projectIntelligence/types';
import { parseIsoDay } from '../lib/calendarSense';
import {
  ALPHA_ID,
  BETA_ID,
  NOW,
  at,
  isoDay,
  makeOverviewInput,
} from './fixtures/projectOverviewFixture';

function codes(overview: ProjectOverview): string[] {
  return overview.dataWarnings.map((warning) => warning.code);
}

function blockedById(overview: ProjectOverview, id: string) {
  return overview.blockedTasks.find((task) => task.id === id);
}

describe('B2 project roll-up — synthetic ground truth (Alpha)', () => {
  const overview = buildProjectOverview(makeOverviewInput());

  it('binds the canonical project and reports its recorded status', () => {
    expect(overview.readOnly).toBe(true);
    expect(overview.project.id).toBe(ALPHA_ID);
    expect(overview.project.name).toBe('Alpha — Menningarhús');
    expect(overview.project.status).toBe('active');
    expect(overview.project.statusKnown).toBe(true);
    expect(overview.project.lifecycle).toBe('active');
    expect(overview.project.endDate).toBeNull();
    expect(overview.project.endDateKnown).toBe(false);
    expect(overview.project.operatingProfile?.currentPhase).toBe('Hönnun');
    expect(overview.generatedAt).toBe(NOW);
  });

  it('computes the exact task counts (including the contradictory rows)', () => {
    expect(overview.counts.tasks).toEqual({
      total: 14,
      open: 10,
      completed: 3,
      archived: 1,
      overdue: 2,
      explicitBlocked: 1,
      dependencyBlocked: 4,
      blocked: 5,
      missingDueDate: 2,
      missingAssignee: 1,
      unrecognisedStatus: 1,
    });
    // The foreign Beta task is not one of the 14.
    expect(overview.counts.tasks.total).toBe(14);
  });

  it('computes the exact deliverable counts and the overdue deliverable', () => {
    expect(overview.counts.deliverables).toEqual({
      total: 10,
      open: 6,
      delivered: 2,
      approved: 1,
      cancelled: 1,
      overdue: 1,
      missingDueDate: 1,
      missingPhase: 1,
      unrecognisedStatus: 1,
    });
    expect(overview.overdue.deliverables.map((d) => d.id)).toEqual(['del-a2']);
    expect(overview.outstandingDeliverables).toHaveLength(6);
    expect(overview.outstandingDeliverables.map((d) => d.id)).toEqual([
      'del-a2',
      'del-a6',
      'del-a8',
      'del-a7',
      'del-a10',
      'del-a3',
    ]);
  });

  it('computes the exact risk register state and the risk ordering', () => {
    expect(overview.counts.risks).toEqual({
      total: 4,
      open: 3,
      closed: 1,
      criticalOpen: 1,
      highOpen: 2,
      mediumOpen: 0,
      lowOpen: 0,
      overdueDueDate: 1,
      missingOwner: 1,
      unrecognisedStatus: 1,
    });
    expect(overview.atRisk.map((r) => r.id)).toEqual(['risk-a1', 'risk-a2', 'risk-a4']);
    expect(overview.overdue.risks.map((r) => r.id)).toEqual(['risk-a1']);
    // A mitigated risk is closed exposure, not open work.
    expect(overview.atRisk.some((r) => r.id === 'risk-a3')).toBe(false);
  });

  it('computes RFI, change-order, meeting and coordination counts', () => {
    expect(overview.counts.rfis).toEqual({
      total: 5,
      awaiting: 3,
      overdue: 1,
      answeredNotClosed: 1,
      terminal: 1,
      missingResponseDue: 1,
      unrecognisedStatus: 0,
    });
    expect(overview.counts.changeOrders).toEqual({
      total: 4,
      pending: 3,
      overdueDecision: 1,
      pendingCostExposure: 1_850_000,
      missingDecisionDate: 1,
      unrecognisedStatus: 0,
    });
    expect(overview.counts.meetingMinutes).toEqual({
      total: 3,
      latestAt: parseIsoDay(isoDay(5)),
      itemsWithRequiredDate: 3,
      itemsPastRequiredDate: 2,
      unparsedRequiredDate: 1,
    });
    expect(overview.counts.coordination).toEqual({
      milestonesTotal: 4,
      milestonesOutstanding: 2,
      milestonesOverdue: 1,
      milestonesMissingTarget: 1,
      interfacesTotal: 3,
      interfacesBlocked: 1,
      interfacesOverdue: 1,
      interfacesMissingNeededBy: 1,
    });
  });

  it('rolls phases up with COUNTS, never a completion percentage', () => {
    expect(overview.phases.map((p) => p.name)).toEqual(['Hönnun', 'Framkvæmdir']);

    const design = overview.phases[0];
    expect(design).toMatchObject({
      taskCount: 4,
      completedTaskCount: 3,
      openTaskCount: 1,
      overdueTaskCount: 1,
      missingTaskDueCount: 0,
      deliverableCount: 4,
      deliveredCount: 1,
      openDeliverableCount: 3,
      overdueDeliverableCount: 1,
      missingDeliverableDueCount: 0,
      state: 'in_progress',
      nextDueAt: at(3),
    });

    const construction = overview.phases[1];
    expect(construction).toMatchObject({
      taskCount: 3,
      completedTaskCount: 0,
      openTaskCount: 3,
      overdueTaskCount: 0,
      missingTaskDueCount: 1,
      deliverableCount: 3,
      deliveredCount: 1,
      openDeliverableCount: 2,
      overdueDeliverableCount: 0,
      missingDeliverableDueCount: 1,
      // One deliverable in this phase carries an unrecognised status, so the
      // phase's state is UNKNOWN rather than pretending the counts settle it.
      state: 'unknown',
      nextDueAt: at(-2),
    });

    expect(overviewHasNoCompletionPercentage(overview)).toBe(true);
  });

  it('lists the outstanding coordination milestones and the overdue one', () => {
    const outstanding = overview.milestones.filter(
      (m) => !['passed', 'closed'].includes((m.status ?? '').toLowerCase())
    );
    expect(outstanding.map((m) => m.id)).toEqual(['cm-a1', 'cm-a3']);
    expect(outstanding.find((m) => m.id === 'cm-a1')?.overdue).toBe(true);
    expect(outstanding.find((m) => m.id === 'cm-a3')?.missingDueDate).toBe(true);
  });

  it('identifies BLOCKED work and names the blocker, or says it is unknown', () => {
    expect(overview.blockedTasks.map((t) => t.id)).toEqual([
      'task-a4',
      'task-a10',
      'task-a11',
      'task-a12',
      'task-a6',
    ]);

    const foundation = blockedById(overview, 'task-a4')!;
    expect(foundation.blockedBy).toEqual([
      { id: 'task-a5', label: 'Mótavinna', kind: 'task', overdue: false },
      { id: 'rfi-a1', label: 'RFI-001 — Grunnur', kind: 'rfi', overdue: true },
    ]);
    // The `affects` link and the duplicate null-project link added nothing.
    expect(foundation.blockedBy.filter((r) => r.id === 'rfi-a1')).toHaveLength(1);
    expect(foundation.unknownReason).toBe(false);

    const tender = blockedById(overview, 'task-a6')!;
    expect(tender.explicitBlockedStatus).toBe(true);
    expect(tender.blockedBy).toEqual([
      { id: 'risk-a1', label: 'Vatnsleki í kjallara', kind: 'risk', overdue: true },
    ]);

    const unknownDependency = blockedById(overview, 'task-a12')!;
    expect(unknownDependency.unknownReason).toBe(true);
    expect(unknownDependency.blockedBy).toEqual([]);
    expect(unknownDependency.missingDependencyIds).toEqual(['missing-task-id']);

    // A DONE task linked to an open RFI is history, not blocked work.
    expect(blockedById(overview, 'task-a1')).toBeUndefined();
  });

  it('separates decisions/RFIs that need attention, including untracked meeting actions', () => {
    const byKind = (kind: string) => overview.decisions.filter((d) => d.kind === kind);
    expect(byKind('rfi_awaiting').map((d) => d.id)).toEqual(['rfi-a1', 'rfi-a5', 'rfi-a3']);
    expect(byKind('rfi_close_out').map((d) => d.id)).toEqual(['rfi-a2']);
    expect(byKind('change_order').map((d) => d.id)).toEqual(['co-a1', 'co-a4', 'co-a3']);
    expect(byKind('coordination_interface').map((d) => d.id)).toEqual(['ci-a1']);
    // Two minutes items recorded a required date that has passed. The minutes
    // do NOT claim the action was completed.
    const meetings = byKind('meeting_action');
    expect(meetings).toHaveLength(2);
    expect(meetings.every((d) => d.detail.includes('do not track'))).toBe(true);
  });

  it('surfaces every contradiction the fixture encodes', () => {
    const found = new Set(codes(overview));
    for (const code of [
      'task_completed_without_completed_at',
      'task_status_unrecognised',
      'task_due_before_start',
      'task_dependency_missing',
      'task_dependency_cycle',
      'deliverable_status_unrecognised',
      'deliverable_terminal_without_completion_date',
      'deliverable_start_after_due',
      'deliverable_duplicate_code',
      'risk_status_unrecognised',
      'rfi_duplicate_number',
      'change_order_duplicate_number',
      'meeting_minutes_missing_date',
      'updated_before_created',
    ]) {
      expect(found, `missing ${code}`).toContain(code);
    }
    // The declared profile phase DOES exist in the records here, so the
    // profile-vs-records conflict must NOT fire.
    expect(found).not.toContain('profile_phase_not_in_records');
    expect(overview.dataWarnings.some((w) => w.severity === 'conflict')).toBe(true);
  });

  it('keeps every important piece of missing information explicitly UNKNOWN', () => {
    const text = overview.unknowns.join('\n');
    expect(text).toContain('Project end date is not recorded');
    expect(text).toContain('2 open task(s) have no due date');
    expect(text).toContain('1 open task(s) have no assignee');
    expect(text).toContain('1 open deliverable(s) have no planned due date');
    expect(text).toContain('1 deliverable(s) have no phase recorded');
    expect(text).toContain('1 open risk(s) have no owner');
    expect(text).toContain('1 RFI(s) awaiting a response have no response date');
    expect(text).toContain('1 pending change order(s) have no required decision date');
    expect(text).toContain('1 outstanding coordination gate(s) have no target date');
    expect(text).toContain('1 open coordination interface(s) have no needed-by date');
    expect(text).toContain('1 meeting-minutes item(s) have a required date that could not be parsed');
    expect(text).toContain('1 meeting-minutes item(s) with a required date have no named action owner');
    expect(text).toContain('No project completion percentage is reported');
  });

  it('has no review baseline until one is supplied, and does not invent one', () => {
    expect(overview.changesSince).toEqual({
      mode: 'none',
      baselineAt: null,
      baselineId: null,
      total: 0,
      bySource: {},
      items: [],
      deletionsDetectable: false,
    });
  });

  it('exposes a monotonic review mark for the delivery bookmark', () => {
    expect(overview.reviewMark).toEqual({ at: at(1), id: 'task-a4' });
  });

  it('drops cross-project rows and never prints the other project label', () => {
    expect(overview.counts.tasks.total).toBe(14);
    expect(overview.counts.deliverables.total).toBe(10);
    expect(overview.counts.risks.total).toBe(4);
    expect(overview.counts.rfis.total).toBe(5);
    expect(overview.counts.changeOrders.total).toBe(4);
    expect(overview.counts.meetingMinutes.total).toBe(3);
    expect(overview.counts.coordination.milestonesTotal).toBe(4);
    expect(overview.counts.coordination.interfacesTotal).toBe(3);
    expect(overview.coverage.foreignRowsDropped).toMatchObject({ tasks: 1, entity_links: 1 });
    expect(overview.coverage.read).toContain('tasks');
    expect(overview.coverage.read).toContain('entity_links');
    expect(overview.project.id).not.toBe(BETA_ID);

    const rendered = renderProjectOverview(overview);
    expect(rendered).not.toContain('BETA-ONLY');
    expect(rendered).not.toContain(BETA_ID);
    expect(rendered).not.toContain('%');
    expect(rendered).toContain('READ-ONLY');
    expect(rendered).toContain(`(ID: ${ALPHA_ID})`);
    expect(rendered).toContain('(ID: task-a4)');
    expect(rendered).toContain('No project completion percentage is computed');
  });

  it('computes a deterministic priority list, led by the critical overdue risk', () => {
    expect(overview.nextLook[0]).toMatchObject({
      code: 'overdue_risk',
      label: 'Vatnsleki í kjallara',
    });
    expect(overview.nextLook.some((item) => item.code === 'overdue_rfi')).toBe(true);
    expect(overview.nextLook.some((item) => item.code === 'blocked_task')).toBe(true);
    expect(overview.nextLook.some((item) => item.code === 'meeting_action_past_date')).toBe(true);
    expect(overview.nextLook.length).toBeGreaterThan(0);
  });

  it('flags a declared profile phase that no record carries, and phase spelling variants', () => {
    const base = makeOverviewInput();
    const profile = (base.project.metadata as any)?.profile ?? {};
    const project = {
      ...base.project,
      metadata: { profile: { ...profile, currentPhase: 'Bygging' } },
    };
    const mismatched = buildProjectOverview({ ...base, project });
    expect(codes(mismatched)).toContain('profile_phase_not_in_records');

    const deliverables = base.deliverables.map((d) =>
      d.id === 'del-a2' ? { ...d, phase: 'hönnun' } : d
    );
    const variants = buildProjectOverview({ ...base, deliverables });
    expect(codes(variants)).toContain('phase_name_variants');
  });

  it('is independent of the order the IPC rows arrive in', () => {
    const forward = buildProjectOverview(makeOverviewInput());
    const reversed = buildProjectOverview(
      makeOverviewInput({
        tasks: [...makeOverviewInput().tasks].reverse(),
        deliverables: [...makeOverviewInput().deliverables].reverse(),
        risks: [...makeOverviewInput().risks].reverse(),
        rfis: [...makeOverviewInput().rfis].reverse(),
        changeOrders: [...makeOverviewInput().changeOrders].reverse(),
        meetingMinutes: [...makeOverviewInput().meetingMinutes].reverse(),
        coordinationMilestones: [...makeOverviewInput().coordinationMilestones].reverse(),
        coordinationInterfaces: [...makeOverviewInput().coordinationInterfaces].reverse(),
        entityLinks: [...(makeOverviewInput().entityLinks ?? [])].reverse(),
      })
    );
    expect(reversed).toEqual(forward);
  });
});

describe('B2 project roll-up — changes since a review baseline', () => {
  it('reports an explicit baseline and classifies created vs updated', () => {
    const overview = buildProjectOverview(
      makeOverviewInput({ baseline: { mode: 'explicit', at: at(2) } })
    );
    expect(overview.changesSince.mode).toBe('explicit');
    expect(overview.changesSince.baselineAt).toBe(at(2));
    expect(overview.changesSince.total).toBeGreaterThan(0);
    const ids = new Set(overview.changesSince.items.map((item) => item.id));
    expect(ids.has('task-a4')).toBe(true); // updated one day ago
    expect(ids.has('task-a1')).toBe(false); // updated twenty days ago
    expect(overview.changesSince.deletionsDetectable).toBe(false);
    expect(overview.unknowns.join('\n')).toContain('Deletions since the baseline cannot be detected');
  });

  it('uses a recorded (at, id) mark so same-instant rows are not lost or repeated', () => {
    const overview = buildProjectOverview(
      makeOverviewInput({ baseline: { mode: 'recorded', mark: { at: at(1), id: 'co-a3' } } })
    );
    expect(overview.changesSince.mode).toBe('recorded');
    expect(overview.changesSince.baselineId).toBe('co-a3');
    // Everything at the same instant whose id sorts AFTER 'co-a3' is new;
    // 'co-a3' itself and ids sorting before it are not.
    const ids = new Set(overview.changesSince.items.map((item) => item.id));
    expect(ids.has('co-a3')).toBe(false);
    expect(ids.has('cm-a3')).toBe(false); // same instant, id sorts before
    expect(ids.has('task-a4')).toBe(true);
    expect(ids.has('task-a10')).toBe(true);
    expect(ids.has('task-a12')).toBe(true);
  });
});

describe('B2 project roll-up — failed sources are UNKNOWN, not empty', () => {
  it('keeps the risk section unknown when the risk read failed', () => {
    const overview = buildProjectOverview(
      makeOverviewInput({
        risks: [],
        sourceFailures: [{ source: 'risks', error: 'database is locked' }],
      })
    );
    expect(overview.coverage.failed).toEqual([{ source: 'risks', error: 'database is locked' }]);
    expect(overview.coverage.read).not.toContain('risks');
    expect(overview.unknowns.join('\n')).toContain(
      'The risk register could not be read (database is locked); its state is UNKNOWN, not empty.'
    );
    expect(overview.unknowns.join('\n')).not.toContain('risks register');
    const rendered = renderProjectOverview(overview);
    expect(rendered).toContain('Risks: UNKNOWN — the risk register could not be read.');
    expect(rendered).not.toContain('No open risk is recorded');
  });
});
