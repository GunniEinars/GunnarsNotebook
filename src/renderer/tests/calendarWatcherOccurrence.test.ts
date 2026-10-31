/**
 * M2-B1 — the calendar WATCHER uses the same occurrence identity as the
 * calendar sense. A shared module is not enough: the watcher's own seen-set and
 * already-synced check are exercised here through the real `pollCalendar`.
 *
 * M2-B1 corrective (P1) — a watcher match is a RECOMMENDATION. These tests drive
 * the real production seams (`pollCalendar` → `renderCalendarMatchesForPrompt` →
 * the execution-time guard) and never assert against a rewritten string constant
 * alone.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const provider = vi.hoisted(() => ({
  events: [] as Array<{ id: string; outlookEntryId?: string | null }>,
}));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: vi.fn(async (command: string) => {
      if (command === 'project:list') {
        return [{ id: 'pA', name: 'Menningarhús', projectNr: '24017', status: 'active' }];
      }
      if (command === 'emailIntel:list') return [];
      if (command === 'event_list') return provider.events;
      return [];
    }),
  },
}));

import {
  pollCalendar,
  renderCalendarMatchesForPrompt,
  listCalendarRecommendations,
  refuseEventCreateForCalendarRecommendation,
  __resetCalendarRecommendations,
  type CalendarMeeting,
} from '../lib/calendarWatcher';
import { occurrenceKeyForMeeting } from '../lib/calendarOccurrenceIdentity';
import type { CalendarBatchResult, IngestResult } from '../lib/communications/sync';

const NOW = new Date(2026, 8, 23, 9, 0, 0, 0).getTime();
const DAY = 86_400_000;

function occurrence(day: number, overrides: Partial<CalendarMeeting> = {}): CalendarMeeting {
  return {
    entryId: 'SERIES-1',
    globalId: 'GLOBAL-1',
    subject: '24017 samræming',
    startAt: NOW + day * DAY,
    endAt: NOW + day * DAY + 3_600_000,
    startText: '10:00',
    location: 'Verkís',
    organizerName: 'Gunnar',
    requiredAttendees: 'Jón',
    body: '',
    isRecurring: true,
    recurrenceState: 2,
    ...overrides,
  };
}

function batch(meetings: CalendarMeeting[]): CalendarBatchResult {
  return {
    ok: true,
    meetings,
    scanned: meetings.length,
    truncated: false,
    incomplete: false,
    complete: true,
    cursorStartMs: 0,
    cursorOccurrenceStartMs: 0,
    cursorEntryId: '',
  };
}

const ingest = async (rows: CalendarMeeting[]): Promise<IngestResult> => ({
  seen: rows.length,
  created: rows.length,
  refreshed: 0,
  failed: 0,
  createdIds: rows.map((_, index) => `c${index}`),
});

beforeEach(() => {
  localStorage.clear();
  provider.events = [];
  __resetCalendarRecommendations();
});

describe('the watcher keeps every sibling occurrence and re-checks identity', () => {
  it('proposes three occurrences that share one EntryID, then none on a re-poll', async () => {
    const meetings = [0, 7, 14].map((day) => occurrence(day));
    const fetchBatch = async () => batch(meetings);

    const first = await pollCalendar({ fetchBatch, ingest, now: NOW });
    expect(first.ok).toBe(true);
    expect(first.matches).toHaveLength(3);
    expect(new Set(first.matches.map((m) => occurrenceKeyForMeeting(m.meeting))).size).toBe(3);
    expect(first.unverified).toBe(0);

    const second = await pollCalendar({ fetchBatch, ingest, now: NOW });
    expect(second.matches).toHaveLength(0);
  });

  it('never proposes an unverified moved exception', async () => {
    const unverified = occurrence(10, {
      recurrenceState: 3,
      // No originalStartAt: the provider did not prove which occurrence moved.
    });
    const result = await pollCalendar({
      fetchBatch: async () => batch([unverified]),
      ingest,
      now: NOW,
    });
    expect(result.matches).toHaveLength(0);
    expect(result.unverified).toBe(1);
    expect(renderCalendarMatchesForPrompt(result.matches, 'pA')).toBe('');
  });

  it('does not propose a sibling when only a legacy series EntryID is linked', async () => {
    provider.events = [{ id: 'ev-legacy', outlookEntryId: 'SERIES-1' }];
    const result = await pollCalendar({
      fetchBatch: async () => batch([0, 7, 14].map((day) => occurrence(day))),
      ingest,
      now: NOW,
    });
    expect(result.matches).toHaveLength(0);
  });
});

describe('P1 — a watcher match is a recommendation, not a creation instruction', () => {
  it('reports a verified missing occurrence without instructing any event creation', async () => {
    const missing = occurrence(1, { startText: '09:00' });
    const result = await pollCalendar({
      fetchBatch: async () => batch([missing]),
      ingest,
      now: NOW,
    });
    expect(result.matches).toHaveLength(1);

    const rendered = renderCalendarMatchesForPrompt(result.matches, 'pA');
    expect(rendered).toContain('24017 samræming');
    expect(rendered).toMatch(/RECOMMENDATIONS, NOT CREATION INSTRUCTIONS/i);
    // The whole class of failure: an identity-less event created from here.
    expect(rendered).not.toMatch(/create_event/i);
    expect(rendered).not.toMatch(/outlookEntryId/i);
    // The truthful route, named in words rather than as a tool token.
    expect(rendered).toMatch(/calendar sync preview and approval route/i);
  });

  it('keeps three recurring siblings as three distinct recommendations', async () => {
    const meetings = [0, 7, 14].map((day, index) =>
      occurrence(day, { startText: `${9 + index}:00` })
    );
    const result = await pollCalendar({
      fetchBatch: async () => batch(meetings),
      ingest,
      now: NOW,
    });

    const rendered = renderCalendarMatchesForPrompt(result.matches, 'pA');
    expect(result.matches).toHaveLength(3);
    // Three separate bullets, so the model cannot report a series as one meeting.
    expect((rendered.match(/ {2}• \[/g) ?? []).length).toBe(3);
    expect(rendered).toContain('UPCOMING MEETINGS FOUND ON OUTLOOK (3)');
  });

  it('never repeats a claim of a new action on a repeated poll', async () => {
    const missing = occurrence(1);
    const fetchBatch = async () => batch([missing]);
    const first = await pollCalendar({ fetchBatch, ingest, now: NOW });
    const firstRender = renderCalendarMatchesForPrompt(first.matches, 'pA');
    expect(firstRender).toContain('Nothing has been written to Dagatal by this cycle');
    expect(firstRender).not.toMatch(/added to Dagatal|created a|synced to Dagatal/);

    // The seen-set means a still-open meeting is not re-proposed every poll.
    const second = await pollCalendar({ fetchBatch, ingest, now: NOW + 60_000 });
    expect(second.matches).toHaveLength(0);
    expect(renderCalendarMatchesForPrompt(second.matches, 'pA')).toBe('');
  });

  it('records the recommendation for the execution-time guard, and the guard refuses', async () => {
    const missing = occurrence(1);
    await pollCalendar({
      fetchBatch: async () => batch([missing]),
      ingest,
      now: NOW,
    });
    expect(listCalendarRecommendations('pA')).toHaveLength(1);

    const refusal = await refuseEventCreateForCalendarRecommendation('pA');
    expect(refusal).not.toBeNull();
    expect(refusal!.metadata.notApplied).toBe(true);
    expect(refusal!.content).toMatch(/watcher as a recommendation/i);
    expect(refusal!.content).toMatch(/occurrence identity/i);
    expect(refusal!.content).toMatch(/Nothing was changed/);

    // A different project has no live recommendation — an independent manual or
    // autonomous event there is untouched by this guard.
    expect(await refuseEventCreateForCalendarRecommendation('pB')).toBeNull();
  });

  it('does not resurrect a queued recommendation after the sync has written the occurrence', async () => {
    const meetings = [0, 7, 14].map((day) => occurrence(day));
    await pollCalendar({ fetchBatch: async () => batch(meetings), ingest, now: NOW });
    expect(listCalendarRecommendations('pA')).toHaveLength(3);

    // The calendar sync (the only linked write route) writes all three.
    provider.events = meetings.map((m, index) => ({
      id: `ev-${index}`,
      outlookEntryId: occurrenceKeyForMeeting(m),
    }));

    const refusal = await refuseEventCreateForCalendarRecommendation('pA');
    expect(refusal).not.toBeNull();
    expect(refusal!.metadata.notApplied).toBe(true);
    expect(refusal!.content).toMatch(/already in Dagatal/i);
    expect(refusal!.content).toMatch(/Nothing was changed/);
  });
});
