/**
 * Schedule Agent - Analyzes project timeline and predicts delays
 * 
 * Qwen3 Model: Uses the local main model for schedule analysis (good balance of speed and intelligence)
 * 
 * Features:
 * - Critical path analysis
 * - Delay prediction
 * - Schedule optimization suggestions
 * - Conflict detection
 */

import { BaseAgent, AgentConfig, AgentResult } from '../agentPool';
import { AgentContext, Task } from '../agentContext';
import { AppEvent } from '../eventBus';
import { MODELS } from '../models';
import { toolExecutor } from '../toolExecutor';
import { buildAtlasAgentPrompt } from '../atlasPrompt';

const SCHEDULE_AGENT_CONFIG: AgentConfig = {
    id: 'schedule-agent',
    name: 'Schedule Agent',
    description: 'Analyzes project timeline and predicts delays or conflicts using the local main model',
    model: MODELS.foreground,
    triggers: [
        'task:deadline_changed',
        'task:status_changed',
        'project:viewed',
        'timer:hour',
    ],
    priority: 'high',
    debounce: 2000, // Wait 2 seconds for batched changes
    maxConcurrent: 1,
    enabled: true,
};

/**
 * System prompt for schedule analysis
 */
const SCHEDULE_SYSTEM_PROMPT = `${buildAtlasAgentPrompt(
  'You are analysing a project timeline.'
)}


Your capabilities:
1. Predict project completion dates
2. Identify critical path tasks
3. Detect schedule conflicts
4. Suggest optimization strategies

Always respond with valid JSON.`;

/**
 * Prompt for schedule prediction
 */
const SCHEDULE_PREDICTION_PROMPT = `Analyze this project's schedule:

Project: {projectName}
Deadline: {projectDeadline}

Tasks:
{tasks}

Analyze:
1. Will the project finish on time?
2. What is the predicted completion date?
3. What are the critical path tasks?
4. What optimizations would help?

Respond with JSON:
{
  "onTrack": boolean,
  "predictedCompletionDays": number,
  "delayRisk": "none" | "low" | "medium" | "high",
  "criticalPath": ["task id 1", "task id 2"],
  "bottlenecks": [
    {
      "taskId": "id",
      "reason": "why this is a bottleneck"
    }
  ],
  "optimizations": [
    {
      "description": "what to do",
      "impact": "how much time it saves",
      "effort": "low" | "medium" | "high"
    }
  ],
  "summary": "brief summary"
}`;

/**
 * Prompt for deadline change impact
 */
const DEADLINE_IMPACT_PROMPT = `Analyze the impact of this deadline change:

Task: {taskTitle}
Old Deadline: {oldDeadline}
New Deadline: {newDeadline}

Other tasks that depend on this:
{dependentTasks}

What is the impact on the overall project schedule?

Respond with JSON:
{
  "impact": "none" | "minor" | "moderate" | "major",
  "affectedTasks": ["task id 1"],
  "scheduleDelay": number of days,
  "recommendations": ["recommendation 1"]
}`;

/**
 * Schedule Agent implementation
 */
export class ScheduleAgent extends BaseAgent {
    constructor() {
        super(SCHEDULE_AGENT_CONFIG);
    }

    /**
     * Process an event
     */
    async process(event: AppEvent, context: AgentContext): Promise<AgentResult | null> {
        switch (event.type) {
            case 'task:deadline_changed':
                return this.analyzeDeadlineChange(event.data, context);

            case 'task:status_changed':
                return this.checkScheduleImpact(event.data, context);

            case 'project:viewed':
                return this.analyzeProjectSchedule(event.data, context);

            case 'timer:hour':
                return this.periodicScheduleCheck(context);

            default:
                return null;
        }
    }

    /**
     * Analyze the impact of a deadline change
     */
    private async analyzeDeadlineChange(
        data: { taskId?: string; oldDeadline?: number; newDeadline?: number; projectId?: string },
        context: AgentContext
    ): Promise<AgentResult | null> {
        if (!data.taskId || !data.newDeadline || !data.projectId) {
            return null;
        }

        const task = await context.getTask(data.taskId);
        if (!task) {
            return null;
        }

        // Find dependent tasks
        const allTasks = await context.getTasks(data.projectId);
        const dependentTasks = allTasks.filter(
            (t) => t.dependencies?.includes(data.taskId!) && t.status !== 'done'
        );

        if (dependentTasks.length === 0) {
            // No dependencies, simple analysis
            const daysDiff = (data.newDeadline - (data.oldDeadline || Date.now())) / (1000 * 60 * 60 * 24);
            if (daysDiff < 0) {
                return {
                    agentId: this.config.id,
                    type: 'warning',
                    title: 'Deadline Moved Earlier',
                    message: `Task "${task.title}" deadline moved ${Math.abs(daysDiff).toFixed(0)} days earlier. This may create pressure.`,
                    priority: 'medium',
                    data: { taskId: task.id },
                    timestamp: Date.now(),
                    read: false,
                };
            }
            return null;
        }

        // Build prompt for impact analysis
        const prompt = DEADLINE_IMPACT_PROMPT
            .replace('{taskTitle}', task.title)
            .replace('{oldDeadline}', data.oldDeadline ? new Date(data.oldDeadline).toLocaleDateString() : 'Not set')
            .replace('{newDeadline}', new Date(data.newDeadline).toLocaleDateString())
            .replace(
                '{dependentTasks}',
                dependentTasks.map((t) => `- ${t.title} (due: ${t.dueDate ? new Date(t.dueDate).toLocaleDateString() : 'not set'})`).join('\n')
            );

        const analysis = await this.callModelForJSON<{
            impact: string;
            affectedTasks: string[];
            scheduleDelay: number;
            recommendations: string[];
        }>(prompt, SCHEDULE_SYSTEM_PROMPT);

        if (!analysis) {
            return null;
        }

        const priority = analysis.impact === 'major' ? 'high' : analysis.impact === 'moderate' ? 'medium' : 'low';

        return {
            agentId: this.config.id,
            type: analysis.impact === 'none' ? 'info' : 'warning',
            title: 'Schedule Impact Analysis',
            message: `Deadline change has ${analysis.impact} impact. ${analysis.recommendations?.[0] || ''}`,
            priority,
            actions: [
                { label: 'View Affected Tasks', action: 'view_tasks', data: { taskIds: analysis.affectedTasks } },
            ],
            data: { analysis, taskId: task.id },
            timestamp: Date.now(),
            read: false,
        };
    }

    /**
     * Check schedule impact when task status changes
     */
    private async checkScheduleImpact(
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

        // If a task on the critical path is delayed
        if (data.newStatus === 'in-progress' && task.dueDate) {
            const allTasks = await context.getTasks(data.projectId);
            const project = await context.getProject(data.projectId);

            // Simple critical path check: tasks that have dependents
            const hasDependents = allTasks.some((t) => t.dependencies?.includes(task.id));

            if (hasDependents && project?.deadline) {
                // Check if this task is behind schedule
                const now = Date.now();
                const taskProgress = this.estimateTaskProgress(task);
                const expectedProgress = task.dueDate > now ? 1 - (task.dueDate - now) / (task.dueDate - task.createdAt) : 1;

                if (taskProgress < expectedProgress - 0.2) {
                    return {
                        agentId: this.config.id,
                        type: 'warning',
                        title: 'Critical Path Task Behind Schedule',
                        message: `Task "${task.title}" is on the critical path and appears behind schedule. This may delay the project.`,
                        priority: 'high',
                        actions: [
                            { label: 'Analyze Schedule', action: 'analyze_schedule', data: { projectId: data.projectId } },
                        ],
                        data: { taskId: task.id },
                        timestamp: Date.now(),
                        read: false,
                    };
                }
            }
        }

        return null;
    }

    /**
     * Analyze the full project schedule
     */
    private async analyzeProjectSchedule(
        data: { projectId?: string },
        context: AgentContext
    ): Promise<AgentResult | null> {
        if (!data.projectId) {
            return null;
        }

        const project = await context.getProject(data.projectId);
        const tasks = await context.getTasks(data.projectId);

        if (!project || tasks.length === 0) {
            return null;
        }

        // Build prompt
        const tasksText = tasks
            .slice(0, 30)
            .map((t) => {
                const due = t.dueDate ? new Date(t.dueDate).toLocaleDateString() : 'No deadline';
                const deps = t.dependencies?.length ? ` (depends on: ${t.dependencies.length})` : '';
                return `- ID: ${t.id}, "${t.title}", Status: ${t.status}, Due: ${due}${deps}`;
            })
            .join('\n');

        const prompt = SCHEDULE_PREDICTION_PROMPT
            .replace('{projectName}', project.name)
            .replace('{projectDeadline}', project.deadline ? new Date(project.deadline).toLocaleDateString() : 'Not set')
            .replace('{tasks}', tasksText);

        const analysis = await this.callModelForJSON<{
            onTrack: boolean;
            predictedCompletionDays: number;
            delayRisk: string;
            criticalPath: string[];
            bottlenecks: Array<{ taskId: string; reason: string }>;
            optimizations: Array<{ description: string; impact: string; effort: string }>;
            summary: string;
        }>(prompt, SCHEDULE_SYSTEM_PROMPT);

        if (!analysis) {
            return null;
        }

        const priority = analysis.delayRisk === 'high' ? 'high' : analysis.delayRisk === 'medium' ? 'medium' : 'low';

        // Auto-create a risk note when delay risk is high — so it's findable in Notes
        if (analysis.delayRisk === 'high' && data.projectId && project) {
            const today = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
            const riskContent = [
                `## Schedule Risk — ${project.name}`,
                '',
                analysis.summary,
                '',
                analysis.bottlenecks?.length
                    ? `### Bottlenecks\n${analysis.bottlenecks.map((b: any) => `- ${b.reason}`).join('\n')}`
                    : '',
                analysis.optimizations?.length
                    ? `### Recommended Actions\n${analysis.optimizations.slice(0, 3).map((o: any) => `- ${o.description} (${o.impact})`).join('\n')}`
                    : '',
            ].filter(Boolean).join('\n');

            toolExecutor
                .execute(
                    {
                        name: 'create_note',
                        args: {
                            title: `⚠ Schedule Risk — ${project.name} — ${today}`,
                            content: riskContent,
                            projectId: data.projectId,
                        },
                    },
                    { aiSource: 'ScheduleAgent' }
                )
                .catch((e) => console.warn('[ScheduleAgent] Failed to create risk note:', e));
        }

        return {
            agentId: this.config.id,
            type: analysis.onTrack ? 'info' : 'warning',
            title: analysis.onTrack ? 'Schedule On Track' : 'Schedule Risk Detected',
            message: analysis.summary,
            priority,
            actions: analysis.optimizations?.slice(0, 2).map((opt) => ({
                label: opt.description.substring(0, 30),
                action: 'apply_optimization',
                data: { optimization: opt },
            })) || [],
            data: { analysis },
            timestamp: Date.now(),
            read: false,
        };
    }

    /**
     * Periodic schedule check
     */
    private async periodicScheduleCheck(context: AgentContext): Promise<AgentResult | null> {
        const projectId = context.currentProjectId;
        if (!projectId) {
            return null;
        }

        // Same as project viewed analysis
        return this.analyzeProjectSchedule({ projectId }, context);
    }

    /**
     * Estimate task progress (simplified)
     */
    private estimateTaskProgress(task: Task): number {
        switch (task.status) {
            case 'done':
                return 1;
            case 'review':
                return 0.9;
            case 'in-progress':
                return 0.5; // Assume 50% if in progress
            default:
                return 0;
        }
    }
}


