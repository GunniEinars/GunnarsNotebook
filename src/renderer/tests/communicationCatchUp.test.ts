/**
 * The catch-up cursor invariant, and the proof that a reader cap cannot lose mail.
 *
 * The bug this file exists for: the reader returned the NEWEST page (40 items)
 * of a window and the cursor advanced to `now` regardless. An app closed long
 * enough to accumulate more than one page of mail therefore lost everything
 * older than the newest 40, silently, forever. Exactly-once persistence did not
 * help — the rows were never fetched in the first place.
 *
 * The contract now:
 *   `lastInboxSyncAt` means every message in the window at or before it that the
 *   source promised to expose is ingested. It NEVER advances because a batch cap,
 *   a per-cycle ceiling, a provider error or a failed row write got in the way.
 *
 * The source below is a deterministic stand-in for `outlook_inbox.ps1`,
 * implementing the same total order — (timestamp desc, entryId desc) — and the
 * same flags. The real script's own paging is pinned separately against fixtures
 * (`outlookReader.test.ts`, Windows only).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const backend = vi.hoisted(() => ({
  appState: {} as Record<string, string>,
}));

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
  CURSOR_OVERLAP_MS,
  SYNC_STATE_KEY,
  catchUpFloorFor,
  loadSyncState,
  runInboxSync,
  type InboxBatchRequest,
  type InboxBatchResult,
  type IngestResult,
} from '../lib/communications/sync';
import type { InboxMessage } from '../lib/inboxWatcher';

const HOUR = 3_600_000;
const MINUTE = 60_000;

// ── The deterministic source ─────────────────────────────────────────────────

interface SourceOptions {
  /** Cap the source applies per read, i.e. the reader's page size. */
  pageSize?: number;
  /** Stop enumerating after this many window items and report `incomplete`. */
  maxScan?: number;
}

interface Source {
  fetchBatch: (request: InboxBatchRequest) => Promise<InboxBatchResult>;
  reads: InboxBatchRequest[];
}

const msg = (n: number, receivedAt: number, over: Partial<InboxMessage> = {}): InboxMessage => ({
  entryId: `ENTRY-${String(n).padStart(4, '0')}`,
  conversationId: `CONV-${n}`,
  receivedAt,
  receivedText: '01.01.2026 10:00',
  senderName: `Sender ${n}`,
  senderEmail: `sender${n}@example.is`,
  toRecipients: 'gunnar@verkis.is',
  subject: `Message ${n}`,
  body: `Body ${n}`,
  unread: true,
  hasAttachments: false,
  attachments: [],
  ...over,
});

function makeSource(messages: InboxMessage[], options: SourceOptions = {}): Source {
  const pageSize = options.pageSize ?? 40;
  const reads: InboxBatchRequest[] = [];
  // (receivedAt desc, entryId desc) — ordinal comparison, same as the script.
  const ordered = [...messages].sort((a, b) =>
    a.receivedAt !== b.receivedAt
      ? b.receivedAt - a.receivedAt
      : a.entryId < b.entryId
        ? 1
        : a.entryId > b.entryId
          ? -1
          : 0,
  );

  return {
    reads,
    async fetchBatch(request: InboxBatchRequest): Promise<InboxBatchResult> {
      reads.push({ ...request });
      const hasCursor = Number(request.cursorTimeMs) > 0;

      let scanned = 0;
      const inWindow: InboxMessage[] = [];
      for (const m of ordered) {
        scanned += 1;
        if (m.receivedAt > request.untilMs) continue;
        if (m.receivedAt < request.sinceMs) break;
        if (options.maxScan && inWindow.length >= options.maxScan) {
          return {
            ok: true,
            messages: [],
            scanned,
            truncated: false,
            incomplete: true,
            complete: false,
            cursorTimeMs: 0,
            cursorEntryId: '',
          };
        }
        inWindow.push(m);
      }

      const afterCursor = inWindow.filter(
        (m) =>
          !hasCursor ||
          m.receivedAt < request.cursorTimeMs ||
          (m.receivedAt === request.cursorTimeMs && m.entryId < request.cursorEntryId),
      );
      const page = afterCursor.slice(0, Math.min(request.maxItems || pageSize, pageSize));
      const truncated = afterCursor.length > page.length;
      const last = page[page.length - 1];
      return {
        ok: true,
        messages: page,
        scanned,
        truncated,
        incomplete: false,
        complete: !truncated,
        cursorTimeMs: truncated && last ? last.receivedAt : 0,
        cursorEntryId: truncated && last ? last.entryId : '',
      };
    },
  };
}

/** A stand-in for the `communications` table: UNIQUE(provider, externalId). */
function makeLedger(options: { failOn?: string } = {}) {
  const rows = new Map<string, InboxMessage>();
  return {
    rows,
    async ingest(messages: InboxMessage[]): Promise<IngestResult> {
      const result: IngestResult = { seen: 0, created: 0, refreshed: 0, failed: 0, createdIds: [] };
      for (const m of messages) {
        result.seen += 1;
        if (options.failOn && m.entryId === options.failOn) {
          result.failed += 1;
          continue;
        }
        if (rows.has(m.entryId)) continue;
        rows.set(m.entryId, m);
        result.created += 1;
        result.createdIds.push(m.entryId);
      }
      return result;
    },
  };
}

async function readCursor(): Promise<number> {
  return (await loadSyncState()).lastInboxSyncAt;
}

beforeEach(() => {
  backend.appState = {};
});

// ── The proof: 100 messages, a 40-message reader cap ─────────────────────────

describe('a 100-message catch-up through a 40-item reader cap is lossless', () => {
  const NOW = Date.UTC(2026, 8, 21, 12, 0, 0);
  const messages = Array.from({ length: 100 }, (_, i) => msg(i + 1, NOW - (100 - i) * MINUTE));

  it('pages 40/40/20 across cycles and persists every row exactly once', async () => {
    const source = makeSource(messages, { pageSize: 40 });
    const ledger = makeLedger();
    // One batch per cycle, so the continuation is exercised across cycles the
    // way the 35-minute loop actually runs it.
    const cycle = (now: number) =>
      runInboxSync({ fetchBatch: source.fetchBatch, ingest: ledger.ingest, now, maxBatches: 1 });

    const first = await cycle(NOW);
    expect(first.batches).toBe(1);
    expect(first.fetched).toBe(40);
    expect(first.catchUpIncomplete).toBe(true);
    expect(first.created).toBe(40);
    // The safe cursor must NOT have moved: the window is not covered yet.
    expect(await readCursor()).toBe(0);
    expect(first.safeCursorMs).toBe(0);

    const second = await cycle(NOW + 35 * MINUTE);
    expect(second.created).toBe(40);
    expect(await readCursor()).toBe(0);

    const third = await cycle(NOW + 70 * MINUTE);
    expect(third.created).toBe(20);
    expect(third.catchUpComplete).toBe(true);
    // Coverage proven: the cursor advances to the window's upper bound.
    expect(third.safeCursorMs).toBe(NOW);
    expect(await readCursor()).toBe(NOW);

    expect(ledger.rows.size).toBe(100);
    for (const m of messages) expect(ledger.rows.get(m.entryId)).toBeTruthy();
  });

  it('re-running the whole window imports zero new rows', async () => {
    const source = makeSource(messages, { pageSize: 40 });
    const ledger = makeLedger();
    // Finish the catch-up in three cycles.
    for (let i = 0; i < 3; i++) {
      await runInboxSync({ fetchBatch: source.fetchBatch, ingest: ledger.ingest, now: NOW + i * 35 * MINUTE, maxBatches: 1 });
    }
    expect(ledger.rows.size).toBe(100);

    // Next poll: a normal window starting at the cursor. Every row re-read,
    // nothing re-created.
    const again = await runInboxSync({
      fetchBatch: source.fetchBatch,
      ingest: ledger.ingest,
      now: NOW + HOUR,
      maxBatches: 4,
    });
    expect(again.created).toBe(0);
    expect(again.fetched).toBeGreaterThan(0);
    expect(ledger.rows.size).toBe(100);
  });

  it('the window overlaps the previous cursor, so a boundary message is re-read', async () => {
    const source = makeSource(messages, { pageSize: 40 });
    const ledger = makeLedger();
    for (let i = 0; i < 3; i++) {
      await runInboxSync({ fetchBatch: source.fetchBatch, ingest: ledger.ingest, now: NOW + i * 35 * MINUTE, maxBatches: 1 });
    }
    await runInboxSync({ fetchBatch: source.fetchBatch, ingest: ledger.ingest, now: NOW + HOUR, maxBatches: 4 });
    const nextWindow = source.reads[source.reads.length - 1];
    expect(nextWindow.sinceMs).toBe(NOW - CURSOR_OVERLAP_MS);
  });
});

// ── Same-timestamp tie ───────────────────────────────────────────────────────

describe('more messages at one timestamp than a page holds', () => {
  const NOW = Date.UTC(2026, 8, 21, 12, 0, 0);
  const AT = NOW - HOUR;

  it('never loses a member of the tie group and never loops forever', async () => {
    const messages = Array.from({ length: 95 }, (_, i) => msg(i + 1, AT));
    const source = makeSource(messages, { pageSize: 40 });
    const ledger = makeLedger();

    let cycles = 0;
    while (cycles < 10) {
      cycles += 1;
      const outcome = await runInboxSync({
        fetchBatch: source.fetchBatch,
        ingest: ledger.ingest,
        now: NOW + (cycles - 1) * 35 * MINUTE,
        maxBatches: 1,
      });
      if (outcome.catchUpComplete) break;
    }

    expect(cycles).toBeLessThanOrEqual(3);
    expect(ledger.rows.size).toBe(95);
    for (const m of messages) expect(ledger.rows.has(m.entryId)).toBe(true);
  });

  it('a continuation that does not advance is refused, never treated as coverage', async () => {
    const messages = Array.from({ length: 95 }, (_, i) => msg(i + 1, AT));
    const stuck = async (request: InboxBatchRequest): Promise<InboxBatchResult> => ({
      ok: true,
      messages: messages.slice(0, Math.min(request.maxItems, 40)),
      scanned: 95,
      truncated: true,
      incomplete: false,
      complete: false,
      // The same cursor every time — a broken reader must not loop.
      cursorTimeMs: AT,
      cursorEntryId: 'ENTRY-0040',
    });
    const ledger = makeLedger();
    const outcome = await runInboxSync({
      fetchBatch: stuck,
      ingest: ledger.ingest,
      now: NOW,
      maxBatches: 8,
    });
    expect(outcome.catchUpIncomplete).toBe(true);
    expect(outcome.batches).toBe(2); // the second read notices the stall
    expect(await readCursor()).toBe(0);
  });
});

// ── Interruption ─────────────────────────────────────────────────────────────

describe('an interrupted catch-up resumes instead of claiming the interval', () => {
  const NOW = Date.UTC(2026, 8, 21, 12, 0, 0);
  const messages = Array.from({ length: 100 }, (_, i) => msg(i + 1, NOW - (100 - i) * MINUTE));

  it('keeps what was read, leaves the cursor put, and finishes next cycle', async () => {
    const ledger = makeLedger();
    let failNext = false;
    const source = makeSource(messages, { pageSize: 40 });
    const flaky = async (request: InboxBatchRequest): Promise<InboxBatchResult> => {
      if (failNext) {
        failNext = false;
        throw new Error('Outlook did not respond within 90 seconds');
      }
      return source.fetchBatch(request);
    };

    const first = await runInboxSync({ fetchBatch: flaky, ingest: ledger.ingest, now: NOW, maxBatches: 1 });
    expect(first.created).toBe(40);
    expect(first.catchUpIncomplete).toBe(true);

    // The next cycle's provider read fails outright.
    failNext = true;
    const failed = await runInboxSync({ fetchBatch: flaky, ingest: ledger.ingest, now: NOW + 35 * MINUTE, maxBatches: 4 });
    expect(failed.ok).toBe(false);
    expect(failed.created).toBe(0);
    expect(await readCursor()).toBe(0);
    expect(failed.catchUpIncomplete).toBe(true);
    // The durable state says why, so a stuck catch-up is visible.
    const state = await loadSyncState();
    expect(state.lastCatchUpIncomplete?.reason).toContain('provider read failed');

    // It resumes from the same continuation and finishes.
    const resumed = await runInboxSync({ fetchBatch: flaky, ingest: ledger.ingest, now: NOW + 70 * MINUTE, maxBatches: 4 });
    expect(resumed.catchUpComplete).toBe(true);
    expect(await readCursor()).toBe(NOW);
    expect(ledger.rows.size).toBe(100);
  });

  it('a row that fails to persist keeps the cursor put and is retried', async () => {
    const ledger = makeLedger({ failOn: 'ENTRY-0007' });
    const source = makeSource(messages, { pageSize: 40 });
    const outcome = await runInboxSync({ fetchBatch: source.fetchBatch, ingest: ledger.ingest, now: NOW, maxBatches: 4 });
    expect(outcome.failed).toBe(1);
    expect(outcome.catchUpIncomplete).toBe(true);
    expect(await readCursor()).toBe(0);

    // The failure clears; the retry writes the missing row and completes.
    const retryLedger = makeLedger();
    for (const row of ledger.rows.values()) retryLedger.rows.set(row.entryId, row);
    const retry = await runInboxSync({ fetchBatch: source.fetchBatch, ingest: retryLedger.ingest, now: NOW + 35 * MINUTE, maxBatches: 4 });
    expect(retry.catchUpComplete).toBe(true);
    expect(retryLedger.rows.size).toBe(100);
  });
});

// ── Multi-day closure ────────────────────────────────────────────────────────

describe('the app was closed for days', () => {
  it('covers the entire gap, not the newest page', async () => {
    const NOW = Date.UTC(2026, 8, 21, 12, 0, 0);
    const FIVE_DAYS_AGO = NOW - 5 * 24 * HOUR;
    // 240 messages spread over five days: six pages of 40.
    const messages = Array.from({ length: 240 }, (_, i) => msg(i + 1, FIVE_DAYS_AGO + i * (5 * 24 * HOUR) / 240));
    const source = makeSource(messages, { pageSize: 40 });
    const ledger = makeLedger();

    // Pretend the cursor is where it was before the app closed.
    backend.appState[SYNC_STATE_KEY] = JSON.stringify({ lastInboxSyncAt: FIVE_DAYS_AGO - HOUR });

    let cycles = 0;
    while (cycles < 12) {
      cycles += 1;
      const outcome = await runInboxSync({
        fetchBatch: source.fetchBatch,
        ingest: ledger.ingest,
        now: NOW + (cycles - 1) * 35 * MINUTE,
        maxBatches: 2,
      });
      if (outcome.catchUpComplete) break;
    }

    expect(cycles).toBe(3); // 2 batches/cycle, 40/page
    expect(ledger.rows.size).toBe(240);
    // The cursor lands on the catch-up's window top, not on `now`.
    expect(await readCursor()).toBe(NOW);
  });
});

// ── The floor policy ─────────────────────────────────────────────────────────

describe('the window floor', () => {
  it('is the safe cursor minus the overlap — with no cap on the gap', () => {
    const now = Date.UTC(2026, 8, 21, 12, 0, 0);
    expect(catchUpFloorFor(0, 2, now)).toBe(now - 2 * HOUR);
    expect(catchUpFloorFor(now - 45 * MINUTE, 2, now)).toBe(now - 45 * MINUTE - CURSOR_OVERLAP_MS);
    // A gap of 90 days is a backlog to cover, not a reason to skip it.
    expect(catchUpFloorFor(now - 90 * 24 * HOUR, 2, now)).toBe(now - 90 * 24 * HOUR - CURSOR_OVERLAP_MS);
  });

  it('is what the state machine actually opens the window with', async () => {
    const NOW = Date.UTC(2026, 8, 21, 12, 0, 0);
    const messages = [msg(1, NOW - 1000)];
    const source = makeSource(messages);
    const ledger = makeLedger();
    backend.appState[SYNC_STATE_KEY] = JSON.stringify({ lastInboxSyncAt: NOW - 6 * HOUR });
    await runInboxSync({ fetchBatch: source.fetchBatch, ingest: ledger.ingest, now: NOW });
    expect(source.reads[0].sinceMs).toBe(NOW - 6 * HOUR - CURSOR_OVERLAP_MS);
    expect(source.reads[0].untilMs).toBe(NOW);
  });

  it('reads a bounded window on a first sync, and starts the cursor there', async () => {
    const NOW = Date.UTC(2026, 8, 21, 12, 0, 0);
    const messages = [msg(1, NOW - 30 * MINUTE)];
    const source = makeSource(messages);
    const ledger = makeLedger();
    const outcome = await runInboxSync({
      fetchBatch: source.fetchBatch,
      ingest: ledger.ingest,
      now: NOW,
      firstSyncLookbackHours: 6,
    });
    expect(source.reads[0].sinceMs).toBe(NOW - 6 * HOUR);
    expect(outcome.catchUpComplete).toBe(true);
    expect(await readCursor()).toBe(NOW);
  });
});

// ── Per-cycle ceiling and the reader's own bound ─────────────────────────────

describe('a cap is always reported, never silent', () => {
  const NOW = Date.UTC(2026, 8, 21, 12, 0, 0);

  it('the per-cycle ceiling defers work and records it', async () => {
    const messages = Array.from({ length: 500 }, (_, i) => msg(i + 1, NOW - (500 - i) * MINUTE));
    const source = makeSource(messages, { pageSize: 40 });
    const ledger = makeLedger();
    const outcome = await runInboxSync({
      fetchBatch: source.fetchBatch,
      ingest: ledger.ingest,
      now: NOW,
      // A wide first window: this test is about the ceiling, not the floor.
      firstSyncLookbackHours: 12,
      maxBatches: 4,
    });
    expect(outcome.batches).toBe(4);
    expect(outcome.fetched).toBe(160);
    expect(outcome.catchUpIncomplete).toBe(true);
    expect(outcome.catchUpReason).toContain('ceiling');
    const state = await loadSyncState();
    expect(state.inboxCatchUp?.cursorTimeMs).toBeGreaterThan(0);
    expect(state.lastCatchUpIncomplete?.reason).toContain('ceiling');
    expect(await readCursor()).toBe(0);
  });

  it("the reader's own enumeration bound is surfaced as incomplete", async () => {
    const messages = Array.from({ length: 30 }, (_, i) => msg(i + 1, NOW - (30 - i) * MINUTE));
    const source = makeSource(messages, { pageSize: 40, maxScan: 10 });
    const ledger = makeLedger();
    const outcome = await runInboxSync({ fetchBatch: source.fetchBatch, ingest: ledger.ingest, now: NOW });
    expect(outcome.scanLimitHit).toBe(true);
    expect(outcome.catchUpIncomplete).toBe(true);
    expect(await readCursor()).toBe(0);
  });
});

// ── Wiring ───────────────────────────────────────────────────────────────────

describe('the loop uses the paged reader, not a single capped read', () => {
  const read = (p: string) => readFileSync(join(process.cwd(), 'src', 'renderer', 'lib', ...p.split('/')), 'utf8');

  it('the watcher runs the state machine', () => {
    const watcher = read('inboxWatcher.ts');
    expect(watcher).toContain('runInboxSync(');
    // The old single capped read is gone: the reader's continuation cursor is
    // passed on every call, and nothing derives a duration window any more.
    expect(watcher).toContain('cursorTimeMs: request.cursorTimeMs');
    expect(watcher).not.toContain('hoursBack');
  });

  it('only the state machine writes the cursor', () => {
    const source = read('communications/sync.ts');
    // `ingestInboxMessages` must not save sync state: coverage is the machine's
    // decision, and a plain ingest has no idea what window it was part of.
    const ingest = source.slice(source.indexOf('export async function ingestInboxMessages'));
    expect(ingest.slice(0, 700)).not.toContain('saveSyncState');
    // The invariant is written into the module, where the next reader will see it.
    expect(source).toContain('THE CURSOR INVARIANT');
    expect(source).toContain('NEVER advances because a batch cap was reached');
  });

  it('the calendar pages too', () => {
    const watcher = read('calendarWatcher.ts');
    expect(watcher).toContain('runCalendarSync(');
  });
});
