/**
 * Graceful Degradation & Retry Logic
 *
 * Provides retry strategies with exponential backoff, circuit breaking,
 * and error classification for AI service interactions.
 */

/**
 * Error types for targeted handling
 */
export enum AIErrorType {
  CONNECTION_TIMEOUT = 'CONNECTION_TIMEOUT',
  MODEL_NOT_FOUND = 'MODEL_NOT_FOUND',
  MODEL_LOADING = 'MODEL_LOADING',
  RATE_LIMITED = 'RATE_LIMITED',
  CONTEXT_OVERFLOW = 'CONTEXT_OVERFLOW',
  PARSE_ERROR = 'PARSE_ERROR',
  UNKNOWN = 'UNKNOWN'
}

/**
 * AI Error with metadata
 */
export class AIError extends Error {
  type: AIErrorType;
  recoverable: boolean;
  fallbackAttempted: boolean;
  timestamp: number;
  metadata?: Record<string, any>;

  constructor(
    message: string,
    type: AIErrorType,
    recoverable: boolean = true,
    fallbackAttempted: boolean = false,
    metadata?: Record<string, any>
  ) {
    super(message);
    this.name = 'AIError';
    this.type = type;
    this.recoverable = recoverable;
    this.fallbackAttempted = fallbackAttempted;
    this.timestamp = Date.now();
    this.metadata = metadata;
  }
}

/**
 * Retry configuration
 */
export interface RetryConfig {
  maxAttempts: number;
  initialDelay: number;
  maxDelay: number;
  backoffMultiplier: number;
  jitter: boolean;
  retryableErrors: AIErrorType[];
}

const DEFAULT_RETRY_CONFIG: RetryConfig = {
  maxAttempts: 3,
  initialDelay: 500,
  maxDelay: 10000,
  backoffMultiplier: 2,
  jitter: true,
  retryableErrors: [
    AIErrorType.CONNECTION_TIMEOUT,
    AIErrorType.MODEL_LOADING,
    AIErrorType.RATE_LIMITED,
    AIErrorType.UNKNOWN
  ]
};

/**
 * Handles retry logic, circuit breaking, and error tracking for AI operations.
 */
export class GracefulDegradationHandler {
  private retryConfig: RetryConfig;
  private serviceStatus: Map<string, 'healthy' | 'degraded' | 'down'> = new Map();
  private errorHistory: Map<string, AIError[]> = new Map();
  private circuitBreaker: Map<string, { failures: number; lastFailure: number }> = new Map();

  constructor(config?: Partial<RetryConfig>) {
    this.retryConfig = { ...DEFAULT_RETRY_CONFIG, ...config };
    this.serviceStatus.set('ollama', 'healthy');
  }

  classifyError(error: any): AIErrorType {
    const message = error.message?.toLowerCase() || '';
    const statusCode = error.statusCode || error.status;

    if (statusCode === 404 || message.includes('not found')) return AIErrorType.MODEL_NOT_FOUND;
    if (statusCode === 503 || message.includes('loading')) return AIErrorType.MODEL_LOADING;
    if (statusCode === 429 || message.includes('rate limit')) return AIErrorType.RATE_LIMITED;
    if (message.includes('timeout') || message.includes('econnreset')) return AIErrorType.CONNECTION_TIMEOUT;
    if (message.includes('context') || message.includes('token')) return AIErrorType.CONTEXT_OVERFLOW;
    if (message.includes('json') || message.includes('parse')) return AIErrorType.PARSE_ERROR;

    return AIErrorType.UNKNOWN;
  }

  isRetryable(errorType: AIErrorType): boolean {
    return this.retryConfig.retryableErrors.includes(errorType);
  }

  private calculateDelay(attempt: number): number {
    let delay = this.retryConfig.initialDelay *
      Math.pow(this.retryConfig.backoffMultiplier, attempt);
    delay = Math.min(delay, this.retryConfig.maxDelay);
    if (this.retryConfig.jitter) {
      delay = delay * (0.5 + Math.random() * 0.5);
    }
    return Math.round(delay);
  }

  async withRetry<T>(
    operation: () => Promise<T>,
    context?: { operationName?: string; errorHistoryKey?: string }
  ): Promise<T> {
    let lastError: AIError | null = null;
    const historyKey = context?.errorHistoryKey || 'default';

    for (let attempt = 0; attempt < this.retryConfig.maxAttempts; attempt++) {
      try {
        const result = await operation();
        if (attempt > 0) this.clearErrorHistory(historyKey);
        return result;
      } catch (error: any) {
        const aiError = error instanceof AIError
          ? error
          : new AIError(
            error.message || 'Unknown error',
            this.classifyError(error),
            this.isRetryable(this.classifyError(error)),
            false
          );

        lastError = aiError;
        this.recordError(historyKey, aiError);

        if (!aiError.recoverable || !this.isRetryable(aiError.type)) throw aiError;
        if (attempt >= this.retryConfig.maxAttempts - 1) throw aiError;

        const delay = this.calculateDelay(attempt);
        console.warn(`[GracefulDegradation] Retry ${attempt + 1}/${this.retryConfig.maxAttempts} in ${delay}ms`);
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }

    throw lastError;
  }

  // --- Circuit Breaker ---

  isCircuitOpen(service: string, model: string): boolean {
    const key = `${service}/${model}`;
    const state = this.circuitBreaker.get(key);
    if (!state) return false;
    if (Date.now() - state.lastFailure > 30000) {
      this.circuitBreaker.delete(key);
      return false;
    }
    return state.failures >= 5;
  }

  recordFailure(service: string, model: string): void {
    const key = `${service}/${model}`;
    const state = this.circuitBreaker.get(key) || { failures: 0, lastFailure: 0 };
    state.failures++;
    state.lastFailure = Date.now();
    this.circuitBreaker.set(key, state);
  }

  clearCircuitBreaker(service: string, model: string): void {
    this.circuitBreaker.delete(`${service}/${model}`);
  }

  // --- Error History ---

  private recordError(key: string, error: AIError): void {
    const history = this.errorHistory.get(key) || [];
    history.push(error);
    if (history.length > 10) history.shift();
    this.errorHistory.set(key, history);
  }

  private clearErrorHistory(key: string): void {
    this.errorHistory.delete(key);
  }

  getErrorHistory(key?: string): AIError[] {
    if (key) return this.errorHistory.get(key) || [];
    const allErrors: AIError[] = [];
    for (const errors of this.errorHistory.values()) allErrors.push(...errors);
    return allErrors;
  }

  // --- Service Status ---

  updateServiceStatus(service: string, status: 'healthy' | 'degraded' | 'down'): void {
    this.serviceStatus.set(service, status);
  }

  getServiceStatus(service?: string): Map<string, 'healthy' | 'degraded' | 'down'> | 'healthy' | 'degraded' | 'down' {
    if (service) return this.serviceStatus.get(service) || 'healthy';
    return this.serviceStatus;
  }

  getSystemHealth(): {
    overall: 'healthy' | 'degraded' | 'down';
    services: Record<string, 'healthy' | 'degraded' | 'down'>;
    recentErrors: number;
  } {
    let hasDegraded = false;
    let hasDown = false;
    const services: Record<string, 'healthy' | 'degraded' | 'down'> = {};

    for (const [service, status] of this.serviceStatus) {
      services[service] = status;
      if (status === 'degraded') hasDegraded = true;
      if (status === 'down') hasDown = true;
    }

    return {
      overall: hasDown ? 'down' : hasDegraded ? 'degraded' : 'healthy',
      services,
      recentErrors: this.getErrorHistory().length
    };
  }
}

// Singleton
export const degradationHandler = new GracefulDegradationHandler();

// Utility functions
export function createAIError(
  message: string,
  type: AIErrorType,
  recoverable: boolean = true,
  metadata?: Record<string, any>
): AIError {
  return new AIError(message, type, recoverable, false, metadata);
}

export function isRecoverable(error: AIError): boolean {
  return error.recoverable && degradationHandler.isRetryable(error.type);
}

export function getFallbackMessage(error: AIError): string {
  const messages: Record<AIErrorType, string> = {
    [AIErrorType.CONNECTION_TIMEOUT]: 'The AI service is taking too long to respond. Retrying...',
    [AIErrorType.MODEL_NOT_FOUND]: 'The requested AI model is not available.',
    [AIErrorType.MODEL_LOADING]: 'The AI model is still loading. Please wait...',
    [AIErrorType.RATE_LIMITED]: 'Too many requests. Please wait a moment...',
    [AIErrorType.CONTEXT_OVERFLOW]: 'The message is too long. Try shortening it...',
    [AIErrorType.PARSE_ERROR]: 'There was an issue processing the response. Retrying...',
    [AIErrorType.UNKNOWN]: 'An unexpected error occurred. Retrying...'
  };

  return messages[error.type] || 'An error occurred. Please try again.';
}



