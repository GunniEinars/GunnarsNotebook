/**
 * Project Store - Zustand state management for projects
 * 
 * Provides centralized state for projects with caching and automatic
 * refresh on data changes from AI tool execution.
 */

import { create } from 'zustand';
import type { Project } from '@/shared/types';
import { tauriAdapter } from '../lib/tauriAdapter';

interface ProjectState {
    // State
    projects: Project[];
    currentProject: Project | null;
    loading: boolean;
    error: string | null;

    // Actions
    fetchProjects: () => Promise<void>;
    setCurrentProject: (projectId: string | null) => void;
    createProject: (project: Partial<Project>) => Promise<Project | null>;
    updateProject: (id: string, data: Partial<Project>) => Promise<Project | null>;
    deleteProject: (id: string) => Promise<boolean>;
    getProjectById: (id: string) => Project | undefined;

    // Cache management
    invalidateCache: () => void;
}

// Helper to invoke Tauri commands via tauriAdapter
const invoke = async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
    return tauriAdapter.invoke<T>(cmd, args);
};

export const useProjectStore = create<ProjectState>((set, get) => ({
    // Initial state
    projects: [],
    currentProject: null,
    loading: false,
    error: null,

    // Fetch all projects
    fetchProjects: async () => {
        set({ loading: true, error: null });
        try {
            const projects = await invoke<Project[]>('project:list', undefined);
            set({ projects: projects || [], loading: false });
        } catch (error) {
            console.error('[ProjectStore] Failed to fetch projects:', error);
            set({ error: (error as Error).message, loading: false });
        }
    },

    // Set current project by ID
    setCurrentProject: (projectId: string | null) => {
        if (!projectId) {
            set({ currentProject: null });
            return;
        }
        const project = get().projects.find(p => p.id === projectId);
        set({ currentProject: project || null });
    },

    // Create a new project
    createProject: async (projectData: Partial<Project>) => {
        try {
            const newProject = await invoke<Project>('project:create', projectData);
            if (newProject) {
                set(state => ({ projects: [...state.projects, newProject] }));
                return newProject;
            }
            return null;
        } catch (error) {
            console.error('[ProjectStore] Failed to create project:', error);
            return null;
        }
    },

    // Update an existing project
    updateProject: async (id: string, data: Partial<Project>) => {
        try {
            const updated = await invoke<Project>('project:update', { id, data });
            if (updated) {
                set(state => ({
                    projects: state.projects.map(p => p.id === id ? updated : p),
                    currentProject: state.currentProject?.id === id ? updated : state.currentProject
                }));
                return updated;
            }
            return null;
        } catch (error) {
            console.error('[ProjectStore] Failed to update project:', error);
            return null;
        }
    },

    // Delete a project
    deleteProject: async (id: string) => {
        try {
            await invoke<void>('project:delete', { id });
            set(state => ({
                projects: state.projects.filter(p => p.id !== id),
                currentProject: state.currentProject?.id === id ? null : state.currentProject
            }));
            return true;
        } catch (error) {
            console.error('[ProjectStore] Failed to delete project:', error);
            return false;
        }
    },

    // Get project by ID from cache
    getProjectById: (id: string) => {
        return get().projects.find(p => p.id === id);
    },

    // Invalidate cache (trigger refresh)
    invalidateCache: () => {
        get().fetchProjects();
    }
}));

// Selector hooks for optimized re-renders
export const useProjects = () => useProjectStore(state => state.projects);
export const useCurrentProject = () => useProjectStore(state => state.currentProject);
export const useProjectsLoading = () => useProjectStore(state => state.loading);


