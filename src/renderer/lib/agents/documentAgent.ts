/**
 * Document Agent - Processes documents and notes to extract actionable information
 * 
 * Single Model Stack (Local-first):
 * - Uses the local main model for all document processing (fast, efficient, single model)
 * - Delegates image/vision tasks to VisionAgent (qwen3-vl:4b)
 * 
 * Features:
 * - Action item extraction from notes
 * - Meeting note processing
 * - Document summarization
 * - Single-stage processing for efficiency
 */

import { BaseAgent, AgentConfig, AgentResult } from '../agentPool';
import { AgentContext, Note } from '../agentContext';
import { AppEvent } from '../eventBus';
// projectStateCache available for future use
// import { projectStateCache } from '../projectStateCache';
import { MODELS } from '../models';

const DOCUMENT_AGENT_CONFIG: AgentConfig = {
    id: 'document-agent',
    name: 'Document Agent',
    description: 'Processes documents and notes (delegates vision to VisionAgent)',
    model: MODELS.foreground,
    triggers: [
        'note:created',
        'note:updated',
        // Note: photo:uploaded is now handled by VisionAgent
    ],
    priority: 'medium',
    debounce: 1000,
    maxConcurrent: 2,
    enabled: true,
};

/**
 * Fast extraction prompt (Stage 1 - 1.5B model)
 */
const FAST_EXTRACTION_PROMPT = `Extract structured facts from this note. Be concise.

Title: {title}
Content: {content}

Respond with JSON only:
{
  "isMeeting": true/false,
  "hasActions": true/false,
  "hasDecisions": true/false,
  "actionItems": ["action 1", "action 2"],
  "decisions": ["decision 1"],
  "keyEntities": ["entity 1"],
  "importance": "low" | "medium" | "high"
}`;

/**
 * Document Agent implementation with two-stage processing
 */
export class DocumentAgent extends BaseAgent {
    constructor() {
        super(DOCUMENT_AGENT_CONFIG);
    }

    /**
     * Process an event
     * Note: photo:uploaded is now handled by VisionAgent
     */
    async process(event: AppEvent, context: AgentContext): Promise<AgentResult | null> {
        switch (event.type) {
            case 'note:created':
            case 'note:updated':
                return this.analyzeNoteTwoStage(event.data, context);

            default:
                return null;
        }
    }

    /**
     * Single-stage note analysis using the local main model only
     * No deep synthesis - single model for all processing
     */
    private async analyzeNoteTwoStage(
        data: { note?: Note; projectId?: string },
        _context: AgentContext
    ): Promise<AgentResult | null> {
        const note = data.note;
        const projectId = data.projectId;

        if (!note) {
            return null;
        }

        // Single extraction with the local main model (no deep synthesis)
        const fastPrompt = FAST_EXTRACTION_PROMPT
            .replace('{title}', note.title)
            .replace('{content}', note.content.substring(0, 2000));

        const fastResult = await this.callModelForJSON<{
            isMeeting: boolean;
            hasActions: boolean;
            hasDecisions: boolean;
            actionItems: string[];
            decisions: string[];
            keyEntities: string[];
            importance: 'low' | 'medium' | 'high';
        }>(fastPrompt);

        if (!fastResult) {
            return null;
        }

        // If nothing important found, skip
        if (!fastResult.hasActions && !fastResult.hasDecisions && fastResult.importance === 'low') {
            return null;
        }

        // Build result from single-stage analysis (no deep synthesis)
        return this.buildResult(fastResult, null, note, projectId);
    }

    /**
     * Build result from analysis stages
     */
    private buildResult(
        fastResult: {
            isMeeting: boolean;
            hasActions: boolean;
            hasDecisions: boolean;
            actionItems: string[];
            decisions: string[];
            keyEntities: string[];
            importance: string;
        },
        deepAnalysis: {
            summary: string;
            detailedActions: Array<{
                description: string;
                assignee: string | null;
                dueDate: string | null;
                priority: string;
                context: string;
            }>;
            decisions: Array<{
                description: string;
                context: string;
                impact: string;
            }>;
            risks: string[];
            followUpNeeded: boolean;
            followUpReason: string;
        } | null,
        note: Note,
        projectId?: string
    ): AgentResult {
        const messages: string[] = [];

        if (fastResult.isMeeting) {
            messages.push('Meeting note detected.');
        }

        if (deepAnalysis) {
            // Use deep analysis results
            if (deepAnalysis.summary) {
                messages.push(`Summary: ${deepAnalysis.summary}`);
            }
            if (deepAnalysis.detailedActions && deepAnalysis.detailedActions.length > 0) {
                messages.push(`Actions: ${deepAnalysis.detailedActions.length} items extracted`);
            }
            if (deepAnalysis.risks && deepAnalysis.risks.length > 0) {
                messages.push(`Risks: ${deepAnalysis.risks.join(', ')}`);
            }
        } else {
            // Use fast results
            if (fastResult.actionItems && fastResult.actionItems.length > 0) {
                messages.push(`Actions: ${fastResult.actionItems.length} items found`);
            }
            if (fastResult.decisions && fastResult.decisions.length > 0) {
                messages.push(`Decisions: ${fastResult.decisions.length} items found`);
            }
        }

        const priority = fastResult.importance === 'high' ? 'high' :
            fastResult.importance === 'medium' ? 'medium' : 'low';

        return {
            agentId: this.config.id,
            type: 'insight',
            title: fastResult.isMeeting ? 'Meeting Note Analyzed' : 'Note Analyzed',
            message: messages.join('\n'),
            priority,
            actions: deepAnalysis?.detailedActions?.slice(0, 3).map(a => ({
                label: a.description.substring(0, 30),
                action: 'create_task',
                data: { action: a },
            })) || [],
            data: {
                fastResult,
                deepAnalysis,
                noteId: note.id,
            },
            timestamp: Date.now(),
            projectId,
            read: false,
        };
    }

}


