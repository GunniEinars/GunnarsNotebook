/**
 * Relevance matching for the calendar watcher — mirrors inboxWatcher.test.ts.
 *
 * Uses the same shared matching engine as mail (`projectTextMatch.ts`), so a
 * meeting titled "M-Hús samræming" must be recognised exactly like the mail
 * with the same title already is.
 */

import { describe, it, expect } from 'vitest';
import {
  matchMeetingToProject,
  isCalendarPollDue,
  MIN_POLL_MINUTES,
  renderCalendarMatchesForPrompt,
  type CalendarMeeting,
  type CalendarMatch,
} from '../lib/calendarWatcher';
import type { ProjectRef } from '../lib/projectTextMatch';

const PROJECTS: ProjectRef[] = [
  { id: 'p-menning', name: 'Menningarhús í Skagafirði', projectNr: '25150001' },
  { id: 'p-olgerd', name: 'Ölgerðin', projectNr: '24090012' },
];

const meeting = (over: Partial<CalendarMeeting> = {}): CalendarMeeting => ({
  entryId: 'CAL-1',
  globalId: 'GLOBAL-1',
  subject: '',
  startAt: Date.now(),
  endAt: Date.now() + 3600_000,
  startText: '03.09.2026 10:00',
  location: '',
  organizerName: 'Sigurður Orri Steinþórsson',
  requiredAttendees: '',
  body: '',
  isRecurring: false,
  ...over,
});

describe('calendar relevance matching', () => {
  it('matches the same abbreviation mail already matches', () => {
    const hit = matchMeetingToProject(meeting({ subject: 'M-Hús samræmingarfundur' }), PROJECTS);
    expect(hit?.projectId).toBe('p-menning');
  });

  it('matches on the project number', () => {
    const hit = matchMeetingToProject(
      meeting({ subject: 'Verkfundur', body: 'Varðar verk 25150001.' }),
      PROJECTS
    );
    expect(hit?.projectId).toBe('p-menning');
  });

  it('matches when the project name appears in the location or attendee list', () => {
    const hit = matchMeetingToProject(
      meeting({ subject: 'Fundur', requiredAttendees: 'Team Ölgerðin' }),
      PROJECTS
    );
    expect(hit?.projectId).toBe('p-olgerd');
  });

  it('ignores a personal meeting naming no project', () => {
    expect(matchMeetingToProject(meeting({ subject: 'Dentist appointment' }), PROJECTS)).toBeNull();
  });

  it('returns null when there are no live projects', () => {
    expect(matchMeetingToProject(meeting({ subject: 'M-hús' }), [])).toBeNull();
  });
});

describe('the calendar poll interval', () => {
  it('never polls faster than its floor', () => {
    const last = Date.UTC(2026, 7, 28, 9, 0, 0);
    for (const bad of [0, 1, -5, NaN, undefined, null]) {
      expect(isCalendarPollDue(last, bad as any, last + (MIN_POLL_MINUTES - 1) * 60_000)).toBe(false);
    }
  });

  it('defaults to 60 minutes when unset', () => {
    const last = Date.UTC(2026, 7, 28, 9, 0, 0);
    expect(isCalendarPollDue(last, undefined, last + 59 * 60_000)).toBe(false);
    expect(isCalendarPollDue(last, undefined, last + 60 * 60_000)).toBe(true);
  });

  it('honours a shorter configured interval down to the floor', () => {
    const last = Date.UTC(2026, 7, 28, 9, 0, 0);
    expect(isCalendarPollDue(last, 15, last + 14 * 60_000)).toBe(false);
    expect(isCalendarPollDue(last, 15, last + 15 * 60_000)).toBe(true);
  });
});

describe('the planning-prompt block', () => {
  it('never asks the model to supply provider identity', () => {
    const match: CalendarMatch = {
      meeting: meeting({ subject: 'M-Hús samræmingarfundur', entryId: 'CAL-XYZ' }),
      projectId: 'p-menning',
      projectName: 'Menningarhús í Skagafirði',
      matchedOn: '"m-hús" (abbreviation)',
    };
    const rendered = renderCalendarMatchesForPrompt([match], 'p-menning');
    expect(rendered).toContain('M-Hús samræmingarfundur');
    // The occurrence key is application-owned. The old prompt printed the raw
    // EntryID and told the model to set it — the authority hole this closes.
    expect(rendered).not.toContain('CAL-XYZ');
    expect(rendered).not.toContain('outlookEntryId');
  });

  it('is a recommendation, never an instruction to create an event', () => {
    const match: CalendarMatch = {
      meeting: meeting({ subject: 'M-Hús samræmingarfundur' }),
      projectId: 'p-menning',
      projectName: 'Menningarhús í Skagafirði',
      matchedOn: '"m-hús" (abbreviation)',
    };
    const rendered = renderCalendarMatchesForPrompt([match], 'p-menning');

    // P1 — a model-authored event carries no occurrence identity, so the next
    // sync would duplicate it. The watcher must not hand the model that action.
    expect(rendered).toContain('NOT CREATION INSTRUCTIONS');
    expect(rendered).not.toMatch(/call create_event/i);
    expect(rendered).not.toMatch(/create_event/i);
    // The truthful route the user can take, named without the tool token (the
    // sync route must stay out of the autonomous write whitelist).
    expect(rendered).toMatch(/calendar sync preview and approval route/i);
    expect(rendered).toContain('Nothing has been written to Dagatal by this cycle');
  });

  it('is empty for a project with no matches', () => {
    expect(renderCalendarMatchesForPrompt([], 'p-menning')).toBe('');
  });
});
