/**
 * The weekly status generator must ask for cloud consent BEFORE it dispatches,
 * and a denied request must send nothing to a cloud adapter.
 *
 * The feature gate is the ONE `featureCloudConsent` seam; this test drives the
 * real service with a cloud selection and a denial. The local fallback is
 * expected (the report is still generated), but the cloud service is never
 * called and no provider request is constructed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  cloudCalls: 0,
  localCalls: 0,
  allowed: false,
  prompts: [] as string[],
}));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (command: string) => {
      if (command === 'note:list') return [];
      return [];
    },
    listen: async () => () => {},
  },
}));

vi.mock('../store/useAiSettingsStore', () => ({
  useAiSettingsStore: {
    getState: () => ({ aiProvider: 'openrouter' }),
    subscribe: () => () => {},
  },
}));

vi.mock('../lib/aiRouting', () => ({
  providerUsesCloud: () => true,
  cloudAvailable: () => true,
}));

vi.mock('../lib/cloudProviderFactory', () => ({
  isAnyCloudConfigured: () => true,
}));

vi.mock('../lib/featureCloudConsent', () => ({
  authorizeFeatureCloudDispatch: async (input: any) => {
    state.prompts.push(input.content);
    return state.allowed
      ? {
          allowed: true,
          basis: 'request',
          authorization: {
            grantId: 'g1',
            scope: 'request',
            provider: 'openrouter',
            cloudProvider: 'openrouter',
            cloudModel: 'fake',
            projectId: input.projectId,
            recipients: [{ provider: 'openrouter', model: 'fake', endpoint: 'openrouter' }],
          },
          recipients: [{ provider: 'openrouter', model: 'fake', endpoint: 'openrouter' }],
        }
      : { allowed: false, notice: 'Cloud access was not approved, so nothing was sent.' };
  },
  featureCloudService: () => ({
    chat: async () => {
      state.cloudCalls += 1;
      return { response: '## Summary\nCloud report.', model: 'fake' };
    },
  }),
}));

vi.mock('../lib/models', () => ({ MODELS: { foreground: 'fake-local-model' } }));

vi.mock('../lib/ollamaService', () => ({
  ollamaService: {
    executeChatRequest: async () => {
      state.localCalls += 1;
      return { content: '## Summary\nLocal report.' };
    },
  },
}));

import { generateWeeklyStatus } from '../lib/weeklyStatusService';

beforeEach(() => {
  state.cloudCalls = 0;
  state.localCalls = 0;
  state.allowed = false;
  state.prompts = [];
});

describe('weekly status cloud consent', () => {
  it('a denied grant dispatches NOTHING to cloud and falls back to local', async () => {
    const report = await generateWeeklyStatus('p1', 'Synthetic', 'en', { surface: 'interactive' });
    expect(state.cloudCalls).toBe(0);
    expect(state.localCalls).toBe(1);
    expect(state.prompts).toHaveLength(1);
    expect(report.rawMarkdown).toContain('Local report');
  });

  it('an approved grant dispatches to the authorized cloud service and does not call local', async () => {
    state.allowed = true;
    const report = await generateWeeklyStatus('p1', 'Synthetic', 'en', { surface: 'interactive' });
    expect(state.cloudCalls).toBe(1);
    expect(state.localCalls).toBe(0);
    expect(report.rawMarkdown).toContain('Cloud report');
  });
});
