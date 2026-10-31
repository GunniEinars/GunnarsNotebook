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
  incompleteReason?: string;
  complete: boolean;
  cursorTimeMs?: number;
  cursorEntryId?: string;
  cursorStartMs?: number;
  cursorOccurrenceStartMs?: number;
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
  globalId?: string;
  body?: string;
  location?: string;
  organizerName?: string;
  requiredAttendees?: string;
  isRecurring?: boolean;
  recurrenceState?: number;
  originalStartAt?: number;
  originalStartVerified?: boolean;
  startText?: string;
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
  let cursorOccurrenceStartMs = 0;
  let cursorEntryId = '';
  for (let i = 0; i < 12; i++) {
    const cursorArgs =
      key === 'messages'
        ? ['-CursorTimeMs', String(cursorTimeMs), '-CursorEntryId', cursorEntryId]
        : [
            '-CursorStartMs', String(cursorTimeMs),
            '-CursorOccurrenceStartMs', String(cursorOccurrenceStartMs),
            '-CursorEntryId', cursorEntryId,
          ];
    const res = runReader(script, fixturePath, [...windowArgs, '-MaxItems', String(maxItems), ...cursorArgs]);
    batches.push(res);
    const rows = (res[key] ?? []) as Array<Record<string, unknown>>;
    ids.push(...rows.map((r) => String(r.entryId)));
    if (res.complete) break;
    if (rows.length === 0) break;
    cursorTimeMs = Number(key === 'messages' ? res.cursorTimeMs : res.cursorStartMs) || 0;
    cursorOccurrenceStartMs = Number(res.cursorOccurrenceStartMs) || 0;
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

  it(
    'PROVIDER SEARCH: filters the window by text, sender and subject, token-wise and case-insensitively',
    () => {
      const rows: MailRow[] = [
        { entryId: 'E-DRAIN', receivedAt: BASE, subject: 'Frárennsli við suðurhlið', body: 'Við skoðuðum frárennslið.', unread: true },
        { entryId: 'E-STEYPA', receivedAt: BASE + MINUTE, subject: 'Steypa — spurning', body: 'Hvenær kemur steypan?', unread: true },
        { entryId: 'E-ARKIS', receivedAt: BASE + 2 * MINUTE, subject: 'Fundargerð', body: 'Arkís sendi yfirferð.', unread: true },
      ];
      const fixture = writeMailFixture(dir, 'mail-search.json', rows);
      const window = ['-SinceMs', String(BASE - MINUTE), '-UntilMs', String(BASE + 10 * MINUTE)];

      const byText = runReader(INBOX, fixture, [...window, '-SearchText', 'frárennsli']);
      expect(byText.count).toBe(1);
      expect(String((byText.messages ?? [])[0].entryId)).toBe('E-DRAIN');
      // Case-insensitive, and the participant's own name in the BODY matches too.
      expect(runReader(INBOX, fixture, [...window, '-SearchText', 'FRÁRENNSLI']).count).toBe(1);
      expect(runReader(INBOX, fixture, [...window, '-SearchText', 'arkís']).count).toBe(1);

      // Token-wise: every word must appear, in any order, so a paraphrase finds
      // the message rather than requiring the exact phrase.
      expect(runReader(INBOX, fixture, [...window, '-SearchText', 'yfirferð arkís ']).count).toBe(1);
      expect(runReader(INBOX, fixture, [...window, '-SearchText', 'arkís steypa']).count).toBe(0);

      // Subject and sender are their own criteria.
      expect(runReader(INBOX, fixture, [...window, '-SubjectText', 'steypa']).count).toBe(1);
      expect(runReader(INBOX, fixture, [...window, '-SubjectText', 'fundargerð']).count).toBe(1);

      // A search that matches nothing is empty and COMPLETE — the caller may
      // report "the mailbox has no such message", which an incomplete walk
      // could not support.
      const none = runReader(INBOX, fixture, [...window, '-SearchText', 'hljóðeinangrun']);
      expect(none.count).toBe(0);
      expect(none.complete).toBe(true);
      expect(none.windowCount).toBe(3); // still the whole window, nothing skipped

      // A search still pages honestly: 2 matches through a 1-item page.
      const p1 = runReader(INBOX, fixture, [...window, '-SearchText', 'e', '-MaxItems', '1']);
      expect(p1.count).toBe(1);
      expect(p1.truncated).toBe(true);
      const p2 = runReader(INBOX, fixture, [
        ...window, '-SearchText', 'e', '-MaxItems', '1',
        '-CursorTimeMs', String(p1.cursorTimeMs), '-CursorEntryId', String(p1.cursorEntryId),
      ]);
      expect(String((p2.messages ?? [])[0].entryId)).not.toBe(String((p1.messages ?? [])[0].entryId));
    },
    120_000,
  );

  it(
    'free-text values bind verbatim in the `-Param:value` form Rust emits — never as another parameter',
    () => {
      // The search text is chosen by the model, which reads email. Passed as
      // `-SearchText` `<value>`, a value starting with `-` was parsed as a
      // parameter NAME and failed the whole read. `outlook_fetch_inbox` now
      // emits ONE argv element, `-SearchText:<value>`; this runs the real script
      // with exactly that shape against values built to bind something else.
      const rows: MailRow[] = [
        { entryId: 'E-DASH', receivedAt: BASE, subject: 'Um -IncludeArchive rofann', body: 'texti', unread: true },
        { entryId: 'E-OTHER', receivedAt: BASE + MINUTE, subject: 'Annað', body: 'texti', unread: true },
      ];
      const fixture = writeMailFixture(dir, 'mail-hostile.json', rows);
      const window = ['-SinceMs', String(BASE - MINUTE), '-UntilMs', String(BASE + 10 * MINUTE)];

      // A value that IS a switch name is searched for, not switched on.
      const dashed = runReader(INBOX, fixture, [...window, '-SubjectText:-IncludeArchive']);
      expect(dashed.count).toBe(1);
      expect(String((dashed.messages ?? [])[0].entryId)).toBe('E-DASH');

      // A value naming the fixture seam does not redirect the read: it is text
      // that matches nothing, and the real fixture is still the one read.
      for (const hostile of ['-FixturePath:C:\\nowhere.json', 'x" -FixturePath "C:\\nowhere.json', '$env:USERNAME', 'a; Remove-Item x']) {
        const res = runReader(INBOX, fixture, [...window, `-SearchText:${hostile}`]);
        expect(res.count, hostile).toBe(0);
        expect(res.windowCount, hostile).toBe(2);
        expect(res.complete, hostile).toBe(true);
      }

      // Icelandic survives the colon form exactly as it does the two-arg form.
      expect(runReader(INBOX, fixture, [...window, '-SubjectText:annað']).count).toBe(1);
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

  it(
    'keeps three occurrences sharing one EntryID as three distinct payloads',
    () => {
      // The bug this pins: Pass 2 used a map keyed by EntryID, so every sibling
      // received one occurrence's start/end. RecurrenceState 2 = occurrence.
      const rows: MeetingRow[] = [0, 1, 2].map((i) => ({
        entryId: 'SERIES-ENTRY',
        globalId: 'GLOBAL-SERIES',
        subject: 'Weekly coordination',
        startAt: BASE + i * 7 * 24 * 60 * MINUTE,
        endAt: BASE + i * 7 * 24 * 60 * MINUTE + 60 * MINUTE,
        isRecurring: true,
        recurrenceState: 2,
      }));
      const fixture = writeMeetingFixture(dir, 'cal-shared-entry.json', rows);
      const res = runReader(CALENDAR, fixture, [
        '-WindowStartMs', String(BASE - MINUTE),
        '-WindowEndMs', String(BASE + 30 * 24 * 60 * MINUTE),
        '-MaxItems', '50',
      ]);
      expect(res.count).toBe(3);
      const out = (res.meetings ?? []) as Array<Record<string, unknown>>;
      expect(out.map((m) => m.entryId)).toEqual([
        'SERIES-ENTRY',
        'SERIES-ENTRY',
        'SERIES-ENTRY',
      ]);
      expect(new Set(out.map((m) => Number(m.startAt))).size).toBe(3);
      expect(new Set(out.map((m) => Number(m.endAt))).size).toBe(3);
      expect(out.every((m) => m.globalId === 'GLOBAL-SERIES')).toBe(true);
      expect(out.every((m) => m.recurrenceState === 2)).toBe(true);
      expect(out.every((m) => m.originalStartVerified === true)).toBe(true);
    },
    120_000,
  );

  it(
    'keeps two occurrences on the same day distinct',
    () => {
      const rows: MeetingRow[] = [
        {
          entryId: 'SERIES-DAY',
          globalId: 'GLOBAL-DAY',
          subject: 'Same-day series',
          startAt: BASE + 9 * 60 * MINUTE,
          endAt: BASE + 10 * 60 * MINUTE,
          isRecurring: true,
          recurrenceState: 2,
        },
        {
          entryId: 'SERIES-DAY',
          globalId: 'GLOBAL-DAY',
          subject: 'Same-day series',
          startAt: BASE + 15 * 60 * MINUTE,
          endAt: BASE + 16 * 60 * MINUTE,
          isRecurring: true,
          recurrenceState: 2,
        },
      ];
      const fixture = writeMeetingFixture(dir, 'cal-same-day.json', rows);
      const res = runReader(CALENDAR, fixture, [
        '-WindowStartMs', String(BASE - MINUTE),
        '-WindowEndMs', String(BASE + 24 * 60 * MINUTE),
        '-MaxItems', '50',
      ]);
      expect(res.count).toBe(2);
      const starts = (res.meetings ?? []).map((m) => Number(m.startAt));
      expect(starts).toEqual([BASE + 9 * 60 * MINUTE, BASE + 15 * 60 * MINUTE]);
    },
    120_000,
  );

  it(
    'retains a moved exception current start AND its original occurrence start',
    () => {
      const original = BASE + 3 * 24 * 60 * MINUTE;
      const moved = BASE + 10 * 24 * 60 * MINUTE;
      const rows: MeetingRow[] = [
        {
          entryId: 'SERIES-MOVED',
          globalId: 'GLOBAL-MOVED',
          subject: 'Moved exception',
          startAt: moved,
          endAt: moved + 60 * MINUTE,
          isRecurring: true,
          recurrenceState: 3,
          originalStartAt: original,
          originalStartVerified: true,
        },
        {
          entryId: 'SERIES-MOVED',
          globalId: 'GLOBAL-MOVED',
          subject: 'Normal sibling',
          startAt: BASE + 4 * 24 * 60 * MINUTE,
          endAt: BASE + 4 * 24 * 60 * MINUTE + 60 * MINUTE,
          isRecurring: true,
          recurrenceState: 2,
        },
      ];
      const fixture = writeMeetingFixture(dir, 'cal-moved.json', rows);
      const res = runReader(CALENDAR, fixture, [
        '-WindowStartMs', String(BASE - MINUTE),
        '-WindowEndMs', String(BASE + 30 * 24 * 60 * MINUTE),
        '-MaxItems', '50',
      ]);
      expect(res.count).toBe(2);
      const movedRow = (res.meetings ?? []).find((m) => m.recurrenceState === 3) as
        | Record<string, unknown>
        | undefined;
      expect(movedRow).toBeDefined();
      expect(Number(movedRow!.startAt)).toBe(moved);
      expect(Number(movedRow!.originalStartAt)).toBe(original);
      expect(movedRow!.originalStartVerified).toBe(true);
    },
    120_000,
  );

  it(
    'pages three occurrences that share a start, an EntryID and differ only in original start',
    () => {
      // EntryID alone cannot page these apart. The cursor's third component is
      // the ORIGINAL occurrence start.
      const moved = BASE + 10 * 24 * 60 * MINUTE;
      const rows: MeetingRow[] = [1, 2, 3].map((day) => ({
        entryId: 'SERIES-PAGE',
        globalId: 'GLOBAL-PAGE',
        subject: 'Same instant exceptions',
        startAt: moved,
        endAt: moved + 60 * MINUTE,
        isRecurring: true,
        recurrenceState: 3,
        originalStartAt: BASE + day * 24 * 60 * MINUTE,
        originalStartVerified: true,
      }));
      const fixture = writeMeetingFixture(dir, 'cal-tie-occurrence.json', rows);
      const { batches } = pageAll(
        CALENDAR,
        fixture,
        [
          '-WindowStartMs', String(BASE - MINUTE),
          '-WindowEndMs', String(BASE + 30 * 24 * 60 * MINUTE),
        ],
        1,
        'meetings',
      );
      expect(batches.map((b) => b.count)).toEqual([1, 1, 1]);
      const originals = batches
        .flatMap((b) => (b.meetings ?? []) as Array<Record<string, unknown>>)
        .map((m) => Number(m.originalStartAt));
      expect(originals).toEqual([
        BASE + 1 * 24 * 60 * MINUTE,
        BASE + 2 * 24 * 60 * MINUTE,
        BASE + 3 * 24 * 60 * MINUTE,
      ]);
      expect(batches[batches.length - 1].complete).toBe(true);
    },
    120_000,
  );

  it(
    'keeps a same-wall-clock occurrence on either side of a DST change distinct',
    () => {
      // The reader carries the provider's instant, never a wall-clock string; a
      // weekly 10:00 series therefore remains two occurrences when the UTC
      // offset changes between them.
      const first = Date.UTC(2026, 2, 22, 10, 0, 0); // before a spring-forward
      const second = Date.UTC(2026, 2, 29, 9, 0, 0); // same local 10:00, DST offset
      const rows: MeetingRow[] = [first, second].map((startAt) => ({
        entryId: 'SERIES-DST',
        globalId: 'GLOBAL-DST',
        subject: 'Weekly 10:00',
        startAt,
        endAt: startAt + 60 * MINUTE,
        startText: '10:00',
        isRecurring: true,
        recurrenceState: 2,
        originalStartAt: startAt,
      }));
      const fixture = writeMeetingFixture(dir, 'cal-dst.json', rows);
      const res = runReader(CALENDAR, fixture, [
        '-WindowStartMs', String(Date.UTC(2026, 2, 20)),
        '-WindowEndMs', String(Date.UTC(2026, 3, 2)),
        '-MaxItems', '50',
      ]);
      expect(res.count).toBe(2);
      const starts = (res.meetings ?? []).map((m) => Number(m.startAt));
      expect(starts).toEqual([first, second]);
      expect(starts[0]).not.toBe(starts[1]);
    },
    120_000,
  );
});
