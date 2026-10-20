/**
 * Calendar "minutes saved" markers — the marker must sit on the MEETING date,
 * never on the date the minutes were created, analysed, edited or saved.
 *
 * The reported defect: 15 October showed a "minutes saved" marker though no
 * meeting or minutes belonged to that day. The date-cell marker used
 * `rec.meetingDate ? new Date(rec.meetingDate) : rec.createdAt` — so a record
 * whose meeting date was unknown (or whose date-only string was parsed as UTC)
 * was pinned to the day it happened to be saved.
 *
 * These tests pin the replacement: `meetingMinutesMarkerDates` in
 * meetingMinutesService. Synthetic data only.
 */

import { describe, it, expect, vi } from 'vitest';

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: async () => null, listen: async () => () => {} },
}));

import {
  minutesMarkerDay,
  meetingMinutesMarkerDates,
  localDayFromKey,
  matchMinutesForEvent,
} from '../lib/meetingMinutesService';
import { toIsoDate } from '../lib/dateFormat';
import type { MeetingMinutesRecord } from '../components/meetings/meetingMinutesTypes';

type Rec = Pick<MeetingMinutesRecord, 'data' | 'meetingDate' | 'createdAt' | 'projectId'>;

const SAVED_ON = Date.UTC(2026, 9, 15, 13, 30, 0); // 15 October 2026

function rec(o: Partial<Rec> & { data?: any }): Rec {
  const { data, ...rest } = o;
  return {
    projectId: 'p1',
    data: { subtype: 'meeting_minutes', language: 'is', ...(data ?? {}) },
    meetingDate: '',
    createdAt: SAVED_ON,
    ...rest,
  } as Rec;
}

/** The marker dates as `YYYY-MM-DD` local keys. */
const keysOf = (records: Rec[]) => meetingMinutesMarkerDates(records).map((d) => toIsoDate(d));

describe('minutes marker — the meeting date, never the saved date', () => {
  it('marks 6 October for minutes dated 6 October, even when saved on 15 October', () => {
    const r = rec({ meetingDate: '2026-10-06', data: { date: '2026-10-06' } });
    expect(minutesMarkerDay(r)).toBe('2026-10-06');
    expect(keysOf([r])).toEqual(['2026-10-06']);
    expect(keysOf([r])).not.toContain('2026-10-15');
  });

  it('marks 13 October for minutes dated 13 October', () => {
    const r = rec({ meetingDate: '2026-10-13', data: { date: '2026-10-13' } });
    expect(keysOf([r])).toEqual(['2026-10-13']);
  });

  it('NEVER uses createdAt: a record with no meeting date produces no marker', () => {
    const r = rec({ meetingDate: '', data: {} }); // only a saved date is known
    expect(minutesMarkerDay(r)).toBe('');
    expect(meetingMinutesMarkerDates([r])).toEqual([]);
  });

  it('falls back to the raw blob date when the flattened column is empty', () => {
    const r = rec({ meetingDate: '', data: { date: '2026-10-06' } });
    expect(minutesMarkerDay(r)).toBe('2026-10-06');
  });

  it('normalises a legacy `data.meetingDate` epoch', () => {
    const r = rec({ meetingDate: '', data: { meetingDate: Date.UTC(2026, 5, 10, 12, 0, 0) } });
    expect(minutesMarkerDay(r)).toBe('2026-06-10');
  });

  it('saving on 15 October does not mark 15 October when the meeting was on the 6th', () => {
    const minutes = [
      rec({ meetingDate: '2026-10-06', data: { date: '2026-10-06' } }),
      rec({ meetingDate: '2026-06-10', data: { date: '2026-06-10' } }),
    ];
    const keys = keysOf(minutes);
    expect(keys).toEqual(expect.arrayContaining(['2026-10-06', '2026-06-10']));
    expect(keys).not.toContain('2026-10-15');
  });
});

describe('minutes marker — timezone independence', () => {
  it('a date-only key is built from LOCAL components, so no UTC shift can move it', () => {
    for (const key of ['2026-10-06', '2026-01-01', '2026-12-31']) {
      const d = localDayFromKey(key)!;
      expect(d.getFullYear()).toBe(Number(key.slice(0, 4)));
      expect(d.getMonth()).toBe(Number(key.slice(5, 7)) - 1);
      expect(d.getDate()).toBe(Number(key.slice(8, 10)));
      // Round-trips through the local formatter unchanged (never 5 Oct for 6 Oct).
      expect(toIsoDate(d)).toBe(key);
    }
  });

  it('a marker Date matches its key under the local calendar', () => {
    const r = rec({ meetingDate: '2026-10-06', data: { date: '2026-10-06' } });
    const [d] = meetingMinutesMarkerDates([r]);
    expect(toIsoDate(d)).toBe('2026-10-06');
  });
});

describe('minutes marker — invalid input is conservative', () => {
  it('an impossible date (2026-02-31) yields no marker', () => {
    expect(minutesMarkerDay(rec({ meetingDate: '2026-02-31', data: { date: '2026-02-31' } }))).toBe('');
  });

  it('a non-date string yields no marker', () => {
    expect(minutesMarkerDay(rec({ meetingDate: 'ekki dagsetning', data: { date: '???' } }))).toBe('');
  });

  it('an empty/zero epoch yields no marker', () => {
    expect(minutesMarkerDay(rec({ meetingDate: '', data: { meetingDate: 0 } }))).toBe('');
  });
});

describe('minutes marker — dedupe and recurrence', () => {
  it('several records on one day produce ONE marker', () => {
    const minutes = [
      rec({ meetingDate: '2026-10-06', data: { date: '2026-10-06' } }),
      rec({ meetingDate: '2026-10-06', data: { date: '2026-10-06' } }),
      rec({ meetingDate: '2026-10-06', data: { date: '2026-10-06' } }),
    ];
    const dates = meetingMinutesMarkerDates(minutes);
    expect(dates).toHaveLength(1);
    expect(toIsoDate(dates[0])).toBe('2026-10-06');
  });

  it('a recurring-occurrence minutes record marks its own occurrence day', () => {
    const r = rec({
      meetingDate: '2026-10-06',
      data: { date: '2026-10-06', sourceEventId: 'series-1#2026-10-06' },
    });
    expect(keysOf([r])).toEqual(['2026-10-06']);
  });
});

describe('minutes marker — calendar reload reflects a new save', () => {
  it('a new on-date record appears without disturbing existing markers', () => {
    const before = [rec({ meetingDate: '2026-10-06', data: { date: '2026-10-06' } })];
    expect(keysOf(before)).toEqual(['2026-10-06']);

    const after = [
      ...before,
      rec({ meetingDate: '2026-10-13', data: { date: '2026-10-13' } }),
    ];
    expect(keysOf(after)).toEqual(expect.arrayContaining(['2026-10-06', '2026-10-13']));
    expect(keysOf(after)).not.toContain('2026-10-15');
  });
});

describe('minutesDay and the matcher share the marker day', () => {
  it('the exact occurrence link still resolves for a recurring virtual occurrence', () => {
    const r = rec({
      meetingDate: '2026-10-06',
      data: { date: '2026-10-06', sourceEventId: 'series-1#2026-10-06' },
    });
    const event = { id: 'series-1-recur-0', startDate: Date.UTC(2026, 9, 6, 9, 0, 0), projectId: 'p1' } as any;
    const match = matchMinutesForEvent([r as any], event);
    expect(match.kind).toBe('exact');
  });

  it('a record with no meeting date does not heuristically match a same-day event', () => {
    const r = rec({ meetingDate: '', data: {} });
    const event = { id: 'ev-x', startDate: SAVED_ON, projectId: 'p1' } as any;
    // The heuristic requires a genuine meeting day; a saved-only record must not
    // silently attach to whatever meeting shares that calendar day.
    expect(matchMinutesForEvent([r as any], event).kind).toBe('none');
  });
});
