/**
 * Agent Context - Provides context to AI agents without direct database access
 *
 * This module provides a clean interface for agents to access project data,
 * recent events, and other context needed for their analysis.
 */

import { eventBus, AppEvent } from './eventBus';
import { tauriAdapter } from './tauriAdapter';
import { isOpenTask, isCompletedTask } from './taskStatus';
import { isAwaitingResponse, type RfiStatus } from './rfiStatus';

// Type definitions for context data
export interface Project {
  id: string;
  name: string;
  description?: string;
  status: string;
  created_at: number;
  updated_at: number;
  deadline?: number;
  budget?: number;
}

export interface Task {
  id: string;
  projectId: string;
  title: string;
  description?: string;
  status: 'todo' | 'in-progress' | 'review' | 'done';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  dueDate?: number;
  createdAt: number;
  updatedAt: number;
  // Runtime field is `assignee` (Rust Task struct). Was wrongly declared `assignedTo`.
  assignee?: string;
  estimatedHours?: number;
  actualHours?: number;
  dependencies?: string[];
}

export interface Note {
  id: string;
  // Rust Note serializes camelCase (serde rename). Was wrongly declared snake_case.
  projectId: string;
  title: string;
  content: string;
  createdAt: number;
  updatedAt: number;
  author?: string;
  tags?: string[];
}

export interface RFI {
  id: string;
  projectId: string;
  subject: string;
  question: string;
  // The register's real vocabulary (see lib/rfiStatus.ts). This declared
  // `'open' | 'answered' | 'closed'`, a set the register never writes.
  status: RfiStatus | string;
  createdAt: number;
  updatedAt: number;
  response?: string;
  answeredAt?: number;
  responseDue?: number;
  rfiNo?: string;
}

export interface TimeEntry {
  id: string;
  project_id: string;
  task_id?: string;
  user_id?: string;
  description: string;
  hours: number;
  date: number;
  created_at: number;
  billable?: boolean;
  rate?: number;
}

export interface Photo {
  id: string;
  project_id: string;
  path: string;
  filename: string;
  description?: string;
  taken_at?: number;
  created_at: number;
  tags?: string[];
  ocr_text?: string;
  thumbnail_base64?: string; // Base64 encoded thumbnail for vision analysis
}

export interface CalendarEvent {
  id: string;
  project_id: string;
  title: string;
  description?: string;
  start_time: number;
  end_time: number;
  location?: string;
  attendees?: string[];
  created_at: number;
}

export interface RAGResult {
  id: string;
  content: string;
  similarity: number;
  metadata?: Record<string, any>;
}

/**
 * Aggregated portfolio metrics
 */
export interface PortfolioMetrics {
  totalProjects: number;
  totalTasks: number;
  completedTasks: number;
  overdueTasks: number;
  totalBudget: number;
  budgetUsed: number;
  upcomingDeadlines: Array<{
    projectId: string;
    projectName: string;
    taskTitle: string;
    dueDate: number;
  }>;
  tasksByStatus: {
    todo: number;
    in_progress: number;
    review: number;
    done: number;
  };
}

/**
 * Cross-project risk
 */
export interface CrossProjectRisk {
  id: string;
  category: 'schedule' | 'budget' | 'resource' | 'quality' | 'communication';
  severity: 'low' | 'medium' | 'high' | 'critical';
  description: string;
  affectedProjects: string[];
  mitigation: string;
}

/**
 * Context provided to agents for analysis
 */
export interface AgentContext {
  /** Current project ID being viewed/worked on */
  currentProjectId: string | null;

  /** Get a project by ID */
  getProject: (id: string) => Promise<Project | null>;

  /** Get all tasks for a project */
  getTasks: (projectId: string) => Promise<Task[]>;

  /** Get a single task by ID */
  getTask: (taskId: string) => Promise<Task | null>;

  /** Get all notes for a project */
  getNotes: (projectId: string) => Promise<Note[]>;

  /** Get all RFIs for a project */
  getRFIs: (projectId: string) => Promise<RFI[]>;

  /** Get all time entries for a project */
  getTimeEntries: (projectId: string) => Promise<TimeEntry[]>;

  /** Get all photos for a project */
  getPhotos: (projectId: string) => Promise<Photo[]>;

  /** Get all calendar events for a project */
  getEvents: (projectId: string) => Promise<CalendarEvent[]>;

  /** Get recent events from the event bus */
  getRecentEvents: (since: number) => AppEvent[];

  /** Get recent events for a specific project */
  getRecentProjectEvents: (projectId: string, since: number) => AppEvent[];

  /** Query the RAG system for relevant documents */
  queryRAG: (query: string, projectId?: string) => Promise<RAGResult[]>;

  /** Get all projects */
  getAllProjects: () => Promise<Project[]>;

  /** Get all tasks across all projects */
  getAllTasks: () => Promise<Task[]>;

  /** Get aggregated metrics across all projects */
  getPortfolioMetrics: () => Promise<PortfolioMetrics>;

  /** Get cross-project risks */
  getCrossProjectRisks: () => Promise<CrossProjectRisk[]>;
}

/**
 * AgentContextProvider - Provides context to agents
 *
 * This class wraps the Tauri adapter and event bus to provide
 * a clean interface for agents to access data.
 */
class AgentContextProvider {
  private _currentProjectId: string | null = null;

  /**
   * Set the current project ID (called when user navigates to a project)
   */
  setCurrentProject(projectId: string | null): void {
    this._currentProjectId = projectId;
  }

  /**
   * Get the current project ID
   */
  get currentProjectId(): string | null {
    return this._currentProjectId;
  }

  /**
   * Get the agent context object
   */
  getContext(): AgentContext {
    return {
      currentProjectId: this._currentProjectId,

      getProject: async (id: string) => {
        try {
          const result = await tauriAdapter.invoke('project:get', { id });
          return result as Project | null;
        } catch (error) {
          console.error('[AgentContext] Error getting project:', error);
          return null;
        }
      },

      getTasks: async (projectId: string) => {
        try {
          const result = await tauriAdapter.invoke('task:list', { projectId });
          return (result || []) as Task[];
        } catch (error) {
          console.error('[AgentContext] Error getting tasks:', error);
          return [];
        }
      },

      getTask: async (taskId: string) => {
        try {
          const result = await tauriAdapter.invoke('task:get', { id: taskId });
          return result as Task | null;
        } catch (error) {
          console.error('[AgentContext] Error getting task:', error);
          return null;
        }
      },

      getNotes: async (projectId: string) => {
        try {
          const result = await tauriAdapter.invoke('note:list', { projectId });
          return (result || []) as Note[];
        } catch (error) {
          console.error('[AgentContext] Error getting notes:', error);
          return [];
        }
      },

getRFIs: async (projectId: string) => {
        try {
          // RFI is stored as notes with metadata.type === 'rfi'
          const notes = (await tauriAdapter.invoke<any[]>('note:list', {})) || [];
          return notes.filter((n: any) => n.metadata?.type === 'rfi' && n.projectId === projectId) as RFI[];
        } catch (error) {
          console.error('[AgentContext] Error getting RFIs:', error);
          return [];
        }
      },

      getTimeEntries: async (projectId: string) => {
        try {
          const result = await tauriAdapter.invoke('time_entry:list', { projectId });
          return (result || []) as TimeEntry[];
        } catch (error) {
          console.error('[AgentContext] Error getting time entries:', error);
          return [];
        }
      },

      getPhotos: async (_projectId: string) => {
        // Photo listing not yet implemented in backend — return empty
        // TODO: implement photo_list command in Rust when photo management is built
        return [] as Photo[];
      },

      getEvents: async (projectId: string) => {
        try {
          const result = await tauriAdapter.invoke('event:list', { projectId });
          return (result || []) as CalendarEvent[];
        } catch (error) {
          console.error('[AgentContext] Error getting events:', error);
          return [];
        }
      },

      getRecentEvents: (since: number) => {
        return eventBus.getHistory(since);
      },

      getRecentProjectEvents: (projectId: string, since: number) => {
        return eventBus.getHistoryByProject(projectId).filter((e) => e.timestamp >= since);
      },

      queryRAG: async (query: string, projectId?: string) => {
        try {
          // Import RAG service dynamically to avoid circular dependencies
          const { ragService } = await import('./ragService');
          const response = await ragService.query({
            query,
            maxResults: 5,
            sources: projectId ? [projectId] : undefined,
          });

          if (!response.success || !response.context) {
            return [];
          }

          return response.context.relevantDocuments.map((r) => ({
            id: r.id,
            content: r.metadata?.contentPreview || '',
            similarity: r.score,
            metadata: r.metadata,
          }));
        } catch (error) {
          console.error('[AgentContext] Error querying RAG:', error);
          return [];
        }
      },

      getAllProjects: async () => {
        try {
          const result = await tauriAdapter.invoke('project:list');
          return (result || []) as Project[];
        } catch (error) {
          console.error('[AgentContext] Error getting all projects:', error);
          return [];
        }
      },

      getAllTasks: async () => {
        try {
          const projects = ((await tauriAdapter.invoke('project:list')) as Project[]) || [];
          let allTasks: Task[] = [];
          for (const project of projects) {
            const tasks =
              ((await tauriAdapter.invoke('task:list', { projectId: project.id })) as Task[]) || [];
            allTasks = [...allTasks, ...tasks];
          }
          return allTasks;
        } catch (error) {
          console.error('[AgentContext] Error getting all tasks:', error);
          return [];
        }
      },

      getPortfolioMetrics: async () => {
        try {
          const projects = ((await tauriAdapter.invoke('project:list')) as Project[]) || [];
          const now = Date.now();
          const oneWeekFromNow = now + 7 * 24 * 60 * 60 * 1000;

          let totalTasks = 0;
          let completedTasks = 0;
          let overdueTasks = 0;
          const upcomingDeadlines: PortfolioMetrics['upcomingDeadlines'] = [];
          const tasksByStatus = { todo: 0, in_progress: 0, review: 0, done: 0 };

          for (const project of projects) {
            const tasks =
              ((await tauriAdapter.invoke('task:list', { projectId: project.id })) as Task[]) || [];
            totalTasks += tasks.length;

            for (const task of tasks) {
              tasksByStatus[task.status as keyof typeof tasksByStatus]++;

              if (isCompletedTask(task)) {
                completedTasks++;
              }

              if (task.dueDate && task.dueDate < now && isOpenTask(task)) {
                overdueTasks++;
              }

              if (
                task.dueDate &&
                task.dueDate > now &&
                task.dueDate <= oneWeekFromNow &&
                isOpenTask(task)
              ) {
                upcomingDeadlines.push({
                  projectId: project.id,
                  projectName: project.name,
                  taskTitle: task.title,
                  dueDate: task.dueDate,
                });
              }
            }
          }

          return {
            totalProjects: projects.length,
            totalTasks,
            completedTasks,
            overdueTasks,
            totalBudget: projects.reduce((sum: number, p) => sum + (p.budget || 0), 0),
            budgetUsed: 0,
            upcomingDeadlines: upcomingDeadlines.sort((a, b) => a.dueDate - b.dueDate).slice(0, 10),
            tasksByStatus,
          };
        } catch (error) {
          console.error('[AgentContext] Error getting portfolio metrics:', error);
          return {
            totalProjects: 0,
            totalTasks: 0,
            completedTasks: 0,
            overdueTasks: 0,
            totalBudget: 0,
            budgetUsed: 0,
            upcomingDeadlines: [],
            tasksByStatus: { todo: 0, in_progress: 0, review: 0, done: 0 },
          };
        }
      },

      getCrossProjectRisks: async () => {
        const risks: CrossProjectRisk[] = [];
        const now = Date.now();

        try {
          const projects = ((await tauriAdapter.invoke('project:list')) as Project[]) || [];

          for (const project of projects) {
            const tasks =
              ((await tauriAdapter.invoke('task:list', { projectId: project.id })) as Task[]) || [];
            const rfis =
              ((await tauriAdapter.invoke('rfi:list', { projectId: project.id })) as RFI[]) || [];

            // Check for overdue tasks
            const overdue = tasks.filter(
              (t: Task) => t.dueDate && t.dueDate < now && isOpenTask(t)
            );

            if (overdue.length >= 3) {
              risks.push({
                id: `overdue-${project.id}`,
                category: 'schedule',
                severity: 'high',
                description: `${project.name}: ${overdue.length} overdue tasks`,
                affectedProjects: [project.id],
                mitigation: 'Review and prioritize overdue tasks',
              });
            }

            // Check for stalled tasks (in progress > 7 days)
            const stalled = tasks.filter((t: Task) => {
              const daysSinceUpdate = (now - t.updatedAt) / (1000 * 60 * 60 * 24);
              return t.status === 'in-progress' && daysSinceUpdate > 7;
            });

            if (stalled.length >= 2) {
              risks.push({
                id: `stalled-${project.id}`,
                category: 'schedule',
                severity: 'medium',
                description: `${project.name}: ${stalled.length} stalled tasks (no update in 7+ days)`,
                affectedProjects: [project.id],
                mitigation: 'Check on stalled tasks and update status',
              });
            }

            // Check for unanswered RFIs
            // `status === 'open'` matched nothing — the register writes
            // draft/submitted/under_review, never 'open'.
            const openRfis = rfis.filter((r: RFI) => isAwaitingResponse(r));
            const oldRfis = openRfis.filter((r: RFI) => {
              const daysOpen = (now - r.createdAt) / (1000 * 60 * 60 * 24);
              return daysOpen > 5;
            });

            if (oldRfis.length > 0) {
              risks.push({
                id: `rfi-${project.id}`,
                category: 'communication',
                severity: 'medium',
                description: `${project.name}: ${oldRfis.length} unanswered RFIs (5+ days)`,
                affectedProjects: [project.id],
                mitigation: 'Review and respond to pending RFIs',
              });
            }
          }

          return risks;
        } catch (error) {
          console.error('[AgentContext] Error getting cross-project risks:', error);
          return [];
        }
      },
    };
  }
}

// Export singleton instance
export const agentContextProvider = new AgentContextProvider();

// Also export the class for testing purposes
export { AgentContextProvider };
