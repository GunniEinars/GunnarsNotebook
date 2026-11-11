/**
 * 2026-11-10 — the deterministic, fully specified annotation route through the
 * REAL controller and executor.
 *
 * Live DeepSeek twice answered "I have no tool that annotates a PDF" and created
 * nothing. When the operator supplies the source document id, page, x/y and text
 * the app settles the request itself and executes the SAME handler. This proves
 * the route runs on a project turn, calls the worker, files the document, and
 * makes no model call.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const P1 = 'aaaaaaaa-1111-4111-8111-111111111111';
const SOURCE = 'bbbbbbbb-2222-4222-8222-222222222222';
const OUTPUT = 'cccccccc-3333-4333-8333-333333333333';
const KB = 'kb-pdf';

const state = vi.hoisted(() => ({
  appState: {} as Record<string, string>,
  cloudStreams: 0,
  localStreams: 0,
  createCalls: 0,
  workerCalls: 0,
}));

const invoke = vi.hoisted(() => vi.fn());
const renderMock = vi.hoisted(() => vi.fn());

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke, listen: async () => () => {} },
}));
vi.mock('../lib/vision/render', () => ({ renderPdfPages: renderMock }));
vi.mock('../lib/ollamaService', () => ({
  ollamaService: {
    checkHealth: vi.fn(async () => ({ healthy: true, availableModels: [] })),
    warmupEssentialModel: vi.fn(async () => undefined),
    executeChatRequest: vi.fn(async () => {
      throw new Error('LOCAL MODEL WAS CALLED');
    }),
    // The mock must throw before yielding: a local chat call is the failure this
    // test detects, not a stream it wants to consume.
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

const REQUEST =
  'Atlas, merktu PDF-teikninguna "G9 - Burðarveggur - teikning 001.pdf" (skjal ' +
  SOURCE +
  ') á blaðsíðu 1. Settu textann "ATH: Staðfesting á burðarveggi" við x=72 og y=200 punkta frá efra vinstra horni. ' +
  'Ekki breyta upprunalega skjalinu.';

function installAdapter() {
  invoke.mockImplementation(async (command: string, args: any) => {
    const raw = typeof args === 'string' ? { id: args } : (args ?? {});
    const id = String(raw.id ?? raw.projectId ?? '');
    switch (command) {
      case 'project:list':
        return [{ id: P1, name: 'Alpha', lifecycle: 'active', status: 'active', metadata: {} }];
      case 'project:get':
        return { id: P1, name: 'Alpha', lifecycle: 'active', status: 'active', metadata: {} };
      case 'project:getLinkedKnowledgeBases':
        return [{ id: KB, name: 'Notebook' }];
      case 'knowledgebase:listDocuments':
        return [
          { id: SOURCE, name: 'G9 - BurÃ°arveggur - teikning 001.pdf', knowledgeBaseId: KB },
          {
            id: OUTPUT,
            name: 'Annotated - G9.pdf',
            knowledgeBaseId: KB,
            metadata: {
              libraryPath: `/lib/${KB}/Annotated.pdf`,
              bytes: 1200,
              format: 'pdf',
              sha256: 'abc',
            },
          },
        ];
      case 'file_tools_execute':
        state.workerCalls++;
        return {
          ok: true,
          operation: 'pdf.annotate',
          files: [
            {
              name: 'Annotated - G9.pdf',
              bytes: 1200,
              sha256: 'abc',
              mime: 'application/pdf',
              base64: 'JVBERi0xLjQK',
            },
          ],
          facts: {
            page: 1,
            pageCount: 2,
            pageRect: { page: 1, width: 1190, height: 842 },
            pageSizes: [{ page: 1, width: 1190, height: 842 }],
            annotationRect: { x0: 72, y0: 200, x1: 300, y1: 230 },
            annotations: [{ kind: 'text', page: 1, rect: { x0: 72, y0: 200, x1: 300, y1: 230 }, text: 'ATH' }],
            annotationCount: 1,
          },
          checks: {
            opened: true,
            pageCountPreserved: true,
            pageSizePreserved: true,
            originalTextPreserved: true,
            annotationTextPresent: true,
            annotationInsidePage: true,
            renderChanged: true,
          },
          worker: { kind: 'bundled', packaged: true },
        };
      case 'knowledgebase:writeLibraryFile':
        return { success: true, path: `/lib/${KB}/Annotated.pdf`, fileName: 'Annotated - G9.pdf', bytes: 1200 };
      case 'knowledgebase:addDocument':
        state.createCalls++;
        return { id: OUTPUT };
      case 'artifact_list':
        return [];
      case 'artifact_get':
        return null;
      case 'artifact_create':
        return {
          summary: { id: 'artifact-1', title: args?.data?.title, templateKey: args?.data?.templateKey },
          revision: { id: 'rev-1', revisionNumber: 1, sourceManifest: args?.data?.sourceManifest },
          publications: [],
        };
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
        return true;
      default:
        if (id || command.includes('list')) return [];
        return null;
    }
  });
}

async function run(message: string): Promise<any[]> {
  const chunks: any[] = [];
  for await (const chunk of agentController.processMessageStream(message, {
    userMessage: message,
    conversationId: `pdf-route-${Math.random()}`,
    projectId: P1,
  })) {
    chunks.push(chunk);
  }
  return chunks;
}

beforeEach(() => {
  installAdapter();
  state.cloudStreams = 0;
  state.localStreams = 0;
  state.createCalls = 0;
  state.workerCalls = 0;
  state.appState = {};
  renderMock.mockResolvedValue({ pages: [{ pageNumber: 1, imageBase64: 'x'.repeat(2000) }], failures: [] });
  try {
    localStorage.clear();
  } catch {
    /* non-browser */
  }
  useAtlasContextStore.getState().setSurfaceProject(null);
  useAiSettingsStore.getState().updateSettings({ aiProvider: 'openrouter', cloudProvider: 'openrouter' });
});

describe('deterministic fully specified annotation', () => {
  it('executes the worker and files the output on the FIRST turn with no model call', async () => {
    const chunks = await run(REQUEST);
    const final = chunks.find((chunk) => chunk && typeof chunk === 'object' && 'content' in chunk);
    expect(state.workerCalls).toBe(1);
    expect(state.createCalls).toBe(1);
    expect(state.cloudStreams).toBe(0);
    expect(state.localStreams).toBe(0);
    expect(final.metadata?.deterministic).toBe(true);
    expect(final.metadata?.annotationRequest).toBeTruthy();
    expect(JSON.stringify(final.metadata?.appliedWrites ?? [])).toContain('annotate_pdf');
    expect(String(final.content)).toMatch(/Búið til|annotated/i);
  });
});
