/**
 * AI request queue — serializes requests that contend for the SAME local resource.
 *
 * Why a queue at all: Ollama holds one model in RAM at a time, so interleaved requests for
 * different models cause thrashing (unload/reload per request). The queue serializes them and
 * warms the incoming model on a switch.
 *
 * IMPORTANT — the model-switch gate REJECTS the request when warmup fails. That is deliberate
 * (a request against an unloadable model would fail anyway, slower), but it means the warmup
 * callback MUST route each model to the backend that actually serves it. It did not, and one
 * photo/OCR request would then break the next local text request, Atlas cycles included.
 * See aiRouting.ts and OllamaService.warmupModelDirect.
 *
 * Extracted from ollamaService.ts unchanged so both the text service (llama-server) and the
 * Ollama specialist service can share ONE instance — they compete for the same CPU, so they
 * must not run concurrently.
 */

import { eventBus } from './eventBus';


export interface QueueItem<T = any> {
  model: string;
  label: string;
  execute: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: any) => void;
  addedAt: number;
}

export class RequestQueue {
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

/**
 * The single shared queue instance. Both AI services enqueue here — a vision request and a
 * chat request on a CPU-only machine cannot usefully run at the same time.
 */
export const aiRequestQueue = new RequestQueue();
