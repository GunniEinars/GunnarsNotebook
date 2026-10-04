/**
 * ATLAS RUNTIME STAGE 6 — PHASE 0D: MINNI (model-generated memory) IS RETIRED.
 *
 * FROZEN FUTURE CONTRACT (architecture §11.1, §6 "F"):
 *   • No new model-generated Minni writes — the loop's `extractMemory` writer is
 *     stopped.
 *   • Legacy `atlas_memory` rows stay readable, but Minni is REMOVED from the
 *     chat memory section and from the loop's `RECENT ATLAS DECISIONS` section.
 *   • Minni is not a bundle producer.
 *
 * CURRENT v3.79.18 BEHAVIOUR (the defect):
 *   `agentController` loads memories and injects them as `## Atlas memory`;
 *   `planningLayer.buildUserPrompt` renders `RECENT ATLAS DECISIONS`;
 *   `AutonomousAgent` still calls `extractMemory` every cycle.
 *
 * The assertions below encode the FUTURE contract, so they are RED today.
 * Expected green phase: Phase 4 (architecture §31).
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildAtlasChatPrompt } from '../lib/atlasPrompt';
import { buildUserPrompt } from '../lib/autonomousAgent/planningLayer';
import type { AgentObservation, AgentGoal } from '../lib/autonomousAgent/types';

const AUTONOMOUS_AGENT = join(
  process.cwd(),
  'src',
  'renderer',
  'lib',
  'autonomousAgent',
  'AutonomousAgent.ts'
);

const baseCtx = {
  today: '2026-10-04',
  dayOfWeek: 'Sunday',
  tomorrow: '2026-10-05',
  time: '13:00',
  nextDays: 'Mon 5, Tue 6',
};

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
    changeOrderSummary: {
      pendingCount: 0,
      stalePendingCount: 0,
      pendingCostImpact: 0,
      topPending: [],
    },
    procurementSummary: {
      packageCount: 0,
      packagesAtRisk: 0,
      bidsExpiringSoon: 0,
      bidsExpired: 0,
      overdueQueries: 0,
      topSignals: [],
    },
    coordinationSummary: {
      interfaceCount: 0,
      blockedCount: 0,
      overdueCount: 0,
      dueSoonCount: 0,
      gateAtRiskCount: 0,
      nextGate: null,
      topSignals: [],
    },
    urgencyScore: 0,
    healthScore: 100,
  };
}

const GOALS: AgentGoal[] = [
  {
    id: 'g1',
    projectId: 'p1',
    description: 'Keep the register current',
    status: 'active',
    createdAt: 0,
    updatedAt: 0,
    steps: [],
  },
];

describe('chat surface — Minni is not ambient (RED — Phase 4)', () => {
  it('buildAtlasChatPrompt renders no `## Atlas memory` section', () => {
    const prompt = buildAtlasChatPrompt({
      mode: 'cloud',
      context: {
        ...baseCtx,
        memory: '1. [DECISION] MODEL-GENERATED MINNI PROSE FROM A PAST CYCLE',
      },
    } as any);

    expect(prompt).not.toContain('## Atlas memory');
    expect(prompt).not.toContain('MODEL-GENERATED MINNI PROSE FROM A PAST CYCLE');
  });
});

describe('loop surface — Minni is not ambient (RED — Phase 4)', () => {
  it('buildUserPrompt renders no `RECENT ATLAS DECISIONS` section', () => {
    const prompt = buildUserPrompt(
      baseObservation(),
      GOALS,
      '',
      undefined,
      undefined,
      undefined,
      1,
      '',
      '',
      '1. [DECISION] MODEL-GENERATED MINNI PROSE FROM A PAST CYCLE'
    );

    expect(prompt).not.toContain('RECENT ATLAS DECISIONS');
    expect(prompt).not.toContain('MODEL-GENERATED MINNI PROSE FROM A PAST CYCLE');
  });
});

describe('the model-memory writer is stopped (RED — Phase 4)', () => {
  it('AutonomousAgent has no dependency on the atlasMemory model-memory writer', () => {
    const src = readFileSync(AUTONOMOUS_AGENT, 'utf8');

    // Writer-surface names, bounded to the atlasMemory.ts exports. A rename of
    // the writer must not let Phase 4 evade the writer-dependency contract.
    for (const writer of ['extractMemory', 'extractMemories', 'recordMemory']) {
      expect(
        src,
        `AutonomousAgent still references the model Minni writer \`${writer}\``
      ).not.toContain(writer);
    }

    // The module import path. This file's ONLY atlasMemory dependency is the
    // writer, so its reference must disappear with the writer. This probe is
    // deliberately scoped to the autonomous writer in THIS file: legacy
    // `atlas_memory` rows stay readable, so reads elsewhere (planningLayer's
    // `loadRelevantMemories` / `formatMemoriesForPrompt`, agentController) are
    // NOT forbidden here.
    expect(
      src,
      'AutonomousAgent still imports from the atlasMemory model-memory module'
    ).not.toContain('atlasMemory');
  });
});
