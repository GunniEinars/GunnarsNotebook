/**
 * Ollama Service — Single-Brain Local AI Backend for Gunnars Notebook
 *
 * Model Architecture (CPU-first, single-brain, 32GB RAM):
 * - Main:       the local main model (MODELS.foreground) — ALL non-vision, non-embedding work
 *               keep_alive=-1 (always resident), num_ctx=16384 (fixed)
 *               ~34 tok/s prefill, ~10 tok/s generation (measured); served by llama-server
 * - Vision:     qwen3-vl:4b-instruct — image Q&A, diagrams, OCR fallback
 *               keep_alive=600s (10 min TTL)
 * - OCR:        maternion/LightOnOCR-2:1b — document text extraction (ingest_worker)
 *               keep_alive=120s (2 min TTL, tiny model)
 * - Embeddings: nomic-embed-text:latest — RAG / semantic search only
 *               keep_alive=60s (1 min TTL); bypasses RequestQueue
 *
 * KEY DESIGN: All local requests go through a single shared RequestQueue (aiRequestQueue.ts) that
 * serializes local inference. Prevents concurrent model thrashing on CPU.
 * No two local text models compete — single 4B model owns all text work.
 *
 * Streaming is REQUIRED for all foreground chat (improves perceived latency).
 * Background agents use non-streaming for lower overhead.
 *
 * Observability: Every request logs TTFT, total latency, token counts.
 */

import { AgentResponse } from '../types/agent';
import { MODELS, logRequestMetrics, getModelKeepAlive } from './models';
import { tauriAdapter } from './tauriAdapter';
import { isLlamaServerModel, ollamaServedModels } from './aiRouting';
import { needsThinkFalse, stripThinkingContent, suppressThinking } from './aiThinkUtils';
import { RequestQueue, aiRequestQueue } from './aiRequestQueue';
import { noteUserRequest as markUserRequest, lastUserRequestTime as getLastUserRequestTime } from './aiActivity';
import { backendAwareTextChat } from './aiBackendChat';
import { buildMessages } from './aiMessageUtils';
import { STANDARD_NUM_CTX, CHAT_NUM_PREDICT } from './aiLimits';
import { TextAiService, textAiService } from './textAiService';

// ============================================================================
// TYPES
// ============================================================================

export interface OllamaCompletionOptions {
  prompt: string;
  systemPrompt?: string;
  model?: string;
  temperature?: number;
  num_predict?: number;
  num_ctx?: number;
  stop?: string[];
  stream?: boolean;
  signal?: AbortSignal;
  json_schema?: object;
}

export interface OllamaChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}



export interface OllamaGenerateResponse {
  model: string;
  created_at: string;
  response: string;
  done: boolean;
  context?: number[];
  total_duration?: number;
  load_duration?: number;
  prompt_eval_count?: number;
  prompt_eval_duration?: number;
  eval_count?: number;
  eval_duration?: number;
}

export interface OllamaChatResponse {
  model: string;
  created_at: string;
  message: {
    role: string;
    content: string;
  };
  done: boolean;
  total_duration?: number;
  eval_count?: number;
}

export interface OllamaEmbeddingResponse {
  embedding: number[];
}

export interface OllamaHealthStatus {
  healthy: boolean;
  modelLoaded: boolean;
  availableModels: string[];
  missingModels?: string[];
  loadedModel?: string | null;
}

export type ModelTier = 'tool' | 'chat' | 'vision' | 'ocr' | 'embedding';

// ============================================================================
// MULTI-MODEL CONSTANTS
// ============================================================================

// Generation limits + the fixed context window now live in aiLimits.ts (shared with the
// text service). Re-exported here so existing importers of ollamaService keep working.
export { TOOL_ROUTER_NUM_PREDICT, OCR_NUM_PREDICT } from './aiLimits';

// Per-model keep_alive: foreground=-1 (always-on), vision=600s, ocr=120s, embed=60s.
// Use getModelKeepAlive(model) per request everywhere.
// ============================================================================
// REQUEST QUEUE — moved to aiRequestQueue.ts (shared with the text service)
// ============================================================================

// ============================================================================
// RETRY UTILITIES FOR TRANSIENT ERRORS
// ============================================================================

/**
 * Retry wrapper for transient errors with exponential backoff.
 * Detects network failures (ECONNREFUSED, timeout, DNS failures) and retries.
 */
async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  label: string,
  maxAttempts: number = 3
): Promise<T> {
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (error: any) {
      lastError = error;
      const message = error?.message || String(error);
      const isTransient = /ECONNREFUSED|ETIMEDOUT|timeout|ENOTFOUND|network|unreachable/i.test(
        message
      );

      if (!isTransient || attempt === maxAttempts) {
        // Non-transient or last attempt — bail out
        console.error(
          `[RetryBackoff] ${label} failed (attempt ${attempt}/${maxAttempts}): ${message}`
        );
        throw error;
      }

      const backoffMs = Math.min(100 * Math.pow(2, attempt - 1), 5000); // 100ms, 200ms, max 5s
      console.warn(
        `[RetryBackoff] ${label} transient error (attempt ${attempt}/${maxAttempts}), retrying in ${backoffMs}ms: ${message}`
      );
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }
  }

  throw lastError || new Error(`${label} failed after ${maxAttempts} attempts`);
}

// ============================================================================
// SERVICE CLASS
// ============================================================================

export class OllamaService {
  private readonly baseUrl = 'http://127.0.0.1:11434';
  private healthCache: { status: OllamaHealthStatus; timestamp: number } | null = null;
  private readonly HEALTH_CACHE_TTL = 30000;

  // Response cache for faster repeated queries - disabled for unified model
  // private _responseCache: Map<string, { content: string; timestamp: number }> = new Map();
  // private readonly _RESPONSE_CACHE_TTL = 5 * 60 * 1000;

  // Central request queue — ALL Ollama requests go through this
  // Shared with textAiService — see aiRequestQueue.ts
  private requestQueue = aiRequestQueue;

  // Observability: Track request metrics - reserved for future use
  // private _currentMetrics: RequestMetrics | null = null;

  // Check if we're running in Tauri context (production builds have WebView CORS restrictions)
  private isInTauriContext(): boolean {
    return typeof window !== 'undefined' && !!(window as any).__TAURI_INTERNALS__;
  }

  constructor() {
    // Set up model warmup callback for queue-based model switching
    this.requestQueue.onModelWarmup = async (model: string) => {
      return await this.warmupModelDirect(model);
    };
  }

  // Warmup state — UI can poll this to show "Loading AI model..." feedback
  private _isWarmingUp = false;
  private _warmupModel = '';
  // Deduplication: all concurrent warmupEssentialModel() calls share one promise
  private _essentialWarmupPromise: Promise<boolean> | null = null;

  // Idle tracking — background agents check this before submitting LLM jobs

  get isWarmingUp(): boolean {
    return this._isWarmingUp;
  }
  get warmupModelName(): string {
    return this._warmupModel;
  }

  /** Live AI settings — reads from localStorage-backed store, no restart required.
   * @deprecated Currently not used but kept for future runtime configuration
   */
  // private get _aiSettings() { return useAiSettingsStore.getState(); }

  /**
   * True when the request queue is actively processing a user request.
   * Background agents should check this before queuing LLM work.
   */
  get isQueueBusy(): boolean {
    return this.requestQueue.busy;
  }

  /**
   * True when queue is near capacity (>= 90%)
   */
  get isQueueOverloaded(): boolean {
    return this.requestQueue.size >= RequestQueue.MAX_QUEUE * 0.9;
  }

  /**
   * Current queue size
   */
  get queueSize(): number {
    return this.requestQueue.size;
  }

  /**
   * Get queue status for UI monitoring
   */
  getQueueStatus(): { size: number; max: number; isProcessing: boolean; oldestItemMs: number } {
    return {
      size: this.requestQueue.size,
      max: RequestQueue.MAX_QUEUE,
      isProcessing: this.requestQueue.processing,
      oldestItemMs:
        this.requestQueue.oldestItem > 0 ? Date.now() - this.requestQueue.oldestItem : 0,
    };
  }

  /**
   * Epoch ms of the last user-initiated LLM request.
   * Background agents use this to check idle time before running.
   */
  get lastUserRequestTime(): number {
    return getLastUserRequestTime();
  }

  /** Mark that a user-facing request just started. Called by interactive paths only. */
  noteUserRequest(): void {
    markUserRequest();
  }

  // Public getters for model names (backward compatibility)
  public get TOOL_MODEL(): string {
    return MODELS.tool;
  }
  public get CHAT_MODEL(): string {
    return MODELS.chat;
  }
  public get VISION_MODEL(): string {
    return MODELS.vision;
  }
  public get OCR_MODEL(): string {
    return MODELS.ocr;
  }

  // ============================================================================
  // EMBEDDINGS
  // ============================================================================

  async generateEmbeddings(texts: string[], model: string = MODELS.embedding): Promise<number[][]> {
    try {
      // Use Tauri IPC for packaged-build-safe embedding generation
      const { invoke } = await import('@tauri-apps/api/core');
      const results = await invoke('generate_embeddings', { texts, model });
      return results as number[][];
    } catch (error) {
      console.error('[OllamaService] Embedding error:', error);
      throw error;
    }
  }

  async generateEmbedding(text: string, model: string = MODELS.embedding): Promise<number[]> {
    const embeddings = await this.generateEmbeddings([text], model);
    return embeddings[0];
  }

  // ============================================================================
  // HEALTH & VALIDATION
  // ============================================================================

  async checkHealth(force: boolean = false): Promise<OllamaHealthStatus> {
    const now = Date.now();
    if (!force && this.healthCache && now - this.healthCache.timestamp < this.HEALTH_CACHE_TTL) {
      return this.healthCache.status;
    }

    try {
      // Try using Tauri backend for health check (bypasses WebView2 issues)
      let data: any = null;
      console.log('[OllamaService] Checking health via Tauri adapter...');
      const healthCheckStart = Date.now();
      try {
        const result = await retryWithBackoff(
          () => tauriAdapter.invoke<any>('ollama_health_check'),
          'Tauri ollama_health_check',
          3
        );
        const healthCheckDuration = Date.now() - healthCheckStart;
        console.log(`[OllamaService] Tauri health check succeeded (${healthCheckDuration}ms):`, {
          healthy: result?.healthy,
          modelLoaded: result?.modelLoaded,
          loadedModel: result?.loadedModel,
          availableModels: result?.availableModels?.length || 0,
        });
        if (result) {
          data = result;
          // Use backend data which includes running models
        }
      } catch (tauriErr) {
        const healthCheckDuration = Date.now() - healthCheckStart;
        console.error(`[OllamaService] Tauri health check failed after ${healthCheckDuration}ms:`, {
          error: String(tauriErr),
          isCSPViolation:
            String(tauriErr).includes('CSP') ||
            String(tauriErr).includes('Content Security Policy'),
          isNetworkError:
            String(tauriErr).includes('fetch') || String(tauriErr).includes('network'),
        });
      }

      // Fallback to direct fetch if Tauri fails
      if (!data) {
        const response = await retryWithBackoff(
          () =>
            fetch(`${this.baseUrl}/api/tags`, {
              signal: AbortSignal.timeout(10000),
            }),
          'Ollama /api/tags',
          3
        );
        if (!response.ok) {
          const status: OllamaHealthStatus = {
            healthy: false,
            modelLoaded: false,
            availableModels: [],
          };
          this.healthCache = { status, timestamp: now };
          return status;
        }
        data = await response.json();
      }

      const availableModels: string[] = (data.models || []).map((m: any) => m.name || m.model);
      const runningModels: any[] = data.running_models || [];
      const defaultModelLoaded: boolean = data.default_model_loaded || false;

      // Ollama serves ONLY vision, OCR and embeddings — the main text model runs on
      // llama-server (AI_BACKEND in constants.rs), so its absence from Ollama's tag list
      // says nothing about its health. The old check here passed only by ACCIDENT: it
      // prefix-matched `qwen3.5` against the unrelated `qwen3.5:397b-cloud` cloud tag.
      // Remove that tag and modelLoaded would have gone false, hard-failing
      // localDocAnalyzer on a perfectly healthy model. llama-server health is reported
      // separately (llama_server_status / the Settings infra tab).
      const ollamaServed = ollamaServedModels();
      const missing = ollamaServed.filter(
        (want) => !availableModels.some((have) => have === want || have.startsWith(want))
      );

      // Use backend data for loaded model
      const loadedModel =
        runningModels.length > 0 ? runningModels[0].name || runningModels[0].model : null;

      const status: OllamaHealthStatus = {
        healthy: true,
        // Ollama is usable if it reports a default model loaded or has any model at all.
        // The foreground model is deliberately NOT part of this judgement.
        modelLoaded: defaultModelLoaded || availableModels.length > 0,
        availableModels,
        loadedModel,
        missingModels: missing.length > 0 ? missing : undefined,
      };

      this.healthCache = { status, timestamp: now };
      return status;
    } catch (error) {
      const err = error as Error;
      console.error(
        '[OllamaService] Health check failed. Ensure Ollama is running on http://127.0.0.1:11434.',
        error
      );
      console.error('[OllamaService] Error name:', err.name);
      console.error('[OllamaService] Error message:', err.message);
      // Check if it's a CSP violation
      if (
        err.message?.includes('Failed to fetch') ||
        err.message?.includes('NetworkError') ||
        err.name === 'AbortError'
      ) {
        console.error(
          '[OllamaService] Possible CSP or network issue. CSP should allow http://127.0.0.1:11434'
        );
      }
      const status: OllamaHealthStatus = {
        healthy: false,
        modelLoaded: false,
        availableModels: [],
      };
      this.healthCache = { status, timestamp: now };
      return status;
    }
  }

  clearHealthCache(): void {
    this.healthCache = null;
    console.log('[OllamaService] Health cache cleared');
  }

  clearCache(): void {
    this.clearHealthCache();
  }

  // ============================================================================
  // UNIFIED FETCH — Single method for all Ollama HTTP requests
  // ============================================================================

  /**
   * Combine two AbortSignals into one that aborts when either fires.
   * Implements the AbortSignal.any() semantics but with a pure-EventListener
   * fallback for WebView2 versions older than ~118 that lack AbortSignal.any.
   */
  private combineSignals(signals: AbortSignal[]): AbortSignal {
    // Use native API when available (Chrome 116+ / WebView2 118+)
    if (typeof AbortSignal.any === 'function') {
      return AbortSignal.any(signals);
    }
    // Polyfill: wire each signal's abort event to a shared controller
    const ctrl = new AbortController();
    for (const s of signals) {
      if (s.aborted) {
        ctrl.abort(s.reason);
        break;
      }
      s.addEventListener('abort', () => ctrl.abort(s.reason), { once: true });
    }
    return ctrl.signal;
  }

  /**
   * Send a request to Ollama, trying direct fetch first, falling back to Tauri IPC.
   */
  private async fetchFromOllama(
    endpoint: string,
    body: Record<string, any>,
    signal?: AbortSignal,
    timeoutMs: number = 180000
  ): Promise<any> {
    // In Tauri context (production builds), use IPC directly due to WebView CORS restrictions
    if (this.isInTauriContext()) {
      try {
        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        const data = await tauriAdapter.invoke('ai:ollama_request', {
          method: 'POST',
          endpoint,
          body,
        });
        if (!data) throw new Error('No response from Ollama');
        if ((data as any).error) throw new Error(`Ollama error: ${(data as any).error}`);
        return data;
      } catch (error) {
        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        throw error;
      }
    }

    // Browser context (dev mode): try direct fetch first
    try {
      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const combinedSignal = signal ? this.combineSignals([signal, timeoutSignal]) : timeoutSignal;

      const response = await fetch(`${this.baseUrl}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: combinedSignal,
      });
      if (!response.ok) throw new Error(`Request failed: ${response.status}`);
      return await response.json();
    } catch (fetchError) {
      // Fallback to Tauri IPC if direct fetch fails in dev mode
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      try {
        const { appWarn: _appWarn } = await import('../store/useLogStore');
        _appWarn('[OllamaService]', `Direct fetch failed → IPC fallback (${endpoint})`, {
          error: String(fetchError),
        });
      } catch {
        /* log store not ready */
      }
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const data = await tauriAdapter.invoke('ai:ollama_request', {
        method: 'POST',
        endpoint,
        body,
      });
      if (!data) throw new Error('No response from Ollama');
      if ((data as any).error) throw new Error(`Ollama error: ${(data as any).error}`);
      return data;
    }
  }

  // ============================================================================
  // MODEL WARMUP
  // ============================================================================

  /**
   * Check if a model is an embedding model (doesn't support /api/generate)
   */
  private isEmbeddingModel(model: string): boolean {
    const embeddingModels = [
      'nomic-embed-text',
      'all-minilm',
      'mxbai-embed-large',
      'snowflake-arctic-embed',
    ];
    return embeddingModels.some((em) => model.includes(em));

  }
  // Thinking-mode helpers live in aiThinkUtils.ts — they are shared with the text path.
  // Kept as thin private wrappers so the many `this.xxx` call sites below stay unchanged.
  private needsThinkFalse = needsThinkFalse;
  private stripThinkingContent = stripThinkingContent;
  private suppressThinking = suppressThinking;


  /**
   * Warm up a model via the request queue (sequential — blocks other requests).
   */
  async warmupModel(model: string = MODELS.foreground): Promise<boolean> {
    if (this.isEmbeddingModel(model)) {
      console.log(`[OllamaService] Skipping warmup for embedding model: ${model}`);
      return true;
    }

    return this.requestQueue.enqueue(model, `warmup-${model}`, async () => {
      try {
        console.log(`[OllamaService] Warming up model (queued): ${model}`);
        const body = {
          model,
          prompt: MODELS.WARMUP.prompt,
          stream: false,
          keep_alive: getModelKeepAlive(model), // per-model residency
          options: { num_predict: MODELS.WARMUP.maxTokens, num_ctx: STANDARD_NUM_CTX },
        };

        await this.fetchFromOllama('/api/generate', body, undefined, 300000);
        console.log(`[OllamaService] Model ${model} warmed up (queued)`);
        return true;
      } catch (error) {
        console.error(`[OllamaService] Warmup failed for ${model}:`, error);
        return false;
      }
    });
  }

  /**
   * Warm up a model DIRECTLY — bypasses the request queue entirely.
   * CRITICAL: Use this for startup warmup. Safe because:
   *   1. It never blocks user requests (queue is untouched)
   *   2. If a user request arrives simultaneously, Ollama serializes internally
   *   3. Each model uses its own keep_alive value (foreground=-1, heavy=300s, etc.)
   */
  async warmupModelDirect(model: string): Promise<boolean> {
    if (this.isEmbeddingModel(model)) return true;

    this._isWarmingUp = true;
    this._warmupModel = model;
    const startTime = Date.now();

    try {
      console.log(`[OllamaService] Warming up model (direct, no queue): ${model}`);

      if (isLlamaServerModel(model)) {
        // The main brain is served by llama-server, NOT Ollama (AI_BACKEND in constants.rs).
        // Ollama has never held this GGUF, so warming it via /api/chat below 404s. That is
        // not cosmetic: RequestQueue calls this as onModelWarmup before every model switch
        // and REJECTS the queued request when it returns false — so one photo/OCR request
        // (which legitimately switches _currentModel to an Ollama model) would break the
        // next local text request, including every Atlas planning cycle.
        // ai_text_chat_blocking resolves the backend via BackendRouter, so this follows
        // AI_BACKEND wherever it points.
        await backendAwareTextChat(
          [{ role: 'user', content: MODELS.WARMUP.prompt }],
          model,
          MODELS.WARMUP.maxTokens,
          0
        );
      } else {
        // Vision / OCR genuinely live in Ollama.
        // MUST use /api/chat (not /api/generate) — Ollama treats them as separate contexts
        const messages = this.suppressThinking(
          [{ role: 'user', content: MODELS.WARMUP.prompt }],
          model
        );
        const body: Record<string, unknown> = {
          model,
          messages,
          stream: false,
          keep_alive: getModelKeepAlive(model), // per-model residency
          ...(this.needsThinkFalse(model) && { think: false }),
          options: {
            num_predict: MODELS.WARMUP.maxTokens,
            num_ctx: STANDARD_NUM_CTX,
            temperature: 0,
          },
        };

        await this.fetchFromOllama('/api/chat', body, undefined, 300000);
      }

      // Update queue's model tracking
      (this.requestQueue as any)._currentModel = model;

      const duration = Date.now() - startTime;
      console.log(`[OllamaService] Model ${model} is now warm and ready (${duration}ms)`);

      // Log warmup metrics. A startup warmup is a real local generation, but it
      // is NOT a chat request: recording it as `request_type: 'chat'` made a
      // cloud-only acceptance run show a local `llamacpp/qwen3.5:4b` row and
      // look like a silent cloud-to-local fallback. `warmup` keeps the ledger
      // truthful without hiding the call.
      logRequestMetrics({
        model,
        numCtx: STANDARD_NUM_CTX,
        ttftMs: duration,
        totalLatencyMs: duration,
        isJob: true,
        requestType: 'warmup',
        timestamp: new Date().toISOString(),
      });

      return true;
    } catch (error) {
      console.error(`[OllamaService] Direct warmup failed for ${model}:`, error);
      return false;
    } finally {
      this._isWarmingUp = false;
      this._warmupModel = '';
    }
  }

  /**
   * Quick ping to verify the model can actually generate tokens.
   * Sends a minimal request and checks for a response within the timeout.
   * This catches cases where the model appears loaded (/api/ps shows it)
   * but is actually stuck and can't generate.
   */
  async pingModel(model: string = MODELS.foreground, timeoutMs: number = 15000): Promise<boolean> {
    // MUST use fetchFromOllama (Tauri IPC) — direct fetch() to localhost:11434 is blocked
    // by CORS in production Tauri WebView builds (tauri://localhost origin).
    try {
      const body: Record<string, unknown> = {
        model,
        messages: [{ role: 'user', content: 'hi' }],
        stream: false,
        keep_alive: -1,
        ...(this.needsThinkFalse(model) && { think: false }),
        options: { num_predict: 5, num_ctx: 4096, temperature: 0.1 },
      };
      const data = await this.fetchFromOllama('/api/chat', body, AbortSignal.timeout(timeoutMs));
      const hasContent = data?.message?.content?.length > 0;
      if (hasContent) {
        console.log(`[OllamaService] Model ping successful — ${model} is responsive`);
      } else {
        console.warn(`[OllamaService] Ping returned empty response — model may be stuck`);
      }
      return hasContent;
    } catch (err) {
      console.warn(`[OllamaService] Model ping failed:`, err);
      return false;
    }
  }

  /**
   * Warm up the FOREGROUND model on startup.
   * This is the always-on model — must be resident before the first user interaction.
   * Heavy model (qwen3.5:4b) is loaded on-demand, not at startup.
   */
  async warmupEssentialModel(): Promise<boolean> {
    console.log('[OllamaService] Starting essential model warmup...');
    // Deduplication: if warmup is already in-flight (e.g. React StrictMode double-mount),
    // return the same promise rather than spawning a second Ollama call.
    if (this._essentialWarmupPromise) {
      console.log('[OllamaService] Essential warmup already in progress, reusing existing promise');
      return this._essentialWarmupPromise;
    }

    this._essentialWarmupPromise = this._doEssentialWarmup().finally(() => {
      this._essentialWarmupPromise = null;
    });
    return this._essentialWarmupPromise;
  }

  private async _doEssentialWarmup(): Promise<boolean> {
    const model = MODELS.foreground;
    const startTime = Date.now();
    console.log(`[OllamaService] Warming up foreground model: ${model}...`);

    // Delegate to warmupModelDirect, which routes the foreground model to llama-server
    // via BackendRouter. The previous implementation here did its own Ollama /api/ps
    // comparison and POST /api/chat, asking Ollama for a GGUF it has never held: it 404'd
    // on every startup and logged "CRITICAL: AI features will NOT work" on a healthy app.
    // One warmup path, one backend decision.
    const ok = await this.warmupModelDirect(model);

    console.log(
      `[OllamaService] Foreground model warmup ${ok ? 'SUCCESS' : 'FAILED'} (${Date.now() - startTime}ms)`
    );
    return ok;
  }

  /**
   * @deprecated — single-model architecture has no separate heavy model.
   * Kept as no-op for any call sites that haven't been cleaned up yet.
   */
  async warmupHeavyModel(): Promise<boolean> {
    return true;
  }

  // ============================================================================
  // MESSAGE HELPERS
  // ============================================================================

  // ============================================================================
  // TEXT CHAT — delegated to textAiService (llama-server side)
  // ============================================================================
  // These now live in textAiService.ts. Thin delegates remain so the ~53 existing call
  // sites keep working; migrate them to `textAiService.*` and these can go. `completion()`
  // below is NOT delegated — it genuinely posts to Ollama via fetchFromOllama.

  executeChatRequest(...args: Parameters<TextAiService['executeChatRequest']>) {
    return textAiService.executeChatRequest(...args);
  }

  executeChatMessages(...args: Parameters<TextAiService['executeChatMessages']>) {
    return textAiService.executeChatMessages(...args);
  }

  executeToolRequest(...args: Parameters<TextAiService['executeToolRequest']>) {
    return textAiService.executeToolRequest(...args);
  }

  // Generator: must delegate with yield*, not return, or the stream never yields.
  async *streamChatResponse(...args: Parameters<TextAiService['streamChatResponse']>) {
    yield* textAiService.streamChatResponse(...args);
  }

  // ============================================================================
  // UNIFIED CHAT INTERFACE
  // ============================================================================

  /**
   * Execute a chat request (non-streaming).
   * Use streaming (streamChatResponse) for foreground chat.
   */
  async completion(options: {
    prompt: string;
    systemPrompt?: string;
    model?: string;
    temperature?: number;
    num_predict?: number;
    signal?: AbortSignal;
  }): Promise<AgentResponse> {
    const model = options.model || MODELS.default;
    const startTime = Date.now();

    const messages = this.suppressThinking(
      buildMessages(options.systemPrompt, options.prompt),
      model
    );

    const requestBody = {
      model,
      messages,
      stream: false,
      keep_alive: getModelKeepAlive(model), // per-model residency
      ...(this.needsThinkFalse(model) && { think: false }),
      options: {
        temperature: options.temperature ?? MODELS.LIMITS.chat.temperature,
        top_p: MODELS.LIMITS.chat.top_p,
        top_k: MODELS.LIMITS.chat.top_k,
        num_predict: options.num_predict ?? CHAT_NUM_PREDICT(),
        num_ctx: STANDARD_NUM_CTX,
      },
    };

    return this.requestQueue.enqueue(model, 'completion', async () => {
      try {
        const data = await this.fetchFromOllama('/api/chat', requestBody, options.signal);
        const duration = Date.now() - startTime;

        // Log metrics
        const content = this.stripThinkingContent(data.message?.content || '');
        logRequestMetrics({
          model,
          numCtx: STANDARD_NUM_CTX,
          promptTokens: data.prompt_eval_count,
          completionTokens: data.eval_count,
          ttftMs: data.prompt_eval_duration ? data.prompt_eval_duration / 1e6 : duration,
          totalLatencyMs: duration,
          isJob: false,
          timestamp: new Date().toISOString(),
          success: content.trim().length > 0,
          ...(content.trim().length === 0
            ? { errorMessage: 'Model returned an empty response.' }
            : {}),
        });

        return {
          content,
          agentName: 'Atlas',
          toolCalls: [],
          metadata: { model, duration, tier: 'chat' },
        };
      } catch (error) {
        console.error('[OllamaService] Completion error:', error);
        throw error;
      }
    });
  }

  // ============================================================================
  // STREAMING CHAT (REQUIRED for foreground chat)
  // ============================================================================

  /**
   * Stream a chat response token by token.
   * REQUIRED for all foreground chat — improves perceived latency.
   */
  // ============================================================================
  // RESPONSE PARSING
  // ============================================================================

  // NOTE: there is deliberately no updateHealthCache(). The Ollama health cache is written
  // ONLY by checkHealth(), from a real probe. It used to be written opportunistically after a
  // successful chat, which — once the main model moved to llama-server — filled Ollama's cache
  // with a model Ollama does not serve and made checkHealth report vision/OCR/embeddings missing.

  /**
   * Analyze an image using unified model with vision capabilities.
   * Supports base64-encoded images for direct LLM processing.
   * @param model - Optional model override (defaults to vision model)
   */
  async analyzeImage(imageBase64: string, prompt: string, model?: string): Promise<string> {
    const useModel = model || MODELS.vision;
    const messages = [
      {
        role: 'user' as const,
        content: prompt,
        images: [imageBase64],
      },
    ];

    // Use chat method which now supports images
    const response = await this.chat(messages, {
      model: useModel,
      stream: false,
    });

    return response.content;
  }

  /**
   * Perform OCR on an image using unified model.
   * Unified model has built-in OCR capabilities.
   * @deprecated Use unified model's vision capabilities through chat instead
   */
  async performOCR(imageBase64: string): Promise<string> {
    const prompt = `Extract all readable text from this image. Return only the text, no commentary.`;
    return this.analyzeImage(imageBase64, prompt);
  }

  /**
   * Simple chat interface for agents (backward compatibility)
   * @deprecated Use executeChatMessages instead
   */
  async chat(
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string; images?: string[] }>,
    options: { model?: string; stream?: boolean } = {}
  ): Promise<{ content: string }> {
    const model = options.model || MODELS.default;

    // For vision models, include images in the request
    const hasImages = messages.some((m) => m.images && m.images.length > 0);

    if (hasImages) {
      // Use fetch directly for vision requests with images
      return this.chatWithImages(messages, model);
    }

    const response = await this.executeChatMessages(
      messages.map((m) => ({ role: m.role, content: m.content })),
      model
    );
    return { content: response.content };
  }

  /**
   * Chat with images (for vision models).
   *
   * In the packaged app the request MUST go through `fetchFromOllama` (Tauri
   * IPC). A direct `fetch` to `http://127.0.0.1:11434` is blocked by WebView2's
   * CORS policy — measured on the built app: the preflight is refused with "No
   * 'Access-Control-Allow-Origin' header", `analyzeImage` throws `TypeError:
   * Failed to fetch`, and EVERY attached image reached the model as "[Note: 1
   * image(s) were attached but could not be analyzed — vision model unavailable.]".
   * Local vision therefore never worked in a packaged build.
   *
   * The browser dev path keeps the streaming fetch (no IPC bridge there). The
   * IPC path is non-streaming: `ai:ollama_request` carries a 300 s timeout, which
   * bounds a single CPU vision call. A longer inference now fails with a named
   * timeout instead of silently producing no description.
   */
  private async chatWithImages(
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string; images?: string[] }>,
    model: string
  ): Promise<{ content: string }> {
    this.noteUserRequest();

    return this.requestQueue.enqueue(model, 'chat-vision', async () => {
      // Transform messages to Ollama format with base64 images
      const ollamaMessages = messages.map((msg) => {
        if (msg.images && msg.images.length > 0) {
          return {
            role: msg.role,
            content: msg.content,
            images: msg.images,
          };
        }
        return { role: msg.role, content: msg.content };
      });

      // The repo rule, applied to the vision call too: a qwen3/gemma4 model
      // reasons by default, and a think block on a CPU vision call is minutes
      // of latency for no more accuracy (measured on the target machine).
      const think = /^(qwen3|gemma4)/i.test(model) ? false : undefined;
      const inTauri = this.isInTauriContext();
      const requestBody = {
        model,
        messages: ollamaMessages,
        // IPC returns the whole reply; the browser path streams NDJSON to keep
        // the connection alive during long CPU vision inference.
        stream: !inTauri,
        keep_alive: getModelKeepAlive(model),
        ...(think === undefined ? {} : { think }),
        options: {
          temperature: MODELS.LIMITS.chat.temperature,
          num_predict: CHAT_NUM_PREDICT(),
          num_ctx: STANDARD_NUM_CTX,
          repeat_penalty: MODELS.LIMITS.chat.repeat_penalty,
        },
      };

      try {
        if (inTauri) {
          console.log(`[OllamaService] Chat (vision, IPC) via ${model}, turns=${messages.length}`);
          const data = await this.fetchFromOllama('/api/chat', requestBody, undefined, 300000);
          return {
            content: this.stripThinkingContent(data?.message?.content || ''),
          };
        }

        console.log(`[OllamaService] Chat (vision-stream) via ${model}, turns=${messages.length}`);

        // Use streaming fetch directly — accumulate tokens into final response.
        // 10 min timeout: vision on CPU can take 5+ min for image encoding alone.
        const timeoutSignal = AbortSignal.timeout(600000);
        const signal = timeoutSignal;
        const response = await fetch(`${this.baseUrl}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(requestBody),
          signal,
        });

        if (!response.ok) {
          throw new Error(`Vision request failed: ${response.status} ${response.statusText}`);
        }

        // Read NDJSON stream and accumulate content tokens
        const reader = response.body?.getReader();
        if (!reader) throw new Error('No response body for vision stream');

        const decoder = new TextDecoder();
        let accumulated = '';
        let chunks = 0;
        let lineBuffer = '';

        // eslint-disable-next-line no-constant-condition -- drains the stream until reader.read() reports done
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          lineBuffer += decoder.decode(value, { stream: true });
          // Ollama streams newline-delimited JSON objects
          const lines = lineBuffer.split('\n');
          lineBuffer = lines.pop() || ''; // Keep incomplete last line in buffer
          for (const line of lines) {
            if (!line.trim()) continue;
            try {
              const chunk = JSON.parse(line);
              if (chunk.message?.content) {
                accumulated += chunk.message.content;
                chunks++;
              }
              if (chunk.done) {
                console.log(
                  `[OllamaService] Vision stream complete: ${chunks} chunks, ${accumulated.length} chars`
                );
              }
            } catch {
              // malformed JSON line — ignore
            }
          }
        }

        return {
          content: this.stripThinkingContent(accumulated),
        };
      } catch (error) {
        console.error('[OllamaService] Vision chat error:', error);
        throw error;
      }
    });
  }

  /**
   * Parse JSON from model response (utility for agents)
   */
  parseJson<T>(text: string): T | null {
    try {
      // Try direct parse first
      return JSON.parse(text) as T;
    } catch {
      // Try to extract JSON from markdown code blocks
      const codeBlockMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/);
      if (codeBlockMatch) {
        try {
          return JSON.parse(codeBlockMatch[1].trim()) as T;
        } catch {
          return null;
        }
      }
      return null;
    }
  }
}

// Export singleton instance
export const ollamaService = new OllamaService();
