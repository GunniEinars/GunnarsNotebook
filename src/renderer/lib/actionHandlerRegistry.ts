/**
 * Action Handler Registry - Centralized action execution for agent insights
 *
 * This module provides a registry for handling actions triggered from InsightsPanel.
 * When an agent produces an insight with actions (like "Create Risk Task"),
 * the action is routed through here to the appropriate handler.
 *
 * Handlers convert action data into ToolCalls that toolExecutor can execute.
 */

import { toolExecutor, ToolResult, emitDataChanged } from './toolExecutor';
import { ToolCall } from '@/shared/types';
import { eventBus } from './eventBus';
import { formatDateTime, formatDate } from './dateFormat';

// Navigation helpers - use HashRouter navigation via window.location.hash
const navigateToGantt = (): ToolCall => {
  // No Gantt view exists — Calendar is the closest timeline view
  window.location.hash = '#/calendar';
  return {
    name: 'list_tasks',
    args: { _navigation: true },
  };
};

const navigateToTasks = (priority?: string, projectId?: string): ToolCall => {
  // Build query params for filters
  const params = new URLSearchParams();
  if (priority) params.set('priority', priority);
  if (projectId) params.set('projectId', projectId);
  const queryString = params.toString();

  // Navigate to tasks page with filters using HashRouter
  window.location.hash = queryString ? `#/tasks?${queryString}` : '#/tasks';
  return {
    name: 'list_tasks',
    args: { projectId, priority, _navigation: true },
  };
};

// ============================================================================
// Types
// ============================================================================

/**
 * Handler function that transforms action data into a ToolCall
 */
export type ActionHandlerFn = (data: Record<string, any>) => Promise<ToolCall | null>;

/**
 * Registered action handler
 */
export interface ActionHandler {
  /** Unique action identifier (e.g., 'create_risk_task') */
  action: string;
  /** Human-readable description for debugging */
  description: string;
  /** Handler function */
  handler: ActionHandlerFn;
}

// ============================================================================
// Registry
// ============================================================================

const handlers: Map<string, ActionHandler> = new Map();

// builtInHandlers available for HMR dedup (see registerActionHandler)
// const builtInHandlers = new Set<string>();

/**
 * Register an action handler
 * Built-in handlers are tracked to suppress warnings during HMR reloads
 */
export function registerActionHandler(handler: ActionHandler): void {
  const isReplacing = handlers.has(handler.action);

  // Only log new registrations (not replacements during HMR)
  if (!isReplacing) {
    console.log(
      `[ActionHandlerRegistry] Registered handler: ${handler.action} - ${handler.description}`
    );
  }
  // Suppress replacement warnings in dev - they're expected during HMR

  handlers.set(handler.action, handler);
}

/**
 * Get all registered actions (for debugging)
 */
export function getRegisteredActions(): string[] {
  return Array.from(handlers.keys());
}

/**
 * Handle an action from InsightsPanel
 */
export async function handleAgentAction(
  action: string,
  data: Record<string, any>
): Promise<ToolResult | null> {
  const handler = handlers.get(action);

  if (!handler) {
    console.warn(`[ActionHandlerRegistry] No handler registered for action: ${action}`);
    return {
      content: `Action "${action}" is not yet implemented.`,
    };
  }

  console.log(`[ActionHandlerRegistry] Handling action: ${action}`, data);

  try {
    // Transform action data into a ToolCall
    const toolCall = await handler.handler(data);

    if (!toolCall) {
      console.warn(`[ActionHandlerRegistry] Handler returned null for action: ${action}`);
      return {
        content: `Could not execute action "${action}". Missing required data.`,
      };
    }

    // Execute the ToolCall
    const result = await toolExecutor.execute(toolCall);

    // Emit event for UI refresh
    eventBus.emit(
      'ai:action_taken',
      {
        action,
        toolCall: toolCall.name,
        result: result.content,
        timestamp: Date.now(),
      },
      data.projectId
    );

    return result;
  } catch (error) {
    console.error(`[ActionHandlerRegistry] Error executing action ${action}:`, error);
    return {
      content: `Error executing action "${action}": ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

// ============================================================================
// Built-in Action Handlers
// ============================================================================

/**
 * Register all built-in action handlers
 */
export function registerBuiltInActionHandlers(): void {
  // -------------------------------------------------------------------------
  // Portfolio & Morning Brief Handlers
  // -------------------------------------------------------------------------

  registerActionHandler({
    action: 'view_tasks',
    description: 'View tasks with optional filter',
    handler: async (data) => {
      const { filter, projectId } = data;
      // Check if filter is a date-based filter
      const dateFilters = ['due_today', 'overdue', 'due_soon'];
      if (dateFilters.includes(filter)) {
        // Navigate with date filter
        const params = new URLSearchParams();
        if (filter) params.set('dateFilter', filter);
        if (projectId) params.set('projectId', projectId);
        const queryString = params.toString();
        window.location.hash = queryString ? `#/tasks?${queryString}` : '#/tasks';
        return {
          name: 'list_tasks',
          args: { projectId, dateFilter: filter, _navigation: true },
        };
      } else {
        // Navigate with priority filter
        return navigateToTasks(filter, projectId);
      }
    },
  });

  registerActionHandler({
    action: 'view_gantt_all',
    description: 'View Gantt chart for all projects',
    handler: async (_data) => {
      emitDataChanged({ type: 'all', action: 'update' });
      // Navigate to Gantt view
      return navigateToGantt();
    },
  });

  registerActionHandler({
    action: 'open_tasks_filter',
    description: 'Open tasks with a specific filter',
    handler: async (data) => {
      const { priority, projectId } = data;
      // Navigate to tasks with filters
      return navigateToTasks(priority, projectId);
    },
  });

  // -------------------------------------------------------------------------
  // Self-Anneal & System Handlers
  // -------------------------------------------------------------------------

  registerActionHandler({
    action: 'run_command',
    description: 'Run a system command',
    handler: async (data) => {
      const { command } = data;
      if (!command) return null;

      // In a real app, this would use tauri_plugin_shell
      // For now, we'll "execute" it via a tool that logs it
      return {
        name: 'web_search', // Placeholder for "execute shell"
        args: { query: `EXECUTIVE COMMAND: ${command}` },
      };
    },
  });

  registerActionHandler({
    action: 'view_docs',
    description: 'View project documentation',
    handler: async (data) => {
      const { page } = data;
      return {
        name: 'analyze_file',
        args: { query: `Read and summarize ${page || 'documentation'}` },
      };
    },
  });

  // -------------------------------------------------------------------------
  // Reporting Handlers
  // -------------------------------------------------------------------------

  registerActionHandler({
    action: 'generate_stakeholder_report',
    description: 'Generate a professional stakeholder report',
    handler: async (data) => {
      const { projectId, format = 'pdf' } = data;
      if (!projectId) return null;

      return {
        name: 'export_project_document',
        args: {
          projectId,
          format,
          template: 'executive_summary',
        },
      };
    },
  });

  // -------------------------------------------------------------------------
  // Risk Agent Handlers
  // -------------------------------------------------------------------------

  registerActionHandler({
    action: 'create_risk_task',
    description: 'Create a task from detected risk',
    handler: async (data) => {
      const { risks, noteId: _noteId, projectId } = data;

      if (!projectId) {
        console.error('[ActionHandler] create_risk_task: No projectId in data');
        return null;
      }

      // Use the first risk for task creation
      const primaryRisk = risks?.[0];
      const taskTitle = primaryRisk
        ? `Address Risk: ${primaryRisk.category}`
        : 'Address Detected Risk';

      const taskDescription = primaryRisk
        ? `Risk Category: ${primaryRisk.category}\nSeverity: ${primaryRisk.severity}/10\n\nDescription:\n${primaryRisk.description}\n\nEvidence:\n${primaryRisk.evidence}\n\nMitigation:\n${primaryRisk.mitigation}`
        : 'Review and address the risk detected by the Risk Agent.';

      return {
        name: 'create_task',
        args: {
          projectId,
          title: taskTitle,
          description: taskDescription,
          priority: primaryRisk?.severity >= 7 ? 'high' : 'medium',
          status: 'todo',
        },
      };
    },
  });

  registerActionHandler({
    action: 'view_note',
    description: 'Navigate to view a note',
    handler: async (data) => {
      const { noteId, projectId: _projectId } = data;
      if (!noteId) return null;

      // Emit event for UI to handle navigation
      emitDataChanged({ type: 'note', action: 'update', id: noteId });

      // Return a "navigation" task - UI should listen for this
      return {
        name: 'search_notes',
        args: { query: noteId },
      };
    },
  });

  registerActionHandler({
    action: 'view_rfi',
    description: 'Navigate to view an RFI',
    handler: async (data) => {
      const { rfiId } = data;
      if (!rfiId) return null;

      emitDataChanged({ type: 'project', action: 'update' });

      return {
        name: 'list_tasks',
        args: {},
      };
    },
  });

  // -------------------------------------------------------------------------
  // Vision Agent Handlers
  // -------------------------------------------------------------------------

  registerActionHandler({
    action: 'create_safety_issue',
    description: 'Create a task for safety issue from photo',
    handler: async (data) => {
      const { analysis, photoId, projectId } = data;

      if (!projectId) {
        console.error('[ActionHandler] create_safety_issue: No projectId');
        return null;
      }

      return {
        name: 'create_task',
        args: {
          projectId,
          title: 'Safety Issue Detected - Requires Immediate Attention',
          description: `A safety issue was detected in a photo upload:\n\n${analysis?.summary || 'See photo for details'}\n\nPhoto ID: ${photoId || 'N/A'}`,
          priority: 'high',
          status: 'todo',
        },
      };
    },
  });

  registerActionHandler({
    action: 'create_note',
    description: 'Create a note from extracted text',
    handler: async (data) => {
      const { text, documentType, projectId } = data;

      if (!projectId) {
        console.error('[ActionHandler] create_note: No projectId');
        return null;
      }

      return {
        name: 'create_note',
        args: {
          projectId,
          title: `Extracted ${documentType || 'Document'} - ${formatDate(Date.now())}`,
          content: text,
        },
      };
    },
  });

  registerActionHandler({
    action: 'create_safety_report',
    description: 'Create a safety report document',
    handler: async (data) => {
      const { analysis, projectId } = data;

      if (!projectId) {
        console.error('[ActionHandler] create_safety_report: No projectId');
        return null;
      }

      const reportContent = `SAFETY REPORT
Generated: ${formatDateTime(Date.now())}

SUMMARY
${analysis?.summary || 'No summary available'}

HAZARDS IDENTIFIED
${analysis?.hazards?.map((h: any) => `- ${h.description} (${h.severity})`).join('\n') || 'None'}

RECOMMENDATIONS
${analysis?.recommendations?.join('\n') || 'None'}

---
This report was automatically generated from photo analysis.
`;

      return {
        name: 'create_note',
        args: {
          projectId,
          title: `Safety Report - ${formatDate(Date.now())}`,
          content: reportContent,
        },
      };
    },
  });

  // -------------------------------------------------------------------------
  // Document Agent Handlers
  // -------------------------------------------------------------------------

  registerActionHandler({
    action: 'create_task',
    description: 'Create a task from document analysis',
    handler: async (data) => {
      const { action: actionData, projectId } = data;

      if (!projectId) {
        console.error('[ActionHandler] create_task (document): No projectId');
        return null;
      }

      return {
        name: 'create_task',
        args: {
          projectId,
          title: actionData?.title || 'Task from Document Analysis',
          description: actionData?.description || '',
          priority: actionData?.priority || 'medium',
          status: 'todo',
        },
      };
    },
  });

  // -------------------------------------------------------------------------
  // General Handlers
  // -------------------------------------------------------------------------

  registerActionHandler({
    action: 'view_portfolio_dashboard',
    description: 'Navigate to portfolio dashboard',
    handler: async (_data) => {
      window.location.hash = '#/projects';
      return { name: 'list_projects', args: {} };
    },
  });

  registerActionHandler({
    action: 'view_risk_details',
    description: 'View detailed risk analysis',
    handler: async (_data) => {
      // Return a "show details" as a search (placeholder for UI)
      return {
        name: 'search_notes',
        args: { query: 'risk analysis' },
      };
    },
  });

  // Address category actions (schedule, budget, etc.)
  [
    'address_schedule',
    'address_budget',
    'address_quality',
    'address_safety',
    'address_resource',
  ].forEach((category) => {
    registerActionHandler({
      action: category,
      description: `Address ${category.replace('address_', '')} risk`,
      handler: async (data) => {
        const { projectId } = data;

        if (!projectId) {
          console.error(`[ActionHandler] ${category}: No projectId`);
          return null;
        }

        const categoryName = category.replace('address_', '').toUpperCase();

        return {
          name: 'create_task',
          args: {
            projectId,
            title: `Address ${categoryName} Risk`,
            description: `A ${categoryName} risk was identified. Review and address it.`,
            priority: 'medium',
            status: 'todo',
          },
        };
      },
    });
  });

  // -------------------------------------------------------------------------
  // Schedule Agent Handlers
  // -------------------------------------------------------------------------

  registerActionHandler({
    action: 'apply_optimization',
    description: 'Create task from schedule optimization insight',
    handler: async (data) => {
      const { text, projectId, priority = 'medium' } = data;

      if (!projectId) {
        console.error('[ActionHandler] apply_optimization: No projectId');
        return null;
      }

      return {
        name: 'create_task',
        args: {
          projectId,
          title: 'Schedule Optimization',
          description: text || 'Apply schedule optimization insight',
          priority,
          status: 'todo',
        },
      };
    },
  });

  registerActionHandler({
    action: 'analyze_schedule',
    description: 'Navigate to task list for schedule analysis',
    handler: async (data) => {
      const { projectId } = data;
      return navigateToTasks(undefined, projectId);
    },
  });

  // -------------------------------------------------------------------------
  // Task Agent Handlers
  // -------------------------------------------------------------------------

  registerActionHandler({
    action: 'view_task',
    description: 'Navigate to specific task',
    handler: async (data) => {
      const { taskId, projectId } = data;
      if (!taskId) {
        console.warn('[ActionHandler] view_task: No taskId provided');
      }
      // Navigate to tasks page; UI can filter by taskId if provided
      return navigateToTasks(undefined, projectId);
    },
  });

  registerActionHandler({
    action: 'view_overdue',
    description: 'View overdue tasks',
    handler: async (data) => {
      const { projectId } = data;
      return navigateToTasks('overdue', projectId);
    },
  });

  registerActionHandler({
    action: 'view_stalled',
    description: 'View stalled tasks',
    handler: async (data) => {
      const { projectId } = data;
      return navigateToTasks('stalled', projectId);
    },
  });

  registerActionHandler({
    action: 'view_dependencies',
    description: 'View task dependencies',
    handler: async (data) => {
      const { projectId } = data;
      return navigateToTasks(undefined, projectId);
    },
  });

  registerActionHandler({
    action: 'add_dependencies',
    description: 'Create task to review and add dependencies',
    handler: async (data) => {
      const { projectId, analysis } = data;

      if (!projectId) {
        console.error('[ActionHandler] add_dependencies: No projectId');
        return null;
      }

      return {
        name: 'create_task',
        args: {
          projectId,
          title: 'Review and Add Task Dependencies',
          description: analysis || 'Review task dependency chain and add missing dependencies',
          priority: 'medium',
          status: 'todo',
        },
      };
    },
  });

  // -------------------------------------------------------------------------
  // Insight Agent Handlers
  // -------------------------------------------------------------------------

  registerActionHandler({
    action: 'apply_insight',
    description: 'Create task from insight recommendation',
    handler: async (data) => {
      const { text, projectId, category, priority = 'medium' } = data;

      if (!projectId) {
        console.error('[ActionHandler] apply_insight: No projectId');
        return null;
      }

      return {
        name: 'create_task',
        args: {
          projectId,
          title: category ? `Insight: ${category}` : 'Insight Action Item',
          description: text || 'Apply recommended insight',
          priority,
          status: 'todo',
        },
      };
    },
  });

  // -------------------------------------------------------------------------
  // Risk Agent Additional Handlers
  // -------------------------------------------------------------------------

  registerActionHandler({
    action: 'address_communication',
    description: 'Create task to address communication risk',
    handler: async (data) => {
      const { projectId, riskDescription } = data;

      if (!projectId) {
        console.error('[ActionHandler] address_communication: No projectId');
        return null;
      }

      return {
        name: 'create_task',
        args: {
          projectId,
          title: 'Address Communication Risk',
          description: riskDescription || 'Review and address identified communication risk',
          priority: 'medium',
          status: 'todo',
        },
      };
    },
  });

  registerActionHandler({
    action: 'address_execution',
    description: 'Create task to address execution risk',
    handler: async (data) => {
      const { projectId, riskDescription } = data;

      if (!projectId) {
        console.error('[ActionHandler] address_execution: No projectId');
        return null;
      }

      return {
        name: 'create_task',
        args: {
          projectId,
          title: 'Address Execution Risk',
          description: riskDescription || 'Review and address identified execution risk',
          priority: 'medium',
          status: 'todo',
        },
      };
    },
  });
}

// Initialize handlers on import
registerBuiltInActionHandlers();
