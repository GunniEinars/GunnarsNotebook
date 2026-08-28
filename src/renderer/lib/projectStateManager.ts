/**
 * Project State Manager
 * 
 * Tracks project metadata, active state, and AI processing status
 * Manages up to 3 concurrent projects
 */

import { MeetingAnalysis, ActionItem, Decision } from './meetingNoteProcessor';
import { readDurable, writeDurable, DURABLE_KEYS } from './durableState';

export interface ProjectMetadata {
    id: string;
    name: string;
    description?: string;
    status: 'active' | 'paused' | 'completed';
    createdAt: string;
    updatedAt: string;
    lastAccessedAt: string;

    // AI Processing state
    aiProcessingEnabled: boolean;
    lastProcessedAt?: string;

    // Statistics
    meetingCount: number;
    decisionCount: number;
    actionItemCount: number;

    // File paths
    briefPath?: string;
    decisionsPath?: string;
    meetingsFolder?: string;
    actionsFolder?: string;
}

export interface ProjectState {
    projects: Map<string, ProjectMetadata>;
    activeProjectId: string | null;
    processingQueue: ProcessingItem[];
}

export interface ProcessingItem {
    id: string;
    type: 'meeting' | 'document' | 'brief';
    projectId: string;
    status: 'queued' | 'processing' | 'completed' | 'failed';
    createdAt: string;
    result?: MeetingAnalysis | string;
    error?: string;
}

/**
 * Project State Manager - Singleton
 * Manages project metadata and AI processing state
 */
class ProjectStateManager {
    private static instance: ProjectStateManager;

    private projects: Map<string, ProjectMetadata> = new Map();
    private activeProjectId: string | null = null;
    private processingQueue: ProcessingItem[] = [];
    private maxProjects = 3;

    private constructor() {
        // Load from storage on init
        this.loadFromStorage();
    }

    static getInstance(): ProjectStateManager {
        if (!ProjectStateManager.instance) {
            ProjectStateManager.instance = new ProjectStateManager();
        }
        return ProjectStateManager.instance;
    }

    // ============================================================================
    // PROJECT MANAGEMENT
    // ============================================================================

    /**
     * Create a new project
     */
    async createProject(id: string, name: string, description?: string): Promise<ProjectMetadata> {
        if (this.projects.size >= this.maxProjects) {
            throw new Error(`Maximum ${this.maxProjects} projects allowed`);
        }

        const now = new Date().toISOString();
        const metadata: ProjectMetadata = {
            id,
            name,
            description,
            status: 'active',
            createdAt: now,
            updatedAt: now,
            lastAccessedAt: now,
            aiProcessingEnabled: true,
            meetingCount: 0,
            decisionCount: 0,
            actionItemCount: 0,
            briefPath: `${id}/Verkefnalýsing.md`,
            decisionsPath: `${id}/Ákvarðanir.md`,
            meetingsFolder: `${id}/Fundargerðir`,
            actionsFolder: `${id}/Aðgerðir`,
        };

        this.projects.set(id, metadata);
        this.setActiveProject(id);
        this.saveToStorage();

        console.log(`[ProjectState] Created project: ${name} (${id})`);
        return metadata;
    }

    /**
     * Get project by ID
     */
    getProject(id: string): ProjectMetadata | undefined {
        const project = this.projects.get(id);
        if (project) {
            // Update last accessed
            project.lastAccessedAt = new Date().toISOString();
            this.saveToStorage();
        }
        return project;
    }

    /**
     * Get all projects
     */
    getAllProjects(): ProjectMetadata[] {
        return Array.from(this.projects.values()).sort(
            (a, b) => new Date(b.lastAccessedAt).getTime() - new Date(a.lastAccessedAt).getTime()
        );
    }

    /**
     * Get active project
     */
    getActiveProject(): ProjectMetadata | null {
        if (!this.activeProjectId) return null;
        return this.projects.get(this.activeProjectId) || null;
    }

    /**
     * Set active project
     */
    setActiveProject(id: string): void {
        if (!this.projects.has(id)) {
            throw new Error(`Project not found: ${id}`);
        }
        this.activeProjectId = id;

        // Update last accessed
        const project = this.projects.get(id);
        if (project) {
            project.lastAccessedAt = new Date().toISOString();
        }

        this.saveToStorage();
        console.log(`[ProjectState] Active project set to: ${id}`);
    }

    /**
     * Update project metadata
     */
    updateProject(id: string, updates: Partial<ProjectMetadata>): ProjectMetadata | null {
        const project = this.projects.get(id);
        if (!project) return null;

        const updated = { ...project, ...updates, updatedAt: new Date().toISOString() };
        this.projects.set(id, updated);
        this.saveToStorage();

        console.log(`[ProjectState] Updated project: ${id}`);
        return updated;
    }

    /**
     * Delete project
     */
    async deleteProject(id: string): Promise<void> {
        if (!this.projects.has(id)) {
            throw new Error(`Project not found: ${id}`);
        }

        this.projects.delete(id);

        if (this.activeProjectId === id) {
            const remaining = this.getAllProjects();
            this.activeProjectId = remaining.length > 0 ? remaining[0].id : null;
        }

        this.saveToStorage();
        console.log(`[ProjectState] Deleted project: ${id}`);
    }

    // ============================================================================
    // PROJECT STATISTICS
    // ============================================================================

    /**
     * Increment meeting count
     */
    incrementMeetingCount(id: string): void {
        const project = this.projects.get(id);
        if (project) {
            project.meetingCount++;
            project.updatedAt = new Date().toISOString();
            this.saveToStorage();
        }
    }

    /**
     * Add decision to count
     */
    addDecision(id: string, _decision: Decision): void {
        const project = this.projects.get(id);
        if (project) {
            project.decisionCount++;
            project.updatedAt = new Date().toISOString();
            this.saveToStorage();
        }
    }

    /**
     * Add action item to count
     */
    addActionItem(id: string, _action: ActionItem): void {
        const project = this.projects.get(id);
        if (project) {
            project.actionItemCount++;
            project.updatedAt = new Date().toISOString();
            this.saveToStorage();
        }
    }

    /**
     * Update last processed timestamp
     */
    updateLastProcessed(id: string): void {
        const project = this.projects.get(id);
        if (project) {
            project.lastProcessedAt = new Date().toISOString();
            project.updatedAt = new Date().toISOString();
            this.saveToStorage();
        }
    }

    // ============================================================================
    // PROCESSING QUEUE
    // ============================================================================

    /**
     * Add item to processing queue
     */
    addToQueue(item: Omit<ProcessingItem, 'id' | 'createdAt' | 'status'>): ProcessingItem {
        const queueItem: ProcessingItem = {
            ...item,
            id: `proc_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
            status: 'queued',
            createdAt: new Date().toISOString(),
        };

        this.processingQueue.push(queueItem);
        console.log(`[ProjectState] Added to queue: ${queueItem.id}`);
        return queueItem;
    }

    /**
     * Update processing item status
     */
    updateProcessingItem(id: string, updates: Partial<ProcessingItem>): void {
        const index = this.processingQueue.findIndex(item => item.id === id);
        if (index >= 0) {
            this.processingQueue[index] = { ...this.processingQueue[index], ...updates };
        }
    }

    /**
     * Get processing queue for a project
     */
    getProjectQueue(projectId: string): ProcessingItem[] {
        return this.processingQueue.filter(item => item.projectId === projectId);
    }

    /**
     * Get pending processing items
     */
    getPendingItems(): ProcessingItem[] {
        return this.processingQueue.filter(item => item.status === 'queued');
    }

    // ============================================================================
    // STORAGE
    // ============================================================================

    private saveToStorage(): void {
        try {
            const data = {
                projects: Array.from(this.projects.entries()),
                activeProjectId: this.activeProjectId,
            };
            // Mirrored to the database — this holds decisions and action items
            // that exist nowhere else.
            writeDurable(DURABLE_KEYS.projectState, JSON.stringify(data));
        } catch (error) {
            console.error('[ProjectState] Error saving to storage:', error);
        }
    }

    private loadFromStorage(): void {
        try {
            const data = readDurable(DURABLE_KEYS.projectState);
            if (data) {
                const parsed = JSON.parse(data);
                this.projects = new Map(parsed.projects || []);
                this.activeProjectId = parsed.activeProjectId || null;
                console.log(`[ProjectState] Loaded ${this.projects.size} projects from storage`);
            }
        } catch (error) {
            console.error('[ProjectState] Error loading from storage:', error);
        }
    }

    /**
     * Clear all data (for testing/reset)
     */
    clearAll(): void {
        this.projects.clear();
        this.activeProjectId = null;
        this.processingQueue = [];
        localStorage.removeItem('gunnars_notebook_projects');
        console.log('[ProjectState] All data cleared');
    }
}

// ============================================================================
// CONVENIENCE EXPORTS
// ============================================================================

export const projectStateManager = ProjectStateManager.getInstance();

export async function createProject(id: string, name: string, description?: string): Promise<ProjectMetadata> {
    return await projectStateManager.createProject(id, name, description);
}

export function getProject(id: string): ProjectMetadata | undefined {
    return projectStateManager.getProject(id);
}

export function getActiveProject(): ProjectMetadata | null {
    return projectStateManager.getActiveProject();
}

export function getAllProjects(): ProjectMetadata[] {
    return projectStateManager.getAllProjects();
}

export function setActiveProject(id: string): void {
    projectStateManager.setActiveProject(id);
}

export default ProjectStateManager;



