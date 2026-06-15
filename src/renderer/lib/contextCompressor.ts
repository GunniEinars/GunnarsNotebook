/**
 * Context Compressor
 * 
 * Smart context management with multiple compression strategies:
 * - Sliding Window: Keep most recent messages
 * - Summarization: Compress old messages via LLM
 * - Hybrid: Combine strategies for best results
 * - Priority-based: Keep important messages
 */

import { tokenManager } from './tokenManager';
import { MODELS } from './models';

export type CompressionStrategy = 'sliding' | 'summarize' | 'hybrid' | 'priority';

export interface CompressionConfig {
  strategy: CompressionStrategy;
  maxTokens: number;
  preserveSystem: boolean;
  slidingWindowSize: number;
  summarizeThreshold: number; // Tokens before triggering summarization
  minSummaryTokens: number;
  preserveRoles: string[];
  priorityMessages: Array<{ pattern: RegExp; priority: number }>;
}

export interface CompressedContext {
  compressed: boolean;
  originalTokens: number;
  compressedTokens: number;
  reductionPercent: number;
  strategy: CompressionStrategy;
  messages: Array<{ role: string; content: string; type: 'original' | 'summary' }>;
  summary?: string;
}

export interface Message {
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp?: number;
  priority?: number;
  metadata?: Record<string, any>;
}

const DEFAULT_CONFIG: CompressionConfig = {
  strategy: 'hybrid',
  maxTokens: 12000,
  preserveSystem: true,
  slidingWindowSize: 20,
  summarizeThreshold: 6000,
  minSummaryTokens: 500,
  preserveRoles: ['system'],
  priorityMessages: [
    { pattern: /important|critical|remember/i, priority: 100 },
    { pattern: /my name is|i am/i, priority: 80 },
    { pattern: /task|project|deadline/i, priority: 60 },
    { pattern: /context:|note:/i, priority: 70 },
  ],
};

export class ContextCompressor {
  private config: CompressionConfig;
  private compressionHistory: Map<string, string> = new Map(); // message hash -> summary
  private compressionRatios: number[] = []; // track actual reduction percentages

  constructor(config?: Partial<CompressionConfig>) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * Compress conversation context to fit within token limit
   */
  async compress(
    messages: Message[],
    modelId: string = MODELS.chat
  ): Promise<CompressedContext> {
    if (messages.length === 0) {
      return {
        compressed: false,
        originalTokens: 0,
        compressedTokens: 0,
        reductionPercent: 0,
        strategy: 'sliding',
        messages: [],
      };
    }

    // Calculate current token count
    const originalTokens = tokenManager.estimateConversationTokens(messages);
    
    // Check if compression is needed
    if (originalTokens <= this.config.maxTokens) {
      return {
        compressed: false,
        originalTokens,
        compressedTokens: originalTokens,
        reductionPercent: 0,
        strategy: 'sliding',
        messages: messages.map(m => ({ role: m.role, content: m.content, type: 'original' as const })),
      };
    }

    // Apply appropriate strategy
    let result: CompressedContext;
    
    switch (this.config.strategy) {
      case 'sliding':
        result = this.applySlidingWindow(messages, originalTokens);
        break;
      case 'summarize':
        result = await this.applySummarization(messages, modelId);
        break;
      case 'priority':
        result = this.applyPriorityRetention(messages);
        break;
      case 'hybrid':
      default:
        result = await this.applyHybridStrategy(messages, originalTokens, modelId);
        break;
    }

    return result;
  }

  /**
   * Strategy 1: Sliding Window
   * Keep most recent messages, remove oldest
   */
  private applySlidingWindow(messages: Message[], originalTokens: number): CompressedContext {
    const result: CompressedContext = {
      compressed: true,
      originalTokens,
      compressedTokens: 0,
      reductionPercent: 0,
      strategy: 'sliding',
      messages: [],
    };

    // Start from the end (most recent)
    const recentMessages: Message[] = [];
    let tokenCount = 0;

    // First, add system message if present and preserved
    const systemMsg = messages.find(m => m.role === 'system');
    if (this.config.preserveSystem && systemMsg) {
      recentMessages.push(systemMsg);
      tokenCount += tokenManager.estimateTokens(systemMsg.content);
    }

    // Add recent messages from the end
    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i];
      const msgTokens = tokenManager.estimateTokens(msg.content) + 5; // +5 for role tokens

      if (tokenCount + msgTokens > this.config.maxTokens) {
        break;
      }

      // Don't duplicate if it's the system message we already added
      if (msg.role === 'system' && this.config.preserveSystem) continue;

      recentMessages.unshift(msg);
      tokenCount += msgTokens;
    }

    result.compressedTokens = tokenCount;
    result.reductionPercent = Math.round((1 - tokenCount / originalTokens) * 100);
    result.messages = recentMessages.map(m => ({ role: m.role, content: m.content, type: 'original' as const }));

    return result;
  }

  /**
   * Strategy 2: Summarization
   * Summarize older messages and keep recent ones
   */
  private async applySummarization(messages: Message[], _modelId: string): Promise<CompressedContext> {
    const originalTokens = tokenManager.estimateConversationTokens(messages);
    const systemMsg = messages.find(m => m.role === 'system');
    const otherMessages = messages.filter(m => m.role !== 'system');

    const result: CompressedContext = {
      compressed: true,
      originalTokens,
      compressedTokens: 0,
      reductionPercent: 0,
      strategy: 'summarize',
      messages: [],
      summary: '',
    };

    // Build summary of old messages
    let summaryContent = 'Previous conversation summary:\\n\\n';
    const summaries: string[] = [];

    // Group messages into chunks
    const chunkSize = 10;
    for (let i = 0; i < otherMessages.length; i += chunkSize) {
      const chunk = otherMessages.slice(i, i + chunkSize);
      
      // Check if we've already summarized this chunk
      const chunkHash = this.hashMessages(chunk);
      const existingSummary = this.compressionHistory.get(chunkHash);
      
      if (existingSummary) {
        summaries.push(existingSummary);
      } else {
        // Create summary (in real implementation, call LLM)
        const originalContent = chunk.map(m => m.content).join('');
        const summary = await this.createSummary(chunk);
        // Track compression ratio
        if (originalContent.length > 0) {
          const reduction = Math.max(0, (1 - summary.length / originalContent.length) * 100);
          this.compressionRatios.push(reduction);
        }
        this.compressionHistory.set(chunkHash, summary);
        summaries.push(summary);
      }
    }

    result.summary = summaries.join('\\n\\n');
    summaryContent += result.summary;

    // Keep system message
    if (this.config.preserveSystem && systemMsg) {
      result.messages.push({ role: systemMsg.role, content: systemMsg.content, type: 'original' });
    }

    // Add summary
    result.messages.push({ role: 'system', content: summaryContent, type: 'summary' });

    // Add recent messages (last 5)
    const recent = otherMessages.slice(-5);
    result.messages.push(...recent.map(m => ({ role: m.role, content: m.content, type: 'original' as const })));

    result.compressedTokens = tokenManager.estimateConversationTokens(
      result.messages.map(m => ({ role: m.role, content: m.content }))
    );
    result.reductionPercent = Math.round((1 - result.compressedTokens / originalTokens) * 100);

    return result;
  }

  /**
   * Strategy 3: Priority Retention
   * Keep important messages, remove less important ones
   */
  private applyPriorityRetention(messages: Message[]): CompressedContext {
    const originalTokens = tokenManager.estimateConversationTokens(messages);
    const systemMsg = messages.find(m => m.role === 'system');
    const otherMessages = messages.filter(m => m.role !== 'system');

    const result: CompressedContext = {
      compressed: true,
      originalTokens,
      compressedTokens: 0,
      reductionPercent: 0,
      strategy: 'priority',
      messages: [],
    };

    // Assign priorities to messages
    const prioritized = otherMessages.map(msg => {
      let priority = 10; // Base priority

      // Check patterns
      for (const { pattern, priority: p } of this.config.priorityMessages) {
        if (pattern.test(msg.content)) {
          priority = Math.max(priority, p);
        }
      }

      // Recent messages get higher priority
      const recentIndex = otherMessages.length - otherMessages.indexOf(msg);
      priority += Math.min(recentIndex * 2, 20);

      return { ...msg, priority };
    });

    // Sort by priority (highest first)
    prioritized.sort((a, b) => b.priority - a.priority);

    // Build context with priority messages
    const selected: Message[] = [];
    let tokenCount = 0;

    if (this.config.preserveSystem && systemMsg) {
      selected.push(systemMsg);
      tokenCount += tokenManager.estimateTokens(systemMsg.content);
    }

    for (const msg of prioritized) {
      const msgTokens = tokenManager.estimateTokens(msg.content) + 5;
      
      if (tokenCount + msgTokens > this.config.maxTokens) {
        break;
      }

      selected.push(msg);
      tokenCount += msgTokens;
    }

    // Re-sort by original order (as much as possible)
    selected.sort((a, b) => {
      const idxA = otherMessages.indexOf(a as Message);
      const idxB = otherMessages.indexOf(b as Message);
      return idxA - idxB;
    });

    result.messages = selected.map(m => ({ role: m.role, content: m.content, type: 'original' as const }));
    result.compressedTokens = tokenCount;
    result.reductionPercent = Math.round((1 - tokenCount / originalTokens) * 100);

    return result;
  }

  /**
   * Strategy 4: Hybrid (Best of All)
   * Combine sliding window + summarization based on context
   */
  private async applyHybridStrategy(
    messages: Message[],
    originalTokens: number,
    modelId: string
  ): Promise<CompressedContext> {
    // If context is moderately over limit, use sliding window
    if (originalTokens < this.config.summarizeThreshold) {
      return this.applySlidingWindow(messages, originalTokens);
    }

    // If context is significantly over limit, use summarization for old messages
    const recentCount = Math.floor(this.config.slidingWindowSize / 2);
    const recentMessages = messages.slice(-recentCount);
    const oldMessages = messages.slice(0, -recentCount);

    // Summarize old messages
    const summarizedOld = await this.applySummarization(oldMessages, modelId);

    // Combine with recent messages
    const combined: Message[] = [];
    
    // Add summarized context
    if (summarizedOld.summary) {
      combined.push({ role: 'system', content: summarizedOld.summary });
    }

    // Add recent messages
    combined.push(...recentMessages);

    const compressedTokens = tokenManager.estimateConversationTokens(combined);

    return {
      compressed: true,
      originalTokens,
      compressedTokens,
      reductionPercent: Math.round((1 - compressedTokens / originalTokens) * 100),
      strategy: 'hybrid',
      messages: combined.map(m => ({ role: m.role, content: m.content, type: 'original' as const })),
      summary: summarizedOld.summary,
    };
  }

  /**
   * Create summary of a message chunk (uses LLM in real implementation)
   */
  private async createSummary(messages: Message[]): Promise<string> {
    const conversation = messages.map(m => `${m.role}: ${m.content}`).join('\n');
    const tokens = tokenManager.estimateTokens(conversation);

    // Try LLM summarization for meaningful compression
    try {
      const { ollamaService } = await import('./ollamaService');
      const result = await ollamaService.executeChatRequest(
        `Summarize this conversation concisely, preserving key facts, decisions, and action items:\n${conversation}`,
        'You are a concise summarizer. Output only the summary, no preamble. Keep under 200 words.',
        undefined,
        MODELS.foreground
      );
      if (result?.content && result.content.trim().length > 20) {
        return result.content.trim();
      }
    } catch (e) {
      console.warn('[ContextCompressor] LLM summarization failed, using extractive fallback:', e);
    }

    // Fallback: simple extractive summary
    const firstUserMsg = messages.find(m => m.role === 'user');
    const lastUserMsg = messages.slice().reverse().find(m => m.role === 'user');

    return `[${messages.length} messages, ~${tokens} tokens] User discussed ${firstUserMsg?.content.slice(0, 50)}... to ${lastUserMsg?.content.slice(0, 50)}...`;
  }

  /**
   * Hash messages for caching
   */
  private hashMessages(messages: Message[]): string {
    const content = messages.map(m => `${m.role}:${m.content}`).join('|');
    let hash = 0;
    for (let i = 0; i < content.length; i++) {
      const char = content.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash;
    }
    return String(hash);
  }

  /**
   * Configure compression settings
   */
  configure(config: Partial<CompressionConfig>): void {
    this.config = { ...this.config, ...config };
  }

  /**
   * Get current configuration
   */
  getConfig(): CompressionConfig {
    return { ...this.config };
  }

  /**
   * Get compression statistics
   */
  getStats(): { totalCompressions: number; cacheSize: number; avgReduction: number } {
    return {
      totalCompressions: this.compressionHistory.size,
      cacheSize: this.compressionHistory.size,
      avgReduction: this.compressionRatios.length > 0
        ? this.compressionRatios.reduce((sum, r) => sum + r, 0) / this.compressionRatios.length
        : 0,
    };
  }

  /**
   * Clear compression cache
   */
  clearCache(): void {
    this.compressionHistory.clear();
    this.compressionRatios = [];
  }

  /**
   * Preview compression result without modifying
   */
  previewCompression(messages: Message[], _modelId: string = MODELS.chat): {
    needed: boolean;
    originalTokens: number;
    estimatedCompressed: number;
    recommendedStrategy: CompressionStrategy;
  } {
    const originalTokens = tokenManager.estimateConversationTokens(messages);
    
    if (originalTokens <= this.config.maxTokens) {
      return {
        needed: false,
        originalTokens,
        estimatedCompressed: originalTokens,
        recommendedStrategy: 'sliding',
      };
    }

    let recommended: CompressionStrategy;
    if (originalTokens < this.config.summarizeThreshold) {
      recommended = 'sliding';
    } else if (originalTokens > this.config.maxTokens * 2) {
      recommended = 'hybrid';
    } else {
      recommended = 'priority';
    }

    // Estimate compressed size (rough approximation)
    const reductionFactor = recommended === 'sliding' ? 0.5 : 
                            recommended === 'priority' ? 0.4 : 0.35;

    return {
      needed: true,
      originalTokens,
      estimatedCompressed: Math.round(originalTokens * reductionFactor),
      recommendedStrategy: recommended,
    };
  }
}

// Export singleton
export const contextCompressor = new ContextCompressor();

// Utility functions
export function createPriorityMessage(pattern: RegExp, priority: number): { pattern: RegExp; priority: number } {
  return { pattern, priority };
}

export function estimateContextReduction(messages: Message[], targetTokens: number): number {
  const current = tokenManager.estimateConversationTokens(messages);
  if (current <= targetTokens) return 0;
  return Math.round((1 - targetTokens / current) * 100);
}



