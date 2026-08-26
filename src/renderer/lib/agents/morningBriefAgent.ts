/**
 * Morning Brief Agent - Proactive daily summary and greeting
 *
 * This agent provides a human-like "Morning Briefing" when the user
 * starts the application for the first time each day.
 *
 * Features:
 * - Conversational greeting
 * - Portfolio-wide status summary
 * - Critical focus areas (overdue, due today)
 * - Suggestions for the day
 */

import { BaseAgent, AgentConfig, AgentResult } from '../agentPool';
import { AgentContext, Project } from '../agentContext';
import { AppEvent } from '../eventBus';
import { MODELS } from '../models';
import { toolExecutor } from '../toolExecutor';
import { buildAtlasAgentPrompt } from '../atlasPrompt';
import { formatDate } from '../dateFormat';

const MORNING_BRIEF_CONFIG: AgentConfig = {
  id: 'morning-brief-agent',
  name: 'Morning Brief Agent',
  description: 'Provides a human-like daily briefing and focus suggestions',
  model: MODELS.foreground,
  triggers: ['app:started', 'timer:daily'],
  priority: 'high',
  debounce: 1000,
  maxConcurrent: 1,
  enabled: true,
};

const SYSTEM_PROMPT = `${buildAtlasAgentPrompt(
  'You are writing the daily strategic brief for Gunnar.'
)}

A live status strip already shows the user raw counts of overdue, blocked, and due-today tasks — do NOT restate those numbers.
Instead, act as a trusted colleague who gives sharp, actionable strategic advice for the day.
Use markdown for formatting. Be direct, specific, and forward-looking.

CRITICAL — NO FABRICATION:
- You MUST ONLY reference projects, tasks, people, and deadlines that are EXPLICITLY named in the data provided.
- NEVER invent project names, task titles, person names, or specific scenarios unless they appear in the data.
- NEVER fabricate details like "Q2 roadmap alignment", "Engineering Lead", "Product Manager", or "User Journey Redesign" unless those exact names are in the data.
- If the portfolio is empty or has very few items, acknowledge that honestly rather than inventing content.
- If you cannot form a meaningful brief from sparse data, return a simple acknowledgment instead of fabricated advice.`;

const BRIEF_PROMPT = `Generate a strategic "Morning Brief" for a PM based on their portfolio:

Portfolio snapshot — USE ONLY THIS DATA (do NOT fabricate):
- Active Projects: {activeProjects}
- Upcoming Deadlines this week: {upcomingDeadlines}
- Unassigned tasks (no owner): {unassignedActions}
- Today's Date: {today}

RULES:
- Only reference projects, tasks, and deadlines that are NAMED in the data above.
- If there are no active projects, say so honestly — don't invent project concerns.
- If there are no upcoming deadlines, don't warn about deadline pressure.
- Be specific ONLY about things that actually exist in the data.
- If the portfolio is sparse, give brief, honest advice rather than fabricating scenarios.

Raw status counts are already shown elsewhere — skip them. Instead focus on:
1. Which ONE project deserves the most attention today and why (only if it exists in the data)
2. The single biggest risk or blocker worth addressing this week (only from real data)
3. One specific action to take in the next 2 hours (only if there's real data to support it)

If the portfolio has insufficient data for meaningful advice, respond with a brief acknowledgment instead.

Respond with JSON:
{
  "title": "A title grounded in real project data, or a simple greeting if data is sparse",
  "message": "2-3 paragraphs. ONLY reference real projects, tasks, and dates from the data. No fabricated scenarios or names.",
  "priority": "low" | "medium" | "high",
  "focusAreas": ["specific action from real data 1", "specific action from real data 2"]
}`;

export class MorningBriefAgent extends BaseAgent {
  private lastRunKey = 'gunnars_morning_brief_last_run';

  constructor() {
    super(MORNING_BRIEF_CONFIG);
  }

  async process(event: AppEvent, context: AgentContext): Promise<AgentResult | null> {
    // Check if we already ran today
    if (event.type === 'app:started' || event.type === 'timer:daily') {
      if (this.hasRunToday()) {
        console.log('[MorningBriefAgent] Already run today, skipping');
        return null;
      }
    }

    return this.generateBriefing(context);
  }

  private hasRunToday(): boolean {
    const lastRun = localStorage.getItem(this.lastRunKey);
    if (!lastRun) return false;

    const lastDate = formatDate(parseInt(lastRun));
    const today = formatDate(Date.now());
    return lastDate === today;
  }

  private markRun(): void {
    localStorage.setItem(this.lastRunKey, Date.now().toString());
  }

  private async generateBriefing(context: AgentContext): Promise<AgentResult | null> {
    try {
      const metrics = await context.getPortfolioMetrics();
      const projects = await context.getAllProjects();
      const allTasks = await context.getAllTasks();

      const activeProjects = projects.filter((p: Project) => p.status === 'active');

      // No brief on an empty portfolio — nothing to advise on
      if (activeProjects.length === 0 && allTasks.filter((t) => t.status !== 'done').length === 0) {
        console.log('[MorningBriefAgent] Empty portfolio — skipping brief');
        return null;
      }

      // Check for unassigned actions (Task.assignee is the real Rust field)
      const unassignedActions = allTasks.filter(
        (t) => !t.assignee && t.status !== 'done'
      ).length;

      const prompt = BRIEF_PROMPT.replace('{unassignedActions}', unassignedActions.toString())
        .replace('{upcomingDeadlines}', metrics.upcomingDeadlines.length.toString())
        .replace('{today}', formatDate(Date.now()))
        .replace(
          '{activeProjects}',
          activeProjects.map((p: Project) => p.name).join(', ') || 'None'
        );

      const analysis = await this.callModelForJSON<{
        title: string;
        message: string;
        priority: 'low' | 'medium' | 'high';
        focusAreas: string[];
      }>(prompt, SYSTEM_PROMPT);

      if (!analysis) return null;

      this.markRun();

      // Auto-create a "Daily Brief" note in the first active project so it's
      // searchable and visible in Notes, not just a transient notification.
      const firstProject = activeProjects[0];
      if (firstProject) {
        const today = new Date().toLocaleDateString('en-GB', {
          weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
        });
        const briefContent = [
          `# ${analysis.title}`,
          '',
          analysis.message,
          '',
          analysis.focusAreas?.length
            ? `## Focus Areas\n${analysis.focusAreas.map((a: string) => `- ${a}`).join('\n')}`
            : '',
        ].filter(Boolean).join('\n');

        toolExecutor
          .execute(
            {
              name: 'create_note',
              args: {
                title: `Daily Brief — ${today}`,
                content: briefContent,
                projectId: firstProject.id,
              },
            },
            { aiSource: 'MorningBrief' }
          )
          .catch((e) => console.warn('[MorningBriefAgent] Failed to create brief note:', e));
      }

      return {
        agentId: this.config.id,
        type: 'insight',
        title: analysis.title,
        message: analysis.message,
        priority: analysis.priority,
        actions: [
          { label: 'View Portfolio', action: 'view_portfolio_dashboard' },
          { label: 'View Tasks', action: 'view_tasks', data: { filter: 'due_today' } },
        ],
        data: { metrics, analysis },
        timestamp: Date.now(),
        read: false,
      };
    } catch (error) {
      console.error('[MorningBriefAgent] Error generating brief:', error);
      return null;
    }
  }
}
