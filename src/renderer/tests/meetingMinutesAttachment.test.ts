/**
 * Meeting minutes attachments — the shared persistence path.
 *
 * Covers the mission's acceptance scenarios that do not need the native window:
 * past / completed / future meetings, attaching to a record that already has
 * minutes, an ambiguous same-day match, restart-style re-read persistence, and
 * "no collateral changes" (attaching never moves the meeting's date, attendees
 * or project).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const NOW = Date.UTC(2026, 9, 15, 9, 0, 0); // 2026-10-15

type Row = {
  id: string;
  projectId: string | null;
  title: string;
  summary: string;
  data: any;
  meetingTitle: string;
  meetingNo: string;
  meetingDate: string;
  language: string;
  createdAt: number;
  updatedAt: number;
};

let rows: Row[] = [];
let storedCounter = 0;

function flatten(blob: any): Partial<Row> {
  return {
    meetingTitle: String(blob?.meetingTitle ?? ''),
    meetingNo: String(blob?.meetingNo ?? ''),
    meetingDate: String(blob?.date ?? ''),
    language: String(blob?.language ?? 'en'),
  };
}

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'meetingMinutes:get':
      return rows.find((r) => r.id === args.id) ?? null;
    case 'meetingMinutes:list':
      return args?.projectId ? rows.filter((r) => r.projectId === args.projectId) : [...rows];
    case 'meetingMinutes:create': {
      // `meeting_minutes_create(data)` takes one `data` argument; the caller
      // wraps projectId/title/summary/blob inside it.
      const p =
        args.data && typeof args.data === 'object' && 'data' in args.data ? args.data : args;
      const blob = typeof p.data === 'string' ? JSON.parse(p.data) : p.data ?? {};
      const id = `mm-${rows.length + 1}`;
      const row: Row = {
        id,
        projectId: p.projectId ?? null,
        title: p.title ?? '',
        summary: p.summary ?? '',
        data: blob,
        createdAt: NOW,
        updatedAt: NOW,
        ...flatten(blob),
      } as Row;
      rows.push(row);
      return { ...row };
    }
    case 'meetingMinutes:update': {
      const row = rows.find((r) => r.id === args.id);
      if (!row) throw new Error('row not found');
      const blob = args.data?.data ?? args.data;
      row.data = typeof blob === 'string' ? JSON.parse(blob) : blob;
      row.updatedAt = NOW + 1;
      Object.assign(row, flatten(row.data));
      return { ...row };
    }
    case 'task:storeAttachments': {
      storedCounter += 1;
      const name = String(args.filePaths[0]).split(/[\\/]/).pop();
      return [
        {
          name,
          storedPath: `C:/appdata/meetings/meeting_${args.taskId}/${storedCounter}_${name}`,
          type: 'document',
          size: 1234,
        },
      ];
    }
    case 'task:deleteAttachment':
      return null;
    case 'task:openAttachment':
      return null;
    case 'project:list':
      return [{ id: 'p1', name: 'Menningarhúsið', projectNr: '24123' }];
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

import {
  matchMinutesForEvent,
  attachFileToMeeting,
  attachFileToRecord,
  removeFileFromRecord,
  recordFiles,
  seedMinutesFromEvent,
  resolveMeetingForRequest,
} from '../lib/meetingMinutesService';

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

beforeEach(() => {
  rows = [];
  storedCounter = 0;
  invoke.mockClear();
});

describe('attach minutes to meetings of any age', () => {
  it('Scenario 1 — a past meeting (last week) accepts minutes and persists them', async () => {
    const event = {
      id: 'ev-past',
      title: 'Hönnunarfundur',
      projectId: 'p1',
      startDate: NOW - 7 * 86_400_000,
      endDate: NOW - 7 * 86_400_000 + 3_600_000,
      startTime: 540,
      endTime: 600,
      location: 'Verkís',
      attendees: ['Jón', 'Anna'],
    } as any;

    const result = await attachFileToMeeting(event, 'C:/tmp/fundargerd.pdf', {
      addedBy: 'user',
      project: { name: 'Menningarhúsið', projectNr: '24123' },
      records: rows,
    });

    expect(result.created).toBe(true);
    expect(result.file.name).toBe('fundargerd.pdf');
    // Persisted, linked to the exact event, and readable back.
    const fresh = rows.find((r) => r.id === result.record.id)!;
    expect(fresh.data.sourceEventId).toBe('ev-past');
    expect(recordFiles(fresh)).toHaveLength(1);
    // Date and attendees came from the event, unchanged by the attach.
    expect(fresh.data.date).toBe(day(event.startDate));
    expect(fresh.data.attendees.map((a: any) => a.name)).toEqual(['Jón', 'Anna']);
  });

  it('Scenario 2 — a completed (past) meeting keeps its own facts when minutes are added', async () => {
    rows.push({
      id: 'mm-done',
      projectId: 'p1',
      title: 'Fundur',
      summary: '',
      data: {
        subtype: 'meeting_minutes',
        language: 'is',
        date: '2026-06-10',
        meetingTitle: 'Samræmingarfundur',
        attendees: [{ id: 'a1', name: 'Jón', present: true }],
        files: [],
      },
      meetingTitle: 'Samræmingarfundur',
      meetingNo: '',
      meetingDate: '2026-06-10',
      language: 'is',
      createdAt: NOW,
      updatedAt: NOW,
    });
    const event = {
      id: 'ev-june',
      title: 'Samræmingarfundur',
      projectId: 'p1',
      startDate: Date.UTC(2026, 5, 10),
      endDate: Date.UTC(2026, 5, 10) + 3_600_000,
      attendees: [],
    } as any;

    const result = await attachFileToMeeting(event, 'C:/tmp/minutes.pdf', { records: rows });
    // Matched the existing same-project/same-day record — no duplicate created.
    expect(result.created).toBe(false);
    const fresh = rows.find((r) => r.id === 'mm-done')!;
    expect(fresh.data.date).toBe('2026-06-10');
    expect(fresh.data.attendees[0].name).toBe('Jón');
    expect(recordFiles(fresh)).toHaveLength(1);
  });

  it('Scenario 3 — a future meeting behaves the same', async () => {
    const event = {
      id: 'ev-future',
      title: 'Næsti fundur',
      projectId: 'p1',
      startDate: NOW + 3 * 86_400_000,
      endDate: NOW + 3 * 86_400_000 + 3_600_000,
      attendees: [],
    } as any;
    const result = await attachFileToMeeting(event, 'C:/tmp/agenda.pdf', { records: rows });
    expect(result.created).toBe(true);
    expect(recordFiles(rows.find((r) => r.id === result.record.id)!)).toHaveLength(1);
  });

  it('Scenario 5 — attaching a second file adds, never overwrites', async () => {
    const event = { id: 'ev-1', title: 'Fundur', projectId: 'p1', startDate: NOW, endDate: NOW + 1 } as any;
    const first = await attachFileToMeeting(event, 'C:/tmp/signed.pdf', { records: rows });
    const second = await attachFileToMeeting(event, 'C:/tmp/appendix.pdf', { records: rows });
    expect(second.record.id).toBe(first.record.id);
    const files = recordFiles(rows.find((r) => r.id === second.record.id)!);
    expect(files.map((f) => f.name)).toEqual(['signed.pdf', 'appendix.pdf']);
    expect(files[0].storedPath).not.toBe(files[1].storedPath);
  });

  it('Scenario 6/8 — two same-day candidates are ambiguous and nothing is written', async () => {
    for (const id of ['mm-a', 'mm-b']) {
      rows.push({
        id,
        projectId: 'p1',
        title: `Fundur ${id}`,
        summary: '',
        data: { subtype: 'meeting_minutes', language: 'is', date: '2026-05-01', files: [] },
        meetingTitle: 'Fundur',
        meetingNo: '',
        meetingDate: '2026-05-01',
        language: 'is',
        createdAt: NOW,
        updatedAt: NOW,
      });
    }
    const event = { id: 'ev-amb', title: 'Fundur', projectId: 'p1', startDate: Date.UTC(2026, 4, 1), endDate: Date.UTC(2026, 4, 1) + 1 } as any;
    const match = matchMinutesForEvent(rows, event);
    expect(match.kind).toBe('ambiguous');

    await expect(attachFileToMeeting(event, 'C:/tmp/x.pdf', { records: rows })).rejects.toThrow(
      /Nothing was changed/,
    );
    expect(invoke).not.toHaveBeenCalledWith('task:storeAttachments', expect.anything());
  });

  it('Scenario 9 — the association survives a fresh read (restart persistence)', async () => {
    const event = { id: 'ev-restart', title: 'Fundur', projectId: 'p1', startDate: NOW, endDate: NOW + 1 } as any;
    const { record } = await attachFileToMeeting(event, 'C:/tmp/persist.pdf', { records: rows });
    // Simulate a restart: query the same record back and re-resolve for the event.
    const reloaded = await invoke('meetingMinutes:get', { id: record.id });
    expect(recordFiles(reloaded as Row)).toHaveLength(1);
    expect(matchMinutesForEvent([reloaded as Row], event).kind).toBe('exact');
  });

  it('Scenario 10 — no collateral changes to unrelated rows or the record', async () => {
    rows.push({
      id: 'mm-other',
      projectId: 'p1',
      title: 'Other',
      summary: '',
      data: { subtype: 'meeting_minutes', language: 'is', date: '2026-01-01', files: [], attendees: [{ id: 'a', name: 'X', present: true }] },
      meetingTitle: 'Other',
      meetingNo: '',
      meetingDate: '2026-01-01',
      language: 'is',
      createdAt: NOW,
      updatedAt: NOW,
    });
    const event = { id: 'ev-nc', title: 'Fundur', projectId: 'p1', startDate: NOW, endDate: NOW + 1, attendees: [] } as any;
    const { record } = await attachFileToMeeting(event, 'C:/tmp/nc.pdf', { records: rows });
    const touched = rows.find((r) => r.id === record.id)!;
    expect(touched.projectId).toBe('p1');
    expect(touched.data.date).toBe(day(NOW));
    // The unrelated row is untouched.
    const other = rows.find((r) => r.id === 'mm-other')!;
    expect(other.data.files).toHaveLength(0);
    expect(other.data.date).toBe('2026-01-01');
  });
});

describe('attachment lifecycle', () => {
  it('removing a file verifies the removal', async () => {
    const event = { id: 'e', title: 'F', projectId: 'p1', startDate: NOW, endDate: NOW + 1 } as any;
    const { record, file } = await attachFileToMeeting(event, 'C:/tmp/a.pdf', { records: rows });
    const after = await removeFileFromRecord(record.id, file.id);
    expect(recordFiles(after)).toHaveLength(0);
  });

  it('attaching to a missing record refuses', async () => {
    await expect(attachFileToRecord('does-not-exist', 'C:/tmp/a.pdf')).rejects.toThrow();
    expect(invoke).not.toHaveBeenCalledWith('task:storeAttachments', expect.anything());
  });

  it('an attachment that does not persist is reported as not applied', async () => {
    rows.push({
      id: 'mm-vanish', projectId: 'p1', title: 'F', summary: '',
      data: { subtype: 'meeting_minutes', language: 'is', date: '2026-01-01', files: [] },
      meetingTitle: 'F', meetingNo: '', meetingDate: '2026-01-01', language: 'is', createdAt: NOW, updatedAt: NOW,
    });
    const original = rows.find((r) => r.id === 'mm-vanish')!;
    // The write is a silent no-op: the update returns the row, and the READ-BACK
    // still lacks the file. The service must refuse rather than announce it.
    invoke.mockImplementationOnce(async () => ({ ...original })); // 1. get (current)
    invoke.mockImplementationOnce(async () => [
      { name: 'a.pdf', storedPath: 'C:/tmp/a.pdf', type: 'document', size: 1 },
    ]); // 2. store
    invoke.mockImplementationOnce(async () => ({ ...original })); // 3. update (no-op)
    invoke.mockImplementationOnce(async () => JSON.parse(JSON.stringify(original))); // 4. read-back
    await expect(attachFileToRecord('mm-vanish', 'C:/tmp/a.pdf')).rejects.toThrow(/not saved/i);
  });
});

describe('seedMinutesFromEvent', () => {
  it('carries the meeting facts and no source id by default', () => {
    const data = seedMinutesFromEvent(
      { title: 'Samræming', startDate: Date.UTC(2026, 9, 15), startTime: 540, endTime: 630, location: 'Verkís', attendees: ['A'] } as any,
      { name: 'Menningarhúsið', projectNr: '24123' },
      'is',
    );
    expect(data.meetingTitle).toBe('Samræming');
    expect(data.date).toBe('2026-10-15');
    expect(data.timeStart).toBe('09:00');
    expect(data.timeEnd).toBe('10:30');
    expect(data.projectNo).toBe('24123');
    expect(data.sourceEventId).toBeUndefined();
    expect(data.files).toEqual([]);
  });
});

describe('recurring-occurrence association identity', () => {
  const seriesEvent = (over: Record<string, any>) => ({
    id: 'series-1-recur-0',
    title: 'Vikufundur',
    projectId: 'p1',
    isVirtualRecurrence: true,
    startDate: Date.UTC(2026, 9, 15, 9, 0, 0),
    endDate: Date.UTC(2026, 9, 15, 10, 0, 0),
    attendees: [],
    ...over,
  }) as any;

  it('links a virtual occurrence by a stable series+date key, not the display index', async () => {
    const event = seriesEvent({});
    const { record } = await attachFileToMeeting(event, 'C:/tmp/v1.pdf', { records: rows });
    const stored = rows.find((r) => r.id === record.id)!;
    expect(stored.data.sourceEventId).toBe('series-1#2026-10-15');
    // Not the client-generated `-recur-<n>` id.
    expect(stored.data.sourceEventId).not.toContain('-recur-');
  });

  it('the same occurrence still matches after re-expansion gives it a different index', async () => {
    await attachFileToMeeting(seriesEvent({ id: 'series-1-recur-0' }), 'C:/tmp/v1.pdf', { records: rows });
    // Re-expanded series: same date, index 5.
    const later = seriesEvent({ id: 'series-1-recur-5' });
    const match = matchMinutesForEvent(rows, later);
    expect(match.kind).toBe('exact');
    // Attaching again lands on the SAME record, not a duplicate.
    const second = await attachFileToMeeting(later, 'C:/tmp/v1b.pdf', { records: rows });
    expect(second.created).toBe(false);
    expect(recordFiles(rows.find((r) => r.id === second.record.id)!)).toHaveLength(2);
  });

  it('another occurrence of the same series on a different date does not attach to the first', async () => {
    const first = await attachFileToMeeting(seriesEvent({}), 'C:/tmp/a.pdf', { records: rows });
    const other = seriesEvent({ id: 'series-1-recur-1', startDate: Date.UTC(2026, 9, 22, 9, 0, 0), endDate: Date.UTC(2026, 9, 22, 10, 0, 0) });
    const match = matchMinutesForEvent(rows, other);
    expect(match.kind).not.toBe('exact');
    const second = await attachFileToMeeting(other, 'C:/tmp/b.pdf', { records: rows });
    expect(second.record.id).not.toBe(first.record.id);
    expect(recordFiles(rows.find((r) => r.id === first.record.id)!)).toHaveLength(1);
  });

  it('two different series on the same date keep separate records', async () => {
    const a = await attachFileToMeeting(seriesEvent({ id: 'series-a-recur-0' }), 'C:/tmp/a.pdf', { records: rows });
    const b = await attachFileToMeeting(seriesEvent({ id: 'series-b-recur-0' }), 'C:/tmp/b.pdf', { records: rows });
    expect(a.record.id).not.toBe(b.record.id);
    expect(rows.find((r) => r.id === a.record.id)!.data.sourceEventId).toBe('series-a#2026-10-15');
    expect(rows.find((r) => r.id === b.record.id)!.data.sourceEventId).toBe('series-b#2026-10-15');
  });
});

describe('resolveMeetingForRequest', () => {
  const events = [
    { id: 'e1', title: 'Samræming', projectId: 'p1', startDate: Date.UTC(2026, 4, 1) },
    { id: 'e2', title: 'Samræming', projectId: 'p2', startDate: Date.UTC(2026, 4, 1) },
    { id: 'e3', title: 'Hönnun', projectId: 'p1', startDate: Date.UTC(2026, 4, 8) },
  ] as any[];

  it('resolves by exact id', () => {
    expect(resolveMeetingForRequest(events, { id: 'e3' })).toMatchObject({ kind: 'resolved' });
  });
  it('refuses to pick between two identical titles', () => {
    const r = resolveMeetingForRequest(events, { title: 'Samræming' });
    expect(r.kind).toBe('ambiguous');
  });
  it('narrows by project and date', () => {
    const r = resolveMeetingForRequest(events, { title: 'Samræming', projectId: 'p2' });
    expect(r).toMatchObject({ kind: 'resolved' });
    if (r.kind === 'resolved') expect(r.event.id).toBe('e2');
  });
  it('reports not-found rather than guessing', () => {
    expect(resolveMeetingForRequest(events, { title: 'Nope' }).kind).toBe('not-found');
  });
});
