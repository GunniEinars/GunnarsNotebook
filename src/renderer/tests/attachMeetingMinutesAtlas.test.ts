/**
 * Atlas — attach a document to a meeting (Chat Atlas and Notebook Atlas share
 * the ONE executor, so this covers both).
 *
 * The request is the mission's live example. It proves: meeting discovery by id
 * or title, refusal to guess between two matches, that a chat grant is actually
 * produced (the meeting register had NO grant family, so this was impossible
 * before), verified completion (the filename and the meeting title in the
 * result, and the association read back from the store), and that a question is
 * not an instruction.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const NOW = Date.UTC(2026, 9, 15, 9, 0, 0);

type Row = { id: string; projectId: string | null; title: string; summary: string; data: any; createdAt: number; updatedAt: number };
type Event = { id: string; title: string; projectId: string | null; startDate: number; endDate: number; startTime: number; endTime: number };
type Stored = { name: string; storedPath: string; type: string; size: number };

let events: Event[] = [];
let rows: Row[] = [];
let dialogResult: any = { canceled: true, filePaths: [] };
let storedCounter = 0;

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'event:list':
      return events.map((e) => ({ ...e }));
    case 'event:get':
      return events.find((e) => e.id === args) ?? null;
    case 'project:list':
      return [{ id: 'p1', name: 'Menningarhúsið', projectNr: '24123', lifecycle: 'active' }];
    case 'project:get':
      return { id: String(args), name: 'Menningarhúsið', lifecycle: 'active' };
    case 'meetingMinutes:list':
      return args?.projectId ? rows.filter((r) => r.projectId === args.projectId) : [...rows];
    case 'meetingMinutes:get':
      return rows.find((r) => r.id === args.id) ?? null;
    case 'meetingMinutes:create': {
      const p =
        args.data && typeof args.data === 'object' && 'data' in args.data ? args.data : args;
      const blob = typeof p.data === 'string' ? JSON.parse(p.data) : p.data ?? {};
      const row: Row = { id: `mm-${rows.length + 1}`, projectId: p.projectId ?? null, title: p.title ?? '', summary: '', data: blob, createdAt: NOW, updatedAt: NOW };
      rows.push(row);
      return { ...row };
    }
    case 'meetingMinutes:update': {
      const row = rows.find((r) => r.id === args.id);
      if (!row) throw new Error('row not found');
      row.data = args.data?.data ?? args.data;
      row.updatedAt = NOW + 1;
      return { ...row };
    }
    case 'task:storeAttachments': {
      storedCounter += 1;
      const name = String(args.filePaths[0]).split(/[\\/]/).pop();
      return [{ name, storedPath: `C:/appdata/meetings/meeting_${args.taskId}/${storedCounter}_${name}`, type: 'document', size: 10 }] as Stored[];
    }
    case 'task:deleteAttachment':
    case 'task:openAttachment':
      return null;
    case 'dialog:openFile':
      return dialogResult;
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

function chatAuthority(message: string) {
  return createChatMutationAuthority({
    turnId: 't1',
    projectBinding: 'p1',
    grants: resolveChatMutationAuthority({
      userMessage: message,
      writeBasisCandidates: findExplicitWriteCandidates(message),
      establishedProjectContext: { projectId: 'p1' },
      entityResolution: [],
      turnIdentity: 't1',
    }),
  });
}

/** The full chat context: authority AND the write-authority envelope. */
function chatContext(message: string) {
  return {
    mutationAuthority: chatAuthority(message),
    writeEnvelope: deriveWriteEnvelope(message, classifyTurn(message)),
    rawUserMessage: message,
    projectId: 'p1',
    sessionId: 's1',
  } as any;
}

const attachArgs = (over: Record<string, any> = {}) => ({
  id: 'call-1',
  name: 'attach_meeting_minutes',
  args: { eventId: 'ev-past', filePath: 'C:/tmp/fundargerd.pdf', ...over },
});

const MSG_EN = 'Attach this PDF as the meeting minutes for the project meeting held last Thursday.';
const MSG_IS = 'Hengdu þetta skjal við fundargerðina frá síðustu viku.';

beforeEach(() => {
  rows = [];
  storedCounter = 0;
  dialogResult = { canceled: true, filePaths: [] };
  invoke.mockClear();
  events = [
    { id: 'ev-past', title: 'Hönnunarfundur', projectId: 'p1', startDate: NOW - 7 * 86_400_000, endDate: NOW - 7 * 86_400_000 + 3_600_000, startTime: 540, endTime: 600 },
    { id: 'ev-other', title: 'Aðalfundur', projectId: 'p1', startDate: NOW - 30 * 86_400_000, endDate: NOW - 30 * 86_400_000 + 3_600_000, startTime: 540, endTime: 600 },
  ];
});

describe('meeting attachment authority', () => {
  it('produces a meeting-minutes grant for the live English request', () => {
    const grants = resolveChatMutationAuthority({
      userMessage: MSG_EN,
      writeBasisCandidates: findExplicitWriteCandidates(MSG_EN),
      establishedProjectContext: { projectId: 'p1' },
      entityResolution: [],
      turnIdentity: 't',
    });
    expect(grants.some((g) => g.family === 'meeting_minute' && g.operation === 'create')).toBe(true);
  });

  it('produces the same grant for the Icelandic phrasing', () => {
    const grants = resolveChatMutationAuthority({
      userMessage: MSG_IS,
      writeBasisCandidates: findExplicitWriteCandidates(MSG_IS),
      establishedProjectContext: { projectId: 'p1' },
      entityResolution: [],
      turnIdentity: 't',
    });
    expect(grants.some((g) => g.family === 'meeting_minute')).toBe(true);
  });

  it('a QUESTION about attaching grants nothing', () => {
    const q = 'Should I attach the minutes to that meeting?';
    const grants = resolveChatMutationAuthority({
      userMessage: q,
      writeBasisCandidates: findExplicitWriteCandidates(q),
      establishedProjectContext: { projectId: 'p1' },
      entityResolution: [],
      turnIdentity: 't',
    });
    expect(grants.some((g) => g.family === 'meeting_minute')).toBe(false);
  });
});

describe('Atlas attaches minutes to a past meeting', () => {
  it('Scenario 6/7 — resolves the meeting, attaches and reports filename + title', async () => {
    const result = await toolExecutor.execute(attachArgs(), chatContext(MSG_EN));

    expect(result.metadata?.notApplied).toBeUndefined();
    expect(result.content).toContain('fundargerd.pdf');
    expect(result.content).toContain('Hönnunarfundur');
    // The association persisted and is linked to the exact meeting row.
    const rec = rows[0];
    expect(rec.data.sourceEventId).toBe('ev-past');
    expect((rec.data.files ?? [])).toHaveLength(1);
    expect(invoke).toHaveBeenCalledWith('meetingMinutes:update', expect.anything());
  });

  it('resolves the meeting by exact title when no id is given', async () => {
    const result = await toolExecutor.execute(
      attachArgs({ eventId: undefined, meetingTitle: 'Aðalfundur' }),
      chatContext(MSG_EN),
    );
    expect(result.metadata?.notApplied).toBeUndefined();
    expect(result.content).toContain('Aðalfundur');
  });

  it('Scenario 8 — refuses to guess between two matching meetings', async () => {
    events = [
      ...events,
      { id: 'ev-dup', title: 'Hönnunarfundur', projectId: 'p1', startDate: NOW - 8 * 86_400_000, endDate: NOW - 8 * 86_400_000 + 3_600_000, startTime: 540, endTime: 600 },
    ];
    const result = await toolExecutor.execute(
      attachArgs({ eventId: undefined, meetingTitle: 'Hönnunarfundur' }),
      chatContext(MSG_EN),
    );
    expect(result.metadata?.notApplied).toBe(true);
    expect(result.content).toMatch(/more than one meeting/i);
    expect(result.content).toMatch(/Nothing was changed/);
    expect(invoke).not.toHaveBeenCalledWith('task:storeAttachments', expect.anything());
  });

  it('a question is not authorised to attach anything', async () => {
    const q = 'Should I attach the minutes to that meeting?';
    const result = await toolExecutor.execute(attachArgs(), chatContext(q));
    expect(result.metadata?.notApplied).toBe(true);
    expect(invoke).not.toHaveBeenCalledWith('task:storeAttachments', expect.anything());
  });

  it('a cancelled file picker attaches nothing and says so', async () => {
    dialogResult = { canceled: true, filePaths: [] };
    const result = await toolExecutor.execute(attachArgs({ filePath: undefined }), chatContext(MSG_EN));
    expect(result.metadata?.notApplied).toBe(true);
    expect(result.content).toMatch(/Nothing was changed/);
    expect(invoke).not.toHaveBeenCalledWith('task:storeAttachments', expect.anything());
  });

  it('an unknown meeting is refused, not guessed', async () => {
    const result = await toolExecutor.execute(
      attachArgs({ eventId: undefined, meetingTitle: 'Fundur sem er ekki til' }),
      chatContext(MSG_EN),
    );
    expect(result.metadata?.notApplied).toBe(true);
    expect(result.content).toMatch(/No meeting matched/);
    expect(invoke).not.toHaveBeenCalledWith('task:storeAttachments', expect.anything());
  });

  it('Scenario 10 — attaching does not change the meeting or any other row', async () => {
    const before = JSON.stringify(events);
    await toolExecutor.execute(attachArgs(), chatContext(MSG_EN));
    expect(JSON.stringify(events)).toBe(before);
    expect(rows).toHaveLength(1);
    expect(rows[0].projectId).toBe('p1');
  });
});
