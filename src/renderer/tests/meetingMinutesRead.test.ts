/**
 * Meeting minutes are a RECORD TYPE, not a work-product artifact.
 *
 * Reported live, Notebook Atlas, one read-only question:
 *
 *   "Hvad er i nyjustu fundargerdinni fyrir G9? Ekki breyta neinu, bara svara."
 *
 * Atlas found the minutes (G9 - Hönnunarfundur 003, 2026-10-06), passed that
 * record's id to `read_artifact`, got "No artifact matches … Do NOT guess an
 * id.", and repeated the SAME call twice more before ending with no answer.
 *
 * These tests pin the four independent rules that failure needed:
 *   1. discovery names the record TYPE and the tool that reads it;
 *   2. a wrong-type id is redirected to the right read tool;
 *   3. the minutes content itself is readable (canonical AND legacy payloads);
 *   4. an identical failed read is not executed twice in one turn;
 *   5. "latest" is decided by the MEETING date, not insertion order;
 *   6. a record with no text says so instead of inventing minutes.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const G9 = '64517cf7-c161-4300-b131-af1733ba92c4';
const OTHER = '222b0aa7-a5fb-4c0f-aa8c-f60461478fd1';

const projects = [
  { id: G9, name: 'G9 - Ölgerðin' },
  { id: OTHER, name: 'Menningarhús í Skagafirði' },
];

const canonicalData = (title: string, no: string, date: string) => ({
  subtype: 'meeting_minutes',
  language: 'is',
  meetingTitle: title,
  meetingNo: no,
  date,
  attendees: [
    { id: 'a1', name: 'Anna Jónsdóttir', company: 'Verkís', present: true },
    { id: 'a2', name: 'Birgir Teitsson', company: 'VSÓ', present: true },
  ],
  items: [
    {
      id: 'i1',
      itemNo: '1.1',
      topic: 'Burðarvirki',
      content: 'Staðfest að op 1–5 eru öll í burðarvegg og þarf samþykki burðarvirkishönnuðar.',
      actionBy: 'BUR',
      dateRequired: '2026-10-20',
      isNew: true,
    },
    {
      id: 'i2',
      itemNo: '1.2',
      topic: 'Brunahólfun',
      content: 'Nýjar brunahurðir verða settar í öll fimm op.',
      actionBy: 'ARK',
      dateRequired: '',
      isNew: false,
    },
  ],
});

let minutes: any[] = [];
let communications: any[] = [];

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'project:list':
      return projects.map((p) => ({ ...p }));
    case 'meetingMinutes:list':
      return args?.projectId
        ? minutes.filter((m) => m.projectId === args.projectId).map((m) => ({ ...m }))
        : minutes.map((m) => ({ ...m }));
    case 'meetingMinutes:get':
      return minutes.find((m) => m.id === args?.id) ?? null;
    case 'communication_get':
      return communications.find((c) => c.id === args?.id) ?? null;
    case 'artifact_list':
    case 'artifact_list_summaries':
      return [];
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

beforeEach(async () => {
  const { __resetReadRetryGuardForTests } = await import('../lib/atlasRuntime/readRetryGuard');
  __resetReadRetryGuardForTests();
  minutes = [
    {
      id: 'mm-003',
      projectId: G9,
      title: 'G9 - Hönnunarfundur 003 — G9 - Ölgerðin (2026-10-06)',
      meetingTitle: 'G9 - Hönnunarfundur',
      meetingNo: '003',
      meetingDate: '2026-10-06',
      summary: '',
      data: canonicalData('G9 - Hönnunarfundur', '003', '2026-10-06'),
      createdAt: 200, // older row than mm-imported-later
    },
    {
      id: 'mm-002',
      projectId: G9,
      title: 'HÖNNUNARFUNDUR 002',
      meetingTitle: 'HÖNNUNARFUNDUR',
      meetingNo: '002',
      meetingDate: '2026-09-29',
      summary: '',
      data: canonicalData('HÖNNUNARFUNDUR', '002', '2026-09-29'),
      createdAt: 100,
    },
    {
      // Created LAST, but its MEETING was earlier. Insertion order must not win.
      id: 'mm-imported-later',
      projectId: G9,
      title: 'HÖNNUNARFUNDUR 001',
      meetingTitle: 'HÖNNUNARFUNDUR',
      meetingNo: '001',
      meetingDate: '2026-09-01',
      summary: '',
      data: canonicalData('HÖNNUNARFUNDUR', '001', '2026-09-01'),
      createdAt: 999_999,
    },
    {
      // Legacy shape: data is a STRING, meetingDate is an epoch, decisions and
      // actionItems are separate arrays. It must remain readable.
      id: 'mm-legacy',
      projectId: G9,
      title: 'Legacy fundur',
      meetingTitle: 'Legacy fundur',
      meetingNo: '',
      meetingDate: '',
      summary: '',
      data: JSON.stringify({
        subtype: 'meeting_minutes',
        language: 'is',
        meetingDate: Date.UTC(2026, 8, 15),
        decisions: ['Ákvörðun A: halda áfram með V02.'],
        actionItems: ['Fylgja eftir burðarþoli með BUR.'],
      }),
      createdAt: 50,
    },
    {
      // A record that exists but carries no minutes text. It must say so.
      id: 'mm-empty',
      projectId: G9,
      title: 'Tóm fundargerð',
      meetingTitle: 'Tóm fundargerð',
      meetingNo: '010',
      meetingDate: '2026-08-01',
      summary: '',
      data: { subtype: 'meeting_minutes', date: '2026-08-01', items: [] },
      createdAt: 10,
    },
    {
      id: 'mm-other-project',
      projectId: OTHER,
      title: 'M-Hús fundur',
      meetingTitle: 'M-Hús fundur',
      meetingNo: '1',
      meetingDate: '2026-10-01',
      summary: '',
      data: canonicalData('M-Hús fundur', '1', '2026-10-01'),
      createdAt: 300,
    },
  ];
  communications = [
    {
      id: 'comm-meeting-1',
      projectId: G9,
      kind: 'meeting',
      subject: 'G9 - Hönnunarfundur',
      bodyText: 'Fundarboð: G9 hönnunarfundur, 13. október 2026, kl. 10:00.',
      timestamp: Date.UTC(2026, 9, 13, 10, 0),
      senderName: 'Þórður Rafn Bjarnason',
      senderEmail: 'thordur@example.is',
      threadId: 'thread-1',
      analysisJson: '{}',
    },
  ];
  invoke.mockClear();
});

const run = async (
  name: string,
  args: Record<string, unknown>,
  context: Record<string, unknown> = {},
) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  return toolExecutor.execute({ name, args } as any, {
    turnId: `turn-${Math.random()}`,
    projectId: G9,
    ...context,
  });
};

describe('meeting minutes are read as minutes, never as artifacts', () => {
  it('lists minutes with their record type, id and meeting date; newest is by meeting date', async () => {
    const res = await run('list_meeting_minutes', { projectId: G9 });

    expect(res.content).toContain('MEETING MINUTES');
    expect(res.content).toContain('read_meeting_minutes');
    expect(res.content).toContain('NOT artifacts');
    expect(res.content).toContain('mm-003');
    expect(res.content).toContain('2026-10-06');
    // mm-imported-later has the newest createdAt but the oldest meeting date.
    const newestLine = res.content.split('\n').find((l) => l.includes('NEWEST'));
    expect(newestLine).toContain('mm-003');
    expect(newestLine).not.toContain('mm-imported-later');
  });

  it('reads the actual item content of a minutes record', async () => {
    const res = await run('read_meeting_minutes', { id: 'mm-003' });

    expect(res.content).toContain('record type: MEETING MINUTES');
    expect(res.content).toContain('Meeting date: 2026-10-06');
    expect(res.content).toContain('Anna Jónsdóttir');
    expect(res.content).toContain('Burðarvirki');
    expect(res.content).toContain('samþykki burðarvirkishönnuðar');
    expect(res.content).toContain('Brunahólfun');
    expect(res.metadata?.recordType).toBe('meeting_minutes');
    expect(res.metadata?.meetingMinutesId).toBe('mm-003');
    expect(res.metadata?.isError).not.toBe(true);
  });

  it('reads the LATEST by meeting date even when a later-imported row exists', async () => {
    const res = await run('read_meeting_minutes', { projectId: G9 });

    expect(res.metadata?.meetingMinutesId).toBe('mm-003');
    expect(res.content).toContain('2026-10-06');
    expect(res.content).toContain('samþykki burðarvirkishönnuðar');
  });

  it('reads a legacy payload: string data, epoch meetingDate, decisions and action items', async () => {
    const res = await run('read_meeting_minutes', { id: 'mm-legacy' });

    expect(res.content).toContain('Ákvörðun A');
    expect(res.content).toContain('Fylgja eftir burðarþoli');
    expect(res.content).toContain('2026-09-15');
    expect(res.metadata?.isError).not.toBe(true);
  });

  it('says a record with no text has no text — it never invents minutes', async () => {
    const res = await run('read_meeting_minutes', { id: 'mm-empty' });

    expect(res.content).toContain('NO item text');
    expect(res.content).toContain('Only its metadata');
    expect(res.metadata?.hasContent).toBe(false);
  });

  it('redirects a meeting-minutes id passed to read_artifact', async () => {
    const res = await run('read_artifact', { id: 'mm-003' }, { projectId: G9 });

    expect(res.content).toContain('MEETING-MINUTES record');
    expect(res.content).toContain('read_meeting_minutes');
    expect(res.content).toContain('NOT an artifact');
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('reads a communication body and says a calendar meeting is not minutes', async () => {
    const res = await run('read_communication', { id: 'comm-meeting-1' });

    expect(res.content).toContain('record type: COMMUNICATION');
    expect(res.content).toContain('Fundarboð');
    expect(res.content).toContain('CALENDAR MEETING record');
    expect(res.content).toContain('read_meeting_minutes');
    expect(res.metadata?.recordType).toBe('communication');
  });

  it('redirects a meeting-minutes id passed to read_communication', async () => {
    const res = await run('read_communication', { id: 'mm-003' });

    expect(res.content).toContain('MEETING-MINUTES record');
    expect(res.content).toContain('read_meeting_minutes');
  });

  it('does not execute the same failed read twice in one turn', async () => {
    const turnId = 'turn-repeat-guard';
    const first = await run('read_artifact', { id: 'not-a-real-id' }, { turnId, projectId: G9 });
    const second = await run('read_artifact', { id: 'not-a-real-id' }, { turnId, projectId: G9 });
    const third = await run('read_artifact', { id: 'not-a-real-id' }, { turnId, projectId: G9 });

    expect(first.metadata?.repeatedFailureSuppressed).toBeUndefined();
    expect(second.metadata?.repeatedFailureSuppressed).toBe(true);
    expect(third.metadata?.repeatedFailureSuppressed).toBe(true);
    expect(second.content).toContain('did not repeat');
    expect(second.content).toContain('Nothing was changed');
    // The real lookup ran once; the two repeats never reached the adapter.
    const artifactLists = invoke.mock.calls.filter(([c]) => c === 'artifact_list').length;
    expect(artifactLists).toBe(1);
  });

  it('a changed argument is a new call, not a suppressed repeat', async () => {
    const turnId = 'turn-changed-arg';
    await run('read_artifact', { id: 'not-a-real-id' }, { turnId, projectId: G9 });
    const changed = await run('read_artifact', { id: 'also-not-real' }, { turnId, projectId: G9 });

    expect(changed.metadata?.repeatedFailureSuppressed).toBeUndefined();
  });

  it('a later turn is unaffected by an earlier turn’s failure', async () => {
    await run('read_artifact', { id: 'not-a-real-id' }, { turnId: 'turn-a', projectId: G9 });
    const later = await run('read_artifact', { id: 'not-a-real-id' }, { turnId: 'turn-b', projectId: G9 });

    expect(later.metadata?.repeatedFailureSuppressed).toBeUndefined();
  });

  it('a read-only minutes question performs no mutation', async () => {
    await run('read_meeting_minutes', { id: 'mm-003' });
    const writes = invoke.mock.calls.filter(([c]) => /create|update|delete/i.test(String(c)));
    expect(writes).toHaveLength(0);
  });
});
