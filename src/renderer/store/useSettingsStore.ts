/**
 * Settings Store - Zustand state management for app settings
 * 
 * Persists and manages application settings including:
 * - Theme (light/dark/system)
 * - AI provider configuration
 * - Date/time formats
 * - Backup settings
 */

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { AppSettings, AIProvider } from '@/shared/types';

interface SettingsState extends AppSettings {
    // Actions
    setTheme: (theme: 'light' | 'dark' | 'system') => void;
    setAIProvider: (provider: AIProvider) => void;
    setAnthropicApiKey: (key: string | null) => void;
    setOpenAIApiKey: (key: string | null) => void;
    setAutoSave: (enabled: boolean, interval?: number) => void;
    setDefaultProjectType: (type: AppSettings['defaultProjectType']) => void;
    setDateFormat: (format: string) => void;
    setTimeFormat: (format: '12h' | '24h') => void;
    setLanguage: (language: string) => void;
    setBackupSettings: (enabled: boolean, frequency?: 'daily' | 'weekly' | 'monthly', location?: string) => void;
    setOllamaEnabled: (enabled: boolean) => void;
    setStrictLocalMode: (enabled: boolean) => void;
    resetSettings: () => void;
}

const defaultSettings: AppSettings = {
    theme: 'dark',
    aiProvider: 'ollama',
    anthropicApiKey: null,
    openaiApiKey: null,
    autoSave: true,
    autoSaveInterval: 5,
    defaultProjectType: 'construction',
    dateFormat: 'MM/dd/yyyy',
    timeFormat: '24h',
    language: 'auto',
    backupEnabled: false,
    backupFrequency: 'daily',
    backupLocation: null,
    ollamaEnabled: true,
    strictLocalMode: true,
};

export const useSettingsStore = create<SettingsState>()(
    persist(
        (set) => ({
            ...defaultSettings,

            setTheme: (theme) => set({ theme }),

            setAIProvider: (provider) => set({ aiProvider: provider }),

            setAnthropicApiKey: (key) => set({ anthropicApiKey: key }),

            setOpenAIApiKey: (key) => set({ openaiApiKey: key }),

            setAutoSave: (enabled, interval = 5) => set({
                autoSave: enabled,
                autoSaveInterval: interval
            }),

            setDefaultProjectType: (type) => set({ defaultProjectType: type }),

            setDateFormat: (format) => set({ dateFormat: format }),

            setTimeFormat: (format) => set({ timeFormat: format }),

            setLanguage: (language) => set({ language }),

            setBackupSettings: (enabled, frequency = 'daily', location?: string) => set({
                backupEnabled: enabled,
                backupFrequency: frequency,
                backupLocation: location ?? undefined,
            }),

            setOllamaEnabled: (enabled) => set({ ollamaEnabled: enabled }),

            setStrictLocalMode: (enabled) => set({ strictLocalMode: enabled }),

            resetSettings: () => set(defaultSettings),
        }),
        {
            name: 'gunnars-notebook-settings',
            version: 1,
            migrate: (persisted: any, version: number) => {
                if (version === 0) {
                    // Migration from v0: ensure all new fields have defaults
                    return {
                        ...defaultSettings,
                        ...persisted,
                    };
                }
                return persisted;
            },
        }
    )
);

// Selector hooks
export const useTheme = () => useSettingsStore(state => state.theme);
export const useAIProvider = () => useSettingsStore(state => state.aiProvider);
export const useAutoSave = () => useSettingsStore(state => ({
    enabled: state.autoSave,
    interval: state.autoSaveInterval
}));


