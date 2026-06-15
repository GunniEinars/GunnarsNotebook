/**
 * User Preferences Service - Learns and stores user preferences
 * 
 * Tracks:
 * - Communication style (formal/casual)
 * - Preferred project views
 * - Common tasks
 * - Notification preferences
 * 
 * Uses localStorage for persistence.
 */

import { tauriAdapter } from './tauriAdapter';

export interface UserPreferences {
  // Communication style
  communicationStyle: 'formal' | 'casual' | 'mixed';
  
  // Preferred views
  defaultProjectView: 'kanban' | 'list' | 'gantt' | 'calendar';
  dashboardLayout: string[];
  
  // Common tasks (for quick actions)
  frequentTasks: string[]; // Task titles user creates often
  
  // Notification preferences
  notifyOnTaskDue: boolean;
  notifyOnScheduleRisk: boolean;
  notifyOnBudgetRisk: boolean;
  notifyOnRFI: boolean;
  
  // AI behavior
  aiVerbosity: 'brief' | 'normal' | 'detailed';
  autoGenerateInsights: boolean;
  
  // Last updated
  lastUpdated: number;
}

const DEFAULT_PREFERENCES: UserPreferences = {
  communicationStyle: 'mixed',
  defaultProjectView: 'kanban',
  dashboardLayout: ['tasks', 'calendar', 'risks', 'budget'],
  frequentTasks: [],
  notifyOnTaskDue: true,
  notifyOnScheduleRisk: true,
  notifyOnBudgetRisk: true,
  notifyOnRFI: true,
  aiVerbosity: 'normal',
  autoGenerateInsights: true,
  lastUpdated: Date.now(),
};

class UserPreferencesService {
  private preferences: UserPreferences = { ...DEFAULT_PREFERENCES };
  private loaded = false;

  async load(): Promise<UserPreferences> {
    if (this.loaded) return this.preferences;
    
    try {
      const isTauri = typeof (window as any).__TAURI__ !== 'undefined';
      
      if (isTauri) {
        const stored = await tauriAdapter.invoke('user_preferences_get', {}) as UserPreferences | null;
        if (stored) {
          this.preferences = { ...DEFAULT_PREFERENCES, ...stored };
        }
      } else {
        // Browser fallback
        const stored = localStorage.getItem('user_preferences');
        if (stored) {
          this.preferences = { ...DEFAULT_PREFERENCES, ...JSON.parse(stored) };
        }
      }
    } catch (error) {
      console.warn('[UserPreferences] Failed to load, using defaults:', error);
    }
    
    this.loaded = true;
    console.log('[UserPreferences] Loaded:', this.preferences);
    return this.preferences;
  }

  async save(): Promise<void> {
    this.preferences.lastUpdated = Date.now();
    
    try {
      const isTauri = typeof (window as any).__TAURI__ !== 'undefined';
      
      if (isTauri) {
        await tauriAdapter.invoke('user_preferences_save', { 
          preferences: this.preferences 
        });
      } else {
        localStorage.setItem('user_preferences', JSON.stringify(this.preferences));
      }
      
      console.log('[UserPreferences] Saved');
    } catch (error) {
      console.warn('[UserPreferences] Failed to save:', error);
    }
  }

  get(): UserPreferences {
    return { ...this.preferences };
  }

  async update(partial: Partial<UserPreferences>): Promise<void> {
    this.preferences = { ...this.preferences, ...partial };
    await this.save();
  }

  /**
   * Learn from user behavior - record a frequent task
   */
  async learnFrequentTask(taskTitle: string): Promise<void> {
    const normalized = taskTitle.toLowerCase().trim();
    const frequent = this.preferences.frequentTasks;
    
    // Add to front if not already there
    if (!frequent.includes(normalized)) {
      // Keep only last 20
      const updated = [normalized, ...frequent.filter(t => t !== normalized)].slice(0, 20);
      await this.update({ frequentTasks: updated });
    }
  }

  /**
   * Detect communication style from message content
   */
  async detectStyle(userMessage: string): Promise<void> {
    const hasFormal = /(please|kindly|would you|could you)/i.test(userMessage);
    const hasCasual = /(wanna|gotta|lemme|kinda|ya)/i.test(userMessage);
    
    let newStyle: 'formal' | 'casual' | 'mixed' = 'mixed';
    
    if (hasCasual && !hasFormal) {
      newStyle = 'casual';
    } else if (hasFormal && !hasCasual) {
      newStyle = 'formal';
    }
    
    if (newStyle !== this.preferences.communicationStyle) {
      await this.update({ communicationStyle: newStyle });
    }
  }

  /**
   * Get AI prompt suffix based on preferences
   */
  getAiStylePrompt(): string {
    const style = this.preferences.communicationStyle;
    const verbosity = this.preferences.aiVerbosity;
    
    let prompt = '';
    
    // Style
    if (style === 'formal') {
      prompt += 'Use formal, professional language. ';
    } else if (style === 'casual') {
      prompt += 'Use casual, friendly language. ';
    }
    
    // Verbosity
    if (verbosity === 'brief') {
      prompt += 'Keep responses concise and to the point.';
    } else if (verbosity === 'detailed') {
      prompt += 'Provide detailed explanations and context.';
    }
    
    return prompt;
  }
}

export const userPreferences = new UserPreferencesService();



