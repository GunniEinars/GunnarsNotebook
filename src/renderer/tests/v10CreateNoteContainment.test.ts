/**
 * V-10 containment — `create_note` may create a note and nothing else.
 *
 * The retired defect: `create_note` scheduled `processMeetingNoteWithAI` 45–60 s
 * after a note whose text matched one of nine substrings. The deferred callback
 * ran outside every executor gate — no approval, no evidence validation, no
 * lifecycle re-read, no cancellation token, no read-back — and wrote
 * model-derived decisions and action items into `decisionsActions` and
 * `projectState` (`app_state` plus localStorage).
 *
 * These tests drive the REAL `toolExecutor.execute` with controlled timers. The
 * analysis function is NOT mocked: `meetingNoteProcessor` is replaced with a
 * fixed result so the retired path could run without a model, which is what
 * makes the absence of a write meaningful rather than a mock's promise.
 *
 * The source guard at the end exists because every previous round of this class
 * of defect came back through a new caller, not through a changed handler.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';

import { CancellationToken } from '../lib/autonomousAgent/cancellation';
import { testAuthority } from './helpers/testAuthority';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const OTHER_PROJECT = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

const DECISIONS_KEY = 'gunnars_notebook_decisions_actions';
const PROJECT_STATE_KEY = 'gunnars_notebook_projects';

const ANALYSIS = {
  summary: 'Fundur um steypu.',
  decisions: [{ text: 'Steypt verður á mánudag.', status: 'recorded' as const }],
  actions: [{ task: 'Panta steypu', owner: 'Jón', status: 'pending' as const, isNew: true }],
  risks: [],
  stakeholders: [],
};

const { processMeetingNote } = vi.hoisted(() => ({ processMeetingNote: vi.fn() }));

vi.mock('../lib/meetingNoteProcessor', () => ({
  processMeetingNote,
  MeetingNoteProcessor: { getInstance: () => ({ processMeetingNote }) },
}));

let projects: Array<Record<string, unknown>> = [];
let notes: Array<Record<string, unknown>> = [];
let appStateWrites: Array<{ key: string; value: string }> = [];

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'project:list':
      return projects.map((p) => ({ ...p }));
    case 'project:get':
      return projects.find((p) => p.id === args) ?? null;
    case 'note:list':
      return args?.projectId ? notes.filter((n) => n.projectId === args.projectId) : [...notes];
    case 'note:create': {
      const row = { id: `note-${notes.length + 1}`, ...args };
      notes.push(row);
      return row;
    }
    case 'note:updateEmbedding':
      return true;
    case 'appState:set':
      appStateWrites.push(args);
      return true;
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

const runCreateNote = async (content: string, context: Record<string, unknown> = {}) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  return toolExecutor.execute(
    {
      name: 'create_note',
      args: { title: 'Fundargerð', content, projectId: PROJECT },
    } as any,
    { mutationAuthority: testAuthority(['create_note'], PROJECT), ...context }
  );
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-28T09:00:00Z'));
  projects = [
    { id: PROJECT, name: 'Menningarhúsið', lifecycle: 'active', status: 'active' },
    { id: OTHER_PROJECT, name: 'Ölgerðin', lifecycle: 'active', status: 'active' },
  ];
  notes = [];
  appStateWrites = [];
  processMeetingNote.mockReset();
  processMeetingNote.mockResolvedValue(ANALYSIS);
  invoke.mockClear();
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('V-10 — create_note no longer starts a deferred meeting writer', () => {
  it('R1 — an ordinary note is created without scheduling anything', async () => {
    const res = await runCreateNote('Venjuleg athugasemd um efni fundarins.');

    expect(res.content).toContain('saved');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ title: 'Fundargerð', projectId: PROJECT });
    expect(vi.getTimerCount()).toBe(0);
    expect(processMeetingNote).not.toHaveBeenCalled();
    expect(appStateWrites).toHaveLength(0);
  });

  it('R2 — a meeting-style note is created, and advancing fake timers triggers no retired writer', async () => {
    const res = await runCreateNote(
      'Fundur: ákveðið að steypa á mánudag. Aðgerð: Jón pantar steypu.'
    );

    expect(res.content).toContain('saved');
    expect(notes).toHaveLength(1);

    // The retired path scheduled exactly one 45-60 s timer.
    expect(vi.getTimerCount()).toBe(0);

    await vi.advanceTimersByTimeAsync(120_000);

    expect(processMeetingNote).not.toHaveBeenCalled();
    expect(appStateWrites).toHaveLength(0);
    expect(localStorage.getItem(DECISIONS_KEY)).toBeNull();
    expect(localStorage.getItem(PROJECT_STATE_KEY)).toBeNull();
    expect(notes).toHaveLength(1);
  });

  it('R3 — a cancelled turn refuses before the handler and schedules nothing', async () => {
    const token = new CancellationToken('v10-test');
    token.cancel('operator stop');

    const res = await runCreateNote('Fundur: ákvörðun tekin.', { cancellation: token });

    expect(res.metadata?.cancelled).toBe(true);
    expect(res.metadata?.notApplied).toBe(true);
    expect(notes).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(appStateWrites).toHaveLength(0);
  });

  it('R4 — a frozen project refuses note creation and schedules nothing', async () => {
    projects[0].lifecycle = 'frozen';

    const res = await runCreateNote('Fundur: ákvörðun tekin.');

    expect(res.metadata?.notApplied).toBe(true);
    expect(notes).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(appStateWrites).toHaveLength(0);
  });

  it('R5 — freezing the project after creation cannot complete a delayed write', async () => {
    await runCreateNote('Fundur: ákveðið að hefja steypu.');
    expect(notes).toHaveLength(1);

    // The user freezes the project immediately afterwards. The retired timer
    // captured the project id and never re-read the row.
    projects[0].lifecycle = 'frozen';

    await vi.advanceTimersByTimeAsync(120_000);

    expect(processMeetingNote).not.toHaveBeenCalled();
    expect(appStateWrites).toHaveLength(0);
    expect(localStorage.getItem(DECISIONS_KEY)).toBeNull();
    expect(localStorage.getItem(PROJECT_STATE_KEY)).toBeNull();
  });

  it('R6 — a note for another project cannot touch this project\u2019s durable state', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await toolExecutor.execute(
      {
        name: 'create_note',
        args: { title: 'Fundargerð', content: 'Fundur á Ölgerðinni.', projectId: OTHER_PROJECT },
      } as any,
      { mutationAuthority: testAuthority(['create_note'], OTHER_PROJECT) }
    );

    expect(res.content).toContain('saved');
    expect(notes[0].projectId).toBe(OTHER_PROJECT);
    expect(vi.getTimerCount()).toBe(0);
    expect(appStateWrites).toHaveLength(0);
    expect(localStorage.getItem(DECISIONS_KEY)).toBeNull();
    expect(localStorage.getItem(PROJECT_STATE_KEY)).toBeNull();
  });

  it('R7 — note creation still requires a trusted mutation grant', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await toolExecutor.execute(
      {
        name: 'create_note',
        args: { title: 'Fundargerð', content: 'Fundur: ákvörðun.', projectId: PROJECT },
      } as any,
      {}
    );

    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.outcomeCode).toBe('WRITE_NOT_AUTHORIZED');
    expect(notes).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(appStateWrites).toHaveLength(0);
  });

  it('S1 — the handler body and its imports cannot silently reintroduce the writer', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../lib/toolExecutor.ts'), 'utf8');
    const start = src.indexOf("case 'create_note': {");
    const end = src.indexOf("case 'create_event': {");

    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);

    // Comments may NAME the retired function (the containment note does); the
    // guard is about executable code, so strip comments before asserting.
    const body = src
      .slice(start, end)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');
    expect(body).not.toContain('processMeetingNoteWithAI');
    expect(body).not.toContain('setTimeout(');
    expect(src).not.toMatch(/from '\.\/aiIntegration'/);
  });
});
