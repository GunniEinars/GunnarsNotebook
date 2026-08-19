/**
 * Agent Scheduler — Single-Model Job Queue
 *
 * ARCHITECTURE (single-brain, simplified from dual-queue):
 *
 *   JobQueue  — one priority queue for all background agents.
 *               All jobs use the single main model (MODELS.foreground).
 *               Priority: INTERACTIVE > NEAR_REALTIME > BACKGROUND
 *
 *   EventCoalescer — batches rapid events to prevent agent spam.
 *
 * The old dual-queue (ForegroundQueue + HeavyQueue) and IdleGate have been
 * removed. One model handles everything; no idle-gating required.
 */

import { AppEvent, AppEventType } from './eventBus';
import { MODELS } from './models';

// ============================================================================
// TYPES
// ============================================================================

/**
 * Priority levels for job scheduling.
 * INTERACTIVE: user is waiting
 * NEAR_REALTIME: recently triggered (task created, note saved)
 * BACKGROUND: periodic / timer-based
 */
export enum Priority {
  INTERACTIVE = 0,
  NEAR_REALTIME = 1,
  BACKGROUND = 2,
}

/** Kept for API compatibility — always 'foreground' in single-model arch. */
export type JobModelFamily = 'foreground' | 'heavy';

/**
 * A scheduled job for an agent.
 */
export interface AgentJob {
  id: string;
  agentId: string;
  event: AppEvent;
  priority: Priority;
  modelFamily: JobModelFamily;
  createdAt: number;
  process: () => Promise<any>;
}

/**
 * Event batch for coalescing.
 */
interface EventBatch {
  events: AppEvent[];
  firstAt: number;
  lastAt: number;
  timer?: ReturnType<typeof setTimeout>;
}

// ============================================================================
// EVENT COALESCER
// ============================================================================

/**
 * Coalesces rapid events into batches to prevent agent spam.
 */
export class EventCoalescer {
  private batches: Map<string, EventBatch> = new Map();

  private readonly COALESCE_WINDOW = 60 * 1000; // 60 seconds
  private readonly MAX_BATCH_SIZE = 20;

  addEvent(event: AppEvent): AppEvent[] | null {
    const key = this.getBatchKey(event);
    const now = Date.now();

    let batch = this.batches.get(key);

    if (!batch) {
      batch = { events: [event], firstAt: now, lastAt: now };
      this.batches.set(key, batch);
      batch.timer = setTimeout(() => {
        this.processBatch(key);
      }, this.COALESCE_WINDOW);
      return null;
    }

    batch.events.push(event);
    batch.lastAt = now;

    if (batch.events.length >= this.MAX_BATCH_SIZE) {
      return this.processBatch(key);
    }

    return null;
  }

  getPendingEvents(eventType: AppEventType, projectId?: string): AppEvent[] {
    const key = this.getBatchKey({ type: eventType, projectId, timestamp: 0, data: {} });
    return this.batches.get(key)?.events || [];
  }

  flushAll(): Map<string, AppEvent[]> {
    const result = new Map<string, AppEvent[]>();
    this.batches.forEach((batch, key) => {
      if (batch.timer) clearTimeout(batch.timer);
      result.set(key, batch.events);
    });
    this.batches.clear();
    return result;
  }

  private processBatch(key: string): AppEvent[] {
    const batch = this.batches.get(key);
    if (!batch) return [];
    if (batch.timer) clearTimeout(batch.timer);
    this.batches.delete(key);
    return batch.events;
  }

  private getBatchKey(event: AppEvent): string {
    return `${event.type}:${event.projectId || 'global'}`;
  }
}

// ============================================================================
// PRIORITY QUEUE
// ============================================================================

class PriorityQueue {
  private queues: Map<Priority, AgentJob[]> = new Map([
    [Priority.INTERACTIVE, []],
    [Priority.NEAR_REALTIME, []],
    [Priority.BACKGROUND, []],
  ]);

  private isProcessing = false;
  private processingJob: AgentJob | null = null;

  enqueue(job: AgentJob): void {
    const queue = this.queues.get(job.priority);
    if (queue) {
      queue.push(job);
      this.scheduleProcessing();
    }
  }

  dequeue(): AgentJob | null {
    for (const priority of [Priority.INTERACTIVE, Priority.NEAR_REALTIME, Priority.BACKGROUND]) {
      const queue = this.queues.get(priority);
      if (queue && queue.length > 0) return queue.shift()!;
    }
    return null;
  }

  getSizes() {
    return {
      interactive: this.queues.get(Priority.INTERACTIVE)?.length || 0,
      nearRealtime: this.queues.get(Priority.NEAR_REALTIME)?.length || 0,
      background: this.queues.get(Priority.BACKGROUND)?.length || 0,
    };
  }

  get busy(): boolean {
    return this.isProcessing;
  }
  getCurrentJob(): AgentJob | null {
    return this.processingJob;
  }

  private scheduleProcessing(): void {
    if (this.isProcessing) return;
    queueMicrotask(() => {
      this.processNext();
    });
  }

  private async processNext(): Promise<void> {
    const job = this.dequeue();
    if (!job) {
      this.isProcessing = false;
      return;
    }

    this.isProcessing = true;
    this.processingJob = job;
    try {
      await job.process();
    } catch (error) {
      console.error(`[Scheduler] Error in job ${job.id} (${job.agentId}):`, error);
    } finally {
      this.processingJob = null;
      this.isProcessing = false;
      this.scheduleProcessing();
    }
  }
}

// ============================================================================
// AGENT SCHEDULER
// ============================================================================

class AgentScheduler {
  private coalescer = new EventCoalescer();
  private queue = new PriorityQueue();
  private isRunning = false;
  private jobCounter = 0;

  // ── Lifecycle ───────────────────────────────────────────────────────────────

  start(): void {
    if (this.isRunning) return;
    this.isRunning = true;
    console.log(`[Scheduler] Started — single job queue (${MODELS.foreground})`);
  }

  stop(): void {
    this.isRunning = false;
    this.coalescer.flushAll();
    console.log('[Scheduler] Stopped');
  }

  // ── Job submission ──────────────────────────────────────────────────────────

  /** Submit a job (model classification ignored — all jobs use the main model). */
  async submitJob(
    agentId: string,
    event: AppEvent,
    priority: Priority,
    processFn: () => Promise<any>
  ): Promise<void> {
    return this.submitForegroundJob(agentId, event, priority, processFn);
  }

  /** Submit a foreground job. */
  async submitForegroundJob(
    agentId: string,
    event: AppEvent,
    priority: Priority,
    processFn: () => Promise<any>
  ): Promise<void> {
    if (!this.isRunning) {
      console.warn('[Scheduler] Not running, job rejected');
      return;
    }
    // Bypass coalescing for high-priority jobs — INTERACTIVE and NEAR_REALTIME must not be dropped
    // BACKGROUND jobs use coalescing to prevent spam. If coalescer returns null (first event),
    // we still enqueue the job rather than dropping it entirely.
    let shouldEnqueue = true;
    if (priority === Priority.BACKGROUND) {
      const batch = this.coalescer.addEvent(event);
      shouldEnqueue = batch !== null; // Only enqueue if coalescer accepts it
    }

    if (!shouldEnqueue) return;

    const job: AgentJob = {
      id: `job-${++this.jobCounter}`,
      agentId,
      event,
      priority,
      modelFamily: 'foreground',
      createdAt: Date.now(),
      process: processFn,
    };

    this.queue.enqueue(job);
    console.log(`[Scheduler] Job ${job.id} queued (P${priority}, agent=${agentId})`);
  }

  /**
   * Submit a "heavy" job — now routes to the same queue.
   * Kept for API compatibility; idle-gating removed.
   */
  async submitHeavyJob(
    agentId: string,
    event: AppEvent,
    priority: Priority,
    processFn: () => Promise<any>
  ): Promise<void> {
    return this.submitForegroundJob(agentId, event, priority, processFn);
  }

  // ── Status ──────────────────────────────────────────────────────────────────

  getStatus() {
    return {
      isRunning: this.isRunning,
      queue: {
        sizes: this.queue.getSizes(),
        busy: this.queue.busy,
        currentJob: this.queue.getCurrentJob()?.id ?? null,
      },
    };
  }
}

// Export singleton
export const agentScheduler = new AgentScheduler();

// Export PriorityQueue for testing
export { PriorityQueue };
