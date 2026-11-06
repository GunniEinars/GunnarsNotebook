/**
 * A weekly status report must use the project's RECORDED decisions, not the
 * model's memory of them.
 *
 * The gap this pins: `generateWeeklyStatus` read tasks, RFIs, change orders,
 * transmittals, risks and events, and never the project's notes — so a saved
 * decision (`Ákvörðun: …`) could not appear in a client status report at all.
 *
 * The rules:
 *   • only a note whose title carries the documented decision marker is a
 *     recorded decision;
 *   • the report carries the note's own id and text, read from the live table;
 *   • ordinary notes and a proposal-shaped note are never promoted;
 *   • another project's decision never enters the prompt;
 *   • a failed read says so and forbids an absence claim;
 *   • the model's prose cannot add or replace a recorded decision.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const PROJECT = 'aaaaaaaa-1111-4111-8111-111111111111';
const OTHER = 'bbbbbbbb-2222-4222-8222-222222222222';

const state = vi.hoisted(() => ({
  notes: [] as any[],
  failNotes: false,
  failTasks: false,
  prompts: [] as Array<{ prompt: string; system: string }>,
  reply: '',
}));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (command: string, args?: any) => {
      switch (command) {
        case 'note:list':
        case 'note_list':
          if (state.failNotes) throw new Error('notes database is locked');
          return state.notes.filter(
            (note: any) => !args?.projectId || note.projectId === args.projectId
          );
        case 'task:list':
          if (state.failTasks) throw new Error('tasks database is locked');
          return [];
        case 'rfi:list':
        case 'co:list':
        case 'transmittal:list':
        case 'risk:list':
        case 'event:list':
          return [];
        default:
          return null;
      }
    },
    listen: async () => () => {},
  },
}));

vi.mock('../store/useAiSettingsStore', () => ({
  useAiSettingsStore: {
    getState: () => ({ aiProvider: 'ollama' }),
    subscribe: () => () => {},
  },
}));

vi.mock('../lib/aiRouting', () => ({
  providerUsesCloud: () => false,
  cloudAvailable: () => false,
}));

vi.mock('../lib/cloudProviderFactory', () => ({
  isAnyCloudConfigured: () => false,
  getCloudService: () => {
    throw new Error('cloud must not be used in this test');
  },
}));

vi.mock('../lib/featureCloudConsent', () => ({
  authorizeFeatureCloudDispatch: async () => ({ allowed: false, notice: 'local only' }),
  featureCloudService: () => {
    throw new Error('cloud must not be used in this test');
  },
}));

vi.mock('../lib/models', () => ({ MODELS: { foreground: 'weekly-report-test-model' } }));

vi.mock('../lib/ollamaService', () => ({
  ollamaService: {
    executeChatRequest: async (prompt: string, system: string) => {
      state.prompts.push({ prompt, system });
      return { content: state.reply };
    },
  },
}));

const REPORT_MARKDOWN = [
  '## Summary',
  'A synthetic status report.',
  '## Progress This Week',
  '- One task moved.',
  '## In Progress',
  '- Design under way.',
  '## Decisions Needed',
  'No decisions pending.',
  '## Coming Next',
  '- Publish the package.',
].join('\n');

function note(overrides: Record<string, any> = {}) {
  return {
    id: 'note-decision',
    projectId: PROJECT,
    title: 'Ákvörðun: BREEAM Excellent',
    content: 'Notast verður við BREEAM Excellent. Ákvarðanataka: Anna Jónsdóttir.',
    plainText: 'Notast verður við BREEAM Excellent. Ákvarðanataka: Anna Jónsdóttir.',
    updatedAt: new Date(2026, 10, 4, 9, 0, 0).getTime(),
    ...overrides,
  };
}

async function generate(language: 'en' | 'is' = 'en') {
  const { generateWeeklyStatus } = await import('../lib/weeklyStatusService');
  return generateWeeklyStatus(PROJECT, 'Synthetic Project', language, { surface: 'interactive' });
}

beforeEach(() => {
  state.prompts = [];
  state.failNotes = false;
  state.failTasks = false;
  state.reply = REPORT_MARKDOWN;
  state.notes = [
    note(),
    note({
      id: 'note-ordinary',
      title: 'Fundargerð 12. ágúst',
      content: 'Almenn fundarnóta sem er ekki ákvörðun.',
      plainText: 'Almenn fundarnóta sem er ekki ákvörðun.',
    }),
    note({
      id: 'note-proposal',
      title: 'Tillaga: ný gangbraut',
      content: 'Tillaga sem hefur ekki verið samþykkt.',
      plainText: 'Tillaga sem hefur ekki verið samþykkt.',
    }),
    note({ id: 'note-decoy', projectId: OTHER, title: 'Ákvörðun: DECOY', content: 'DECOY DECISION' }),
  ];
});

describe('weekly status — recorded decisions', () => {
  it('carries the saved decision note with its id, and never an ordinary or proposal note', async () => {
    const report = await generate('en');

    expect(report.decisionsState).toBe('read');
    expect(report.recordedDecisions.map((d) => d.id)).toEqual(['note-decision']);
    expect(report.recordedDecisions[0].title).toBe('Ákvörðun: BREEAM Excellent');
    expect(report.recordedDecisions[0].excerpt).toContain('Anna Jónsdóttir');

    const { prompt } = state.prompts[0];
    expect(prompt).toContain('RECORDED DECISIONS');
    expect(prompt).toContain('Ákvörðun: BREEAM Excellent');
    expect(prompt).toContain('Anna Jónsdóttir');
    expect(prompt).toContain('NOT formal approvals');
    expect(prompt).not.toContain('Almenn fundarnóta');
    expect(prompt).not.toContain('Tillaga: ný gangbraut');
    expect(prompt).not.toContain('DECOY DECISION');
  });

  it('tells the model to keep recorded decisions apart from decisions still needed', async () => {
    await generate('en');
    expect(state.prompts[0].system).toContain('Distinguish RECORDED DECISIONS');
    expect(state.prompts[0].system).toContain('never invent an approver');
  });

  it('does not let the model add or replace a recorded decision', async () => {
    state.reply = `${REPORT_MARKDOWN}\n\n## Recorded Decisions\n- APPROVED by the board on 1 May.`;
    const report = await generate('en');
    // The app-owned list is the live note read, not the model's assertion.
    expect(report.recordedDecisions.map((d) => d.id)).toEqual(['note-decision']);
    expect(JSON.stringify(report.recordedDecisions)).not.toContain('APPROVED');
  });

  it('a failed note read is reported as a failed read, never as "no decisions"', async () => {
    state.failNotes = true;
    const report = await generate('en');

    expect(report.decisionsState).toBe('failed');
    expect(report.recordedDecisions).toEqual([]);
    expect(report.decisionsError).toContain('notes database is locked');

    const { prompt } = state.prompts[0];
    expect(prompt).toContain('could not be read');
    expect(prompt).toContain('Do NOT state or imply that no decision exists');
    expect(prompt).not.toContain('no project note carries the decision marker');
  });

  it('an empty note record says so without claiming no decision was made', async () => {
    state.notes = [];
    const report = await generate('en');

    expect(report.decisionsState).toBe('read');
    expect(report.recordedDecisions).toEqual([]);
    const { prompt } = state.prompts[0];
    expect(prompt).toContain('not proof that no decision was made');
  });

  it('a failed project read is disclosed, never rendered as an empty register', async () => {
    state.failTasks = true;
    const report = await generate('en');

    expect(report.sourceReadFailures).toEqual([
      { source: 'tasks', message: 'tasks database is locked' },
    ]);
    const { prompt } = state.prompts[0];
    expect(prompt).toContain('SOURCE READ FAILURES');
    expect(prompt).toContain('tasks could not be read');
    expect(prompt).toContain('Do NOT state or imply those registers are empty');
  });

  it('a clean snapshot has no source read failures', async () => {
    const report = await generate('en');
    expect(report.sourceReadFailures).toEqual([]);
    expect(state.prompts[0].prompt).not.toContain('SOURCE READ FAILURES');
  });

  it('uses the Icelandic prompt and still carries the decision', async () => {
    const report = await generate('is');
    expect(report.recordedDecisions.map((d) => d.id)).toEqual(['note-decision']);
    expect(state.prompts[0].system).toContain('Greindu SKRÁÐAR ÁKVARÐANIR');
    expect(state.prompts[0].prompt).toContain('Ákvörðun: BREEAM Excellent');
  });
});
