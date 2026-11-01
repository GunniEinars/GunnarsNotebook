/**
 * ONE ATLAS Increment 1D — the handoff turn through the REAL controller.
 *
 * Proves the whole deterministic path:
 *
 *   trusted operator turn → meeting-task route → strict project preflight →
 *   the project's own meeting rows → existing `resolveMinutesTarget` → a typed
 *   handoff response → durable conversation metadata
 *
 * and the properties that matter:
 *   • no model call, cloud or local;
 *   • no extraction, no proposal write, no task write;
 *   • the handoff runs BEFORE the general 1C project review;
 *   • an ambiguous meeting is refused truthfully, never silently chosen;
 *   • the handoff metadata is persisted with the assistant message identity.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ALPHA = 'aaaaaaaa-1111-4111-8111-111111111111';
const BRAVO = 'bbbbbbbb-2222-4222-8222-222222222222';

const state = vi.hoisted(() => ({
  appState: {} as Record<string, string>,
  saveConversations: [] as any[],
  cloudChats: [] as Array<{ prompt: string; system: string }>,
  cloudStreams: 0,
  localStreams: 0,
  localChatRequests: 0,
  commands: [] as string[],
  meetingReadFails: false,
}));

function project(id: string, name: string) {
  return {
    id,
    name,
    status: 'active',
    lifecycle: 'active',
    createdAt: 1,
    updatedAt: 2,
  };
}

function meeting(overrides: Record<string, unknown>) {
  return {
    id: 'm-new',
    projectId: ALPHA,
    title: 'Alpha design meeting',
    summary: '',
    data: { items: [{ id: 'i-1', itemNo: '1', content: 'Steypa kjallara' }] },
    meetingTitle: 'Alpha design meeting',
    meetingNo: '003',
    meetingDate: '2026-03-01',
    language: 'en',
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

const MEETINGS = [
  // Insertion order (created_at DESC) puts the OLDER meeting first; the meeting
  // DATE decides "latest".
  meeting({ id: 'm-old', title: 'Kickoff meeting', meetingTitle: 'Kickoff meeting', meetingDate: '2026-01-10', createdAt: 9000 }),
  meeting({ id: 'm-new', createdAt: 1000 }),
  meeting({ id: 'm-bravo', projectId: BRAVO, title: 'Bravo design meeting', meetingTitle: 'Bravo design meeting', meetingDate: '2026-04-01' }),
];

const invoke = vi.hoisted(() =>
  vi.fn(async (command: string, args?: any) => {
    state.commands.push(command);
    const projectId =
      typeof args === 'string' ? args : typeof args?.projectId === 'string' ? args.projectId : '';
    switch (command) {
      case 'project:list':
        return [project(ALPHA, 'Alpha Build'), project(BRAVO, 'Bravo Build')];
      case 'project:get':
        if (projectId === ALPHA) return project(ALPHA, 'Alpha Build');
        if (projectId === BRAVO) return project(BRAVO, 'Bravo Build');
        return null;
      case 'meetingMinutes:list':
      case 'meeting_minutes_list':
        if (state.meetingReadFails) throw new Error('synthetic meeting read failure');
        return MEETINGS.filter((row) => row.projectId === projectId);
      case 'task:list':
      case 'task_list':
      case 'rfi:list':
      case 'rfi_list':
      case 'risk:list':
      case 'risk_list':
      case 'deliverable_list':
      case 'co:list':
      case 'coordinationMilestone:list':
      case 'coordinationInterface:list':
      case 'entity_link_list':
      case 'event_list':
      case 'assistant_open_loop_list':
      case 'atlas_proposal_list':
      case 'scheduled_intent_list':
      case 'communication_list':
        return [];
      case 'appState:get':
        return state.appState[String(args?.key ?? '')] ?? null;
      case 'appState:set':
        state.appState[String(args?.key ?? '')] = String(args?.value ?? '');
        return true;
      case 'ai:getConversation':
      case 'ai:listConversations':
      case 'agent_approval_list':
        return null;
      case 'ai:saveConversation':
        state.saveConversations.push(args);
        return true;
      default:
        return null;
    }
  })
);

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke, listen: async () => () => {} },
}));

vi.mock('../lib/ollamaService', () => ({
  ollamaService: {
    checkHealth: vi.fn(async () => ({ healthy: true, availableModels: [] })),
    warmupEssentialModel: vi.fn(async () => undefined),
    executeChatRequest: vi.fn(async () => {
      state.localChatRequests++;
      return { content: 'LOCAL MODEL WAS CALLED', agentName: 'Ollama', toolCalls: [], metadata: {} };
    }),
    async *streamChatResponse() {
      state.localStreams++;
      yield 'LOCAL MODEL WAS CALLED';
    },
  },
}));

vi.mock('../lib/cloudProviderFactory', () => {
  const service = {
    isConfigured: () => true,
    getModel: () => 'synthetic-cloud-model',
    getProvider: () => 'openrouter',
    getProviderName: () => 'openrouter',
    async *streamChat() {
      state.cloudStreams++;
      yield 'CLOUD MODEL WAS CALLED';
    },
    async chat(prompt: string, system: string) {
      state.cloudStreams++;
      state.cloudChats.push({ prompt, system });
      return {
        response: '{}',
        content: '{}',
        model: 'synthetic-cloud-model',
        provider: 'openrouter',
      };
    },
  };
  return {
    getCloudServiceWithFallback: () => service,
    getCloudService: () => service,
    createCloudServiceFor: () => service,
    isAnyCloudConfigured: () => true,
    isTestProviderOverrideActive: () => false,
    setCachedCloudProvider: vi.fn(),
    initCloudServicesFromDB: vi.fn(async () => undefined),
  };
});

import { agentController } from '../lib/agentController';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import { useAtlasContextStore } from '../store/useAtlasContextStore';

async function run(message: string, options: { projectId?: string } = {}): Promise<any[]> {
  const chunks: any[] = [];
  const stream = agentController.processMessageStream(message, {
    userMessage: message,
    conversationId: `handoff-controller-${Math.random()}`,
    projectId: options.projectId,
  });
  for await (const chunk of stream) chunks.push(chunk);
  return chunks;
}

function finalOf(chunks: any[]): any {
  return chunks.find((chunk) => typeof chunk === 'object' && chunk && 'content' in chunk);
}

beforeEach(() => {
  state.appState = {};
  state.saveConversations = [];
  state.cloudChats = [];
  state.cloudStreams = 0;
  state.localStreams = 0;
  state.localChatRequests = 0;
  state.commands = [];
  state.meetingReadFails = false;
  try {
    localStorage.clear();
  } catch {
    /* non-browser environment */
  }
  useAtlasContextStore.getState().setSurfaceProject(null);
  invoke.mockClear();
  useAiSettingsStore.getState().updateSettings({
    aiProvider: 'openrouter',
    cloudProvider: 'openrouter',
  });
});

const WRITE_COMMANDS = [
  'task:create',
  'task_create',
  'atlas_meeting_proposal_upsert',
  'atlasMeetingProposal:upsert',
  'task:update',
  'task_update',
];

describe('handoff turn — deterministic and inert', () => {
  it('selects the latest meeting by meeting date and writes nothing', async () => {
    const final = finalOf(
      await run('Review the latest meeting minutes in Project Alpha Build and show proposed tasks.')
    );

    expect(final).toBeTruthy();
    expect(final.content).toContain('MEETING SELECTED FOR REVIEW');
    expect(final.content).toContain('Alpha Build');
    expect(final.content).toContain('Alpha design meeting');
    expect(final.content).toContain('01.03.2026');
    expect(final.content).toMatch(/No extraction has run/i);
    expect(final.content).not.toContain('PROJECT REVIEW — RECORDED MEETING ACTIONS');

    expect(final.metadata?.deterministic).toBe(true);
    expect(final.metadata?.readOnly).toBe(true);
    expect(final.metadata?.notApplied).toBe(true);
    expect(final.metadata?.meetingReview).toBe(true);
    expect(final.metadata?.meetingReviewHandoff).toMatchObject({
      version: 1,
      projectId: ALPHA,
      projectName: 'Alpha Build',
      meetingId: 'm-new',
      meetingTitle: 'Alpha design meeting',
      meetingDate: '2026-03-01',
    });

    expect(state.cloudStreams).toBe(0);
    expect(state.localStreams).toBe(0);
    expect(state.localChatRequests).toBe(0);
    expect(state.cloudChats).toHaveLength(0);
    for (const command of WRITE_COMMANDS) {
      expect(state.commands).not.toContain(command);
    }
    expect(final.toolCalls).toEqual([]);
  });

  it('resolves an Icelandic request that names the meeting title', async () => {
    const final = finalOf(
      await run('Farðu yfir Kickoff meeting og sýndu mér verkþáttatillögurnar í verkefni Alpha Build.')
    );
    expect(final.metadata?.meetingReviewHandoff).toMatchObject({
      projectId: ALPHA,
      meetingId: 'm-old',
    });
    expect(final.metadata?.meetingReviewBasis).toBe('title');
    expect(state.cloudStreams + state.localStreams + state.localChatRequests).toBe(0);
  });

  it('runs BEFORE the general 1C review for the same wording', async () => {
    const final = finalOf(
      await run('Review the latest meeting minutes in Project Alpha Build and show proposed tasks.')
    );
    expect(final.metadata?.meetingReview).toBe(true);
    expect(final.metadata?.projectOverview).toBeUndefined();
    expect(final.metadata?.overviewKind).toBeUndefined();
  });

  it('persists the handoff with the assistant message identity', async () => {
    const final = finalOf(await run('Show me the task proposals from the last meeting in Project Alpha Build.'));
    const assistantId = final.metadata?.turnMessageIds?.assistantMessageId;
    expect(typeof assistantId).toBe('string');

    const saved = state.saveConversations.at(-1);
    expect(saved).toBeTruthy();
    const entry = (saved.messages as any[]).find(
      (message) => message.role === 'assistant' && message.messageId === assistantId
    );
    expect(entry).toBeTruthy();
    expect(entry.metadata?.meetingReviewHandoff).toMatchObject({
      meetingId: 'm-new',
      projectId: ALPHA,
    });
  });

  it('uses the open project only for a deictic meeting request', async () => {
    const final = finalOf(
      await run('Sýndu mér verkþáttatillögurnar úr fundargerðinni.', { projectId: ALPHA })
    );
    expect(final.metadata?.meetingReviewHandoff).toMatchObject({
      projectId: ALPHA,
      meetingId: 'm-new',
    });
  });
});

describe('handoff turn — truthful refusals', () => {
  it('refuses an ambiguous newest date instead of choosing a meeting', async () => {
    // A second meeting on the same newest day makes "latest" ambiguous.
    const twins = [
      meeting({ id: 'm-new', createdAt: 1000 }),
      meeting({ id: 'm-twin', title: 'Alpha design meeting', meetingTitle: 'Alpha design meeting', createdAt: 800 }),
    ];
    const original = [...MEETINGS];
    MEETINGS.splice(0, MEETINGS.length, ...twins);
    try {
      const final = finalOf(
        await run('Show the task proposals from the latest meeting in Project Alpha Build.')
      );
      expect(final.metadata?.meetingReviewUnavailable).toEqual({ reason: 'ambiguous' });
      expect(final.metadata?.meetingReviewHandoff).toBeUndefined();
      expect(final.content).toMatch(/share the newest meeting date/i);
      expect(final.content).toMatch(/Nothing was changed\./);
      expect(state.cloudStreams + state.localStreams + state.localChatRequests).toBe(0);
      for (const command of WRITE_COMMANDS) {
        expect(state.commands).not.toContain(command);
      }
    } finally {
      MEETINGS.splice(0, MEETINGS.length, ...original);
    }
  });

  it('reports a meeting-register read failure instead of an empty review', async () => {
    state.meetingReadFails = true;
    const final = finalOf(
      await run('Review the latest meeting minutes in Project Alpha Build and show proposed tasks.')
    );
    expect(final.metadata?.meetingReviewUnavailable).toEqual({ reason: 'read-failed' });
    expect(final.metadata?.meetingReviewHandoff).toBeUndefined();
    expect(final.content).toMatch(/could not read/i);
    expect(final.content).toMatch(/Nothing was changed\./);
  });
});
