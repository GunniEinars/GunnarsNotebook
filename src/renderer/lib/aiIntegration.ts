/**
 * AI Project Integration Service
 * 
 * Unified API that integrates all AI-powered project features:
 * - Meeting note processing
 * - Living project brief
 * - Decision tracking
 * - Action item management
 * - Meeting pack generation
 * 
 * Usage:
 * - Call initializeProjectAI() after creating a new project
 * - Call processMeetingNoteWithAI() when a meeting note is added
 * - Call createMeetingPack() for next meeting preparation
 */

import { projectTemplateService } from './projectTemplateService';
import { processMeetingNote, MeetingNote, MeetingAnalysis } from './meetingNoteProcessor';
import {
    projectStateManager,
    createProject,
    getProject,
    getActiveProject,
    setActiveProject,
    ProjectMetadata
} from './projectStateManager';
import {
    livingBrief,
    initializeProjectBrief,
    updateBriefWithMeeting,
    getFormattedBrief
} from './livingProjectBrief';
import {
    decisionTracker,
    addDecision,
    getActions,
    getActionReminders,
    TrackedAction,
    ActionReminder
} from './decisionActionTracker';
import {
    meetingPackGenerator,
    generateMeetingPack,
    formatMeetingPack,
    MeetingPack
} from './meetingPackGenerator';

/**
 * Initialize AI features for a newly created project
 */
export async function initializeProjectAI(
    projectId: string,
    projectName: string,
    description?: string
): Promise<ProjectMetadata> {
    console.log(`[AIIntegration] Initializing AI for project: ${projectName} (${projectId})`);

    try {
        const metadata = await createProject(projectId, projectName, description);
        await initializeProjectBrief(projectId, projectName);

        const structure = projectTemplateService.getFolderStructure();
        console.log(`[AIIntegration] Project template structure defined:`, structure.map(s => s.name).join(', '));

        console.log(`[AIIntegration] AI initialization complete for: ${projectName}`);
        return metadata;
    } catch (error) {
        console.error('[AIIntegration] Failed to initialize project AI:', error);
        throw error;
    }
}

/**
 * Process a meeting note with AI
 */
export async function processMeetingNoteWithAI(
    content: string,
    projectId: string,
    date?: string,
    meetingId?: string
): Promise<MeetingAnalysis> {
    console.log(`[AIIntegration] Processing meeting note for project: ${projectId}`);

    const meetingNote: MeetingNote = {
        id: meetingId || `meeting_${Date.now()}`,
        content,
        date: date || new Date().toISOString().split('T')[0],
        projectId,
    };

    const analysis = await processMeetingNote(meetingNote);

    projectStateManager.incrementMeetingCount(projectId);

    if (analysis.decisions.length > 0) {
        for (const decision of analysis.decisions) {
            addDecision(projectId, decision, meetingId);
        }
        projectStateManager.addDecision(projectId, { text: analysis.decisions[0]?.text || '', status: 'recorded' });
    }

    if (analysis.actions.length > 0) {
        for (const action of analysis.actions) {
            decisionTracker.addAction(projectId, action.task, action.owner, action.dueDate, 'medium');
        }
        for (const action of analysis.actions) {
            projectStateManager.addActionItem(projectId, action);
        }
    }

    await updateBriefWithMeeting(projectId, analysis);
    projectStateManager.updateLastProcessed(projectId);

    console.log(`[AIIntegration] Meeting note processed: ${analysis.decisions.length} decisions, ${analysis.actions.length} actions`);

    return analysis;
}

/**
 * Get project statistics
 */
export function getProjectStats(projectId: string): {
    meetings: number;
    decisions: number;
    actions: number;
    pendingActions: number;
    overdueActions: number;
    lastProcessed?: string;
} | null {
    const project = getProject(projectId);
    if (!project) return null;

    const reminders = getActionReminders(projectId);
    const allActions = getActions(projectId);

    return {
        meetings: project.meetingCount,
        decisions: project.decisionCount,
        actions: project.actionItemCount,
        pendingActions: allActions.filter(a => a.status !== 'completed').length,
        overdueActions: reminders.filter(r => r.isOverdue).length,
        lastProcessed: project.lastProcessedAt,
    };
}

/**
 * Get all tracked projects
 */
export function getAllTrackedProjects(): ProjectMetadata[] {
    return projectStateManager.getAllProjects();
}

/**
 * Get active project
 */
export function getCurrentActiveProject(): ProjectMetadata | null {
    return getActiveProject();
}

/**
 * Switch active project
 */
export function switchActiveProject(projectId: string): void {
    setActiveProject(projectId);
}

/**
 * Get meeting note template content
 */
export function getMeetingNoteTemplateContent(date?: string): string {
    return projectTemplateService.createMeetingNoteContent(date);
}

/**
 * Get project brief template content
 */
export function getProjectBriefTemplateContent(projectName: string): string {
    return projectTemplateService.createProjectBriefContent(projectName);
}

/**
 * Get decision log template content
 */
export function getDecisionLogTemplateContent(): string {
    return projectTemplateService.createDecisionLogContent();
}

/**
 * Get formatted project brief
 */
export function getFormattedProjectBrief(projectId: string): string {
    return getFormattedBrief(projectId);
}

/**
 * Get decision log
 */
export function getProjectDecisionLog(projectId: string): string {
    return decisionTracker.getDecisionLog(projectId);
}

/**
 * Get action list
 */
export function getProjectActionList(projectId: string): string {
    return decisionTracker.getActionList(projectId);
}

/**
 * Get action reminders
 */
export function getProjectReminders(projectId: string): ActionReminder[] {
    return getActionReminders(projectId);
}

/**
 * Update action item status
 */
export function updateActionItem(actionId: string, status: 'pending' | 'in_progress' | 'completed' | 'cancelled'): TrackedAction | null {
    return decisionTracker.updateActionStatus(actionId, status);
}

/**
 * Generate meeting pack for next meeting
 */
export async function createMeetingPack(
    projectId: string,
    previousMeetingContent?: string,
    customAgendaItems?: string[]
): Promise<MeetingPack> {
    return await generateMeetingPack(projectId, previousMeetingContent, customAgendaItems);
}

/**
 * Format meeting pack for display
 */
export function formatMeetingPackContent(pack: MeetingPack): string {
    return formatMeetingPack(pack);
}

/**
 * Check if AI features are ready
 */
export function isAIReady(): boolean {
    return true;
}

/**
 * Format meeting analysis for display
 */
export function formatMeetingAnalysis(analysis: MeetingAnalysis): string {
    let output = `## Samantekt\n\n${analysis.summary}\n\n`;

    if (analysis.decisions.length > 0) {
        output += `## Ákvarðanir\n\n`;
        for (const decision of analysis.decisions) {
            output += `- ${decision.text}\n`;
        }
        output += '\n';
    }

    if (analysis.actions.length > 0) {
        output += `## Aðgerðir\n\n`;
        for (const action of analysis.actions) {
            output += `- [ ] ${action.task}`;
            if (action.owner) output += ` (@${action.owner})`;
            if (action.dueDate) output += ` - ${action.dueDate}`;
            output += '\n';
        }
        output += '\n';
    }

    if (analysis.risks.length > 0) {
        output += `## Áhættuþættir\n\n`;
        for (const risk of analysis.risks) {
            output += `- ${risk}\n`;
        }
    }

    return output;
}

// Re-export types
export type { ProjectMetadata } from './projectStateManager';
export type { MeetingAnalysis, Decision, ActionItem } from './meetingNoteProcessor';
export type { ProjectBrief, Milestone, Update } from './livingProjectBrief';
export type { TrackedDecision, TrackedAction, ActionReminder } from './decisionActionTracker';
export type { MeetingPack } from './meetingPackGenerator';

// Re-export singletons
export { projectStateManager, decisionTracker, livingBrief, meetingPackGenerator };



