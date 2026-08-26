/**
 * Task Agent - Fast agent that monitors task-related events
 * 
 * Provides instant suggestions for:
 * - Duplicate task detection
 * - Dependency suggestions
 * - Effort estimation
 * - Deadline conflict detection
 * - Overdue task warnings
 */

import { BaseAgent, AgentConfig, AgentResult } from '../agentPool';
import { AgentContext, Task } from '../agentContext';
import { AppEvent } from '../eventBus';
import { toolExecutor } from '../toolExecutor';
import { buildAtlasAgentPrompt } from '../atlasPrompt';
import { formatDate } from '../dateFormat';
import { isOpenTask } from '../taskStatus';

const TASK_AGENT_CONFIG: AgentConfig = {
    id: 'task-agent',
    name: 'Task Agent',
    description: 'Monitors tasks and suggests dependencies, estimates, and optimizations',
    model: 'unified', // Unified model for all agent tasks
    triggers: [
        'task:created',
        'task:updated',
        'task:status_changed',
        'task:deadline_changed',
        'timer:five_minutes',
    ],
    priority: 'medium',
    debounce: 500, // Wait 500ms before processing
    maxConcurrent: 1,
    enabled: true,
};

/**
 * System prompt for task analysis
 */
const TASK_SYSTEM_PROMPT = `${buildAtlasAgentPrompt('You are analysing the task list.')}

Analyze tasks and provide helpful suggestions in JSON format.

Your capabilities:
1. Detect duplicate or similar tasks
2. Suggest task dependencies based on content
3. Estimate effort based on task description
4. Identify deadline conflicts
5. Suggest task prioritization

Always respond with valid JSON matching the expected schema.`;

/**
 * Prompt for analyzing a new task
 */
const NEW_TASK_PROMPT = `Analyze this new task:

Title: {title}
Description: {description}
Due Date: {dueDate}
Priority: {priority}

Existing tasks in project:
{existingTasks}

Respond with JSON:
{
  "duplicateRisk": "none" | "possible" | "likely",
  "duplicateTaskId": "id if found" | null,
  "duplicateReason": "explanation if duplicate found",
  "suggestedDependencies": ["task id 1", "task id 2"],
  "dependencyReasons": ["reason 1", "reason 2"],
  "estimatedHours": number,
  "estimationReason": "explanation",
  "deadlineConflicts": ["task id 1"],
  "suggestions": ["suggestion 1", "suggestion 2"]
}`;

/**
 * Prompt for scanning tasks for issues
 */
const TASK_SCAN_PROMPT = `Scan these tasks for issues:

{tasks}

Look for:
1. Overdue tasks without recent updates
2. Tasks blocked by incomplete dependencies
3. Tasks with unrealistic deadlines
4. Tasks that seem stalled (in progress but no updates)

Respond with JSON:
{
  "issues": [
    {
      "type": "overdue" | "blocked" | "unrealistic" | "stalled",
      "taskId": "task id",
      "severity": "low" | "medium" | "high",
      "message": "description of the issue",
      "suggestion": "how to resolve"
    }
  ],
  "summary": "brief summary of task health"
}`;

/**
 * Task Agent implementation
 */
export class TaskAgent extends BaseAgent {
    constructor() {
        super(TASK_AGENT_CONFIG);
    }

    /**
     * Process an event and return a result
     */
    async process(event: AppEvent, context: AgentContext): Promise<AgentResult | null> {
        switch (event.type) {
            case 'task:created':
                return this.analyzeNewTask(event.data, context);

            case 'task:updated':
                return this.analyzeTaskUpdate(event.data, context);

            case 'task:status_changed':
                return this.checkDependencies(event.data, context);

            case 'task:deadline_changed':
                return this.checkDeadlineConflicts(event.data, context);

            case 'timer:five_minutes':
                return this.scanForIssues(context);

            default:
                return null;
        }
    }

    /**
     * Analyze a newly created task
     */
    private async analyzeNewTask(
        data: { task?: Task; projectId?: string },
        context: AgentContext
    ): Promise<AgentResult | null> {
        const task = data.task;
        if (!task || !data.projectId) {
            return null;
        }

        // Get existing tasks for comparison
        const existingTasks = await context.getTasks(data.projectId);
        const otherTasks = existingTasks.filter((t) => t.id !== task.id);

        if (otherTasks.length === 0) {
            // No other tasks to compare with
            return null;
        }

        // Format existing tasks for prompt
        const existingTasksText = otherTasks
            .slice(0, 20) // Limit to avoid token limits
            .map((t) => `- ID: ${t.id}, Title: "${t.title}", Status: ${t.status}`)
            .join('\n');

        // Build prompt
        const prompt = NEW_TASK_PROMPT
            .replace('{title}', task.title)
            .replace('{description}', task.description || 'None')
            .replace('{dueDate}', task.dueDate ? formatDate(task.dueDate) : 'Not set')
            .replace('{priority}', task.priority)
            .replace('{existingTasks}', existingTasksText);

        // Call model
        const analysis = await this.callModelForJSON<{
            duplicateRisk: string;
            duplicateTaskId: string | null;
            duplicateReason: string;
            suggestedDependencies: string[];
            dependencyReasons: string[];
            estimatedHours: number;
            estimationReason: string;
            deadlineConflicts: string[];
            suggestions: string[];
        }>(prompt, TASK_SYSTEM_PROMPT);

        if (!analysis) {
            return null;
        }

        // Build result message
        const messages: string[] = [];

        if (analysis.duplicateRisk === 'likely' && analysis.duplicateTaskId) {
            const duplicateTask = otherTasks.find((t) => t.id === analysis.duplicateTaskId);
            messages.push(
                `This task appears similar to "${duplicateTask?.title || 'another task'}". ${analysis.duplicateReason}`
            );
        }

        if (analysis.suggestedDependencies && analysis.suggestedDependencies.length > 0) {
            messages.push(
                `Suggested dependencies: ${analysis.suggestedDependencies.length} task(s) should be completed first.`
            );
        }

        if (analysis.deadlineConflicts && analysis.deadlineConflicts.length > 0) {
            messages.push(
                `Deadline conflicts detected with ${analysis.deadlineConflicts.length} other task(s).`
            );
        }

        if (analysis.suggestions && analysis.suggestions.length > 0) {
            messages.push(...analysis.suggestions);
        }

        if (messages.length === 0) {
            return null;
        }

        return {
            agentId: this.config.id,
            type: 'suggestion',
            title: 'Task Analysis',
            message: messages.join('\n'),
            priority: analysis.duplicateRisk === 'likely' ? 'high' : 'medium',
            actions: this.buildActions(analysis),
            data: { analysis, taskId: task.id },
            timestamp: Date.now(),
            read: false,
        };
    }

    /**
     * Analyze a task update
     */
    private async analyzeTaskUpdate(
        data: { task?: Task; changes?: Partial<Task> },
        context: AgentContext
    ): Promise<AgentResult | null> {
        const task = data.task;
        if (!task) {
            return null;
        }

        // Check if status changed to 'done'
        if (data.changes?.status === 'done') {
            // Check if this unblocks other tasks
            const allTasks = await context.getTasks(task.projectId);
            const dependentTasks = allTasks.filter(
                (t) => t.dependencies?.includes(task.id) && isOpenTask(t)
            );

            if (dependentTasks.length > 0) {
                return {
                    agentId: this.config.id,
                    type: 'info',
                    title: 'Task Completed',
                    message: `This task completion unblocks ${dependentTasks.length} other task(s): ${dependentTasks.map((t) => t.title).join(', ')}`,
                    priority: 'low',
                    data: { unblockedTasks: dependentTasks.map((t) => t.id) },
                    timestamp: Date.now(),
                    read: false,
                };
            }
        }

        return null;
    }

    /**
     * Check dependencies when task status changes
     */
    private async checkDependencies(
        data: { taskId?: string; newStatus?: string; projectId?: string },
        context: AgentContext
    ): Promise<AgentResult | null> {
        if (!data.taskId || !data.projectId) {
            return null;
        }

        const task = await context.getTask(data.taskId);
        if (!task) {
            return null;
        }

        // If task is being started, check if dependencies are complete
        if (data.newStatus === 'in-progress' && task.dependencies && task.dependencies.length > 0) {
            const allTasks = await context.getTasks(data.projectId);
            const incompleteDeps = task.dependencies.filter((depId) => {
                const depTask = allTasks.find((t) => t.id === depId);
                return depTask && isOpenTask(depTask);
            });

            if (incompleteDeps.length > 0) {
                const depTasks = allTasks.filter((t) => incompleteDeps.includes(t.id));
                return {
                    agentId: this.config.id,
                    type: 'warning',
                    title: 'Dependency Warning',
                    message: `This task has ${incompleteDeps.length} incomplete dependencies: ${depTasks.map((t) => t.title).join(', ')}`,
                    priority: 'medium',
                    actions: [
                        { label: 'View Dependencies', action: 'view_dependencies', data: { taskIds: incompleteDeps } },
                    ],
                    data: { incompleteDependencies: incompleteDeps },
                    timestamp: Date.now(),
                    read: false,
                };
            }
        }

        return null;
    }

    /**
     * Check for deadline conflicts
     */
    private async checkDeadlineConflicts(
        data: { taskId?: string; newDeadline?: number; projectId?: string },
        context: AgentContext
    ): Promise<AgentResult | null> {
        if (!data.taskId || !data.newDeadline || !data.projectId) {
            return null;
        }

        const task = await context.getTask(data.taskId);
        if (!task) {
            return null;
        }

        const allTasks = await context.getTasks(data.projectId);
        const newDeadline = data.newDeadline;
        const sameDayTasks = allTasks.filter((t) => {
            if (t.id === task.id || !t.dueDate || !newDeadline) return false;
            const diff = Math.abs(t.dueDate - newDeadline);
            return diff < 86400000; // Within 24 hours
        });

        if (sameDayTasks.length >= 3) {
            return {
                agentId: this.config.id,
                type: 'warning',
                title: 'Deadline Congestion',
                message: `Setting this deadline creates a bottleneck. ${sameDayTasks.length + 1} tasks are now due on the same day.`,
                priority: 'medium',
                actions: [
                    { label: 'View Tasks', action: 'view_tasks', data: { taskIds: sameDayTasks.map((t) => t.id) } },
                ],
                data: { conflictingTasks: sameDayTasks.map((t) => t.id) },
                timestamp: Date.now(),
                read: false,
            };
        }

        return null;
    }

    /**
     * Scan all tasks for issues (periodic check)
     */
    private async scanForIssues(context: AgentContext): Promise<AgentResult | null> {
        const projectId = context.currentProjectId;
        if (!projectId) {
            return null;
        }

        const tasks = await context.getTasks(projectId);
        const activeTasks = tasks.filter((t) => isOpenTask(t));

        if (activeTasks.length === 0) {
            return null;
        }

        // Quick local checks first (no AI needed)
        const now = Date.now();
        const overdueTasks = activeTasks.filter(
            (t) => t.dueDate && t.dueDate < now
        );

        const stalledTasks = activeTasks.filter((t) => {
            const daysSinceUpdate = (now - t.updatedAt) / (1000 * 60 * 60 * 24);
            return t.status === 'in-progress' && daysSinceUpdate > 7;
        });

        if (overdueTasks.length === 0 && stalledTasks.length === 0) {
            // No quick issues found, do deeper AI analysis
            return this.deepTaskScan(activeTasks, context);
        }

        // Build warning message
        const messages: string[] = [];

        if (overdueTasks.length > 0) {
            messages.push(`${overdueTasks.length} task(s) are overdue.`);
        }

        if (stalledTasks.length > 0) {
            messages.push(`${stalledTasks.length} task(s) haven't been updated in over a week.`);
        }

        // Auto-create a follow-up task for the most overdue item so it surfaces
        // at the top of the task board with an [AI] tag.
        if (overdueTasks.length > 0 && projectId) {
            const mostOverdue = overdueTasks.sort(
                (a, b) => (a.dueDate || 0) - (b.dueDate || 0)
            )[0];
            const today = new Date().toISOString().split('T')[0];
            const followUpKey = `ai_followup_${mostOverdue.id}_${today}`;

            // Only create once per task per day (localStorage guard)
            if (!localStorage.getItem(followUpKey)) {
                localStorage.setItem(followUpKey, '1');
                toolExecutor
                    .execute(
                        {
                            name: 'create_task',
                            args: {
                                title: `[Follow-up] ${mostOverdue.title}`,
                                priority: 'high',
                                status: 'todo',
                                projectId,
                                dueDate: today,
                            },
                        },
                        { aiSource: 'TaskAgent' }
                    )
                    .catch((e) => console.warn('[TaskAgent] Failed to create follow-up task:', e));
            }
        }

        return {
            agentId: this.config.id,
            type: 'warning',
            title: 'Task Issues Detected',
            message: messages.join('\n'),
            priority: overdueTasks.length > 0 ? 'high' : 'medium',
            actions: [
                { label: 'View Overdue', action: 'view_overdue', data: { taskIds: overdueTasks.map((t) => t.id) } },
                { label: 'View Stalled', action: 'view_stalled', data: { taskIds: stalledTasks.map((t) => t.id) } },
            ],
            data: { overdueTasks: overdueTasks.map((t) => t.id), stalledTasks: stalledTasks.map((t) => t.id) },
            timestamp: Date.now(),
            read: false,
        };
    }

    /**
     * Deep AI-powered task scan
     */
    private async deepTaskScan(tasks: Task[], _context: AgentContext): Promise<AgentResult | null> {
        // Format tasks for prompt
        const tasksText = tasks
            .slice(0, 30) // Limit to avoid token limits
            .map((t) => {
                const due = t.dueDate ? formatDate(t.dueDate) : 'No deadline';
                const updated = formatDate(t.updatedAt);
                return `- ID: ${t.id}, Title: "${t.title}", Status: ${t.status}, Due: ${due}, Updated: ${updated}`;
            })
            .join('\n');

        const prompt = TASK_SCAN_PROMPT.replace('{tasks}', tasksText);

        const analysis = await this.callModelForJSON<{
            issues: Array<{
                type: string;
                taskId: string;
                severity: string;
                message: string;
                suggestion: string;
            }>;
            summary: string;
        }>(prompt, TASK_SYSTEM_PROMPT);

        if (!analysis || !analysis.issues || analysis.issues.length === 0) {
            return null;
        }

        const highSeverityIssues = analysis.issues.filter((i) => i.severity === 'high');

        return {
            agentId: this.config.id,
            type: 'warning',
            title: 'Task Health Scan',
            message: analysis.summary,
            priority: highSeverityIssues.length > 0 ? 'high' : 'medium',
            actions: analysis.issues.slice(0, 3).map((issue) => ({
                label: `Fix: ${issue.type}`,
                action: 'view_task',
                data: { taskId: issue.taskId, suggestion: issue.suggestion },
            })),
            data: { issues: analysis.issues },
            timestamp: Date.now(),
            read: false,
        };
    }

    /**
     * Build action buttons based on analysis
     */
    private buildActions(analysis: {
        duplicateTaskId?: string | null;
        suggestedDependencies?: string[];
        deadlineConflicts?: string[];
    }): Array<{ label: string; action: string; data?: Record<string, any> }> {
        const actions: Array<{ label: string; action: string; data?: Record<string, any> }> = [];

        if (analysis.duplicateTaskId) {
            actions.push({
                label: 'View Duplicate',
                action: 'view_task',
                data: { taskId: analysis.duplicateTaskId },
            });
        }

        if (analysis.suggestedDependencies && analysis.suggestedDependencies.length > 0) {
            actions.push({
                label: 'Add Dependencies',
                action: 'add_dependencies',
                data: { dependencyIds: analysis.suggestedDependencies },
            });
        }

        if (analysis.deadlineConflicts && analysis.deadlineConflicts.length > 0) {
            actions.push({
                label: 'View Conflicts',
                action: 'view_tasks',
                data: { taskIds: analysis.deadlineConflicts },
            });
        }

        return actions;
    }
}

