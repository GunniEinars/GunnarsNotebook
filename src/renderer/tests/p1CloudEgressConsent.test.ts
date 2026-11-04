/**
 * P1-02: feature-level cloud egress must use the ONE consent authority.
 *
 * These tests replay the two confirmed bypasses from the 2026-11-04 audit:
 *
 *  - artifact structure repair called `getCloudServiceWithFallback()` with no
 *    `allowedRecipients` and no consent, so a second provider request could
 *    reach a fallback carrying document structure;
 *  - photo AI analysis sent image bytes with only an `aiProvider` check.
 *
 * The first assertion in each section is the reproduction: against the pre-fix
 * code it observed a provider call with no grant. The fixed code sends ZERO
 * requests and returns a truthful refusal / uses the local model instead.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const cloud = {
  configured: true,
  localOnly: false,
  calls: 0,
  prompts: [] as string[],
  reply: 'not json',
  fallbackOptions: [] as any[],
};

const local = { calls: 0 };

const service = {
  isConfigured: () => cloud.configured,
  getProviderName: () => 'openrouter',
  getModel: () => 'fake-flash-lite',
  chat: async (prompt: string) => {
    cloud.calls += 1;
    cloud.prompts.push(prompt);
    return { response: cloud.reply, model: 'fake-flash-lite', provider: 'openrouter' };
  },
  streamChat: async function* () {
    /* unused */
  },
};

vi.mock('../lib/cloudProviderFactory', () => ({
  isAnyCloudConfigured: () => cloud.configured,
  setCachedCloudProvider: () => {},
  initCloudServicesFromDB: async () => {},
  getCloudService: () => service,
  getTestProviderName: () => null,
  getCloudServiceWithFallback: (opts?: any) => {
    cloud.fallbackOptions.push(opts);
    return service;
  },
  createCloudServiceFor: () => service,
}));

vi.mock('../lib/aiRouting', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/aiRouting')>()),
  cloudAvailable: () => cloud.configured,
  isLocalOnly: () => cloud.localOnly,
}));

vi.mock('../lib/ollamaService', () => ({
  ollamaService: {
    analyzeImage: async () => {
      local.calls += 1;
      return 'local description';
    },
    executeChatRequest: async () => ({ content: 'local' }),
  },
}));

import {
  __setCloudConsentClockForTests,
  authorizeCloudDispatchWithConsent,
  buildCloudDispatchRequest,
  clearCloudConsent,
  getPendingCloudConsent,
  resolvePendingCloudConsent,
  revokeCloudConsent,
  type CloudRecipient,
  type TurnCloudAuthorization,
} from '../lib/cloudConsent';
import { cloudDispatchRecipients } from '../lib/cloudDestination';
import {
  authorizeFeatureCloudDispatch,
  featureCloudService,
} from '../lib/featureCloudConsent';
import { attemptStructuralRepair } from '../lib/artifacts/repair';
import { runVisionAnalysis } from '../lib/photoDocumentationService';
import { describeImagesForChat } from '../lib/visionInput';

const PROJECT_A = '11111111-1111-4111-8111-111111111111';
const PROJECT_B = '22222222-2222-4222-8222-222222222222';

function recipients(): CloudRecipient[] {
  const live = cloudDispatchRecipients();
  return live.length > 0
    ? live
    : [{ provider: 'openrouter', model: 'fake-flash-lite', endpoint: 'openrouter' }];
}

async function mintAuthorization(input: {
  conversationId: string;
  projectId: string;
  content: string;
  payload: Array<{ role: string; content: string }>;
  imageDataUrls?: string[];
}): Promise<TurnCloudAuthorization> {
  const live = recipients();
  const primary = live[0];
  const request = buildCloudDispatchRequest({
    provider: 'openrouter',
    cloudProvider: primary.provider,
    cloudModel: primary.model,
    recipients: live,
    conversationId: input.conversationId,
    projectId: input.projectId,
    trigger: 'feature_operation',
    surface: 'interactive',
    content: input.content,
    payload: input.payload,
    imageDataUrls: input.imageDataUrls,
  });
  const promise = authorizeCloudDispatchWithConsent(request);
  // `openCloudConsent` runs synchronously before the first await.
  expect(getPendingCloudConsent(input.conversationId)).not.toBeNull();
  resolvePendingCloudConsent(input.conversationId, 'request');
  const result = await promise;
  expect(result.allowed).toBe(true);
  expect(result.authorization).toBeTruthy();
  return result.authorization!;
}

beforeEach(() => {
  clearCloudConsent();
  __setCloudConsentClockForTests(null);
  cloud.configured = true;
  cloud.localOnly = false;
  cloud.calls = 0;
  cloud.prompts = [];
  cloud.reply = 'not json';
  cloud.fallbackOptions = [];
  local.calls = 0;
});

describe('artifact structure repair (P1-02 confirmed bypass)', () => {
  const structure = { blocks: [{ heading: 'A', content: 'body' }] };

  it('sends ZERO provider requests when the turn has no cloud authorization', async () => {
    const outcome = await attemptStructuralRepair({
      kind: 'draft',
      operation: 'create_artifact',
      structure,
      baseline: structure,
      issues: ['the structure did not match'],
      projectId: PROJECT_A,
    });
    expect(outcome.code).toBe('repair_unavailable');
    expect(cloud.calls).toBe(0);
    expect(outcome.message).toMatch(/nothing was sent/i);
  });

  it('reuses a live turn authorization and binds the repair to its recipients', async () => {
    const authorization = await mintAuthorization({
      conversationId: 'main',
      projectId: PROJECT_A,
      content: 'create a plan',
      payload: [{ role: 'user', content: 'create a plan' }],
    });
    const outcome = await attemptStructuralRepair({
      kind: 'draft',
      operation: 'create_artifact',
      structure,
      baseline: structure,
      issues: ['the structure did not match'],
      authorization,
      projectId: PROJECT_A,
    });
    expect(cloud.calls).toBe(1);
    const last = cloud.fallbackOptions[cloud.fallbackOptions.length - 1];
    expect(last?.allowedRecipients).toEqual(authorization.recipients);
    // The reply was not valid JSON, so the repair refuses truthfully AFTER the
    // one bounded call. The point is that the call was AUTHORIZED.
    expect(['repair_parse_failed', 'repair_cannot_convert', 'repair_content_changed', 'repair_ok']).toContain(
      outcome.code
    );
  });

  it('sends ZERO provider requests after the authorization is revoked', async () => {
    const authorization = await mintAuthorization({
      conversationId: 'main',
      projectId: PROJECT_A,
      content: 'create a plan',
      payload: [{ role: 'user', content: 'create a plan' }],
    });
    revokeCloudConsent({ conversationId: 'main', projectId: PROJECT_A });
    const outcome = await attemptStructuralRepair({
      kind: 'draft',
      operation: 'create_artifact',
      structure,
      baseline: structure,
      issues: ['the structure did not match'],
      authorization,
      projectId: PROJECT_A,
    });
    expect(outcome.code).toBe('repair_unavailable');
    expect(cloud.calls).toBe(0);
  });

  it('refuses to reuse a grant from another project', async () => {
    const authorization = await mintAuthorization({
      conversationId: 'main',
      projectId: PROJECT_A,
      content: 'create a plan',
      payload: [{ role: 'user', content: 'create a plan' }],
    });
    const outcome = await attemptStructuralRepair({
      kind: 'draft',
      operation: 'create_artifact',
      structure,
      baseline: structure,
      issues: ['the structure did not match'],
      authorization,
      projectId: PROJECT_B,
    });
    expect(outcome.code).toBe('repair_unavailable');
    expect(outcome.message).toMatch(/different project/i);
    expect(cloud.calls).toBe(0);
  });
});

describe('photo documentation (P1-02 confirmed bypass)', () => {
  const photo = { id: 'photo-1', projectId: PROJECT_A };
  const prompt = 'describe this construction photo';
  const dataUrl = 'data:image/jpeg;base64,QUJD';

  it('headless with no grant sends ZERO cloud requests and reads locally', async () => {
    const result = await runVisionAnalysis('QUJD', prompt, photo, { surface: 'headless' });
    expect(result.model).not.toBe('fake-flash-lite');
    expect(cloud.calls).toBe(0);
    expect(local.calls).toBe(1);
  });

  it('a user denial sends ZERO cloud requests and reads locally', async () => {
    const pending = runVisionAnalysis('QUJD', prompt, photo, { surface: 'interactive' });
    const conversationId = 'feature:photo_analysis:photo-1';
    // The gate imports the live destination module lazily (module-cycle
    // safety), so the prompt appears one import tick later, not synchronously.
    let queued = getPendingCloudConsent(conversationId);
    for (let i = 0; i < 100 && !queued; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      queued = getPendingCloudConsent(conversationId);
    }
    expect(queued).not.toBeNull();
    resolvePendingCloudConsent(conversationId, 'deny');
    const result = await pending;
    expect(result.model).not.toBe('fake-flash-lite');
    expect(cloud.calls).toBe(0);
    expect(local.calls).toBe(1);
  });

  it('an interactive grant permits exactly ONE bound cloud request', async () => {
    const authorization = await mintAuthorization({
      conversationId: 'feature:photo_analysis:photo-1',
      projectId: PROJECT_A,
      content: prompt,
      payload: [{ role: 'user', content: prompt }],
      imageDataUrls: [dataUrl],
    });
    const result = await runVisionAnalysis('QUJD', prompt, photo, {
      surface: 'interactive',
      authorization,
    });
    expect(cloud.calls).toBe(1);
    expect(local.calls).toBe(0);
    expect(result.model).toBe('fake-flash-lite');
    const last = cloud.fallbackOptions[cloud.fallbackOptions.length - 1];
    expect(last?.allowedRecipients).toEqual(authorization.recipients);
  });

  it('a grant for another project does not authorize this photo', async () => {
    const authorization = await mintAuthorization({
      conversationId: 'feature:photo_analysis:photo-1',
      projectId: PROJECT_B,
      content: prompt,
      payload: [{ role: 'user', content: prompt }],
      imageDataUrls: [dataUrl],
    });
    const result = await runVisionAnalysis('QUJD', prompt, photo, {
      surface: 'headless',
      authorization,
    });
    expect(result.model).not.toBe('fake-flash-lite');
    expect(cloud.calls).toBe(0);
    expect(local.calls).toBe(1);
  });
});

describe('non-chat vision import (P1-02 final closure)', () => {
  const dataUrl = 'data:image/png;base64,QUJD';

  it('cloud selected with no grant: zero cloud requests, local reading', async () => {
    const text = await describeImagesForChat([dataUrl]);
    expect(text).toBe('local description');
    expect(cloud.calls).toBe(0);
    expect(local.calls).toBe(1);
  });

  it('a live vision_import grant permits exactly one bound request', async () => {
    const authorization = await mintAuthorization({
      conversationId: `feature:vision_import:${PROJECT_A}`,
      projectId: PROJECT_A,
      content: 'Email import: describe the attached screenshot(s).',
      payload: [{ role: 'user', content: 'describe the screenshot' }],
      imageDataUrls: [dataUrl],
    });
    const gate = await authorizeFeatureCloudDispatch({
      feature: 'vision_import',
      subjectId: PROJECT_A,
      projectId: PROJECT_A,
      surface: 'headless',
      content: 'Email import: describe the attached screenshot(s).',
      payload: [{ role: 'user', content: 'describe the screenshot' }],
      imageDataUrls: [dataUrl],
      authorization,
    });
    expect(gate.allowed).toBe(true);
    if (!gate.allowed) return;
    cloud.reply = 'cloud description';
    const text = await describeImagesForChat([dataUrl], undefined, {
      allowCloud: true,
      allowedRecipients: gate.recipients,
      cloudService: featureCloudService(gate),
    });
    expect(text).toBe('cloud description');
    expect(cloud.calls).toBe(1);
    expect(local.calls).toBe(0);
  });

  it('revoking the grant stops the next image dispatch', async () => {
    const authorization = await mintAuthorization({
      conversationId: `feature:vision_import:${PROJECT_A}`,
      projectId: PROJECT_A,
      content: 'Email import: describe the attached screenshot(s).',
      payload: [{ role: 'user', content: 'describe the screenshot' }],
      imageDataUrls: [dataUrl],
    });
    const gate = await authorizeFeatureCloudDispatch({
      feature: 'vision_import',
      subjectId: PROJECT_A,
      projectId: PROJECT_A,
      surface: 'headless',
      content: 'Email import: describe the attached screenshot(s).',
      payload: [{ role: 'user', content: 'describe the screenshot' }],
      imageDataUrls: [dataUrl],
      authorization,
    });
    if (!gate.allowed) throw new Error('expected an authorized gate');
    const service = featureCloudService(gate);
    cloud.reply = 'cloud description';
    await describeImagesForChat([dataUrl], undefined, {
      allowCloud: true,
      allowedRecipients: gate.recipients,
      cloudService: service,
    });
    expect(cloud.calls).toBe(1);
    revokeCloudConsent({ conversationId: `feature:vision_import:${PROJECT_A}` });
    const text = await describeImagesForChat([dataUrl], undefined, {
      allowCloud: true,
      allowedRecipients: gate.recipients,
      cloudService: service,
    });
    expect(text).toBe('local description');
    expect(cloud.calls).toBe(1);
    expect(local.calls).toBe(1);
  });

  it('a chat conversation grant does not authorize a vision import', async () => {
    const request = buildCloudDispatchRequest({
      provider: 'openrouter',
      cloudProvider: 'openrouter',
      cloudModel: 'fake-flash-lite',
      recipients: recipients(),
      conversationId: 'main',
      projectId: PROJECT_A,
      trigger: 'cloud_route',
      surface: 'interactive',
      content: 'chat content',
      payload: [{ role: 'user', content: 'chat content' }],
    });
    const promise = authorizeCloudDispatchWithConsent(request);
    resolvePendingCloudConsent('main', 'conversation');
    expect((await promise).allowed).toBe(true);
    const gate = await authorizeFeatureCloudDispatch({
      feature: 'vision_import',
      subjectId: PROJECT_A,
      projectId: PROJECT_A,
      surface: 'headless',
      content: 'describe the screenshot',
      payload: [{ role: 'user', content: 'describe the screenshot' }],
      imageDataUrls: [dataUrl],
    });
    expect(gate.allowed).toBe(false);
    expect(cloud.calls).toBe(0);
  });

  it('explicit Local never opens the vision cloud path', async () => {
    cloud.localOnly = true;
    const gate = await authorizeFeatureCloudDispatch({
      feature: 'vision_import',
      subjectId: PROJECT_A,
      projectId: PROJECT_A,
      surface: 'interactive',
      content: 'describe the screenshot',
      payload: [{ role: 'user', content: 'describe the screenshot' }],
      imageDataUrls: [dataUrl],
    });
    expect(gate.allowed).toBe(false);
    const text = await describeImagesForChat([dataUrl]);
    expect(text).toBe('local description');
    expect(cloud.calls).toBe(0);
  });
});

describe('the shared feature gate', () => {
  it('reuses a same-project live authorization', async () => {
    const authorization = await mintAuthorization({
      conversationId: 'main',
      projectId: PROJECT_A,
      content: 'generate a report',
      payload: [{ role: 'user', content: 'generate a report' }],
    });
    const gate = await authorizeFeatureCloudDispatch({
      feature: 'weekly_status',
      subjectId: PROJECT_A,
      projectId: PROJECT_A,
      surface: 'headless',
      content: 'generate a report',
      payload: [{ role: 'user', content: 'generate a report' }],
      authorization,
    });
    expect(gate.allowed).toBe(true);
    if (gate.allowed) expect(gate.basis).toBe('operation-authorization');
  });

  it('does not reuse a grant for a different project', async () => {
    const authorization = await mintAuthorization({
      conversationId: 'main',
      projectId: PROJECT_A,
      content: 'generate a report',
      payload: [{ role: 'user', content: 'generate a report' }],
    });
    const gate = await authorizeFeatureCloudDispatch({
      feature: 'weekly_status',
      subjectId: PROJECT_B,
      projectId: PROJECT_B,
      surface: 'headless',
      content: 'generate a report',
      payload: [{ role: 'user', content: 'generate a report' }],
      authorization,
    });
    expect(gate.allowed).toBe(false);
  });

  it('a feature request never inherits a chat conversation grant', async () => {
    const authorization = await mintAuthorization({
      conversationId: 'main',
      projectId: PROJECT_A,
      content: 'chat content',
      payload: [{ role: 'user', content: 'chat content' }],
    });
    // The grant exists for `main`; a feature request uses its own conversation
    // id. It must NOT reuse the chat grant, and headless fails closed.
    const gate = await authorizeFeatureCloudDispatch({
      feature: 'gantt_analysis',
      subjectId: PROJECT_A,
      projectId: PROJECT_A,
      surface: 'headless',
      content: 'chat content',
      payload: [{ role: 'user', content: 'chat content' }],
      authorization: null,
    });
    expect(gate.allowed).toBe(false);
    expect(authorization.scope).toBe('request');
  });

  it('revoking a grant stops the NEXT dispatch in the same operation', async () => {
    const authorization = await mintAuthorization({
      conversationId: 'main',
      projectId: PROJECT_A,
      content: 'synthesize documents',
      payload: [{ role: 'user', content: 'synthesize documents' }],
    });
    const gate = await authorizeFeatureCloudDispatch({
      feature: 'multi_doc_synthesis',
      subjectId: PROJECT_A,
      projectId: PROJECT_A,
      surface: 'headless',
      content: 'synthesize documents',
      payload: [{ role: 'user', content: 'synthesize documents' }],
      authorization,
    });
    expect(gate.allowed).toBe(true);
    if (!gate.allowed) return;
    const svc = featureCloudService(gate);
    await svc.chat('first batch');
    expect(cloud.calls).toBe(1);
    revokeCloudConsent({ conversationId: 'main', projectId: PROJECT_A });
    await expect(svc.chat('second batch')).rejects.toThrow(/no longer active/);
    expect(cloud.calls).toBe(1);
  });

  it('explicit Local refuses without opening a prompt', async () => {
    cloud.localOnly = true;
    const gate = await authorizeFeatureCloudDispatch({
      feature: 'digest',
      subjectId: PROJECT_A,
      projectId: PROJECT_A,
      surface: 'interactive',
      content: 'digest',
      payload: [{ role: 'user', content: 'digest' }],
    });
    expect(gate.allowed).toBe(false);
    if (!gate.allowed) expect(gate.outcome).toBe('local-only');
    expect(getPendingCloudConsent('feature:digest:' + PROJECT_A)).toBeNull();
  });
});
