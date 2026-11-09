/**
 * Stage C — one Notebook document, one canonical meeting source.
 *
 * A meeting document uploaded once to a project-linked Notebook must be reusable
 * when the canonical minutes record is created/associated: linked BY REFERENCE,
 * with no second upload, no byte copy and no re-ingestion. This drives the real
 * service and the real executor.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const OTHER = '99999999-9999-4999-8999-999999999999';
const DOC = 'doc-006';
const ASSET = 'asset-006';
const RECORD = 'mm-1';
const EVENT = 'ev-1';
const OTHER_EVENT = 'ev-2';
const TITLE_EVENT = 'ev-3';

let records: any[] = [];
let updates: any[] = [];
let creates: any[] = [];
let storeAttachments = 0;
let deleteAttachments: string[] = [];
let openCalls: any[] = [];
let dialogCalls = 0;
let sourceMode: 'ok' | 'wrong-project' | 'no-copy' = 'ok';
let projectFrozen = false;

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => mockInvoke(command, args),
    listen: async () => () => {},
  },
}));

const mockInvoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'knowledgebase_document_source': {
      if (sourceMode === 'wrong-project') {
        return { found: false, code: 'not_authorized', reason: 'The document belongs to a notebook that is not linked to this project.' };
      }
      if (sourceMode === 'no-copy') {
        return { found: false, code: 'no_source_copy', reason: 'The document has no stored source file - only its record exists.' };
      }
      return {
        found: true,
        documentId: DOC,
        assetId: ASSET,
        knowledgeBaseId: 'kb-1',
        projectId: args.projectId,
        name: 'G9 - Hönnunarfundur - nr 006.docx',
        path: 'C:/app/source_assets/asset-006/sha.docx',
        sha256: 'abc',
        sizeBytes: 1234,
      };
    }
    case 'knowledgebase_open_document_source':
      openCalls.push(args);
      return true;
    case 'meetingMinutes:get':
      return records.find((r) => r.id === args?.id) ?? null;
    case 'meetingMinutes:list':
      return records.filter((r) => !args?.projectId || r.projectId === args.projectId);
    case 'meetingMinutes:update': {
      updates.push(args);
      const current = records.find((r) => r.id === args.id);
      if (!current) return null;
      const merged = { ...current, data: args.data?.data ?? current.data };
      records = records.map((r) => (r.id === current.id ? merged : r));
      return merged;
    }
    case 'meetingMinutes:create': {
      const p =
        args.data && typeof args.data === 'object' && 'data' in args.data ? args.data : args;
      creates.push(p);
      const created = { id: `mm-${records.length + 10}`, projectId: p.projectId, title: p.title, data: p.data, createdAt: Date.now() };
      records.push(created);
      return created;
    }
    case 'task:storeAttachments':
      storeAttachments += 1;
      return [{ name: 'x.pdf', storedPath: 'C:/att/x.pdf', type: 'document', size: 1 }];
    case 'task:deleteAttachment':
      deleteAttachments.push(args.storedPath);
      return undefined;
    case 'task:openAttachment':
      openCalls.push({ taskOpen: args.storedPath });
      return undefined;
    case 'dialog:openFile':
      dialogCalls += 1;
      return { canceled: true, filePaths: [] };
    case 'event:list':
      return [
        {
          id: EVENT,
          title: 'HÃ¶nnunarfundur 006',
          projectId: PROJECT,
          startDate: Date.parse('2026-10-27T10:00:00Z'),
          endDate: Date.parse('2026-10-27T11:00:00Z'),
        },
        {
          id: OTHER_EVENT,
          title: 'Fundur annars verkefnis',
          projectId: OTHER,
          startDate: Date.parse('2026-10-28T10:00:00Z'),
          endDate: Date.parse('2026-10-28T11:00:00Z'),
        },
        {
          id: TITLE_EVENT,
          title: 'Design meeting 006',
          projectId: PROJECT,
          startDate: Date.parse('2026-10-29T10:00:00Z'),
          endDate: Date.parse('2026-10-29T11:00:00Z'),
        },
      ];
    case 'event:get': {
      // The adapter may pass the id directly (a colon command) or as `{ id }`.
      const id = typeof args === 'string' ? args : args?.id;
      if (id === OTHER_EVENT) return { id: OTHER_EVENT, projectId: OTHER };
      if (id === TITLE_EVENT) return { id: TITLE_EVENT, projectId: PROJECT };
      if (id === EVENT) return { id: EVENT, projectId: PROJECT };
      // A TITLE (or any non-id) resolves through event:list, never here.
      return null;
    }
    case 'project:list':
      return [
        { id: PROJECT, name: 'G9 - Ölgerðin', lifecycle: 'active', status: 'active' },
        { id: OTHER, name: 'Other', lifecycle: 'active', status: 'active' },
      ];
    case 'project:get':
      return {
        id: args?.id ?? PROJECT,
        name: 'G9 - Ölgerðin',
        lifecycle: projectFrozen ? 'frozen' : 'active',
        status: 'active',
      };
    default:
      return null;
  }
});

beforeEach(() => {
  records = [];
  updates = [];
  creates = [];
  storeAttachments = 0;
  deleteAttachments = [];
  openCalls = [];
  dialogCalls = 0;
  sourceMode = 'ok';
  projectFrozen = false;
  mockInvoke.mockClear();
});

import {
  attachNotebookDocumentToRecord,
  attachNotebookDocumentToMeeting,
  resolveNotebookSource,
  removeFileFromRecord,
  openMeetingFile,
  recordFiles,
} from '../lib/meetingMinutesService';
import type { CalendarEvent } from '@/shared/types';

const event = {
  id: EVENT,
  title: 'Hönnunarfundur 006',
  projectId: PROJECT,
  startDate: Date.parse('2026-10-27T10:00:00Z'),
  endDate: Date.parse('2026-10-27T11:00:00Z'),
} as unknown as CalendarEvent;

function seedRecord() {
  records = [
    {
      id: RECORD,
      projectId: PROJECT,
      title: 'Hönnunarfundur 006',
      meetingDate: '2026-10-27',
      data: {
        subtype: 'meeting_minutes',
        language: 'is',
        date: '2026-10-27',
        files: [],
        items: [],
        attendees: [],
      },
      createdAt: 1,
    },
  ];
}

describe('resolveNotebookSource — project-scoped, read-only', () => {
  it('resolves the app-owned source for a linked document', async () => {
    const src = await resolveNotebookSource(DOC, PROJECT);
    expect(src).toMatchObject({ documentId: DOC, assetId: ASSET, name: 'G9 - Hönnunarfundur - nr 006.docx' });
    expect(storeAttachments).toBe(0);
  });

  it('refuses a document from a notebook not linked to the project', async () => {
    sourceMode = 'wrong-project';
    await expect(resolveNotebookSource(DOC, PROJECT)).rejects.toThrow(/not linked to this project/i);
  });

  it('refuses a document with no stored source copy', async () => {
    sourceMode = 'no-copy';
    await expect(resolveNotebookSource(DOC, PROJECT)).rejects.toThrow(/no stored source file/i);
  });
});

describe('attach by reference — no second copy', () => {
  it('stores a source reference and reads it back, without copying bytes', async () => {
    seedRecord();
    const res = await attachNotebookDocumentToRecord(RECORD, { projectId: PROJECT, documentId: DOC });
    expect(storeAttachments).toBe(0);
    expect(res.alreadyLinked).toBe(false);
    const files = recordFiles(records[0]);
    expect(files).toHaveLength(1);
    expect(files[0].sourceDocumentId).toBe(DOC);
    expect(files[0].assetId).toBe(ASSET);
    expect(files[0].storedPath).toBeUndefined();
    expect(updates).toHaveLength(1);
  });

  it('detects an existing link and writes nothing', async () => {
    seedRecord();
    await attachNotebookDocumentToRecord(RECORD, { projectId: PROJECT, documentId: DOC });
    updates = [];
    const again = await attachNotebookDocumentToRecord(RECORD, { projectId: PROJECT, documentId: DOC });
    expect(again.alreadyLinked).toBe(true);
    expect(updates).toHaveLength(0);
    expect(recordFiles(records[0])).toHaveLength(1);
    expect(storeAttachments).toBe(0);
  });

  it('removing a reference does NOT delete the Notebook source bytes', async () => {
    seedRecord();
    const linked = await attachNotebookDocumentToRecord(RECORD, { projectId: PROJECT, documentId: DOC });
    await removeFileFromRecord(RECORD, linked.file.id);
    expect(deleteAttachments).toHaveLength(0);
    expect(recordFiles(records[0])).toHaveLength(0);
  });

  it('opens a reference through the project-scoped resolver, never the attachment folder', async () => {
    seedRecord();
    const linked = await attachNotebookDocumentToRecord(RECORD, { projectId: PROJECT, documentId: DOC });
    await openMeetingFile(linked.file, { projectId: PROJECT });
    expect(openCalls).toEqual([{ docId: DOC, projectId: PROJECT }]);
  });
});

describe('attachNotebookDocumentToMeeting — creates the canonical record once', () => {
  it('creates a meeting-linked minutes record carrying the source reference', async () => {
    const res = await attachNotebookDocumentToMeeting(
      event,
      { projectId: PROJECT, documentId: DOC },
      { addedBy: 'user', project: { name: 'G9 - Ölgerðin' }, records: [] },
    );
    expect(res.created).toBe(true);
    expect(creates).toHaveLength(1);
    expect(creates[0].projectId).toBe(PROJECT);
    const data = creates[0].data;
    expect(data.sourceEventId).toBe(EVENT);
    expect(data.sourceDocumentId).toBe(DOC);
    expect(Array.isArray(data.files) && data.files[0].sourceDocumentId).toBe(DOC);
    expect(storeAttachments).toBe(0);
  });

  it('refuses a document that belongs to another project’s notebook', async () => {
    sourceMode = 'wrong-project';
    await expect(
      attachNotebookDocumentToMeeting(event, { projectId: PROJECT, documentId: DOC }, { records: [] }),
    ).rejects.toThrow(/not linked to this project/i);
    expect(creates).toHaveLength(0);
  });

  it('refuses a document when the meeting belongs to another project', async () => {
    const otherEvent = { ...event, projectId: OTHER } as unknown as CalendarEvent;
    await expect(
      attachNotebookDocumentToMeeting(otherEvent, { projectId: PROJECT, documentId: DOC }, { records: [] }),
    ).rejects.toThrow(/different project/i);
    expect(creates).toHaveLength(0);
  });

  it('refuses to link into a Frozen project (readable, not mutable)', async () => {
    projectFrozen = true;
    await expect(
      attachNotebookDocumentToMeeting(event, { projectId: PROJECT, documentId: DOC }, { records: [] }),
    ).rejects.toThrow(/Nothing was changed/);
    expect(creates).toHaveLength(0);
    expect(updates).toHaveLength(0);
  });
});

describe('attach_meeting_minutes with a documentId — reference, not copy', () => {
  const run = async (args: Record<string, unknown>) => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const { testAuthority } = await import('./helpers/testAuthority');
    return toolExecutor.execute(
      { name: 'attach_meeting_minutes', args } as any,
      {
        sessionId: 'conv-meeting',
        turnId: 'turn-meeting',
        projectId: PROJECT,
        // A real chat turn carries the operator's own message; without it the
        // project-authority check is deliberately skipped for non-user
        // executors (autonomous loop, bridge), so the cross-project case below
        // would prove nothing.
        rawUserMessage: 'Tengdu skjalið við fundinn.',
        mutationAuthority: testAuthority(['attach_meeting_minutes'], PROJECT),
      } as any,
    );
  };

  it('refuses a meeting that belongs to another project than this turn', async () => {
    // Both the meeting and the document live in OTHER; the turn is bound to
    // PROJECT. The document resolver alone would accept them, so this proves
    // the meeting's project is checked against the USER's authority.
    const res = await run({ eventId: OTHER_EVENT, documentId: DOC });
    expect(res.metadata?.notApplied).toBe(true);
    expect(String(res.content)).toMatch(/not the project this request is about/i);
    expect(creates).toHaveLength(0);
    expect(updates).toHaveLength(0);
  });

  it('links a Notebook source without opening a file picker or storing bytes', async () => {
    seedRecord();
    const res = await run({ eventId: EVENT, documentId: DOC });
    expect(dialogCalls).toBe(0);
    expect(storeAttachments).toBe(0);
    expect(recordFiles(records[0])[0].sourceDocumentId).toBe(DOC);
    expect(res.content).toMatch(/No second copy was made/);
  });

  it('is idempotent — a second request duplicates nothing', async () => {
    seedRecord();
    await run({ eventId: EVENT, documentId: DOC });
    const res = await run({ eventId: EVENT, documentId: DOC });
    expect(recordFiles(records[0])).toHaveLength(1);
    expect(storeAttachments).toBe(0);
    expect(res.content).toMatch(/already linked/i);
  });

  it('creates the minutes record once when none exists', async () => {
    records = [];
    const res = await run({ eventId: EVENT, documentId: DOC });
    expect(creates).toHaveLength(1);
    expect(recordFiles(records[0])[0].sourceDocumentId).toBe(DOC);
    expect(res.content).toMatch(/created the minutes record/);
  });
});

describe('create_meeting_minutes with a sourceDocumentId — same source, same meeting, one record', () => {
  const runCreate = async (args: Record<string, unknown>) => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const { testAuthority } = await import('./helpers/testAuthority');
    return toolExecutor.execute(
      { name: 'create_meeting_minutes', args } as any,
      {
        sessionId: 'conv-meeting-create',
        turnId: 'turn-meeting-create',
        projectId: PROJECT,
        mutationAuthority: testAuthority(['create_meeting_minutes'], PROJECT),
      } as any,
    );
  };

  it('creates one record carrying the source reference', async () => {
    const res = await runCreate({
      projectId: PROJECT,
      title: 'Hönnunarfundur 006',
      sourceDocumentId: DOC,
      sourceEventId: EVENT,
    });
    expect(creates).toHaveLength(1);
    expect(creates[0].projectId).toBe(PROJECT);
    expect(creates[0].data.files[0].sourceDocumentId).toBe(DOC);
    expect(creates[0].data.sourceEventId).toBe(EVENT);
    expect(res.content).toMatch(/linked to Notebook source/i);
  });

  it('a repeated create for the same source and meeting duplicates nothing', async () => {
    const args = {
      projectId: PROJECT,
      title: 'Hönnunarfundur 006',
      sourceDocumentId: DOC,
      sourceEventId: EVENT,
    };
    await runCreate(args);
    const res = await runCreate(args);
    expect(creates).toHaveLength(1);
    expect(res.content).toMatch(/already linked/i);
  });

  it('resolves a meeting TITLE passed where the schema asks for an id', async () => {
    const res = await runCreate({
      projectId: PROJECT,
      title: 'Design meeting 006',
      sourceDocumentId: DOC,
      sourceEventId: 'Design meeting 006',
    });
    expect(creates).toHaveLength(1);
    expect(creates[0].data.sourceEventId).toBe(TITLE_EVENT);
    expect(res.metadata?.notApplied).not.toBe(true);
  });

  it('refuses a sourced minutes record with NO resolvable meeting', async () => {
    const res = await runCreate({
      projectId: PROJECT,
      title: 'No such meeting',
      sourceDocumentId: DOC,
    });
    expect(res.metadata?.notApplied).toBe(true);
    expect(creates).toHaveLength(0);
    expect(String(res.content)).toMatch(/can only be linked to a specific meeting/i);
    expect(String(res.content)).toContain('Design meeting 006');
  });
});
