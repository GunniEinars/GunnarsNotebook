/**
 * Vision provider routing — the chat/native path must match the app's selected
 * cloud provider, and a cloud→local downgrade must never be silent.
 *
 * v3.79.21 defect under test: `describeImagesForChat` attempted a configured
 * cloud vision provider; on a 401/403 (or any failure) it fell back to the local
 * qwen3-vl model with only an `appWarn` the user never sees — the answer silently
 * read as if the cloud model had produced it. This pins:
 *
 *   - the cloud path is used, and local is NOT, when the selected provider
 *     supports images and answers;
 *   - a cloud failure falls back to local AND raises a non-secret notice naming
 *     the attempted provider and the classified reason;
 *   - a non-image-capable provider (deepseek / openai-compatible) stays local
 *     with NO cloud attempt and NO notice (the documented route);
 *   - the local-only stack never touches the cloud;
 *   - `cloudNativeVisionAvailable()` matches the same provider gate.
 *
 * The ingest (Rust) half of the same contract — honouring `cloud_provider` and
 * the isolated test-provider override — is pinned in `ingest_worker.rs`
 * (`cloud_vision_selection_tests`).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const cloudChat = vi.fn();
const localAnalyze = vi.fn();
let storeState: { aiProvider: string; cloudProvider: string } = {
  aiProvider: 'hybrid',
  cloudProvider: 'gemini',
};
// Simulates the isolated test-provider override: the service provider can differ
// from the STORED cloudProvider, and the notice must name the attempted one.
let serviceProvider = 'gemini';
let overrideProvider: string | null = null;

const cloudService = {
  isConfigured: () => true,
  getProviderName: () => serviceProvider,
  getModel: () => 'vision-fixture-model',
  chat: (...args: any[]) => cloudChat(...args),
};

vi.mock('../lib/cloudProviderFactory', () => ({
  getCloudService: () => cloudService,
  isAnyCloudConfigured: () => true,
  getTestProviderName: () => overrideProvider,
}));

vi.mock('../store/useAiSettingsStore', () => ({
  useAiSettingsStore: { getState: () => storeState },
}));

vi.mock('../lib/ollamaService', () => ({
  ollamaService: { analyzeImage: (...args: any[]) => localAnalyze(...args) },
}));

vi.mock('../store/useLogStore', () => ({ appLog: vi.fn(), appWarn: vi.fn() }));

vi.mock('../lib/artifacts/visualEvidence', () => ({
  resolveVisualSource: vi.fn(),
  visualPresentationDataUrl: vi.fn(),
}));

import { describeImagesForChat, cloudNativeVisionAvailable } from '../lib/visionInput';

const IMG = 'data:image/png;base64,AAAA';

/**
 * P1-02 final closure: cloud vision is OPT-IN. A caller must supply the
 * explicit authorization AND the recipient-constrained service a live grant
 * produced. Without both, the image is read locally.
 */
function authorized(provider = serviceProvider) {
  return {
    allowCloud: true,
    allowedRecipients: [{ provider, model: 'vision-fixture-model', endpoint: provider }],
    cloudService: cloudService as any,
  };
}

beforeEach(() => {
  cloudChat.mockReset();
  localAnalyze.mockReset();
  storeState = { aiProvider: 'hybrid', cloudProvider: 'gemini' };
  serviceProvider = 'gemini';
  overrideProvider = null;
});

describe('describeImagesForChat — cloud-native vision', () => {
  it('uses the cloud model and never falls back when it answers', async () => {
    cloudChat.mockResolvedValue({ response: 'cloud reading' });
    const notices: unknown[] = [];
    const text = await describeImagesForChat([IMG], (n) => notices.push(n), authorized());
    expect(text).toBe('cloud reading');
    expect(localAnalyze).not.toHaveBeenCalled();
    expect(notices).toHaveLength(0);
  });

  it('F: a cloud failure falls back to local AND raises a visible, secret-free notice', async () => {
    cloudChat.mockRejectedValue(
      new Error('Gemini API error (403): PERMISSION_DENIED — API key not valid')
    );
    localAnalyze.mockResolvedValue('local reading');
    const notices: any[] = [];

    const text = await describeImagesForChat([IMG], (n) => notices.push(n), authorized());

    expect(text).toBe('local reading');
    expect(localAnalyze).toHaveBeenCalledTimes(1);
    expect(notices).toHaveLength(1);
    expect(notices[0].provider).toBe('gemini');
    expect(notices[0].usedProvider).toBe('local');
    // The reason is the CLASSIFIED cause, not the raw provider text.
    expect(notices[0].reason).toMatch(/401\/403|reject/i);
    // No secret material can ride out in the notice.
    expect(JSON.stringify(notices[0])).not.toMatch(/AIza|sk-[A-Za-z0-9]/);
  });

  it('an empty cloud response is also a silent downgrade and raises a notice', async () => {
    cloudChat.mockResolvedValue({ response: '   ' });
    localAnalyze.mockResolvedValue('local reading');
    const notices: any[] = [];
    const text = await describeImagesForChat([IMG], (n) => notices.push(n), authorized());
    expect(text).toBe('local reading');
    expect(notices).toHaveLength(1);
    expect(notices[0].usedProvider).toBe('local');
  });

  it('names the ATTEMPTED provider, not the stored one, under a provider mismatch', async () => {
    // Stored says openrouter (image-capable), the service is the test override on gemini.
    storeState = { aiProvider: 'hybrid', cloudProvider: 'openrouter' };
    serviceProvider = 'gemini';
    cloudChat.mockRejectedValue(new Error('Gemini API error (403): denied'));
    localAnalyze.mockResolvedValue('local reading');
    const notices: any[] = [];
    await describeImagesForChat([IMG], (n) => notices.push(n), authorized());
    expect(notices).toHaveLength(1);
    expect(notices[0].provider).toBe('gemini');
  });

  it('a non-image-capable provider stays local with no cloud attempt and no notice', async () => {
    for (const provider of ['deepseek', 'openai-compatible']) {
      cloudChat.mockClear();
      localAnalyze.mockClear();
      localAnalyze.mockResolvedValue('local reading');
      storeState = { aiProvider: 'hybrid', cloudProvider: provider };
      serviceProvider = provider;
      const notices: unknown[] = [];
      await describeImagesForChat([IMG], (n) => notices.push(n), authorized(provider));
      expect(cloudChat, `${provider} must not attempt cloud vision`).not.toHaveBeenCalled();
      expect(localAnalyze).toHaveBeenCalledTimes(1);
      expect(notices).toHaveLength(0);
    }
  });

  it('the local-only stack never touches the cloud even with a key configured', async () => {
    storeState = { aiProvider: 'ollama', cloudProvider: 'gemini' };
    localAnalyze.mockResolvedValue('local reading');
    const notices: unknown[] = [];
    await describeImagesForChat([IMG], (n) => notices.push(n), authorized());
    expect(cloudChat).not.toHaveBeenCalled();
    expect(notices).toHaveLength(0);
  });

  it('G: the isolated test-provider override forces cloud vision on a local-only stack', async () => {
    // A fresh isolated root defaults to the local stack with no image-capable
    // selection — the override is the operator's explicit cloud intent.
    storeState = { aiProvider: 'ollama', cloudProvider: 'deepseek' };
    serviceProvider = 'gemini';
    overrideProvider = 'gemini';
    cloudChat.mockResolvedValue({ response: 'gemini override reading' });
    const notices: unknown[] = [];
    const text = await describeImagesForChat([IMG], (n) => notices.push(n), authorized());
    expect(cloudChat).toHaveBeenCalledTimes(1);
    expect(text).toBe('gemini override reading');
    expect(localAnalyze).not.toHaveBeenCalled();
    expect(notices).toHaveLength(0);
  });
});

describe('describeImagesForChat — cloud image bytes are opt-in (P1-02 final closure)', () => {
  beforeEach(() => {
    cloudChat.mockResolvedValue({ response: 'cloud reading' });
    localAnalyze.mockResolvedValue('local reading');
  });

  it('no options: a configured cloud provider is NOT used and no image bytes leave', async () => {
    const text = await describeImagesForChat([IMG]);
    expect(text).toBe('local reading');
    expect(cloudChat).not.toHaveBeenCalled();
    expect(localAnalyze).toHaveBeenCalledTimes(1);
  });

  it('allowCloud without a recipient list stays local', async () => {
    const text = await describeImagesForChat([IMG], undefined, {
      allowCloud: true,
      cloudService: cloudService as any,
    });
    expect(text).toBe('local reading');
    expect(cloudChat).not.toHaveBeenCalled();
  });

  it('a recipient list without the authorized service stays local', async () => {
    const text = await describeImagesForChat([IMG], undefined, {
      allowCloud: true,
      allowedRecipients: [
        { provider: 'gemini', model: 'vision-fixture-model', endpoint: 'gemini' },
      ],
    });
    expect(text).toBe('local reading');
    expect(cloudChat).not.toHaveBeenCalled();
  });

  it('a service whose live identity differs from the grant stays local', async () => {
    serviceProvider = 'gemini';
    const text = await describeImagesForChat([IMG], undefined, {
      allowCloud: true,
      allowedRecipients: [
        { provider: 'openrouter', model: 'vision-fixture-model', endpoint: 'openrouter' },
      ],
      cloudService: cloudService as any,
    });
    expect(text).toBe('local reading');
    expect(cloudChat).not.toHaveBeenCalled();
  });

  it('multiple images with no grant make zero cloud requests', async () => {
    const text = await describeImagesForChat([IMG, IMG]);
    expect(cloudChat).not.toHaveBeenCalled();
    expect(localAnalyze).toHaveBeenCalledTimes(2);
    expect(text).toContain('[Image 1]');
    expect(text).toContain('[Image 2]');
  });
});

describe('cloudNativeVisionAvailable — the same provider gate', () => {
  it('is true only for a cloud provider that accepts images', () => {
    storeState = { aiProvider: 'hybrid', cloudProvider: 'gemini' };
    expect(cloudNativeVisionAvailable()).toBe(true);
    storeState = { aiProvider: 'hybrid', cloudProvider: 'openrouter' };
    expect(cloudNativeVisionAvailable()).toBe(true);
    storeState = { aiProvider: 'hybrid', cloudProvider: 'deepseek' };
    expect(cloudNativeVisionAvailable()).toBe(false);
    storeState = { aiProvider: 'hybrid', cloudProvider: 'openai-compatible' };
    expect(cloudNativeVisionAvailable()).toBe(false);
    storeState = { aiProvider: 'ollama', cloudProvider: 'gemini' };
    expect(cloudNativeVisionAvailable()).toBe(false);
  });
});
