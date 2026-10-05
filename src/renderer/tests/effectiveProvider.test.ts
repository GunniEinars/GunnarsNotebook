import { describe, it, expect } from 'vitest';
import { cloudProviderLabel, effectiveProviderLabel } from '../lib/effectiveProvider';

describe('effectiveProviderLabel — the label must match the provider that answers', () => {
  it('a Gemini cloud configuration is labelled Gemini, not OpenRouter', () => {
    expect(effectiveProviderLabel('openrouter', 'gemini')).toBe('GEMINI DIRECT');
  });
  it('a DeepSeek cloud configuration is labelled DeepSeek Direct', () => {
    expect(effectiveProviderLabel('openrouter', 'deepseek')).toBe('DEEPSEEK DIRECT');
  });
  it('a custom endpoint is labelled Custom Endpoint', () => {
    expect(effectiveProviderLabel('openrouter', 'openai-compatible')).toBe('CUSTOM ENDPOINT');
  });
  it('a real OpenRouter configuration is labelled OpenRouter', () => {
    expect(effectiveProviderLabel('openrouter', 'openrouter')).toBe('OPENROUTER');
  });
  it('an unrecognised provider defaults to OpenRouter, never a wrong brand', () => {
    expect(cloudProviderLabel('something-else')).toBe('OPENROUTER');
    expect(cloudProviderLabel(undefined)).toBe('OPENROUTER');
  });
  it('fully-local mode is local regardless of cloud config', () => {
    expect(effectiveProviderLabel('ollama', 'gemini')).toBe('LOCAL LLAMA.CPP');
  });
  it('hybrid reports the cloud provider it will use', () => {
    expect(effectiveProviderLabel('hybrid', 'gemini')).toBe('GEMINI DIRECT');
  });
  it('regression: an OpenRouter-only assumption is impossible', () => {
    // The old badge rendered `aiProvider === 'openrouter' ? "OpenRouter Cloud"`,
    // which was TRUE for a Gemini configuration. This must never match again.
    const gemini = effectiveProviderLabel('openrouter', 'gemini');
    expect(gemini).not.toBe('OPENROUTER');
    expect(gemini).not.toContain('OpenRouter');
  });
});
