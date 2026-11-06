/**
 * A project decision is a durable PROJECT NOTE.
 *
 * These tests drive the REAL evidence collector and selector (mocked IPC
 * transport only) and pin the connection that was missing: a saved decision
 * note reaches a brief/decision report as evidence, with its id, its own text
 * and a CONSERVATIVE classification. An ordinary note is never presented as a
 * decision, and another project's note never enters the bundle.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { isDecisionNote, noteExcerpt } from '../lib/projectNotes';

const PROJECT = 'aaaaaaaa-1111-4111-8111-111111111111';
const OTHER = 'bbbbbbbb-2222-4222-8222-222222222222';
const NOW = new Date(2026, 10, 6, 12, 0, 0).getTime();

const state = vi.hoisted(() => ({
  notes: [] as any[],
  tasks: [] as any[],
  failNotes: false,
}));

const invoke = vi.fn(async (command: string, args?: any) => {
  switch (command) {
    case 'note:list':
    case 'note_list':
      if (state.failNotes) throw new Error('notes database is locked');
      return state.notes.filter((note: any) => !args?.projectId || note.projectId === args.projectId);
    case 'task_list':
      return state.tasks.filter((task: any) => !args?.projectId || task.projectId === args.projectId);
    case 'risk_list':
    case 'rfi_list':
    case 'deliverable_list':
    case 'event_list':
    case 'meeting_minutes_list':
    case 'assistant_open_loop_list':
      return [];
    case 'communication_list':
      return [];
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args?: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

beforeEach(() => {
  state.notes = [
    {
      id: 'note-decision',
      projectId: PROJECT,
      title: 'Ákvörðun: BREEAM Excellent',
      content:
        'Notast verður við BREEAM Excellent fyrir skrifstofubygginguna. Ákvarðanataka: Elín Sigurðardóttir.',
      plainText:
        'Notast verður við BREEAM Excellent fyrir skrifstofubygginguna. Ákvarðanataka: Elín Sigurðardóttir.',
      updatedAt: NOW,
    },
    {
      id: 'note-ordinary',
      projectId: PROJECT,
      title: 'Fundargerð 12. ágúst',
      content: 'Almenn fundarnóta sem er ekki ákvörðun.',
      plainText: 'Almenn fundarnóta sem er ekki ákvörðun.',
      updatedAt: NOW - 1000,
    },
    {
      id: 'note-decoy',
      projectId: OTHER,
      title: 'Ákvörðun: DECOY',
      content: 'DECOY PROJECT DECISION',
      plainText: 'DECOY PROJECT DECISION',
      updatedAt: NOW,
    },
  ];
  state.tasks = [];
  state.failNotes = false;
  invoke.mockClear();
});

async function bundle() {
  const { buildEvidenceBundle } = await import('../lib/evidence');
  return buildEvidenceBundle({
    projectId: PROJECT,
    profile: 'decision_summary',
    requestText: 'Hvaða ákvarðanir og fundargerðir eru skráðar í verkefninu?',
    explicitTargets: [],
    maxChars: 9000,
    mode: 'cloud',
    now: NOW,
  });
}

describe('conservative decision-note classification', () => {
  it('accepts only the documented title markers', () => {
    expect(isDecisionNote({ title: 'Ákvörðun: BREEAM Excellent' })).toBe(true);
    expect(isDecisionNote({ title: 'Ákvörðun - BREEAM Excellent' })).toBe(true);
    expect(isDecisionNote({ title: 'Decision: BREEAM Excellent' })).toBe(true);
    expect(isDecisionNote({ title: 'Decision - steel frame' })).toBe(true);
    expect(isDecisionNote({ title: 'Fundargerð 12. ágúst' })).toBe(false);
    expect(isDecisionNote({ title: 'Decision about the foundation' })).toBe(false);
    expect(isDecisionNote({ title: 'Ekki ákvörðun: bara nóta' })).toBe(false);
  });

  it('reads the note body, not a fabricated summary', () => {
    expect(
      noteExcerpt({
        title: 'x',
        content: '**Markdown** body',
        plainText: 'Plain body',
      })
    ).toBe('Plain body');
  });
});

describe('a decision note reaches a decision report as evidence', () => {
  it('is project-scoped, carries its id and is labelled as a saved decision note', async () => {
    const result = await bundle();
    expect(result.text).toContain('BREEAM Excellent');
    expect(result.text).toContain('Elín Sigurðardóttir');
    expect(result.text).toContain('[decision note]');
    expect(result.text).toContain('[id:note-decision]');
    // The ordinary note is evidence too, but is never called a decision.
    expect(result.text).toContain('Fundargerð 12. ágúst');
    expect(result.text).toContain('[project note]');
    expect(result.text).not.toContain('DECOY PROJECT DECISION');
    expect(result.text).not.toMatch(/approved|samþykkt/i);

    const manifest = result.manifest.map((entry) => entry.sourceId);
    expect(manifest).toContain('note-decision');
    expect(manifest).toContain('note-ordinary');
    expect(manifest).not.toContain('note-decoy');
    expect(result.manifest.find((entry) => entry.sourceId === 'note-decision')?.sourceType).toBe('note');
  });

  it('a failed note read is named, never rendered as "no decisions"', async () => {
    state.failNotes = true;
    const result = await bundle();
    expect(result.unavailable).toContain('notes');
    expect(result.text).toContain('Could not be read');
    expect(result.text).toContain('notes');
    expect(result.manifest.some((entry) => entry.sourceType === 'note')).toBe(false);
  });

  it('a generic weekly report includes an OLD decision even when a newer ordinary note exists', async () => {
    // The weekly-report profile has no reserved minimum for notes, so before
    // the ranking signal existed the only thing that admitted a note was
    // recency: a 120-day-old decision lost its place to an ordinary note
    // updated today, and the report that exists to record the decision did not
    // mention it. The recorded-decision signal is what makes this pass.
    state.tasks = [
      {
        id: 'task-open',
        projectId: PROJECT,
        title: 'Open design work',
        status: 'todo',
        dueDate: NOW + 3 * 86_400_000,
      },
    ];
    state.notes = [
      {
        id: 'note-decision-old',
        projectId: PROJECT,
        title: 'Ákvörðun: BREEAM Excellent',
        content: 'Notast verður við BREEAM Excellent.',
        plainText: 'Notast verður við BREEAM Excellent.',
        updatedAt: NOW - 120 * 86_400_000,
      },
      {
        id: 'note-ordinary-recent',
        projectId: PROJECT,
        title: 'Fundargerð ný',
        content: 'Ný fundarnóta, ekki ákvörðun.',
        plainText: 'Ný fundarnóta, ekki ákvörðun.',
        updatedAt: NOW,
      },
    ];

    const { buildEvidenceBundle } = await import('../lib/evidence');
    const result = await buildEvidenceBundle({
      projectId: PROJECT,
      profile: 'weekly_report',
      requestText: 'Create the weekly status report.',
      explicitTargets: [],
      maxChars: 9000,
      mode: 'cloud',
      now: NOW,
    });

    expect(result.text).toContain('Ákvörðun: BREEAM Excellent');
    expect(result.text).toContain('[decision note]');
    expect(result.text).toContain('[id:note-decision-old]');
    expect(result.manifest).toContainEqual(
      expect.objectContaining({ sourceType: 'note', sourceId: 'note-decision-old' })
    );
  });
});
