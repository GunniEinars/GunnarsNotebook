/**
 * The calendar sense — the deterministic half of "look at my meetings".
 *
 * Everything here is the APP's work, never the model's: a relative phrase
 * becomes explicit epoch bounds, and the difference against Dagatal is
 * Outlook entries MINUS events already carrying the same stable Outlook
 * identity. These tests pin the rules that must not drift:
 *
 *   • backward windows ("yesterday") resolve to yesterday — not to the
 *     forward-only window the autonomous watcher uses;
 *   • "missing" is decided by `outlookEntryId` alone — never by title or time,
 *     which two legitimate meetings can share;
 *   • a meeting two projects could claim is ambiguous and is never assigned.
 */

import { describe, it, expect } from 'vitest';
import {
  resolveCalendarWindow,
  computeCalendarDiff,
  associateMeeting,
  eventPayloadForMeeting,
  buildEventsIndex,
  renderCalendarAnalysis,
  MAX_WINDOW_DAYS,
} from '../lib/calendarSense';
import type { CalendarMeeting } from '../lib/calendarWatcher';
import type { ProjectRef } from '../lib/projectTextMatch';

const NOW = new Date(2026, 8, 23, 14, 30, 0, 0).getTime(); // Wed 23 Sep 2026 14:30 local
const DAY = 86_400_000;

function meeting(overrides: Partial<CalendarMeeting> = {}): CalendarMeeting {
  return {
    entryId: 'ENTRY-1',
    globalId: 'GLOBAL-1',
    subject: 'Samræmingarfundur',
    startAt: NOW + 3_600_000,
    endAt: NOW + 7_200_000,
    startText: '23.09.2026 15:30',
    location: 'Verkís',
    organizerName: 'Gunnar',
    requiredAttendees: 'Jón; Anna',
    body: 'Dagskrá: staða.',
    isRecurring: false,
    ...overrides,
  };
}

const projectA: ProjectRef = { id: 'pA', name: 'Menningarhús', projectNr: '24017' };
const projectB: ProjectRef = { id: 'pB', name: 'Borgartún 12', projectNr: '22104' };

describe('window resolution — the app computes, the model never does', () => {
  it('today is the whole local day, not "now onwards"', () => {
    const w = resolveCalendarWindow({ range: 'today' }, NOW);
    expect(new Date(w.startMs).getHours()).toBe(0);
    expect(new Date(w.startMs).getMinutes()).toBe(0);
    expect(new Date(w.endMs).getHours()).toBe(23);
    expect(w.endMs - w.startMs).toBe(DAY - 1);
  });

  it('today_so_far ends at now', () => {
    const w = resolveCalendarWindow({ range: 'today_so_far' }, NOW);
    expect(w.startMs).toBe(new Date(2026, 8, 23).getTime());
    expect(w.endMs).toBe(NOW);
  });

  it('yesterday is BACKWARD — the case the forward-only watcher cannot answer', () => {
    const w = resolveCalendarWindow({ range: 'yesterday' }, NOW);
    expect(w.startMs).toBe(new Date(2026, 8, 22).getTime());
    expect(w.endMs).toBe(new Date(2026, 8, 23).getTime() - 1);
  });

  it('tomorrow starts at the next local midnight', () => {
    const w = resolveCalendarWindow({ range: 'tomorrow' }, NOW);
    expect(w.startMs).toBe(new Date(2026, 8, 24).getTime());
    expect(w.endMs).toBe(new Date(2026, 8, 25).getTime() - 1);
  });

  it('last N days includes today', () => {
    const w = resolveCalendarWindow({ range: 'last_days', days: 3 }, NOW);
    expect(w.startMs).toBe(new Date(2026, 8, 21).getTime());
    expect(w.endMs).toBe(NOW);
  });

  it('next N days starts today and clamps the count', () => {
    const w = resolveCalendarWindow({ range: 'next_days', days: 999 }, NOW);
    expect(w.startMs).toBe(new Date(2026, 8, 23).getTime());
    expect(w.endMs).toBe(new Date(2026, 8, 23 + 60).getTime() - 1);
  });

  it('an explicit ISO range resolves to local day bounds', () => {
    const w = resolveCalendarWindow({ range: 'explicit', startDate: '2026-09-01', endDate: '2026-09-03' }, NOW);
    expect(w.startMs).toBe(new Date(2026, 8, 1).getTime());
    expect(w.endMs).toBe(new Date(2026, 8, 4).getTime() - 1);
  });

  it('an explicit range is bounded, not unbounded', () => {
    const w = resolveCalendarWindow({ range: 'explicit', startDate: '2026-01-01', endDate: '2026-12-31' }, NOW);
    expect(w.endMs).toBeLessThanOrEqual(new Date(2026, 0, 1 + MAX_WINDOW_DAYS).getTime() - 1);
  });

  it('refuses an unparseable or reversed explicit range instead of guessing', () => {
    expect(() => resolveCalendarWindow({ range: 'explicit', startDate: '1. september' }, NOW)).toThrow();
    expect(() =>
      resolveCalendarWindow({ range: 'explicit', startDate: '2026-09-10', endDate: '2026-09-01' }, NOW),
    ).toThrow();
  });
});

describe('association — the existing engine, four answers', () => {
  const ctx = { projects: [projectA, projectB], knownContacts: new Map<string, string[]>(), threadProjects: new Map<string, string>() };

  it('matches a meeting by project number', () => {
    const assoc = associateMeeting(meeting({ subject: '24017 Menningarhús — hönnunarfundur' }), ctx);
    expect(assoc.state).toBe('trusted');
    expect(assoc.projectId).toBe('pA');
  });

  it('matches by project name', () => {
    const assoc = associateMeeting(meeting({ subject: 'Menningarhús samræming' }), ctx);
    expect(assoc.state).toBe('trusted');
    expect(assoc.projectId).toBe('pA');
  });

  it('two projects named in one meeting is ambiguous, never a coin flip', () => {
    const assoc = associateMeeting(meeting({ subject: 'Menningarhús og Borgartún 12 sameiginlegur fundur' }), ctx);
    expect(assoc.state).toBe('ambiguous');
    expect(assoc.projectId).toBeNull();
    expect(assoc.candidates.map((c) => c.projectId).sort()).toEqual(['pA', 'pB']);
  });

  it('no project signal is unresolved, not assigned to everything', () => {
    const assoc = associateMeeting(meeting({ subject: 'Hádegisverður' }), ctx);
    expect(assoc.state).toBe('unresolved');
    expect(assoc.projectId).toBeNull();
  });
});

describe('the diff — Outlook minus events by identity', () => {
  const meetingA = meeting({ entryId: 'E-A', subject: '24017 samræming' });
  const meetingMissing = meeting({ entryId: 'E-M', subject: '24017 hönnunarfundur' });
  const meetingAmbiguous = meeting({ entryId: 'E-X', subject: 'Menningarhús og Borgartún 12' });
  const meetingPlain = meeting({ entryId: 'E-P', subject: 'Hádegisverður' });

  const associations = [
    { state: 'trusted' as const, projectId: 'pA', projectName: 'Menningarhús', matchedOn: 'project number', candidates: [] },
    { state: 'trusted' as const, projectId: 'pA', projectName: 'Menningarhús', matchedOn: 'project number', candidates: [] },
    { state: 'ambiguous' as const, projectId: null, projectName: '', matchedOn: 'two', candidates: [{ projectId: 'pA', projectName: 'A' }, { projectId: 'pB', projectName: 'B' }] },
    { state: 'unresolved' as const, projectId: null, projectName: '', matchedOn: 'none', candidates: [] },
  ];

  it('counts exactly, and marks only the identity-match as already in Dagatal', () => {
    const diff = computeCalendarDiff({
      meetings: [meetingA, meetingMissing, meetingAmbiguous, meetingPlain],
      associations,
      eventsByProject: new Map([['pA', new Map([['E-A', 'ev-1']])]]),
    });
    expect(diff.total).toBe(4);
    expect(diff.projectMatched).toBe(2);
    expect(diff.alreadyInDagatal).toBe(1);
    expect(diff.missing.map((r) => r.meeting.entryId)).toEqual(['E-M']);
    expect(diff.ambiguous).toHaveLength(1);
    expect(diff.unmatched).toBe(1);
  });

  it('identity is the provider id — title and time are NOT enough', () => {
    // The same title at the same hour, with a DIFFERENT provider id: a second
    // real occurrence. Matching on title/time would silently skip it.
    const twin = meeting({ entryId: 'E-TWIN', subject: meetingA.subject, startAt: meetingA.startAt });
    const diff = computeCalendarDiff({
      meetings: [twin],
      associations: [associations[0]],
      eventsByProject: new Map([['pA', new Map([['E-A', 'ev-1']])]]),
    });
    expect(diff.alreadyInDagatal).toBe(0);
    expect(diff.missing).toHaveLength(1);
  });

  it('a project-scoped diff still reports other projects as ambiguous/unmatched, never re-homes them', () => {
    const foreign = meeting({ entryId: 'E-B', subject: '22104 Borgartún 12 fundur' });
    const foreignAssoc = {
      state: 'trusted' as const,
      projectId: 'pB',
      projectName: 'Borgartún 12',
      matchedOn: 'project number',
      candidates: [],
    };
    const diff = computeCalendarDiff({
      meetings: [meetingMissing, foreign],
      associations: [associations[1], foreignAssoc],
      eventsByProject: new Map(),
      projectId: 'pA',
    });
    expect(diff.missing.map((r) => r.meeting.entryId)).toEqual(['E-M']);
    expect(diff.rows.find((r) => r.meeting.entryId === 'E-B')).toBeUndefined();
  });

  it('buildEventsIndex drops events with no provider identity', () => {
    const index = buildEventsIndex([
      { id: 'ev-1', outlookEntryId: 'E-A' },
      { id: 'ev-2', outlookEntryId: null },
      { id: 'ev-3' },
    ]);
    expect(index.get('E-A')).toBe('ev-1');
    expect(index.size).toBe(1);
  });
});

describe('the payload written to Dagatal', () => {
  it('carries the stable Outlook identity and the local date/time encoding', () => {
    const m = meeting({ entryId: 'E-9', subject: '24017 samræming', startAt: new Date(2026, 8, 24, 13, 0).getTime(), endAt: new Date(2026, 8, 24, 14, 0).getTime() });
    const payload = eventPayloadForMeeting(m, 'pA');
    expect(payload.outlookEntryId).toBe('E-9');
    expect(payload.projectId).toBe('pA');
    expect(payload.startTime).toBe('13:00');
    expect(payload.endTime).toBe('14:00');
    expect(payload.startDate).toBe(new Date(2026, 8, 24, 13, 0).getTime());
    expect(payload.attendees).toEqual(['Jón', 'Anna']);
    expect(payload.type).toBe('meeting');
  });
});

describe('the rendered report states the computed numbers', () => {
  it('names missing, already-in-Dagatal and ambiguous separately', () => {
    const missingRow = {
      meeting: meeting({ entryId: 'E-1', subject: '24017 samræming' }),
      state: 'missing' as const,
      projectId: 'pA',
      projectName: 'Menningarhús',
      matchedOn: 'project number 24017',
      candidates: [],
    };
    const ambiguousRow = {
      meeting: meeting({ entryId: 'E-2', subject: 'Menningarhús og Borgartún 12' }),
      state: 'ambiguous' as const,
      projectId: null,
      projectName: '',
      matchedOn: 'two projects',
      candidates: [
        { projectId: 'pA', projectName: 'Menningarhús' },
        { projectId: 'pB', projectName: 'Borgartún 12' },
      ],
    };
    const text = renderCalendarAnalysis({
      ok: true,
      reason: '',
      window: resolveCalendarWindow({ range: 'today' }, NOW),
      read: { ok: true, reason: '', meetings: [], complete: true, truncated: false, scanned: 0, ingested: 0, refreshed: 0, failed: 0 },
      diff: {
        rows: [missingRow, ambiguousRow],
        total: 2,
        projectMatched: 1,
        alreadyInDagatal: 0,
        missing: [missingRow],
        blocked: [],
        ambiguous: [ambiguousRow],
        unmatched: 0,
      },
    });
    expect(text).toContain('1 missing');
    expect(text).toContain('could belong to: Menningarhús / Borgartún 12');
    expect(text).toContain('NOT in Dagatal');
  });

  it('says when the window was not proven fully covered', () => {
    const text = renderCalendarAnalysis({
      ok: true,
      reason: '',
      window: resolveCalendarWindow({ range: 'today' }, NOW),
      read: { ok: true, reason: '', meetings: [], complete: false, truncated: true, scanned: 1, ingested: 1, refreshed: 0, failed: 0 },
      diff: {
        rows: [],
        total: 0,
        projectMatched: 0,
        alreadyInDagatal: 0,
        missing: [],
        blocked: [],
        ambiguous: [],
        unmatched: 0,
      },
    });
    expect(text).toContain('did NOT prove the whole window was covered');
  });
});
