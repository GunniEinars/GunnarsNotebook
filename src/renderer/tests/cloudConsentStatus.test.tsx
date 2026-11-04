/**
 * The visible active-cloud-permission indicator.
 *
 * It must appear ONLY for a live conversation grant that covers the
 * conversation, project and destination on screen; it must never turn a
 * per-request approval into a standing permission, never show another project's
 * grant, never extend an expiry, and its Revoke button must use the EXISTING
 * revoke contract. The store and the gate are unchanged — this test proves the
 * view cannot disagree with them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createElement } from 'react';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import i18n from '../i18n';

import { CloudConsentStatus } from '../components/ai/CloudConsentStatus';
import { ToastProvider } from '../components/ui/toast';
import {
  CONVERSATION_GRANT_TTL_MS,
  __setCloudConsentClockForTests,
  buildCloudDispatchRequest,
  clearCloudConsent,
  getCloudConsentDiagnostics,
  listActiveConversationGrants,
  openCloudConsent,
  resolvePendingCloudConsent,
  type CloudConsentDecision,
} from '../lib/cloudConsent';
import { cloudDispatchRecipients } from '../lib/cloudDestination';
import { useAiSettingsStore } from '../store/useAiSettingsStore';

const STATUS_SELECTOR = '[data-testid="cloud-consent-status"]';
const CONVERSATION = 'conv-indicator';
const PROJECT = 'proj-indicator';
const OTHER_PROJECT = 'proj-other';

let clock = 1_700_000_000_000;
const BASE_CLOCK = clock;

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

function buildRequest(overrides: Record<string, unknown> = {}) {
  const recipients = cloudDispatchRecipients();
  const primary = recipients[0];
  return buildCloudDispatchRequest({
    provider: 'openrouter',
    cloudProvider: primary.provider,
    cloudModel: primary.model,
    recipients,
    conversationId: CONVERSATION,
    projectId: PROJECT,
    projectName: 'Indicator Project',
    trigger: 'cloud_route',
    surface: 'interactive',
    content: 'hello',
    payload: [{ role: 'user', content: 'hello' }],
    ...overrides,
  });
}

async function grant(
  overrides: Record<string, unknown> = {},
  decision: CloudConsentDecision = 'conversation'
) {
  const request = buildRequest(overrides);
  openCloudConsent(request);
  resolvePendingCloudConsent(request.conversationId, decision);
  await Promise.resolve();
  return request;
}

describe('CloudConsentStatus', () => {
  let container: HTMLDivElement;
  let root: Root;
  let unmounted = false;

  beforeEach(async () => {
    clock = BASE_CLOCK;
    unmounted = false;
    vi.useFakeTimers();
    vi.setSystemTime(new Date(clock));
    __setCloudConsentClockForTests(() => clock);
    clearCloudConsent();
    await i18n.changeLanguage('en');
    useAiSettingsStore.getState().updateSettings({
      aiProvider: 'openrouter',
      cloudProvider: 'openai-compatible',
      customEndpointUrl: 'http://127.0.0.1:9/v1',
      customEndpointApiKey: 'fixture-no-real-key',
      customEndpointModel: 'fixture-cloud-model',
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    if (!unmounted) act(() => root.unmount());
    container.remove();
    clearCloudConsent();
    __setCloudConsentClockForTests(null);
    vi.useRealTimers();
  });

  async function render(projectId: string | null = PROJECT, conversationId = CONVERSATION) {
    await act(async () => {
      root.render(
        createElement(
          ToastProvider,
          null,
          createElement(CloudConsentStatus, { conversationId, projectId })
        )
      );
    });
    await flush();
  }

  function statusElement(): HTMLElement | null {
    return container.querySelector(STATUS_SELECTOR) as HTMLElement | null;
  }

  it('shows nothing when no grant exists', async () => {
    await render();
    expect(statusElement()).toBeNull();
  });

  it('never presents a per-request grant as a standing permission', async () => {
    await grant({}, 'request');
    expect(getCloudConsentDiagnostics().grants).toHaveLength(1);
    await render();
    expect(statusElement()).toBeNull();
  });

  it('shows the live grant, its provider, model, project and remaining time', async () => {
    await grant();
    await render();

    const status = statusElement();
    expect(status).toBeTruthy();
    expect(status!.getAttribute('data-cloud-grant-count')).toBe('1');
    expect(status!.getAttribute('data-cloud-grant-provider')).toBe('openai-compatible');
    expect(status!.getAttribute('data-cloud-grant-model')).toBe('fixture-cloud-model');
    expect(status!.getAttribute('data-cloud-grant-conversation')).toBe(CONVERSATION);
    expect(status!.getAttribute('data-cloud-grant-project')).toBe(PROJECT);
    expect(status!.getAttribute('data-cloud-grant-scope')).toBe('project');
    expect(Number(status!.getAttribute('data-cloud-grant-expires-at'))).toBe(
      clock + CONVERSATION_GRANT_TTL_MS
    );

    const text = status!.textContent ?? '';
    expect(text).toContain('Cloud access active');
    expect(text).toContain('30 min left');
    expect(text).toContain('CUSTOM ENDPOINT');
    expect(text).toContain('fixture-cloud-model');
    expect(text).toContain('this project');
  });

  it('shows the portfolio scope when the grant is not project-bound', async () => {
    await grant({ projectId: null, projectName: undefined });
    await render(null);
    const status = statusElement();
    expect(status).toBeTruthy();
    expect(status!.getAttribute('data-cloud-grant-scope')).toBe('portfolio');
    expect(status!.textContent).toContain('all projects');
  });

  it('never shows another project or conversation grant as applicable', async () => {
    await grant();
    await render(OTHER_PROJECT);
    expect(statusElement()).toBeNull();
    await render(PROJECT, 'another-conversation');
    expect(statusElement()).toBeNull();
    await render(PROJECT);
    expect(statusElement()).toBeTruthy();
  });

  it('counts down from the real expiry without extending it, and hides on expiry', async () => {
    await grant();
    await render();
    const expiresAt = Number(statusElement()!.getAttribute('data-cloud-grant-expires-at'));
    expect(statusElement()!.textContent).toContain('30 min left');

    clock += 10 * 60_000;
    vi.setSystemTime(new Date(clock));
    await act(async () => {
      vi.advanceTimersByTime(15_000);
    });
    await flush();

    expect(statusElement()!.textContent).toContain('20 min left');
    expect(Number(statusElement()!.getAttribute('data-cloud-grant-expires-at'))).toBe(expiresAt);

    clock = expiresAt;
    vi.setSystemTime(new Date(clock));
    await act(async () => {
      vi.advanceTimersByTime(15_000);
    });
    await flush();
    expect(statusElement()).toBeNull();
  });

  it('revoke withdraws this conversation and project only, and updates the UI', async () => {
    await grant();
    await grant({ projectId: OTHER_PROJECT });
    await render(PROJECT);

    const revokeButton = container.querySelector(
      '[data-testid="cloud-consent-status-revoke"]'
    ) as HTMLButtonElement;
    expect(revokeButton).toBeTruthy();
    await act(async () => {
      revokeButton.click();
    });
    await flush();

    expect(statusElement()).toBeNull();
    const remaining = getCloudConsentDiagnostics().grants;
    expect(remaining.filter((row) => row.projectId === PROJECT)).toHaveLength(0);
    expect(remaining.filter((row) => row.projectId === OTHER_PROJECT)).toHaveLength(1);
    expect(listActiveConversationGrants({
      provider: 'openrouter',
      cloudProvider: 'openai-compatible',
      cloudModel: 'fixture-cloud-model',
      recipients: cloudDispatchRecipients(),
      conversationId: CONVERSATION,
      projectId: OTHER_PROJECT,
    }, clock)).toHaveLength(1);
  });

  it('summarises multiple matching grants instead of presenting one as all of them', async () => {
    await grant();
    clock += 5 * 60_000;
    vi.setSystemTime(new Date(clock));
    await grant();
    await render();

    const status = statusElement();
    expect(status!.getAttribute('data-cloud-grant-count')).toBe('2');
    expect(status!.getAttribute('data-cloud-grant-model')).toBe('');
    const text = status!.textContent ?? '';
    expect(text).toContain('Active grants: 2');
    expect(text).toContain('25 min left');

    const revokeButton = container.querySelector(
      '[data-testid="cloud-consent-status-revoke"]'
    ) as HTMLButtonElement;
    await act(async () => {
      revokeButton.click();
    });
    await flush();
    expect(statusElement()).toBeNull();
    expect(getCloudConsentDiagnostics().grants).toHaveLength(0);
  });

  it('renders the Icelandic copy', async () => {
    await grant();
    await act(async () => {
      await i18n.changeLanguage('is');
    });
    await render();
    const text = statusElement()!.textContent ?? '';
    expect(text).toContain('Skýjaaðgangur virkur');
    expect(text).toContain('30 mín. eftir');
    expect(text).toContain('þetta verkefni');
    expect(text).toContain('Afturkalla');
  });

  it('shows nothing in local mode unless a real cloud grant exists', async () => {
    useAiSettingsStore.getState().updateSettings({ aiProvider: 'ollama' });
    await render();
    expect(statusElement()).toBeNull();

    // A local-timeout fallback approval is a REAL grant; it is shown with its
    // own provider/model rather than inferred from the local mode label.
    await act(async () => {
      await grant({ provider: 'ollama' });
    });
    await flush();
    expect(statusElement()).toBeTruthy();
    expect(statusElement()!.textContent).toContain('CUSTOM ENDPOINT');
  });

  it('leaves no timer behind when it unmounts', async () => {
    await grant();
    await render();
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    await act(async () => {
      root.unmount();
    });
    unmounted = true;
    expect(vi.getTimerCount()).toBe(0);
  });
});
