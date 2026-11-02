/**
 * The intended default cloud route, and the precedence that keeps it from
 * overwriting a user's own choice.
 */

import { describe, expect, it } from 'vitest';
import {
  INTENDED_DEFAULT_CLOUD_MODEL,
  INTENDED_DEFAULT_CLOUD_PROVIDER,
  INTENDED_DIRECT_MODEL,
  resolveCloudSelection,
  resolveOpenRouterModel,
} from '../lib/defaultCloudRoute';
import { AI_SETTINGS_DEFAULTS } from '../store/useAiSettingsStore';
import { DEEPSEEK_DEFAULT_MODEL } from '../lib/cloudProviderFactory';

describe('intended default cloud route', () => {
  it('pins the DeepSeek V4.1 Flash 1017 OpenRouter snapshot', () => {
    expect(INTENDED_DEFAULT_CLOUD_PROVIDER).toBe('openrouter');
    expect(INTENDED_DEFAULT_CLOUD_MODEL).toBe('deepseek/deepseek-v4.1-flash-1017');
    // DeepSeek Direct names the same model on the vendor API. The leaf module
    // cannot import the factory (that would be a cycle), so the guard lives
    // here: the two ids must never drift.
    expect(INTENDED_DIRECT_MODEL).toBe('deepseek-flash');
    expect(INTENDED_DIRECT_MODEL).toBe(DEEPSEEK_DEFAULT_MODEL);
  });

  it('a fresh profile starts cloud-first', () => {
    expect(AI_SETTINGS_DEFAULTS.aiProvider).toBe('openrouter');
    expect(AI_SETTINGS_DEFAULTS.cloudProvider).toBe('openrouter');
  });

  it('an UNCONFIGURED OpenRouter selection resolves to the intended default', () => {
    const selection = resolveCloudSelection({
      cloudProvider: 'openrouter',
      openRouterModel: null,
    });
    expect(selection).toEqual({
      provider: 'openrouter',
      model: INTENDED_DEFAULT_CLOUD_MODEL,
      source: 'unconfigured-default',
    });
  });

  it('an explicit OpenRouter model always wins', () => {
    const selection = resolveCloudSelection({
      cloudProvider: 'openrouter',
      openRouterModel: 'z-ai/glm-5.3-flash',
    });
    expect(selection.model).toBe('z-ai/glm-5.3-flash');
    expect(selection.source).toBe('explicit');
  });

  it('an explicit Gemini choice is never replaced', () => {
    expect(
      resolveCloudSelection({
        cloudProvider: 'gemini',
        geminiModel: 'gemini-3.5-flash',
        openRouterModel: null,
      })
    ).toEqual({ provider: 'gemini', model: 'gemini-3.5-flash', source: 'explicit' });
  });

  it('an explicit DeepSeek Direct choice resolves to its own canonical id', () => {
    expect(
      resolveCloudSelection({ cloudProvider: 'deepseek', deepseekModel: 'deepseek-flash' })
    ).toEqual({ provider: 'deepseek', model: 'deepseek-flash', source: 'explicit' });
  });

  it('a custom endpoint keeps its own model', () => {
    expect(
      resolveCloudSelection({
        cloudProvider: 'openai-compatible',
        customEndpointModel: 'qwen2.5-72b',
      })
    ).toEqual({ provider: 'openai-compatible', model: 'qwen2.5-72b', source: 'explicit' });
  });

  it('the production selection (deepseek/deepseek-flash) is explicit, not defaulted', () => {
    const selection = resolveCloudSelection({
      cloudProvider: 'deepseek',
      deepseekModel: 'deepseek-flash',
      openRouterModel: 'deepseek/deepseek-v4.1-flash-1017',
    });
    expect(selection.provider).toBe('deepseek');
    expect(selection.source).toBe('explicit');
  });

  it('resolveOpenRouterModel only fills an empty stored value', () => {
    expect(resolveOpenRouterModel('')).toBe(INTENDED_DEFAULT_CLOUD_MODEL);
    expect(resolveOpenRouterModel(null)).toBe(INTENDED_DEFAULT_CLOUD_MODEL);
    expect(resolveOpenRouterModel('google/gemini-3.1-flash-lite')).toBe(
      'google/gemini-3.1-flash-lite'
    );
  });
});
