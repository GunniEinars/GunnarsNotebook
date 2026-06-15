/**
 * Conversation Memory Module
 *
 * Manages conversation context and history for AI interactions.
 * Provides persistent storage and retrieval of conversation state across sessions.
 */

export interface ConversationMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
}

export interface ConversationContext {
  id: string;
  messages: ConversationMessage[];
  createdAt: number;
  lastUpdated: number;
  metadata?: Record<string, any>;
}

export interface ConversationStats {
  messageCount: number;
  totalTokens: number;
}

class ConversationMemory {
  private cache: Map<string, ConversationContext> = new Map();
  private readonly MAX_MESSAGES_PER_CONVERSATION = 50;
  private readonly STORAGE_KEY_PREFIX = 'conversation_';

  /**
   * Get or create a conversation context
   */
  async getOrCreate(id: string): Promise<ConversationContext> {
    if (this.cache.has(id)) {
      return this.cache.get(id)!;
    }

    try {
      // Try to load from storage
      const stored = await this.loadFromStorage(id);
      if (stored) {
        this.cache.set(id, stored);
        return stored;
      }
    } catch (error) {
      console.warn(`Failed to load conversation ${id} from storage:`, error);
    }

    // Create new conversation
    const context: ConversationContext = {
      id,
      messages: [],
      createdAt: Date.now(),
      lastUpdated: Date.now(),
    };

    this.cache.set(id, context);
    return context;
  }

  /**
   * Add a message to a conversation
   */
  async addMessage(
    id: string,
    role: 'user' | 'assistant' | 'system',
    content: string
  ): Promise<void> {
    const context = await this.getOrCreate(id);

    const message: ConversationMessage = {
      role,
      content,
      timestamp: Date.now(),
    };

    context.messages.push(message);
    context.lastUpdated = Date.now();

    // Limit message count
    if (context.messages.length > this.MAX_MESSAGES_PER_CONVERSATION) {
      context.messages = context.messages.slice(-this.MAX_MESSAGES_PER_CONVERSATION);
    }

    // Update cache
    this.cache.set(id, context);

    // Persist to storage
    try {
      await this.saveToStorage(context);
    } catch (error) {
      console.warn(`Failed to save conversation ${id} to storage:`, error);
    }
  }

  /**
   * Get messages for a conversation
   */
  async getMessages(id: string): Promise<ConversationMessage[]> {
    const context = await this.getOrCreate(id);
    return [...context.messages];
  }

  /**
   * Get conversation context as formatted string
   */
  async getContext(id: string): Promise<string> {
    const context = await this.getOrCreate(id);
    return context.messages.map((msg) => `${msg.role}: ${msg.content}`).join('\n');
  }

  /**
   * Export conversation data
   */
  async export(id: string): Promise<string | null> {
    try {
      const context = await this.getOrCreate(id);
      return JSON.stringify(context, null, 2);
    } catch (error) {
      console.error(`Failed to export conversation ${id}:`, error);
      return null;
    }
  }

  /**
   * Import conversation data
   */
  async import(id: string, data: string): Promise<boolean> {
    try {
      const parsed = JSON.parse(data) as ConversationContext;

      // Validate structure
      if (!parsed.id || !Array.isArray(parsed.messages)) {
        throw new Error('Invalid conversation data format');
      }

      parsed.lastUpdated = Date.now();
      this.cache.set(id, parsed);

      await this.saveToStorage(parsed);
      return true;
    } catch (error) {
      console.error(`Failed to import conversation ${id}:`, error);
      return false;
    }
  }

  /**
   * Clear a specific conversation
   */
  async clear(id: string): Promise<void> {
    this.cache.delete(id);

    try {
      localStorage.removeItem(this.getStorageKey(id));
    } catch (error) {
      console.warn(`Failed to delete conversation ${id} from storage:`, error);
    }
  }

  /**
   * Clear all conversations
   */
  async clearAll(): Promise<void> {
    this.cache.clear();

    try {
      // Collect and remove all stored conversation keys
      const keys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith(this.STORAGE_KEY_PREFIX)) keys.push(key);
      }
      keys.forEach((key) => localStorage.removeItem(key));
    } catch (error) {
      console.warn('Failed to clear all conversations from storage:', error);
    }
  }

  /**
   * Get conversation statistics
   */
  async getStats(id: string): Promise<ConversationStats | null> {
    try {
      const context = await this.getOrCreate(id);
      const messages = context.messages;

      if (messages.length === 0) {
        return null;
      }

      // Estimate tokens (rough approximation: 1 token per 4 characters)
      const totalTokens = messages.reduce((sum, msg) => sum + Math.ceil(msg.content.length / 4), 0);

      const stats: ConversationStats = {
        messageCount: messages.length,
        totalTokens,
      };

      return stats;
    } catch (error) {
      console.error(`Failed to get stats for conversation ${id}:`, error);
      return null;
    }
  }

  /**
   * Private method to load conversation from storage
   */
  private async loadFromStorage(id: string): Promise<ConversationContext | null> {
    try {
      const data = localStorage.getItem(this.getStorageKey(id));

      if (!data) return null;

      const parsed = JSON.parse(data) as ConversationContext;
      return parsed;
    } catch (error) {
      return null;
    }
  }

  /**
   * Private method to save conversation to storage
   */
  private async saveToStorage(context: ConversationContext): Promise<void> {
    const data = JSON.stringify(context);
    localStorage.setItem(this.getStorageKey(context.id), data);
  }

  /**
   * Get storage key for a conversation
   */
  private getStorageKey(id: string): string {
    return `${this.STORAGE_KEY_PREFIX}${id}`;
  }
}

// Export singleton instance
export const conversationMemory = new ConversationMemory();
