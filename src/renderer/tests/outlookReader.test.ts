/**
 * The Outlook readers' paging contract, pinned against the REAL scripts.
 *
 * `communicationCatchUp.test.ts` proves the cursor policy above a deterministic
 * source. This file proves the source itself: `scripts/outlook_inbox.ps1` and
 * `scripts/outlook_calendar.ps1`, run for real through `-FixturePath` (a test
 * seam that replaces Outlook, never used by the app).
 *
 * Why it matters: the scripts' paging is the one piece of the lossless promise
 * that `tsc` and the unit tests cannot see. A page boundary on a timestamp alone
 * would drop the rest of a tie group; a `complete` flag reported too early would
 * let the cursor advance past unread mail. Both are exercised with more
 * messages than a page, including 100 messages sharing one timestamp.
 *
 * Windows-only: the readers are PowerShell + COM by nature. The suite skips
 * elsewhere and CI's unit job does not depend on it.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const isWindows = process.platform === 'win32';

function powershellPath(): string {
  const root = process.env.SystemRoot || 'C:\\Windows';
  return join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

const ROOT = process.cwd();
const INBOX = join(ROOT, 'scripts', 'outlook_inbox.ps1');
const CALENDAR = join(ROOT, 'scripts', 'outlook_calendar.ps1');

interface ReaderResult {
  ok: boolean;
  reason?: string;
  count: number;
  truncated: boolean;
  incomplete: boolean;
  complete: boolean;
  cursorTimeMs?: number;
  cursorEntryId?: string;
  cursorStartMs?: number;
  scanned: number;
  windowCount?: number;
  skippedPrivate?: number;
  messages?: Array<Record<string, unknown>>;
  meetings?: Array<Record<string, unknown>>;
}

function runReader(script: string, fixturePath: string, args: string[]): ReaderResult {
  const out = execFileSync(
    powershellPath(),
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-FixturePath', fixturePath, ...args],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 60_000 },
  );
  return JSON.parse(out.trim());
}

interface MailRow {
  entryId: string;
  receivedAt: number;
  subject: string;
  body: string;
  unread: boolean;
}

function writeMailFixture(dir: string, name: string, rows: MailRow[]): string {
  const p = join(dir, name);
  writeFileSync(p, JSON.stringify(rows));
  return p;
}

interface MeetingRow {
  entryId: string;
  startAt: number;
  endAt: number;
  subject: string;
  sensitivity?: number;
}

function writeMeetingFixture(dir: string, name: string, rows: MeetingRow[]): string {
  const p = join(dir, name);
  writeFileSync(p, JSON.stringify(rows));
  return p;
}

const MINUTE = 60_000;
const BASE = Date.UTC(2026, 8, 21, 8, 0, 0);

function mail(n: number, receivedAt: number): MailRow {
  return {
    entryId: `ENTRY-${String(n).padStart(4, '0')}`,
    receivedAt,
    subject: `Message ${n}`,
    body: `Body ${n}`,
    unread: true,
  };
}

/** Page through the whole window the way the app's catch-up does. */
function pageAll(
  script: string,
  fixturePath: string,
  windowArgs: string[],
  maxItems: number,
  key: 'messages' | 'meetings',
): { ids: string[]; batches: ReaderResult[] } {
  const ids: string[] = [];
  const batches: ReaderResult[] = [];
  let cursorTimeMs = 0;
  let cursorEntryId = '';
  for (let i = 0; i < 12; i++) {
    const cursorArgs =
      key === 'messages'
        ? ['-CursorTimeMs', String(cursorTimeMs), '-CursorEntryId', cursorEntryId]
        : ['-CursorStartMs', String(cursorTimeMs), '-CursorEntryId', cursorEntryId];
    const res = runReader(script, fixturePath, [...windowArgs, '-MaxItems', String(maxItems), ...cursorArgs]);
    batches.push(res);
    const rows = (res[key] ?? []) as Array<Record<string, unknown>>;
    ids.push(...rows.map((r) => String(r.entryId)));
    if (res.complete) break;
    if (rows.length === 0) break;
    cursorTimeMs = Number(key === 'messages' ? res.cursorTimeMs : res.cursorStartMs) || 0;
    cursorEntryId = String(res.cursorEntryId ?? '');
  }
  return { ids, batches };
}

describe.skipIf(!isWindows)('scripts/outlook_inbox.ps1 paging', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'gn-inbox-contract-'));
  });

  it(
    'pages 100 messages through a 40-item cap with nothing skipped and nothing repeated',
    () => {
      const rows = Array.from({ length: 100 }, (_, i) => mail(i + 1, BASE + i * MINUTE));
      const fixture = writeMailFixture(dir, 'mail-100.json', rows);
      const since = BASE - MINUTE;
      const until = BASE + 100 * MINUTE;

      const { ids, batches } = pageAll(INBOX, fixture, ['-SinceMs', String(since), '-UntilMs', String(until)], 40, 'messages');

      expect(batches.map((b) => b.count)).toEqual([40, 40, 20]);
      expect(batches.map((b) => b.truncated)).toEqual([true, true, false]);
      expect(batches.map((b) => b.complete)).toEqual([false, false, true]);
      // Newest first, exactly as written into the fixture.
      expect(ids).toEqual(rows.map((r) => r.entryId).reverse());
      expect(new Set(ids).size).toBe(100);
      expect(batches[batches.length - 1].windowCount).toBe(100);
    },
    120_000,
  );

  it(
    'continues a chain across separate processes — the restart case',
    () => {
      const rows = Array.from({ length: 100 }, (_, i) => mail(i + 1, BASE + i * MINUTE));
      const fixture = writeMailFixture(dir, 'mail-restart.json', rows);
      const since = BASE - MINUTE;
      const until = BASE + 100 * MINUTE;

      const first = runReader(INBOX, fixture, [
        '-SinceMs', String(since), '-UntilMs', String(until), '-MaxItems', '40',
      ]);
      expect(first.complete).toBe(false);
      expect(first.count).toBe(40);

      // A different process resumes exactly after the last returned message.
      const second = runReader(INBOX, fixture, [
        '-SinceMs', String(since), '-UntilMs', String(until), '-MaxItems', '40',
        '-CursorTimeMs', String(first.cursorTimeMs), '-CursorEntryId', String(first.cursorEntryId),
      ]);
      const secondIds = (second.messages ?? []).map((m) => m.entryId);
      const firstIds = (first.messages ?? []).map((m) => m.entryId);
      expect(secondIds.length).toBe(40);
      expect(secondIds.some((id) => firstIds.includes(id as string))).toBe(false);
      expect(secondIds[0]).toBe('ENTRY-0060');
    },
    120_000,
  );

  it(
    'handles 100 messages at ONE timestamp without losing the tie group or looping',
    () => {
      const rows = Array.from({ length: 100 }, (_, i) => mail(i + 1, BASE));
      const fixture = writeMailFixture(dir, 'mail-tie.json', rows);

      const { ids, batches } = pageAll(
        INBOX,
        fixture,
        ['-SinceMs', String(BASE - 1000), '-UntilMs', String(BASE + 1000)],
        40,
        'messages',
      );

      expect(batches.map((b) => b.count)).toEqual([40, 40, 20]);
      expect(new Set(ids).size).toBe(100);
      // Deterministic total order: descending ordinal EntryID within the tie.
      expect(ids[0]).toBe('ENTRY-0100');
      expect(ids[99]).toBe('ENTRY-0001');
      expect(batches[batches.length - 1].complete).toBe(true);
    },
    120_000,
  );

  it(
    'never reports complete when its own enumeration bound cut the scan',
    () => {
      const rows = Array.from({ length: 30 }, (_, i) => mail(i + 1, BASE + i * MINUTE));
      const fixture = writeMailFixture(dir, 'mail-scan.json', rows);
      const res = runReader(INBOX, fixture, [
        '-SinceMs', String(BASE - MINUTE), '-UntilMs', String(BASE + 60 * MINUTE),
        '-MaxItems', '40', '-MaxScan', '10',
      ]);
      expect(res.ok).toBe(true);
      expect(res.incomplete).toBe(true);
      expect(res.complete).toBe(false);
      // Whatever it managed to buffer is returned (the caller ingests it and
      // keeps its cursor put), but the window is never claimed as covered.
      expect(res.count).toBeLessThan(30);
      expect(res.incomplete || res.count === 0).toBe(true);
    },
    120_000,
  );

  it(
    'excludes what is outside the requested window',
    () => {
      const rows = [mail(1, BASE - 10 * MINUTE), mail(2, BASE), mail(3, BASE + 10 * MINUTE)];
      const fixture = writeMailFixture(dir, 'mail-window.json', rows);
      const res = runReader(INBOX, fixture, [
        '-SinceMs', String(BASE - MINUTE), '-UntilMs', String(BASE + MINUTE), '-MaxItems', '40',
      ]);
      expect(res.count).toBe(1);
      expect(String((res.messages ?? [])[0].entryId)).toBe('ENTRY-0002');
      expect(res.complete).toBe(true);
    },
    120_000,
  );
});

describe.skipIf(!isWindows)('scripts/outlook_calendar.ps1 paging', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'gn-calendar-contract-'));
  });

  const meeting = (n: number, startAt: number, sensitivity = 0): MeetingRow => ({
    entryId: `MEET-${String(n).padStart(4, '0')}`,
    startAt,
    endAt: startAt + 60 * MINUTE,
    subject: `Meeting ${n}`,
    sensitivity,
  });

  it(
    'pages 120 meetings through a 50-item cap, earliest first',
    () => {
      const rows = Array.from({ length: 120 }, (_, i) => meeting(i + 1, BASE + i * 60 * MINUTE));
      const fixture = writeMeetingFixture(dir, 'cal-120.json', rows);
      const start = BASE - MINUTE;
      const end = BASE + 130 * 60 * MINUTE;

      const { ids, batches } = pageAll(
        CALENDAR,
        fixture,
        ['-WindowStartMs', String(start), '-WindowEndMs', String(end)],
        50,
        'meetings',
      );

      expect(batches.map((b) => b.count)).toEqual([50, 50, 20]);
      expect(ids).toEqual(rows.map((r) => r.entryId));
      expect(new Set(ids).size).toBe(120);
      expect(batches[batches.length - 1].complete).toBe(true);
    },
    120_000,
  );

  it(
    'handles 120 meetings at ONE start time',
    () => {
      const rows = Array.from({ length: 120 }, (_, i) => meeting(i + 1, BASE));
      const fixture = writeMeetingFixture(dir, 'cal-tie.json', rows);
      const { ids, batches } = pageAll(
        CALENDAR,
        fixture,
        ['-WindowStartMs', String(BASE - 1000), '-WindowEndMs', String(BASE + 1000)],
        50,
        'meetings',
      );
      expect(batches.map((b) => b.count)).toEqual([50, 50, 20]);
      expect(new Set(ids).size).toBe(120);
    },
    120_000,
  );

  it(
    'never returns a Private or Confidential meeting, and never lets one consume a page slot',
    () => {
      const rows = [
        ...Array.from({ length: 5 }, (_, i) => meeting(i + 1, BASE + i * MINUTE, 2)), // Private
        ...Array.from({ length: 5 }, (_, i) => meeting(i + 11, BASE + i * MINUTE, 3)), // Confidential
        ...Array.from({ length: 50 }, (_, i) => meeting(i + 21, BASE + i * MINUTE, 0)),
      ];
      const fixture = writeMeetingFixture(dir, 'cal-private.json', rows);
      const res = runReader(CALENDAR, fixture, [
        '-WindowStartMs', String(BASE - MINUTE), '-WindowEndMs', String(BASE + 60 * MINUTE),
        '-MaxItems', '50',
      ]);
      expect(res.count).toBe(50);
      expect(res.skippedPrivate).toBe(10);
      expect(res.complete).toBe(true);
      const ids = (res.meetings ?? []).map((m) => String(m.entryId));
      expect(ids.every((id) => Number(id.slice(5)) >= 21)).toBe(true);
    },
    120_000,
  );
});
