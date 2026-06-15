/**
 * Project Template Service
 * 
 * Manages project templates and folder structure definitions.
 * Note: Actual folder/file creation is handled by the Tauri backend.
 * This service defines templates and can generate content from templates.
 * 
 * Templates are applied when:
 * - Creating meeting notes (uses meeting note template)
 * - Creating project brief (uses project brief template)
 * - Creating decision log (uses decision log template)
 */

import { getMeetingNoteTemplate, getProjectBriefTemplate, getDecisionLogTemplate } from './icelandicPrompts';

/**
 * Default folder structure for new projects (logical structure)
 */
export interface ProjectFolderTemplate {
    name: string;
    type: 'folder' | 'file';
    templateKey?: 'brief' | 'decisions' | 'meeting' | null;
}

export const DEFAULT_PROJECT_STRUCTURE: ProjectFolderTemplate[] = [
    { name: 'Verkefnalýsing.md', type: 'file', templateKey: 'brief' },
    { name: 'Ákvarðanir.md', type: 'file', templateKey: 'decisions' },
    { name: 'Fundargerðir', type: 'folder', templateKey: null },
    { name: 'Aðgerðir', type: 'folder', templateKey: null },
    { name: 'Skjöl', type: 'folder', templateKey: null },
    { name: 'Möppur', type: 'folder', templateKey: null },
];

/**
 * Project Template Service
 * 
 * Provides template generation and structure management.
 * Does NOT create actual files - that is handled by the Tauri backend.
 * This service is for template definitions and content generation.
 */
class ProjectTemplateService {
    private static instance: ProjectTemplateService;

    private constructor() { }

    static getInstance(): ProjectTemplateService {
        if (!ProjectTemplateService.instance) {
            ProjectTemplateService.instance = new ProjectTemplateService();
        }
        return ProjectTemplateService.instance;
    }

    /**
     * Get template content for a specific template type
     */
    getTemplateContent(templateKey: 'brief' | 'decisions' | 'meeting', projectName?: string): string {
        switch (templateKey) {
            case 'brief':
                return getProjectBriefTemplate(projectName || 'Nýtt Verkefni');
            case 'decisions':
                return getDecisionLogTemplate();
            case 'meeting':
                return getMeetingNoteTemplate();
            default:
                return '';
        }
    }

    /**
     * Get folder structure definition (for UI display)
     */
    getFolderStructure(): ProjectFolderTemplate[] {
        return DEFAULT_PROJECT_STRUCTURE;
    }

    /**
     * Create meeting note content from template
     */
    createMeetingNoteContent(date?: string): string {
        const template = getMeetingNoteTemplate();
        const today = date || new Date().toISOString().split('T')[0];
        return template.replace('**Dagsetning:**', `**Dagsetning:** ${today}`);
    }

    /**
     * Create project brief content from template
     */
    createProjectBriefContent(projectName: string): string {
        return getProjectBriefTemplate(projectName);
    }

    /**
     * Create decision log content from template
     */
    createDecisionLogContent(): string {
        return getDecisionLogTemplate();
    }

    /**
     * Get all available template keys
     */
    getTemplateKeys(): string[] {
        return ['brief', 'decisions', 'meeting'];
    }

    /**
     * Get display name for a template (Icelandic)
     */
    getTemplateDisplayName(templateKey: string): string {
        const names: Record<string, string> = {
            brief: 'Verkefnalýsing',
            decisions: 'Ákvarðanir',
            meeting: 'Fundargerð',
        };
        return names[templateKey] || templateKey;
    }
}

/**
 * Get singleton instance
 */
export const projectTemplateService = ProjectTemplateService.getInstance();

// Convenience exports
export function getMeetingNoteTemplateContent(date?: string): string {
    return projectTemplateService.createMeetingNoteContent(date);
}

export function getProjectBriefTemplateContent(projectName: string): string {
    return projectTemplateService.createProjectBriefContent(projectName);
}

export function getDecisionLogTemplateContent(): string {
    return projectTemplateService.createDecisionLogContent();
}

export default ProjectTemplateService;



