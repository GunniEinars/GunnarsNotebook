/**
 * Every register Atlas is told to act on must hand it the row id.
 *
 * The autonomous loop observed all nine registers and scored urgency across all of
 * them, but only tasks, RFIs and transmittals rendered `[id:...]` into the planning
 * prompt. Risks and submittals were reduced to counts; change orders and procurement
 * signals carried ids in the observation and dropped them at the prompt boundary;
 * coordination signals were plain strings. Meanwhile the prompt instructed Atlas to
 * "use update_interface to advance/clear it", "act on the register", and — worst —
 * "consider create_risk to log mitigations" for risks that were already open.
 *
 * The result was not a crash. Atlas saw the problem, escalated urgency correctly,
 * and then had no id to call update_risk / update_submittal / update_change_order /
 * update_interface / update_bidder with. The reachable actions were a duplicate row
 * or a Telegram message. These tests pin the rule: if a section names rows Atlas can
 * act on, each row carries its id.
 */

import { describe, it, expect } from 'vitest';
import { buildUserPrompt } from '../lib/autonomousAgent/planningLayer';
import type { AgentObservation, AgentGoal } from '../lib/autonomousAgent/types';

const RISK_ID = 'aaaaaaaa-1111-4111-8111-111111111111';
const SUBMITTAL_ID = 'bbbbbbbb-2222-4222-8222-222222222222';
const CO_ID = 'cccccccc-3333-4333-8333-333333333333';
const INTERFACE_ID = 'dddddddd-4444-4444-8444-444444444444';
const BIDDER_ID = 'eeeeeeee-5555-4555-8555-555555555555';

/** An observation where every register has one actionable row. */
function observationWithEveryRegister(): AgentObservation {
  return {
    projectId: 'p1',
    projectName: 'Ölgerðin',
    taskSummary: { total: 4, todo: 2, inProgress: 1, done: 1, overdue: 0 },
    deadlineSummary: { upcoming7d: 0, upcoming30d: 0, overdue: 0 },
    docSummary: { kbCount: 1, folderAttached: false, docCount: 3 },
    briefSummary: { hasBrief: true, phase: 'design', lastUpdated: null },
    stalledItems: 0,
    recentChanges: 0,
    overdueTasks: [],
    stalledTasks: [],
    upcomingTasks: [],
    rfiSummary: { openCount: 0, overdueCount: 0, topOverdue: [] },
    transmittalSummary: { pendingCount: 0, topPending: [] },
    riskSummary: {
      openCount: 3,
      criticalCount: 1,
      highCount: 1,
      topRisks: [{ id: RISK_ID, title: 'Steypuvinna gæti tafist', score: 20 }],
    },
    submittalSummary: {
      pendingReviewCount: 2,
      overdueCount: 1,
      topOverdue: [{ id: SUBMITTAL_ID, title: 'Stálgrind - teikningar', daysOverdue: 12 }],
    },
    changeOrderSummary: {
      pendingCount: 1,
      stalePendingCount: 1,
      pendingCostImpact: 4_500_000,
      topPending: [
        { id: CO_ID, label: 'CO-007 — Viðbótarburðarvirki', costImpact: 4_500_000, daysWaiting: 21, isTilkynning: false },
      ],
    },
    procurementSummary: {
      packageCount: 2,
      packagesAtRisk: 1,
      bidsExpiringSoon: 1,
      bidsExpired: 0,
      overdueQueries: 0,
      topSignals: [`[bidder id:${BIDDER_ID}] Ístak's bid for "Jarðvinna" expires in 9 days`],
    },
    coordinationSummary: {
      interfaceCount: 4,
      blockedCount: 1,
      overdueCount: 0,
      dueSoonCount: 0,
      gateAtRiskCount: 1,
      nextGate: { name: 'Gate 2 — Verkhönnun', daysUntil: 10 },
      topSignals: [`STOPP: [id:${INTERFACE_ID}] ARK→BURD "Undirstöðuteikningar"`],
    },
    urgencyScore: 18,
    healthScore: 55,
  };
}

const GOALS: AgentGoal[] = [
  { id: 'g1', projectId: 'p1', description: 'Keep the register current', status: 'active', createdAt: 0, updatedAt: 0, steps: [] },
];

const build = () => buildUserPrompt(observationWithEveryRegister(), GOALS, '');

describe('planning prompt — actionable rows carry their id', () => {
  it.each([
    ['risk', RISK_ID],
    ['submittal', SUBMITTAL_ID],
    ['change order', CO_ID],
    ['coordination interface', INTERFACE_ID],
    ['procurement bidder', BIDDER_ID],
  ])('gives Atlas the %s id it needs to call update_*', (_label, id) => {
    expect(build()).toContain(id);
  });

  it('never tells Atlas to create_risk for a risk already on the register', () => {
    const prompt = build();
    const riskSection = prompt.slice(prompt.indexOf('RISK REGISTER'));
    const upToNextSection = riskSection.slice(0, riskSection.indexOf('\n\n') + 1 || undefined);

    // Affirmative phrasing only — "NEVER create_risk for one already listed" is the
    // fix, not the regression. The old wording was "consider create_risk to log
    // mitigations", which asked for a duplicate of a risk that is already open.
    expect(upToNextSection).not.toMatch(/(consider|use|call) create_risk/i);
    expect(upToNextSection).toMatch(/update_risk/);
  });

  it('renders no bare [id:] placeholder when a register is empty', () => {
    const empty = observationWithEveryRegister();
    empty.riskSummary = { openCount: 0, criticalCount: 0, highCount: 0, topRisks: [] };
    empty.submittalSummary = { pendingReviewCount: 0, overdueCount: 0, topOverdue: [] };
    empty.changeOrderSummary = { pendingCount: 0, stalePendingCount: 0, pendingCostImpact: 0, topPending: [] };

    const prompt = buildUserPrompt(empty, GOALS, '');
    expect(prompt).not.toContain('[id:]');
    expect(prompt).not.toContain('[id:undefined]');
  });
});
