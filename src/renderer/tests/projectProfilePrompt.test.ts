/**
 * The durable per-project profile (lib/projectProfile.ts) must actually reach
 * the planning prompt, and Minni must actually reach the LOOP's prompt too —
 * `loadRelevantMemories`/`formatMemoriesForPrompt` were only ever called from
 * the interactive-chat path (agentController.ts); the autonomous loop wrote
 * decisions via extractMemory() but never read them back. buildUserPrompt now
 * takes the pre-formatted memories string as a plain param (same pattern as
 * agentHistory/pendingIntents), so this test exercises it without any IPC.
 */

import { describe, it, expect } from 'vitest';
import { buildUserPrompt } from '../lib/autonomousAgent/planningLayer';
import type { AgentObservation, AgentGoal } from '../lib/autonomousAgent/types';

function baseObservation(): AgentObservation {
  return {
    projectId: 'p1',
    projectName: 'Menningarhúsið',
    taskSummary: { total: 0, todo: 0, inProgress: 0, done: 0, overdue: 0 },
    deadlineSummary: { upcoming7d: 0, upcoming30d: 0, overdue: 0 },
    docSummary: { kbCount: 0, folderAttached: false, docCount: 0 },
    briefSummary: { hasBrief: false, phase: 'unknown', lastUpdated: null },
    stalledItems: 0,
    recentChanges: 0,
    overdueTasks: [],
    stalledTasks: [],
    upcomingTasks: [],
    rfiSummary: { openCount: 0, overdueCount: 0, topOverdue: [] },
    transmittalSummary: { pendingCount: 0, topPending: [] },
    riskSummary: { openCount: 0, criticalCount: 0, highCount: 0, topRisks: [] },
    submittalSummary: { pendingReviewCount: 0, overdueCount: 0, topOverdue: [] },
    changeOrderSummary: { pendingCount: 0, stalePendingCount: 0, pendingCostImpact: 0, topPending: [] },
    procurementSummary: { packageCount: 0, packagesAtRisk: 0, bidsExpiringSoon: 0, bidsExpired: 0, overdueQueries: 0, topSignals: [] },
    coordinationSummary: { interfaceCount: 0, blockedCount: 0, overdueCount: 0, dueSoonCount: 0, gateAtRiskCount: 0, nextGate: null, topSignals: [] },
    urgencyScore: 0,
    healthScore: 100,
  };
}

const GOALS: AgentGoal[] = [
  { id: 'g1', projectId: 'p1', description: 'Keep the register current', status: 'active', createdAt: 0, updatedAt: 0, steps: [] },
];

describe('PROJECT PROFILE section', () => {
  it('is absent when no profile is set', () => {
    const prompt = buildUserPrompt(baseObservation(), GOALS, '');
    expect(prompt).not.toContain('PROJECT PROFILE');
  });

  it('renders when a profile is set, and is guaranteed (not ranked/capped)', () => {
    const obs = baseObservation();
    obs.projectProfile = {
      contractType: 'Fixed-price ÍST 35',
      clientDisposition: 'Formal, expects everything in writing',
      currentPhase: 'Construction',
      priorityNotes: 'Watch cost variance closely',
    };
    const prompt = buildUserPrompt(obs, GOALS, '');
    expect(prompt).toContain('PROJECT PROFILE');
    expect(prompt).toContain('Fixed-price ÍST 35');
    expect(prompt).toContain('Formal, expects everything in writing');
    expect(prompt).toContain('Construction');
    expect(prompt).toContain('Watch cost variance closely');
  });

  it('appears before OVERDUE TASKS, not buried in the volatile register sections', () => {
    const obs = baseObservation();
    obs.projectProfile = { contractType: 'Unit-rate' };
    const prompt = buildUserPrompt(obs, GOALS, '');
    expect(prompt.indexOf('PROJECT PROFILE')).toBeLessThan(prompt.indexOf('OVERDUE TASKS'));
  });
});

describe('Minni (RECENT ATLAS DECISIONS) section in the loop prompt', () => {
  it('is absent when there is nothing to recall', () => {
    const prompt = buildUserPrompt(baseObservation(), GOALS, '', undefined, undefined, undefined, 1, '', '', '');
    expect(prompt).not.toContain('RECENT ATLAS DECISIONS');
  });

  it('renders the pre-formatted memories block when supplied', () => {
    const memories = '1. [DECISION] Raised RFI-004 for steel connection detail: ...';
    const prompt = buildUserPrompt(baseObservation(), GOALS, '', undefined, undefined, undefined, 1, '', '', memories);
    expect(prompt).toContain('RECENT ATLAS DECISIONS');
    expect(prompt).toContain('Raised RFI-004 for steel connection detail');
  });
});
