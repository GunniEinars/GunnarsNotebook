/**
 * The cheap half of Atlas's chat narration — a one-line summary of a routine
 * write built from fields already sitting in the action log, no extra model
 * call. Real judgment-call prose still comes from the model via
 * send_telegram_message (atlasMessenger.ts).
 *
 * The first version only ever said WHAT happened ("created a task") — every
 * write already carries the model's own `reasoning` (`plan.reasoning`, the
 * 1-2 sentence justification required by the planning prompt's JSON schema),
 * and not appending it is exactly the "narrates a log instead of talking to
 * you" complaint. It's still zero extra model cost — the reasoning was
 * generated for the plan step regardless of whether anything reads it.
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
    reasoning: '',
    ...over,
  };
}

describe('buildRoutineNarration — the action clause', () => {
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
    // Deliberately a name no tool has, not a real one: this case previously used
    // `update_bidder`, which has since been given a proper phrase — a test that
    // borrows a real tool to stand for "unmapped" stops testing the fallback the
    // moment that tool is mapped, and then reads as a regression instead of a
    // fixed gap.
    const text = buildRoutineNarration(entry({ toolName: 'frobnicate_widget', resultSummary: '' }));
    expect(text).toBe('Ran frobnicate widget in **Menningarhúsið í Skagafirði**.');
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

describe('buildRoutineNarration — the "why" clause', () => {
  it('appends the model\'s own reasoning after the action, so the line says WHY not just WHAT', () => {
    const text = buildRoutineNarration(
      entry({ reasoning: 'The RFI answer pushes the concrete pour to Monday' })
    );
    expect(text).toBe(
      'Created a task in **Menningarhúsið í Skagafirði**: Created "Steypuvinna" due 2026-09-10' +
        ' — The RFI answer pushes the concrete pour to Monday'
    );
  });

  it('says only the action when there is no reasoning at all', () => {
    const text = buildRoutineNarration(entry({ reasoning: '' }));
    expect(text).toBe('Created a task in **Menningarhúsið í Skagafirði**: Created "Steypuvinna" due 2026-09-10');
  });

  it('drops a reasoning string too short to say anything real', () => {
    const text = buildRoutineNarration(entry({ reasoning: 'routine' }));
    expect(text).not.toContain('—');
  });

  it('drops reasoning that just restates the result summary verbatim', () => {
    const text = buildRoutineNarration(
      entry({ resultSummary: 'Task created', reasoning: 'Task created' })
    );
    expect(text).toBe('Created a task in **Menningarhúsið í Skagafirði**: Task created');
  });
});
