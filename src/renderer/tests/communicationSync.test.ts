/**
 * Sync state and the calendar's paged read.
 *
 * The inbox cursor contract lives in `communicationCatchUp.test.ts`. This file
 * covers the two things around it:
 *
 *   1. `loadSyncState` must degrade safely. A corrupt or half-written blob is
 *      not an error — it means "no cursor", which costs a wider re-read and no
 *      duplicates. A malformed CATCH-UP entry must not be trusted either: a
 *      continuation with a missing window would make the next cycle read an
 *      unbounded mailbox.
 *
 *   2. The calendar has no advancing cursor (its window starts at "now" on every
 *      poll), so its correctness rests on reading the whole window each poll.
 *      `runCalendarSync` pages until the reader says the window is covered, and
 *      its ceilings defer rather than truncate.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const backend = vi.hoisted(() => ({ appState: {} as Record<string, string> }));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (command: string, args: any) => {
      if (command === 'appState:get') return backend.appState[args?.key] ?? null;
      if (command === 'appState:set') {
        backend.appState[args?.key] = args?.value;
        return true;
      }
      return null;
    },
    listen: async () => () => {},
  },
}));

import {
  CALENDAR_PAGE_SIZE,
  SYNC_STATE_KEY,
  loadSyncState,
  runCalendarSync,
  type CalendarBatchRequest,
  type CalendarBatchResult,
} from '../lib/communications/sync';
import type { CalendarMeeting } from '../lib/calendarWatcher';

const MINUTE = 60_000;
const BASE = Date.UTC(2026, 8, 21, 8, 0, 0);

const meeting = (n: number, startAt: number): CalendarMeeting => ({
  entryId: `MEET-${String(n).padStart(4, '0')}`,
  globalId: `GID-${n}`,
  subject: `Meeting ${n}`,
  startAt,
  endAt: startAt + 60 * MINUTE,
  startText: '21.09.2026 09:00',
  location: 'Fundarherbergi',
  organizerName: 'Gunnar',
  requiredAttendees: 'gunnar@verkis.is',
  body: '',
  isRecurring: false,
});

/** Earliest-first source with the same flags the calendar script reports. */
function makeCalendarSource(meetings: CalendarMeeting[], pageSize = CALENDAR_PAGE_SIZE) {
  const occurrenceStartOf = (m: CalendarMeeting) =>
    Number(m.originalStartAt) > 0 ? Number(m.originalStartAt) : Number(m.startAt);
  const ordered = [...meetings].sort((a, b) => {
    if (a.startAt !== b.startAt) return a.startAt - b.startAt;
    if (a.entryId !== b.entryId) return a.entryId < b.entryId ? -1 : 1;
    return occurrenceStartOf(a) - occurrenceStartOf(b);
  });
  const reads: CalendarBatchRequest[] = [];
  return {
    reads,
    async fetchBatch(request: CalendarBatchRequest): Promise<CalendarBatchResult> {
      reads.push({ ...request });
      const afterCursor = ordered.filter((m) => {
        if (request.cursorStartMs === 0) return true;
        if (m.startAt !== request.cursorStartMs) return m.startAt > request.cursorStartMs;
        if (m.entryId !== request.cursorEntryId) return m.entryId > request.cursorEntryId;
        return occurrenceStartOf(m) > (Number(request.cursorOccurrenceStartMs) || 0);
      });
      const page = afterCursor.slice(0, Math.min(request.maxItems, pageSize));
      const truncated = afterCursor.length > page.length;
      const last = page[page.length - 1];
      return {
        ok: true,
        meetings: page,
        scanned: ordered.length,
        truncated,
        incomplete: false,
        complete: !truncated,
        cursorStartMs: truncated && last ? last.startAt : 0,
        cursorOccurrenceStartMs: truncated && last ? occurrenceStartOf(last) : 0,
        cursorEntryId: truncated && last ? last.entryId : '',
      };
    },
  };
}

function makeLedger() {
  const rows = new Map<string, CalendarMeeting>();
  return {
    rows,
    async ingest(meetings: CalendarMeeting[]) {
      let created = 0;
      for (const m of meetings) {
        if (rows.has(m.entryId)) continue;
        rows.set(m.entryId, m);
        created += 1;
      }
      return { seen: meetings.length, created, refreshed: 0, failed: 0, createdIds: [] };
    },
  };
}

beforeEach(() => {
  backend.appState = {};
});

describe('sync state degrades safely', () => {
  it('treats a missing, unreadable or malformed blob as "no cursor"', async () => {
    expect((await loadSyncState()).lastInboxSyncAt).toBe(0);
    backend.appState[SYNC_STATE_KEY] = 'not json at all';
    expect((await loadSyncState()).lastInboxSyncAt).toBe(0);
    backend.appState[SYNC_STATE_KEY] = JSON.stringify({ lastInboxSyncAt: 'oops' });
    expect((await loadSyncState()).lastInboxSyncAt).toBe(0);
  });

  it('refuses a capture-up entry without a window', async () => {
    backend.appState[SYNC_STATE_KEY] = JSON.stringify({
      lastInboxSyncAt: BASE,
      inboxCatchUp: { cursorTimeMs: BASE, cursorEntryId: 'X' }, // no bounds
    });
    const state = await loadSyncState();
    // Trusting this would let the next cycle read with an undefined window.
    expect(state.inboxCatchUp).toBeNull();
  });

  it('round-trips a real catch-up continuation', async () => {
    backend.appState[SYNC_STATE_KEY] = JSON.stringify({
      lastInboxSyncAt: 0,
      lastCalendarSyncAt: 0,
      lastInboxScanned: 0,
      lastCalendarScanned: 0,
      inboxCatchUp: {
        startedAt: BASE,
        targetEndMs: BASE + 1000,
        lowerBoundMs: BASE - 5000,
        cursorTimeMs: BASE,
        cursorEntryId: 'ENTRY-0040',
        batches: 1,
        fetched: 40,
      },
      lastCatchUpIncomplete: { at: BASE, reason: 'ceiling', batches: 1, fetched: 40 },
    });
    const state = await loadSyncState();
    expect(state.inboxCatchUp?.cursorEntryId).toBe('ENTRY-0040');
    expect(state.inboxCatchUp?.lowerBoundMs).toBe(BASE - 5000);
    expect(state.lastCatchUpIncomplete?.reason).toBe('ceiling');
  });
});

describe('the calendar read covers the whole window', () => {
  it('pages 120 meetings through a 50-item cap and ingests each once', async () => {
    const meetings = Array.from({ length: 120 }, (_, i) => meeting(i + 1, BASE + i * MINUTE));
    const source = makeCalendarSource(meetings);
    const ledger = makeLedger();

    const outcome = await runCalendarSync({
      fetchBatch: source.fetchBatch,
      ingest: ledger.ingest,
      maxBatches: 6,
      maxItemsPerBatch: 50,
    });

    expect(outcome.complete).toBe(true);
    expect(outcome.batches).toBe(3);
    expect(ledger.rows.size).toBe(120);
    // The calendar deliberately has no persisted cursor: the window is re-read.
    const state = await loadSyncState();
    expect(state.lastCalendarSyncAt).toBeGreaterThan(0);
  });

  it('handles every meeting sharing one start time', async () => {
    const meetings = Array.from({ length: 120 }, (_, i) => meeting(i + 1, BASE));
    const source = makeCalendarSource(meetings);
    const ledger = makeLedger();
    const outcome = await runCalendarSync({ fetchBatch: source.fetchBatch, ingest: ledger.ingest, maxBatches: 6 });
    expect(outcome.complete).toBe(true);
    expect(ledger.rows.size).toBe(120);
  });

  it('a per-poll ceiling defers the rest instead of dropping it', async () => {
    const meetings = Array.from({ length: 300 }, (_, i) => meeting(i + 1, BASE + i * MINUTE));
    const source = makeCalendarSource(meetings);
    const ledger = makeLedger();
    const outcome = await runCalendarSync({ fetchBatch: source.fetchBatch, ingest: ledger.ingest, maxBatches: 2 });
    expect(outcome.complete).toBe(false);
    expect(outcome.batches).toBe(2);
    expect(outcome.truncated).toBe(true);
    expect(ledger.rows.size).toBe(100);
    // The next poll restarts from the window's start and picks up the rest.
    const second = await runCalendarSync({ fetchBatch: source.fetchBatch, ingest: ledger.ingest, maxBatches: 6 });
    expect(second.complete).toBe(true);
    expect(ledger.rows.size).toBe(300);
  });

  it('keeps occurrences that share an EntryID, while the ledger stays series-level', async () => {
    const occurrences: CalendarMeeting[] = [0, 1, 2].map((i) => ({
      ...meeting(i + 1, BASE + i * 7 * 24 * 60 * MINUTE),
      entryId: 'SERIES-SHARED',
      globalId: 'GLOBAL-SHARED',
      isRecurring: true,
      recurrenceState: 2,
    }));
    const source = makeCalendarSource(occurrences);
    const ingestCalls: CalendarMeeting[][] = [];
    const ledger = makeLedger();

    const outcome = await runCalendarSync({
      fetchBatch: source.fetchBatch,
      ingest: async (rows) => {
        ingestCalls.push(rows);
        return ledger.ingest(rows);
      },
      maxBatches: 4,
    });

    // Three occurrences reached the calendar consumer…
    expect(outcome.meetings).toHaveLength(3);
    expect(outcome.seen).toBe(3);
    expect(new Set(outcome.meetings.map((m) => m.startAt)).size).toBe(3);
    // …while the communications ledger keeps ONE series row, exactly as before.
    expect(ingestCalls).toHaveLength(1);
    expect(ingestCalls[0]).toHaveLength(1);
    expect(ledger.rows.size).toBe(1);
    expect([...ledger.rows.keys()]).toEqual(['SERIES-SHARED']);
  });

  it('a failed calendar read reports itself and writes nothing', async () => {
    const ledger = makeLedger();
    const outcome = await runCalendarSync({
      fetchBatch: async () => ({ ok: false, reason: 'Outlook did not respond', meetings: [], scanned: 0, truncated: false, incomplete: false, complete: false, cursorStartMs: 0, cursorEntryId: '' }),
      ingest: ledger.ingest,
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.reason).toContain('Outlook did not respond');
    expect(ledger.rows.size).toBe(0);
  });
});

describe('one ingestion path per source', () => {
  it('the pipeline consumes the sync outcome instead of re-writing the rows', () => {
    const pipeline = readFileSync(
      join(process.cwd(), 'src', 'renderer', 'lib', 'communications', 'pipeline.ts'),
      'utf8',
    );
    // The raw-list fallback must stay strictly a fallback: with a sync outcome
    // present the rows are already persisted by the catch-up.
    expect(pipeline).toContain('input.inbox.sync');
    expect(pipeline).toContain('input.calendar.sync');
  });

  it('the loop reports an unfinished catch-up rather than hiding it', () => {
    const agent = readFileSync(
      join(process.cwd(), 'src', 'renderer', 'lib', 'autonomousAgent', 'AutonomousAgent.ts'),
      'utf8',
    );
    expect(agent).toContain('catchUpIncomplete');
    expect(agent).toContain('Inbox catch-up incomplete');
  });
});
