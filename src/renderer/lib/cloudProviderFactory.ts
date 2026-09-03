/**
 * Cloud Provider Factory — Unified Cloud Service Abstraction
 *
 * Provides a single interface for cloud AI services that delegates to the
 * configured provider (OpenRouter or Gemini Direct) based on user settings.
 *
 * This allows seamless switching between cloud providers without changing
 * the calling code.
 *
 * Note: "Ollama Cloud" was removed as a provider option. After the migration
 * to llama.cpp for text inference, the OllamaAdapter was routing through
 * llama-server (not Ollama), causing 120s timeouts because llama-server
 * doesn't understand Ollama's :cloud models. Ollama remains available for
 * embeddings and vision.
 *
 * Usage:
 *   import { getCloudService } from './cloudProviderFactory';
 *
 *   const cloudService = getCloudService();
 *   const response = await cloudService.chat(prompt, systemPrompt, options);
 *   const isReady = cloudService.isConfigured();
 */

import { openRouterService, type ChatOptions as OpenRouterChatOptions } from './openRouterService';
import { geminiService, type ChatOptions as GeminiChatOptions } from './geminiService';
import { tauriAdapter } from './tauriAdapter';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import {
  trackAiPerformance,
  calculateOpenRouterTokens,
  calculateOpenRouterCost,
  calculateGeminiTokens,
  calculateGeminiCost,
} from './aiPerformanceTracker';

// ── Cloud Test Result Cache ───────────────────────────────────────────────────
// Written by Settings.tsx when testCloudModel() completes.
// Read by AiStatusDots so the header dots always match the Connection Status panel.
// TTL = 5 minutes — after that, AiStatusDots falls back to ping().

interface CloudTestCache {
  result: 'ok' | 'fail';
  at: number;
}

let _cloudTestCache: CloudTestCache | null = null;
const CLOUD_TEST_CACHE_TTL = 5 * 60 * 1000;

export function setCachedCloudTestResult(result: 'ok' | 'fail'): void {
  _cloudTestCache = { result, at: Date.now() };
}

export function getCachedCloudTestResult(): 'ok' | 'fail' | null {
  if (!_cloudTestCache) return null;
  if (Date.now() - _cloudTestCache.at > CLOUD_TEST_CACHE_TTL) return null;
  return _cloudTestCache.result;
}

/**
 * Authoritative cloud health check — a minimal REAL generation against the CONFIGURED
 * model (same as the Settings "Test Model"), cached. Use this (not ping()) for status
 * UI: a dead/renamed model id passes a key+connectivity ping but fails here, so this is
 * what keeps the header status dots in sync with the Settings Connection Status panel.
 * Returns null when no cloud provider is configured. Cached for CLOUD_TEST_CACHE_TTL.
 */
export async function runCloudModelTest(): Promise<'ok' | 'fail' | null> {
  const svc = getCloudServiceSync();
  if (!svc?.isConfigured?.()) return null;
  try {
    const reply = await svc.chat('Say OK', undefined, { maxTokens: 10 });
    const result: 'ok' | 'fail' = reply?.response?.trim() ? 'ok' : 'fail';
    setCachedCloudTestResult(result);
    return result;
  } catch {
    setCachedCloudTestResult('fail');
    return 'fail';
  }
}

// Ollama Cloud was removed as a cloud provider (v3.15.1). After the llama.cpp
// migration it routed :cloud models through llama-server and timed out; it also
// required the user to install/discover/maintain models manually. Cloud = OpenRouter,
// Gemini Direct, or a custom OpenAI-compatible endpoint. Local stack (aiProvider
// 'ollama' for vision/OCR/embeddings + llama.cpp for text) is unaffected.

/**
 * Unified Cloud Service interface
 * All cloud operations go through this interface
 */
export interface CloudService {
  /**
   * Send a chat request (non-streaming)
   */
  chat(prompt: string, systemPrompt?: string, options?: CloudChatOptions): Promise<CloudResponse>;

  /**
   * Stream chat response
   */
  streamChat(
    messages: Array<{ role: string; content: string }>,
    options?: CloudChatOptions
  ): AsyncGenerator<string, void, unknown>;

  /**
   * Check if the service is configured with an API key
   */
  isConfigured(): boolean;

  /**
   * Get the current model name
   */
  getModel(): string;

  /**
   * Set API key
   */
  setApiKey(key: string): void;

  /**
   * Set model
   */
  setModel(model: string): void;

  /**
   * Get the provider name for logging
   */
  getProviderName(): 'openrouter' | 'gemini' | 'openai-compatible';

  /**
   * Lightweight connectivity check — actually pings the provider endpoint.
   * Returns true only if the provider responds with a 200 (valid key + reachable).
   */
  ping(): Promise<boolean>;
}

export interface CloudChatOptions {
  model?: string;
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  /** Native tool schemas (OpenAI format) for function calling */
  tools?: object[];
  /**
   * Base64 data URLs (data:image/...;base64,...) to attach as multimodal content.
   * OpenRouter and Gemini support this; OllamaAdapter silently ignores it.
   */
  images?: string[];
}

export interface CloudResponse {
  response: string;
  model: string;
  toolCalls?: Array<{
    id?: string;
    name: string;
    args: Record<string, any>;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

/**
 * Get the currently configured cloud service based on user settings
 *
 * Reads from useAiSettingsStore to determine which provider to use.
 * Default is 'openrouter' for backward compatibility.
 */
export function getCloudService(): CloudService {
  const { cloudProvider } = useAiSettingsStore.getState();

  if (cloudProvider === 'gemini') return new GeminiAdapter();
  if (cloudProvider === 'openai-compatible') return new OpenAICompatibleAdapter();
  return new OpenRouterAdapter();
}

/**
 * The configured primary, then every OTHER cloud provider that also holds
 * valid credentials — deduplicated, in a stable order. `openai-compatible`
 * is never treated as a substitute for anyone else (it's a single custom
 * endpoint, not a swappable alternative), but it can still be tried AS the
 * primary with Gemini/OpenRouter as its fallbacks if that's what's selected.
 */
export function getCloudServicesInOrder(): CloudService[] {
  const primary = getCloudService();
  const candidates = [primary, new GeminiAdapter(), new OpenRouterAdapter()];
  const seen = new Set<string>();
  const ordered: CloudService[] = [];
  for (const svc of candidates) {
    const name = svc.getProviderName();
    if (seen.has(name)) continue;
    seen.add(name);
    if (svc.isConfigured()) ordered.push(svc);
  }
  return ordered;
}

/**
 * Cloud-to-cloud-to-local stability chain (v3.39.0): the user's configured
 * provider running out of quota (a daily free-tier cap, say) used to mean
 * every request quietly downgraded straight to the local CPU model, even
 * when a second cloud provider sat configured and unused. This tries the
 * primary, then any other configured cloud provider, before the CALLER's
 * own local fallback (routedChat.ts, agentController.ts, planningLayer.ts)
 * ever needs to run — cloud backs up cloud; local is the last resort.
 *
 * Use this for real operational chat/plan calls. Keep `getCloudService()`
 * (unwrapped, single-provider) for anything that must test or report on ONE
 * SPECIFIC provider — Settings' "Test Model" button and the header status
 * dots would be lying about which provider actually answered if this
 * silently substituted a different one on failure.
 */
export function getCloudServiceWithFallback(): CloudService {
  const services = getCloudServicesInOrder();
  if (services.length <= 1) return services[0] ?? getCloudService();
  return new FallbackCloudService(services);
}

class FallbackCloudService implements CloudService {
  constructor(private readonly services: CloudService[]) {}

  // Representative of the PRIMARY candidate — these are identity/config
  // getters and setters, not "make a request" calls, so there is nothing to
  // retry across providers here.
  isConfigured(): boolean {
    return this.services.some((s) => s.isConfigured());
  }
  getModel(): string {
    return this.services[0]?.getModel() ?? '';
  }
  setApiKey(key: string): void {
    this.services[0]?.setApiKey(key);
  }
  setModel(model: string): void {
    this.services[0]?.setModel(model);
  }
  getProviderName(): 'openrouter' | 'gemini' | 'openai-compatible' {
    return this.services[0]?.getProviderName() ?? 'openrouter';
  }
  ping(): Promise<boolean> {
    return this.services[0]?.ping() ?? Promise.resolve(false);
  }

  async chat(prompt: string, systemPrompt?: string, options?: CloudChatOptions): Promise<CloudResponse> {
    let lastError: unknown;
    for (const svc of this.services) {
      try {
        return await svc.chat(prompt, systemPrompt, options);
      } catch (e) {
        lastError = e;
        console.warn(`[CloudFallback] ${svc.getProviderName()} chat failed — trying next candidate`, e);
      }
    }
    throw lastError ?? new Error('No cloud provider configured');
  }

  async *streamChat(
    messages: Array<{ role: string; content: string }>,
    options?: CloudChatOptions
  ): AsyncGenerator<string, void, unknown> {
    let lastError: unknown;
    for (const svc of this.services) {
      let startedYielding = false;
      try {
        for await (const chunk of svc.streamChat(messages, options)) {
          startedYielding = true;
          yield chunk;
        }
        return;
      } catch (e) {
        lastError = e;
        // Once any output has reached the caller, splicing in a second
        // provider's continuation would produce a garbled, duplicated
        // answer — a mid-stream failure propagates exactly as it did before
        // this wrapper existed, letting the caller's own local fallback run.
        if (startedYielding) throw e;
        console.warn(`[CloudFallback] ${svc.getProviderName()} stream failed before any output — trying next candidate`, e);
      }
    }
    throw lastError ?? new Error('No cloud provider configured');
  }
}

/**
 * Get cloud service synchronously (without React) - uses last known value
 * Useful for non-React contexts
 */
let cachedCloudProvider: 'openrouter' | 'gemini' | 'openai-compatible' = 'openrouter';

export function setCachedCloudProvider(provider: 'openrouter' | 'gemini' | 'openai-compatible'): void {
  cachedCloudProvider = provider;
}

export function getCloudServiceSync(): CloudService {
  if (cachedCloudProvider === 'gemini') {
    return new GeminiAdapter();
  }
  if (cachedCloudProvider === 'openai-compatible') {
    return new OpenAICompatibleAdapter();
  }
  return new OpenRouterAdapter();
}

/**
 * OpenAI-Compatible Adapter — speaks the OpenAI /v1/chat/completions REST API.
 *
 * Works with: OpenAI, LM Studio, Groq, vLLM, llama.cpp server, LocalAI,
 * Azure OpenAI, Mistral AI, Together AI, and any other OpenAI-compatible server.
 *
 * NOTE: fetch() calls go directly from the Tauri WebView renderer. For local
 * servers (e.g., http://localhost:1234) this works fine inside the Tauri window
 * because Tauri's WebView has fewer CORS restrictions than a browser. For remote
 * endpoints the same rules as openRouterService apply.
 */
class OpenAICompatibleAdapter implements CloudService {
  private get settings() {
    return useAiSettingsStore.getState();
  }

  private get baseUrl(): string {
    return this.settings.customEndpointUrl.replace(/\/$/, '') || 'https://api.openai.com/v1';
  }

  private get apiKey(): string {
    return this.settings.customEndpointApiKey || 'no-key';
  }

  private get model(): string {
    return this.settings.customEndpointModel || 'gpt-4o';
  }

  async chat(
    prompt: string,
    systemPrompt?: string,
    options?: CloudChatOptions
  ): Promise<CloudResponse> {
    const messages: Array<{ role: string; content: string }> = [];
    if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
    messages.push({ role: 'user', content: prompt });

    const body: Record<string, unknown> = {
      model: options?.model || this.model,
      messages,
      temperature: options?.temperature ?? 0.4,
      max_tokens: options?.maxTokens ?? 2000,
    };
    if (options?.tools?.length) {
      body.tools = options.tools;
      body.tool_choice = 'auto';
    }

    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const err = await res.text().catch(() => res.statusText);
      throw new Error(`OpenAI-compatible endpoint error ${res.status}: ${err}`);
    }

    const data = await res.json() as {
      choices: Array<{
        message: {
          content: string | null;
          tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>;
        };
      }>;
      usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
      model?: string;
    };

    const choice = data.choices[0];
    const toolCalls = choice.message.tool_calls?.map((tc) => ({
      id: tc.id,
      name: tc.function.name,
      args: (() => { try { return JSON.parse(tc.function.arguments); } catch { return {}; } })(),
    }));

    return {
      response: choice.message.content ?? '',
      model: data.model || (options?.model || this.model),
      toolCalls,
      usage: data.usage,
    };
  }

  async *streamChat(
    messages: Array<{ role: string; content: string }>,
    options?: CloudChatOptions
  ): AsyncGenerator<string, void, unknown> {
    const body: Record<string, unknown> = {
      model: options?.model || this.model,
      messages,
      temperature: options?.temperature ?? 0.4,
      max_tokens: options?.maxTokens ?? 2000,
      stream: true,
    };
    if (options?.tools?.length) {
      body.tools = options.tools;
      body.tool_choice = 'auto';
    }

    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify(body),
    });

    if (!res.ok || !res.body) {
      const err = await res.text().catch(() => res.statusText);
      throw new Error(`OpenAI-compatible stream error ${res.status}: ${err}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.replace(/^data: /, '').trim();
        if (!trimmed || trimmed === '[DONE]') continue;
        try {
          const chunk = JSON.parse(trimmed) as { choices: Array<{ delta?: { content?: string } }> };
          const delta = chunk.choices[0]?.delta?.content;
          if (delta) yield delta;
        } catch {
          // malformed chunk — skip
        }
      }
    }
  }

  isConfigured(): boolean {
    return !!this.settings.customEndpointUrl.trim();
  }

  getModel(): string {
    return this.model;
  }

  setApiKey(key: string): void {
    useAiSettingsStore.getState().updateSettings({ customEndpointApiKey: key });
  }

  setModel(model: string): void {
    useAiSettingsStore.getState().updateSettings({ customEndpointModel: model });
  }

  getProviderName(): 'openai-compatible' {
    return 'openai-compatible';
  }

  async ping(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/models`, {
        headers: { Authorization: `Bearer ${this.apiKey}` },
        signal: AbortSignal.timeout(5000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }
}

/**
 * OpenRouter Adapter — wraps openRouterService to match CloudService interface
 */
class OpenRouterAdapter implements CloudService {
  chat(prompt: string, systemPrompt?: string, options?: CloudChatOptions): Promise<CloudResponse> {
    return trackAiPerformance(
      'openrouter',
      options?.model || openRouterService.getModel(),
      'chat',
      () => openRouterService.chat(prompt, systemPrompt, options as OpenRouterChatOptions),
      (response) => calculateOpenRouterTokens(response) || 0,
      (response) =>
        calculateOpenRouterCost(response, options?.model || openRouterService.getModel()) || 0
    );
  }

  async *streamChat(
    messages: Array<{ role: string; content: string }>,
    options?: CloudChatOptions
  ): AsyncGenerator<string, void, unknown> {
    // For streaming, we track performance differently since we don't get a complete response object
    const model = options?.model || openRouterService.getModel();

    try {
      const generator = openRouterService.streamChat(messages, options as OpenRouterChatOptions);
      let responseText = '';

      // Collect the full response for performance tracking
      const wrappedGenerator = async function* () {
        try {
          for await (const chunk of generator) {
            responseText += chunk;
            yield chunk;
          }
        } finally {
          // Record performance after streaming completes
          await trackAiPerformance(
            'openrouter',
            model,
            'stream_chat',
            async () => ({ response: responseText, model }),
            () =>
              calculateOpenRouterTokens({
                usage: { total_tokens: Math.ceil(responseText.length / 4) },
              }) || 0,
            () =>
              calculateOpenRouterCost(
                { usage: { total_tokens: Math.ceil(responseText.length / 4) } },
                model
              ) || 0
          ).catch(console.warn); // Don't throw in finally block
        }
      };

      yield* wrappedGenerator();
    } catch (error) {
      // Record failed streaming attempt
      trackAiPerformance(
        'openrouter',
        model,
        'stream_chat',
        async () => {
          throw error;
        },
        undefined,
        undefined
      ).catch(console.warn);
      throw error;
    }
  }

  isConfigured(): boolean {
    return openRouterService.isConfigured();
  }

  getModel(): string {
    return openRouterService.getModel();
  }

  setApiKey(key: string): void {
    openRouterService.setApiKey(key);
  }

  setModel(model: string): void {
    openRouterService.setModel(model);
  }

  getProviderName(): 'openrouter' | 'gemini' {
    return 'openrouter';
  }

  async ping(): Promise<boolean> {
    if (!openRouterService.isConfigured()) return false;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const res = await fetch('https://openrouter.ai/api/v1/models?limit=1', {
        headers: { Authorization: `Bearer ${(openRouterService as any).apiKey ?? ''}` },
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      return res.ok;
    } catch {
      return false;
    }
  }
}

/**
 * Gemini Adapter — wraps geminiService to match CloudService interface
 */
class GeminiAdapter implements CloudService {
  chat(prompt: string, systemPrompt?: string, options?: CloudChatOptions): Promise<CloudResponse> {
    return trackAiPerformance(
      'gemini',
      options?.model || geminiService.getModel(),
      'chat',
      () => geminiService.chat(prompt, systemPrompt, options as GeminiChatOptions),
      (response) => calculateGeminiTokens(response) || 0,
      (response) => calculateGeminiCost(response, options?.model || geminiService.getModel()) || 0
    );
  }

  async *streamChat(
    messages: Array<{ role: string; content: string }>,
    options?: CloudChatOptions
  ): AsyncGenerator<string, void, unknown> {
    // For streaming, track performance after completion
    const model = options?.model || geminiService.getModel();

    try {
      const generator = geminiService.streamChat(messages, options as GeminiChatOptions);
      let responseText = '';

      const wrappedGenerator = async function* () {
        try {
          for await (const chunk of generator) {
            responseText += chunk;
            yield chunk;
          }
        } finally {
          // Record performance after streaming completes
          await trackAiPerformance(
            'gemini',
            model,
            'stream_chat',
            async () => ({ response: responseText, model }),
            () =>
              calculateGeminiTokens({
                usage: { totalTokenCount: Math.ceil(responseText.length / 4) },
              }) || 0,
            () =>
              calculateGeminiCost(
                { usage: { totalTokenCount: Math.ceil(responseText.length / 4) } },
                model
              ) || 0
          ).catch(console.warn);
        }
      };

      yield* wrappedGenerator();
    } catch (error) {
      // Record failed streaming attempt
      trackAiPerformance(
        'gemini',
        model,
        'stream_chat',
        async () => {
          throw error;
        },
        undefined,
        undefined
      ).catch(console.warn);
      throw error;
    }
  }

  isConfigured(): boolean {
    return geminiService.isConfigured();
  }

  getModel(): string {
    return geminiService.getModel();
  }

  setApiKey(key: string): void {
    geminiService.setApiKey(key);
  }

  setModel(model: string): void {
    geminiService.setModel(model);
  }

  getProviderName(): 'openrouter' | 'gemini' {
    return 'gemini';
  }

  async ping(): Promise<boolean> {
    if (!geminiService.isConfigured()) return false;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const apiKey = (geminiService as any).apiKey ?? '';
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}&pageSize=1`,
        { signal: ctrl.signal }
      );
      clearTimeout(timer);
      return res.ok;
    } catch {
      return false;
    }
  }
}

/**
 * Load cloud service credentials and models from the Rust DB and apply them to
 * the in-memory service singletons.
 *
 * BOTH provider keys are always set (not gated on the current cloudProvider) so
 * the user can switch between providers mid-session without needing a save or
 * restart. This is the single source of truth for cloud service initialization
 * and should be called:
 *   1. In agentController._doInitialize()  — covers every page load
 *   2. In ChatInterface.tsx useEffect      — redundant but harmless, keeps in sync
 */
export async function initCloudServicesFromDB(): Promise<void> {
  try {
    const settings = await tauriAdapter.invoke<any>('settings:get', undefined);
    if (!settings) return;

    // --- OpenRouter ---
    if (settings.openRouterApiKey) {
      openRouterService.setApiKey(settings.openRouterApiKey);
    }
    if (settings.openRouterModel) {
      const OR_DEFAULT = 'google/gemini-3.1-flash-lite';
      const correctedORModel = (settings.openRouterModel as string)
        .replace('arcee-ai/arcee-trinity-large-preview:free', OR_DEFAULT)
        .replace('arcee-ai/trinity-large-preview:free', OR_DEFAULT)
        .replace('arcee-ai/arcee-trinity-mini:free', OR_DEFAULT)
        .replace('arcee-ai/trinity-mini:free', OR_DEFAULT)
        .replace('nousresearch/hermes-3-llama-3.1-405b:free', OR_DEFAULT)
        .replace('google/gemini-flash-2.0', OR_DEFAULT)
        // OpenRouter retired the Gemini 2.5 line (moved to 3.x) — auto-heal saved
        // dead ids so cloud mode keeps working without the user re-picking a model.
        // flash-lite replacement MUST precede the flash one (substring) to avoid
        // mangling "...flash-lite" into "...3.5-flash-lite".
        .replace('google/gemini-2.5-flash-lite', 'google/gemini-3.1-flash-lite')
        .replace('google/gemini-2.5-flash', 'google/gemini-3.5-flash');
      openRouterService.setModel(correctedORModel);
    }

    // --- Gemini Direct ---
    if (settings.geminiApiKey) {
      geminiService.setApiKey(settings.geminiApiKey);
    }
    if (settings.geminiModel) {
      // Current free-tier-friendly default. Google retired/superseded the 2.x/1.5
      // preview line with Gemini 3.x; migrate any saved old id up to the current
      // flash-lite so direct-Gemini free-tier mode keeps working and stays current.
      // ORDER MATTERS: replace more-specific suffixes before their substrings, and
      // flash-lite before flash (flash is a substring of flash-lite).
      const GEM_DEFAULT = 'gemini-3.1-flash-lite';
      const migratedGeminiModel = (settings.geminiModel as string)
        .replace('gemini-2.5-flash-preview-05-20', GEM_DEFAULT)
        .replace('gemini-2.5-flash-lite-preview-06-17', GEM_DEFAULT)
        .replace('gemini-2.0-flash-exp', GEM_DEFAULT)
        .replace('gemini-2.0-flash-001', GEM_DEFAULT)
        .replace('gemini-2.0-flash-lite', GEM_DEFAULT)
        .replace('gemini-2.0-flash', GEM_DEFAULT)
        .replace('gemini-1.5-flash-8b', GEM_DEFAULT)
        .replace('gemini-1.5-flash', GEM_DEFAULT)
        .replace('gemini-2.5-flash-lite', GEM_DEFAULT)
        .replace('gemini-2.5-flash', 'gemini-3.5-flash');
      geminiService.setModel(migratedGeminiModel);
    }

    // --- Cached provider ---
    if (settings.cloudProvider) {
      setCachedCloudProvider(settings.cloudProvider as 'openrouter' | 'gemini' | 'openai-compatible');
    }

    console.log(
      '[CloudProviderFactory] Cloud services initialized from DB. Provider:',
      settings.cloudProvider || 'openrouter'
    );
  } catch (e) {
    // Non-fatal — app continues with in-memory defaults
    console.warn('[CloudProviderFactory] initCloudServicesFromDB failed:', e);
  }
}

/**
 * Helper to check if any cloud provider is configured
 */
export function isAnyCloudConfigured(): boolean {
  const { cloudProvider } = useAiSettingsStore.getState();
  if (cloudProvider === 'openai-compatible') return new OpenAICompatibleAdapter().isConfigured();
  return openRouterService.isConfigured() || geminiService.isConfigured();
}

/**
 * Helper to get the currently configured provider name
 */
export function getCurrentProviderName(): string {
  const { cloudProvider } = useAiSettingsStore.getState();
  return cloudProvider;
}
