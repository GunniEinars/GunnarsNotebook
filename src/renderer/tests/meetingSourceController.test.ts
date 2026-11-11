/**
 * 2026-11-10 — first-turn Notebook-document → meeting link, through the REAL
 * controller and the ONE executor.
 *
 * A live DeepSeek run completed the owner's natural request on the first turn
 * in only 1 of 4 attempts: the model sometimes listed notebooks and meetings
 * and wrote nothing. The deterministic route makes the app resolve the ONE
 * source document and the ONE meeting inside the project the surface opened,
 * then executes the EXISTING `attach_meeting_minutes` handler.
 *
 * The properties that matter:
 *   • the first turn links the EXISTING document by reference — no new upload,
 *     no second document, no model call;
 *   • two candidate meetings/documents ASK and write nothing;
 *   • a meeting named from ANOTHER project is refused, never replaced;
 *   • a repeated request duplicates nothing (the handler reports the existing
 *     association).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ALPHA = 'aaaaaaaa-1111-4111-8111-111111111111';
const BRAVO = 'bbbbbbbb-2222-4222-8222-222222222222';
const KB_A = 'kb-alpha';
const DOC_006 = 'doc-006';
const EVENT_006 = 'ev-006';

const state = vi.hoisted(() => ({
  appState: {} as Record<string, string>,
  saveConversations: [] as any[],
  cloudStreams: 0,
  localStreams: 0,
  documents: [] as Array<{ id: string; name: string; knowledgeBaseId: string }>,
  events: [] as any[],
  minutes: [] as any[],
  created: 0,
  updated: 0,
}));

const invoke = vi.hoisted(() =>
  vi.fn(async (command: string, args?: any) => {
    const raw = typeof args === 'string' ? { id: args } : (args ?? {});
    const projectId = String(raw.projectId ?? raw.id ?? '');
    switch (command) {
      case 'project:list':
        return [
          { id: ALPHA, name: 'E2E Menningarhús', status: 'active', lifecycle: 'active' },
          { id: BRAVO, name: 'E2E Annað verkefni', status: 'active', lifecycle: 'active' },
        ];
      case 'project:get':
        if (projectId === ALPHA) return { id: ALPHA, name: 'E2E Menningarhús', status: 'active', lifecycle: 'active' };
        if (projectId === BRAVO) return { id: BRAVO, name: 'E2E Annað verkefni', status: 'active', lifecycle: 'active' };
        return null;
      case 'project:getLinkedKnowledgeBases':
        return String(raw.id ?? '') === ALPHA ? [{ id: KB_A, name: 'G9 - Fundargerðir' }] : [];
      case 'knowledgebase:listDocuments':
        return state.documents.filter((doc) => doc.knowledgeBaseId === String(raw.id ?? ''));
      case 'knowledgebase_document_source': {
        const doc = state.documents.find((row) => row.id === String(raw.docId ?? ''));
        if (!doc) return { found: false, reason: 'not a document in this project' };
        return { found: true, documentId: doc.id, name: doc.name, path: `C:/synthetic/${doc.name}` };
      }
      case 'event:list':
      case 'event_list':
        return state.events;
      case 'meetingMinutes:list':
      case 'meeting_minutes_list':
        return state.minutes.filter((row) => String(row.projectId ?? '') === projectId);
      case 'meetingMinutes:get':
      case 'meeting_minutes_get':
        return state.minutes.find((row) => row.id === String(raw.id ?? '')) ?? null;
      case 'meetingMinutes:create':
      case 'meeting_minutes_create': {
        state.created++;
        const payload = raw.data ?? {};
        const record = {
          id: `m-created-${state.created}`,
          projectId: String(payload.projectId ?? ''),
          title: String(payload.title ?? ''),
          summary: String(payload.summary ?? ''),
          data: payload.data ?? {},
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        state.minutes.push(record);
        return record;
      }
      case 'meetingMinutes:update':
      case 'meeting_minutes_update': {
        state.updated++;
        const id = String(raw.id ?? '');
        const record = state.minutes.find((row) => row.id === id);
        if (!record) throw new Error('no such record');
        record.data = raw.data?.data ?? raw.data ?? record.data;
        return record;
      }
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
      case 'assistant_open_loop_list':
      case 'atlas_proposal_list':
      case 'scheduled_intent_list':
      case 'communication_list':
        return [];
      case 'appState:get':
        return state.appState[String(raw.key ?? '')] ?? null;
      case 'appState:set':
        state.appState[String(raw.key ?? '')] = String(raw.value ?? '');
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
      throw new Error('LOCAL MODEL WAS CALLED');
    }),
    // The shape is the point: a local stream must EXIST so the test proves the
    // app refused to call it. It throws before a yield by design.
    // eslint-disable-next-line require-yield
    async *streamChatResponse() {
      state.localStreams++;
      throw new Error('LOCAL MODEL WAS CALLED');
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
    async chat() {
      state.cloudStreams++;
      return { response: '{}', content: '{}', model: 'synthetic-cloud-model', provider: 'openrouter' };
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

const LIVE_REQUEST =
  'Atlas, ég setti fundargerð inn í Notebook fyrir þetta verkefni. Tengdu hana við réttan fund í fundargerðaskránni. Ekki hlaða skjalinu aftur upp.';

async function run(message: string, options: { projectId?: string } = {}): Promise<any[]> {
  const chunks: any[] = [];
  const stream = agentController.processMessageStream(message, {
    userMessage: message,
    conversationId: `meeting-source-${Math.random()}`,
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
  state.cloudStreams = 0;
  state.localStreams = 0;
  state.documents = [
    { id: DOC_006, name: 'G9 - Hönnunarfundur - nr 006.docx', knowledgeBaseId: KB_A },
  ];
  state.events = [
    {
      id: EVENT_006,
      title: 'Hönnunarfundur 006',
      projectId: ALPHA,
      startDate: Date.UTC(2026, 9, 27, 9, 0, 0),
      endDate: Date.UTC(2026, 9, 27, 10, 0, 0),
    },
  ];
  state.minutes = [];
  state.created = 0;
  state.updated = 0;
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

describe('first-turn meeting-source link', () => {
  it('links the existing Notebook document on the FIRST turn, with no model call', async () => {
    const final = finalOf(await run(LIVE_REQUEST, { projectId: ALPHA }));

    expect(state.created).toBe(1);
    expect(state.documents).toHaveLength(1);
    expect(state.minutes).toHaveLength(1);
    const record = state.minutes[0];
    expect(record.projectId).toBe(ALPHA);
    expect(record.data.sourceEventId).toContain(EVENT_006);
    expect(record.data.files).toHaveLength(1);
    expect(record.data.files[0].sourceDocumentId).toBe(DOC_006);
    expect(record.data.files[0].storedPath).toBeUndefined();
    expect(final.metadata?.meetingSourceLink).toMatchObject({
      documentId: DOC_006,
      eventId: EVENT_006,
      projectId: ALPHA,
    });
    expect(final.metadata?.deterministic).toBe(true);
    expect(state.cloudStreams).toBe(0);
    expect(state.localStreams).toBe(0);
  });

  it('is idempotent: repeating the request duplicates nothing', async () => {
    await run(LIVE_REQUEST, { projectId: ALPHA });
    await run(LIVE_REQUEST, { projectId: ALPHA });
    expect(state.created).toBe(1);
    expect(state.updated).toBe(0);
    expect(state.minutes).toHaveLength(1);
    expect(state.minutes[0].data.files).toHaveLength(1);
  });

  it('asks instead of choosing when two meeting documents are possible', async () => {
    state.documents.push({
      id: 'doc-other',
      name: 'G9 - Fundargerð - nr 007.docx',
      knowledgeBaseId: KB_A,
    });
    const final = finalOf(await run(LIVE_REQUEST, { projectId: ALPHA }));
    expect(state.created).toBe(0);
    expect(state.updated).toBe(0);
    expect(final.metadata?.notApplied).toBe(true);
    expect(String(final.content)).toMatch(/name the exact document/i);
  });

  it('refuses a meeting named from another project instead of replacing it', async () => {
    const message =
      'Tengdu skjalið "G9 - Hönnunarfundur - nr 006.docx" við fundinn "Fundur annars verkefnis".';
    const final = finalOf(await run(message, { projectId: ALPHA }));
    expect(state.created).toBe(0);
    expect(state.updated).toBe(0);
    expect(final.metadata?.notApplied).toBe(true);
    expect(String(final.content)).toMatch(/no meeting in this project/i);
  });
});
