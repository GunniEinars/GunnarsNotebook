/**
 * V-10 — the meeting analysis function is analysis only.
 *
 * Removing the `create_note` timer makes the caller unreachable, but the write
 * lived inside `processMeetingNoteWithAI` itself. The recurring failure in this
 * repository is a capability that is merely unreachable being re-wired later,
 * so containment removes the write as well: the function still analyses and
 * still RETURNS the findings, and it persists nothing.
 *
 * The processor is mocked so no model runs; the tracker, project-state manager
 * and durable-state adapter are the real ones, which is what makes "it wrote
 * nothing" a statement about the production code rather than about a mock.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const DECISIONS_KEY = 'gunnars_notebook_decisions_actions';
const PROJECT_STATE_KEY = 'gunnars_notebook_projects';

const ANALYSIS = {
  summary: 'Fundur um steypu.',
  decisions: [{ text: 'Steypt verður á mánudag.', status: 'recorded' as const }],
  actions: [{ task: 'Panta steypu', owner: 'Jón', status: 'pending' as const, isNew: true }],
  risks: ['Veður gæti tafið'],
  stakeholders: ['Jón'],
};

const { processMeetingNote, updateBriefWithMeeting } = vi.hoisted(() => ({
  processMeetingNote: vi.fn(),
  updateBriefWithMeeting: vi.fn(),
}));

vi.mock('../lib/meetingNoteProcessor', () => ({
  processMeetingNote,
  MeetingNoteProcessor: { getInstance: () => ({ processMeetingNote }) },
}));

// The brief update is a separate, independently authorised capability
// (`PlaybookEngine` still uses it). Here it is spied so the purity test can
// prove the ANALYSIS function no longer calls it, without removing it.
vi.mock('../lib/livingProjectBrief', () => ({
  livingBrief: {},
  initializeProjectBrief: vi.fn(),
  updateBriefWithMeeting,
  getFormattedBrief: vi.fn(() => ''),
}));

let appStateWrites: Array<{ key: string; value: string }> = [];

const invoke = vi.fn(async (command: string, args: any) => {
  if (command === 'appState:set') {
    appStateWrites.push(args);
    return true;
  }
  return null;
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

beforeEach(() => {
  appStateWrites = [];
  processMeetingNote.mockReset();
  processMeetingNote.mockResolvedValue(ANALYSIS);
  updateBriefWithMeeting.mockReset();
  invoke.mockClear();
  localStorage.clear();
});

describe('V-10 — processMeetingNoteWithAI persists nothing', () => {
  it('P1 — still analyses and returns the findings', async () => {
    const { processMeetingNoteWithAI } = await import('../lib/aiIntegration');

    const analysis = await processMeetingNoteWithAI(
      'Fundur: ákveðið að steypa.',
      PROJECT,
      '2026-10-28',
      'note-1'
    );

    expect(analysis).toEqual(ANALYSIS);
    expect(processMeetingNote).toHaveBeenCalledTimes(1);
  });

  it('P2 — writes no tracker row, no project counter, no app_state and no localStorage', async () => {
    const { processMeetingNoteWithAI } = await import('../lib/aiIntegration');
    const { decisionTracker } = await import('../lib/decisionActionTracker');

    await processMeetingNoteWithAI('Fundur: ákveðið að steypa.', PROJECT, '2026-10-28', 'note-1');

    expect(appStateWrites).toHaveLength(0);
    expect(localStorage.getItem(DECISIONS_KEY)).toBeNull();
    expect(localStorage.getItem(PROJECT_STATE_KEY)).toBeNull();
    expect(decisionTracker.getDecisions(PROJECT)).toHaveLength(0);
    expect(decisionTracker.getActions(PROJECT)).toHaveLength(0);
    expect(updateBriefWithMeeting).not.toHaveBeenCalled();
  });
});
