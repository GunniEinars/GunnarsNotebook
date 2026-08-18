/**
 * Token Manager
 *
 * Accurate token counting and context window management for AI models.
 * Supports multiple tokenization strategies and model-specific limits.
 */

export interface TokenStats {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCost: number;
}

export interface TokenLimit {
  model: string;
  maxContext: number;
  maxOutput: number;
  effectiveContext: number;
}

export interface TokenUsage {
  current: number;
  limit: number;
  percentage: number;
  remaining: number;
}

// Tokenization estimates (approximate, per model family)
const TOKEN_RATIOS: Record<string, number> = {
  // English text: ~4 characters per token on average
  default: 4,
  // Code: more tokens due to special characters
  code: 3.5,
  // Mathematical content
  math: 4.5,
  // Chinese/Japanese: ~1.5-2 characters per token
  cjk: 1.5,
};

// Model-specific context windows (in tokens)
const MODEL_CONTEXT_LIMITS: Record<string, number> = {
  // Current unified model (foreground — always resident). Fixed 16384 window
  // (MODELS.DEFAULT_NUM_CTX) — the app never reallocates the KV cache mid-session.
  'qwen3.5:4b': 16384,
  // Legacy ids (previous main models) — kept so stale persisted state still resolves.
  'qwen3:4b-instruct-2507-q4_K_M': 16384,
  'qwen3:4b': 16384,
  // Vision ingest model
  'qwen3-vl:4b-instruct': 8192,
  'nomic-embed-text:latest': 8192,
  'nomic-embed-text': 8192,
  'qwen3-vl:4b': 8192,
  // Legacy models (for backwards compatibility)
  'llama3.2:3b': 8192,
  'llama3.1:8b': 32768,
  'llama3.1:70b': 131072,
  'llava:latest': 4096,
  'deepseek-ocr:latest': 8192,
};

const MODEL_OUTPUT_LIMITS: Record<string, number> = {
  // Current unified model (foreground — always resident)
  'qwen3.5:4b': 2048,
  // Legacy ids
  'qwen3:4b-instruct-2507-q4_K_M': 2048,
  'qwen3:4b': 2048,
  // Vision ingest model
  'qwen3-vl:4b-instruct': 2048,
  'nomic-embed-text:latest': 512,
  'qwen3-vl:4b': 2048,
  'nomic-embed-text': 512,
  // Legacy models (for backwards compatibility)
  'llama3.2:3b': 2048,
  'llama3.1:8b': 4096,
  'llama3.1:70b': 8192,
  'llava:latest': 2048,
  'deepseek-ocr:latest': 4096,
};

export class TokenManager {
  private contextLimits: Map<string, number> = new Map(Object.entries(MODEL_CONTEXT_LIMITS));
  private outputLimits: Map<string, number> = new Map(Object.entries(MODEL_OUTPUT_LIMITS));
  private usageHistory: TokenStats[] = [];
  private maxHistorySize = 100;

  constructor() {
    this.init();
  }

  private init(): void {
    // Load any saved limits from localStorage
    try {
      const saved = localStorage.getItem('token_limits');
      if (saved) {
        const limits = JSON.parse(saved);
        Object.entries(limits).forEach(([model, limit]) => {
          this.contextLimits.set(model, limit as number);
        });
      }
    } catch {
      console.warn('[TokenManager] Could not load saved limits');
    }
  }

  /**
   * Estimate token count for text (approximate)
   */
  estimateTokens(text: string, contentType: keyof typeof TOKEN_RATIOS = 'default'): number {
    if (!text) return 0;

    // Count actual tokens using character averaging
    const avgCharsPerToken = TOKEN_RATIOS[contentType];

    // More accurate: count both words and characters
    const charCount = text.length;

    // Estimate: words + (remaining chars / avg_chars_per_token)
    const tokenEstimate = Math.ceil(charCount / avgCharsPerToken);

    // Also add overhead for special tokens (system prompt, etc.)
    const overhead = this.countSpecialTokens(text);

    return tokenEstimate + overhead;
  }

  /**
   * Count special tokens that models add
   */
  private countSpecialTokens(text: string): number {
    // Rough estimate: ~3 tokens per message for role, formatting, etc.
    // System messages typically have 10-20 tokens overhead
    const isSystemMessage =
      text.toLowerCase().includes('system:') || text.toLowerCase().includes('system message');

    return isSystemMessage ? 15 : 5;
  }

  /**
   * Estimate tokens for a conversation
   */
  estimateConversationTokens(messages: Array<{ role: string; content: string }>): number {
    let total = 0;

    for (const msg of messages) {
      // Add role token
      total += 5;
      // Add content tokens
      total += this.estimateTokens(msg.content);
    }

    // Add final token for end of sequence
    total += 1;

    return total;
  }

  /**
   * Get token limits for a model
   */
  getTokenLimit(modelId: string): TokenLimit {
    const contextLimit = this.contextLimits.get(modelId) || 4096;
    const outputLimit = this.outputLimits.get(modelId) || 2048;

    // Effective context is typically slightly less than limit
    // Leave room for output tokens
    const effectiveContext = Math.min(contextLimit, contextLimit - outputLimit);

    return {
      model: modelId,
      maxContext: contextLimit,
      maxOutput: outputLimit,
      effectiveContext,
    };
  }

  /**
   * Check if tokens fit within limit
   */
  checkLimit(modelId: string, promptTokens: number, reservedOutput: number = 512): TokenUsage {
    const limit = this.getTokenLimit(modelId);
    const total = promptTokens + reservedOutput;
    const percentage = (total / limit.maxContext) * 100;

    return {
      current: total,
      limit: limit.maxContext,
      percentage: Math.min(100, percentage),
      remaining: limit.maxContext - total,
    };
  }

  /**
   * Get remaining tokens for output
   */
  getRemainingOutputTokens(modelId: string, promptTokens: number): number {
    const limit = this.getTokenLimit(modelId);
    const available = limit.maxContext - promptTokens;
    return Math.min(available, limit.maxOutput);
  }

  /**
   * Record token usage for statistics
   */
  recordUsage(stats: TokenStats): void {
    this.usageHistory.push(stats);

    // Keep history bounded
    if (this.usageHistory.length > this.maxHistorySize) {
      this.usageHistory.shift();
    }
  }

  /**
   * Get token statistics
   */
  getStats(): TokenStats {
    if (this.usageHistory.length === 0) {
      return { promptTokens: 0, completionTokens: 0, totalTokens: 0, estimatedCost: 0 };
    }

    const total = this.usageHistory.reduce(
      (acc, stats) => ({
        promptTokens: acc.promptTokens + stats.promptTokens,
        completionTokens: acc.completionTokens + stats.completionTokens,
        totalTokens: acc.totalTokens + stats.totalTokens,
        estimatedCost: acc.estimatedCost + stats.estimatedCost,
      }),
      { promptTokens: 0, completionTokens: 0, totalTokens: 0, estimatedCost: 0 }
    );

    return total;
  }

  /**
   * Get average tokens per request
   */
  getAverageTokens(): { prompt: number; completion: number; total: number } {
    if (this.usageHistory.length === 0) {
      return { prompt: 0, completion: 0, total: 0 };
    }

    const count = this.usageHistory.length;
    const stats = this.getStats();

    return {
      prompt: Math.round(stats.promptTokens / count),
      completion: Math.round(stats.completionTokens / count),
      total: Math.round(stats.totalTokens / count),
    };
  }

  /**
   * Calculate cost estimate (for cloud models)
   */
  estimateCost(modelId: string, promptTokens: number, completionTokens: number): number {
    // Pricing per million tokens (example rates)
    const pricing: Record<string, { input: number; output: number }> = {
      'gemini-1.5-pro': { input: 7.5, output: 22.5 }, // $7.50/$22.50 per million
      'gpt-4': { input: 30, output: 60 },
      'gpt-4-turbo': { input: 10, output: 30 },
    };

    const rates = pricing[modelId];
    if (!rates) return 0; // Local models cost nothing

    const inputCost = (promptTokens / 1_000_000) * rates.input;
    const outputCost = (completionTokens / 1_000_000) * rates.output;

    return inputCost + outputCost;
  }

  /**
   * Format tokens for display
   */
  formatTokens(tokens: number): string {
    if (tokens >= 1000000) {
      return `${(tokens / 1000000).toFixed(1)}M`;
    }
    if (tokens >= 1000) {
      return `${(tokens / 1000).toFixed(1)}K`;
    }
    return String(tokens);
  }

  /**
   * Get usage visualization data
   */
  getUsageVisualization(
    modelId: string,
    currentTokens: number
  ): { used: number; remaining: number; percentage: number } {
    const limit = this.getTokenLimit(modelId);
    const percentage = Math.min(100, (currentTokens / limit.maxContext) * 100);

    return {
      used: currentTokens,
      remaining: limit.maxContext - currentTokens,
      percentage,
    };
  }

  /**
   * Update context limit for a model
   */
  setContextLimit(modelId: string, limit: number): void {
    this.contextLimits.set(modelId, limit);
    this.saveLimits();
  }

  /**
   * Save limits to localStorage
   */
  private saveLimits(): void {
    try {
      const limits: Record<string, number> = {};
      this.contextLimits.forEach((v, k) => (limits[k] = v));
      localStorage.setItem('token_limits', JSON.stringify(limits));
    } catch {
      console.warn('[TokenManager] Could not save limits');
    }
  }

  /**
   * Create smart truncation plan
   */
  createTruncationPlan(
    messages: Array<{ role: string; content: string; priority: number }>,
    maxTokens: number,
    preserveRoles: string[] = ['system']
  ): {
    keep: Array<{ role: string; content: string }>;
    remove: Array<{ role: string; content: string }>;
  } {
    // Sort messages by priority (high priority = keep)
    const sorted = [...messages].sort((a, b) => b.priority - a.priority);

    // First pass: always keep system/important messages
    const keep: Array<{ role: string; content: string }> = [];
    const remove: Array<{ role: string; content: string }> = [];

    for (const msg of sorted) {
      if (preserveRoles.includes(msg.role) || msg.priority >= 100) {
        keep.push({ role: msg.role, content: msg.content });
      } else {
        // Estimate tokens and add if we have room
        const tokens = this.estimateTokens(msg.content);
        const currentTotal = this.estimateConversationTokens(keep);

        if (currentTotal + tokens <= maxTokens) {
          keep.push({ role: msg.role, content: msg.content });
        } else {
          remove.push({ role: msg.role, content: msg.content });
        }
      }
    }

    return { keep, remove };
  }
}

// Export singleton
export const tokenManager = new TokenManager();

// Utility functions
export function countTokens(text: string): number {
  return tokenManager.estimateTokens(text);
}

export function withinLimit(modelId: string, tokens: number): boolean {
  const limit = tokenManager.getTokenLimit(modelId);
  return tokens <= limit.maxContext;
}
