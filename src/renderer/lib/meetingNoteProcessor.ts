/**
 * Meeting Note Processor
 *
 * AI pipeline for extracting summaries, decisions, action items, risks and
 * stakeholders from a meeting note.
 *
 * ANALYSIS ONLY: it persists nothing. V-10 containment retired the automatic
 * writer that used to store its findings; any future feature that stores them
 * must use the proposal and approval path.
 */

import { ollamaService } from './ollamaService';
import { PROMPTS } from './icelandicPrompts';
import { ragService } from './ragService';

export interface MeetingNote {
    id: string;
    content: string;
    date: string;
    projectId: string;
}

export interface MeetingAnalysis {
    summary: string;
    decisions: Decision[];
    actions: ActionItem[];
    risks: string[];
    stakeholders: string[];
}

export interface Decision {
    text: string;
    date?: string;
    madeBy?: string;
    reason?: string;
    status: 'pending' | 'recorded';
}

export interface ActionItem {
    task: string;
    owner?: string;
    dueDate?: string;
    status: 'pending' | 'in_progress' | 'completed';
    isNew: boolean;
}

export interface MeetingDiff {
    newItems: string[];
    changedItems: string[];
    removedItems: string[];
}

export class MeetingNoteProcessor {
    private static instance: MeetingNoteProcessor;

    private constructor() { }

    static getInstance(): MeetingNoteProcessor {
        if (!MeetingNoteProcessor.instance) {
            MeetingNoteProcessor.instance = new MeetingNoteProcessor();
        }
        return MeetingNoteProcessor.instance;
    }

    /**
     * Process a meeting note and extract all information
     * 
     * Uses staged local extraction:
     * 1. Select relevant sections first (reduces context)
     * 2. Run constrained extraction passes
     * 3. Return structured results
     */
    async processMeetingNote(meetingNote: MeetingNote): Promise<MeetingAnalysis> {
        console.log(`[MeetingProcessor] Processing meeting note: ${meetingNote.id}`);

        try {
            // Stage 1: Select relevant sections to reduce context size
            // Focus on sections mentioning decisions, actions, dates
            const query = 'decision action item date meeting agenda item';
            const sections = ragService.selectRelevantSections(
                meetingNote.content,
                query,
                3  // Max 3 sections
            );

            // Prepare context - truncate to ~1500 chars for local model
            const context = sections.join('\n\n').slice(0, 1500);
            console.log(`[MeetingProcessor] Selected sections, context length: ${context.length}`);

            // Stage 2: Run constrained extractions sequentially (not parallel)
            // Local mode uses single-threaded approach to avoid queue blocking
            // Extract decisions first, then actions - slower but reliable
            console.log(`[MeetingProcessor] Starting sequential extraction...`);
            const decisions = await this.extractDecisionsConstrained(context);
            console.log(`[MeetingProcessor] Decisions extracted (${decisions.length}), now extracting actions...`);
            const actions = await this.extractActionsConstrained(context);
            console.log(`[MeetingProcessor] Actions extracted (${actions.length})`);

            const analysis: MeetingAnalysis = {
                summary: '',  // No summary for local - too expensive
                decisions,
                actions,
                risks: [],   // Skip for local - focus on core items
                stakeholders: [],  // Skip for local - focus on core items
            };

            console.log(`[MeetingProcessor] Analysis complete: ${decisions.length} decisions, ${actions.length} actions`);
            return analysis;
        } catch (error) {
            console.error('[MeetingProcessor] Error processing meeting note:', error);
            throw error;
        }
    }

    /**
     * Constrained decision extraction for local mode
     */
    private async extractDecisionsConstrained(content: string): Promise<Decision[]> {
        const prompt = `Extract up to 3 decisions from this meeting note.

Output JSON format:
{"decisions": [{"text": "decision text", "status": "recorded"}]}

Rules:
- Max 3 decisions
- Each decision max 20 words
- If none found, return {"decisions": []}
- Return ONLY JSON, no markdown

Content:
${content}

JSON:`;

        try {
            const response = await ollamaService.executeChatRequest(prompt);
            const jsonMatch = response.content?.match(/\{[\s\S]*\}/);
            if (!jsonMatch) return [];

            const parsed = JSON.parse(jsonMatch[0]);
            return (parsed.decisions || []).slice(0, 3);
        } catch (e) {
            console.warn('[MeetingProcessor] Decision extraction failed:', e);
            return [];
        }
    }

    /**
     * Constrained action extraction for local mode
     */
    private async extractActionsConstrained(content: string): Promise<ActionItem[]> {
        const prompt = `Extract ALL action items from this meeting note. Do not limit to 3 - extract every action item mentioned.

Output JSON format:
{"actions": [{"task": "task description", "owner": "person or null", "dueDate": "YYYY-MM-DD or null", "status": "pending"}]}

Rules:
- Extract ALL action items mentioned in the meeting (no limit)
- Include WHO should do WHAT
- Include due date if mentioned
- If none found, return {"actions": []}
- Return ONLY JSON, no markdown

Content:
${content}

JSON:`;

        try {
            const response = await ollamaService.executeChatRequest(prompt);
            const jsonMatch = response.content?.match(/\{[\s\S]*\}/);
            if (!jsonMatch) return [];

            const parsed = JSON.parse(jsonMatch[0]);
            return (parsed.actions || []).map((a: any) => ({
                task: a.task || '',
                owner: a.owner,
                dueDate: a.dueDate,
                status: a.status || 'pending',
                isNew: true,
            }));
        } catch (e) {
            console.warn('[MeetingProcessor] Action extraction failed:', e);
            return [];
        }
    }

    /**
     * Extract summary from meeting note
     */
    async extractSummary(content: string): Promise<string> {
        const prompt = PROMPTS.MEETING_SUMMARY_IS.replace('{meeting_content}', content);
        const response = await ollamaService.executeChatRequest(prompt);
        return response.content;
    }

    /**
     * Extract decisions from meeting note
     */
    async extractDecisions(content: string): Promise<Decision[]> {
        const prompt = PROMPTS.EXTRACT_DECISIONS_IS.replace('{meeting_content}', content);
        const response = await ollamaService.executeChatRequest(prompt);

        // Parse the decisions from the response
        return this.parseDecisions(response.content);
    }

    /**
     * Extract action items from meeting note
     */
    async extractActions(content: string): Promise<ActionItem[]> {
        const prompt = PROMPTS.EXTRACT_ACTIONS_IS.replace('{meeting_content}', content);
        const response = await ollamaService.executeChatRequest(prompt);

        // Parse the actions from the response
        return this.parseActions(response.content);
    }

    /**
     * Extract risks from meeting note
     */
    async extractRisks(content: string): Promise<string[]> {
        const prompt = PROMPTS.EXTRACT_RISKS_IS.replace('{content}', content);
        const response = await ollamaService.executeChatRequest(prompt);

        return this.parseList(response.content);
    }

    /**
     * Extract stakeholders from meeting note
     */
    async extractStakeholders(content: string): Promise<string[]> {
        const prompt = PROMPTS.EXTRACT_STAKEHOLDERS_IS.replace('{content}', content);
        const response = await ollamaService.executeChatRequest(prompt);

        return this.parseList(response.content);
    }

    /**
     * Compare two meetings to find changes
     */
    async compareMeetings(previousMeeting: string, currentMeeting: string): Promise<MeetingDiff> {
        const prompt = PROMPTS.MEETING_DIFF_IS
            .replace('{previous_meeting}', previousMeeting)
            .replace('{current_meeting}', currentMeeting);

        const response = await ollamaService.executeChatRequest(prompt);

        return this.parseDiff(response.content);
    }

    /**
     * Generate next meeting context
     */
    async generateNextMeetingContext(
        summaries: string[],
        actions: ActionItem[],
        openItems: string[]
    ): Promise<string> {
        const prompt = PROMPTS.NEXT_MEETING_CONTEXT_IS
            .replace('{summaries}', summaries.join('\n\n'))
            .replace('{actions}', this.formatActions(actions))
            .replace('{open_items}', openItems.join('\n'));

        const response = await ollamaService.executeChatRequest(prompt);
        return response.content;
    }

    /**
     * Update project brief with new information
     */
    async updateProjectBrief(currentBrief: string, newInformation: string): Promise<string> {
        const prompt = PROMPTS.PROJECT_BRIEF_UPDATE_IS
            .replace('{current_brief}', currentBrief)
            .replace('{new_information}', newInformation);

        const response = await ollamaService.executeChatRequest(prompt);
        return response.content;
    }

    // ============================================================================
    // PARSING HELPERS
    // ============================================================================

    private parseDecisions(response: string): Decision[] {
        const decisions: Decision[] = [];
        const lines = response.split('\n');

        for (const line of lines) {
            // Simple parsing - look for lines with dashes or bullets
            if (line.trim().startsWith('-') || line.trim().match(/^\d+[.)]/)) {
                const text = line.replace(/^[-*\d.)]+\s*/, '').trim();
                if (text && text.length > 3) {
                    decisions.push({
                        text,
                        status: 'pending',
                    });
                }
            }
        }

        return decisions;
    }

    private parseActions(response: string): ActionItem[] {
        const actions: ActionItem[] = [];
        const lines = response.split('\n');

        for (const line of lines) {
            if (line.trim().startsWith('-') || line.trim().match(/^\d+[.)]/)) {
                const text = line.replace(/^[-*\d.)]+\s*/, '').trim();
                if (text && text.length > 3) {
                    actions.push({
                        task: text,
                        status: 'pending',
                        isNew: true,
                    });
                }
            }
        }

        return actions;
    }

    private parseList(response: string): string[] {
        const items: string[] = [];
        const lines = response.split('\n');

        for (const line of lines) {
            if (line.trim().startsWith('-') || line.trim().match(/^\d+[.)]/)) {
                const text = line.replace(/^[-*\d.)]+\s*/, '').trim();
                if (text && text.length > 2) {
                    items.push(text);
                }
            }
        }

        return items;
    }

    private parseDiff(response: string): MeetingDiff {
        const diff: MeetingDiff = {
            newItems: [],
            changedItems: [],
            removedItems: [],
        };

        let currentSection: keyof MeetingDiff = 'newItems';
        const lines = response.split('\n');

        for (const line of lines) {
            if (line.includes('Ný atriði') || line.includes('nýtt')) {
                currentSection = 'newItems';
            } else if (line.includes('Breytingar') || line.includes('breytt')) {
                currentSection = 'changedItems';
            } else if (line.includes('Fjarlæg') || line.includes('fjarlægt')) {
                currentSection = 'removedItems';
            } else if (line.trim().startsWith('-')) {
                const text = line.replace(/^-\s*/, '').trim();
                if (text) {
                    diff[currentSection].push(text);
                }
            }
        }

        return diff;
    }

    private formatActions(actions: ActionItem[]): string {
        return actions
            .map((a, i) => `${i + 1}. ${a.task} (${a.status}) - ${a.owner || 'Ótilgreint'}`)
            .join('\n');
    }
}

// ============================================================================
// CONVENIENCE FUNCTIONS
// ============================================================================

export async function processMeetingNote(meetingNote: MeetingNote): Promise<MeetingAnalysis> {
    const processor = MeetingNoteProcessor.getInstance();
    return await processor.processMeetingNote(meetingNote);
}

export async function generateNextMeetingAgenda(
    summaries: string[],
    actions: ActionItem[],
    openItems: string[]
): Promise<string> {
    const processor = MeetingNoteProcessor.getInstance();
    return await processor.generateNextMeetingContext(summaries, actions, openItems);
}

export default MeetingNoteProcessor;



