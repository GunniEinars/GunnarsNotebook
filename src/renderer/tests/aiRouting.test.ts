/**
 * Routing policy tests.
 *
 * These exist because the qwen3:4b → qwen3.5:4b migration broke four places that each
 * guessed which backend serves a model, and the whole 273-test suite stayed green while
 * the Atlas loop was unable to run. The point of these tests is not the two-line functions
 * in aiRouting.ts — it is the INVARIANT that nothing sends the llama-server model to Ollama.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  modelBackend,
  isLlamaServerModel,
  ollamaServedModels,
  cloudEnabled,
  cloudAvailable,
  isLocalOnly,
  isHybrid,
} from '../lib/aiRouting';
import { MODELS } from '../lib/models';
import { useAiSettingsStore } from '../store/useAiSettingsStore';

vi.mock('../lib/cloudProviderFactory', () => ({
  isAnyCloudConfigured: vi.fn(() => true),
}));
import { isAnyCloudConfigured } from '../lib/cloudProviderFactory';

function setProvider(aiProvider: string) {
  useAiSettingsStore.setState({ aiProvider } as any);
}

describe('modelBackend — the backend split', () => {
  it('routes the main brain to llama-server, not Ollama', () => {
    expect(modelBackend(MODELS.foreground)).toBe('llamacpp');
    expect(isLlamaServerModel(MODELS.foreground)).toBe(true);
  });

  it('routes vision, OCR and embeddings to Ollama', () => {
    expect(modelBackend(MODELS.vision)).toBe('ollama');
    expect(modelBackend(MODELS.ocr)).toBe('ollama');
    expect(modelBackend(MODELS.embedding)).toBe('ollama');
  });

  it('degrades an unknown model to Ollama, which can enumerate and pull', () => {
    expect(modelBackend('some-model-nobody-has-heard-of:7b')).toBe('ollama');
  });

  it('does not confuse a cloud tag that merely shares the foreground prefix', () => {
    // Regression: checkHealth used to prefix-match `qwen3.5` and so treated the unrelated
    // Ollama tag `qwen3.5:397b-cloud` as proof the local main brain was present.
    expect(modelBackend('qwen3.5:397b-cloud')).toBe('ollama');
    expect(isLlamaServerModel('qwen3.5:397b-cloud')).toBe(false);
  });

  it('never lists the llama-server model among the Ollama-served models', () => {
    // Regression: selfAnnealAgent listed the GGUF in REQUIRED_MODELS and raised a
    // user-facing "Missing AI Models" alert offering `ollama pull qwen3.5:4b`.
    expect(ollamaServedModels()).not.toContain(MODELS.foreground);
    for (const m of ollamaServedModels()) {
      expect(modelBackend(m)).toBe('ollama');
    }
  });
});

describe('cloud routing policy', () => {
  beforeEach(() => {
    vi.mocked(isAnyCloudConfigured).mockReturnValue(true);
  });

  it('treats openrouter and hybrid as cloud-enabled, ollama as local-only', () => {
    setProvider('openrouter');
    expect(cloudEnabled()).toBe(true);

    setProvider('hybrid');
    expect(cloudEnabled()).toBe(true);

    setProvider('ollama');
    expect(cloudEnabled()).toBe(false);
    expect(isLocalOnly()).toBe(true);
  });

  it('separates "configured to use cloud" from "cloud is actually usable"', () => {
    setProvider('openrouter');
    vi.mocked(isAnyCloudConfigured).mockReturnValue(false);
    expect(cloudEnabled()).toBe(true); // intent
    expect(cloudAvailable()).toBe(false); // reality — no key
  });

  it('never reports cloud available in the fully-local stack', () => {
    setProvider('ollama');
    vi.mocked(isAnyCloudConfigured).mockReturnValue(true);
    expect(cloudAvailable()).toBe(false);
  });

  it('distinguishes hybrid from always-cloud', () => {
    setProvider('hybrid');
    expect(isHybrid()).toBe(true);
    setProvider('openrouter');
    expect(isHybrid()).toBe(false);
  });
});

describe('health cache is Ollama-only', () => {
  // Regression: executeChatRequest called updateHealthCache(model) on success. Once the main
  // brain moved to llama-server that wrote a fabricated Ollama status — availableModels became
  // ['qwen3.5:4b'], erasing the models Ollama actually serves. checkHealth then reported
  // vision/OCR/embeddings missing and selfAnnealAgent nagged the user to `ollama pull` them.
  it('treats a llama-server success as telling us nothing about Ollama', () => {
    expect(isLlamaServerModel(MODELS.foreground)).toBe(true);
    // The guard keys off exactly this predicate, so the Ollama-served models must not match it.
    for (const m of ollamaServedModels()) {
      expect(isLlamaServerModel(m)).toBe(false);
    }
  });
});
