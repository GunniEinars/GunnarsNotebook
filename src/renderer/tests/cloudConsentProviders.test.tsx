/**
 * The ONE consent prompt must disclose the ACTUAL destination for every cloud
 * provider the app can select.
 *
 * Why this is a component test and not a native one: the fixed-host providers
 * (OpenRouter / DeepSeek Direct / Gemini Direct) cannot be redirected to a local
 * fixture without changing production transport, and contacting them without an
 * authorized credential or spend ceiling is forbidden. The native fixture
 * harness covers the custom endpoint end-to-end. This test covers the other half
 * deterministically: the prompt renders the right provider label, model,
 * endpoint, project scope and fallback list from the SAME `cloudConsent` store
 * the native bar reads.
 *
 * No network, no credential, no consent bypass: it opens the same pending
 * request the app opens and clicks the same real "Keep local" control.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createElement } from 'react';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import i18n from '../i18n';

import { CloudConsentBar } from '../components/ai/CloudConsentBar';
import {
  buildCloudDispatchRequest,
  clearCloudConsent,
  getCloudConsentDiagnostics,
  getPendingCloudConsent,
  openCloudConsent,
  type CloudRecipient,
} from '../lib/cloudConsent';

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

const ROUTES: Array<{
  provider: string;
  label: string;
  model: string;
  endpoint: string;
  endpointLabel?: string;
}> = [
  {
    provider: 'openrouter',
    label: 'OpenRouter',
    model: 'deepseek/deepseek-v4.1-flash-1017',
    endpoint: 'openrouter',
  },
  {
    provider: 'deepseek',
    label: 'DeepSeek',
    model: 'deepseek-flash',
    endpoint: 'deepseek',
  },
  {
    provider: 'gemini',
    label: 'Google Gemini',
    model: 'gemini-3.1-flash-lite',
    endpoint: 'gemini',
  },
  {
    provider: 'openai-compatible',
    label: 'Custom endpoint',
    model: 'fixture-cloud-model',
    endpoint: 'https://fixture.invalid/v1',
    endpointLabel: 'https://fixture.invalid/v1',
  },
];

describe('CloudConsentBar discloses the actual destination for every provider', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    clearCloudConsent();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    clearCloudConsent();
  });

  for (const route of ROUTES) {
    it(`${route.provider}: provider, model, endpoint and project scope are shown`, async () => {
      const conversationId = `consent-${route.provider}`;
      const recipients: CloudRecipient[] = [
        { provider: route.provider, model: route.model, endpoint: route.endpoint },
      ];
      const request = buildCloudDispatchRequest({
        provider: 'openrouter',
        cloudProvider: route.provider,
        cloudModel: route.model,
        recipients,
        conversationId,
        projectId: 'project-1',
        projectName: 'Fixture Project',
        trigger: 'cloud_route',
        surface: 'interactive',
        content: 'Hvað er í gangi?',
        payload: [{ role: 'user', content: 'Hvað er í gangi?' }],
      });
      openCloudConsent(request);

      await act(async () => {
        root.render(createElement(CloudConsentBar, { conversationId }));
      });
      await flush();

      const bar = container.querySelector('[data-testid="cloud-consent-bar"]') as HTMLElement;
      expect(bar).toBeTruthy();
      expect(bar.getAttribute('data-cloud-consent-provider')).toBe(route.provider);
      expect(bar.getAttribute('data-cloud-consent-model')).toBe(route.model);
      expect(bar.getAttribute('data-cloud-consent-scope')).toBe('project');
      expect(bar.getAttribute('data-cloud-consent-project')).toBe('project-1');

      const text = (bar.textContent ?? '');
      expect(text).toContain(`Cloud provider: ${route.label}`);
      expect(text).toContain(`Model: ${route.model}`);
      if (route.endpointLabel) expect(text).toContain(`Endpoint: ${route.endpointLabel}`);
      expect(text).toContain('Project: Fixture Project');
      expect(text).toContain('Nothing has been sent to the cloud yet');
      // The explanation belongs to a FOLLOW-UP only; a first route prompt is
      // not repeated, so it must not add copy there.
      expect(bar.getAttribute('data-cloud-consent-scope-hint')).toBeNull();
      expect(bar.querySelector('[data-testid="cloud-consent-followup-hint"]')).toBeNull();

      const ids = [...bar.querySelectorAll('button[data-testid^="cloud-consent-"]')].map((el) =>
        el.getAttribute('data-testid')
      );
      expect(ids).toEqual([
        'cloud-consent-keep-local',
        'cloud-consent-allow-conversation',
        'cloud-consent-allow-request',
      ]);
    });
  }

  it('shows a configured fallback recipient separately, never as the primary', async () => {
    const conversationId = 'consent-fallback';
    const request = buildCloudDispatchRequest({
      provider: 'openrouter',
      cloudProvider: 'openrouter',
      cloudModel: 'deepseek/deepseek-v4.1-flash-1017',
      recipients: [
        { provider: 'openrouter', model: 'deepseek/deepseek-v4.1-flash-1017', endpoint: 'openrouter' },
        { provider: 'gemini', model: 'gemini-3.1-flash-lite', endpoint: 'gemini' },
      ],
      conversationId,
      projectId: null,
      trigger: 'cloud_route',
      surface: 'interactive',
      content: 'question',
      payload: [{ role: 'user', content: 'question' }],
    });
    openCloudConsent(request);

    await act(async () => {
      root.render(createElement(CloudConsentBar, { conversationId }));
    });
    await flush();

    const bar = container.querySelector('[data-testid="cloud-consent-bar"]') as HTMLElement;
    expect(bar.getAttribute('data-cloud-consent-scope')).toBe('portfolio');
    expect(bar.getAttribute('data-cloud-consent-fallbacks')).toBe(
      'Google Gemini (gemini-3.1-flash-lite)'
    );
    expect((bar.textContent ?? '')).toContain('All projects (portfolio scope)');
    expect((bar.textContent ?? '')).toContain('A backup may be used only if the first fails');
  });

  it('"Keep local" closes the real prompt and creates no grant', async () => {
    const conversationId = 'consent-deny';
    const request = buildCloudDispatchRequest({
      provider: 'openrouter',
      cloudProvider: 'openrouter',
      cloudModel: 'deepseek/deepseek-v4.1-flash-1017',
      conversationId,
      projectId: 'project-1',
      trigger: 'cloud_route',
      surface: 'interactive',
      content: 'question',
      payload: [{ role: 'user', content: 'question' }],
    });
    openCloudConsent(request);

    await act(async () => {
      root.render(createElement(CloudConsentBar, { conversationId }));
    });
    await flush();

    const deny = container.querySelector('[data-testid="cloud-consent-keep-local"]') as HTMLElement;
    await act(async () => {
      deny.click();
      await Promise.resolve();
    });
    await flush();

    expect(getPendingCloudConsent(conversationId)).toBeNull();
    expect(getCloudConsentDiagnostics().grants).toEqual([]);
  });

  it('a follow-up explains both choices and the grant boundary, without reordering the buttons', async () => {
    const conversationId = 'consent-followup-hint';
    const request = buildCloudDispatchRequest({
      provider: 'openrouter',
      cloudProvider: 'openrouter',
      cloudModel: 'deepseek/deepseek-v4.1-flash-1017',
      conversationId,
      projectId: 'project-1',
      projectName: 'Fixture Project',
      trigger: 'follow_up',
      surface: 'interactive',
      content: 'tool results',
      payload: [{ role: 'user', content: 'tool results' }],
      toolResultCount: 1,
    });
    openCloudConsent(request);

    await act(async () => {
      root.render(createElement(CloudConsentBar, { conversationId }));
    });
    await flush();

    const bar = container.querySelector('[data-testid="cloud-consent-bar"]') as HTMLElement;
    expect(bar.getAttribute('data-cloud-consent-scope-hint')).toBe('true');
    const hint = bar.querySelector('[data-testid="cloud-consent-followup-hint"]') as HTMLElement;
    expect(hint).toBeTruthy();
    expect(hint.textContent).toContain('Allow this request only');
    expect(hint.textContent).toContain('cloud requests in this conversation for 30 minutes');
    expect(hint.textContent).toContain('to avoid repeated prompts');
    expect(hint.textContent).toContain(
      'limited to this provider, model, endpoint and project'
    );

    // Both approval choices remain available; per-request is not demoted.
    const requestButton = bar.querySelector(
      '[data-testid="cloud-consent-allow-request"]'
    ) as HTMLElement;
    const conversationButton = bar.querySelector(
      '[data-testid="cloud-consent-allow-conversation"]'
    ) as HTMLElement;
    expect(requestButton).toBeTruthy();
    expect(conversationButton).toBeTruthy();
    expect(requestButton.textContent).toContain('Use cloud for this request');
    expect(conversationButton.textContent).toContain('Allow for this conversation (30 min)');
    // Rendering the explanation creates no grant and dispatches nothing.
    expect(getCloudConsentDiagnostics().grants).toEqual([]);
  });

  it('the follow-up explanation is localized in Icelandic', async () => {
    const conversationId = 'consent-followup-hint-is';
    const request = buildCloudDispatchRequest({
      provider: 'openrouter',
      cloudProvider: 'openrouter',
      cloudModel: 'deepseek/deepseek-v4.1-flash-1017',
      conversationId,
      projectId: 'project-1',
      projectName: 'Fixture Project',
      trigger: 'follow_up',
      surface: 'interactive',
      content: 'tool results',
      payload: [{ role: 'user', content: 'tool results' }],
      toolResultCount: 1,
    });
    openCloudConsent(request);

    try {
      await act(async () => {
        await i18n.changeLanguage('is');
      });
      await act(async () => {
        root.render(createElement(CloudConsentBar, { conversationId }));
      });
      await flush();

      const bar = container.querySelector('[data-testid="cloud-consent-bar"]') as HTMLElement;
      expect(bar.getAttribute('data-cloud-consent-scope-hint')).toBe('true');
      const hint = bar.querySelector('[data-testid="cloud-consent-followup-hint"]') as HTMLElement;
      expect(hint).toBeTruthy();
      expect(hint.textContent).toContain('Leyfa aðeins þessa beiðni');
      expect(hint.textContent).toContain('í 30 mínútur');
      expect(hint.textContent).toContain('endurteknum leyfisbeiðnum');
      expect(hint.textContent).toContain(
        'þennan veitanda, þetta líkan, þennan endapunkt og þetta verkefnasvið'
      );
    } finally {
      await act(async () => {
        await i18n.changeLanguage('en');
      });
    }
  });
});
