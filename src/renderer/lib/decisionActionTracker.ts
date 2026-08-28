/**
 * Decision Tracking & Action Item Follow-up System
 * 
 * Manages:
 * - Decision log with full history
 * - Action items with due dates and owners
 * - Follow-up reminders and status tracking
 * - Overdue notifications
 */

import { Decision, ActionItem } from './meetingNoteProcessor';
import { readDurable, writeDurable, DURABLE_KEYS } from './durableState';
import { formatDate } from './dateFormat';

export interface TrackedDecision {
    id: string;
    projectId: string;
    text: string;
    date: string;
    madeBy?: string;
    reason?: string;
    status: 'active' | 'superseded' | 'archived';
    relatedActions: string[]; // Action item IDs
    meetingId?: string;
}

export interface TrackedAction {
    id: string;
    projectId: string;
    task: string;
    owner?: string;
    dueDate?: string;
    status: 'pending' | 'in_progress' | 'completed' | 'cancelled';
    priority: 'low' | 'medium' | 'high' | 'critical';
    createdAt: string;
    completedAt?: string;
    relatedDecision?: string; // Decision ID
    notes?: string;
}

export interface ActionReminder {
    actionId: string;
    task: string;
    owner?: string;
    dueDate: string;
    daysUntilDue: number;
    isOverdue: boolean;
}

class DecisionActionTracker {
    private static instance: DecisionActionTracker;

    private decisions: Map<string, TrackedDecision[]> = new Map(); // projectId -> decisions
    private actions: Map<string, TrackedAction[]> = new Map(); // projectId -> actions

    private constructor() {
        this.loadFromStorage();
    }

    static getInstance(): DecisionActionTracker {
        if (!DecisionActionTracker.instance) {
            DecisionActionTracker.instance = new DecisionActionTracker();
        }
        return DecisionActionTracker.instance;
    }

    // ============================================================================
    // DECISION MANAGEMENT
    // ============================================================================

    /**
     * Add a decision to tracking
     */
    addDecision(
        projectId: string,
        decision: Decision,
        meetingId?: string
    ): TrackedDecision {
        const tracked: TrackedDecision = {
            id: `dec_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
            projectId,
            text: decision.text,
            date: decision.date || new Date().toISOString().split('T')[0],
            madeBy: decision.madeBy,
            reason: decision.reason,
            status: 'active',
            relatedActions: [],
            meetingId,
        };

        const projectDecisions = this.decisions.get(projectId) || [];
        projectDecisions.push(tracked);
        this.decisions.set(projectId, projectDecisions);

        this.saveToStorage();
        console.log(`[DecisionTracker] Added decision: ${tracked.id}`);

        return tracked;
    }

    /**
     * Add decisions from meeting analysis
     */
    addDecisionsFromAnalysis(
        projectId: string,
        decisions: Decision[],
        meetingId?: string
    ): TrackedDecision[] {
        return decisions.map(d => this.addDecision(projectId, d, meetingId));
    }

    /**
     * Get all decisions for a project
     */
    getDecisions(projectId: string): TrackedDecision[] {
        return this.decisions.get(projectId) || [];
    }

    /**
     * Get active decisions only
     */
    getActiveDecisions(projectId: string): TrackedDecision[] {
        const all = this.decisions.get(projectId) || [];
        return all.filter(d => d.status === 'active');
    }

    /**
     * Supersede a decision (mark as replaced by new one)
     */
    supersedeDecision(decisionId: string, supersededBy?: string): void {
        for (const decisions of this.decisions.values()) {
            const decision = decisions.find(d => d.id === decisionId);
            if (decision) {
                decision.status = 'superseded';
                if (supersededBy) {
                    decision.text += ` (SÍÐAR BREYTT: ${supersededBy})`;
                }
                break;
            }
        }
        this.saveToStorage();
    }

    /**
     * Archive a decision
     */
    archiveDecision(decisionId: string): void {
        for (const decisions of this.decisions.values()) {
            const decision = decisions.find(d => d.id === decisionId);
            if (decision) {
                decision.status = 'archived';
                break;
            }
        }
        this.saveToStorage();
    }

    // ============================================================================
    // ACTION ITEM MANAGEMENT
    // ============================================================================

    /**
     * Add an action item
     */
    addAction(
        projectId: string,
        task: string,
        owner?: string,
        dueDate?: string,
        priority: 'low' | 'medium' | 'high' | 'critical' = 'medium',
        relatedDecisionId?: string
    ): TrackedAction {
        const action: TrackedAction = {
            id: `act_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
            projectId,
            task,
            owner,
            dueDate,
            status: 'pending',
            priority,
            createdAt: new Date().toISOString(),
            relatedDecision: relatedDecisionId,
        };

        const projectActions = this.actions.get(projectId) || [];
        projectActions.push(action);
        this.actions.set(projectId, projectActions);

        // Link to decision if provided
        if (relatedDecisionId) {
            this.linkActionToDecision(relatedDecisionId, action.id);
        }

        this.saveToStorage();
        console.log(`[ActionTracker] Added action: ${action.id}`);

        return action;
    }

    /**
     * Add actions from meeting analysis
     */
    addActionsFromAnalysis(
        projectId: string,
        actions: ActionItem[],
        relatedDecisionId?: string
    ): TrackedAction[] {
        return actions.map(a =>
            this.addAction(
                projectId,
                a.task,
                a.owner,
                a.dueDate,
                'medium', // Default priority
                relatedDecisionId
            )
        );
    }

    /**
     * Get all actions for a project
     */
    getActions(projectId: string): TrackedAction[] {
        return this.actions.get(projectId) || [];
    }

    /**
     * Get pending actions
     */
    getPendingActions(projectId: string): TrackedAction[] {
        const all = this.actions.get(projectId) || [];
        return all.filter(a => a.status === 'pending' || a.status === 'in_progress');
    }

    /**
     * Get completed actions
     */
    getCompletedActions(projectId: string): TrackedAction[] {
        const all = this.actions.get(projectId) || [];
        return all.filter(a => a.status === 'completed');
    }

    /**
     * Update action status
     */
    updateActionStatus(
        actionId: string,
        status: 'pending' | 'in_progress' | 'completed' | 'cancelled'
    ): TrackedAction | null {
        for (const actions of this.actions.values()) {
            const action = actions.find(a => a.id === actionId);
            if (action) {
                action.status = status;
                if (status === 'completed') {
                    action.completedAt = new Date().toISOString();
                }
                this.saveToStorage();
                return action;
            }
        }
        return null;
    }

    /**
     * Assign action to owner
     */
    assignAction(actionId: string, owner: string): void {
        for (const actions of this.actions.values()) {
            const action = actions.find(a => a.id === actionId);
            if (action) {
                action.owner = owner;
                this.saveToStorage();
                return;
            }
        }
    }

    /**
     * Set due date for action
     */
    setDueDate(actionId: string, dueDate: string): void {
        for (const actions of this.actions.values()) {
            const action = actions.find(a => a.id === actionId);
            if (action) {
                action.dueDate = dueDate;
                this.saveToStorage();
                return;
            }
        }
    }

    /**
     * Link action to decision
     */
    private linkActionToDecision(decisionId: string, actionId: string): void {
        for (const decisions of this.decisions.values()) {
            const decision = decisions.find(d => d.id === decisionId);
            if (decision) {
                decision.relatedActions.push(actionId);
                break;
            }
        }
    }

    // ============================================================================
    // REMINDERS & NOTIFICATIONS
    // ============================================================================

    /**
     * Get reminders for due/overdue actions
     */
    getReminders(projectId: string): ActionReminder[] {
        const pending = this.getPendingActions(projectId);
        const reminders: ActionReminder[] = [];
        const today = new Date();

        for (const action of pending) {
            if (!action.dueDate) continue;

            const due = new Date(action.dueDate);
            const diffTime = due.getTime() - today.getTime();
            const daysUntilDue = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

            if (daysUntilDue <= 7) { // Remind for upcoming or overdue
                reminders.push({
                    actionId: action.id,
                    task: action.task,
                    owner: action.owner,
                    dueDate: action.dueDate,
                    daysUntilDue,
                    isOverdue: daysUntilDue < 0,
                });
            }
        }

        // Sort by urgency (overdue first, then by days until due)
        return reminders.sort((a, b) => {
            if (a.isOverdue && !b.isOverdue) return -1;
            if (!a.isOverdue && b.isOverdue) return 1;
            return a.daysUntilDue - b.daysUntilDue;
        });
    }

    /**
     * Get overdue actions count
     */
    getOverdueCount(projectId: string): number {
        return this.getReminders(projectId).filter(r => r.isOverdue).length;
    }

    // ============================================================================
    // FORMATTED OUTPUT
    // ============================================================================

    /**
     * Generate decision log for project
     */
    getDecisionLog(projectId: string): string {
        const decisions = this.getDecisions(projectId);

        let output = `# Ákvarðanir\n\n`;
        output += `Alls: ${decisions.length} ákvarðanir\n\n`;

        const active = decisions.filter(d => d.status === 'active');
        if (active.length > 0) {
            output += `## Virkar ákvarðanir\n\n`;
            for (const d of active) {
                output += `### ${d.date}\n`;
                output += `${d.text}\n`;
                if (d.madeBy) output += `**Tekin af:** ${d.madeBy}\n`;
                if (d.reason) output += `**Ástæða:** ${d.reason}\n`;
                output += '\n';
            }
        }

        const superseded = decisions.filter(d => d.status === 'superseded');
        if (superseded.length > 0) {
            output += `## Sýndaðar ákvarðanir\n\n`;
            for (const d of superseded) {
                output += `- ${d.date}: ${d.text}\n`;
            }
            output += '\n';
        }

        return output;
    }

    /**
     * Generate action item list for project
     */
    getActionList(projectId: string): string {
        const actions = this.getActions(projectId);

        let output = `# Aðgerðir\n\n`;
        output += `Alls: ${actions.length} aðgerðir\n\n`;

        const pending = actions.filter(a => a.status === 'pending');
        const inProgress = actions.filter(a => a.status === 'in_progress');
        const completed = actions.filter(a => a.status === 'completed');

        if (pending.length > 0) {
            output += `## Í bið (${pending.length})\n\n`;
            for (const a of pending) {
                const priorityEmoji = a.priority === 'critical' ? '🔴' :
                    a.priority === 'high' ? '🟠' :
                        a.priority === 'medium' ? '🟡' : '⚪';
                output += `${priorityEmoji} ${a.task}`;
                if (a.owner) output += ` (@${a.owner})`;
                if (a.dueDate) output += ` - ${a.dueDate}`;
                output += '\n';
            }
            output += '\n';
        }

        if (inProgress.length > 0) {
            output += `## Í vinnslu (${inProgress.length})\n\n`;
            for (const a of inProgress) {
                output += `🔄 ${a.task}`;
                if (a.owner) output += ` (@${a.owner})`;
                if (a.dueDate) output += ` - ${a.dueDate}`;
                output += '\n';
            }
            output += '\n';
        }

        if (completed.length > 0) {
            output += `## Lokið (${completed.length})\n\n`;
            for (const a of completed.slice(0, 10)) {
                const date = a.completedAt ? formatDate(a.completedAt) : '';
                output += `✅ ${a.task} - ${date}\n`;
            }
            if (completed.length > 10) {
                output += `\n... og ${completed.length - 10} fleiri\n`;
            }
        }

        return output;
    }

    // ============================================================================
    // STORAGE
    // ============================================================================

    private saveToStorage(): void {
        try {
            const data = {
                decisions: Array.from(this.decisions.entries()),
                actions: Array.from(this.actions.entries()),
            };
            // Mirrored to the database: these are agent-authored records of what a
            // meeting decided and who owes what, and localStorage is in no backup.
            writeDurable(DURABLE_KEYS.decisionsActions, JSON.stringify(data));
        } catch (error) {
            console.error('[DecisionTracker] Error saving to storage:', error);
        }
    }

    private loadFromStorage(): void {
        try {
            const data = readDurable(DURABLE_KEYS.decisionsActions);
            if (data) {
                const parsed = JSON.parse(data);
                this.decisions = new Map(parsed.decisions || []);
                this.actions = new Map(parsed.actions || []);
                console.log(`[DecisionTracker] Loaded from storage`);
            }
        } catch (error) {
            console.error('[DecisionTracker] Error loading from storage:', error);
        }
    }
}

// ============================================================================
// CONVENIENCE EXPORTS
// ============================================================================

export const decisionTracker = DecisionActionTracker.getInstance();

export function addDecision(projectId: string, decision: Decision, meetingId?: string): TrackedDecision {
    return decisionTracker.addDecision(projectId, decision, meetingId);
}

export function getDecisions(projectId: string): TrackedDecision[] {
    return decisionTracker.getDecisions(projectId);
}

export function addAction(projectId: string, task: string, owner?: string, dueDate?: string): TrackedAction {
    return decisionTracker.addAction(projectId, task, owner, dueDate);
}

export function getActions(projectId: string): TrackedAction[] {
    return decisionTracker.getActions(projectId);
}

export function getActionReminders(projectId: string): ActionReminder[] {
    return decisionTracker.getReminders(projectId);
}

export default DecisionActionTracker;



