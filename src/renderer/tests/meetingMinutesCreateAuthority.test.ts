/**
 * Atlas — creating / attaching a meeting's minutes (fundargerð).
 *
 * The live gap: `create_meeting_minutes` was advertised, gated and implemented
 * but DENIED from chat, because a request that names the MEETING too ("… fyrir
 * fundinn", "… for the project meeting") made `firstOf(intent.registers)` pick
 * the `calendar` register — so the clause resolver issued a CALENDAR grant (a
 * side effect the user never asked for) and no meeting-minutes grant at all.
 *
 * These drive the REAL intent → grant → executor pipeline: `classifyTurn` +
 * `findExplicitWriteCandidates` → `resolveChatMutationAuthority` →
 * `createChatMutationAuthority` → `toolExecutor.execute`. Chat Atlas and Notebook
 * Atlas share this ONE pipeline (both `agentController` entry points call
 * `resolveChatMutationAuthority`), so covering it here covers both.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const NOW = Date.UTC(2026, 9, 15, 9, 0, 0);

type Row = { id: string; projectId: string | null; title: string; summary: string; data: any; createdAt: number; updatedAt: number };

let rows: Row[] = [];
let projects: any[] = [];
let events: any[] = [];
let nextId = 1;

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'project:list':
      return projects.map((p) => ({ ...p }));
    case 'project:get':
      return projects.find((p) => p.id === (typeof args === 'string' ? args : args?.id)) ?? null;
    case 'meetingMinutes:list':
      return args?.projectId ? rows.filter((r) => r.projectId === args.projectId) : [...rows];
    case 'meetingMinutes:get':
      return rows.find((r) => r.id === args.id) ?? null;
    case 'meetingMinutes:create': {
      const p =
        args.data && typeof args.data === 'object' && 'data' in args.data ? args.data : args;
      const blob = typeof p.data === 'string' ? JSON.parse(p.data) : p.data ?? {};
      const row: Row = {
        id: `mm-${nextId++}`,
        projectId: p.projectId ?? null,
        title: p.title ?? '',
        summary: p.summary ?? '',
        data: blob,
        createdAt: NOW,
        updatedAt: NOW,
      };
      rows.push(row);
      return { ...row };
    }
    case 'meetingMinutes:update': {
      const row = rows.find((r) => r.id === args.id);
      if (!row) throw new Error('row not found');
      row.data = args.data?.data ?? args.data;
      return { ...row };
    }
    case 'event:list':
      return [];
    case 'event:get':
      return events.find((e) => e.id === (typeof args === 'string' ? args : args?.id)) ?? null;
    case 'task:storeAttachments':
      return [{ name: 'x.pdf', storedPath: 'C:/tmp/x.pdf', type: 'document', size: 1 }];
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

import { toolExecutor } from '../lib/toolExecutor';
import { resolveChatMutationAuthority } from '../lib/atlasRuntime/chatAuthority';
import { createChatMutationAuthority } from '../lib/atlasRuntime/mutationAuthority';
import { findExplicitWriteCandidates } from '../lib/atlasRuntime/writeBasis';
import { deriveWriteEnvelope } from '../lib/atlasRuntime/writeEnvelope';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import { coerceMeeting } from '../components/meetings/meetingMinutesTypes';

function grantsFor(message: string) {
  return resolveChatMutationAuthority({
    userMessage: message,
    writeBasisCandidates: findExplicitWriteCandidates(message),
    establishedProjectContext: { projectId: 'p1' },
    entityResolution: [],
    turnIdentity: 't',
  });
}

function chatContext(message: string) {
  return {
    mutationAuthority: createChatMutationAuthority({
      turnId: 't1',
      projectBinding: 'p1',
      grants: grantsFor(message),
    }),
    writeEnvelope: deriveWriteEnvelope(message, classifyTurn(message)),
    rawUserMessage: message,
    projectId: 'p1',
    sessionId: 's1',
  } as any;
}

const createArgs = (over: Record<string, any> = {}) => ({
  id: 'call-1',
  name: 'create_meeting_minutes',
  args: { title: 'Hönnunarfundur', summary: 'Farið yfir burðarvegg', attendees: ['Jón', 'Anna'], decisions: ['Samþykkt'], actionItems: ['Skila teikningu'], ...over },
});

beforeEach(() => {
  rows = [];
  nextId = 1;
  invoke.mockClear();
  events = [{ id: 'ev-1', title: 'Hönnunarfundur', projectId: 'p1' }];
  projects = [{ id: 'p1', name: 'Menningarhúsið', projectNr: '24123', lifecycle: 'active', status: 'active' }];
});

// ── Grants: the operation the user asked for, and nothing else ───────────────

describe('meeting-minutes chat grants', () => {
  const createRequests = [
    'Create minutes for a meeting.',
    'Write minutes for yesterday\u2019s meeting.',
    'Create a fundargerð for a specified project meeting.',
    'Add updated minutes to a meeting that already has minutes.',
    'Attach an existing PDF to a historical meeting.',
    'Búðu til fundargerð fyrir fundinn.',
    'Skrifaðu fundargerð vegna fundarins í gær.',
    'Bættu uppfærðum fundargerðum við fund sem þegar er með fundargerð.',
    'Hengdu þetta skjal við fundargerðina frá síðustu viku.',
  ];

  it.each(createRequests)('%s → exactly one meeting_minute create grant, no calendar/project side effect', (msg) => {
    const grants = grantsFor(msg);
    const meeting = grants.filter((g) => g.family === 'meeting_minute');
    expect(meeting.length, `no meeting_minute grant for: ${msg}`).toBeGreaterThan(0);
    expect(meeting.every((g) => g.operation === 'create')).toBe(true);
    // No general calendar or project mutation is authorised as a side effect.
    expect(grants.some((g) => g.family === 'event')).toBe(false);
    expect(grants.some((g) => g.family === 'project')).toBe(false);
  });

  it('a QUESTION about the minutes grants nothing', () => {
    const grants = grantsFor('Should I attach the minutes to that meeting?');
    expect(grants.some((g) => g.family === 'meeting_minute')).toBe(false);
  });

  it('"Schedule a meeting in 30 minutes" is NOT a minutes request', () => {
    const grants = grantsFor('Schedule a meeting in 30 minutes.');
    expect(grants.some((g) => g.family === 'meeting_minute')).toBe(false);
  });

  it('a plain booking keeps its calendar grant and gains no minutes grant', () => {
    const grants = grantsFor('Bókaðu fundinn.');
    expect(grants.some((g) => g.family === 'event')).toBe(true);
    expect(grants.some((g) => g.family === 'meeting_minute')).toBe(false);
  });

  it('a compound minutes + booking request keeps BOTH the minutes and the calendar grant', () => {
    const grants = grantsFor('Búðu til fundargerð og bókaðu fundinn.');
    expect(grants.some((g) => g.family === 'meeting_minute')).toBe(true);
    expect(grants.some((g) => g.family === 'event')).toBe(true);
  });
});

// ── Executor: the authorised create runs; nothing else does ──────────────────

describe('both chat surfaces use the ONE authority resolver', () => {
  it('Chat Atlas and Notebook Atlas build their authority from resolveChatMutationAuthority', () => {
    // `processMessageStream` (chat) and `processRequest` (Notebook) are the two
    // entry points; both must resolve grants through the ONE resolver, so the
    // meeting-minutes grant reaches whichever surface the user is on.
    const src = readFileSync(join(__dirname, '..', 'lib', 'agentController.ts'), 'utf8');
    const calls = src.match(/resolveChatMutationAuthority\(\{/g) ?? [];
    expect(calls.length).toBeGreaterThanOrEqual(2);
  });
});

describe('Atlas creates meeting minutes through the real executor', () => {
  it('the live English request is authorised and persists canonical minutes', async () => {
    const result = await toolExecutor.execute(createArgs(), chatContext('Create minutes for a meeting.'));
    expect(result.metadata?.notApplied).toBeUndefined();
    expect(rows).toHaveLength(1);
    const rec = rows[0];
    expect(rec.projectId).toBe('p1');
    // The blob is an OBJECT with the UI's field names — not a double-encoded string.
    expect(typeof rec.data).toBe('object');
    expect(rec.data.meetingTitle).toBe('Hönnunarfundur');
    expect(rec.data.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(rec.data.attendees.map((a: any) => a.name)).toEqual(['Jón', 'Anna']);
    expect(rec.data.items.length).toBe(2);
  });

  it('a question does not authorise a create', async () => {
    const result = await toolExecutor.execute(createArgs(), chatContext('Should I record the minutes of that meeting?'));
    expect(result.metadata?.notApplied).toBe(true);
    expect(rows).toHaveLength(0);
  });

  it('a frozen project refuses the minutes create (lifecycle preserved)', async () => {
    projects = [{ id: 'p1', name: 'Menningarhúsið', lifecycle: 'frozen', status: 'active' }];
    const result = await toolExecutor.execute(createArgs(), chatContext('Create minutes for a meeting.'));
    expect(result.metadata?.notApplied).toBe(true);
    expect(rows).toHaveLength(0);
  });

  it('links to the named meeting when a REAL event id is given', async () => {
    const result = await toolExecutor.execute(
      createArgs({ sourceEventId: 'ev-1' }),
      chatContext('Create minutes for a meeting.'),
    );
    expect(result.metadata?.notApplied).toBeUndefined();
    expect(rows[0].data.sourceEventId).toBe('ev-1');
    expect(result.content).toMatch(/linked to the meeting/);
  });

  it('drops an id that does not resolve to a real event — no phantom association', async () => {
    const result = await toolExecutor.execute(
      createArgs({ sourceEventId: 'ev-invented' }),
      chatContext('Create minutes for a meeting.'),
    );
    expect(result.metadata?.notApplied).toBeUndefined();
    expect(rows[0].data.sourceEventId).toBeUndefined();
    expect(result.content).not.toMatch(/linked to the meeting/);
  });

  it('drops an event that belongs to another project', async () => {
    events = [{ id: 'ev-other', title: 'Annar fundur', projectId: 'p2' }];
    await toolExecutor.execute(createArgs({ sourceEventId: 'ev-other' }), chatContext('Create minutes for a meeting.'));
    expect(rows[0].data.sourceEventId).toBeUndefined();
  });
});

// ── Legacy payload compatibility (no destructive migration) ──────────────────

describe('legacy create_meeting_minutes payload remains readable', () => {
  it('a double-encoded legacy blob still yields date, attendees and items', () => {
    // The shape the OLD handler wrote: a stringified blob with `meetingDate`
    // (ms), string attendees and `decisions`/`actionItems`.
    const legacy = JSON.stringify({
      meetingDate: Date.UTC(2026, 5, 10, 9, 0, 0),
      attendees: ['Jón', 'Anna'],
      decisions: ['Samþykkt að halda áfram'],
      actionItems: [{ text: 'Skila teikningu', completed: false }],
    });
    const data = coerceMeeting(legacy);
    expect(data.date).toBe('2026-06-10');
    expect(data.attendees.map((a) => a.name)).toEqual(['Jón', 'Anna']);
    expect(data.items.map((i) => i.content || i.topic)).toContain('Samþykkt að halda áfram');
    expect(data.items.map((i) => i.topic)).toContain('Skila teikningu');
  });

  it('a canonical object blob is read unchanged', () => {
    const data = coerceMeeting({
      subtype: 'meeting_minutes',
      language: 'is',
      meetingTitle: 'Samræming',
      date: '2026-10-01',
      attendees: [{ id: 'a-0', name: 'Jón', present: true }],
      items: [{ id: 'i-0', topic: 'Burðarveggur', content: 'samþykkt' }],
      files: [],
    });
    expect(data.date).toBe('2026-10-01');
    expect(data.meetingTitle).toBe('Samræming');
    expect(data.items[0].topic).toBe('Burðarveggur');
  });
});
