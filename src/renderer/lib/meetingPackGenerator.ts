/**
 * Meeting Pack Generator
 * 
 * Generates comprehensive meeting packs including:
 * - Agenda for next meeting
 * - Previous meeting summary
 * - Outstanding action items
 * - Decisions to review
 * - Open questions
 */

import { ollamaService } from './ollamaService';
import { getActions, getDecisions, getActionReminders } from './decisionActionTracker';
import { getProjectBrief, isLegacyBriefNarrative } from './livingProjectBrief';
import { formatDateTime } from './dateFormat';

export interface MeetingPack {
    projectId: string;
    meetingDate: string;

    // Content sections
    agenda: string;
    previousSummary: string;
    outstandingActions: string;
    decisionsToReview: string;
    projectStatus: string;

    // Metadata
    generatedAt: string;
}

class MeetingPackGenerator {
    private static instance: MeetingPackGenerator;

    private constructor() { }

    static getInstance(): MeetingPackGenerator {
        if (!MeetingPackGenerator.instance) {
            MeetingPackGenerator.instance = new MeetingPackGenerator();
        }
        return MeetingPackGenerator.instance;
    }

    /**
     * Generate a complete meeting pack
     */
    async generateMeetingPack(
        projectId: string,
        previousMeetingContent?: string,
        customAgendaItems?: string[]
    ): Promise<MeetingPack> {
        console.log(`[MeetingPack] Generating pack for project: ${projectId}`);

        const meetingDate = new Date().toISOString().split('T')[0];

        // Gather all components
        const [agenda, previousSummary, outstandingActions, decisionsToReview, projectStatus] = await Promise.all([
            this.generateAgenda(projectId, customAgendaItems),
            previousMeetingContent
                ? this.summarizePreviousMeeting(previousMeetingContent)
                : this.getLastMeetingSummary(projectId),
            this.getOutstandingActionsSection(projectId),
            this.getDecisionsToReviewSection(projectId),
            this.getProjectStatusSection(projectId),
        ]);

        const pack: MeetingPack = {
            projectId,
            meetingDate,
            agenda,
            previousSummary,
            outstandingActions,
            decisionsToReview,
            projectStatus,
            generatedAt: new Date().toISOString(),
        };

        console.log(`[MeetingPack] Pack generated successfully`);
        return pack;
    }

    /**
     * Generate agenda with AI
     */
    private async generateAgenda(
        projectId: string,
        customItems?: string[]
    ): Promise<string> {
        // Get reminders to include in agenda
        const reminders = getActionReminders(projectId);
        const urgentItems = reminders.slice(0, 3).map(r =>
            `- ${r.task}` + (r.isOverdue ? ' (IFR!)' : ` (${r.daysUntilDue} dagar)`)
        ).join('\n');

        // Get brief context
        const brief = getProjectBrief(projectId);
        const context = brief?.overview || 'Engin yfirlit til staðar.';
        // Legacy prose is historical and non-canonical: say so in the heading so
        // the model cannot read it as current project state (Phase 5, M2).
        const legacyNote = isLegacyBriefNarrative(brief)
            ? ' (eldri, söguleg lýsing — ekki canonísk)'
            : '';

        const prompt = `Búðu til dagskrá fyrir næsta fund á íslensku.

VERKEFNISAMHENGI${legacyNote}:
${context}

BRÝN ATRIÐI (mæta fyrst):
${urgentItems || 'Engin brýn atriði'}

VINDAUÐAR ATRIÐI:
${customItems?.join('\n') || 'Ekkert'}

DAGSKRÁ:`;

        try {
            const response = await ollamaService.executeChatRequest(prompt);
            return response.content;
        } catch (error) {
            console.error('[MeetingPack] Failed to generate agenda:', error);
            return this.defaultAgenda(reminders, customItems);
        }
    }

    /**
     * Get previous meeting summary
     */
    private async summarizePreviousMeeting(content: string): Promise<string> {
        const prompt = `Samankaðu eftirfarandi fundargerð á íslensku:

${content}

SAMANTEKT ÚR FUNDI:`;

        try {
            const response = await ollamaService.executeChatRequest(prompt);
            return `## Samantekt síðasta fundar\n\n${response.content}`;
        } catch (error) {
            return `## Samantekt síðasta fundar\n\n*Gat ekki sótt samantekt - sjá fundargerð*`;
        }
    }

    /**
     * Get last meeting summary from brief
     */
    private async getLastMeetingSummary(projectId: string): Promise<string> {
        const brief = getProjectBrief(projectId);
        if (!brief || brief.recentUpdates.length === 0) {
            return `## Fyrri fundir\n\nEnginir fundir hafa verið haldnir í þessu verkefni.`;
        }

        const lastMeeting = brief.recentUpdates.find(u => u.type === 'meeting');
        if (!lastMeeting) {
            return `## Fyrri fundir\n\nEnginir fundir hafa verið skráðir.`;
        }

        return `## Síðasti fundur\n\n${lastMeeting.summary}`;
    }

    /**
     * Get outstanding actions section
     */
    private async getOutstandingActionsSection(projectId: string): Promise<string> {
        const actions = getActions(projectId);
        const pending = actions.filter(a => a.status === 'pending' || a.status === 'in_progress');
        const reminders = getActionReminders(projectId);

        let section = `## Aðgerðir í vinnslu\n\n`;

        if (pending.length === 0) {
            section += `Engar aðgerðir í vinnslu.\n`;
        } else {
            // Group by status
            const inProgress = pending.filter(a => a.status === 'in_progress');
            const notStarted = pending.filter(a => a.status === 'pending');

            if (inProgress.length > 0) {
                section += `### Í vinnslu\n`;
                for (const a of inProgress) {
                    const reminder = reminders.find(r => r.actionId === a.id);
                    const due = reminder ? (reminder.isOverdue ? ' [IFR]' : ` [${reminder.daysUntilDue}d]`) : '';
                    section += `- ${a.task}`;
                    if (a.owner) section += ` (@${a.owner})`;
                    section += `${due}\n`;
                }
                section += '\n';
            }

            if (notStarted.length > 0) {
                section += `### Í bið\n`;
                for (const a of notStarted.slice(0, 5)) {
                    section += `- ${a.task}`;
                    if (a.owner) section += ` (@${a.owner})`;
                    if (a.dueDate) section += ` - ${a.dueDate}`;
                    section += '\n';
                }
            }
        }

        return section;
    }

    /**
     * Get decisions to review section
     */
    private async getDecisionsToReviewSection(projectId: string): Promise<string> {
        const decisions = getDecisions(projectId);
        const active = decisions.filter(d => d.status === 'active');

        let section = `## Ákvarðanir til yfirferðar\n\n`;

        if (active.length === 0) {
            section += `Engar virkar ákvarðanir.\n`;
        } else {
            section += `Fjöldi actvkra ákvarðana: ${active.length}\n\n`;

            // Show recent decisions
            const recent = active.slice(-5);
            for (const d of recent) {
                section += `### ${d.date}\n`;
                section += `${d.text}\n`;
                if (d.relatedActions.length > 0) {
                    section += `Tengdar aðgerðir: ${d.relatedActions.length}\n`;
                }
                section += '\n';
            }
        }

        return section;
    }

    /**
     * Get project status section
     */
    private async getProjectStatusSection(projectId: string): Promise<string> {
        const brief = getProjectBrief(projectId);

        // Legacy prose is historical and non-canonical — qualify the heading so
        // it is never read as current project status (Phase 5, M2).
        let section = `## Staða verkefnis${isLegacyBriefNarrative(brief) ? ' (eldri, söguleg — ekki canonísk)' : ''}\n\n`;

        if (!brief) {
            section += `Verkefnalýsing ekki tiltæk.\n`;
        } else {
            section += `${brief.currentStatus}\n\n`;
            section += `### Tölfræði\n`;
            section += `- Fundir: ${brief.totalMeetings}\n`;
            section += `- Ákvarðanir: ${brief.totalDecisions}\n`;
            section += `- Aðgerðir: ${brief.totalActions} (${brief.completedActions} lokið)\n`;

            if (brief.milestones.length > 0) {
                section += `\n### Áfangar\n`;
                for (const m of brief.milestones) {
                    const status = m.status === 'completed' ? '✅' :
                        m.status === 'in_progress' ? '🔄' : '⬜';
                    section += `${status} ${m.title}`;
                    if (m.dueDate) section += ` - ${m.dueDate}`;
                    section += '\n';
                }
            }
        }

        return section;
    }

    /**
     * Default agenda when AI fails
     */
    private defaultAgenda(reminders: any[], customItems?: string[]): string {
        let agenda = `# Dagskrá fundar\n\n`;

        if (reminders.length > 0) {
            agenda += `## Brýn atriði\n`;
            for (const r of reminders.slice(0, 3)) {
                agenda += `- ${r.task}${r.isOverdue ? ' (IFR!)' : ''}\n`;
            }
            agenda += '\n';
        }

        agenda += `## Dagskrá\n`;
        agenda += `1. Yfirferð liðinna aðgerða\n`;
        agenda += `2. Ný atriði\n`;
        agenda += `3. Næstu skref\n`;

        if (customItems && customItems.length > 0) {
            agenda += '\n## Viðbótar atriði\n';
            for (const item of customItems) {
                agenda += `- ${item}\n`;
            }
        }

        return agenda;
    }

    /**
     * Format meeting pack for display
     */
    formatPackForDisplay(pack: MeetingPack): string {
        let output = `# Fundapakki\n`;
        output += `**Dagsetning:** ${pack.meetingDate}\n`;
        output += `**Myndaður:** ${formatDateTime(pack.generatedAt)}\n\n`;

        output += pack.agenda + '\n\n';
        output += pack.previousSummary + '\n\n';
        output += pack.outstandingActions + '\n\n';
        output += pack.decisionsToReview + '\n\n';
        output += pack.projectStatus + '\n';

        return output;
    }

    /**
     * Export pack as markdown file content
     */
    exportAsMarkdown(pack: MeetingPack): string {
        return this.formatPackForDisplay(pack);
    }
}

// ============================================================================
// CONVENIENCE EXPORTS
// ============================================================================

export const meetingPackGenerator = MeetingPackGenerator.getInstance();

export async function generateMeetingPack(
    projectId: string,
    previousMeetingContent?: string,
    customAgendaItems?: string[]
): Promise<MeetingPack> {
    return await meetingPackGenerator.generateMeetingPack(
        projectId,
        previousMeetingContent,
        customAgendaItems
    );
}

export function formatMeetingPack(pack: MeetingPack): string {
    return meetingPackGenerator.formatPackForDisplay(pack);
}

export default MeetingPackGenerator;



