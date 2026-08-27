/**
 * Project State Cache - Shared context for agents
 *
 * This module provides a cached, incremental view of project state
 * so agents don't need to re-read the entire project history.
 *
 * Features:
 * - Cached project state with delta tracking
 * - Incremental updates
 * - RAG integration for relevant context
 */

import { tauriAdapter } from './tauriAdapter';
import { ragService } from './ragService';
import { isOpenTask, isCompletedTask } from './taskStatus';
import { isAwaitingResponse } from './rfiStatus';

// ============================================================================
// Types
// ============================================================================

export interface ProjectState {
  projectId: string;
  projectName: string;
  projectStatus: string;

  // Cached counts
  taskCount: number;
  doneTaskCount: number;
  overdueTaskCount: number;
  noteCount: number;
  rfiCount: number;
  openRfiCount: number;

  // Recent items (last 10)
  recentTasks: TaskSummary[];
  recentNotes: NoteSummary[];
  recentRfis: RfiSummary[];

  // Delta tracking
  lastUpdated: number;
  deltaSinceLastUpdate: DeltaInfo;

  // RAG context
  relevantContext: string;
}

export interface TaskSummary {
  id: string;
  title: string;
  status: string;
  priority: string;
  dueDate?: number;
}

export interface NoteSummary {
  id: string;
  title: string;
  createdAt: number;
}

export interface RfiSummary {
  id: string;
  title: string;
  status: string;
  dueDate?: number;
}

export interface DeltaInfo {
  tasksCreated: number;
  tasksCompleted: number;
  notesCreated: number;
  rfisCreated: number;
  deadlineChanges: number;
  statusChanges: number;
}

// ============================================================================
// Project State Cache
// ============================================================================

class ProjectStateCache {
  private cache: Map<string, ProjectState> = new Map();
  private lastFetch: Map<string, number> = new Map();

  /** Cache TTL in milliseconds */
  private readonly CACHE_TTL = 30 * 1000; // 30 seconds

  /** Max items to keep in recent lists */
  private readonly MAX_RECENT = 10;

  /**
   * Get project state (from cache if fresh, otherwise fetch)
   */
  async getProjectState(projectId: string): Promise<ProjectState | null> {
    const cached = this.cache.get(projectId);
    const lastFetch = this.lastFetch.get(projectId) || 0;

    if (cached && Date.now() - lastFetch < this.CACHE_TTL) {
      return cached;
    }

    return this.fetchProjectState(projectId);
  }

  /**
   * Force refresh project state
   */
  async refreshProjectState(projectId: string): Promise<ProjectState | null> {
    return this.fetchProjectState(projectId);
  }

  /**
   * Invalidate cache for a project
   */
  invalidate(projectId: string): void {
    this.cache.delete(projectId);
    this.lastFetch.delete(projectId);
  }

  /**
   * Invalidate all caches
   */
  invalidateAll(): void {
    this.cache.clear();
    this.lastFetch.clear();
  }

  /**
   * Get delta since last agent run for a project
   */
  async getDelta(projectId: string, since: number): Promise<DeltaInfo> {
    try {
      // Get events from event bus history
      const { eventBus } = await import('./eventBus');
      const events = eventBus.getHistoryByProject(projectId).filter((e) => e.timestamp >= since);

      const delta: DeltaInfo = {
        tasksCreated: 0,
        tasksCompleted: 0,
        notesCreated: 0,
        rfisCreated: 0,
        deadlineChanges: 0,
        statusChanges: 0,
      };

      for (const event of events) {
        switch (event.type) {
          case 'task:created':
            delta.tasksCreated++;
            break;
          case 'task:status_changed':
            if (event.data.newStatus === 'done') {
              delta.tasksCompleted++;
            }
            delta.statusChanges++;
            break;
          case 'task:deadline_changed':
            delta.deadlineChanges++;
            break;
          case 'note:created':
            delta.notesCreated++;
            break;
          case 'rfi:created':
            delta.rfisCreated++;
            break;
        }
      }

      return delta;
    } catch (error) {
      console.error('[ProjectStateCache] Error getting delta:', error);
      return {
        tasksCreated: 0,
        tasksCompleted: 0,
        notesCreated: 0,
        rfisCreated: 0,
        deadlineChanges: 0,
        statusChanges: 0,
      };
    }
  }

  /**
   * Get RAG context for a query
   */
  async getRagContext(query: string, projectId?: string): Promise<string> {
    try {
      const response = await ragService.query({
        query,
        maxResults: 2, // Reduced from 5 to stay within 1000 token budget
        sources: projectId ? [projectId] : undefined,
      });

      if (!response.success || !response.context) {
        return '';
      }

      return response.context.relevantDocuments
        .map((d) => d.metadata?.contentPreview || '')
        .filter(Boolean)
        .join('\n\n')
        .substring(0, 1500); // Limit context size
    } catch (error) {
      console.error('[ProjectStateCache] Error getting RAG context:', error);
      return '';
    }
  }

  /**
   * Fetch fresh project state from backend
   */
  private async fetchProjectState(projectId: string): Promise<ProjectState | null> {
    try {
      // Fetch all data in parallel
      const [project, tasks, notes, rfis] = await Promise.all([
        tauriAdapter.invoke('project:get', { id: projectId }),
        tauriAdapter.invoke('task:list', { projectId }),
        tauriAdapter.invoke('note:list', { projectId }),
        tauriAdapter.invoke('rfi:list', { projectId }),
      ]);

      if (!project) {
        return null;
      }

      const now = Date.now();
      const taskList = (tasks || []) as any[];
      const noteList = (notes || []) as any[];
      const rfiList = (rfis || []) as any[];

      // Calculate counts
      const taskCount = taskList.length;
      const doneTaskCount = taskList.filter((t) => isCompletedTask(t)).length;
      const overdueTaskCount = taskList.filter(
        (t) => t.dueDate && t.dueDate < now && isOpenTask(t)
      ).length;
      const rfiCount = rfiList.length;
      const openRfiCount = rfiList.filter((r) => isAwaitingResponse(r)).length;

      // Get recent items
      const recentTasks = taskList
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        .slice(0, this.MAX_RECENT)
        .map((t) => ({
          id: t.id,
          title: t.title,
          status: t.status,
          priority: t.priority,
          dueDate: t.dueDate,
        }));

      const recentNotes = noteList
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
        .slice(0, this.MAX_RECENT)
        .map((n) => ({
          id: n.id,
          title: n.title,
          createdAt: n.createdAt,
        }));

      const recentRfis = rfiList
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
        .slice(0, this.MAX_RECENT)
        .map((r) => ({
          id: r.id,
          title: r.subject || r.rfiNo || r.id,
          status: r.status,
          dueDate: r.responseDue,
        }));

      // Get delta since last update
      const lastUpdate = this.lastFetch.get(projectId) || 0;
      const delta = await this.getDelta(projectId, lastUpdate);

      // Build state
      const state: ProjectState = {
        projectId,
        projectName: (project as any).name || 'Unknown',
        projectStatus: (project as any).status || 'active',
        taskCount,
        doneTaskCount,
        overdueTaskCount,
        noteCount: noteList.length,
        rfiCount,
        openRfiCount,
        recentTasks,
        recentNotes,
        recentRfis,
        lastUpdated: now,
        deltaSinceLastUpdate: delta,
        relevantContext: '', // Will be populated on demand
      };

      // Cache it
      this.cache.set(projectId, state);
      this.lastFetch.set(projectId, now);

      return state;
    } catch (error) {
      console.error('[ProjectStateCache] Error fetching project state:', error);
      return null;
    }
  }

  /**
   * Build a concise context string for agents
   */
  buildContextString(state: ProjectState): string {
    const lines: string[] = [
      `Project: ${state.projectName} (${state.projectStatus})`,
      `Tasks: ${state.doneTaskCount}/${state.taskCount} done, ${state.overdueTaskCount} overdue`,
      `Notes: ${state.noteCount}`,
      `RFIs: ${state.openRfiCount}/${state.rfiCount} open`,
    ];

    // Add delta if significant
    const delta = state.deltaSinceLastUpdate;
    const deltaParts: string[] = [];
    if (delta.tasksCreated > 0) deltaParts.push(`${delta.tasksCreated} new tasks`);
    if (delta.tasksCompleted > 0) deltaParts.push(`${delta.tasksCompleted} completed`);
    if (delta.notesCreated > 0) deltaParts.push(`${delta.notesCreated} new notes`);
    if (delta.rfisCreated > 0) deltaParts.push(`${delta.rfisCreated} new RFIs`);
    if (delta.deadlineChanges > 0) deltaParts.push(`${delta.deadlineChanges} deadline changes`);

    if (deltaParts.length > 0) {
      lines.push(`Recent changes: ${deltaParts.join(', ')}`);
    }

    return lines.join('\n');
  }
}

// Export singleton
export const projectStateCache = new ProjectStateCache();
