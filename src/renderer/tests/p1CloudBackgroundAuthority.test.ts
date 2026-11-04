/**
 * P1-02a — background cloud authority.
 *
 * Two background paths were named as residuals after P1-02:
 *
 *  - the autonomous loop's planning layer, which ran on a timer and could reach
 *    a cloud provider with no content/recipient-bound grant;
 *  - JARVIS cloud workers, which resolved DeepSeek/fallbacks without the turn's
 *    grant.
 *
 * The contract these tests pin:
 *
 *  1. A background timer can NEVER create its own grant. With no live grant the
 *     loop plans locally and issues zero cloud requests.
 *  2. A JARVIS cloud run requires an interactive feature grant, held in memory
 *     per run, and re-checked at every dispatch.
 *  3. A revoked/expired grant stops the next request.
 *  4. A restart loses the in-memory grant, so a resume sends nothing.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const cloudFactory = { calls: 0, fallback: [] as any[] };
const cloudService = {
  isConfigured: () => true,
  getProviderName: () => 'openrouter',
  getModel: () => 'fake-model',
  chat: async () => {
    cloudFactory.calls += 1;
    return { response: '{"action":"none","reasoning":"no action"}', model: 'fake-model', provider: 'openrouter' };
  },
  streamChat: async function* () {
    /* unused */
  },
  setApiKey: () => {},
  setModel: () => {},
  ping: async () => true,
};

const featureCalls = { service: 0, chat: 0 };
const featureService = {
  ...cloudService,
  chat: async () => {
    featureCalls.chat += 1;
    return { response: '{"action":"none","reasoning":"no action"}', model: 'fake-model', provider: 'openrouter' };
  },
};

vi.mock('../lib/cloudProviderFactory', () => ({
  isAnyCloudConfigured: () => true,
  getCloudServiceWithFallback: (opts?: any) => {
    cloudFactory.fallback.push(opts);
    return cloudService;
  },
  getCloudService: () => cloudService,
  createCloudServiceFor: () => cloudService,
  setCachedCloudProvider: () => {},
  initCloudServicesFromDB: async () => {},
}));

vi.mock('../lib/featureCloudConsent', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/featureCloudConsent')>();
  return {
    ...actual,
    featureCloudService: (_gate: any) => {
      featureCalls.service += 1;
      return featureService;
    },
  };
});

const localCalls = { chat: 0 };
vi.mock('../lib/ollamaService', () => ({
  ollamaService: {
    executeChatRequest: async () => {
      localCalls.chat += 1;
      return { content: '{"action":"none","reasoning":"local decides no action"}' };
    },
    analyzeImage: async () => 'local',
  },
}));

vi.mock('../lib/assistant/openLoops', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/assistant/openLoops')>()),
  listOpenLoops: async () => [],
  activeLoops: () => [],
}));
vi.mock('../lib/context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/context')>()),
  buildLiveContextBundle: async () => null,
  renderLiveContextBlock: () => '',
}));
vi.mock('../lib/autonomousAgent/intentRunner', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/autonomousAgent/intentRunner')>()),
  renderPendingIntentsForPrompt: async () => '',
}));
vi.mock('../lib/autonomousAgent/agentFeedbackService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/autonomousAgent/agentFeedbackService')>()),
  getRecentFeedback: async () => [],
  formatFeedbackForPrompt: () => '',
}));
vi.mock('../lib/autonomousAgent/reportingLayer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/autonomousAgent/reportingLayer')>()),
  getRecentHistoryForProject: () => '',
  getRecentNoteCountForProject: () => 0,
}));
vi.mock('../lib/registerChainService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/registerChainService')>()),
  buildChainHintsForAtlas: async () => '',
}));
vi.mock('../lib/autonomousAgent/presenceTracking', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/autonomousAgent/presenceTracking')>()),
  getCurrentPresence: () => 'atDesk',
}));

import {
  __setCloudConsentClockForTests,
  clearCloudConsent,
  revokeCloudConsent,
  type CloudRecipient,
} from '../lib/cloudConsent';
import {
  backgroundCloudPlanningAllowed,
  generatePlan,
} from '../lib/autonomousAgent/planningLayer';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import { JarvisEngine } from '../lib/jarvis/engine';
import { mintTestTurnAuthorization } from './helpers/testCloudAuthorization';
import type { AgentGoal, AgentObservation } from '../lib/autonomousAgent/types';

const PROJECT = '11111111-1111-4111-8111-111111111111';

function observation(): AgentObservation {
  return {
    projectId: PROJECT,
    projectName: 'Synthetic project',
    taskSummary: { total: 0, todo: 0, inProgress: 0, done: 0, overdue: 0 },
    deadlineSummary: { upcoming7d: 0, upcoming30d: 0, overdue: 0 },
    docSummary: { kbCount: 0, folderAttached: false, docCount: 0 },
    briefSummary: { hasBrief: false, phase: '', lastUpdated: null },
    stalledItems: 0,
    recentChanges: 0,
    overdueTasks: [],
    stalledTasks: [],
    upcomingTasks: [],
    rfiSummary: { openCount: 0, overdueCount: 0, topOverdue: [] },
    transmittalSummary: { pendingCount: 0, topPending: [] },
    urgencyScore: 15,
    healthScore: 100,
  };
}

function goals(): AgentGoal[] {
  return [
    {
      id: 'goal-1',
      projectId: PROJECT,
      description: 'Keep the synthetic project healthy',
      status: 'active',
      createdAt: 0,
      updatedAt: 0,
      steps: [],
    },
  ];
}

function recipients(): CloudRecipient[] {
  return [{ provider: 'openrouter', model: 'fake-model', endpoint: 'openrouter' }];
}

beforeEach(() => {
  clearCloudConsent();
  __setCloudConsentClockForTests(null);
  cloudFactory.calls = 0;
  cloudFactory.fallback = [];
  featureCalls.service = 0;
  featureCalls.chat = 0;
  localCalls.chat = 0;
  useAiSettingsStore.setState({
    autonomousAgentEngine: 'cloud',
    autonomousCloudUrgencyThreshold: 5,
  } as any);
});

describe('autonomous loop planning (P1-02a)', () => {
  it('a background timer with no grant plans locally and sends ZERO cloud requests', async () => {
    const plan = await generatePlan(observation(), goals(), null, null, 15);
    expect(cloudFactory.calls).toBe(0);
    expect(featureCalls.chat).toBe(0);
    expect(localCalls.chat).toBe(1);
    expect(plan).toBeNull();
  });

  it('an expired/revoked grant is not a background permission', async () => {
    const authorization = await mintTestTurnAuthorization({
      projectId: PROJECT,
      recipients: recipients(),
      content: 'loop content',
      payload: [{ role: 'user', content: 'loop content' }],
    });
    revokeCloudConsent({ projectId: PROJECT });
    expect(backgroundCloudPlanningAllowed(authorization)).toBe(false);
    const plan = await generatePlan(observation(), goals(), null, null, 15, '', authorization);
    expect(cloudFactory.calls).toBe(0);
    expect(featureCalls.chat).toBe(0);
    expect(localCalls.chat).toBe(1);
    expect(plan).toBeNull();
  });

  it('a live grant naming a project and recipients is the only way cloud planning is offered', async () => {
    const authorization = await mintTestTurnAuthorization({
      projectId: PROJECT,
      recipients: recipients(),
      content: 'loop content',
      payload: [{ role: 'user', content: 'loop content' }],
    });
    expect(backgroundCloudPlanningAllowed(authorization)).toBe(true);
    const plan = await generatePlan(observation(), goals(), null, null, 15, '', authorization);
    expect(localCalls.chat).toBe(0);
    expect(featureCalls.chat).toBe(1);
    expect(plan).toBeNull();
  });

  it('a grant with no project or no recipients can never authorize a background cycle', async () => {
    const noProject = await mintTestTurnAuthorization({
      projectId: null,
      recipients: recipients(),
      content: 'loop content',
      payload: [{ role: 'user', content: 'loop content' }],
    });
    expect(backgroundCloudPlanningAllowed(noProject)).toBe(false);
  });

  it('a grant for another project never authorizes this project cycle', async () => {
    const authorization = await mintTestTurnAuthorization({
      projectId: '22222222-2222-4222-8222-222222222222',
      recipients: recipients(),
      content: 'loop content',
      payload: [{ role: 'user', content: 'loop content' }],
    });
    expect(backgroundCloudPlanningAllowed(authorization, PROJECT)).toBe(false);
    const plan = await generatePlan(observation(), goals(), null, null, 15, '', authorization);
    expect(featureCalls.chat).toBe(0);
    expect(localCalls.chat).toBe(1);
    expect(plan).toBeNull();
  });
});

describe('JARVIS cloud authorization (P1-02a)', () => {
  function engine(overrides: Record<string, unknown> = {}): JarvisEngine {
    return new JarvisEngine({
      invoke: async () => ({}),
      load: async () => [],
      persist: async () => true,
      cloudAllowed: () => ({ ok: true }),
      ...overrides,
    } as any);
  }

  it('a headless cloud start with no grant is refused before a provider request', async () => {
    const e = engine();
    await expect(
      e.start({
        userMessage: 'JARVIS: analyze',
        userMessageTrusted: true,
        goal: 'JARVIS: analyze',
        conversationId: 'c',
        surface: 'headless',
      })
    ).rejects.toThrow(/nothing was started/i);
    expect(cloudFactory.calls).toBe(0);
    expect(featureCalls.chat).toBe(0);
    // No durable run was created either.
    expect(e.list()).toHaveLength(0);
  });

  it('the per-dispatch provider is REFUSED when the run has no live authorization', () => {
    const e = engine();
    expect(() => (e as any).cloudForRun({ id: 'run-without-grant' })).toThrow(
      /no longer live/i
    );
  });

  it('an allowed gate gives cloudForRun the recipient-constrained feature service', async () => {
    const authorization = await mintTestTurnAuthorization({
      projectId: PROJECT,
      recipients: recipients(),
      content: 'document content',
      payload: [{ role: 'user', content: 'document content' }],
    });
    const e = engine({
      authorizeCloud: async () => ({
        allowed: true,
        authorization,
        recipients: authorization.recipients,
      }),
    });
    (e as any).runAuthorizations.set('run-allowed', authorization);
    const service = (e as any).cloudForRun({ id: 'run-allowed' });
    await service.chat('authorized worker prompt', 'system');
    expect(featureCalls.service).toBe(1);
    expect(featureCalls.chat).toBe(1);
  });

  it('revoking the grant stops the NEXT worker/synthesis dispatch', async () => {
    const authorization = await mintTestTurnAuthorization({
      projectId: PROJECT,
      recipients: recipients(),
      content: 'document content',
      payload: [{ role: 'user', content: 'document content' }],
    });
    const e = engine();
    (e as any).runAuthorizations.set('run-1', authorization);
    const service = (e as any).cloudForRun({ id: 'run-1' });
    await service.chat('first', 'system');
    expect(featureCalls.chat).toBe(1);
    revokeCloudConsent({ projectId: PROJECT });
    // Every worker and synthesis resolves the provider again, so the revoked
    // grant is refused before the next request is even constructed.
    expect(() => (e as any).cloudForRun({ id: 'run-1' })).toThrow(/no longer live/i);
    expect(featureCalls.service).toBe(1);
  });

  it('the production worker and synthesis resolve through cloudForRun', () => {
    // Structural guard for the path the private-method tests cannot reach
    // without a full plan: both dispatch sites must resolve the provider via
    // `cloudForRun` (which enforces the live grant), not via `deps.cloud()`.
    const source = readFileSync(
      join(process.cwd(), 'src', 'renderer', 'lib', 'jarvis', 'engine.ts'),
      'utf8'
    );
    expect(source).toContain('cloud = local ? undefined : this.cloudForRun(run);');
    expect(source).toContain('cloud = this.cloudForRun(run);');
  });

  it('a restart loses the memory-only grant, so resume sends nothing', async () => {
    const e = engine();
    const run = {
      id: 'restored-run',
      status: 'paused',
      workerRuntime: 'cloud',
      requiresReauthorization: true,
      authorizationInvalidationReason: 'restored',
      steps: {},
      actions: [],
      findings: [],
      sources: [],
      plan: { steps: [], title: 't', mode: 'parallel', budget: {} },
      usage: {},
    } as any;
    (e as any).runs.set(run.id, run);
    (e as any).loaded = true;
    (e as any).restorePhase = 'ready';
    const resumed = await e.resume(run.id, { reauthorize: true });
    expect(resumed).toBe(false);
    expect(String(run.error)).toMatch(/fresh cloud authorization/i);
    expect(run.requiresReauthorization).toBe(true);
    expect(cloudFactory.calls).toBe(0);
    expect(featureCalls.chat).toBe(0);
  });
});
