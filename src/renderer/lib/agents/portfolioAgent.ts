/**
 * Portfolio Agent - Cross-project portfolio intelligence
 * 
 * Model: the local main model (single tier - good balance of speed and intelligence)
 * 
 * Provides portfolio-level insights:
 * - Aggregated metrics across all projects
 * - Cross-project risk identification
 * - Resource allocation analysis
 * - Portfolio health checks
 */

import { BaseAgent, AgentConfig, AgentResult } from '../agentPool';
import { AgentContext } from '../agentContext';
import { AppEvent } from '../eventBus';
import { MODELS } from '../models';

const PORTFOLIO_AGENT_CONFIG: AgentConfig = {
    id: 'portfolio-agent',
    name: 'Portfolio Agent',
    description: 'Provides cross-project portfolio intelligence using the local main model',
    model: MODELS.foreground,
    triggers: [
        'timer:daily',
        'timer:hour',
        'project:created',
        'project:deleted',
    ],
    priority: 'medium',
    debounce: 5000, // 5 second debounce
    maxConcurrent: 1,
    enabled: true,
};

/**
 * Portfolio Agent implementation
 */
export class PortfolioAgent extends BaseAgent {
    constructor() {
        super(PORTFOLIO_AGENT_CONFIG);
    }

    /**
     * Process an event
     */
    async process(event: AppEvent, context: AgentContext): Promise<AgentResult | null> {
        switch (event.type) {
            case 'timer:daily':
                return this.dailyPortfolioCheck(context);

            case 'timer:hour':
                return this.hourlyPortfolioCheck(context);

            case 'project:created':
                return this.onProjectCreated(event, context);

            case 'project:deleted':
                return this.onProjectDeleted(event, context);

            default:
                return null;
        }
    }

    /**
     * Daily portfolio health check
     */
    private async dailyPortfolioCheck(context: AgentContext): Promise<AgentResult | null> {
        try {
            // Get portfolio metrics
            const metrics = await context.getPortfolioMetrics();

            // Get cross-project risks
            const risks = await context.getCrossProjectRisks();

            // Determine status
            const criticalRisks = risks.filter(r => r.severity === 'critical' || r.severity === 'high');
            const mediumRisks = risks.filter(r => r.severity === 'medium');

            let status: 'healthy' | 'needs_attention' | 'critical';
            if (criticalRisks.length > 0 || metrics.overdueTasks > 5) {
                status = 'critical';
            } else if (mediumRisks.length > 0 || metrics.overdueTasks > 0) {
                status = 'needs_attention';
            } else {
                status = 'healthy';
            }

            // Build message
            const alerts: string[] = [];
            if (metrics.overdueTasks > 0) {
                alerts.push(`${metrics.overdueTasks} overdue tasks across portfolio`);
            }
            if (risks.length > 0) {
                alerts.push(`${risks.length} cross-project risks identified`);
            }
            if (metrics.upcomingDeadlines.length > 0) {
                alerts.push(`${metrics.upcomingDeadlines.length} upcoming deadlines this week`);
            }

            // Check if we should alert (only alert if there are issues)
            if (status === 'healthy' && risks.length === 0) {
                // Don't post insights for healthy portfolio - it's noise
                return null;
            }

            return {
                agentId: this.config.id,
                type: status === 'critical' ? 'warning' : 'insight',
                title: `Portfolio ${status === 'critical' ? 'Critical' : status === 'needs_attention' ? 'Needs Attention' : 'Health Check'}`,
                message: alerts.length > 0 
                    ? alerts.join('\n')
                    : 'Portfolio is in good health.',
                priority: status === 'critical' ? 'high' : status === 'needs_attention' ? 'medium' : 'low',
                actions: [
                    {
                        label: 'View Dashboard',
                        action: 'view_portfolio_dashboard',
                        data: {},
                    },
                ],
                data: { metrics, risks, status },
                timestamp: Date.now(),
                read: false,
            };
        } catch (error) {
            console.error('[PortfolioAgent] Error in daily check:', error);
            return null;
        }
    }

    /**
     * Hourly portfolio check - lighter weight
     */
    private async hourlyPortfolioCheck(context: AgentContext): Promise<AgentResult | null> {
        try {
            // Quick check for critical issues only
            const metrics = await context.getPortfolioMetrics();

            // Only alert on critical issues
            if (metrics.overdueTasks >= 5) {
                return {
                    agentId: this.config.id,
                    type: 'warning',
                    title: 'Critical: Multiple Overdue Tasks',
                    message: `There are ${metrics.overdueTasks} overdue tasks across your portfolio. Immediate attention required.`,
                    priority: 'high',
                    actions: [
                        {
                            label: 'View Tasks',
                            action: 'view_portfolio_dashboard',
                            data: { filter: 'overdue' },
                        },
                    ],
                    data: { overdueCount: metrics.overdueTasks },
                    timestamp: Date.now(),
                    read: false,
                };
            }

            return null;
        } catch (error) {
            console.error('[PortfolioAgent] Error in hourly check:', error);
            return null;
        }
    }

    /**
     * Handle new project creation
     */
    private async onProjectCreated(event: AppEvent, context: AgentContext): Promise<AgentResult | null> {
        const projectId = event.projectId;
        if (!projectId) return null;

        const project = await context.getProject(projectId);
        if (!project) return null;

        // Get updated portfolio metrics
        const metrics = await context.getPortfolioMetrics();

        return {
            agentId: this.config.id,
            type: 'insight',
            title: 'New Project Added',
            message: `Project "${project.name}" has been added to your portfolio. Total projects: ${metrics.totalProjects}`,
            priority: 'low',
            data: { projectId, projectName: project.name, totalProjects: metrics.totalProjects },
            timestamp: Date.now(),
            read: false,
        };
    }

    /**
     * Handle project deletion
     */
    private async onProjectDeleted(event: AppEvent, _context: AgentContext): Promise<AgentResult | null> {
        const data = event.data as { projectName?: string };
        
        return {
            agentId: this.config.id,
            type: 'info',
            title: 'Project Removed',
            message: `Project "${data.projectName || 'Unknown'}" has been removed from your portfolio.`,
            priority: 'low',
            data,
            timestamp: Date.now(),
            read: false,
        };
    }
}


