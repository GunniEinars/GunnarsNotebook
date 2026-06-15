/**
 * RFI Watchdog Agent
 * 
 * Monitors RFIs for aging, due-soon items, and repeated themes.
 * Provides alerts and draft reminder emails.
 */

import { BaseAgent, AgentConfig, AgentResult } from '../agentPool';
import { AgentContext, RFI } from '../agentContext';
import { MODELS } from '../models';

const RFI_WATCHDOG_CONFIG: AgentConfig = {
    id: 'rfi-watchdog',
    name: 'RFI Watchdog',
    description: 'Monitors RFIs for aging, due-soon items, and escalation needs',
    model: MODELS.foreground,
    triggers: ['app:started', 'timer:hour'],
    priority: 'high',
    debounce: 5000,
    maxConcurrent: 1,
    enabled: true,
};

export class RFIWatchdogAgent extends BaseAgent {
    constructor() {
        super(RFI_WATCHDOG_CONFIG);
    }

    async process(event: any, context: AgentContext): Promise<AgentResult | null> {
        const projectId = event.projectId || context.currentProjectId;
        let rfis: RFI[] = [];

        if (projectId) {
            rfis = await context.getRFIs(projectId) as RFI[];
        } else {
            const projects = await context.getAllProjects();
            for (const p of projects) {
                const pr = await context.getRFIs(p.id) as RFI[];
                rfis.push(...pr);
            }
        }

        if (rfis.length === 0) return null;

        const now = Date.now();
        const fortyEightHours = 48 * 60 * 60 * 1000;

        const overdue = rfis.filter(r => r.responseDue && r.responseDue < now && r.status !== 'closed');
        const dueSoon = rfis.filter(r => r.responseDue && r.responseDue > now && (r.responseDue - now) < fortyEightHours && r.status !== 'closed');
        const aging = rfis.filter(r => r.status !== 'closed' && (now - r.createdAt) > 7 * 24 * 60 * 60 * 1000);
        void aging; // For future use

        if (overdue.length === 0 && dueSoon.length === 0) return null;

        let output = `## RFI Watchdog Alert\n\n`;

        if (overdue.length > 0) {
            output += `🚨 **OVERDUE** (${overdue.length}):\n`;
            for (const r of overdue.slice(0, 5)) {
                const dd = r.responseDue!;
                const days = Math.floor((now - dd) / (1000 * 60 * 60 * 24));
                output += `- ${r.id}: ${r.subject} (+${days} days)\n`;
            }
            output += '\n';
        }

        if (dueSoon.length > 0) {
            output += `⚠️ **DUE SOON** (${dueSoon.length}):\n`;
            for (const r of dueSoon.slice(0, 5)) {
                const dd = r.responseDue!;
                const hours = Math.floor((dd - now) / (1000 * 60 * 60));
                output += `- ${r.id}: ${r.subject} (${hours}h left)\n`;
            }
        }

        return {
            agentId: this.config.id,
            type: overdue.length > 0 ? 'warning' : 'info',
            title: 'RFI Watchdog Alert',
            message: output,
            priority: 'high',
            timestamp: Date.now(),
            read: false,
        };
    }
}

export const rfiWatchdog = new RFIWatchdogAgent();


