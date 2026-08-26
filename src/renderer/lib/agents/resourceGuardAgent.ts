/**
 * Resource Guard Agent - Monitors cross-project resource allocation
 * 
 * This agent detects when a user (or the system in general) is overloaded
 * with high-priority tasks across multiple projects.
 */

import { BaseAgent, AgentConfig, AgentResult } from '../agentPool';
import { AgentContext } from '../agentContext';
import { AppEvent } from '../eventBus';
import { MODELS } from '../models';
import { buildAtlasAgentPrompt } from '../atlasPrompt';
import { formatDate } from '../dateFormat';
import { isOpenTask } from '../taskStatus';

const RESOURCE_GUARD_CONFIG: AgentConfig = {
    id: 'resource-guard-agent',
    name: 'Resource Guard',
    description: 'Detects cross-project resource overloads and high-priority congestion',
    model: MODELS.foreground,
    triggers: [
        'task:created',
        'task:updated',
        'task:deadline_changed',
        'timer:hour',
    ],
    priority: 'high',
    debounce: 2000,
    maxConcurrent: 1,
    enabled: true,
};

const SYSTEM_PROMPT = `${buildAtlasAgentPrompt(
  'You are checking resource load across the portfolio.'
)}

Analyze task distributions and identify potential burnout or delivery risks.
Focus on "High" and "Urgent" priority tasks.
Provide specific warnings and mitigation strategies.`;

const ANALYSIS_PROMPT = `Analyze this task distribution across all projects:

Tasks:
{taskData}

Analyze for:
1. Too many high-priority tasks in the same week.
2. Concurrent urgent deadlines.
3. Total estimated hours vs. available capacity (assume 40h/week).
4. Potential for "bottlenecks" where one project delays another due to shared focus.

Respond with JSON:
{
  "hasOverload": true/false,
  "severity": "low" | "medium" | "high" | "critical",
  "issues": ["issue 1", "issue 2"],
  "mitigation": "detailed suggestion for re-balancing",
  "affectedProjects": ["Project A", "Project B"]
}`;

export class ResourceGuardAgent extends BaseAgent {
    constructor() {
        super(RESOURCE_GUARD_CONFIG);
    }

    async process(_event: AppEvent, context: AgentContext): Promise<AgentResult | null> {
        const allTasks = await context.getAllTasks();
        const activeTasks = allTasks.filter(t => isOpenTask(t));

        if (activeTasks.length === 0) return null;

        // Group tasks by week to see congestion
        const taskData = activeTasks
            .filter(t => t.priority === 'high' || t.priority === 'urgent')
            .map(t => ({
                id: t.id,
                title: t.title,
                priority: t.priority,
                due: t.dueDate ? formatDate(t.dueDate) : 'No date',
                project: t.projectId
            }));

        if (taskData.length < 3) return null; // Not enough high priority tasks to worry about overload

        const prompt = ANALYSIS_PROMPT.replace('{taskData}', JSON.stringify(taskData, null, 2));

        const analysis = await this.callModelForJSON<{
            hasOverload: boolean;
            severity: 'low' | 'medium' | 'high' | 'critical';
            issues: string[];
            mitigation: string;
            affectedProjects: string[];
        }>(prompt, SYSTEM_PROMPT);

        if (!analysis || !analysis.hasOverload) return null;

        return {
            agentId: this.config.id,
            type: 'warning',
            title: 'Resource Overload Detected',
            message: analysis.issues.join('\n'),
            priority: analysis.severity,
            actions: [
                { label: 'View Calendar', action: 'view_gantt_all' },
                { label: 'View High Priority', action: 'open_tasks_filter', data: { priority: 'high' } }
            ],
            data: { analysis },
            timestamp: Date.now(),
            read: false,
        };
    }
}


