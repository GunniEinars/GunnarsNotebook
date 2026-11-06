/**
 * B2 reliability closeout — the deterministic overview through the REAL
 * controller and the REAL executor.
 *
 * The independent verification's HIGH finding was a tool-routing failure: the
 * local 4B did not choose `get_project_overview` for an ordinary status
 * question. These tests drive the actual `processMessageStream` path with the
 * configured provider set to CLOUD, so a missing deterministic route would take
 * the model route and call the cloud stream. They prove the sequence instead:
 *
 *     trusted turn → classifier → strict project preflight → ONE executor call
 *     → deterministic answer → persist → completed review mark
 *
 * and that a cancelled turn executes and marks nothing.
 *
 * The final remediation adds the MODEL-DRIVEN half (F1): a model that calls
 * `get_project_overview` and then writes contradictory prose must have its prose
 * replaced by the canonical deterministic answer — while a turn that also ran
 * another tool, a failed/partial read, or an applied mutation keeps its composed
 * answer. It also proves the three previously misrouted requests are left to the
 * model (F2).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const PROJECT_ID = 'aaaaaaaa-1111-4111-8111-111111111111';
const PROJECT = {
  id: PROJECT_ID,
  name: 'Alpha B2 Native',
  projectNr: 'A-2026',
  status: 'active',
  lifecycle: 'active',
  start_date: null,
  end_date: null,
  budget: null,
  metadata: {},
  createdAt: 1_000,
  updatedAt: 2_000,
};

const state = vi.hoisted(() => {
  const DAY = 86_400_000;
  return {
    DAY,
    projectId: 'aaaaaaaa-1111-4111-8111-111111111111',
    appState: {} as Record<string, string>,
    appStateWrites: [] as Array<{ key: string; value: string }>,
    saveConversations: [] as any[],
    cloudStreams: 0,
    localStreams: 0,
    localChatRequests: 0,
    cloudReplies: [] as string[],
    commands: [] as string[],
    notes: [] as any[],
    failTasks: false,
    failRisks: false,
    cloudConfigured: true,
    cloudFail: false,
    localStreamMode: 'normal' as 'normal' | 'ttf' | 'error' | 'empty',
    failCommunications: false,
  };
});

/** One project commitment and one recorded communication for briefing mode. */
function syntheticBriefingRows(projectId: string) {
  const DAY = state.DAY;
  const now = Date.now();
  return {
    commitments: [
      {
        id: 'intent-briefing-1',
        projectId,
        kind: 'followup',
        title: 'Chase the lift-pit answer',
        detail: '',
        fireAt: now + 2 * DAY,
        conditionType: 'task_open',
        conditionTargetId: 'task-steypa',
        action: 'notify',
        actionPayload: '',
        status: 'pending',
        firedAt: null,
        resultSummary: '',
        createdAt: now - 2 * DAY,
        updatedAt: now - 2 * DAY,
        commitmentKind: 'deferred',
        recurrenceRule: null,
        triggerKind: 'schedule',
        eventType: '',
        eventFilter: '',
        missionKind: '',
        missionStatus: '',
        missionObjective: '',
        missionTargetType: '',
        missionTargetId: '',
        missionDeadlineAt: null,
        missionLastStatus: '',
        missionLastImpact: '',
        missionMonitorImpact: false,
      },
    ],
    communications: [
      {
        id: 'comm-briefing-1',
        provider: 'outlook',
        account: '',
        externalId: 'ext-briefing-1',
        threadId: 'thread-briefing-1',
        kind: 'email',
        subject: 'Lift pit clarification',
        bodyText: 'BODY MUST NOT BE RENDERED',
        timestamp: now - DAY,
        endTimestamp: null,
        senderName: 'Anna Jónsdóttir',
        senderEmail: 'anna@example.invalid',
        participants: '[]',
        projectId,
        associationState: 'trusted',
        associationEvidence: 'name',
        associationSource: 'name',
        associationCandidates: '[]',
        analysisState: 'analyzed',
        analysisVersion: '1',
        analysisJson: '{"summary":"x"}',
        analysisError: '',
        analysisAttempts: 1,
        analysisAt: now - 12 * 60 * 60 * 1000,
        dismissed: false,
        rawMetadata: '{}',
        createdAt: now - DAY,
        updatedAt: now - DAY,
      },
    ],
    sync: {
      lastInboxSyncAt: now - 30 * 60 * 1000,
      lastCalendarSyncAt: 0,
      lastInboxScanned: 20,
      lastCalendarScanned: 0,
      inboxCatchUp: null,
      lastCatchUpIncomplete: null,
      lastInboxAttemptAt: now - 30 * 60 * 1000,
      lastInboxOk: true,
      lastInboxReason: '',
      lastCalendarAttemptAt: 0,
      lastCalendarOk: false,
      lastCalendarReason: '',
    },
  };
}

/** Synthetic rows: a named task with an owner, a risk with an owner, an overdue meeting action. */
function syntheticRows(projectId: string) {
  const DAY = state.DAY;
  const now = Date.now();
  return {
    tasks: [
      {
        id: 'task-steypa',
        projectId,
        title: 'Steypuvinna kjallara',
        status: 'todo',
        priority: 'critical',
        assignee: 'Anna Jónsdóttir',
        dueDate: now - 5 * DAY,
        tags: ['phase:Framkvæmdir'],
        dependencies: [],
        createdAt: now - 20 * DAY,
        updatedAt: now - 1 * DAY,
      },
    ],
    risks: [
      {
        id: 'risk-stal',
        projectId,
        title: 'Seinkun á stáli',
        status: 'open',
        likelihood: 4,
        impact: 5,
        riskScore: 20,
        owner: 'Björn',
        dueDate: now - 1 * DAY,
        createdAt: now - 20 * DAY,
        updatedAt: now - 1 * DAY,
      },
    ],
    meetingMinutes: [
      {
        id: 'mm-1',
        projectId,
        title: 'Samræmingarfundur',
        meetingDate: new Date(now - 5 * DAY).toISOString().slice(0, 10),
        data: {
          items: [
            {
              id: 'mm-1-i1',
              itemNo: '1',
              topic: 'Steypa',
              content: 'Senda teikningar.',
              actionBy: 'Anna Jónsdóttir',
              dateRequired: new Date(now - 2 * DAY).toISOString().slice(0, 10),
            },
          ],
        },
        createdAt: now - 5 * DAY,
        updatedAt: now - 5 * DAY,
      },
    ],
  };
}

const invoke = vi.hoisted(() =>
  vi.fn(async (command: string, args?: any) => {
    state.commands.push(command);
    switch (command) {
      case 'project:list':
        return [{ ...PROJECT, id: state.projectId }];
      case 'project:get':
        return args === state.projectId || args?.id === state.projectId
          ? { ...PROJECT, id: state.projectId }
          : null;
      case 'task:list': {
        if (state.failTasks) throw new Error('tasks unavailable in this test');
        const rows = syntheticRows(state.projectId);
        return rows.tasks;
      }
      case 'risk:list': {
        if (state.failRisks) throw new Error('risks unavailable in this test');
        const rows = syntheticRows(state.projectId);
        return rows.risks;
      }
      case 'meetingMinutes:list': {
        const rows = syntheticRows(state.projectId);
        return rows.meetingMinutes;
      }
      case 'task:create': {
        const data = args?.data ?? args?.task ?? args ?? {};
        return {
          id: 'task-new',
          projectId: state.projectId,
          title: data.title ?? 'Untitled',
          status: data.status ?? 'todo',
          priority: data.priority ?? 'medium',
          assignee: data.assignee ?? '',
          dueDate: data.dueDate ?? null,
          tags: [],
          dependencies: [],
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
      }
      case 'deliverable_list':
      case 'rfi:list':
      case 'co:list':
      case 'coordinationMilestone:list':
      case 'coordinationInterface:list':
      case 'entity_link_list':
      case 'note_list':
        return [];
      case 'note:list':
        return state.notes.filter(
          (note: any) => !args?.projectId || note.projectId === args.projectId
        );
      case 'scheduled_intent_list':
        return syntheticBriefingRows(state.projectId).commitments;
      case 'communication_list': {
        if (state.failCommunications) throw new Error('communications unavailable in this test');
        return syntheticBriefingRows(state.projectId).communications;
      }
      case 'appState:get': {
        const key = String(args?.key ?? '');
        return state.appState[key] ?? null;
      }
      case 'appState:set': {
        const key = String(args?.key ?? '');
        const value = String(args?.value ?? '');
        state.appState[key] = value;
        state.appStateWrites.push({ key, value });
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
      if (state.localStreamMode === 'ttf') {
        yield '__TTF_EXCEEDED__';
        return;
      }
      if (state.localStreamMode === 'error') {
        yield 'response timed out';
        return;
      }
      if (state.localStreamMode === 'empty') {
        return;
      }
      yield 'LOCAL MODEL WAS CALLED';
    },
  },
}));

vi.mock('../lib/cloudProviderFactory', () => {
  const service = {
    isConfigured: () => state.cloudConfigured,
    getModel: () => 'synthetic-cloud-model',
    getProvider: () => 'openrouter',
    getProviderName: () => 'openrouter',
    async *streamChat() {
      state.cloudStreams++;
      if (state.cloudFail) throw new Error('synthetic cloud outage');
      yield state.cloudReplies.shift() ?? 'CLOUD MODEL WAS CALLED';
    },
    async chat() {
      state.cloudStreams++;
      const reply = state.cloudReplies.shift() ?? 'CLOUD MODEL WAS CALLED';
      // The production cloud contract is `{ response, model }`; `content` is
      // included as well so both the streaming and non-streaming call shapes in
      // the controller read the same synthetic answer.
      return { response: reply, content: reply, model: 'synthetic-cloud-model' };
    },
  };
  return {
    getCloudServiceWithFallback: () => service,
    getCloudService: () => service,
    createCloudServiceFor: () => service,
    setCachedCloudProvider: vi.fn(),
    initCloudServicesFromDB: vi.fn(async () => undefined),
  };
});

import { agentController } from '../lib/agentController';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import { useAtlasContextStore } from '../store/useAtlasContextStore';
import { ragService } from '../lib/ragService';
import { __resetProjectReviewCacheForTests } from '../lib/projectIntelligence';
import { recordTtfMeasurement } from '../lib/ttfEma';
import {
  CONVERSATION_GRANT_TTL_MS,
  __setCloudConsentClockForTests,
  buildCloudDispatchRequest,
  clearCloudConsent,
  getPendingCloudConsent,
  openCloudConsent,
  resolvePendingCloudConsent,
  revokeCloudConsent,
} from '../lib/cloudConsent';

/** Hybrid keeps a short turn local only when it has fast measured TTF samples. */
function seedFastLocalLatency(): void {
  for (let i = 0; i < 3; i++) recordTtfMeasurement(1_000);
}

async function run(
  message: string,
  signal?: AbortSignal,
  conversationId?: string,
  options: { seedConsent?: boolean; interactive?: boolean } = {}
): Promise<any[]> {
  const chunks: any[] = [];
  const cid = conversationId ?? `overview-controller-${Math.random()}`;
  // These tests are about routing/persistence, not consent. Seed the explicit
  // broad grant the UI would have produced for this conversation so the cloud
  // leg is authorized. The consent policy itself is proved in cloudConsent and
  // hybridConsent.
  if (options.seedConsent !== false) {
    const req = buildCloudDispatchRequest({
      provider: useAiSettingsStore.getState().aiProvider,
      cloudProvider: 'openrouter',
      cloudModel: 'synthetic-cloud-model',
      conversationId: cid,
      projectId: state.projectId,
      trigger: 'cloud_route',
      surface: 'interactive',
      content: message,
      payload: [{ role: 'user', content: message }],
    });
    const { pending } = openCloudConsent(req);
    if (pending) resolvePendingCloudConsent(cid, 'conversation');
  }
  const stream = agentController.processMessageStream(message, {
    userMessage: message,
    conversationId: cid,
    projectId: state.projectId,
    signal,
    cloudConsentSurface: options.interactive === false ? 'headless' : 'interactive',
  });
  for await (const chunk of stream) chunks.push(chunk);
  return chunks;
}

let projectSeq = 0;

beforeEach(() => {
  state.projectId = `aaaaaaaa-1111-4111-8111-${String(++projectSeq).padStart(12, '0')}`;
  clearCloudConsent();
  __setCloudConsentClockForTests(null);
  __resetProjectReviewCacheForTests();
  state.appState = {};
  state.appStateWrites = [];
  state.saveConversations = [];
  state.cloudStreams = 0;
  state.localStreams = 0;
  state.localChatRequests = 0;
  state.cloudReplies = [];
  state.commands = [];
  state.notes = [];
  state.failTasks = false;
  state.failRisks = false;
  state.failCommunications = false;
  state.cloudConfigured = true;
  state.cloudFail = false;
  state.localStreamMode = 'normal';
  try {
    localStorage.clear();
  } catch {
    /* non-browser test environment */
  }
  useAtlasContextStore.getState().setSurfaceProject(null);
  invoke.mockClear();
  // The provider is CLOUD on purpose: a missing deterministic route would take
  // the model path and we would see a cloud/local call.
  useAiSettingsStore.getState().updateSettings({
    aiProvider: 'openrouter',
    cloudProvider: 'openrouter',
  });
});

describe('deterministic project-overview turn', () => {
  it('executes get_project_overview with no model call and no cloud fallback', async () => {
    const chunks = await run('Hvað er staðan á verkefninu Alpha B2 Native?');
    const final = chunks.find((c) => typeof c === 'object' && c && c.content);
    expect(final).toBeTruthy();
    // An Icelandic request gets the deterministic answer in Icelandic (P1-B);
    // the facts, ids and counts are unchanged.
    expect(final.content).toContain('STAÐREYNDIR — úr verkefnaskrám');
    expect(final.content).toContain('STAÐREYNDIR — FJÖLDI ÚR VERKEFNASSKRÁM');
    expect(final.content).toContain('FORGANGSRÖÐUN — ákvörðuð útreikningi');
    expect(final.content).toContain('ÓÞEKKT — upplýsingar sem vantar eða eru óstaðfestar');
    expect(final.content).toContain('TILLÖGUR — tillögur gervigreindar');
    expect(final.toolCalls?.[0]?.name).toBe('get_project_overview');
    expect(final.metadata?.deterministic).toBe(true);
    expect(final.metadata?.projectOverview).toBe(true);
    expect(final.metadata?.projectId).toBe(state.projectId);

    // The route bypassed inference entirely, on a cloud-configured provider.
    expect(state.cloudStreams).toBe(0);
    expect(state.localStreams).toBe(0);
    expect(state.localChatRequests).toBe(0);
    // The required reads were issued for the resolved project.
    expect(state.commands).toContain('task:list');
    expect(state.commands).toContain('deliverable_list');
    expect(state.commands).toContain('risk:list');
  });

  it('persists the turn BEFORE advancing the completed review mark', async () => {
    await run('Hvað er staðan á verkefninu Alpha B2 Native?');

    const saveIndex = state.commands.indexOf('ai:saveConversation');
    const markIndex = state.commands.indexOf('appState:set');
    expect(saveIndex).toBeGreaterThanOrEqual(0);
    expect(markIndex).toBeGreaterThanOrEqual(0);
    expect(saveIndex).toBeLessThan(markIndex);

    const markWrite = state.appStateWrites.find(
      (w) => w.key === 'project_overview_review_state'
    );
    expect(markWrite).toBeTruthy();
    const parsed = JSON.parse(markWrite!.value);
    expect(parsed.projects[state.projectId]).toBeTruthy();
    expect(typeof parsed.projects[state.projectId].at).toBe('number');
    expect(typeof parsed.projects[state.projectId].id).toBe('string');
  });

  it('does not call the model for an English status question either', async () => {
    const chunks = await run('What should I prioritize next?');
    const final = chunks.find((c) => typeof c === 'object' && c && c.content);
    expect(final.content).toContain('FACTS — from project records');
    expect(state.cloudStreams).toBe(0);
    expect(state.localStreams).toBe(0);
  });

});

describe('deterministic project BRIEFING turn', () => {
  function seedSuccessfulMailbox(): void {
    const briefing = syntheticBriefingRows(state.projectId);
    state.appState.communication_sync_state = JSON.stringify(briefing.sync);
  }

  it('executes a briefing with no model call, correct metadata, and persists first', async () => {
    seedSuccessfulMailbox();
    const chunks = await run(
      'Give me a complete briefing on Alpha B2 Native. What has happened recently, what is still open, what requires attention, and what should I do next?'
    );
    const final = chunks.find((c) => typeof c === 'object' && c && c.content);
    expect(final).toBeTruthy();

    expect(final.content).toContain('COMMITMENTS — RECORDED RESPONSIBILITIES');
    expect(final.content).toContain('RECENT CORRESPONDENCE — RECORDED FACTS');
    expect(final.content).toContain('Chase the lift-pit answer');
    expect(final.content).toContain('Lift pit clarification');
    expect(final.content).toContain('the read succeeded');
    expect(final.content).toContain('Tasks: 1 task — 1 open, 0 done');
    expect(final.content).toContain('1 overdue');
    expect(final.content).toContain('Meeting minutes: 1 record');
    expect(final.content).toContain('PRIORITIES — deterministic calculation');
    expect(final.content).not.toContain('BODY MUST NOT BE RENDERED');

    expect(final.toolCalls?.[0]?.name).toBe('get_project_overview');
    expect(final.toolCalls?.[0]?.args).toEqual({ mode: 'briefing' });
    expect(final.metadata?.deterministic).toBe(true);
    expect(final.metadata?.projectOverview).toBe(true);
    expect(final.metadata?.overviewMode).toBe('briefing');
    expect(final.metadata?.briefing).toBe(true);
    expect(final.metadata?.projectId).toBe(state.projectId);

    // The deterministic route bypassed inference on a cloud-configured provider.
    expect(state.cloudStreams).toBe(0);
    expect(state.localStreams).toBe(0);
    expect(state.localChatRequests).toBe(0);

    // No project write command was reached.
    expect(state.commands).not.toContain('task:create');
    expect(state.commands).not.toContain('scheduled_intent_create');
    expect(state.commands).not.toContain('communication_upsert');

    // Persist BEFORE advancing the completed review baseline.
    const saveIndex = state.commands.indexOf('ai:saveConversation');
    const markIndex = state.commands.indexOf('appState:set');
    expect(saveIndex).toBeGreaterThanOrEqual(0);
    expect(markIndex).toBeGreaterThanOrEqual(0);
    expect(saveIndex).toBeLessThan(markIndex);
    expect(state.saveConversations.length).toBeGreaterThan(0);

    const markWrite = state.appStateWrites.find(
      (w) => w.key === 'project_overview_review_state'
    );
    expect(markWrite).toBeTruthy();
    const parsed = JSON.parse(markWrite!.value);
    expect(parsed.projects[state.projectId]).toBeTruthy();
  });

  it('answers an Icelandic briefing request the same deterministic way', async () => {
    seedSuccessfulMailbox();
    const chunks = await run('Gefðu mér heildstæða samantekt á verkefni Alpha B2 Native');
    const final = chunks.find((c) => typeof c === 'object' && c && c.content);

    expect(final.content).toContain('SKULDBINDINGAR — SKRÁÐAR ÁBYRGÐIR');
    expect(final.content).toContain('NÝLEG SAMSKIPTI — SKRÁÐAR STAÐREYNDIR');
    expect(final.metadata?.overviewMode).toBe('briefing');
    expect(state.cloudStreams).toBe(0);
    expect(state.localStreams).toBe(0);
  });

  it('includes a recorded decision note in a FRESH briefing turn, scoped to the project', async () => {
    seedSuccessfulMailbox();
    state.notes = [
      {
        id: 'note-decision',
        projectId: state.projectId,
        title: 'Ákvörðun: BREEAM Excellent',
        content: 'Notast verður við BREEAM Excellent. Ákvarðanataka: Elín Sigurðardóttir.',
        plainText: 'Notast verður við BREEAM Excellent. Ákvarðanataka: Elín Sigurðardóttir.',
        updatedAt: Date.now(),
      },
      {
        id: 'note-ordinary',
        projectId: state.projectId,
        title: 'Fundargerð 12. ágúst',
        content: 'Almenn fundarnóta, ekki ákvörðun.',
        plainText: 'Almenn fundarnóta, ekki ákvörðun.',
        updatedAt: Date.now() - 1000,
      },
      {
        id: 'note-decoy',
        projectId: 'bbbbbbbb-2222-4222-8222-222222222222',
        title: 'Ákvörðun: DECOY',
        content: 'DECOY PROJECT DECISION',
        plainText: 'DECOY PROJECT DECISION',
        updatedAt: Date.now(),
      },
    ];

    // A brand-new conversation: nothing from the creating turn is supplied.
    const chunks = await run('Give me a complete briefing on Alpha B2 Native');
    const final = chunks.find((c) => typeof c === 'object' && c && c.content);

    expect(final.content).toContain('RECORDED DECISIONS — PROJECT NOTES');
    expect(final.content).toContain('Ákvörðun: BREEAM Excellent');
    expect(final.content).toContain('Elín Sigurðardóttir');
    expect(final.content).toContain('[id:note-decision]');
    expect(final.content).toContain('not a formal approval record');
    expect(final.content).toContain('1 other project note(s) are recorded and are NOT presented as decisions');
    expect(final.content).not.toContain('DECOY PROJECT DECISION');

    // No write, no model call: the durable record answered the fresh turn.
    expect(state.cloudStreams).toBe(0);
    expect(state.localStreams).toBe(0);
    expect(state.commands).not.toContain('task:create');
    expect(state.commands).not.toContain('note:create');
  });

  it('a partial briefing does not advance the review mark and says what failed', async () => {
    seedSuccessfulMailbox();
    state.failCommunications = true;
    const chunks = await run('Give me a complete briefing on Alpha B2 Native');
    const final = chunks.find((c) => typeof c === 'object' && c && c.content);

    expect(final.metadata?.partial).toBe(true);
    expect(final.metadata?.reviewMark).toBeUndefined();
    expect(final.content).toContain('could not be read');
    expect(final.content).toContain('NOT an empty register');
    // The answer WAS persisted; only the baseline is withheld.
    expect(state.saveConversations.length).toBeGreaterThan(0);
    expect(
      state.appStateWrites.some((w) => w.key === 'project_overview_review_state')
    ).toBe(false);
    expect(state.cloudStreams).toBe(0);
    expect(state.localStreams).toBe(0);
  });

  it('the existing status request still returns the compact overview', async () => {
    seedSuccessfulMailbox();
    const chunks = await run('Hvað er staðan á verkefninu Alpha B2 Native?');
    const final = chunks.find((c) => typeof c === 'object' && c && c.content);

    expect(final.content).toContain('STAÐREYNDIR — úr verkefnaskrám');
    expect(final.content).not.toContain('SKULDBINDINGAR — SKRÁÐAR ÁBYRGÐIR');
    expect(final.content).not.toContain('NÝLEG SAMSKIPTI — SKRÁÐAR STAÐREYNDIR');
    expect(final.metadata?.overviewMode).toBe('status');
    expect(state.commands).not.toContain('scheduled_intent_list');
    expect(state.commands).not.toContain('communication_list');
  });
});

/**
 * B2 RESIDUAL-01 — RAG on a standalone surface.
 *
 * The retriever was handed the raw route id. On `/tasks`, `/rfis` or `/risks`
 * that id is absent even when the page has a project row open, so retrieval
 * ran portfolio-wide. The controller must pass the SAME validated project it
 * uses for the prompt, consent and tools.
 */
describe('standalone surface — RAG uses the validated project identity', () => {
  it('passes the surface project to the retriever when there is no route project', async () => {
    useAiSettingsStore.getState().updateSettings({
      aiProvider: 'ollama',
      cloudProvider: 'openrouter',
    });
    useAtlasContextStore.getState().setSurfaceProject(state.projectId);
    const detect = vi.spyOn(ragService, 'detectRAGQuery').mockReturnValue(true);
    const query = vi.spyOn(ragService, 'query').mockResolvedValue({ success: false } as any);
    const conversationId = `rag-standalone-${Math.random()}`;

    try {
      const stream = agentController.processMessageStream(
        'Hvað segir útboðsskjalið um steypu?',
        {
          userMessage: 'Hvað segir útboðsskjalið um steypu?',
          conversationId,
          // The standalone page has NO route project; only the surface publishes it.
          projectId: undefined,
          cloudConsentSurface: 'interactive',
        }
      );
      for await (const _chunk of stream) {
        /* drain */
      }
      expect(query).toHaveBeenCalled();
      expect(query.mock.calls[0][0]).toMatchObject({ projectId: state.projectId });
    } finally {
      detect.mockRestore();
      query.mockRestore();
      useAtlasContextStore.getState().setSurfaceProject(null);
    }
  });
});

describe('cancelled turn', () => {
  it('executes nothing and advances no review mark', async () => {
    const controller = new AbortController();
    controller.abort();
    const chunks = await run('Hvað er staðan á verkefninu Alpha B2 Native?', controller.signal);
    // The generator returns without yielding a final response; the surface's
    // Stop notice is the only new message.
    expect(chunks.filter((c) => typeof c === 'object' && c?.content)).toHaveLength(0);
    expect(state.commands).not.toContain('task:list');
    expect(state.commands).not.toContain('project:get');
    expect(state.appStateWrites).toHaveLength(0);
    expect(state.cloudStreams).toBe(0);
    expect(state.localStreams).toBe(0);
  });
});

/**
 * B2 R1 — a TTF/load timeout must be the FINAL, PERSISTED answer.
 *
 * The reviewed implementation reset `fullContent` to '' and only yielded the
 * timeout notice. The stream showed it; the returned `AgentResponse.content`
 * was empty, so ChatInterface's final render replaced the notice with nothing
 * and history stored an empty answer.
 */
describe('R1 — local timeout becomes the final persisted answer', () => {
  async function askLocal(message = 'Hello there, please answer briefly.') {
    useAiSettingsStore.getState().updateSettings({
      aiProvider: 'ollama',
      cloudProvider: 'openrouter',
    });
    return run(message);
  }

  function persistedAssistant(): string {
    const saved = state.saveConversations.at(-1);
    const rows = Array.isArray(saved?.messages) ? saved.messages : [];
    return rows
      .filter((m: any) => m.role === 'assistant')
      .map((m: any) => String(m.content ?? ''))
      .join('\n');
  }

  it('returns and persists a non-empty, actionable notice with no cloud configured', async () => {
    state.cloudConfigured = false;
    state.localStreamMode = 'ttf';

    const chunks = await askLocal();
    const final = finalResponse(chunks);

    expect(final).toBeTruthy();
    expect(final.content).toContain('The local AI model did not respond in time');
    expect(final.content).toContain('asked the local backend to cancel the request');
    expect(final.content).toContain('try again');
    expect(final.content.trim().length).toBeGreaterThan(40);

    // Persisted, not merely yielded.
    expect(persistedAssistant()).toContain(
      'The local AI model did not respond in time'
    );
  });

  it('keeps the notice in the final answer when the cloud fallback fails', async () => {
    useAiSettingsStore.getState().updateSettings({
      aiProvider: 'hybrid',
      cloudProvider: 'openrouter',
    });
    seedFastLocalLatency();
    state.cloudConfigured = true;
    state.cloudFail = true;
    state.localStreamMode = 'ttf';

    const final = finalResponse(await run('Hello there, please answer briefly.'));
    expect(final).toBeTruthy();
    expect(final.content).toContain('did not produce a first token');
    expect(final.content).toContain('Cloud fallback failed');
    expect(final.content.trim().length).toBeGreaterThan(40);
    expect(persistedAssistant()).toContain(
      'Cloud fallback failed'
    );
  });

  it('keeps the notice AND the cloud answer on a successful hybrid fallback', async () => {
    useAiSettingsStore.getState().updateSettings({
      aiProvider: 'hybrid',
      cloudProvider: 'openrouter',
    });
    seedFastLocalLatency();
    state.cloudConfigured = true;
    state.cloudFail = false;
    state.cloudReplies = ['Cloud answer after the timeout.'];
    state.localStreamMode = 'ttf';

    const final = finalResponse(await run('Hello there, please answer briefly.'));
    expect(final.content).toContain('did not produce a first token');
    expect(final.content).toContain('Cloud answer after the timeout.');
  });

  it('offers a content-bound consent prompt and sends nothing until it is resolved', async () => {
    state.cloudConfigured = true;
    state.localStreamMode = 'ttf';
    useAiSettingsStore.getState().updateSettings({
      aiProvider: 'ollama',
      cloudProvider: 'openrouter',
    });
    const cid = `consent-${Math.random()}`;
    let final: any = null;
    const collect = (async () => {
      for await (const chunk of agentController.processMessageStream(
        'Hello there, please answer briefly.',
        {
          userMessage: 'Hello there, please answer briefly.',
          conversationId: cid,
          projectId: state.projectId,
          cloudConsentSurface: 'interactive',
        }
      )) {
        if (typeof chunk === 'object' && chunk?.content) final = chunk;
      }
    })();

    for (let i = 0; i < 300 && !getPendingCloudConsent(cid); i++) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(getPendingCloudConsent(cid)).not.toBeNull();
    // The local request was cancelled, but NOTHING has been sent to cloud.
    expect(state.cloudStreams).toBe(0);

    expect(resolvePendingCloudConsent(cid, 'deny')).toMatchObject({
      resolved: true,
      reason: 'denied',
    });
    await collect;

    expect(final.metadata?.cloudConsent?.outcome).toBe('denied');
    expect(state.cloudStreams).toBe(0);
    expect(final.content).toContain('The local AI model did not respond in time');
    expect(final.content).toContain('Nothing was sent to the cloud model');
    expect(final.content).not.toContain('__CLOUD_CONSENT_REQUIRED__');
    expect(persistedAssistant()).not.toContain('__CLOUD_CONSENT_REQUIRED__');
  });

  it('dispatches the SAME prepared request only after the operator allows it', async () => {
    state.cloudConfigured = true;
    state.localStreamMode = 'ttf';
    state.cloudReplies = ['Cloud answer after the consent prompt.'];
    useAiSettingsStore.getState().updateSettings({
      aiProvider: 'ollama',
      cloudProvider: 'openrouter',
    });
    const cid = `consent-allow-${Math.random()}`;
    let final: any = null;
    const collect = (async () => {
      for await (const chunk of agentController.processMessageStream(
        'Hello there, please answer briefly.',
        {
          userMessage: 'Hello there, please answer briefly.',
          conversationId: cid,
          projectId: state.projectId,
          cloudConsentSurface: 'interactive',
        }
      )) {
        if (typeof chunk === 'object' && chunk?.content) final = chunk;
      }
    })();

    for (let i = 0; i < 300 && !getPendingCloudConsent(cid); i++) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(getPendingCloudConsent(cid)).not.toBeNull();
    expect(state.cloudStreams).toBe(0);
    expect(resolvePendingCloudConsent(cid, 'request')).toMatchObject({
      resolved: true,
      reason: 'granted-request',
    });
    await collect;

    expect(state.cloudStreams).toBe(1);
    expect(final.metadata?.cloudConsent?.outcome).toBe('granted-request');
    expect(final.metadata?.cloudConsent?.grantScope).toBe('request');
    expect(final.content).toContain('did not respond in time');
    expect(final.content).toContain('Cloud answer after the consent prompt.');
    expect(final.content).not.toContain('__CLOUD_CONSENT_REQUIRED__');
  });

  it('a normal local answer is unchanged', async () => {
    const final = finalResponse(await askLocal('Say hello.'));
    expect(final.content).toBe('LOCAL MODEL WAS CALLED');
    expect(final.content).not.toContain('did not respond in time');
  });

  it('an empty local stream still speaks instead of returning an empty body', async () => {
    state.localStreamMode = 'empty';
    const final = finalResponse(await askLocal());
    expect(final.content).toContain('empty response');
    expect(final.content.trim().length).toBeGreaterThan(20);
  });
});

// ── B2 final closure — Hybrid / cloud content consent through the REAL controller ──
describe('cloud-content authorization through the controller', () => {
  function startConsentStream(
    message: string,
    cid: string,
    options: {
      forceCloud?: boolean;
      interactive?: boolean;
      signal?: AbortSignal;
      consentCid?: string;
    } = {}
  ) {
    const holder: { final: any } = { final: null };
    const collect = (async () => {
      for await (const chunk of agentController.processMessageStream(message, {
        userMessage: message,
        conversationId: cid,
        projectId: state.projectId,
        forceCloud: options.forceCloud === true,
        signal: options.signal,
        cloudConsentSurface: options.interactive === false ? 'headless' : 'interactive',
        cloudConsentConversationId: options.consentCid ?? cid,
      })) {
        if (typeof chunk === 'object' && chunk?.content) holder.final = chunk;
      }
    })();
    return { collect, holder };
  }

  async function waitForConsent(cid: string) {
    for (let i = 0; i < 400; i++) {
      if (getPendingCloudConsent(cid)) return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error('cloud consent prompt did not open');
  }

  const seedConversationGrant = (cid: string, projectId = state.projectId, content = 'seed') => {
    const req = buildCloudDispatchRequest({
      provider: useAiSettingsStore.getState().aiProvider,
      cloudProvider: 'openrouter',
      cloudModel: 'synthetic-cloud-model',
      conversationId: cid,
      projectId,
      trigger: 'cloud_route',
      surface: 'interactive',
      content,
      payload: [{ role: 'user', content }],
    });
    const { pending } = openCloudConsent(req);
    if (pending) resolvePendingCloudConsent(cid, 'conversation');
  };

  const seedRequestGrant = (cid: string, content: string) => {
    const req = buildCloudDispatchRequest({
      provider: useAiSettingsStore.getState().aiProvider,
      cloudProvider: 'openrouter',
      cloudModel: 'synthetic-cloud-model',
      conversationId: cid,
      projectId: state.projectId,
      trigger: 'cloud_route',
      surface: 'interactive',
      content,
      payload: [{ role: 'user', content }],
    });
    const { pending } = openCloudConsent(req);
    if (pending) resolvePendingCloudConsent(cid, 'request');
  };

  const CLOUD_ROUTED_MESSAGE =
    'Analyze the risks, tasks, change orders and deliverables for this project and explain what needs attention.';

  it('automatic hybrid routing to cloud asks before dispatch', async () => {
    useAiSettingsStore.getState().updateSettings({
      aiProvider: 'hybrid',
      cloudProvider: 'openrouter',
    });
    // Measured slow local TTF makes hybrid send this turn to cloud without a
    // forced flag — the "automatic Hybrid routing" the finding named.
    for (let i = 0; i < 3; i++) recordTtfMeasurement(90_000);
    const cid = `hybrid-auto-${Math.random()}`;
    const { collect, holder } = startConsentStream(CLOUD_ROUTED_MESSAGE, cid);
    await waitForConsent(cid);
    expect(state.cloudStreams).toBe(0);
    expect(state.localStreams).toBe(0);

    expect(resolvePendingCloudConsent(cid, 'request')).toMatchObject({
      resolved: true,
      reason: 'granted-request',
    });
    await collect;
    expect(state.cloudStreams).toBe(1);
    expect(state.localStreams).toBe(0);
    expect(holder.final?.metadata?.cloudConsent?.outcome).toBe('granted-request');
    expect(holder.final?.content).toContain('CLOUD MODEL WAS CALLED');
  });

  it('denying automatic hybrid cloud use sends nothing and says so', async () => {
    useAiSettingsStore.getState().updateSettings({
      aiProvider: 'hybrid',
      cloudProvider: 'openrouter',
    });
    for (let i = 0; i < 3; i++) recordTtfMeasurement(90_000);
    const cid = `hybrid-deny-${Math.random()}`;
    const { collect, holder } = startConsentStream(CLOUD_ROUTED_MESSAGE, cid);
    await waitForConsent(cid);
    expect(state.cloudStreams).toBe(0);
    resolvePendingCloudConsent(cid, 'deny');
    await collect;
    expect(state.cloudStreams).toBe(0);
    expect(holder.final?.metadata?.cloudConsent?.outcome).toBe('denied');
    expect(holder.final?.content).toContain('Nothing was sent to the cloud model');
  });

  it('a grant for another project cannot authorize this project', async () => {
    useAiSettingsStore.getState().updateSettings({
      aiProvider: 'hybrid',
      cloudProvider: 'openrouter',
    });
    const cid = `wrong-project-${Math.random()}`;
    seedConversationGrant(cid, 'bbbbbbbb-2222-4222-8222-222222222222');
    const { collect, holder } = startConsentStream(CLOUD_ROUTED_MESSAGE, cid, {
      forceCloud: true,
    });
    await waitForConsent(cid);
    expect(state.cloudStreams).toBe(0);
    resolvePendingCloudConsent(cid, 'deny');
    await collect;
    expect(state.cloudStreams).toBe(0);
    expect(holder.final?.metadata?.cloudConsent?.outcome).toBe('denied');
  });

  it('a request grant for other content cannot authorize this content', async () => {
    useAiSettingsStore.getState().updateSettings({
      aiProvider: 'hybrid',
      cloudProvider: 'openrouter',
    });
    const cid = `wrong-content-${Math.random()}`;
    seedRequestGrant(cid, 'A completely different request.');
    const { collect, holder } = startConsentStream(CLOUD_ROUTED_MESSAGE, cid, {
      forceCloud: true,
    });
    await waitForConsent(cid);
    expect(state.cloudStreams).toBe(0);
    resolvePendingCloudConsent(cid, 'deny');
    await collect;
    expect(state.cloudStreams).toBe(0);
    expect(holder.final?.metadata?.cloudConsent?.outcome).toBe('denied');
  });

  it('an expired grant cannot be reused', async () => {
    useAiSettingsStore.getState().updateSettings({
      aiProvider: 'hybrid',
      cloudProvider: 'openrouter',
    });
    const cid = `expired-grant-${Math.random()}`;
    __setCloudConsentClockForTests(() => 1_000);
    seedConversationGrant(cid);
    __setCloudConsentClockForTests(() => 1_000 + CONVERSATION_GRANT_TTL_MS + 1);
    const { collect, holder } = startConsentStream(CLOUD_ROUTED_MESSAGE, cid, {
      forceCloud: true,
    });
    await waitForConsent(cid);
    expect(state.cloudStreams).toBe(0);
    resolvePendingCloudConsent(cid, 'deny');
    await collect;
    expect(holder.final?.metadata?.cloudConsent?.outcome).toBe('denied');
  });

  it('a revoked grant cannot be reused', async () => {
    useAiSettingsStore.getState().updateSettings({
      aiProvider: 'hybrid',
      cloudProvider: 'openrouter',
    });
    const cid = `revoked-grant-${Math.random()}`;
    seedConversationGrant(cid);
    revokeCloudConsent({ conversationId: cid });
    const { collect, holder } = startConsentStream(CLOUD_ROUTED_MESSAGE, cid, {
      forceCloud: true,
    });
    await waitForConsent(cid);
    expect(state.cloudStreams).toBe(0);
    resolvePendingCloudConsent(cid, 'deny');
    await collect;
    expect(holder.final?.metadata?.cloudConsent?.outcome).toBe('denied');
  });

  it('a live conversation grant permits a different turn without asking again', async () => {
    useAiSettingsStore.getState().updateSettings({
      aiProvider: 'hybrid',
      cloudProvider: 'openrouter',
    });
    const cid = `conversation-grant-${Math.random()}`;
    seedConversationGrant(cid);
    const first = startConsentStream('First distinct question about the project.', cid, {
      forceCloud: true,
    });
    await first.collect;
    expect(state.cloudStreams).toBe(1);
    expect(getPendingCloudConsent(cid)).toBeNull();

    const second = startConsentStream('Second, different question about the project.', cid, {
      forceCloud: true,
    });
    await second.collect;
    expect(state.cloudStreams).toBe(2);
    expect(getPendingCloudConsent(cid)).toBeNull();
  });

  it('a headless surface fails closed instead of opening an unanswerable prompt', async () => {
    useAiSettingsStore.getState().updateSettings({
      aiProvider: 'hybrid',
      cloudProvider: 'openrouter',
    });
    const cid = `headless-${Math.random()}`;
    const { collect, holder } = startConsentStream(CLOUD_ROUTED_MESSAGE, cid, {
      forceCloud: true,
      interactive: false,
    });
    await collect;
    expect(state.cloudStreams).toBe(0);
    expect(state.localStreams).toBe(0);
    expect(getPendingCloudConsent(cid)).toBeNull();
    expect(holder.final?.metadata?.cloudConsent?.outcome).toBe('headless');
    expect(holder.final?.content).toContain('Nothing was sent to the cloud model');
  });

  it('attaches a doc-analysis prompt to the stable Notebook conversation', async () => {
    useAiSettingsStore.getState().updateSettings({
      aiProvider: 'hybrid',
      cloudProvider: 'openrouter',
    });
    const modelConversation = `doc_analysis_${Date.now()}`;
    const notebookConversation = `nb_kb_${Math.random()}`;
    const { collect, holder } = startConsentStream(CLOUD_ROUTED_MESSAGE, modelConversation, {
      forceCloud: true,
      consentCid: notebookConversation,
    });
    // The bar's hook watches the Notebook conversation, NOT the ephemeral
    // doc-analysis context. A prompt keyed to the latter would never render.
    await waitForConsent(notebookConversation);
    expect(getPendingCloudConsent(modelConversation)).toBeNull();
    expect(state.cloudStreams).toBe(0);
    resolvePendingCloudConsent(notebookConversation, 'deny');
    await collect;
    expect(state.cloudStreams).toBe(0);
    expect(holder.final?.metadata?.cloudConsent?.outcome).toBe('denied');
  });

  it('Stop while the prompt is open sends nothing and clears the prompt', async () => {
    useAiSettingsStore.getState().updateSettings({
      aiProvider: 'hybrid',
      cloudProvider: 'openrouter',
    });
    const cid = `abort-consent-${Math.random()}`;
    const controller = new AbortController();
    const { collect } = startConsentStream(CLOUD_ROUTED_MESSAGE, cid, {
      forceCloud: true,
      signal: controller.signal,
    });
    await waitForConsent(cid);
    expect(state.cloudStreams).toBe(0);
    controller.abort();
    await collect;
    expect(state.cloudStreams).toBe(0);
    expect(getPendingCloudConsent(cid)).toBeNull();
  });
});

const CONTRADICTION =
  'The project has two days left and the meeting action is unassigned.';
const OVERVIEW_ONLY = '```action\n{"tool":"get_project_overview","args":{}}\n```';
const OVERVIEW_AND_LIST =
  '```action\n[{"tool":"get_project_overview","args":{}},{"tool":"list_tasks","args":{}}]\n```';
const OVERVIEW_AND_CREATE =
  '```action\n[{"tool":"get_project_overview","args":{}},{"tool":"create_task","args":{"title":"Site walk"}}]\n```';

function finalResponse(chunks: any[]): any {
  return chunks.find((c) => typeof c === 'object' && c && c.content);
}

function writeCommands(): string[] {
  return state.commands.filter((command) =>
    /^(task|risk|rfi|co|deliverable|meetingMinutes|coordinationMilestone|coordinationInterface):(create|update|delete)$/.test(
      command
    )
  );
}

describe('F1 — model-driven grounding replacement through the REAL controller', () => {
  it('executes the overview and replaces contradictory model prose with the deterministic answer', async () => {
    // A phrasing the deterministic route does not classify: this test is about
    // the MODEL-DRIVEN path, not the pre-inference route.
    state.cloudReplies = [`${CONTRADICTION}\n\n${OVERVIEW_ONLY}`, CONTRADICTION];

    const chunks = await run('How does this project look overall?');
    const final = finalResponse(chunks);

    // A real model call happened and the real executor ran the overview.
    expect(state.cloudStreams).toBeGreaterThan(0);
    expect(final.toolCalls?.map((t: any) => t.name)).toContain('get_project_overview');

    // The visible answer is the canonical deterministic text, whole.
    expect(final.content).toContain('FACTS — from project records');
    expect(final.content).toContain('FACTS — COUNTS FROM PROJECT RECORDS');
    expect(final.content).toContain('PRIORITIES — deterministic calculation');
    expect(final.content).toContain('UNKNOWN — missing or unverified information');
    expect(final.content).toContain('Steypuvinna kjallara');
    expect(final.content).toContain('OVERDUE');
    // Evidence IDs survive.
    expect(final.content).toContain('(ID: task-steypa)');

    // The contradictory model prose is gone.
    expect(final.content).not.toContain('two days left');
    expect(final.content).not.toContain('unassigned');
    expect(final.content).not.toContain(CONTRADICTION);

    // The renderer is told to render this app-owned answer whole.
    expect(final.metadata?.deterministicOverviewAnswer).toBe(true);
    expect(final.metadata?.deterministic).not.toBe(true);

    // The tool result is carried in full for the summary/evidence.
    expect(final.toolCalls[0].resultContent).toContain('FACTS — from project records');

    // No business-register write occurred.
    expect(writeCommands()).toEqual([]);

    // Persist FIRST, then advance the completed review mark.
    const saveIndex = state.commands.indexOf('ai:saveConversation');
    const markIndex = state.commands.indexOf('appState:set');
    expect(saveIndex).toBeGreaterThanOrEqual(0);
    expect(markIndex).toBeGreaterThan(saveIndex);
    expect(state.saveConversations.length).toBeGreaterThanOrEqual(1);
  });

  it('does NOT replace when another tool ran as well (evidence of other tools is preserved)', async () => {
    // The CONTRADICTION is in the FOLLOW-UP prose (the step that composes the
    // answer). The first leg's pre-action lead is intentionally neutral: a
    // model's prose before an action block is not always kept, and this test is
    // about the final composed answer.
    state.cloudReplies = [`Running the overview.\n\n${OVERVIEW_AND_LIST}`, CONTRADICTION];

    const chunks = await run('How does this project look overall?');
    const final = finalResponse(chunks);

    expect(final.toolCalls.map((t: any) => t.name)).toEqual(
      expect.arrayContaining(['get_project_overview', 'list_tasks'])
    );
    expect(final.metadata?.deterministicOverviewAnswer).not.toBe(true);
    expect(final.content).toContain(CONTRADICTION);
  });

  it('does NOT replace when the overview read failed', async () => {
    state.failTasks = true;
    state.cloudReplies = [`Running the overview.\n\n${OVERVIEW_ONLY}`, CONTRADICTION];

    const chunks = await run('How does this project look overall?');
    const final = finalResponse(chunks);

    expect(final.metadata?.deterministicOverviewAnswer).not.toBe(true);
    expect(final.content).toContain(CONTRADICTION);
    expect(final.content).toMatch(/could not be produced|NOT an empty project/);
    expect(writeCommands()).toEqual([]);
  });

  it('does NOT replace on a partial overview read', async () => {
    state.failRisks = true;
    state.cloudReplies = [`Running the overview.\n\n${OVERVIEW_ONLY}`, CONTRADICTION];

    const chunks = await run('How does this project look overall?');
    const final = finalResponse(chunks);

    expect(final.metadata?.deterministicOverviewAnswer).not.toBe(true);
    expect(final.content).toContain(CONTRADICTION);
    expect(final.content).toContain('Risks: UNKNOWN');
  });

  it('does NOT replace an authorized legitimate mutation', async () => {
    state.cloudReplies = [
      `Running the overview.\n\n${OVERVIEW_AND_CREATE}`,
      'Created the task and read the overview.',
    ];

    // This wording is a write but deliberately NOT the anchored direct-CRUD
    // shape ("Create a task called …"), so it reaches the model path.
    const chunks = await run(
      'Add the task Site walk to the plan, then give me the project overview.'
    );
    const final = finalResponse(chunks);

    // The write really applied (a real executor path, not a mocked success).
    expect(writeCommands()).toContain('task:create');
    expect(final.toolCalls.map((t: any) => t.name)).toEqual(
      expect.arrayContaining(['get_project_overview', 'create_task'])
    );
    // A turn that changed a row keeps its composed answer: the write receipt is
    // NOT replaced by the deterministic overview.
    expect(final.metadata?.deterministicOverviewAnswer).not.toBe(true);
    expect(final.content).toContain('FACTS — from project records');
    expect(final.content).toContain('Task "Site walk" created.');
  });
});

describe('F2 integration — the three reproduced requests are not hijacked', () => {
  for (const message of [
    'What is overdue on the B2 — Steypuvinna probe task?',
    'Hvað er staðan á bílnum?',
    'Use list_tasks to tell me what is overdue.',
  ]) {
    it(`does not run the deterministic overview for: ${message}`, async () => {
      // The model answers (with no tool call). If the router hijacked the turn,
      // this reply would never be used and metadata.deterministic would be true.
      state.cloudReplies = ['A model answer, not a project roll-up.'];
      const chunks = await run(message);
      const final = finalResponse(chunks);

      expect(state.cloudStreams).toBeGreaterThan(0);
      expect(final.content).toBe('A model answer, not a project roll-up.');
      expect(final.metadata?.deterministic).not.toBe(true);
      expect(final.toolCalls ?? []).toHaveLength(0);
    });
  }
});

// Kept LAST: it replaces the module-level IPC implementation to model two
// independent projects, and `mockClear()` does not restore an implementation.
// Running it earlier would leak that override into every later case.
describe('project ambiguity and cross-project refusal', () => {
  it('refuses an ambiguous project instead of choosing one', async () => {
    // Two real, mutually-independent project names in one message is genuinely
    // ambiguous to the existing strict preflight. The overview must refuse
    // before reading any register.
    const other = {
      ...PROJECT,
      id: 'bbbbbbbb-2222-4222-8222-222222222222',
      name: 'Beta Project',
    };
    invoke.mockImplementation(async (command: string, args?: any) => {
      state.commands.push(command);
      if (command === 'project:list') return [PROJECT, other];
      if (command === 'appState:get') return state.appState[String(args?.key ?? '')] ?? null;
      if (command === 'appState:set') return true;
      if (command === 'ai:getConversation' || command === 'agent_approval_list') return null;
      if (command === 'ai:saveConversation') return true;
      return [];
    });
    const chunks = await run('Hvað er staðan? Alpha B2 Native og Beta Project');
    const final = chunks.find((c) => typeof c === 'object' && c && c.content);
    expect(final.content).toContain('Could not identify which project the question is about');
    expect(state.commands).not.toContain('task:list');
    expect(state.cloudStreams).toBe(0);
    expect(state.localStreams).toBe(0);
  });
});
