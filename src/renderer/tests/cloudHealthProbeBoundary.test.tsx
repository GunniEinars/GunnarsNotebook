/**
 * Cloud health-probe boundary — a diagnostic, not a content dispatch.
 *
 * The header status dots are allowed to make ONE tiny provider request to learn
 * whether the configured cloud model answers. That request must contain only the
 * generic probe text: no project, conversation, document, source excerpt,
 * system prompt, tool schema or image may enter it. And once a verdict exists
 * for the provider, the dots must not keep probing.
 *
 * This is separate from the cloud-consent contract: a consent grant authorizes
 * USER CONTENT egress, not a content-free connectivity check. These tests pin
 * the content-free shape so a future edit cannot quietly turn the probe into a
 * data-egress path.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { openAiStyleChat } from '../lib/openAiStyleCore';

const RENDERER = join(__dirname, '..');
const h = vi.hoisted(() => ({ state: 'unknown' as 'unknown' | 'ok' | 'unhealthy' }));
const runCloudModelTest = vi.fn(async () => 'ok' as const);

vi.mock('../lib/cloudProviderFactory', () => ({
  getCloudService: () => ({
    isConfigured: () => true,
    getProviderName: () => 'openrouter',
    getModel: () => 'fixture-model',
  }),
  getCloudServiceSync: () => ({ isConfigured: () => true, getProviderName: () => 'openrouter' }),
  getCachedCloudTestResult: () => null,
  isTestProviderOverrideActive: () => false,
  getTestProviderName: () => null,
  runCloudModelTest: () => runCloudModelTest(),
}));

vi.mock('../lib/cloudHealth', () => ({
  getProviderHealth: () => ({ state: h.state, code: 'UNKNOWN', at: 0 }),
}));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (channel: string) =>
      channel === 'acceptance:modeStatus' ? { active: false, mode: 'normal' } : { healthy: true },
    listen: async () => () => {},
  },
}));

import '../i18n';
import { AiStatusDots } from '../components/ai/AiStatusDots';
import { useAiSettingsStore } from '../store/useAiSettingsStore';

describe('the cloud probe payload carries no user content', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const capture = async () => {
    const bodies: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: any) => {
        bodies.push(JSON.parse(init.body));
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
          }),
          text: async () => '',
        } as any;
      }),
    );
    return bodies;
  };

  const profile = {
    provider: 'openai-compatible',
    baseUrl: () => 'http://127.0.0.1:9/v1',
    apiKey: () => 'fixture-key',
    model: () => 'fixture-model',
  };

  it('sends ONE user message "Say OK" and nothing else', async () => {
    const bodies = await capture();
    await openAiStyleChat(profile, 'Say OK', undefined, { maxTokens: 10 });

    expect(bodies).toHaveLength(1);
    expect(bodies[0].messages).toEqual([{ role: 'user', content: 'Say OK' }]);
    expect(bodies[0].messages.some((m: any) => m.role === 'system')).toBe(false);
    expect(bodies[0].tools).toBeUndefined();
    expect(bodies[0].images).toBeUndefined();
    expect(bodies[0].max_tokens).toBe(10);
  });

  it('does carry content a REAL caller supplies (control: this is not a blanket strip)', async () => {
    const bodies = await capture();
    await openAiStyleChat(profile, 'Real question', 'Real system context', {
      maxTokens: 50,
      tools: [{ type: 'function', function: { name: 'x', parameters: {} } }],
    });

    expect(bodies[0].messages[0]).toEqual({ role: 'system', content: 'Real system context' });
    expect(bodies[0].messages[1]).toEqual({ role: 'user', content: 'Real question' });
    expect(bodies[0].tools).toHaveLength(1);
  });

  it('the production probe calls chat() with the exact content-free arguments', () => {
    const source = readFileSync(join(RENDERER, 'lib/cloudProviderFactory.ts'), 'utf8');
    expect(source).toContain("svc.chat('Say OK', undefined, { maxTokens: 10 })");
    // The probe must never grow a project/conversation/document argument.
    const probeFn = source.slice(
      source.indexOf('export async function runCloudModelTest'),
      source.indexOf('// Ollama Cloud was removed'),
    );
    expect(probeFn).not.toMatch(/projectId|conversationId|documentIds|systemPrompt|images|tools/);
  });
});

describe('the header probes only while the provider has no verdict', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    runCloudModelTest.mockClear();
    h.state = 'unknown';
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    useAiSettingsStore.getState().updateSettings({
      aiProvider: 'openrouter',
      cloudProvider: 'openrouter',
    } as any);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  const render = async () => {
    await act(async () => {
      root.render(createElement(MemoryRouter, null, createElement(AiStatusDots)));
    });
    for (let i = 0; i < 6; i += 1) {
      await act(async () => new Promise((r) => setTimeout(r, 0)));
    }
  };

  it('probes when the provider health is unknown', async () => {
    h.state = 'unknown';
    await render();
    expect(runCloudModelTest).toHaveBeenCalledTimes(1);
  });

  it('does not probe again once the provider is known healthy', async () => {
    h.state = 'ok';
    await render();
    expect(runCloudModelTest).not.toHaveBeenCalled();
  });

  it('does not probe while the provider is known unhealthy', async () => {
    h.state = 'unhealthy';
    await render();
    expect(runCloudModelTest).not.toHaveBeenCalled();
  });
});
