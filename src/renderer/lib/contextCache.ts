/**
 * Context Cache - Proactive context prefetching for AI agents
 *
 * This module provides:
 * 1. Project Context Prefetch - Pre-load tasks, events, notes when opening a project
 * 2. Smart Caching - Cache context to avoid repeated fetches
 * 3. Proactive Loading - Triggered by user activity patterns
 */

import { eventBus } from './eventBus';
import { tauriAdapter } from './tauriAdapter';
import { isCompletedTask } from './taskStatus';
import { isAwaitingResponse } from './rfiStatus';

// ============================================================================
// Types
// ============================================================================

export interface CachedProjectContext {
  projectId: string;
  tasks: any[];
  notes: any[];
  events: any[];
  rfis: any[];
  lastFetched: number;
  hash: string;
}

export interface ContextCacheOptions {
  /** How long to keep context fresh (ms) */
  maxAge: number;
  /** Maximum number of projects to cache */
  maxProjects: number;
}

const DEFAULT_OPTIONS: ContextCacheOptions = {
  maxAge: 5 * 60 * 1000, // 5 minutes
  maxProjects: 5,
};

// ============================================================================
// Context Cache
// ============================================================================

class ContextCache {
  private cache: Map<string, CachedProjectContext> = new Map();
  private options: ContextCacheOptions;
  private prefetchInProgress: Set<string> = new Set();

  constructor(options: ContextCacheOptions = DEFAULT_OPTIONS) {
    this.options = options;
  }

  /**
   * Get cached context for a project
   */
  get(projectId: string): CachedProjectContext | null {
    const cached = this.cache.get(projectId);
    if (!cached) return null;

    // Check if stale
    const age = Date.now() - cached.lastFetched;
    if (age > this.options.maxAge) {
      this.cache.delete(projectId);
      return null;
    }

    return cached;
  }

  /**
   * Pre-fetch context for a project
   */
  async prefetch(projectId: string): Promise<CachedProjectContext | null> {
    // Don't prefetch if already in progress
    if (this.prefetchInProgress.has(projectId)) {
      console.log('[ContextCache] Prefetch already in progress for:', projectId);
      return this.get(projectId);
    }

    // Don't prefetch if already cached and fresh
    const existing = this.get(projectId);
    if (existing) {
      console.log('[ContextCache] Using cached context for:', projectId);
      return existing;
    }

    this.prefetchInProgress.add(projectId);
    console.log('[ContextCache] Prefetching context for:', projectId);

    try {
      const [tasks, notes, events, rfis] = await Promise.all([
        this.fetchTasks(projectId),
        this.fetchNotes(projectId),
        this.fetchEvents(projectId),
        this.fetchRFIs(projectId),
      ]);

      const context: CachedProjectContext = {
        projectId,
        tasks,
        notes,
        events,
        rfis,
        lastFetched: Date.now(),
        hash: this.computeHash(tasks, notes, events, rfis),
      };

      // Manage cache size
      if (this.cache.size >= this.options.maxProjects) {
        const oldestKey = this.cache.keys().next().value;
        if (oldestKey) this.cache.delete(oldestKey);
      }

      this.cache.set(projectId, context);
      console.log('[ContextCache] Prefetched context for:', projectId, {
        tasks: tasks.length,
        notes: notes.length,
        events: events.length,
        rfis: rfis.length,
      });

      return context;
    } catch (error) {
      console.error('[ContextCache] Prefetch failed:', error);
      return null;
    } finally {
      this.prefetchInProgress.delete(projectId);
    }
  }

  /**
   * Pre-fetch multiple projects
   */
  async prefetchMultiple(projectIds: string[]): Promise<void> {
    await Promise.all(projectIds.map((id) => this.prefetch(id).catch(() => null)));
  }

  /**
   * Invalidate cache for a project
   */
  invalidate(projectId: string): void {
    this.cache.delete(projectId);
    console.log('[ContextCache] Invalidated:', projectId);
  }

  /**
   * Clear entire cache
   */
  clear(): void {
    this.cache.clear();
    console.log('[ContextCache] Cleared');
  }

  /**
   * Get cache status
   */
  getStatus(): { cachedProjects: number; projects: string[] } {
    return {
      cachedProjects: this.cache.size,
      projects: Array.from(this.cache.keys()),
    };
  }

  // -------------------------------------------------------------------------
  // Private fetch methods
  // -------------------------------------------------------------------------

  private async fetchTasks(projectId: string): Promise<any[]> {
    try {
      return (await tauriAdapter.invoke('task:list', { projectId })) || [];
    } catch {
      return [];
    }
  }

  private async fetchNotes(projectId: string): Promise<any[]> {
    try {
      return (await tauriAdapter.invoke('note:list', { projectId })) || [];
    } catch {
      return [];
    }
  }

  private async fetchEvents(projectId: string): Promise<any[]> {
    try {
      return (await tauriAdapter.invoke('event:list', { projectId })) || [];
    } catch {
      return [];
    }
  }

  private async fetchRFIs(projectId: string): Promise<any[]> {
    try {
      // RFI is stored as notes with metadata.type === 'rfi'
      const notes = (await tauriAdapter.invoke<any[]>('note:list', {})) || [];
      return notes.filter((n: any) => n.metadata?.type === 'rfi' && n.projectId === projectId);
    } catch {
      return [];
    }
  }

  private computeHash(tasks: any[], notes: any[], events: any[], rfis: any[]): string {
    const data = `${tasks.length}-${notes.length}-${events.length}-${rfis.length}`;
    let hash = 0;
    for (let i = 0; i < data.length; i++) {
      const char = data.charCodeAt(i);
      hash = (hash << 5) - hash + char;
      hash = hash & hash;
    }
    return hash.toString(36);
  }
}

// Export singleton
export const contextCache = new ContextCache();

// Track if prefetch has been initialized to prevent duplicate subscriptions
let prefetchInitialized = false;
let prefetchUnsubscribe: (() => void)[] = [];

/**
 * Initialize automatic prefetching based on user activity
 * Idempotent - safe to call multiple times
 */
export function initContextPrefetch(): void {
  if (prefetchInitialized) {
    console.log('[ContextPrefetch] Already initialized, skipping');
    return;
  }
  console.log('[ContextPrefetch] Initializing...');

  // Listen for project view events
  prefetchUnsubscribe.push(
    eventBus.on('project:viewed', async (event) => {
      const projectId = event.projectId;
      if (projectId) {
        console.log('[ContextPrefetch] Project viewed, prefetching context:', projectId);
        await contextCache.prefetch(projectId);
      }
    })
  );

  // Listen for task/note changes and invalidate cache
  prefetchUnsubscribe.push(
    eventBus.on('task:created', (event) => {
      if (event.projectId) {
        contextCache.invalidate(event.projectId);
      }
    })
  );

  prefetchUnsubscribe.push(
    eventBus.on('task:updated', (event) => {
      if (event.projectId) {
        contextCache.invalidate(event.projectId);
      }
    })
  );

  prefetchUnsubscribe.push(
    eventBus.on('note:created', (event) => {
      if (event.projectId) {
        contextCache.invalidate(event.projectId);
      }
    })
  );

  prefetchUnsubscribe.push(
    eventBus.on('note:updated', (event) => {
      if (event.projectId) {
        contextCache.invalidate(event.projectId);
      }
    })
  );

  prefetchInitialized = true;
  console.log('[ContextPrefetch] Initialized');
}

/**
 * Cleanup prefetch subscriptions (called on shutdown)
 */
export function cleanupContextPrefetch(): void {
  if (!prefetchInitialized) return;
  prefetchUnsubscribe.forEach((unsub) => unsub());
  prefetchUnsubscribe = [];
  prefetchInitialized = false;
  console.log('[ContextPrefetch] Cleanup complete');
}

// ============================================================================
// Context Summarizer
// ============================================================================

/**
 * Get a summary of cached context for AI prompts
 */
export function getContextSummary(context: CachedProjectContext): string {
  const parts: string[] = [];

  // Tasks summary
  const todoTasks = context.tasks.filter((t: any) => t.status === 'todo');
  const inProgressTasks = context.tasks.filter((t: any) => t.status === 'in-progress');
  const doneTasks = context.tasks.filter((t: any) => isCompletedTask(t));

  if (context.tasks.length > 0) {
    parts.push(
      `Tasks (${context.tasks.length}): ${todoTasks.length} todo, ${inProgressTasks.length} in progress, ${doneTasks.length} done`
    );
  }

  // Notes summary
  if (context.notes.length > 0) {
    const noteTitles = context.notes
      .slice(0, 3)
      .map((n: any) => n.title)
      .join(', ');
    parts.push(
      `Notes (${context.notes.length}): ${noteTitles}${context.notes.length > 3 ? '...' : ''}`
    );
  }

  // Upcoming events
  const now = Date.now();
  const upcoming = context.events.filter((e: any) => e.start_time > now);
  if (upcoming.length > 0) {
    parts.push(`Upcoming events (${upcoming.length})`);
  }

  // Open RFIs
  const openRfis = context.rfis.filter((r: any) => isAwaitingResponse(r));
  if (openRfis.length > 0) {
    parts.push(`Open RFIs: ${openRfis.length}`);
  }

  return parts.length > 0 ? parts.join('\n') : 'No context available';
}
