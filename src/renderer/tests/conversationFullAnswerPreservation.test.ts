/**
 * P2 — DURABLE FULL-ANSWER PRESERVATION.
 *
 * The reported defect: a deterministic project briefing was DISPLAYED at 6,313
 * characters and PERSISTED at 2,001 (2,000 + "…"). `updateContext` applied the
 * model-context budget (`MAX_RESPONSE_CHARS`, local 1,200 / cloud 2,000) to the
 * string it stored as the durable assistant entry, so a restart showed a
 * truncation the user had never seen.
 *
 * These tests drive the REAL controller — the deterministic briefing route and
 * the local/cloud streaming seam — against an in-memory stand-in for
 * `ai_conversations`, and assert on the STORED rows:
 *
 *   • the durable answer equals the visible answer, in full;
 *   • the message id is stable across a reload and across later turns;
 *   • the model prompt still receives a BOUNDED projection of prior answers;
 *   • portfolio / Alpha / Bravo conversation ownership is unchanged;
 *   • handoff metadata, turn ids and Clear/Clear-failure semantics are unchanged.
 *
 * They never inspect source formatting and never assert an internal cap name.
 */
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const CONV = 'main';
const PORTFOLIO_ROW = CONV;
const ALPHA_ROW = `${CONV}::${A}`;
const BRAVO_ROW = `${CONV}::${B}`;
const MEETING = 'meeting-p2';
const PROJECT_NAME = 'Project Alpha';
const DAY = 86_400_000;

const state = vi.hoisted(() => ({
  projectId: 'aaaaaaaa-0000-4000-8000-00000000000a',
  rows: new Map<string, any>(),
  appState: {} as Record<string, string>,
  failSave: false,
  cloudConfigured: false,
  cloudStreams: 0,
  localStreams: 0,
  localAnswer: 'ANSWER',
  cloudAnswer: 'CLOUD ANSWER',
  localMessages: [] as any[][],
  cloudMessages: [] as any[][],
  meetings: [] as any[],
}));

/** A long, structured answer of the shape the deterministic renderer produces. */
const LONG_MODEL_ANSWER = [
  'FACTS — from project records (computed by the application; READ-ONLY: nothing was changed).',
  ...Array.from({ length: 40 }, (_, i) =>
    `- [todo] Langt atriði ${i + 1}: burðarvirki, brunahólfun og steypuframkvæmdir í kjallara — READ-ONLY.`
  ),
  'PRIORITIES — deterministic calculation',
  '- Fyrsta forgangur: ljúka steypuvinnu.',
].join('\n');

const longTitle = (prefix: string, i: number) =>
  `${prefix} ${i + 1}: ` +
  'Tryggingar vegna burðarvirkis, brunahólfunar og steypuframkvæmda í kjallara '.repeat(3);

function projectRow(id: string, name: string) {
  return {
    id,
    name,
    projectNr: 'P2-1',
    status: 'active',
    lifecycle: 'active',
    start_date: null,
    end_date: null,
    budget: null,
    metadata: {},
    createdAt: 1_000,
    updatedAt: 2_000,
  };
}

/** Rows long enough that the deterministic briefing exceeds 6,000 characters. */
function longProjectRows(projectId: string) {
  const now = Date.now();
  return {
    tasks: Array.from({ length: 10 }, (_, i) => ({
      id: `task-${i}`,
      projectId,
      title: longTitle('Verkþáttur', i),
      status: 'todo',
      priority: 'critical',
      assignee: 'Anna Jónsdóttir',
      dueDate: now - (5 + i) * DAY,
      tags: ['phase:Framkvæmdir'],
      dependencies: [],
      createdAt: now - 30 * DAY,
      updatedAt: now - 1 * DAY,
    })),
    risks: Array.from({ length: 8 }, (_, i) => ({
      id: `risk-${i}`,
      projectId,
      title: longTitle('Áhætta', i),
      status: 'open',
      likelihood: 4,
      impact: 5,
      riskScore: 20,
      owner: 'Björn',
      dueDate: now - (3 + i) * DAY,
      createdAt: now - 30 * DAY,
      updatedAt: now - 1 * DAY,
    })),
    rfis: Array.from({ length: 12 }, (_, i) => ({
      id: `rfi-${i}`,
      projectId,
      rfiNo: `RFI-${String(i + 1).padStart(3, '0')}`,
      subject: longTitle('Upplýsingabeiðni', i),
      status: 'submitted',
      priority: 'high',
      assignedTo: 'Anna Jónsdóttir',
      dateRaised: now - 20 * DAY,
      responseDue: now - (2 + i) * DAY,
      createdAt: now - 20 * DAY,
      updatedAt: now - 1 * DAY,
    })),
    changeOrders: Array.from({ length: 12 }, (_, i) => ({
      id: `co-${i}`,
      projectId,
      coNumber: `CO-${String(i + 1).padStart(3, '0')}`,
      title: longTitle('Breyting', i),
      status: 'pending',
      dateRequired: now - (4 + i) * DAY,
      costImpact: 1_000_000 + i,
      createdAt: now - 20 * DAY,
      updatedAt: now - 1 * DAY,
    })),
    deliverables: Array.from({ length: 10 }, (_, i) => ({
      id: `del-${i}`,
      projectId,
      code: `D-${i + 1}`,
      title: longTitle('Afurð', i),
      type: 'drawing',
      division: 'Verkfræði',
      phase: 'Framkvæmdir',
      status: 'in_progress',
      priority: 'high',
      plannedStart: now - 40 * DAY,
      plannedDue: now - (6 + i) * DAY,
      actualCompletedAt: null,
      createdAt: now - 40 * DAY,
      updatedAt: now - 1 * DAY,
    })),
    milestones: Array.from({ length: 8 }, (_, i) => ({
      id: `ms-${i}`,
      projectId,
      name: longTitle('Samræmingarstig', i),
      status: 'pending',
      plannedDate: now - (7 + i) * DAY,
      createdAt: now - 40 * DAY,
      updatedAt: now - 1 * DAY,
    })),
  };
}

const invoke = vi.hoisted(() =>
  vi.fn(async (command: string, args?: any) => {
    const projectId = typeof args === 'string' ? args : args?.projectId ?? args?.id ?? state.projectId;
    switch (command) {
      case 'ai:getConversation':
        return state.rows.get(String(args)) ?? null;
      case 'ai:saveConversation': {
        if (state.failSave) throw new Error('injected durable save failure');
        const id = String(args?.id);
        state.rows.set(id, {
          id,
          projectId: args?.projectId ?? null,
          messages: Array.isArray(args?.messages) ? args.messages : [],
        });
        return { success: true, id };
      }
      case 'ai:clearConversation':
        if (state.failSave) throw new Error('injected durable clear failure');
        state.rows.delete(String(args));
        return true;
      case 'project:list':
        return [projectRow(state.projectId, PROJECT_NAME)];
      case 'project:get': {
        const id = typeof args === 'string' ? args : args?.id;
        return id === state.projectId ? projectRow(state.projectId, PROJECT_NAME) : null;
      }
      case 'task:list':
        return longProjectRows(state.projectId).tasks;
      case 'risk:list':
        return longProjectRows(state.projectId).risks;
      case 'rfi:list':
        return longProjectRows(state.projectId).rfis;
      case 'co:list':
        return longProjectRows(state.projectId).changeOrders;
      case 'deliverable_list':
        return longProjectRows(state.projectId).deliverables;
      case 'coordinationMilestone:list':
        return longProjectRows(state.projectId).milestones;
      case 'coordinationInterface:list':
      case 'entity_link_list':
      case 'scheduled_intent_list':
      case 'communication_list':
      case 'agent_approval_list':
      case 'ingestJob:list':
      case 'coordination_readiness_list':
        return [];
      case 'meetingMinutes:list':
        return state.meetings;
      case 'settings:get':
        return { aiProvider: 'ollama', cloudProvider: 'openrouter' };
      case 'ai:llamacppHealth':
        return { healthy: true, backend: 'llamacpp' };
      case 'appState:get': {
        const key = String(args?.key ?? '');
        return state.appState[key] ?? null;
      }
      case 'appState:set': {
        state.appState[String(args?.key ?? '')] = String(args?.value ?? '');
        return true;
      }
      default:
        return null;
    }
  })
);

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke, listen: async () => () => {} },
}));

vi.mock('../lib/cloudProviderFactory', () => {
  const service = {
    isConfigured: () => state.cloudConfigured,
    getModel: () => 'p2-cloud-model',
    getProvider: () => 'openrouter',
    getProviderName: () => 'openrouter',
    async *streamChat(messages: any[]) {
      state.cloudStreams += 1;
      state.cloudMessages.push(messages.map((m) => ({ ...m })));
      yield state.cloudAnswer;
    },
    async chat(messages: any[]) {
      state.cloudStreams += 1;
      state.cloudMessages.push(messages.map((m) => ({ ...m })));
      return { response: state.cloudAnswer, content: state.cloudAnswer, model: 'p2-cloud-model' };
    },
  };
  return {
    getCloudService: () => service,
    getCloudServiceWithFallback: () => service,
    createCloudServiceFor: () => service,
    initCloudServicesFromDB: vi.fn(async () => undefined),
    setCachedCloudProvider: vi.fn(),
  };
});

vi.mock('../lib/ollamaService', () => ({
  ollamaService: {
    checkHealth: vi.fn(async () => ({ healthy: true, availableModels: [] })),
    warmupEssentialModel: vi.fn(async () => undefined),
    async *streamChatResponse(messages: any[]) {
      state.localStreams += 1;
      state.localMessages.push(messages.map((m) => ({ ...m })));
      yield state.localAnswer;
    },
    executeChatRequest: vi.fn(async () => ({
      content: 'ANSWER',
      agentName: 'Ollama',
      toolCalls: [],
      metadata: {},
    })),
  },
}));

import { agentController } from '../lib/agentController';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import {
  buildCloudDispatchRequest,
  clearCloudConsent,
  openCloudConsent,
  resolvePendingCloudConsent,
} from '../lib/cloudConsent';
import { __resetProjectReviewCacheForTests } from '../lib/projectIntelligence';

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
const row = (storageId: string) => state.rows.get(storageId);
const storedMessages = (storageId: string) => row(storageId)?.messages ?? [];
const storedContent = (storageId: string) => storedMessages(storageId).map((m: any) => String(m.content));

/** One real turn through the REAL controller. */
async function turn(
  text: string,
  opts: {
    conversationId?: string;
    projectId?: string;
    conversationProjectId?: string | null;
    signal?: AbortSignal;
  } = {}
) {
  const conversationId = opts.conversationId ?? CONV;
  const chunks: any[] = [];
  for await (const chunk of agentController.processMessageStream(text, {
    userMessage: text,
    conversationId,
    ...(opts.signal ? { signal: opts.signal } : {}),
    cloudConsentSurface: 'interactive',
    ...(opts.projectId ? { projectId: opts.projectId } : {}),
    ...(opts.conversationProjectId !== undefined
      ? { conversationProjectId: opts.conversationProjectId }
      : {}),
  } as any)) {
    chunks.push(chunk);
  }
  return chunks.find((c) => typeof c === 'object' && c && typeof c.content === 'string');
}

const portfolioTurn = (text: string, signal?: AbortSignal) =>
  turn(text, { projectId: undefined, conversationProjectId: null, signal });
const projectTurn = (text: string, projectId: string, signal?: AbortSignal) =>
  turn(text, { projectId, conversationProjectId: projectId, signal });

function seedMeetings() {
  state.meetings = [
    {
      id: MEETING,
      projectId: A,
      title: 'Project Alpha kickoff',
      date: '2026-11-05',
      summary: 'kickoff',
      data: {
        items: [
          {
            id: 'i-1',
            itemNo: '1',
            content: 'Tryggja brunahólfun í kjallara',
            actionBy: 'Anna Jónsdóttir',
            dateRequired: '',
          },
        ],
      },
    },
  ];
}

beforeEach(() => {
  state.rows.clear();
  state.appState = {};
  state.failSave = false;
  state.cloudConfigured = false;
  state.cloudStreams = 0;
  state.localStreams = 0;
  state.localMessages = [];
  state.cloudMessages = [];
  state.localAnswer = 'ANSWER';
  state.cloudAnswer = 'CLOUD ANSWER';
  state.projectId = A;
  seedMeetings();
  try {
    localStorage.clear();
  } catch {
    /* non-browser test environment */
  }
  clearCloudConsent();
  __resetProjectReviewCacheForTests();
  useAiSettingsStore.getState().updateSettings({
    aiProvider: 'ollama',
    cloudProvider: 'openrouter',
  });
});

/** The deterministic briefing request that produced the reported 6,313-char answer. */
const BRIEFING_REQUEST = `Give me a complete briefing on ${PROJECT_NAME}. What has happened recently, what is still open, what requires attention, and what should I do next?`;

describe('1–3. a completed deterministic answer is stored in full and restored identically', () => {
  it('visible, persisted and reloaded text are one string, over 6,000 characters', async () => {
    const response = await projectTurn(BRIEFING_REQUEST, A);
    expect(response).toBeTruthy();
    expect(response.content.length).toBeGreaterThan(6_000);

    const stored = storedMessages(ALPHA_ROW);
    const assistant = stored[stored.length - 1];
    expect(assistant.role).toBe('assistant');

    // 2. Persisted === displayed, byte for byte (the pre-fix value was 2,001).
    expect(assistant.content).toBe(response.content);
    expect(assistant.content.length).toBe(response.content.length);
    expect(sha256(assistant.content)).toBe(sha256(response.content));
    expect(assistant.content.endsWith('…')).toBe(false);

    const messageId = assistant.messageId;
    expect(typeof messageId).toBe('string');
    expect(response.metadata?.turnMessageIds?.assistantMessageId).toBe(messageId);

    // 3. A reload (fresh read of the durable row) returns the same text and id.
    const reloaded = await agentController.getContext(CONV, A, A);
    const reloadedAssistant = reloaded.history.filter((m) => m.role === 'assistant').at(-1)!;
    expect(reloadedAssistant.messageId).toBe(messageId);
    expect(reloadedAssistant.content).toBe(response.content);
    expect(sha256(reloadedAssistant.content)).toBe(sha256(response.content));

    // The deterministic turn issued NO provider request.
    expect(state.localStreams).toBe(0);
    expect(state.cloudStreams).toBe(0);
  });

  it('a later turn does not shorten the earlier answer', async () => {
    const first = await projectTurn(BRIEFING_REQUEST, A);
    const before = storedMessages(ALPHA_ROW);
    const assistant = before[before.length - 1];
    const beforeId = assistant.messageId;
    const beforeHash = sha256(String(assistant.content));

    await projectTurn(BRIEFING_REQUEST, A);

    const after = storedMessages(ALPHA_ROW);
    const stillThere = after.find((m: any) => m.messageId === beforeId);
    expect(stillThere).toBeTruthy();
    expect(stillThere.content).toBe(first.content);
    expect(sha256(String(stillThere.content))).toBe(beforeHash);
    expect(after.length).toBe(before.length + 2);
  });
});

describe('4–5. the model prompt stays bounded while storage does not', () => {
  it('a later model turn receives only the bounded projection of a long answer', async () => {
    // Produce a long assistant answer through the LOCAL seam.
    state.localAnswer = LONG_MODEL_ANSWER;
    const first = await portfolioTurn('Summarise the project.');
    expect(first.content.length).toBeGreaterThan(3_000);
    const firstStored = storedMessages(PORTFOLIO_ROW).at(-1);
    expect(firstStored.content).toBe(first.content);
    const firstId = firstStored.messageId;

    // The next turn's provider prompt must not carry the whole answer.
    const before = state.localMessages.length;
    state.localAnswer = 'Short follow-up answer.';
    await portfolioTurn('And what should I do next?');
    expect(state.localMessages.length).toBe(before + 1);
    const prompt = state.localMessages.at(-1)!;
    const replayed = prompt.filter((m) => m.role === 'assistant').map((m) => String(m.content));
    const long = replayed.find((content) => content.includes('Langt atriði 1'));
    expect(long).toBeTruthy();
    // Local projection bound: exactly 1,200 chars + the ellipsis.
    expect(long!.length).toBeLessThanOrEqual(1_201);
    expect(long!.endsWith('…')).toBe(true);
    expect(first.content.startsWith(long!.slice(0, 1_200))).toBe(true);

    // Storage still holds the complete answer.
    const stillStored = storedMessages(PORTFOLIO_ROW).find((m: any) => m.messageId === firstId);
    expect(stillStored.content).toBe(first.content);
  }, 20_000);
});

describe('5b. a stored answer is never rewritten by the read path', () => {
  it('markdown sections longer than the document-blob heuristic survive a reload', async () => {
    // The document-context cleaner is for USER messages (where doc blobs are
    // injected). Applied to an answer, its `## Section` + 500-char rule replaced
    // a real section with `[Content:Nchars]` on every reload. This drives the
    // real proactive-answer persistence path, which stores prose verbatim.
    const answer = [
      '## Samantekt',
      'Þessi kafli er hluti af svarinu sem notandinn las og á að koma óbreyttur til baka. '.repeat(12),
      '## Næstu skref',
      'Ljúka steypuvinnu og staðfesta brunahólfun. '.repeat(10),
    ].join('\n\n');

    await agentController.recordAssistantNotice(answer, {
      conversationId: CONV,
      projectId: undefined,
      agentName: 'Atlas',
    });
    expect(storedMessages(PORTFOLIO_ROW).at(-1)!.content).toBe(answer);

    const reloaded = await agentController.getContext(CONV, undefined, null);
    const assistant = reloaded.history.filter((m) => m.role === 'assistant').at(-1)!;
    expect(assistant.content).toBe(answer);
    expect(assistant.content).not.toContain('[Content:');
  });
});

describe('6. local and cloud replies through the existing seams', () => {  it('a long LOCAL reply is persisted whole', async () => {
    state.localAnswer = LONG_MODEL_ANSWER;
    const response = await portfolioTurn('Summarise the project.');
    expect(state.localStreams).toBe(1);
    const assistant = storedMessages(PORTFOLIO_ROW).at(-1);
    expect(assistant.content).toBe(response.content);
    expect(assistant.content.length).toBeGreaterThan(3_000);
  }, 20_000);

  it('a long CLOUD reply is persisted whole and projected at the cloud bound', async () => {
    state.cloudConfigured = true;
    useAiSettingsStore.getState().updateSettings({ aiProvider: 'openrouter', cloudProvider: 'openrouter' });
    state.cloudAnswer = LONG_MODEL_ANSWER;

    const cid = 'p2-cloud-conversation';
    const request = buildCloudDispatchRequest({
      provider: 'openrouter',
      cloudProvider: 'openrouter',
      cloudModel: 'p2-cloud-model',
      conversationId: cid,
      projectId: null,
      trigger: 'cloud_route',
      surface: 'interactive',
      content: 'Summarise the project.',
      payload: [{ role: 'user', content: 'Summarise the project.' }],
    });
    const { pending } = openCloudConsent(request);
    if (pending) resolvePendingCloudConsent(cid, 'conversation');

    const response = await turn('Summarise the project.', {
      conversationId: cid,
      conversationProjectId: null,
    });
    expect(state.cloudStreams).toBe(1);
    const assistant = state.rows.get(cid).messages.at(-1);
    expect(assistant.content).toBe(response.content);
    expect(assistant.content.length).toBeGreaterThan(3_000);

    // The next cloud turn's prompt carries at most the 2,000-char projection.
    state.cloudAnswer = 'Short cloud follow-up.';
    await turn('And what should I do next?', {
      conversationId: cid,
      conversationProjectId: null,
    });
    const prompt = state.cloudMessages.at(-1)!;
    const replayed = prompt.filter((m: any) => m.role === 'assistant').map((m: any) => String(m.content));
    const long = replayed.find((content: string) => content.includes('Langt atriði 1'));
    expect(long).toBeTruthy();
    expect(long!.length).toBeLessThanOrEqual(2_001);
    expect(long!.endsWith('…')).toBe(true);
  }, 30_000);
});

describe('7. portfolio / Alpha / Bravo histories do not mix', () => {
  it('each conversation keeps only its own complete turn', async () => {
    const alpha = await projectTurn(BRIEFING_REQUEST, A);
    const alphaId = storedMessages(ALPHA_ROW).at(-1).messageId;
    const alphaIds = storedMessages(ALPHA_ROW).map((m: any) => m.messageId);

    state.projectId = B;
    const bravo = await projectTurn(`Give me a complete briefing on ${PROJECT_NAME}.`, B);
    const bravoIds = storedMessages(BRAVO_ROW).map((m: any) => m.messageId);

    for (const id of bravoIds) expect(alphaIds).not.toContain(id);
    expect(storedMessages(ALPHA_ROW).map((m: any) => m.messageId)).toEqual(alphaIds);
    expect(storedMessages(ALPHA_ROW).at(-1).messageId).toBe(alphaId);
    expect(storedMessages(ALPHA_ROW).at(-1).content).toBe(alpha.content);
    expect(storedMessages(BRAVO_ROW).at(-1).content).toBe(bravo.content);
    expect(row(PORTFOLIO_ROW)).toBeUndefined();
  }, 20_000);
});

describe('8. handoff metadata and turn identity survive the durable write', () => {
  it('the deterministic handoff stores its prose, metadata and message id', async () => {
    const response = await portfolioTurn(
      'Review the latest meeting minutes for Project Alpha and show me the task proposals.'
    );
    expect(response?.metadata?.meetingReview).toBe(true);
    expect(response?.metadata?.notApplied).toBe(true);

    const assistant = storedMessages(PORTFOLIO_ROW).at(-1);
    expect(assistant.content).toBe(response.content);
    expect(assistant.content).toContain('MEETING SELECTED FOR REVIEW');
    expect(assistant.metadata?.meetingReview).toBe(true);
    expect(assistant.metadata?.notApplied).toBe(true);
    expect(assistant.messageId).toBe(response.metadata?.turnMessageIds?.assistantMessageId);

    const reloaded = await agentController.getContext(CONV, undefined, null);
    const restored = reloaded.history.filter((m) => m.role === 'assistant').at(-1)!;
    expect(restored.messageId).toBe(assistant.messageId);
    expect(restored.content).toBe(assistant.content);
    expect(restored.metadata?.meetingReview).toBe(true);
  }, 20_000);

  it('the read-only tool result that produced the answer survives with it', async () => {
    const response = await projectTurn(BRIEFING_REQUEST, A);
    const assistant = storedMessages(ALPHA_ROW).at(-1);
    // Presentation metadata used to expand a listing after reload — not the
    // model context — keeps the full deterministic result.
    expect(assistant.toolCalls?.[0]?.name).toBe('get_project_overview');
    expect(String(assistant.toolCalls?.[0]?.resultContent ?? '')).toBe(response.content);
  }, 20_000);
});

describe('9–11. Clear, failed Clear and truthful non-answers are unchanged', () => {
  it('an explicit Clear leaves the durable row empty', async () => {
    await projectTurn(BRIEFING_REQUEST, A);
    expect(storedMessages(ALPHA_ROW).length).toBe(2);

    await agentController.clearContext(CONV, A);
    expect(storedMessages(ALPHA_ROW)).toEqual([]);
    expect((await agentController.getContext(CONV, A, A)).history).toEqual([]);
  }, 20_000);

  it('a failed Clear keeps the full transcript instead of destroying it', async () => {
    const response = await projectTurn(BRIEFING_REQUEST, A);
    const before = storedMessages(ALPHA_ROW).map((m: any) => ({ id: m.messageId, content: m.content }));
    state.failSave = true;

    await expect(agentController.clearContext(CONV, A)).rejects.toThrow(/could not be cleared/i);

    const after = storedMessages(ALPHA_ROW).map((m: any) => ({ id: m.messageId, content: m.content }));
    expect(after).toEqual(before);
    expect(after.at(-1)!.content).toBe(response.content);
  }, 20_000);

  it('an empty local answer persists the truthful notice, never a blank assistant turn', async () => {
    state.localAnswer = '';
    const response = await portfolioTurn('Anything?');
    const stored = storedMessages(PORTFOLIO_ROW);
    const assistant = stored.filter((m: any) => m.role === 'assistant');
    expect(assistant).toHaveLength(1);
    expect(assistant[0].content.trim().length).toBeGreaterThan(0);
    expect(assistant[0].content).toBe(response.content);
  }, 20_000);

  it('a cancelled turn writes no assistant answer', async () => {
    const controller = new AbortController();
    controller.abort();
    await portfolioTurn('Anything?', controller.signal);
    const assistant = storedMessages(PORTFOLIO_ROW).filter((m: any) => m.role === 'assistant');
    expect(assistant).toHaveLength(0);
  });
});

describe('LIMITATION — the existing total-history cap still evicts whole old messages', () => {
  it('the 200-message cap drops the oldest message (existing policy, not the P2 contract)', async () => {
    // Written through the REAL append path, so this is the production rule.
    const entries = Array.from({ length: 201 }, (_, i) => ({
      role: 'user' as const,
      kind: 'user' as const,
      content: `m${i}`,
      messageId: `msg_cap_${i}`,
      projectId: undefined,
    }));
    await (agentController as any).appendTurnEntries(
      { conversationId: CONV, projectId: undefined },
      entries,
      undefined
    );

    const stored = storedMessages(PORTFOLIO_ROW);
    expect(stored).toHaveLength(200);
    // The oldest message is gone; every completed answer up to the cap is whole.
    expect(stored[0].messageId).toBe('msg_cap_1');
    expect(storedContent(PORTFOLIO_ROW)[0]).toBe('m1');
  });
});
