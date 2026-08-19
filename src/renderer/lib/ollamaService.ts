/**
 * Ollama Service — Single-Brain Local AI Backend for Gunnars Notebook
 *
 * Model Architecture (CPU-first, single-brain, 32GB RAM):
 * - Main:       qwen3:4b-instruct — ALL non-vision, non-embedding work
 *               keep_alive=-1 (always resident), num_ctx=16384 (fixed)
 *               ~80 tok/s prefill; TTF floor 120s on cold CPU
 * - Vision:     qwen3-vl:4b-instruct — image Q&A, diagrams, OCR fallback
 *               keep_alive=600s (10 min TTL)
 * - OCR:        maternion/LightOnOCR-2:1b — document text extraction (ingest_worker)
 *               keep_alive=120s (2 min TTL, tiny model)
 * - Embeddings: nomic-embed-text:latest — RAG / semantic search only
 *               keep_alive=60s (1 min TTL); bypasses RequestQueue
 *
 * KEY DESIGN: All chat/tool requests go through a single RequestQueue that
 * serializes access to Ollama. Prevents concurrent model thrashing on CPU.
 * No two local text models compete — single 4B model owns all text work.
 *
 * Streaming is REQUIRED for all foreground chat (improves perceived latency).
 * Background agents use non-streaming for lower overhead.
 *
 * Observability: Every request logs TTFT, total latency, token counts.
 */

import { AgentResponse } from '../types/agent';
import { ToolCall } from '@/shared/types';
import { MODELS, logRequestMetrics, getModelKeepAlive } from './models';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import { tauriAdapter } from './tauriAdapter';
import { eventBus } from './eventBus';
import { isLlamaServerModel, ollamaServedModels } from './aiRouting';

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

// FIXED: Never change num_ctx mid-session. Prevents KV cache reallocation.
const STANDARD_NUM_CTX = MODELS.DEFAULT_NUM_CTX; // 16384

// Generation limits — read from settings store at request time so
// changes in Settings UI take effect without a restart.
// Falls back to MODELS.LIMITS defaults if the store is not yet initialized.
function CHAT_NUM_PREDICT(): number {
  return useAiSettingsStore.getState()?.chatNumPredict ?? MODELS.LIMITS.chat.num_predict;
}
// Whether the local model may emit a `<think>` block before answering.
// Read per request so the Settings toggle applies without a restart. Interactive chat
// only — tool/agent/background paths never opt in (a think block at ~10 tok/s would
// stall the Atlas loop). See AiSettings.localThinking.
function LOCAL_THINKING(): boolean {
  return useAiSettingsStore.getState()?.localThinking ?? false;
}
function TOOL_NUM_PREDICT(): number {
  return useAiSettingsStore.getState()?.toolNumPredict ?? MODELS.LIMITS.tool.num_predict;
}
// BACKWARD COMPATIBILITY ALIASES (referenced by other modules)
export const TOOL_ROUTER_NUM_PREDICT = MODELS.LIMITS.tool.num_predict;
// OCR_NUM_PREDICT uses deepNumPredict from settings store at call time
export function OCR_NUM_PREDICT(): number {
  return useAiSettingsStore.getState()?.deepNumPredict ?? MODELS.LIMITS.deep.num_predict;
}

// Per-model keep_alive: foreground=-1 (always-on), vision=600s, ocr=120s, embed=60s.
// Use getModelKeepAlive(model) per request everywhere.

// ============================================================================
// REQUEST QUEUE — Serializes all Ollama requests to prevent model thrashing
// ============================================================================

interface QueueItem<T = any> {
  model: string;
  label: string;
  execute: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: any) => void;
  addedAt: number;
}

class RequestQueue {
  private static readonly MAX_QUEUE_SIZE = 50;

  static get MAX_QUEUE(): number {
    return RequestQueue.MAX_QUEUE_SIZE;
  }
  private queue: QueueItem[] = [];
  private isProcessing = false;
  private _currentModel: string | null = null;

  get busy(): boolean {
    return this.isProcessing || this.queue.length > 0;
  }

  get size(): number {
    return this.queue.length;
  }

  get processing(): boolean {
    return this.isProcessing;
  }

  get oldestItem(): number {
    return this.queue.length > 0 ? this.queue[0].addedAt : 0;
  }
  private lastPsCheck = 0;
  private readonly PS_CACHE_TTL = 10000; // 10s cache for /api/ps
  private readonly baseUrl = 'http://127.0.0.1:11434';

  /** Callback fired when model is about to switch */
  onModelSwitching?: (fromModel: string | null, toModel: string) => void;

  /** Callback to warmup a model before switching to it */
  onModelWarmup?: (model: string) => Promise<boolean>;

  get currentModel(): string | null {
    return this._currentModel;
  }

  /**
   * Enqueue a request. Returns a promise that resolves with the result.
   * Requests are processed sequentially — no concurrent Ollama calls.
   * Rejects if queue is at capacity.
   */
  enqueue<T>(model: string, label: string, execute: () => Promise<T>): Promise<T> {
    // Check queue size before adding
    if (this.queue.length >= RequestQueue.MAX_QUEUE) {
      const error = new Error(
        `Request queue full (${this.queue.length}/${RequestQueue.MAX_QUEUE_SIZE} items). Try again later.`
      );
      console.error(`[RequestQueue] Rejecting request "${label}": ${error.message}`);
      return Promise.reject(error);
    }

    // Warn and emit event when queue gets near capacity
    if (this.queue.length >= RequestQueue.MAX_QUEUE_SIZE * 0.8) {
      console.warn(
        `[RequestQueue] Near capacity: ${this.queue.length}/${RequestQueue.MAX_QUEUE_SIZE} items queued — label: "${label}"`
      );
      try {
        eventBus.emit('agent:notification' as any, {
          type: 'queue:near_capacity',
          size: this.queue.length,
          max: RequestQueue.MAX_QUEUE_SIZE,
        });
      } catch {
        // eventBus may not be available
      }
    }

    return new Promise<T>((resolve, reject) => {
      this.queue.push({ model, label, execute, resolve, reject, addedAt: Date.now() });
      if (!this.isProcessing) {
        this.processNext();
      }
    });
  }

  private logQueueStats(): void {
    if (this.queue.length > RequestQueue.MAX_QUEUE_SIZE * 0.8) {
      console.warn(
        `[RequestQueue] Queue at ${this.queue.length}/${RequestQueue.MAX_QUEUE_SIZE} (${Math.round(
          (this.queue.length / RequestQueue.MAX_QUEUE_SIZE) * 100
        )}%)`
      );
    }
  }

  private async processNext(): Promise<void> {
    if (this.queue.length === 0) {
      this.isProcessing = false;
      return;
    }

    this.isProcessing = true;
    this.logQueueStats();
    const item = this.queue.shift()!;

    // Log model switch if changing models
    if (item.model !== this._currentModel && item.model !== 'embedding') {
      const from = this._currentModel;
      this.onModelSwitching?.(from, item.model);

      // Warmup the new model before executing the actual request
      if (this.onModelWarmup) {
        try {
          const success = await this.onModelWarmup(item.model);
          if (!success) {
            throw new Error(`Model ${item.model} warmup failed - cannot load model`);
          }
        } catch (warmupError) {
          console.error(`[RequestQueue] Model warmup failed for ${item.model}:`, warmupError);
          item.reject(warmupError);
          this.isProcessing = false;
          this.processNext();
          return;
        }
      }
    }

    try {
      const result = await item.execute();
      this._currentModel = item.model;
      item.resolve(result);
    } catch (error) {
      item.reject(error);
    } finally {
      this.processNext();
    }
  }

  /**
   * Check which model Ollama currently has loaded via GET /api/ps
   */
  async checkLoadedModel(): Promise<string | null> {
    const now = Date.now();
    if (now - this.lastPsCheck < this.PS_CACHE_TTL && this._currentModel) {
      return this._currentModel;
    }

    try {
      const response = await fetch(`${this.baseUrl}/api/ps`, {
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) return this._currentModel;

      const data = await response.json();
      const models = data.models || [];
      if (models.length > 0) {
        this._currentModel = models[0].name || models[0].model || null;
      } else {
        this._currentModel = null;
      }
      this.lastPsCheck = now;
      return this._currentModel;
    } catch {
      return this._currentModel;
    }
  }

  /** Number of pending requests */
  get pending(): number {
    return this.queue.length;
  }
}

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
  private requestQueue = new RequestQueue();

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
  private _lastUserRequestTime = 0;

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
    return this._lastUserRequestTime;
  }

  /** Mark that a user-facing request just started. Called by interactive paths only. */
  noteUserRequest(): void {
    this._lastUserRequestTime = Date.now();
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

  /**
   * Check if a model requires /no_think injected into prompt content.
   * Only qwen3 uses this syntax — gemma4 does not support /no_think.
   */
  private needsThinkDisabled(model: string): boolean {
    return model.startsWith('qwen3');
  }

  /**
   * Check if think:false must be sent explicitly in the Ollama request body.
   * qwen3 and gemma4 both default to thinking-enabled — must be disabled to
   * prevent hidden reasoning tokens from consuming the entire TTF budget.
   */
  private needsThinkFalse(model: string): boolean {
    return model.startsWith('qwen3') || model.startsWith('gemma4');
  }

  /**
   * Strip <think>...</think> blocks that leak into model output.
   *
   * IMPORTANT: Returns text as-is when no think tags present — do NOT trim.
   * Streaming flushes tokens one at a time; trimming each token strips the
   * leading space that marks word boundaries (e.g. " currently" → "currently").
   */
  private stripThinkingContent(text: string): string {
    if (!text.includes('<think>')) return text; // fast path: no think block
    // Replace block with a space to preserve word boundaries, collapse double-spaces.
    return text.replace(/<think>[\s\S]*?<\/think>/g, ' ').replace(/\s{2,}/g, ' ');
  }

  /**
   * Inject `/no_think` into messages for qwen3 models to suppress extended thinking.
   * Placed in the SYSTEM message so the model does not echo it in tool call arguments.
   * Falls back to last user message if no system message exists.
   */
  private suppressThinking(
    messages: Array<{ role: string; content: string; images?: string[] }>,
    model: string
  ): Array<{ role: string; content: string; images?: string[] }> {
    if (!this.needsThinkDisabled(model)) return messages;
    const result = messages.map((m) => ({ ...m }));
    // Prefer the system message — model does not echo system content in tool args
    const sysIdx = result.findIndex((m) => m.role === 'system');
    if (sysIdx >= 0) {
      result[sysIdx] = { ...result[sysIdx], content: result[sysIdx].content + '\n/no_think' };
      return result;
    }
    // No system message — fall back to appending to the last user message
    for (let i = result.length - 1; i >= 0; i--) {
      if (result[i].role === 'user') {
        result[i] = { ...result[i], content: result[i].content + ' /no_think' };
        break;
      }
    }
    return result;
  }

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
        await this.backendAwareTextChat(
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

      // Log warmup metrics
      logRequestMetrics({
        model,
        numCtx: STANDARD_NUM_CTX,
        ttftMs: duration,
        totalLatencyMs: duration,
        isJob: false,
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
   * Warm up the FOREGROUND model (qwen3:4b) on startup.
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

  private buildMessages(
    systemPrompt: string | undefined,
    userContent: string,
    images?: string[]
  ): Array<{ role: string; content: string; images?: string[] }> {
    const messages: Array<{ role: string; content: string; images?: string[] }> = [];
    if (systemPrompt) {
      messages.push({ role: 'system', content: systemPrompt });
    }
    const userMsg: { role: string; content: string; images?: string[] } = {
      role: 'user',
      content: userContent,
    };
    if (images && images.length > 0) {
      userMsg.images = images;
    }
    messages.push(userMsg);
    return messages;
  }

  // ============================================================================
  // UNIFIED CHAT INTERFACE
  // ============================================================================

  /**
   * Backend-aware non-streaming TEXT chat.
   *
   * Routes through `ai_text_chat_blocking` (Rust BackendRouter → AI_BACKEND).
   * When AI_BACKEND = "llamacpp" this hits llama-server :8080 — the SAME backend
   * as streaming chat — instead of Ollama :11434. This is the fix for the
   * split-brain where non-streaming text silently required the model in Ollama too.
   *
   * Vision (analyzeImage/chat with images) and embeddings still use Ollama directly.
   *
   * Returns Ollama-shaped JSON ({ message: { content } }) for parser compatibility.
   */
  private async backendAwareTextChat(
    messages: Array<{ role: string; content: string }>,
    model: string,
    maxTokens: number,
    temperature: number,
    signal?: AbortSignal
  ): Promise<any> {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    // Send only role + content — strip any images field (vision never uses this path)
    const textMessages = messages.map((m) => ({ role: m.role, content: m.content }));
    return tauriAdapter.invoke<any>('ai_text_chat_blocking', {
      messages: textMessages,
      model,
      maxTokens,
      temperature,
    });
  }

  /**
   * Execute a chat request (non-streaming).
   * Use streaming (streamChatResponse) for foreground chat.
   */
  async executeChatRequest(
    prompt: string,
    systemPrompt?: string,
    signal?: AbortSignal,
    model?: string
  ): Promise<AgentResponse> {
    const selectedModel = model || MODELS.default;
    this.noteUserRequest();

    return this.requestQueue.enqueue(selectedModel, 'chat-request', async () => {
      const startTime = Date.now();
      const messages = this.suppressThinking(
        this.buildMessages(systemPrompt, prompt),
        selectedModel
      );

      try {
        // Backend-aware non-streaming TEXT inference (llama.cpp :8080, not Ollama :11434).
        console.log(`[OllamaService] Chat request via backend-aware path (${selectedModel})`);
        const data = await this.backendAwareTextChat(
          messages,
          selectedModel,
          CHAT_NUM_PREDICT(),
          MODELS.LIMITS.chat.temperature,
          signal
        );
        const totalDuration = Date.now() - startTime;

        this.updateHealthCache(selectedModel);

        // Log metrics
        logRequestMetrics({
          model: selectedModel,
          numCtx: STANDARD_NUM_CTX,
          promptTokens: data.prompt_eval_count,
          completionTokens: data.eval_count,
          ttftMs: data.prompt_eval_duration ? data.prompt_eval_duration / 1e6 : totalDuration,
          totalLatencyMs: totalDuration,
          tokensPerSecond:
            data.eval_count && data.eval_duration
              ? data.eval_count / (data.eval_duration / 1e9)
              : undefined,
          isJob: false,
          timestamp: new Date().toISOString(),
        });

        return {
          content: this.stripThinkingContent(data.message?.content || ''),
          agentName: 'AI Assistant',
          toolCalls: [],
          metadata: { model: selectedModel, duration: totalDuration, tier: 'chat' },
        };
      } catch (error) {
        console.error('[OllamaService] Chat request error:', error);
        this.clearHealthCache();
        throw error;
      }
    });
  }

  /**
   * Execute chat with full messages array (system + history + user).
   * REQUIRED: All foreground chat must use streaming (streamChatResponse).
   * This method is for background jobs only.
   */
  async executeChatMessages(
    messages: Array<{ role: string; content: string }>,
    model: string = MODELS.default,
    signal?: AbortSignal
  ): Promise<AgentResponse> {
    this.noteUserRequest();

    return this.requestQueue.enqueue(model, 'chat-messages', async () => {
      const startTime = Date.now();
      const preparedMessages = this.suppressThinking(messages, model);

      try {
        console.log(`[OllamaService] Chat (messages) via backend-aware path ${model}, turns=${messages.length}`);
        const data = await this.backendAwareTextChat(
          preparedMessages,
          model,
          CHAT_NUM_PREDICT(),
          MODELS.LIMITS.chat.temperature,
          signal
        );
        const totalDuration = Date.now() - startTime;

        this.updateHealthCache(model);

        logRequestMetrics({
          model,
          numCtx: STANDARD_NUM_CTX,
          promptTokens: data.prompt_eval_count,
          completionTokens: data.eval_count,
          ttftMs: data.prompt_eval_duration ? data.prompt_eval_duration / 1e6 : totalDuration,
          totalLatencyMs: totalDuration,
          isJob: false,
          timestamp: new Date().toISOString(),
        });

        return {
          content: this.stripThinkingContent(data.message?.content || ''),
          agentName: 'AI Assistant',
          toolCalls: [],
          metadata: { model, duration: totalDuration, tier: 'chat' },
        };
      } catch (error) {
        console.error('[OllamaService] Chat messages error:', error);
        this.clearHealthCache();
        throw error;
      }
    });
  }

  /**
   * Execute a tool routing request (backward compatibility).
   * Unified model: uses same chat endpoint with tool-optimized settings.
   * @deprecated Use unified chat methods instead
   */
  async executeToolRequest(
    prompt: string,
    systemPrompt: string,
    signal?: AbortSignal
  ): Promise<AgentResponse> {
    const model = MODELS.foreground; // Tool routing always uses foreground (fast 4b)
    console.log(`[OllamaService] Tool request via foreground model ${model}`);

    const startTime = Date.now();
    const messages = this.suppressThinking(this.buildMessages(systemPrompt, prompt), model);

    return this.requestQueue.enqueue(model, 'tool-request', async () => {
      try {
        // Backend-aware: tool routing uses low temperature for deterministic JSON.
        const data = await this.backendAwareTextChat(
          messages,
          model,
          TOOL_NUM_PREDICT(),
          MODELS.LIMITS.tool.temperature,
          signal
        );
        const duration = Date.now() - startTime;

        const responseText = this.stripThinkingContent(data.message?.content || '');
        const parsed = this.parseJsonResponse(responseText);
        const toolCalls = this.extractToolCalls(parsed);

        // Log metrics
        logRequestMetrics({
          model,
          numCtx: STANDARD_NUM_CTX,
          promptTokens: data.prompt_eval_count,
          completionTokens: data.eval_count,
          ttftMs: data.prompt_eval_duration ? data.prompt_eval_duration / 1e6 : duration,
          totalLatencyMs: duration,
          isJob: false,
          timestamp: new Date().toISOString(),
        });

        return {
          content: String(parsed.response || parsed.thought || responseText || '').trim(),
          agentName: 'AI Assistant',
          toolCalls,
          metadata: { model, duration, tier: 'tool' },
        };
      } catch (error) {
        console.error('[OllamaService] Tool request error:', error);
        throw error;
      }
    });
  }

  /**
   * Generic completion endpoint (backward compatibility).
   * Unified model: uses chat endpoint with messages.
   * @deprecated Use executeChatRequest or streamChatResponse instead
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
      this.buildMessages(options.systemPrompt, options.prompt),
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
        logRequestMetrics({
          model,
          numCtx: STANDARD_NUM_CTX,
          promptTokens: data.prompt_eval_count,
          completionTokens: data.eval_count,
          ttftMs: data.prompt_eval_duration ? data.prompt_eval_duration / 1e6 : duration,
          totalLatencyMs: duration,
          isJob: false,
          timestamp: new Date().toISOString(),
        });

        return {
          content: this.stripThinkingContent(data.message?.content || ''),
          agentName: 'AI Assistant',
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
  async *streamChatResponse(
    messages: Array<{ role: string; content: string }>,
    model: string = MODELS.default,
    _signal?: AbortSignal,
    numPredict?: number,
    ttfDeadlineMs?: number, // if set, yields '__TTF_EXCEEDED__' when no first token within this many ms
    tools?: object[], // native tool schemas (OpenAI format) for structured tool calling
    loadTimeoutOverrideMs?: number, // override the default 30s no-first-token timeout (e.g. cloud adapters need 120s)
    // Opt in to the localThinking setting. Default false so the setting can never reach
    // background callers (daily digest, notebook summaries) — only interactive chat
    // passes true. See AiSettings.localThinking.
    allowThinking = false
  ): AsyncGenerator<string, void, unknown> {
    this.noteUserRequest();

    const startTime = Date.now();
    let firstTokenTime: number | null = null;

    // Tauri native streaming (tauriAdapter handles Tauri/browser dispatch internally)
    {
      const streamId = `stream_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;

      let resolveStream: () => void;
      let rejectStream: (err: any) => void;
      // Stream promise for coordinating async operations
      new Promise<void>((resolve, reject) => {
        resolveStream = resolve;
        rejectStream = reject;
      }).catch(() => {
        /* rejectStream is used as callback — suppress unhandled rejection */
      });

      const tokenQueue: string[] = [];
      let tokenCallback: ((token: string) => void) | null = null;
      let isDone = false;
      let streamError: Error | null = null;
      let lastTokenTime = Date.now();
      let tokenCount = 0; // Track token count for tok/s metric
      // Native tool_calls captured from the ai-stream-done event payload
      let pendingNativeToolCalls: any[] | null = null;

      const unlistenToken = await tauriAdapter.listen(
        'ai-stream-token',
        (event: any) => {
          if (event.payload.streamId === streamId) {
            lastTokenTime = Date.now();
            tokenCount++;
            const tok: string = event.payload.token ?? '';
            if (!tok) {
              if (tokenCallback) {
                tokenCallback('');
                tokenCallback = null;
              }
              return;
            }
            tokenQueue.push(tok);
            if (!firstTokenTime) firstTokenTime = Date.now();
            if (tokenCallback) {
              tokenCallback('');
              tokenCallback = null;
            }
          }
        }
      );

      const unlistenDone = await tauriAdapter.listen(
        'ai-stream-done',
        (event: any) => {
          if (event.payload.streamId === streamId) {
            // Capture native tool_calls if the model used function calling
            if (
              event.payload.toolCalls &&
              Array.isArray(event.payload.toolCalls) &&
              event.payload.toolCalls.length > 0
            ) {
              pendingNativeToolCalls = event.payload.toolCalls;
            }
            isDone = true;
            if (tokenCallback) {
              tokenCallback('');
              tokenCallback = null;
            }
            resolveStream();
          }
        }
      );

      // Reasoning ("thinking") deltas. llama-server returns the think block in
      // `reasoning_content`, so it arrives on its own event and never enters the answer
      // text. We only touch lastTokenTime: a think block can run 30-60s before the first
      // answer token, and without this the watchdog below would read that as a stalled
      // stream and trip the cloud fallback mid-thought.
      const unlistenReasoning = await tauriAdapter.listen(
        'ai-stream-reasoning',
        (event: any) => {
          if (event.payload.streamId === streamId) {
            lastTokenTime = Date.now();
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
            rejectStream(streamError);
          }
        }
      );

      // Thinking is opt-in per request (Settings → localThinking). When it is ON we must
      // NOT also inject `/no_think` — the two instructions contradict each other and the
      // model would keep answering flat. Rust mirrors this gate before it sends
      // chat_template_kwargs.enable_thinking to llama-server.
      const thinking = allowThinking && LOCAL_THINKING();
      const messagesToSend = thinking ? messages : this.suppressThinking(messages, model);

      tauriAdapter
        .invoke('ai_stream_chat', {
          model,
          messages: messagesToSend,
          streamId,
          think: this.needsThinkFalse(model) ? thinking : undefined,
          numPredict: numPredict ?? CHAT_NUM_PREDICT(),
          keepAlive: getModelKeepAlive(model),
          temperature: MODELS.LIMITS.chat.temperature, // 0.7
          topP: MODELS.LIMITS.chat.top_p, // 0.8
          topK: MODELS.LIMITS.chat.top_k, // 20
          repeatPenalty: MODELS.LIMITS.chat.repeat_penalty, // 1.0
          stop: MODELS.LIMITS.chat.stop, // ['<|im_start|>', '<|im_end|>']
          tools: tools && tools.length > 0 ? tools : undefined,
        })
        .catch((err: any) => {
          isDone = true;
          streamError = err;
          if (tokenCallback) {
            tokenCallback('');
            tokenCallback = null;
          }
          rejectStream(err);
        });

      let timedOut = false;
      try {
        const STREAM_TIMEOUT = 600000;
        // Single model — uniform timeouts.
        // qwen3:4b: cold load ~10s, prefill ~80 tok/s → LOAD_TIMEOUT=30s, TOKEN_TIMEOUT=30s
        // CRITICAL: LOAD_TIMEOUT must respect ttfDeadlineMs when provided — the TTF
        // deadline from agentController is now ~30-47s for typical contexts.
        // Use full TTF deadline as the load timeout — callers (agentController) already
        // account for tool schema prefill cost in TTF_MS. A hard 60s cap was too aggressive
        // when tool schemas add ~900-1600 tokens (≈30-60s extra prefill on CPU).
        const effectiveLoadTimeout = loadTimeoutOverrideMs ?? ttfDeadlineMs ?? 30000;
        const TOKEN_TIMEOUT = 30000; // 30s between tokens
        let firstTokenArrived = false;
        let thinkBuffer = '';

        while (!isDone || tokenQueue.length > 0) {
          const now = Date.now();
          if (now - startTime > STREAM_TIMEOUT) {
            timedOut = true;
            break;
          }
          // TTF deadline — fires within ≤100ms of deadline (reliable polling-based check).
          // Eliminates the unreliable Promise.race(nextPromise, setTimeout) in agentController.
          if (ttfDeadlineMs && !firstTokenArrived && now - startTime > ttfDeadlineMs) {
            yield '__TTF_EXCEEDED__';
            break;
          }
          if (!firstTokenArrived && now - lastTokenTime > effectiveLoadTimeout) {
            timedOut = true;
            break;
          }
          if (firstTokenArrived && now - lastTokenTime > TOKEN_TIMEOUT) {
            timedOut = true;
            break;
          }

          if (tokenQueue.length > 0) {
            const tok = tokenQueue.shift()!;
            if (tok) {
              firstTokenArrived = true;
              // Buffer tokens to handle <think> blocks that span token boundaries.
              // Only yield content we're sure is outside think blocks.
              thinkBuffer += tok;
              // If we have a partial opening <think tag, hold the buffer
              if (/<t(h(i(n(k(>)?)?)?)?)?$/i.test(thinkBuffer)) {
                // Partial tag at end — wait for more tokens
              } else if (/<think>/i.test(thinkBuffer) && !/<\/think>/i.test(thinkBuffer)) {
                // Inside a think block — hold everything
              } else {
                // Strip any complete think blocks and yield
                const cleaned = this.stripThinkingContent(thinkBuffer);
                thinkBuffer = '';
                if (cleaned) yield cleaned;
              }
            }
          } else if (isDone) {
            break;
          } else {
            await new Promise<void>((resolve) => {
              const timer = setTimeout(() => resolve(), 100);
              tokenCallback = () => {
                clearTimeout(timer);
                resolve();
              };
            });
          }
        }

        // Flush any remaining think buffer
        if (thinkBuffer) {
          const cleaned = this.stripThinkingContent(thinkBuffer);
          if (cleaned) yield cleaned;
        }

        if (timedOut) {
          const elapsed = Math.round((Date.now() - startTime) / 1000);
          const errorMsg = !firstTokenArrived
            ? `I'm having trouble reaching the AI model — no response after ${elapsed}s. Check that Ollama is running and try again.`
            : `My response was cut short after ${elapsed}s — the model may be under heavy load. Try a shorter message, or switch to cloud mode in Settings.`;
          console.error(
            `[OllamaService] Stream timeout: firstToken=${firstTokenArrived}, elapsed=${elapsed}s`
          );
          yield errorMsg;
        }

        // Native tool calling: if Ollama returned tool_calls in the done event,
        // emit them as a sentinel token so agentController can dispatch them.
        // This fires AFTER all text tokens (if any) have been yielded.
        if (!timedOut && pendingNativeToolCalls !== null) {
          const nativeCalls: any[] = pendingNativeToolCalls;
          if (nativeCalls.length > 0) {
            const { encodeNativeToolCalls } = await import('./toolSchemas');
            yield encodeNativeToolCalls(nativeCalls);
          }
        }
      } finally {
        unlistenToken();
        unlistenDone();
        unlistenError();
        unlistenReasoning();

        // Log final metrics
        const totalDuration = Date.now() - startTime;
        logRequestMetrics({
          model,
          numCtx: STANDARD_NUM_CTX,
          ttftMs: firstTokenTime ? firstTokenTime - startTime : totalDuration,
          totalLatencyMs: totalDuration,
          isJob: false,
          timestamp: new Date().toISOString(),
        });

        // Append telemetry record (fire-and-forget)
        const { tauriAdapter } = await import('./tauriAdapter');
        tauriAdapter
          .invoke('ai:telemetryAppend', {
            data: {
              ts: Date.now(),
              model: model,
              provider: 'ollama',
              ttf_ms: firstTokenTime ? firstTokenTime - startTime : null,
              total_ms: totalDuration,
              timed_out: timedOut ? 1 : 0,
              fallback_used: 0,
              token_count: tokenCount,
              tok_per_sec:
                tokenCount > 0 && totalDuration > 0
                  ? Math.round((tokenCount / (totalDuration / 1000)) * 10) / 10
                  : null,
            },
          })
          .catch(() => {}); // non-fatal
      }
    }
  }

  // ============================================================================
  // RESPONSE PARSING
  // ============================================================================

  private parseJsonResponse(text: string): any {
    try {
      return JSON.parse(text);
    } catch {
      // Try to extract JSON from markdown code blocks
      const codeBlockMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/);
      if (codeBlockMatch) {
        try {
          return JSON.parse(codeBlockMatch[1].trim());
        } catch {
          return { response: text };
        }
      }
      return { response: text };
    }
  }

  private extractToolCalls(parsed: any): ToolCall[] {
    if (parsed.tool_calls && Array.isArray(parsed.tool_calls)) {
      return parsed.tool_calls.map((tc: any) => ({
        id: tc.id || `tool-${Date.now()}`,
        name: tc.function?.name || tc.name,
        args: tc.function?.arguments || tc.args || tc.parameters || {},
      }));
    }
    if (parsed.tools && Array.isArray(parsed.tools)) {
      return parsed.tools.map((t: any) => ({
        id: t.id || `tool-${Date.now()}`,
        name: t.name,
        args: t.args || t.parameters || {},
      }));
    }
    return [];
  }

  private updateHealthCache(model: string): void {
    const now = Date.now();
    this.healthCache = {
      status: {
        healthy: true,
        modelLoaded: true,
        availableModels: [model],
        loadedModel: model,
      },
      timestamp: now,
    };
  }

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
   * Uses streaming to keep the TCP connection alive — non-streaming requests
   * drop on Windows when Ollama sits silently processing an image for minutes.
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

      const requestBody = {
        model,
        messages: ollamaMessages,
        stream: true, // streaming keeps TCP alive during long CPU vision inference
        keep_alive: getModelKeepAlive(model),
        options: {
          temperature: MODELS.LIMITS.chat.temperature,
          num_predict: CHAT_NUM_PREDICT(),
          num_ctx: STANDARD_NUM_CTX,
          repeat_penalty: MODELS.LIMITS.chat.repeat_penalty,
        },
      };

      try {
        console.log(`[OllamaService] Chat (vision-stream) via ${model}, turns=${messages.length}`);

        // Use streaming fetch directly — accumulate tokens into final response.
        // 10 min timeout: vision on CPU can take 5+ min for image encoding alone.
        const timeoutSignal = AbortSignal.timeout(600000);
        const response = await fetch(`${this.baseUrl}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(requestBody),
          signal: timeoutSignal,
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

        this.updateHealthCache(model);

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
