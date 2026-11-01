/**
 * ONE ATLAS Increment 1C — the review turn through the REAL controller.
 *
 * Proves the whole route:
 *
 *   trusted turn → review classifier → strict project preflight → ONE executor
 *   call → deterministic review → optional, consent-gated interpretation →
 *   persist → completed-review mark
 *
 * and the safety properties that matter:
 *   • a plain review calls NO model at all;
 *   • an explicit AI request is asked for consent through the ONE cloud gate,
 *     and the deterministic review still answers when consent is refused,
 *     unavailable or the provider fails;
 *   • Explicit Local never sends a multi-source review anywhere;
 *   • the transient evidence packet is not persisted;
 *   • a model cannot replace a deterministic fact.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ALPHA = 'aaaaaaaa-1111-4111-8111-111111111111';
const BETA = 'bbbbbbbb-2222-4222-8222-222222222222';
const DAY = 86_400_000;

const state = vi.hoisted(() => ({
  projectId: 'aaaaaaaa-1111-4111-8111-111111111111',
  appState: {} as Record<string, string>,
  saveConversations: [] as any[],
  cloudChats: [] as Array<{ prompt: string; system: string }>,
  cloudStreams: 0,
  localStreams: 0,
  localChatRequests: 0,
  cloudFail: false,
  cloudReply: null as null | ((prompt: string) => string),
  commands: [] as string[],
}));

const NOW = Date.now();

function alphaProject() {
  return {
    id: state.projectId,
    name: 'Review Alpha',
    status: 'active',
    lifecycle: 'active',
    createdAt: NOW - 30 * DAY,
    updatedAt: NOW - DAY,
  };
}
function betaProject() {
  return { ...alphaProject(), id: BETA, name: 'Review Beta' };
}
function taskRows() {
  return [
    {
      id: 'task-alpha-represented',
      projectId: state.projectId,
      title: 'Senda teikningar til Arkís',
      status: 'todo',
      assignee: 'Anna Jónsdóttir',
      dueDate: NOW + 4 * DAY,
      createdAt: NOW - 10 * DAY,
      updatedAt: NOW - DAY,
    },
    {
      id: 'task-alpha-overdue',
      projectId: state.projectId,
      title: 'Steypuvinna kjallara',
      status: 'todo',
      assignee: 'Björn',
      dueDate: NOW - 3 * DAY,
      createdAt: NOW - 10 * DAY,
      updatedAt: NOW - DAY,
    },
    {
      id: 'task-beta-lookalike',
      projectId: BETA,
      title: 'Tryggja brunahólfun í kjallara',
      status: 'todo',
      createdAt: NOW - 10 * DAY,
      updatedAt: NOW - DAY,
    },
  ];
}
function minuteRows() {
  return [
    {
      id: 'mm-alpha',
      projectId: state.projectId,
      title: 'Alpha design meeting',
      meetingDate: new Date(NOW - 5 * DAY).toISOString().slice(0, 10),
      data: {
        items: [
          {
            id: 'a-1',
            itemNo: '1',
            content: 'Senda teikningar til Arkís',
            actionBy: 'Anna Jónsdóttir',
          },
          {
            id: 'a-2',
            itemNo: '2',
            content: 'Tryggja brunahólfun í kjallara',
            actionBy: 'Björn',
            dateRequired: new Date(NOW - DAY).toISOString().slice(0, 10),
          },
          { id: 'a-3', itemNo: '3', content: 'Ákveðið að fresta steypu' },
        ],
      },
      createdAt: NOW - 5 * DAY,
      updatedAt: NOW - 5 * DAY,
    },
    {
      id: 'mm-beta',
      projectId: BETA,
      title: 'Beta design meeting',
      meetingDate: new Date(NOW - 4 * DAY).toISOString().slice(0, 10),
      data: { items: [{ id: 'b-1', itemNo: '1', content: 'Tryggja brunahólfun í kjallara' }] },
      createdAt: NOW - 4 * DAY,
      updatedAt: NOW - 4 * DAY,
    },
  ];
}
function rfiRows() {
  return [
    {
      id: 'rfi-alpha',
      projectId: state.projectId,
      rfiNo: 'RFI-004',
      subject: 'Burðarveggur',
      status: 'submitted',
      responseDue: NOW - DAY,
      createdAt: NOW - 8 * DAY,
      updatedAt: NOW - DAY,
    },
  ];
}

const invoke = vi.hoisted(() =>
  vi.fn(async (command: string, args?: any) => {
    state.commands.push(command);
    const projectId =
      typeof args === 'string' ? args : typeof args?.projectId === 'string' ? args.projectId : '';
    switch (command) {
      case 'project:list':
        return [alphaProject(), betaProject()];
      case 'project:get':
        if (projectId === state.projectId) return alphaProject();
        if (projectId === BETA) return betaProject();
        return null;
      case 'task:list':
      case 'task_list':
        return taskRows();
      case 'meetingMinutes:list':
      case 'meeting_minutes_list':
        return minuteRows();
      case 'rfi:list':
      case 'rfi_list':
        return rfiRows();
      case 'risk:list':
      case 'risk_list':
      case 'deliverable_list':
      case 'co:list':
      case 'coordinationMilestone:list':
      case 'coordinationInterface:list':
      case 'entity_link_list':
      case 'event_list':
      case 'assistant_open_loop_list':
        return [];
      case 'atlas_proposal_list':
        return [];
      case 'scheduled_intent_list':
        return [];
      case 'communication_list':
        return [];
      case 'appState:get': {
        const key = String(args?.key ?? '');
        return state.appState[key] ?? null;
      }
      case 'appState:set': {
        state.appState[String(args?.key ?? '')] = String(args?.value ?? '');
        return true;
      }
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
      if (state.cloudFail) throw new Error('synthetic cloud outage');
      const reply = state.cloudReply
        ? state.cloudReply(prompt)
        : '{"summary":"No interpretation.","statements":[]}';
      return {
        response: reply,
        content: reply,
        model: 'synthetic-cloud-model',
        provider: 'openrouter',
      };
    },
  };
  return {
    getCloudServiceWithFallback: () => service,
    getCloudService: () => service,
    createCloudServiceFor: () => service,
    // `aiRouting.cloudAvailable()` composes these two: a configured cloud is
    // available in this harness, and no test-provider override is active.
    isAnyCloudConfigured: () => true,
    isTestProviderOverrideActive: () => false,
    setCachedCloudProvider: vi.fn(),
    initCloudServicesFromDB: vi.fn(async () => undefined),
  };
});

import { agentController } from '../lib/agentController';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import { useAtlasContextStore } from '../store/useAtlasContextStore';
import { __resetProjectReviewCacheForTests } from '../lib/projectIntelligence';
import {
  clearCloudConsent,
  getPendingCloudConsent,
  resolvePendingCloudConsent,
} from '../lib/cloudConsent';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor<T>(fn: () => T | null | undefined, timeoutMs = 5000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = fn();
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for a pending consent');
    await sleep(15);
  }
}

interface RunOptions {
  /** `request` answers the consent prompt; `deny` refuses it; `headless` cannot ask. */
  consent?: 'request' | 'deny' | 'headless' | 'none';
}

async function run(message: string, options: RunOptions = {}): Promise<any[]> {
  const chunks: any[] = [];
  const cid = `review-controller-${Math.random()}`;
  const stream = agentController.processMessageStream(message, {
    userMessage: message,
    conversationId: cid,
    projectId: state.projectId,
    cloudConsentSurface: options.consent === 'headless' ? 'headless' : 'interactive',
  });
  const pump = (async () => {
    for await (const chunk of stream) chunks.push(chunk);
  })();
  if (options.consent === 'request' || options.consent === 'deny') {
    const pending = await waitFor(() => getPendingCloudConsent(cid));
    expect(pending.request.projectId).toBe(state.projectId);
    resolvePendingCloudConsent(cid, options.consent === 'request' ? 'request' : 'deny');
  }
  await pump;
  return chunks;
}

function finalOf(chunks: any[]): any {
  return chunks.find((chunk) => typeof chunk === 'object' && chunk && 'content' in chunk);
}

let seq = 0;

beforeEach(() => {
  state.projectId = `aaaaaaaa-1111-4111-8111-${String(++seq).padStart(12, '0')}`;
  clearCloudConsent();
  __resetProjectReviewCacheForTests();
  state.appState = {
    // A successful mailbox read, so the review is COMPLETE and may advance the
    // review baseline (an unknown coverage is deliberately partial).
    communication_sync_state: JSON.stringify({
      lastInboxSyncAt: NOW - 30 * 60 * 1000,
      lastCalendarSyncAt: 0,
      lastInboxScanned: 10,
      lastCalendarScanned: 0,
      inboxCatchUp: null,
      lastCatchUpIncomplete: null,
      lastInboxAttemptAt: NOW - 30 * 60 * 1000,
      lastInboxOk: true,
      lastInboxReason: '',
      lastCalendarAttemptAt: 0,
      lastCalendarOk: false,
      lastCalendarReason: '',
    }),
  };
  state.saveConversations = [];
  state.cloudChats = [];
  state.cloudStreams = 0;
  state.localStreams = 0;
  state.localChatRequests = 0;
  state.cloudFail = false;
  state.cloudReply = null;
  state.commands = [];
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

const REVIEW_REQUEST = 'Review Project Review Alpha and identify unresolved actions.';
const AI_REVIEW_REQUEST =
  'Review Project Review Alpha with AI and identify unresolved actions.';

describe('review turn — deterministic by default', () => {
  it('answers with no model call and no consent prompt', async () => {
    const chunks = await run(REVIEW_REQUEST);
    const final = finalOf(chunks);

    expect(final).toBeTruthy();
    expect(final.content).toContain('PROJECT REVIEW — RECORDED MEETING ACTIONS');
    expect(final.content).toContain('RECORDED ACTIONS ALREADY REPRESENTED BY A TASK');
    expect(final.content).toContain('POTENTIALLY UNREPRESENTED ACTIONS');
    expect(final.content).toContain('ITEMS REQUIRING ATTENTION');
    expect(final.content).not.toContain('AI INTERPRETATION — UNVERIFIED MODEL READING');

    expect(final.metadata?.deterministic).toBe(true);
    expect(final.metadata?.overviewMode).toBe('review');
    expect(final.metadata?.review).toBe(true);
    expect(final.metadata?.aiInterpretation).toEqual({ status: 'not_requested' });

    expect(state.cloudStreams).toBe(0);
    expect(state.localStreams).toBe(0);
    expect(state.localChatRequests).toBe(0);
  });

  it('persists the answer without the transient evidence packet', async () => {
    await run(REVIEW_REQUEST);
    const saved = JSON.stringify(state.saveConversations);
    expect(saved).toContain('PROJECT REVIEW — RECORDED MEETING ACTIONS');
    expect(saved).not.toContain('"reviewAnalysis"');
    expect(saved).not.toContain('deterministic_facts');
  });

  it('advances the completed-review mark for a complete review', async () => {
    await run(REVIEW_REQUEST);
    const mark = JSON.parse(state.appState.project_overview_review_state ?? '{}');
    expect(mark?.projects?.[state.projectId]).toBeTruthy();
  });
});

describe('review turn — optional AI interpretation', () => {
  it('asks for consent, then shows the interpretation separately from the facts', async () => {
    state.cloudReply = (prompt) => {
      const packet = JSON.parse(prompt);
      const id = packet.allowed_source_ids[0].id as string;
      return JSON.stringify({
        summary: 'A reading of the selected evidence.',
        statements: [
          {
            kind: 'possible_issue',
            text: 'Tryggja brunahólfun er skráð aðgerð án samsvarandi verkþáttar.',
            sourceIds: [id],
            certainty: 'medium',
          },
          {
            kind: 'suggested_follow_up',
            text: 'Staðfesta hver á að sjá um brunahólfun.',
            sourceIds: [],
            certainty: 'low',
          },
        ],
      });
    };

    const chunks = await run(AI_REVIEW_REQUEST, { consent: 'request' });
    const final = finalOf(chunks);

    expect(final.metadata?.aiInterpretation?.status).toBe('completed');
    expect(final.content).toContain('AI INTERPRETATION — UNVERIFIED MODEL READING');
    expect(final.content).toContain('POSSIBLE ISSUES / CANDIDATES');
    expect(final.content).toContain('SUGGESTED FOLLOW-UPS');
    expect(final.content).toContain('The project records, not this text, are authoritative.');
    // The deterministic answer is still there, ahead of the interpretation.
    expect(final.content.indexOf('PROJECT REVIEW — RECORDED MEETING ACTIONS')).toBeLessThan(
      final.content.indexOf('AI INTERPRETATION — UNVERIFIED MODEL READING')
    );

    // The exact request the model saw carried the deterministic facts and the
    // bounded evidence — and nothing from the other project.
    expect(state.cloudChats).toHaveLength(1);
    const packet = JSON.parse(state.cloudChats[0].prompt);
    expect(packet.project.id).toBe(state.projectId);
    expect(packet.deterministic_facts).toContain('Represented by a task');
    expect(packet.selected_evidence.length).toBeGreaterThan(0);
    expect(state.cloudChats[0].prompt).not.toContain('Review Beta');
    expect(state.cloudChats[0].prompt).not.toContain('task-beta-lookalike');
    // The system prompt comes from the ONE identity.
    expect(state.cloudChats[0].system).toContain('Atlas');
  });

  it('does not display an invented citation as verified evidence', async () => {
    state.cloudReply = () =>
      JSON.stringify({
        summary: 'Invented.',
        statements: [
          {
            kind: 'possible_issue',
            text: 'There is an unrecorded risk in this project.',
            sourceIds: ['00000000-0000-4000-8000-000000000000'],
            certainty: 'high',
          },
        ],
      });

    const chunks = await run(AI_REVIEW_REQUEST, { consent: 'request' });
    const final = finalOf(chunks);

    expect(final.content).not.toContain('00000000-0000-4000-8000-000000000000');
    expect(final.content).toContain('Withheld: 1 statement(s)');
    expect(final.metadata?.aiInterpretation?.rejectedCitations).toBe(1);
    expect(final.metadata?.aiInterpretation?.statements).toBe(0);
  });

  it('never lets model prose replace a deterministic fact', async () => {
    state.cloudReply = (prompt) => {
      const packet = JSON.parse(prompt);
      const id = packet.allowed_source_ids[0].id as string;
      return JSON.stringify({
        summary: 'Contradiction attempt.',
        statements: [
          {
            kind: 'supported_fact',
            text: 'The project has 99 open tasks and every task is overdue.',
            sourceIds: [id],
            certainty: 'high',
          },
        ],
      });
    };

    const chunks = await run(AI_REVIEW_REQUEST, { consent: 'request' });
    const final = finalOf(chunks);

    // The application's computed counts are untouched and come first.
    expect(final.content).toContain('Tasks: 2 tasks — 2 open, 0 done');
    expect(final.content.indexOf('Tasks: 2 tasks')).toBeLessThan(
      final.content.indexOf('99 open tasks')
    );
    // The model sentence is inside the unverified section only.
    const aiStart = final.content.indexOf('AI INTERPRETATION — UNVERIFIED MODEL READING');
    expect(final.content.indexOf('99 open tasks')).toBeGreaterThan(aiStart);
  });

  it('returns the deterministic review when consent is refused', async () => {
    const chunks = await run(AI_REVIEW_REQUEST, { consent: 'deny' });
    const final = finalOf(chunks);

    expect(state.cloudStreams).toBe(0);
    expect(final.content).toContain('PROJECT REVIEW — RECORDED MEETING ACTIONS');
    expect(final.content).toContain('AI interpretation was NOT run');
    expect(final.metadata?.aiInterpretation?.status).toBe('denied');
  });

  it('never asks when the surface cannot show a consent prompt', async () => {
    const chunks = await run(AI_REVIEW_REQUEST, { consent: 'headless' });
    const final = finalOf(chunks);

    expect(state.cloudStreams).toBe(0);
    expect(final.content).toContain('AI interpretation was NOT run');
    expect(final.metadata?.aiInterpretation?.status).toBe('denied');
    expect(final.metadata?.aiInterpretation?.outcome).toBe('headless');
  });

  it('keeps Explicit Local local: no cloud request and no local model call', async () => {
    useAiSettingsStore.getState().updateSettings({ aiProvider: 'ollama' });
    const chunks = await run(AI_REVIEW_REQUEST);
    const final = finalOf(chunks);

    expect(state.cloudStreams).toBe(0);
    expect(state.localStreams).toBe(0);
    expect(state.localChatRequests).toBe(0);
    expect(final.content).toContain('PROJECT REVIEW — RECORDED MEETING ACTIONS');
    expect(final.content).toContain('Atlas is set to Local mode');
    expect(final.metadata?.aiInterpretation).toEqual({ status: 'local_only' });
  });

  it('falls back to the deterministic review when the provider fails', async () => {
    state.cloudFail = true;
    const chunks = await run(AI_REVIEW_REQUEST, { consent: 'request' });
    const final = finalOf(chunks);

    expect(final.content).toContain('PROJECT REVIEW — RECORDED MEETING ACTIONS');
    expect(final.content).toContain('AI interpretation was NOT produced');
    expect(final.metadata?.aiInterpretation?.status).toBe('failed');
  });
});
