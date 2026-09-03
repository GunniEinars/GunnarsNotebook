/**
 * The cheap half of Atlas's chat narration — a one-line summary of a routine
 * write built from fields already sitting in the action log, no extra model
 * call. Real judgment-call prose still comes from the model via
 * send_telegram_message (atlasMessenger.ts); this is only ever for the
 * mechanical "I did X" confirmations reportResult() already logs.
 */

import { describe, it, expect } from 'vitest';
import { buildRoutineNarration } from '../lib/autonomousAgent/reportingLayer';
import type { AgentActionLogEntry } from '../lib/autonomousAgent/types';

function entry(over: Partial<AgentActionLogEntry> = {}): AgentActionLogEntry {
  return {
    id: 'log_1',
    timestamp: Date.now(),
    projectId: 'p1',
    projectName: 'Menningarhúsið í Skagafirði',
    goalId: 'g1',
    toolName: 'create_task',
    argsSummary: 'title: Steypuvinna',
    result: 'success',
    resultSummary: 'Created "Steypuvinna" due 2026-09-10',
    relatedTaskId: 't1',
    reasoning: 'Concrete pour needs a tracked task',
    ...over,
  };
}

describe('buildRoutineNarration', () => {
  it('names the project and echoes the result summary', () => {
    const text = buildRoutineNarration(entry());
    expect(text).toBe(
      'Created a task in **Menningarhúsið í Skagafirði**: Created "Steypuvinna" due 2026-09-10'
    );
  });

  it('maps every known significant tool to a human verb', () => {
    const cases: [string, string][] = [
      ['create_task', 'Created a task'],
      ['create_event', 'Added a calendar event'],
      ['create_note', 'Added a note'],
      ['update_project', 'Updated the project'],
      ['create_rfi', 'Logged a new RFI'],
      ['update_rfi', 'Updated an RFI'],
      ['create_risk', 'Logged a new risk'],
      ['update_risk', 'Updated a risk'],
      ['create_change_order', 'Logged a change order'],
      ['update_change_order', 'Updated a change order'],
      ['create_submittal', 'Logged a submittal'],
      ['update_submittal', 'Updated a submittal'],
      ['create_transmittal', 'Logged a transmittal'],
    ];
    for (const [toolName, verb] of cases) {
      expect(buildRoutineNarration(entry({ toolName, resultSummary: '' }))).toBe(
        `${verb} in **Menningarhúsið í Skagafirði**.`
      );
    }
  });

  it('falls back to a readable tool name for anything unmapped, rather than dropping it', () => {
    const text = buildRoutineNarration(entry({ toolName: 'update_bidder', resultSummary: '' }));
    expect(text).toBe('Ran update bidder in **Menningarhúsið í Skagafirði**.');
  });

  it('omits the project clause when no project name is known', () => {
    const text = buildRoutineNarration(entry({ projectName: '', resultSummary: '' }));
    expect(text).toBe('Created a task.');
  });

  it('drops the trailing period when a result summary is present, never doubling punctuation', () => {
    const text = buildRoutineNarration(entry({ resultSummary: 'Done.' }));
    expect(text.endsWith('Done.')).toBe(true);
    expect(text.endsWith('Done..')).toBe(false);
  });
});
