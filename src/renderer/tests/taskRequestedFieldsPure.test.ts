/**
 * The deterministic reader behind the requested-field completeness gate.
 * Pure: no IPC, no clock of its own (the caller supplies `now`).
 */

import { describe, expect, it } from 'vitest';
import {
  endOfLocalDay,
  isRealIsoCalendarDate,
  readRequestedTaskFields,
} from '../lib/atlasRuntime/taskRequestedFields';

// 15 November 2026, midday — the reference day used for year-less arithmetic.
const NOW = new Date(2026, 10, 15, 12, 0, 0).getTime();

describe('readRequestedTaskFields — owner', () => {
  it('reads the live request shape ("ábyrgð Anna Jónsdóttir")', () => {
    const read = readRequestedTaskFields(
      'Búðu til verkþátt sem heitir "Steypa í kjallara 2", ábyrgð Anna Jónsdóttir, skiladagur 15.11.2026.',
      NOW
    );
    expect(read.owner.requested).toBe(true);
    expect(read.owner.candidates).toEqual(['Anna Jónsdóttir']);
    expect(read.owner.problem).toBeUndefined();
  });

  it('reads labelled English forms', () => {
    expect(
      readRequestedTaskFields('Create a task, assignee: Anna Jónsdóttir.', NOW).owner.candidates
    ).toEqual(['Anna Jónsdóttir']);
    expect(
      readRequestedTaskFields('Create a task, owner = Jón Jónsson.', NOW).owner.candidates
    ).toEqual(['Jón Jónsson']);
  });

  it('does not treat prose about responsibility as an owner request', () => {
    const read = readRequestedTaskFields(
      'Búðu til verkþátt um ábyrgð á brunavörnum í kjallara.',
      NOW
    );
    expect(read.owner.requested).toBe(false);
  });

  it('does not treat "ábyrgð: engin" as a person', () => {
    expect(readRequestedTaskFields('Búðu til verkþátt, ábyrgð: engin.', NOW).owner.requested).toBe(
      false
    );
  });

  it('reports two named people as ambiguous', () => {
    const read = readRequestedTaskFields(
      'Búðu til verkþátt, ábyrgð Anna Jónsdóttir og Jón Jónsson.',
      NOW
    );
    expect(read.owner.requested).toBe(true);
    expect(read.owner.problem).toBe('ambiguous');
    expect(read.owner.candidates).toEqual(
      expect.arrayContaining(['Anna Jónsdóttir', 'Jón Jónsson'])
    );
  });

  it('reports a label with no readable name instead of silently dropping it', () => {
    const read = readRequestedTaskFields('Búðu til verkþátt, ábyrgð: .', NOW);
    expect(read.owner.requested).toBe(true);
    expect(read.owner.problem).toBe('unreadable');
    expect(read.owner.candidates).toEqual([]);
  });
});

describe('readRequestedTaskFields — due date', () => {
  it('reads a labelled explicit date', () => {
    const read = readRequestedTaskFields('Búðu til verkþátt, skiladagur 15.11.2026.', NOW);
    expect(read.dueDate.requested).toBe(true);
    expect(read.dueDate.iso).toBe('2026-11-15');
    expect(read.dueDate.problem).toBeUndefined();
  });

  it('does not require a date when the message carries none', () => {
    const read = readRequestedTaskFields('Búðu til verkþátt, með skiladag.', NOW);
    expect(read.dueDate.requested).toBe(false);
  });

  it('does not treat an unlabelled date as the task deadline', () => {
    const read = readRequestedTaskFields('Búðu til verkþátt fyrir fundinn 15.11.2026.', NOW);
    expect(read.dueDate.requested).toBe(false);
  });

  it('reports an impossible calendar day as invalid', () => {
    const read = readRequestedTaskFields('Búðu til verkþátt, skiladagur 31.02.2026.', NOW);
    expect(read.dueDate.requested).toBe(true);
    expect(read.dueDate.problem).toBe('invalid');
    expect(read.dueDate.scan?.invalidDates[0]?.matched).toBe('31.02.2026');
  });

  it('reports two distinct days as ambiguous', () => {
    const read = readRequestedTaskFields(
      'Búðu til verkþátt, skiladagur 15.11.2026 eða 20.11.2026.',
      NOW
    );
    expect(read.dueDate.requested).toBe(true);
    expect(read.dueDate.problem).toBe('ambiguous');
  });

  it('does not turn a month-only phrase into an invented day', () => {
    const read = readRequestedTaskFields('Búðu til verkþátt, skiladagur í byrjun október.', NOW);
    // "í byrjun október" is not a calendar day, so it is not a requested
    // deadline the app should satisfy with a guessed date.
    expect(read.dueDate.requested).toBe(false);
  });

  it('is silent off-chat', () => {
    const read = readRequestedTaskFields(undefined, NOW);
    expect(read.owner.requested).toBe(false);
    expect(read.dueDate.requested).toBe(false);
  });
});

describe('calendar helpers', () => {
  it('builds local end-of-day for a real day and rejects an impossible one', () => {
    const ms = endOfLocalDay('2026-11-15');
    expect(ms).toBeDefined();
    const date = new Date(ms as number);
    expect([date.getFullYear(), date.getMonth(), date.getDate()]).toEqual([2026, 10, 15]);
    expect([date.getHours(), date.getMinutes(), date.getSeconds()]).toEqual([23, 59, 59]);
    expect(endOfLocalDay('2026-02-31')).toBeUndefined();
  });

  it('validates ISO calendar days without normalising overflow', () => {
    expect(isRealIsoCalendarDate('2026-11-15')).toBe(true);
    expect(isRealIsoCalendarDate('2026-02-31')).toBe(false);
    expect(isRealIsoCalendarDate('2026-02-28T10:00:00')).toBe(true);
    expect(isRealIsoCalendarDate('15.11.2026')).toBe(false);
  });
});
