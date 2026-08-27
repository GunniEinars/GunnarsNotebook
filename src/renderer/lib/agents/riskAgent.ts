/**
 * Risk Agent - Continuously scans for project risks
 * 
 * Qwen3 Model: Uses the local main model for risk analysis (good balance of speed and intelligence)
 * 
 * Monitors:
 * - Notes for risk indicators
 * - Overdue RFIs
 * - Stalled tasks
 * - Schedule risks
 * - Budget concerns
 */

import { BaseAgent, AgentConfig, AgentResult } from '../agentPool';
import { AgentContext, Note, RFI } from '../agentContext';
import { AppEvent } from '../eventBus';
import { MODELS } from '../models';
import { buildAtlasAgentPrompt } from '../atlasPrompt';
import { isOpenTask, isCompletedTask } from '../taskStatus';
import { isAwaitingResponse } from '../rfiStatus';

const RISK_AGENT_CONFIG: AgentConfig = {
    id: 'risk-agent',
    name: 'Risk Agent',
    description: 'Scans for project risks and flags them proactively using the local main model',
    model: MODELS.foreground,
    triggers: [
        'note:created',
        'note:updated',
        'rfi:created',
        'rfi:status_changed',
        'timer:hour',
    ],
    priority: 'high',
    debounce: 1000,
    maxConcurrent: 1,
    enabled: true,
};

/**
 * Risk indicator patterns
 */
const RISK_INDICATORS = [
    { pattern: /behind schedule|delay|late|overdue/i, severity: 'high', category: 'schedule' },
    { pattern: /over budget|cost overrun|expensive|too costly/i, severity: 'high', category: 'budget' },
    { pattern: /quality issue|defect|rework|not working|broken|faulty/i, severity: 'medium', category: 'quality' },
    { pattern: /safety|accident|hazard|injury|dangerous/i, severity: 'critical', category: 'safety' },
    { pattern: /client unhappy|complaint|dissatisfied|disappointed/i, severity: 'medium', category: 'client' },
    { pattern: /permit|approval|inspection failed|regulation|violation/i, severity: 'high', category: 'regulatory' },
    { pattern: /resource shortage|staff shortage|missing material|unavailable/i, severity: 'medium', category: 'resource' },
    { pattern: /scope creep|change request|additional work|extra work/i, severity: 'medium', category: 'scope' },
    { pattern: /risk|concern|issue|problem|challenge/i, severity: 'low', category: 'general' },
];

/**
 * System prompt for risk analysis
 */
const RISK_SYSTEM_PROMPT = `${buildAtlasAgentPrompt(
  'You are analysing content for project risk.'
)}


Your responsibilities:
1. Identify and categorize risks
2. Assess risk severity (1-10)
3. Recommend mitigation actions
4. Identify who should be notified

Always respond with valid JSON.`;

/**
 * Prompt for analyzing note content
 */
const NOTE_RISK_PROMPT = `Analyze this note for potential project risks:

Note Title: {title}
Note Content: {content}

Detected risk indicators: {indicators}

Respond with JSON:
{
  "risks": [
    {
      "category": "schedule" | "budget" | "quality" | "safety" | "client" | "regulatory" | "resource" | "scope" | "general",
      "severity": 1-10,
      "description": "what the risk is",
      "evidence": "quote from note that indicates this risk",
      "mitigation": "suggested action to address",
      "notify": ["who should be notified"]
    }
  ],
  "summary": "brief summary of risk assessment"
}`;

/**
 * Prompt for comprehensive risk scan
 */
const COMPREHENSIVE_SCAN_PROMPT = `Perform a comprehensive risk scan of this project:

Project: {projectName}
Tasks: {taskSummary}
RFIs: {rfiSummary}
Recent Notes: {noteSummary}

Identify:
1. Schedule risks (delays, bottlenecks)
2. Communication risks (unanswered RFIs)
3. Execution risks (stalled tasks)
4. Resource risks (overallocation)

Respond with JSON:
{
  "risks": [
    {
      "category": "schedule" | "communication" | "execution" | "resource",
      "severity": 1-10,
      "description": "description of the risk",
      "affected": ["what is affected"],
      "mitigation": "suggested action"
    }
  ],
  "overallRiskLevel": "low" | "medium" | "high" | "critical",
  "topConcerns": ["concern 1", "concern 2"]
}`;

/**
 * Risk Agent implementation
 */
export class RiskAgent extends BaseAgent {
    constructor() {
        super(RISK_AGENT_CONFIG);
    }

    /**
     * Process an event
     */
    async process(event: AppEvent, context: AgentContext): Promise<AgentResult | null> {
        switch (event.type) {
            case 'note:created':
            case 'note:updated':
                return this.analyzeNoteForRisks(event.data, context);

            case 'rfi:created':
                return this.checkRFIRisk(event.data, context);

            case 'rfi:status_changed':
                return this.checkRFIStatusRisk(event.data, context);

            case 'timer:hour':
                return this.comprehensiveRiskScan(context);

            default:
                return null;
        }
    }

    /**
     * Analyze a note for risk indicators
     */
    private async analyzeNoteForRisks(
        data: { note?: Note; projectId?: string },
        _context: AgentContext
    ): Promise<AgentResult | null> {
        const note = data.note;
        if (!note) {
            return null;
        }

        // Quick pattern match first
        const detectedIndicators = RISK_INDICATORS.filter((ind) => {
            const titleMatch = ind.pattern.test(note.title);
            const contentMatch = ind.pattern.test(note.content);
            return titleMatch || contentMatch;
        });

        if (detectedIndicators.length === 0) {
            return null; // No risk indicators found
        }

        // Deep analysis with LLM
        const prompt = NOTE_RISK_PROMPT
            .replace('{title}', note.title)
            .replace('{content}', note.content.substring(0, 2000)) // Limit content length
            .replace('{indicators}', detectedIndicators.map((i) => i.category).join(', '));

        const analysis = await this.callModelForJSON<{
            risks: Array<{
                category: string;
                severity: number;
                description: string;
                evidence: string;
                mitigation: string;
                notify: string[];
            }>;
            summary: string;
        }>(prompt, RISK_SYSTEM_PROMPT);

        if (!analysis || !analysis.risks || analysis.risks.length === 0) {
            return null;
        }

        // Find highest severity risk
        const highestSeverity = Math.max(...analysis.risks.map((r) => r.severity));
        const priority = highestSeverity >= 8 ? 'critical' : highestSeverity >= 6 ? 'high' : 'medium';

        return {
            agentId: this.config.id,
            type: 'warning',
            title: `Risk Detected: ${analysis.risks[0].category}`,
            message: analysis.summary,
            priority,
            actions: [
                {
                    label: 'Create Risk Task',
                    action: 'create_risk_task',
                    data: { risks: analysis.risks, noteId: note.id },
                },
                {
                    label: 'View Note',
                    action: 'view_note',
                    data: { noteId: note.id },
                },
            ],
            data: { risks: analysis.risks, noteId: note.id },
            timestamp: Date.now(),
            read: false,
        };
    }

    /**
     * Check RFI-related risks
     */
    private async checkRFIRisk(
        data: { rfi?: RFI; projectId?: string },
        _context: AgentContext
    ): Promise<AgentResult | null> {
        const rfi = data.rfi;
        if (!rfi) {
            return null;
        }

        // Check if RFI has a tight deadline
        if (rfi.responseDue) {
            const daysUntilDue = (rfi.responseDue - Date.now()) / (1000 * 60 * 60 * 24);
            if (daysUntilDue < 3) {
                return {
                    agentId: this.config.id,
                    type: 'warning',
                    title: 'Urgent RFI Created',
                    message: `RFI "${rfi.subject || rfi.rfiNo || rfi.id}" is due in ${Math.ceil(daysUntilDue)} days. Consider prioritizing the response.`,
                    priority: 'high',
                    actions: [
                        { label: 'View RFI', action: 'view_rfi', data: { rfiId: rfi.id } },
                    ],
                    data: { rfiId: rfi.id },
                    timestamp: Date.now(),
                    read: false,
                };
            }
        }

        return null;
    }

    /**
     * Check RFI status change for risks
     */
    private async checkRFIStatusRisk(
        _data: { rfiId?: string; newStatus?: string; projectId?: string },
        _context: AgentContext
    ): Promise<AgentResult | null> {
        // This would need to fetch the RFI and check for issues
        // For now, we'll handle this in the comprehensive scan
        return null;
    }

    /**
     * Comprehensive risk scan (periodic)
     */
    private async comprehensiveRiskScan(context: AgentContext): Promise<AgentResult | null> {
        const projectId = context.currentProjectId;
        if (!projectId) {
            return null;
        }

        const project = await context.getProject(projectId);
        const tasks = await context.getTasks(projectId);
        const rfis = await context.getRFIs(projectId);
        const notes = await context.getNotes(projectId);

        // Quick local checks first
        const now = Date.now();
        const risks: Array<{
            category: string;
            severity: number;
            description: string;
        }> = [];

        // Check for overdue RFIs
        const overdueRfis = rfis.filter((rfi) => {
            const daysOpen = (now - rfi.createdAt) / (1000 * 60 * 60 * 24);
            return daysOpen > 5 && rfi.status !== 'answered';
        });

        if (overdueRfis.length > 0) {
            risks.push({
                category: 'communication',
                severity: 6,
                description: `${overdueRfis.length} RFI(s) have been unanswered for more than 5 days`,
            });
        }

        // Check for stalled tasks
        const stalledTasks = tasks.filter((t) => {
            const daysSinceUpdate = (now - t.updatedAt) / (1000 * 60 * 60 * 24);
            return t.status === 'in-progress' && daysSinceUpdate > 7;
        });

        if (stalledTasks.length > 0) {
            risks.push({
                category: 'execution',
                severity: 5,
                description: `${stalledTasks.length} task(s) haven't been updated in over a week`,
            });
        }

        // Check for overdue tasks
        const overdueTasks = tasks.filter(
            (t) => t.dueDate && t.dueDate < now && isOpenTask(t)
        );

        if (overdueTasks.length > 0) {
            risks.push({
                category: 'schedule',
                severity: 7,
                description: `${overdueTasks.length} task(s) are overdue`,
            });
        }

        // If we found local risks, report them
        if (risks.length > 0) {
            const highestSeverity = Math.max(...risks.map((r) => r.severity));
            const priority = highestSeverity >= 7 ? 'high' : 'medium';

            return {
                agentId: this.config.id,
                type: 'warning',
                title: 'Project Risk Scan',
                message: risks.map((r) => r.description).join('\n'),
                priority,
                actions: risks.map((r) => ({
                    label: `Address ${r.category}`,
                    action: `address_${r.category}`,
                    data: { category: r.category },
                })),
                data: { risks },
                timestamp: Date.now(),
                read: false,
            };
        }

        // No quick risks found, do deeper AI analysis
        if (tasks.length === 0 && rfis.length === 0) {
            return null; // Not enough data
        }

        const prompt = COMPREHENSIVE_SCAN_PROMPT
            .replace('{projectName}', project?.name || 'Unknown Project')
            .replace('{taskSummary}', this.summarizeTasks(tasks))
            .replace('{rfiSummary}', this.summarizeRFIs(rfis))
            .replace('{noteSummary}', this.summarizeNotes(notes.slice(-10)));

        const analysis = await this.callModelForJSON<{
            risks: Array<{
                category: string;
                severity: number;
                description: string;
                affected: string[];
                mitigation: string;
            }>;
            overallRiskLevel: string;
            topConcerns: string[];
        }>(prompt, RISK_SYSTEM_PROMPT);

        if (!analysis || analysis.overallRiskLevel === 'low') {
            return null;
        }

        return {
            agentId: this.config.id,
            type: 'insight',
            title: 'Risk Assessment Complete',
            message: `Overall risk level: ${analysis.overallRiskLevel}. Top concerns: ${analysis.topConcerns?.join(', ') || 'None'}`,
            priority: analysis.overallRiskLevel === 'critical' ? 'critical' : 'high',
            actions: [
                { label: 'View Details', action: 'view_risk_details', data: { analysis } },
            ],
            data: { analysis },
            timestamp: Date.now(),
            read: false,
        };
    }

    /**
     * Summarize tasks for prompt
     */
    private summarizeTasks(tasks: any[]): string {
        if (tasks.length === 0) return 'No tasks';
        const byStatus = {
            todo: tasks.filter((t) => t.status === 'todo').length,
            in_progress: tasks.filter((t) => t.status === 'in-progress').length,
            done: tasks.filter((t) => isCompletedTask(t)).length,
        };
        return `${tasks.length} total: ${byStatus.todo} todo, ${byStatus.in_progress} in progress, ${byStatus.done} done`;
    }

    /**
     * Summarize RFIs for prompt
     */
    private summarizeRFIs(rfis: any[]): string {
        if (rfis.length === 0) return 'No RFIs';
        const open = rfis.filter((r) => isAwaitingResponse(r)).length;
        const answered = rfis.filter((r) => r.status === 'answered').length;
        return `${rfis.length} total: ${open} open, ${answered} answered`;
    }

    /**
     * Summarize notes for prompt
     */
    private summarizeNotes(notes: any[]): string {
        if (notes.length === 0) return 'No recent notes';
        return notes.map((n) => n.title).join(', ').substring(0, 200);
    }
}


