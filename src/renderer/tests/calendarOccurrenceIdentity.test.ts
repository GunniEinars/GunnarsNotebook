/**
 * M2-B1 — Outlook occurrence identity.
 *
 * The live failure this pins: three occurrences of one recurring series share
 * the series EntryID. Keying Dagatal by `entryId` collapsed them into one row,
 * and pagination on (start, entryId) could not page them apart. These tests use
 * the REAL identity contract and the REAL diff/sync functions; only the
 * provider read and IPC writes are seams.
 */

import { describe, it, expect } from 'vitest';
import {
  OUTLOOK_OCCURRENCE_KEY_PREFIX,
  buildEventsIndex,
  isOutlookOccurrenceKey,
  matchMeetingToExistingEvent,
  occurrenceKeyForMeeting,
  outlookOccurrenceIdentity,
  outlookSeriesKey,
} from '../lib/calendarOccurrenceIdentity';
import {
  computeCalendarDiff,
  eventPayloadForMeeting,
  isCalendarSyncReviewedScope,
  renderCalendarSync,
  syncCalendarWindow,
  type CalendarReadResult,
  type CalendarSenseDeps,
  type ExistingEvent,
} from '../lib/calendarSense';
import type { CalendarMeeting } from '../lib/calendarWatcher';
import type { ProjectRef } from '../lib/projectTextMatch';

const NOW = new Date(2026, 8, 23, 9, 0, 0, 0).getTime();
const DAY = 86_400_000;
const projectA: ProjectRef = { id: 'pA', name: 'Menningarhús', projectNr: '24017' };

function meeting(overrides: Partial<CalendarMeeting> = {}): CalendarMeeting {
  return {
    entryId: 'SERIES-1',
    globalId: 'GLOBAL-1',
    subject: '24017 samræming',
    startAt: NOW + DAY,
    endAt: NOW + DAY + 3_600_000,
    startText: '',
    location: 'Verkís',
    organizerName: 'Gunnar',
    requiredAttendees: 'Jón',
    body: '',
    isRecurring: false,
    ...overrides,
  };
}

function occurrence(startOffsetDays: number, overrides: Partial<CalendarMeeting> = {}): CalendarMeeting {
  return meeting({
    entryId: 'SERIES-1',
    globalId: 'GLOBAL-1',
    isRecurring: true,
    recurrenceState: 2,
    startAt: NOW + startOffsetDays * DAY,
    endAt: NOW + startOffsetDays * DAY + 3_600_000,
    ...overrides,
  });
}

function movedException(
  originalOffsetDays: number,
  currentOffsetDays: number,
  overrides: Partial<CalendarMeeting> = {},
): CalendarMeeting {
  return meeting({
    entryId: 'SERIES-1',
    globalId: 'GLOBAL-1',
    isRecurring: true,
    recurrenceState: 3,
    startAt: NOW + currentOffsetDays * DAY,
    endAt: NOW + currentOffsetDays * DAY + 3_600_000,
    originalStartAt: NOW + originalOffsetDays * DAY,
    originalStartVerified: true,
    ...overrides,
  });
}

describe('the provider occurrence identity contract', () => {
  it('uses the EntryID for a single appointment and marks it verified', () => {
    const identity = outlookOccurrenceIdentity(meeting({ entryId: 'SINGLE-1' }));
    expect(identity.kind).toBe('single');
    expect(identity.verified).toBe(true);
    expect(identity.occurrenceKey).toBe('SINGLE-1');
  });

  it('distinguishes three occurrences sharing one EntryID and one series id', () => {
    const keys = [0, 7, 14].map((day) => occurrenceKeyForMeeting(occurrence(day)));
    expect(new Set(keys).size).toBe(3);
    expect(keys.every((key) => isOutlookOccurrenceKey(key))).toBe(true);
    expect(keys.every((key) => key.startsWith(OUTLOOK_OCCURRENCE_KEY_PREFIX))).toBe(true);
  });

  it('is stable across repeated reads of the same occurrence', () => {
    const first = occurrenceKeyForMeeting(occurrence(7));
    const again = occurrenceKeyForMeeting(occurrence(7, { body: 're-read with a different body' }));
    expect(again).toBe(first);
  });

  it('keeps two occurrences on the same day distinct', () => {
    const morning = occurrenceKeyForMeeting(
      meeting({
        entryId: 'SERIES-DAY',
        globalId: 'GLOBAL-DAY',
        isRecurring: true,
        recurrenceState: 2,
        startAt: NOW + 9 * 3_600_000,
      }),
    );
    const afternoon = occurrenceKeyForMeeting(
      meeting({
        entryId: 'SERIES-DAY',
        globalId: 'GLOBAL-DAY',
        isRecurring: true,
        recurrenceState: 2,
        startAt: NOW + 15 * 3_600_000,
      }),
    );
    expect(morning).not.toBe(afternoon);
  });

  it('identifies a moved exception by its ORIGINAL start, not its moved start', () => {
    const beforeMove = occurrenceKeyForMeeting(movedException(3, 10));
    const afterMove = occurrenceKeyForMeeting(movedException(3, 12));
    expect(afterMove).toBe(beforeMove);
    expect(outlookOccurrenceIdentity(movedException(3, 12)).occurrenceStartAt).toBe(NOW + 3 * DAY);
  });

  it('fails closed when a moved exception has no provider-proven original start', () => {
    const identity = outlookOccurrenceIdentity(
      meeting({
        entryId: 'SERIES-1',
        globalId: 'GLOBAL-1',
        isRecurring: true,
        recurrenceState: 3,
        startAt: NOW + 10 * DAY,
      }),
    );
    expect(identity.kind).toBe('exception');
    expect(identity.verified).toBe(false);
    expect(identity.occurrenceKey).toBe('');
    expect(identity.reason).toMatch(/original start/i);
  });

  it('never treats a series master as an occurrence', () => {
    const identity = outlookOccurrenceIdentity(
      meeting({ isRecurring: true, recurrenceState: 1 }),
    );
    expect(identity.kind).toBe('master');
    expect(identity.verified).toBe(false);
    expect(identity.occurrenceKey).toBe('');
  });

  it('never treats an unknown recurrence state as a proven occurrence', () => {
    const identity = outlookOccurrenceIdentity(meeting({ isRecurring: true }));
    expect(identity.verified).toBe(false);
    expect(identity.occurrenceKey).toBe('');
  });

  it('fails closed when a single appointment has no EntryID', () => {
    const identity = outlookOccurrenceIdentity(meeting({ entryId: '' }));
    expect(identity.verified).toBe(false);
    expect(identity.occurrenceKey).toBe('');
  });

  it('keeps the series identity in its own namespace', () => {
    const series = outlookSeriesKey('GLOBAL-1');
    const occurrenceKey = occurrenceKeyForMeeting(occurrence(0));
    expect(series).not.toBe(occurrenceKey);
    expect(series.startsWith('series:v1:')).toBe(true);
  });

  it('uses the instant, so two same-wall-clock occurrences around DST stay distinct', () => {
    const before = occurrenceKeyForMeeting(
      occurrence(0, { startAt: Date.UTC(2026, 2, 22, 10, 0, 0) }),
    );
    const after = occurrenceKeyForMeeting(
      occurrence(0, { startAt: Date.UTC(2026, 2, 29, 9, 0, 0) }),
    );
    expect(before).not.toBe(after);
  });
});

describe('matching Dagatal events by occurrence identity', () => {
  it('matches the exact occurrence key', () => {
    const m = occurrence(7);
    const key = occurrenceKeyForMeeting(m);
    const index = buildEventsIndex([{ id: 'ev-1', outlookEntryId: key }]);
    expect(matchMeetingToExistingEvent(m, index)).toEqual({ kind: 'occurrence', eventId: 'ev-1' });
  });

  it('matches a legacy raw EntryID for a single appointment', () => {
    const m = meeting({ entryId: 'SINGLE-1' });
    const index = buildEventsIndex([{ id: 'ev-1', outlookEntryId: 'SINGLE-1' }]);
    expect(matchMeetingToExistingEvent(m, index)).toEqual({ kind: 'occurrence', eventId: 'ev-1' });
  });

  it('indexes the verified occurrence key WITHOUT the raw series id on the same row', () => {
    const m = occurrence(7);
    const key = occurrenceKeyForMeeting(m);
    const index = buildEventsIndex([
      { id: 'ev-1', outlookEntryId: 'SERIES-1', outlookOccurrenceKey: key },
    ]);
    // The row proves this occurrence...
    expect(matchMeetingToExistingEvent(m, index)).toEqual({ kind: 'occurrence', eventId: 'ev-1' });
    // ...but its raw series EntryID must NOT block a sibling occurrence.
    expect(matchMeetingToExistingEvent(occurrence(14), index)).toEqual({ kind: 'none' });
  });

  it('still reads an M2-B1 composite stored only in outlook_entry_id', () => {
    const m = occurrence(7);
    const key = occurrenceKeyForMeeting(m);
    const index = buildEventsIndex([{ id: 'ev-old', outlookEntryId: key }]);
    expect(matchMeetingToExistingEvent(m, index)).toEqual({ kind: 'occurrence', eventId: 'ev-old' });
  });

  it('refuses to treat a legacy series EntryID as proof for a recurring occurrence', () => {
    const m = occurrence(7);
    const index = buildEventsIndex([{ id: 'ev-old', outlookEntryId: 'SERIES-1' }]);
    expect(matchMeetingToExistingEvent(m, index)).toEqual({ kind: 'legacy_series', eventId: 'ev-old' });
  });

  it('ignores manual events with no provider identity', () => {
    const index = buildEventsIndex([
      { id: 'ev-manual', outlookEntryId: null },
      { id: 'ev-manual-2' },
    ]);
    expect(index.size).toBe(0);
    expect(matchMeetingToExistingEvent(occurrence(7), index)).toEqual({ kind: 'none' });
  });
});

describe('the diff never collapses sibling occurrences', () => {
  const associations = [0, 1, 2].map(() => ({
    state: 'trusted' as const,
    projectId: projectA.id,
    projectName: projectA.name,
    matchedOn: 'project number',
    candidates: [],
  }));

  it('reports three missing rows when three occurrences share an EntryID', () => {
    const meetings = [0, 7, 14].map((day) => occurrence(day));
    const diff = computeCalendarDiff({
      meetings,
      associations,
      eventsByProject: new Map([['pA', new Map()]]),
    });
    expect(diff.missing).toHaveLength(3);
    expect(diff.alreadyInDagatal).toBe(0);
  });

  it('marks only the occurrence whose key is stored as in Dagatal', () => {
    const meetings = [0, 7, 14].map((day) => occurrence(day));
    const stored = occurrenceKeyForMeeting(meetings[1]);
    const diff = computeCalendarDiff({
      meetings,
      associations,
      eventsByProject: new Map([['pA', new Map([[stored, 'ev-2']])]]),
    });
    expect(diff.alreadyInDagatal).toBe(1);
    expect(diff.missing.map((r) => r.meeting.startAt)).toEqual([
      meetings[0].startAt,
      meetings[2].startAt,
    ]);
  });

  it('blocks every sibling when only a legacy series EntryID exists — never merges', () => {
    const meetings = [0, 7, 14].map((day) => occurrence(day));
    const diff = computeCalendarDiff({
      meetings,
      associations,
      eventsByProject: new Map([['pA', new Map([['SERIES-1', 'ev-old']])]]),
    });
    expect(diff.missing).toHaveLength(0);
    expect(diff.blocked).toHaveLength(3);
    expect(diff.blocked.every((r) => r.blockedKind === 'identity')).toBe(true);
    expect(diff.blocked[0].blockedReason).toMatch(/series EntryID/i);
  });

  it('blocks an unverified moved exception rather than creating or merging it', () => {
    const unverified = meeting({
      entryId: 'SERIES-1',
      globalId: 'GLOBAL-1',
      isRecurring: true,
      recurrenceState: 3,
      startAt: NOW + 10 * DAY,
    });
    const diff = computeCalendarDiff({
      meetings: [unverified],
      associations: [associations[0]],
      eventsByProject: new Map([['pA', new Map()]]),
    });
    expect(diff.missing).toHaveLength(0);
    expect(diff.blocked).toHaveLength(1);
    expect(diff.blocked[0].blockedKind).toBe('identity');
  });
});

describe('the write payload carries BOTH identities', () => {
  it('writes the raw series EntryID for provenance and the composite key for uniqueness', () => {
    const m = occurrence(7);
    const payload = eventPayloadForMeeting(m, 'pA');
    expect(payload.outlookEntryId).toBe('SERIES-1');
    expect(payload.outlookOccurrenceKey).toBe(occurrenceKeyForMeeting(m));
    expect(payload.outlookOccurrenceKey).not.toBe('SERIES-1');
  });

  it('keeps a single appointment raw identity equal to its occurrence key', () => {
    const payload = eventPayloadForMeeting(meeting({ entryId: 'SINGLE-1' }), 'pA');
    expect(payload.outlookEntryId).toBe('SINGLE-1');
    expect(payload.outlookOccurrenceKey).toBe('SINGLE-1');
  });

  it('refuses to write an unverified occurrence', () => {
    const unverified = meeting({
      entryId: 'SERIES-1',
      globalId: 'GLOBAL-1',
      isRecurring: true,
      recurrenceState: 3,
      startAt: NOW + 10 * DAY,
    });
    expect(() => eventPayloadForMeeting(unverified, 'pA')).toThrow(/verified Outlook occurrence identity/i);
  });
});

describe('the sync creates siblings exactly once', () => {
  function harness(meetings: CalendarMeeting[]): {
    deps: CalendarSenseDeps;
    events: ExistingEvent[];
    createEvent: (payload: Record<string, unknown>) => Promise<ExistingEvent | null>;
  } {
    const events: ExistingEvent[] = [];
    let next = 1;
    const createEvent = async (payload: Record<string, unknown>) => {
      const row: ExistingEvent = {
        id: `ev-${next++}`,
        outlookEntryId: String(payload.outlookEntryId ?? ''),
        outlookOccurrenceKey: String(payload.outlookOccurrenceKey ?? ''),
      };
      events.push(row);
      return row;
    };
    const read: CalendarReadResult = {
      ok: true,
      reason: '',
      meetings,
      complete: true,
      truncated: false,
      scanned: meetings.length,
      ingested: meetings.length,
      refreshed: 0,
      failed: 0,
    };
    return {
      deps: {
        read: async () => read,
        listProjects: async () => [projectA],
        loadKnownContacts: async () => new Map<string, string[]>(),
        loadThreadProjects: async () => new Map<string, string>(),
        resolveEntityProjects: async () => [],
        authorizeProject: async () => ({ writable: true }),
        eventsForProject: async () => events,
        createEvent,
      },
      events,
      createEvent,
    };
  }

  it('creates three distinct rows and a repeat run creates none', async () => {
    const meetings = [0, 7, 14].map((day) => occurrence(day));
    const h = harness(meetings);
    const keys = meetings.map((m) => occurrenceKeyForMeeting(m));

    const first = await syncCalendarWindow({
      window: { startMs: 0, endMs: 1, label: 'test' },
      preview: false,
      projectId: projectA.id,
      reviewedScope: { projectId: projectA.id, outlookEntryIds: keys },
      ...h.deps,
    });

    expect(first.created).toHaveLength(3);
    expect(h.events.map((e) => e.outlookOccurrenceKey).sort()).toEqual([...keys].sort());
    expect(h.events.every((e) => e.outlookEntryId === 'SERIES-1')).toBe(true);
    expect(first.verified).toBe(true);

    const second = await syncCalendarWindow({
      window: { startMs: 0, endMs: 1, label: 'test' },
      preview: false,
      projectId: projectA.id,
      reviewedScope: { projectId: projectA.id, outlookEntryIds: keys },
      ...h.deps,
    });
    expect(second.created).toHaveLength(0);
    expect(second.analysis.diff.alreadyInDagatal).toBe(3);
  });

  it('reports a concurrent winner as already present ONLY after verified read-back', async () => {
    const m = occurrence(7);
    const h = harness([m]);
    const key = occurrenceKeyForMeeting(m);
    let attempts = 0;
    h.deps.createEvent = async (payload) => {
      attempts += 1;
      // The OTHER writer committed first. Our insert then loses the unique race.
      h.events.push({
        id: 'ev-winner',
        outlookEntryId: String(payload.outlookEntryId ?? ''),
        outlookOccurrenceKey: String(payload.outlookOccurrenceKey ?? ''),
      });
      throw new Error(
        'UNIQUE constraint failed: events.project_id, events.outlook_occurrence_key',
      );
    };

    const result = await syncCalendarWindow({
      window: { startMs: 0, endMs: 1, label: 'test' },
      preview: false,
      projectId: projectA.id,
      reviewedScope: { projectId: projectA.id, outlookEntryIds: [key] },
      ...h.deps,
    });

    expect(attempts).toBe(1);
    expect(result.created).toHaveLength(0);
    expect(result.failed).toHaveLength(0);
    expect(result.reviewedOutcomes).toEqual([
      expect.objectContaining({ outlookEntryId: key, state: 'already_present' }),
    ]);
    expect(renderCalendarSync(result)).toMatch(/already in Dagatal/i);
  });

  it('two concurrent syncs of one occurrence create exactly one row', async () => {
    const m = occurrence(7);
    const h = harness([m]);
    const key = occurrenceKeyForMeeting(m);
    const writes: ExistingEvent[] = [];
    let next = 1;
    // The same uniqueness rule the database enforces, simulated in the seam so
    // the two syncs actually race instead of both appending.
    h.deps.createEvent = async (payload) => {
      const occurrenceKey = String(payload.outlookOccurrenceKey ?? '');
      if (writes.some((row) => row.outlookOccurrenceKey === occurrenceKey)) {
        throw new Error(
          'UNIQUE constraint failed: events.project_id, events.outlook_occurrence_key',
        );
      }
      const row: ExistingEvent = {
        id: `ev-${next++}`,
        outlookEntryId: String(payload.outlookEntryId ?? ''),
        outlookOccurrenceKey: occurrenceKey,
      };
      writes.push(row);
      return row;
    };
    h.deps.eventsForProject = async () => writes;

    const options = {
      window: { startMs: 0, endMs: 1, label: 'test' },
      preview: false,
      projectId: projectA.id,
      reviewedScope: { projectId: projectA.id, outlookEntryIds: [key] },
      ...h.deps,
    };
    const [first, second] = await Promise.all([
      syncCalendarWindow(options),
      syncCalendarWindow(options),
    ]);

    expect(writes).toHaveLength(1);
    expect(first.created.length + second.created.length).toBe(1);
    const states = [...first.reviewedOutcomes, ...second.reviewedOutcomes].map((o) => o.state);
    expect(states.filter((s) => s === 'created')).toHaveLength(1);
    expect(states.filter((s) => s === 'already_present')).toHaveLength(1);
    expect([...first.failed, ...second.failed]).toHaveLength(0);
  });

  it('keeps a different write failure a real failure (no matching row)', async () => {
    const m = occurrence(7);
    const h = harness([m]);
    const key = occurrenceKeyForMeeting(m);
    h.deps.createEvent = async () => {
      throw new Error('disk I/O error');
    };

    const result = await syncCalendarWindow({
      window: { startMs: 0, endMs: 1, label: 'test' },
      preview: false,
      projectId: projectA.id,
      reviewedScope: { projectId: projectA.id, outlookEntryIds: [key] },
      ...h.deps,
    });

    expect(result.created).toHaveLength(0);
    expect(result.failed).toHaveLength(1);
    expect(result.reviewedOutcomes).toEqual([
      expect.objectContaining({ outlookEntryId: key, state: 'failed' }),
    ]);
    expect(result.reviewedOutcomes[0].state).not.toBe('already_present');
  });

  it('accepts three distinct occurrence keys as a reviewed scope and rejects duplicates', () => {
    const keys = [0, 7, 14].map((day) => occurrenceKeyForMeeting(occurrence(day)));
    expect(isCalendarSyncReviewedScope({ projectId: 'pA', outlookEntryIds: keys })).toBe(true);
    expect(
      isCalendarSyncReviewedScope({ projectId: 'pA', outlookEntryIds: [keys[0], keys[0]] }),
    ).toBe(false);
  });

  it('an approval carrying a legacy series EntryID blocks instead of creating or merging', async () => {
    const meetings = [occurrence(7), occurrence(14)];
    const h = harness(meetings);

    const result = await syncCalendarWindow({
      window: { startMs: 0, endMs: 1, label: 'test' },
      preview: false,
      projectId: projectA.id,
      // A pre-M2-B1 scope: the shared series EntryID, not an occurrence key.
      reviewedScope: { projectId: projectA.id, outlookEntryIds: ['SERIES-1'] },
      ...h.deps,
    });

    expect(result.created).toHaveLength(0);
    expect(h.events).toHaveLength(0);
    expect(result.reviewedOutcomes).toHaveLength(1);
    expect(result.reviewedOutcomes[0].state).toBe('blocked_identity');
    expect(result.reviewedOutcomes[0].reason).toMatch(/before Outlook occurrence identity/i);
  });

  it('a legacy series link appearing BETWEEN preview and write is blocked as identity at write time', async () => {
    const meetings = [occurrence(7)];
    const h = harness(meetings);
    const keys = meetings.map((m) => occurrenceKeyForMeeting(m));

    const preview = await syncCalendarWindow({
      window: { startMs: 0, endMs: 1, label: 'test' },
      preview: true,
      projectId: projectA.id,
      ...h.deps,
    });
    expect(preview.analysis.diff.missing).toHaveLength(1);

    // An older application wrote the series-level link after the review. It
    // cannot prove which occurrence it represents, so the write is refused —
    // and the refusal is an IDENTITY fact, never a project-authority one.
    h.events.push({ id: 'ev-legacy', outlookEntryId: 'SERIES-1' });

    const confirmed = await syncCalendarWindow({
      window: { startMs: 0, endMs: 1, label: 'test' },
      preview: false,
      projectId: projectA.id,
      reviewedScope: { projectId: projectA.id, outlookEntryIds: keys },
      ...h.deps,
    });

    expect(confirmed.created).toHaveLength(0);
    expect(confirmed.blocked).toHaveLength(1);
    expect(confirmed.blocked[0].kind).toBe('identity');
    expect(confirmed.reviewedOutcomes).toEqual([
      expect.objectContaining({ outlookEntryId: keys[0], state: 'blocked_identity' }),
    ]);
    expect(renderCalendarSync(confirmed)).toMatch(/occurrence identity/i);
  });
});
