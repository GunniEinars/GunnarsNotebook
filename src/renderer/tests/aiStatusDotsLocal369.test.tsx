/**
 * 3.69.1 — explicit Local means the cloud is not called, not even by the header.
 *
 * The status dots ran a real cloud generation ("Say OK") every five minutes
 * whenever a cloud key was stored — whatever provider the user had chosen. With
 * Local selected that is the app using the cloud behind the user's back (no
 * project data, but real egress and a real request the user opted out of).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

const runCloudModelTest = vi.fn(async () => 'ok' as const);
vi.mock('../lib/cloudProviderFactory', () => ({
  getCloudService: () => ({ isConfigured: () => true, getProviderName: () => 'openrouter' }),
  getCloudServiceSync: () => ({ isConfigured: () => true, getProviderName: () => 'openrouter' }),
  getCachedCloudTestResult: () => null,
  isTestProviderOverrideActive: () => false,
  getTestProviderName: () => null,
  runCloudModelTest: () => runCloudModelTest(),
}));
vi.mock('../lib/cloudHealth', () => ({
  getProviderHealth: () => ({ state: 'unknown', code: 'UNKNOWN', at: 0 }),
}));
vi.mock('../lib/tauriAdapter', () => ({
  // The strict native status contract (R1): the boot state machine requires an
  // explicit `{ active, mode }` response. Every OTHER channel keeps the health
  // shape this test always used.
  tauriAdapter: {
    invoke: async (channel: string) =>
      channel === 'acceptance:modeStatus'
        ? { active: false, mode: 'normal' }
        : { healthy: true },
    listen: async () => () => {},
  },
}));

import '../i18n';
import { AiStatusDots } from '../components/ai/AiStatusDots';
import { useAiSettingsStore } from '../store/useAiSettingsStore';

describe('the header status dots and the provider the user chose', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    runCloudModelTest.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  const render = async () => {
    await act(async () => {
      root.render(createElement(MemoryRouter, null, createElement(AiStatusDots)));
    });
    for (let i = 0; i < 3; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
  };

  it('explicit Local: no cloud request, and the dot says "not used"', async () => {
    useAiSettingsStore.getState().updateSettings({ aiProvider: 'ollama' } as any);
    await render();
    expect(runCloudModelTest).not.toHaveBeenCalled();
    expect(container.querySelector('button')?.getAttribute('title')).toMatch(/staðbundin|Local mode/);
  });

  it('a cloud provider is still checked', async () => {
    useAiSettingsStore.getState().updateSettings({ aiProvider: 'openrouter' } as any);
    await render();
    expect(runCloudModelTest).toHaveBeenCalledTimes(1);
  });
});
