/**
 * The narrow live-acceptance seam (3.79.28) — configuration, budget, identity
 * and authorization rules, and the content-free audit.
 *
 * The live gate uses `edit-paragraph` + `edit-checklist`; the important
 * properties are that the seam cannot widen the scope, cannot exceed its
 * provider budget, and cannot let a result be attributed to a model the
 * provider did not name.
 */

import { describe, expect, it, vi } from 'vitest';
import type { CloudChatOptions, CloudResponse, CloudService } from '../lib/cloudProviderFactory';
import {
  CAPABILITY_NARROW_KEY,
  NARROW_MAX_PROVIDER_CALLS,
  classifyNarrowFailure,
  createNarrowAudit,
  createNarrowGuardedService,
  finalizeNarrowAudit,
  parseCapabilityNarrowConfig,
  publishNarrowAudit,
  readCapabilityNarrowConfig,
} from '../lib/atlasCapability/narrowAcceptance';

const CONFIG = {
  only: ['artifact_edit'] as const,
  onlyCaseIds: ['edit-paragraph', 'edit-checklist'],
  maxProviderCalls: 16,
};

function service(overrides: Partial<CloudService> = {}): CloudService {
  return {
    chat: vi.fn(async () => ({ response: 'ok', model: 'requested' }) as CloudResponse),
    async *streamChat() {
      yield 'ok';
    },
    isConfigured: () => true,
    getModel: () => 'target/model',
    setApiKey: () => {},
    setModel: () => {},
    getProviderName: () => 'openrouter',
    ping: async () => true,
    ...overrides,
  };
}

describe('parseCapabilityNarrowConfig', () => {
  it('accepts exactly the two edit cases within one dimension', () => {
    expect(parseCapabilityNarrowConfig(JSON.stringify(CONFIG))).toEqual(CONFIG);
  });

  it('defaults the budget to the documented ceiling when it is absent', () => {
    const parsed = parseCapabilityNarrowConfig(
      JSON.stringify({ only: ['artifact_edit'], onlyCaseIds: ['edit-paragraph'] }),
    );
    expect(parsed?.maxProviderCalls).toBe(NARROW_MAX_PROVIDER_CALLS);
  });

  it.each([
    ['malformed JSON', '{oops'],
    ['empty', ''],
    ['no dimensions', JSON.stringify({ onlyCaseIds: ['edit-paragraph'] })],
    ['unknown dimension', JSON.stringify({ ...CONFIG, only: ['not-a-dimension'] })],
    ['no cases', JSON.stringify({ ...CONFIG, onlyCaseIds: [] })],
    ['unsafe case id', JSON.stringify({ ...CONFIG, onlyCaseIds: ['edit-paragraph', '../x'] })],
    ['zero budget', JSON.stringify({ ...CONFIG, maxProviderCalls: 0 })],
    ['oversized budget', JSON.stringify({ ...CONFIG, maxProviderCalls: NARROW_MAX_PROVIDER_CALLS + 1 })],
    ['fractional budget', JSON.stringify({ ...CONFIG, maxProviderCalls: 2.5 })],
  ])('refuses %s — never a widened or partially applied run', (_label, raw) => {
    expect(parseCapabilityNarrowConfig(raw)).toBeNull();
  });

  it('reads only the dedicated key and treats an absent value as normal verification', () => {
    localStorage.removeItem(CAPABILITY_NARROW_KEY);
    expect(readCapabilityNarrowConfig()).toBeNull();
    localStorage.setItem(CAPABILITY_NARROW_KEY, JSON.stringify(CONFIG));
    expect(readCapabilityNarrowConfig()).toEqual(CONFIG);
    localStorage.removeItem(CAPABILITY_NARROW_KEY);
  });
});

describe('classifyNarrowFailure', () => {
  it('distinguishes authorization from a provider failure without exporting the message', () => {
    expect(classifyNarrowFailure('OpenRouter API error: 401 Unauthorized')).toBe('AUTHORIZATION_FAILURE');
    expect(classifyNarrowFailure('HTTP 403: forbidden')).toBe('AUTHORIZATION_FAILURE');
    expect(classifyNarrowFailure('incorrect api key provided')).toBe('AUTHORIZATION_FAILURE');
    expect(classifyNarrowFailure('429 rate limited')).toBe('PROVIDER_ERROR');
    expect(classifyNarrowFailure('network unreachable')).toBe('PROVIDER_ERROR');
  });
});

describe('createNarrowGuardedService', () => {
  const targetModel = 'deepseek/deepseek-v4.1-flash-1017';

  function setup(serviceImpl = service(), config = CONFIG) {
    const controller = new AbortController();
    const audit = createNarrowAudit({ provider: 'openrouter', model: targetModel }, config, 1000);
    const guarded = createNarrowGuardedService(serviceImpl, {
      targetModel,
      config,
      controller,
      audit,
      now: () => 1100,
    });
    return { guarded, audit, controller, service: serviceImpl };
  }

  it('records the provider model, generation id and advertised tool names', async () => {
    const svc = service({
      chat: vi.fn(async () => ({
        response: 'ok',
        model: 'deepseek/deepseek-v4.1-flash-1017',
        reportedModel: 'deepseek/deepseek-v4.1-flash-1017',
        generationId: 'gen-1',
      })),
    });
    const { guarded, audit } = setup(svc);
    const options: CloudChatOptions = {
      maxTokens: 768,
      taskProfile: 'document_generation',
      tools: [
        { type: 'function', function: { name: 'edit_artifact' } },
        { type: 'function', function: { name: 'read_artifact' } },
      ],
    };
    await guarded.chat('PROMPT_SENTINEL_9f3', 'SYSTEM_SENTINEL_9f3', options);

    expect(audit.calls).toHaveLength(1);
    const call = audit.calls[0];
    expect(call.maxTokens).toBe(768);
    expect(call.profile).toBe('document_generation');
    expect(call.advertisedTools).toEqual(['edit_artifact', 'read_artifact']);
    expect(call.reportedModel).toBe('deepseek/deepseek-v4.1-flash-1017');
    expect(call.generationId).toBe('gen-1');
    expect(call.providerIdentity).toBe('verified');
    expect(call.ok).toBe(true);
    // Content-free: no prompt, no reply body.
    expect(JSON.stringify(audit)).not.toContain('PROMPT_SENTINEL_9f3');
    expect(JSON.stringify(audit)).not.toContain('SYSTEM_SENTINEL_9f3');
  });

  it('stops after a provider-reported model mismatch', async () => {
    const svc = service({
      chat: vi.fn(async () => ({
        response: 'ok',
        model: 'other/model',
        reportedModel: 'other/model',
      })),
    });
    const { guarded, audit, controller } = setup(svc);
    await guarded.chat('request');
    expect(audit.calls[0].providerIdentity).toBe('mismatch');
    expect(audit.stopped).toBe('provider_model_mismatch');
    expect(controller.signal.aborted).toBe(true);
    await expect(guarded.chat('next')).rejects.toMatchObject({ name: 'AbortError' });
    expect(svc.chat).toHaveBeenCalledTimes(1);
  });

  it('never exceeds the provider-call budget', async () => {
    const svc = service();
    const { guarded, audit } = setup(svc, { ...CONFIG, maxProviderCalls: 2 });
    await guarded.chat('one');
    await guarded.chat('two');
    await expect(guarded.chat('three')).rejects.toMatchObject({ name: 'AbortError' });
    expect(svc.chat).toHaveBeenCalledTimes(2);
    expect(audit.calls).toHaveLength(2);
    expect(audit.stopped).toBe('budget_exhausted');
    expect(audit.stopDetail).toBe('2/2');
  });

  it('stops on an authorization failure without retrying the provider', async () => {
    const svc = service({
      chat: vi.fn(async () => {
        throw new Error('OpenRouter API error: 401 Unauthorized');
      }),
    });
    const { guarded, audit, controller } = setup(svc);
    await expect(guarded.chat('request')).rejects.toThrow('401');
    expect(audit.calls[0].errorCode).toBe('AUTHORIZATION_FAILURE');
    expect(audit.stopped).toBe('authorization_failure');
    expect(controller.signal.aborted).toBe(true);
    await expect(guarded.chat('again')).rejects.toMatchObject({ name: 'AbortError' });
    expect(svc.chat).toHaveBeenCalledTimes(1);
  });

  it('captures identity from a STREAM and forwards the caller metadata callback', async () => {
    const svc = service({
      async *streamChat() {
        yield 'partial';
        yield 'answer';
      },
    });
    const { guarded, audit } = setup(svc);
    const seen: unknown[] = [];
    let text = '';
    for await (const chunk of guarded.streamChat([{ role: 'user', content: 'x' }], {
      maxTokens: 768,
      onProviderMetadata: (m) => seen.push(m),
    })) {
      text += chunk;
    }
    // The FAKE service does not emit metadata; the audit must stay unverified,
    // never claim the requested model.
    expect(text).toBe('partialanswer');
    expect(seen).toEqual([]);
    expect(audit.calls[0].reportedModel).toBeUndefined();
    expect(audit.calls[0].providerIdentity).toBe('unverified');
    expect(audit.calls[0].ok).toBe(true);
  });
});

describe('finalizeNarrowAudit', () => {
  it('marks a normal completion and preserves a guard stop reason', () => {
    const audit = createNarrowAudit({ provider: 'openrouter', model: 'm' }, CONFIG, 1);
    finalizeNarrowAudit(audit, true, 2);
    expect(audit.stopped).toBe('completed');
    expect(audit.finishedAt).toBe(2);

    const stopped = createNarrowAudit({ provider: 'openrouter', model: 'm' }, CONFIG, 1);
    stopped.stopped = 'budget_exhausted';
    finalizeNarrowAudit(stopped, false, 2);
    expect(stopped.stopped).toBe('budget_exhausted');
  });

  it('publishes a content-free audit for the native harness', () => {
    const audit = createNarrowAudit({ provider: 'openrouter', model: 'm' }, CONFIG, 1);
    publishNarrowAudit(audit);
    expect((window as unknown as { __gnCapabilityNarrowAudit?: unknown }).__gnCapabilityNarrowAudit).toBe(audit);
  });
});
