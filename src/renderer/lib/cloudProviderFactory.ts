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

// ── Ollama Health Cache ────────────────────────────────────────────────────────
// Provides a cached health check for OllamaAdapter.isConfigured() so it doesn't
// block the UI with a synchronous network call. TTL = 30 seconds.

interface OllamaHealthState {
  healthy: boolean;
  timestamp: number | null;
  checking: boolean;
}

const ollamaHealthCache: OllamaHealthState = {
  healthy: true, // Optimistic default — assume healthy until proven otherwise
  timestamp: null,
  checking: false,
};

async function checkOllamaHealth(): Promise<void> {
  if (ollamaHealthCache.checking) return; // Prevent concurrent checks
  ollamaHealthCache.checking = true;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const data = await invoke('ollama_health_check');
    ollamaHealthCache.healthy = !!data;
    ollamaHealthCache.timestamp = Date.now();
  } catch {
    ollamaHealthCache.healthy = false;
    ollamaHealthCache.timestamp = Date.now();
  } finally {
    ollamaHealthCache.checking = false;
  }
}

/** Force-refresh the Ollama health cache (e.g., when user selects Ollama Cloud in Settings) */
export async function refreshOllamaCloudHealth(): Promise<boolean> {
  await checkOllamaHealth();
  return ollamaHealthCache.healthy;
}

/** Get the current cached Ollama health status */
export function getOllamaCloudHealthStatus(): { healthy: boolean; lastChecked: number | null } {
  return { healthy: ollamaHealthCache.healthy, lastChecked: ollamaHealthCache.timestamp };
}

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
  getProviderName(): 'openrouter' | 'gemini' | 'ollama' | 'openai-compatible';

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
  if (cloudProvider === 'ollama') return new OllamaAdapter();
  if (cloudProvider === 'openai-compatible') return new OpenAICompatibleAdapter();
  return new OpenRouterAdapter();
}

/**
 * Get cloud service synchronously (without React) - uses last known value
 * Useful for non-React contexts
 */
let cachedCloudProvider: 'openrouter' | 'gemini' | 'ollama' | 'openai-compatible' = 'openrouter';

export function setCachedCloudProvider(provider: 'openrouter' | 'gemini' | 'ollama' | 'openai-compatible'): void {
  cachedCloudProvider = provider;
}

export function getCloudServiceSync(): CloudService {
  if (cachedCloudProvider === 'gemini') {
    return new GeminiAdapter();
  }
  if (cachedCloudProvider === 'ollama') {
    return new OllamaAdapter();
  }
  if (cachedCloudProvider === 'openai-compatible') {
    return new OpenAICompatibleAdapter();
  }
  return new OpenRouterAdapter();
}

/**
 * Ollama Cloud Adapter — uses native Ollama API for cloud models
 *
 * Routes through the `ollama_cloud_stream_chat` Tauri command which talks
 * directly to Ollama at localhost:11434 (NOT through llama-server).
 * This correctly supports Ollama cloud models like `minimax-m2.7:cloud`.
 */
class OllamaAdapter implements CloudService {
  private currentModel: string = '';

  private resolveModel(override?: string): string {
    if (override) return override;
    if (this.currentModel) return this.currentModel;
    return useAiSettingsStore.getState().ollamaCloudModel || 'minimax-m2.7:cloud';
  }

  chat(prompt: string, systemPrompt?: string, _options?: CloudChatOptions): Promise<CloudResponse> {
    const model = this.resolveModel(_options?.model);
    const messages = this.buildMessages(prompt, systemPrompt);

    return trackAiPerformance(
      'ollama',
      model,
      'chat',
      async () => {
        const chunks: string[] = [];
        const iter = this.streamChat(messages, {
          maxTokens: _options?.maxTokens || 2000,
        });
        for await (const chunk of iter) {
          chunks.push(chunk);
        }
        const responseText = chunks.join('');
        return { response: responseText, model };
      },
      (result) => Math.ceil((result?.response?.length || 0) / 4) || 0
    );
  }

  async *streamChat(
    messages: Array<{ role: string; content: string }>,
    options?: CloudChatOptions
  ): AsyncGenerator<string, void, unknown> {
    const model = this.resolveModel(options?.model);

    try {
      const streamId = `oc_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
      const tokenQueue: string[] = [];
      let tokenCallback: ((token: string) => void) | null = null;
      let isDone = false;
      let streamError: Error | null = null;

      // Listen for Tauri events — same event names as ai_stream_chat
      const unlistenToken = await tauriAdapter.listen(
        'ai-stream-token',
        (event: any) => {
          if (event.payload.streamId === streamId) {
            const tok: string = event.payload.token ?? '';
            if (tok) {
              tokenQueue.push(tok);
            }
            if (tokenCallback) {
              tokenCallback(tok);
              tokenCallback = null;
            }
          }
        }
      );

      const unlistenDone = await tauriAdapter.listen(
        'ai-stream-done',
        (event: any) => {
          if (event.payload.streamId === streamId) {
            isDone = true;
            if (tokenCallback) {
              tokenCallback('');
              tokenCallback = null;
            }
          }
        }
      );

      const unlistenError = await tauriAdapter.listen(
        'ai-stream-error',
        (event: any) => {
          if (event.payload.streamId === streamId) {
            isDone = true;
            streamError = new Error(event.payload.error);
            if (tokenCallback) {
              tokenCallback('');
              tokenCallback = null;
            }
          }
        }
      );

      // Start the stream via Tauri IPC — uses ollama_cloud_stream_chat
      // which talks directly to Ollama at localhost:11434 (NOT llama-server)
      tauriAdapter
        .invoke('ollama_cloud_stream_chat', {
          model,
          messages,
          streamId,
          numPredict: options?.maxTokens || 2000,
          temperature: 0.7,
        })
        .catch((err: any) => {
          isDone = true;
          streamError = err;
          if (tokenCallback) {
            tokenCallback('');
            tokenCallback = null;
          }
        });

      let responseText = '';

      try {
        const STREAM_TIMEOUT = 600000; // 10 min hard limit
        const LOAD_TIMEOUT = 120000; // 120s for first token (cloud models need time)
        const TOKEN_TIMEOUT = 30000; // 30s between tokens
        const startTime = Date.now();
        let firstTokenArrived = false;
        let lastTokenTime = Date.now();

        while (!isDone || tokenQueue.length > 0) {
          const now = Date.now();
          if (now - startTime > STREAM_TIMEOUT) break;
          if (!firstTokenArrived && now - lastTokenTime > LOAD_TIMEOUT) break;
          if (firstTokenArrived && now - lastTokenTime > TOKEN_TIMEOUT) break;
          if (streamError) throw streamError;

          if (tokenQueue.length > 0) {
            const tok = tokenQueue.shift()!;
            if (tok) {
              firstTokenArrived = true;
              lastTokenTime = Date.now();
              responseText += tok;
              yield tok;
            }
          } else if (!isDone) {
            await new Promise<void>((resolve) => {
              tokenCallback = () => resolve();
              setTimeout(resolve, 100);
            });
          }
        }
      } finally {
        unlistenToken();
        unlistenDone();
        unlistenError();

        // Record performance
        if (responseText) {
          trackAiPerformance(
            'ollama',
            model,
            'stream_chat',
            async () => ({ response: responseText, model }),
            () => Math.ceil(responseText.length / 4)
          ).catch(console.warn);
        }
      }
    } catch (error) {
      trackAiPerformance(
        'ollama',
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
    // Ollama Cloud doesn't need an API key, but does need Ollama running.
    // Use cached health status with 30s TTL to avoid blocking the UI.
    // On first call or after TTL expiry, optimistically return true and
    // trigger an async health check that updates the cache.
    const now = Date.now();
    if (ollamaHealthCache.timestamp && now - ollamaHealthCache.timestamp < 30000) {
      return ollamaHealthCache.healthy;
    }
    // Trigger async health check (non-blocking)
    checkOllamaHealth();
    // Return last known state, or true if we haven't checked yet
    return ollamaHealthCache.healthy;
  }

  async ping(): Promise<boolean> {
    // Ollama cloud = local Ollama, reuse the IPC health check
    try {
      await tauriAdapter.invoke<any>('ollama_health_check');
      return true;
    } catch {
      return false;
    }
  }

  getModel(): string {
    return this.resolveModel();
  }

  setApiKey(_key: string): void {
    // No API key needed for Ollama Cloud
  }

  setModel(model: string): void {
    this.currentModel = model;
  }

  getProviderName(): 'ollama' {
    return 'ollama';
  }

  private buildMessages(
    prompt: string,
    systemPrompt?: string
  ): Array<{ role: string; content: string }> {
    const messages: Array<{ role: string; content: string }> = [];
    if (systemPrompt) {
      messages.push({ role: 'system', content: systemPrompt });
    }
    messages.push({ role: 'user', content: prompt });
    return messages;
  }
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
      const OR_DEFAULT = 'google/gemini-2.5-flash-lite';
      const correctedORModel = (settings.openRouterModel as string)
        .replace('arcee-ai/arcee-trinity-large-preview:free', OR_DEFAULT)
        .replace('arcee-ai/trinity-large-preview:free', OR_DEFAULT)
        .replace('arcee-ai/arcee-trinity-mini:free', OR_DEFAULT)
        .replace('arcee-ai/trinity-mini:free', OR_DEFAULT)
        .replace('nousresearch/hermes-3-llama-3.1-405b:free', OR_DEFAULT)
        .replace('google/gemini-flash-2.0', OR_DEFAULT);
      openRouterService.setModel(correctedORModel);
    }

    // --- Gemini Direct ---
    if (settings.geminiApiKey) {
      geminiService.setApiKey(settings.geminiApiKey);
    }
    if (settings.geminiModel) {
      const migratedGeminiModel = (settings.geminiModel as string)
        // Upgrade old preview/exp models → gemini-2.5-flash-lite (current free-tier default)
        .replace('gemini-2.5-flash-preview-05-20', 'gemini-2.5-flash-lite')
        .replace('gemini-2.5-flash-lite-preview-06-17', 'gemini-2.5-flash-lite')
        .replace('gemini-2.0-flash-exp', 'gemini-2.5-flash-lite')
        .replace('gemini-2.0-flash-001', 'gemini-2.5-flash-lite')
        .replace('gemini-1.5-flash-8b', 'gemini-2.5-flash-lite')
        .replace('gemini-1.5-flash', 'gemini-2.5-flash-lite');
      geminiService.setModel(migratedGeminiModel);
    }

    // --- Cached provider ---
    if (settings.cloudProvider) {
      setCachedCloudProvider(settings.cloudProvider as 'openrouter' | 'gemini' | 'ollama' | 'openai-compatible');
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
  if (cloudProvider === 'ollama') return true; // Ollama needs no API key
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
