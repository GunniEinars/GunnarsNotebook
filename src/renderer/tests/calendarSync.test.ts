/**
 * The deterministic Outlook → Dagatal sync.
 *
 * The rules these pin are the ones a PM's calendar depends on:
 *
 *   • a preview creates NOTHING, whatever the diff says;
 *   • a confirmed run creates EXACTLY the missing, trusted rows;
 *   • repeating it creates nothing, because identity is the provider's;
 *   • an ambiguous meeting is never created — not for any project, and
 *     especially not for whichever one happens to be in scope;
 *   • a scoped run previews and writes the SAME set;
 *   • "created" is only claimed after a read-back proves the identity is there.
 */

import { describe, it, expect, vi } from 'vitest';
import {
  analyseCalendarWindow,
  renderCalendarSync,
  resolveCalendarWindow,
  syncCalendarWindow,
  type CalendarReadResult,
  type CalendarSenseDeps,
  type ExistingEvent,
} from '../lib/calendarSense';
import type { CalendarMeeting } from '../lib/calendarWatcher';
import type { ProjectRef } from '../lib/projectTextMatch';

const NOW = new Date(2026, 8, 23, 9, 0, 0, 0).getTime();
const WINDOW = resolveCalendarWindow({ range: 'today' }, NOW);
const reviewed = (projectId: string, outlookEntryIds: string[]) => ({ projectId, outlookEntryIds });

const projectA: ProjectRef = { id: 'pA', name: 'Menningarhús', projectNr: '24017' };
const projectB: ProjectRef = { id: 'pB', name: 'Borgartún 12', projectNr: '22104' };

function meeting(overrides: Partial<CalendarMeeting> = {}): CalendarMeeting {
  return {
    entryId: 'E-1',
    globalId: 'G-1',
    subject: '24017 samræming',
    startAt: NOW + 3_600_000,
    endAt: NOW + 7_200_000,
    startText: '23.09.2026 10:00',
    location: 'Verkís',
    organizerName: 'Gunnar',
    requiredAttendees: 'Jón',
    body: '',
    isRecurring: false,
    ...overrides,
  };
}

interface Harness {
  deps: CalendarSenseDeps;
  events: ExistingEvent[];
  createEvent: ReturnType<typeof vi.fn>;
  read: CalendarReadResult;
}

function harness(meetings: CalendarMeeting[], existing: ExistingEvent[] = []): Harness {
  const events: ExistingEvent[] = [...existing];
  const createEvent = vi.fn(async (payload: Record<string, unknown>) => {
    const row = {
      id: `ev-${events.length + 1}`,
      outlookEntryId: String(payload.outlookEntryId ?? ''),
      outlookOccurrenceKey: String(payload.outlookOccurrenceKey ?? ''),
    };
    events.push(row);
    return row;
  });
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
      listProjects: async () => [projectA, projectB],
      loadKnownContacts: async () => new Map<string, string[]>(),
      loadThreadProjects: async () => new Map<string, string>(),
      resolveEntityProjects: async () => [],
      authorizeProject: async () => ({ writable: true }),
      eventsForProject: async () => events,
      createEvent,
    },
    events,
    createEvent,
    read,
  };
}

describe('preview first — nothing is created until the user confirms', () => {
  it('a preview reports the missing meetings and writes nothing', async () => {
    const h = harness([meeting({ entryId: 'E-1' }), meeting({ entryId: 'E-2', subject: '24017 hönnunarfundur' })]);
    const result = await syncCalendarWindow({ window: WINDOW, ...h.deps });

    expect(result.preview).toBe(true);
    expect(result.created).toHaveLength(0);
    expect(h.createEvent).not.toHaveBeenCalled();
    expect(result.analysis.diff.missing).toHaveLength(2);
    expect(result.analysis.diff.total).toBe(2);
  });

  it('a confirmed run creates exactly the missing rows, with their Outlook identity', async () => {
    const h = harness([meeting({ entryId: 'E-1' }), meeting({ entryId: 'E-2', subject: '24017 hönnunarfundur' })]);
    const result = await syncCalendarWindow({
      window: WINDOW,
      preview: false,
      projectId: 'pA',
      reviewedScope: reviewed('pA', ['E-1', 'E-2']),
      ...h.deps,
    });

    expect(h.createEvent).toHaveBeenCalledTimes(2);
    expect(result.created.map((c) => c.outlookEntryId).sort()).toEqual(['E-1', 'E-2']);
    expect(result.verified).toBe(true);
    expect(h.events.map((e) => e.outlookEntryId).sort()).toEqual(['E-1', 'E-2']);
  });
});

describe('exactly once, however often it is asked', () => {
  it('a repeated sync creates nothing', async () => {
    const h = harness([meeting({ entryId: 'E-1' })]);
    await syncCalendarWindow({
      window: WINDOW,
      preview: false,
      projectId: 'pA',
      reviewedScope: reviewed('pA', ['E-1']),
      ...h.deps,
    });
    expect(h.createEvent).toHaveBeenCalledTimes(1);

    const second = await syncCalendarWindow({
      window: WINDOW,
      preview: false,
      projectId: 'pA',
      reviewedScope: reviewed('pA', ['E-1']),
      ...h.deps,
    });
    expect(h.createEvent).toHaveBeenCalledTimes(1);
    expect(second.created).toHaveLength(0);
    expect(second.analysis.diff.alreadyInDagatal).toBe(1);
  });

  it('an event already carrying the identity is never duplicated, even if another meeting shares its title and hour', async () => {
    // Two occurrences of the same recurring meeting: identical subject and time,
    // different provider identity. One is synced; the other must still be created.
    const h = harness(
      [
        meeting({ entryId: 'E-A', subject: '24017 samræming' }),
        meeting({ entryId: 'E-B', subject: '24017 samræming' }),
      ],
      [{ id: 'ev-existing', outlookEntryId: 'E-A' }],
    );
    const result = await syncCalendarWindow({
      window: WINDOW,
      preview: false,
      projectId: 'pA',
      reviewedScope: reviewed('pA', ['E-B']),
      ...h.deps,
    });

    expect(result.created).toHaveLength(1);
    expect(result.created[0].outlookEntryId).toBe('E-B');
  });
});

describe('ambiguity and scope', () => {
  it('an ambiguous meeting is reported and never created', async () => {
    const h = harness([meeting({ entryId: 'E-X', subject: 'Menningarhús og Borgartún 12 sameiginlegur fundur' })]);
    const result = await syncCalendarWindow({
      window: WINDOW,
      preview: false,
      projectId: 'pA',
      reviewedScope: reviewed('pA', ['E-X']),
      ...h.deps,
    });

    expect(result.created).toHaveLength(0);
    expect(h.createEvent).not.toHaveBeenCalled();
    expect(result.analysis.diff.ambiguous).toHaveLength(1);
  });

  it('a scoped sync previews and writes only that project, and still reports the ambiguous row', async () => {
    const h = harness([
      meeting({ entryId: 'E-A', subject: '24017 samræming' }),
      meeting({ entryId: 'E-B', subject: '22104 Borgartún 12 fundur' }),
      meeting({ entryId: 'E-X', subject: 'Menningarhús og Borgartún 12 sameiginlegur fundur' }),
    ]);
    const preview = await syncCalendarWindow({ window: WINDOW, preview: true, projectId: 'pA', ...h.deps });

    expect(preview.analysis.diff.missing.map((r) => r.meeting.entryId)).toEqual(['E-A']);
    expect(preview.analysis.diff.ambiguous).toHaveLength(1);
    expect(preview.analysis.diff.rows.find((r) => r.meeting.entryId === 'E-B')).toBeUndefined();

    const confirmed = await syncCalendarWindow({
      window: WINDOW,
      preview: false,
      projectId: 'pA',
      reviewedScope: reviewed('pA', ['E-A']),
      ...h.deps,
    });
    expect(confirmed.created.map((c) => c.outlookEntryId)).toEqual(['E-A']);
    expect(h.createEvent).toHaveBeenCalledTimes(1);
  });

  it('a scoped sync against a project with nothing missing writes nothing — and names the reviewed occurrence', async () => {
    const h = harness([meeting({ entryId: 'E-A', subject: '24017 samræming' })]);
    const result = await syncCalendarWindow({
      window: WINDOW,
      preview: false,
      projectId: 'pB',
      reviewedScope: reviewed('pB', ['E-NOT-IN-WINDOW']),
      ...h.deps,
    });
    expect(result.created).toHaveLength(0);
    expect(h.createEvent).not.toHaveBeenCalled();
    // D3: the reviewed occurrence is accounted for, not silently dropped.
    expect(result.reviewedOutcomes).toEqual([
      expect.objectContaining({ outlookEntryId: 'E-NOT-IN-WINDOW', state: 'not_in_window' }),
    ]);
    expect(renderCalendarSync(result)).toContain('not present in the selected Outlook window');
  });
});

describe('a failure is stated, never a false success', () => {
  it('a read failure creates nothing and reports why', async () => {
    const deps: CalendarSenseDeps = {
      read: async () => ({
        ok: false,
        reason: 'Outlook is not running',
        meetings: [],
        complete: false,
        truncated: false,
        scanned: 0,
        ingested: 0,
        refreshed: 0,
        failed: 0,
      }),
    };
    const result = await syncCalendarWindow({ window: WINDOW, preview: false, ...deps });
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('Outlook is not running');
    expect(result.created).toHaveLength(0);
  });

  it('a create failure is listed, and the successful ones still stand', async () => {
    const h = harness([meeting({ entryId: 'E-1' }), meeting({ entryId: 'E-2', subject: '24017 hönnunarfundur' })]);
    let calls = 0;
    h.deps.createEvent = vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw new Error('database is locked');
      return { id: 'ev-late', outlookEntryId: 'E-2' } as ExistingEvent;
    });
    const result = await syncCalendarWindow({
      window: WINDOW,
      preview: false,
      projectId: 'pA',
      reviewedScope: reviewed('pA', ['E-1', 'E-2']),
      ...h.deps,
    });
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0].error).toContain('database is locked');
    expect(result.created).toHaveLength(1);
  });

  it('claims nothing as verified when the created event cannot be read back', async () => {
    const h = harness([meeting({ entryId: 'E-1' })]);
    // The create returns an id, but Dagatal never reports the identity back —
    // "the write returned" is not "the row is there".
    h.deps.createEvent = vi.fn(async () => ({ id: 'ev-1', outlookEntryId: null }) as ExistingEvent);
    h.deps.eventsForProject = async () => [];
    const result = await syncCalendarWindow({
      window: WINDOW,
      preview: false,
      projectId: 'pA',
      reviewedScope: reviewed('pA', ['E-1']),
      ...h.deps,
    });
    expect(result.created).toHaveLength(1);
    expect(result.verified).toBe(false);
    // The report must not claim verification it does not have.
    const text = renderCalendarSync(result);
    expect(text).toContain('could not be read back for verification');
    expect(text).not.toContain('Verified:');
  });
});

describe('the analysis half is reusable on its own (used by check_calendar)', () => {
  it('reports a diff without any write seam at all', async () => {
    const h = harness([meeting({ entryId: 'E-1' })]);
    const analysis = await analyseCalendarWindow(WINDOW, h.deps);
    expect(analysis.ok).toBe(true);
    expect(analysis.diff.missing).toHaveLength(1);
    expect(h.createEvent).not.toHaveBeenCalled();
  });

  it('carries the provider identity through association into the diff rows', async () => {
    const h = harness([meeting({ entryId: 'E-42', subject: '24017 samræming' })]);
    const analysis = await analyseCalendarWindow(WINDOW, h.deps);
    expect(analysis.diff.missing[0].meeting.entryId).toBe('E-42');
    expect(analysis.diff.missing[0].projectId).toBe('pA');
  });
});
