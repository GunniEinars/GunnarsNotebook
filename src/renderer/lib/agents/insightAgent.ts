/**
 * Insight Agent - Generates high-level insights about project patterns
 *
 * Qwen3 Model: Uses the local main model for insight generation (good balance of speed and intelligence)
 *
 * Features:
 * - Project health analysis
 * - Pattern recognition
 * - Progress insights
 * - Trend detection
 */

import { BaseAgent, AgentConfig, AgentResult } from '../agentPool';
import { AgentContext } from '../agentContext';
import { AppEvent } from '../eventBus';
import { MODELS } from '../models';
import { buildAtlasAgentPrompt } from '../atlasPrompt';
import { formatDate } from '../dateFormat';
import { isAwaitingResponse } from '../rfiStatus';
import { isOpenTask, isCompletedTask } from '../taskStatus';

const INSIGHT_AGENT_CONFIG: AgentConfig = {
  id: 'insight-agent',
  name: 'Insight Agent',
  description: 'Generates insights about project patterns and progress using the local main model',
  model: MODELS.foreground,
  triggers: ['timer:hour', 'project:viewed'],
  priority: 'low',
  debounce: 5000, // Wait 5 seconds - this is low priority
  maxConcurrent: 1,
  enabled: true,
};

/**
 * System prompt for insight generation
 */
const INSIGHT_SYSTEM_PROMPT = `${buildAtlasAgentPrompt(
  'You are generating dashboard insights from project metrics.'
)}


CRITICAL RULE — NO FABRICATION:
- You MUST ONLY reference projects, tasks, people, and events that are EXPLICITLY named in the data below.
- If the data shows 0 overdue tasks, do NOT warn about overdue tasks.
- If the data shows 0 open RFIs, do NOT mention RFIs as a concern.
- If you don't have enough data to form an insight, respond with an empty insights array.
- NEVER invent project names, task titles, person names, deadlines, or risks that are not in the data.
- NEVER fabricate specific scenarios like "Q2 roadmap alignment" or "User Journey Redesign" unless those exact terms appear in the data.

Your capabilities:
1. Analyze project health based ONLY on provided metrics
2. Identify patterns from the ACTUAL numbers given
3. Generate actionable recommendations tied to REAL data points
4. Highlight concerns only when the metrics show actual problems

Always respond with valid JSON.`;

/**
 * Prompt for generating insights
 */
const INSIGHT_GENERATION_PROMPT = `Generate insights for this project — STRICTLY from the data below:

Project: {projectName}
Status: {projectStatus}

Metrics (USE ONLY THESE — do NOT fabricate data):
- Task Completion Rate: {completionRate}%
- Average Task Age: {avgTaskAge} days
- Notes Created This Week: {notesPerWeek}
- Hours Logged: {hoursLogged}
- Overdue Tasks: {overdueTasks}
- Open RFIs: {openRfis}

Recent Activity:
{recentActivity}

RULES:
- ONLY reference what is in the data above. Do NOT invent task names, people, or deadlines.
- If metrics are all normal (0 overdue, 0 open RFIs, high completion), say the project is healthy — don't fabricate concerns.
- If the project has very few tasks or no recent activity, note that — don't invent activity.
- If you cannot form a meaningful insight from the data, return an empty insights array.

Generate 1-3 actionable insights. Respond with JSON:
{
  "insights": [
    {
      "type": "positive" | "warning" | "suggestion" | "achievement",
      "title": "insight title (grounded in real data)",
      "message": "detailed message (only referencing actual metrics)",
      "action": "suggested action based on actual data" | null,
      "priority": "low" | "medium" | "high"
    }
  ],
  "overallHealth": "excellent" | "good" | "fair" | "poor",
  "trend": "improving" | "stable" | "declining",
  "summary": "one sentence project summary (only using real data)"
}`;

/**
 * Insight Agent implementation
 */
export class InsightAgent extends BaseAgent {
  constructor() {
    super(INSIGHT_AGENT_CONFIG);
  }

  /**
   * Process an event
   */
  async process(event: AppEvent, context: AgentContext): Promise<AgentResult | null> {
    switch (event.type) {
      case 'timer:hour':
        return this.generateInsights(context);

      case 'project:viewed':
        // Only generate insights on project view if it's been a while
        return this.generateInsightsIfStale(context);

      default:
        return null;
    }
  }

  /**
   * Generate insights if the last insights are stale
   */
  private async generateInsightsIfStale(context: AgentContext): Promise<AgentResult | null> {
    const state = this.getState();
    const hoursSinceLastRun = (Date.now() - state.lastRun) / (1000 * 60 * 60);

    // Only run if it's been more than 4 hours
    if (hoursSinceLastRun < 4) {
      return null;
    }

    return this.generateInsights(context);
  }

  /**
   * Generate project insights
   */
  private async generateInsights(context: AgentContext): Promise<AgentResult | null> {
    const projectId = context.currentProjectId;
    if (!projectId) {
      return null;
    }

    const project = await context.getProject(projectId);
    const tasks = await context.getTasks(projectId);
    const notes = await context.getNotes(projectId);
    const rfis = await context.getRFIs(projectId);
    const timeEntries = await context.getTimeEntries(projectId);
    const recentEvents = context.getRecentProjectEvents(
      projectId,
      Date.now() - 7 * 24 * 60 * 60 * 1000
    );

    if (!project) {
      return null;
    }

    // Calculate metrics
    const metrics = this.calculateMetrics(tasks, notes, rfis, timeEntries, recentEvents);

    // Build prompt
    const prompt = INSIGHT_GENERATION_PROMPT.replace('{projectName}', project.name)
      .replace('{projectStatus}', project.status || 'active')
      .replace('{completionRate}', metrics.completionRate.toFixed(0))
      .replace('{avgTaskAge}', metrics.avgTaskAge.toFixed(1))
      .replace('{notesPerWeek}', metrics.notesPerWeek.toString())
      .replace('{hoursLogged}', metrics.hoursLogged.toFixed(1))
      .replace('{overdueTasks}', metrics.overdueTasks.toString())
      .replace('{openRfis}', metrics.openRfis.toString())
      .replace('{recentActivity}', this.formatRecentActivity(recentEvents.slice(-10)));

    const analysis = await this.callModelForJSON<{
      insights: Array<{
        type: string;
        title: string;
        message: string;
        action: string | null;
        priority: string;
      }>;
      overallHealth: string;
      trend: string;
      summary: string;
    }>(prompt, INSIGHT_SYSTEM_PROMPT);

    if (!analysis || !analysis.insights || analysis.insights.length === 0) {
      return null;
    }

    // Determine overall priority based on health
    const priority =
      analysis.overallHealth === 'poor'
        ? 'high'
        : analysis.overallHealth === 'fair'
          ? 'medium'
          : 'low';

    return {
      agentId: this.config.id,
      type: 'insight',
      title: 'Project Insights',
      message: analysis.summary,
      priority,
      actions: analysis.insights
        .filter((i) => i.action)
        .slice(0, 2)
        .map((i) => ({
          label: i.action!.substring(0, 30),
          action: 'apply_insight',
          data: { insight: i },
        })),
      data: {
        insights: analysis.insights,
        overallHealth: analysis.overallHealth,
        trend: analysis.trend,
        metrics,
      },
      timestamp: Date.now(),
      read: false,
    };
  }

  /**
   * Calculate project metrics
   */
  private calculateMetrics(
    tasks: any[],
    notes: any[],
    rfis: any[],
    timeEntries: any[],
    _recentEvents: any[]
  ): {
    completionRate: number;
    avgTaskAge: number;
    notesPerWeek: number;
    hoursLogged: number;
    overdueTasks: number;
    openRfis: number;
  } {
    const now = Date.now();
    const weekAgo = now - 7 * 24 * 60 * 60 * 1000;

    // Task completion rate
    const doneTasks = tasks.filter((t) => isCompletedTask(t)).length;
    const completionRate = tasks.length > 0 ? (doneTasks / tasks.length) * 100 : 0;

    // Average task age
    const taskAges = tasks.map((t) => (now - (t.createdAt ?? t.created_at ?? now)) / (1000 * 60 * 60 * 24));
    const avgTaskAge =
      taskAges.length > 0 ? taskAges.reduce((a, b) => a + b, 0) / taskAges.length : 0;

    // Notes per week
    const recentNotes = notes.filter((n) => (n.createdAt ?? n.created_at ?? 0) > weekAgo);
    const notesPerWeek = recentNotes.length;

    // Hours logged
    const hoursLogged = timeEntries.reduce((sum, e) => sum + (e.hours || 0), 0);

    // Overdue tasks
    const overdueTasks = tasks.filter(
      (t) => { const dd = t.dueDate ?? t.due_date; return dd && dd < now && isOpenTask(t); }
    ).length;

    // Open RFIs
    const openRfis = rfis.filter((r) => isAwaitingResponse(r)).length;

    return {
      completionRate,
      avgTaskAge,
      notesPerWeek,
      hoursLogged,
      overdueTasks,
      openRfis,
    };
  }

  /**
   * Format recent activity for prompt
   */
  private formatRecentActivity(events: any[]): string {
    if (events.length === 0) {
      return 'No recent activity';
    }

    return events
      .map((e) => `- ${e.type} at ${formatDate(e.timestamp)}`)
      .join('\n')
      .substring(0, 500);
  }
}
