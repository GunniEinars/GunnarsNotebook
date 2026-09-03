/**
 * The model has no way to know a send_telegram_message call lands as a live
 * chat bubble versus a phone push unless the planning prompt tells it — and
 * without that, it kept defaulting to "only emergencies" regardless of the
 * new presence-aware delivery ladder. This pins that the per-cycle prompt
 * actually carries a USER PRESENCE line, and that it reflects the real
 * resolved state rather than always saying the same thing.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { buildUserPrompt } from '../lib/autonomousAgent/planningLayer';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import type { AgentObservation, AgentGoal } from '../lib/autonomousAgent/types';

function observation(): AgentObservation {
  return {
    projectId: 'p1',
    projectName: 'Ölgerðin',
    taskSummary: { total: 0, todo: 0, inProgress: 0, done: 0, overdue: 0 },
    deadlineSummary: { upcoming7d: 0, upcoming30d: 0, overdue: 0 },
    docSummary: { kbCount: 0, folderAttached: false, docCount: 0 },
    briefSummary: { hasBrief: true, phase: 'design', lastUpdated: null },
    stalledItems: 0,
    recentChanges: 0,
    overdueTasks: [],
    stalledTasks: [],
    upcomingTasks: [],
    rfiSummary: { openCount: 0, overdueCount: 0, topOverdue: [] },
    transmittalSummary: { pendingCount: 0, topPending: [] },
    urgencyScore: 0,
  } as unknown as AgentObservation;
}

const GOALS: AgentGoal[] = [{ id: 'g1', projectId: 'p1', description: 'stay healthy', status: 'active' } as AgentGoal];

beforeEach(() => {
  useAiSettingsStore.setState({ userPresence: 'auto' });
});

describe('presence line in the planning prompt', () => {
  it('tells the model it is being watched live when At Desk is forced', () => {
    useAiSettingsStore.setState({ userPresence: 'atDesk' });
    const prompt = buildUserPrompt(observation(), GOALS, '');
    expect(prompt).toContain('USER PRESENCE: at their desk right now, watching this chat live');
    expect(prompt).toContain('use it freely to share real findings and conclusions');
  });

  it('tells the model messages go to the phone when Away is forced', () => {
    useAiSettingsStore.setState({ userPresence: 'away' });
    const prompt = buildUserPrompt(observation(), GOALS, '');
    expect(prompt).toContain('USER PRESENCE: away from the computer');
    expect(prompt).toContain('reserve it for things that actually need their attention now');
  });

  it('changes with the setting rather than always saying the same thing', () => {
    useAiSettingsStore.setState({ userPresence: 'atDesk' });
    const atDesk = buildUserPrompt(observation(), GOALS, '');
    useAiSettingsStore.setState({ userPresence: 'away' });
    const away = buildUserPrompt(observation(), GOALS, '');
    expect(atDesk).not.toBe(away);
  });
});
