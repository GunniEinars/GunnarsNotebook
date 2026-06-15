/**
 * Agent Pool - Manages multiple AI agents with single-brain architecture
 *
 * UNIFIED MODEL: qwen3:4b-instruct-2507-q4_K_M
 * - Single model handles all agent tasks
 * - Fixed num_ctx=8192, keep_alive=-1
 * - No model switching, no tier distinctions
 *
 * CPU Optimizations:
 * - Uses scheduler for priority queuing and event coalescing
 * - Token budgets prevent runaway generation
 * - Request queue serializes all Ollama calls
 */

import { eventBus, AppEvent, AppEventType } from './eventBus';
import { AgentContext } from './agentContext';
import { ollamaService } from './ollamaService';
import { agentScheduler, Priority as SchedulePriority } from './agentScheduler';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import { MODELS } from './models';

// ============================================================================
// Types
// ============================================================================

/**
 * Model options for agents.
 * All background agents use the single main model (qwen3:4b-instruct-2507-q4_K_M).
 * Legacy aliases resolve to the main model automatically in callModel().
 */
export type AgentModel =
  | 'qwen3:4b-instruct-2507-q4_K_M' // foreground model (all agents)
  | 'qwen3-vl:4b-instruct' // vision model for image analysis
  | 'unified'
  | 'default';

/**
 * Priority levels for agent results
 */
export type Priority = 'low' | 'medium' | 'high' | 'critical';

/**
 * Types of results agents can produce
 */
export type ResultType = 'insight' | 'suggestion' | 'warning' | 'action' | 'info';

/**
 * Configuration for an agent
 */
export interface AgentConfig {
  /** Unique identifier for the agent */
  id: string;
  /** Human-readable name */
  name: string;
  /** Description of what the agent does */
  description: string;
  /** Which model to use (fast or smart) */
  model: AgentModel;
  /** Events this agent should respond to */
  triggers: AppEventType[];
  /** Default priority for this agent's results */
  priority: Priority;
  /** Milliseconds to wait before processing (debounce) */
  debounce?: number;
  /** Maximum concurrent executions */
  maxConcurrent?: number;
  /** Whether this agent is enabled */
  enabled: boolean;
}

/**
 * Result produced by an agent
 */
export interface AgentResult {
  /** ID of the agent that produced this result */
  agentId: string;
  /** Type of result */
  type: ResultType;
  /** Short title for display */
  title: string;
  /** Detailed message */
  message: string;
  /** Priority level */
  priority: Priority;
  /** Optional actions the user can take */
  actions?: AgentAction[];
  /** Additional data payload */
  data?: Record<string, any>;
  /** When this result was produced */
  timestamp: number;
  /** Project this result relates to */
  projectId?: string;
  /** Whether this result has been read/dismissed */
  read: boolean;
}

/**
 * Action that can be taken on a result
 */
export interface AgentAction {
  /** Label for the action button */
  label: string;
  /** Action identifier for handling */
  action: string;
  /** Optional data for the action handler */
  data?: Record<string, any>;
}

/**
 * Internal state for an agent
 */
export interface AgentState {
  /** Last time the agent ran */
  lastRun: number;
  /** Number of times the agent has run */
  runCount: number;
  /** Whether the agent is currently processing */
  isProcessing: boolean;
  /** Recent results from this agent */
  recentResults: AgentResult[];
  /** Debounce timer ID */
  debounceTimer?: number;
  /** Last error message */
  lastError?: string;
  /** Number of consecutive failures */
  consecutiveFailures: number;
}

/**
 * Callback for when a result is produced
 */
export type ResultCallback = (result: AgentResult) => void;

// ============================================================================
// Base Agent Class
// ============================================================================

/**
 * Base class for all agents
 *
 * Extend this class to create specialized agents.
 * Implement the `process` method to define agent behavior.
 */
export abstract class BaseAgent {
  protected config: AgentConfig;
  protected state: AgentState;

  constructor(config: AgentConfig) {
    this.config = config;
    this.state = {
      lastRun: 0,
      runCount: 0,
      isProcessing: false,
      recentResults: [],
      lastError: undefined,
      consecutiveFailures: 0,
    };
  }

  /**
   * Get the agent's configuration
   */
  getConfig(): AgentConfig {
    return this.config;
  }

  /**
   * Get the agent's state
   */
  getState(): AgentState {
    return { ...this.state };
  }

  /**
   * Check if this agent should process the given event
   */
  shouldProcess(event: AppEvent): boolean {
    // Check if agent is enabled
    if (!this.config.enabled) {
      return false;
    }

    // Check if this event type is a trigger
    if (!this.config.triggers.includes(event.type)) {
      return false;
    }

    // Check if already processing and max concurrent reached
    if (this.state.isProcessing && this.config.maxConcurrent === 1) {
      return false;
    }

    return true;
  }

  /**
   * Process an event and return a result
   *
   * This is the main method that subclasses must implement.
   * It should analyze the event and context, then return a result if relevant.
   */
  abstract process(event: AppEvent, context: AgentContext): Promise<AgentResult | null>;

  /**
   * Run the agent on an event
   *
   * This method handles debouncing, state updates, and error handling.
   */
  async run(event: AppEvent, context: AgentContext): Promise<AgentResult | null> {
    // Handle debounce
    if (this.config.debounce && this.config.debounce > 0) {
      return new Promise((resolve) => {
        // Clear existing timer
        if (this.state.debounceTimer) {
          clearTimeout(this.state.debounceTimer);
        }

        // Set new timer
        this.state.debounceTimer = window.setTimeout(async () => {
          const result = await this.executeProcess(event, context);
          resolve(result);
        }, this.config.debounce);
      });
    }

    // No debounce, execute immediately
    return this.executeProcess(event, context);
  }

  /**
   * Execute the process method with error handling and state updates
   */
  private async executeProcess(
    event: AppEvent,
    context: AgentContext
  ): Promise<AgentResult | null> {
    this.state.isProcessing = true;

    try {
      const result = await this.process(event, context);

      this.state.lastRun = Date.now();
      this.state.runCount++;
      // Reset failure counter on success
      this.state.consecutiveFailures = 0;
      this.state.lastError = undefined;

      if (result) {
        // Add metadata to result
        result.timestamp = Date.now();
        result.agentId = this.config.id;
        result.projectId = event.projectId;
        result.read = false;

        // Ensure priority is set
        if (!result.priority) {
          result.priority = this.config.priority;
        }

        // Store in recent results
        this.state.recentResults.unshift(result);
        if (this.state.recentResults.length > 10) {
          this.state.recentResults.pop();
        }
      }

      return result;
    } catch (error) {
      console.error(`[AgentPool] Error in agent ${this.config.id}:`, error);
      // Track failure
      this.state.lastError = error instanceof Error ? error.message : String(error);
      this.state.consecutiveFailures++;
      return null;
    } finally {
      this.state.isProcessing = false;
    }
  }

  /**
   * Call the AI model with a prompt
   */
  protected async callModel(prompt: string, systemPrompt?: string): Promise<string> {
    try {
      const messages: { role: 'system' | 'user'; content: string }[] = [
        ...(systemPrompt ? [{ role: 'system' as const, content: systemPrompt }] : []),
        { role: 'user' as const, content: prompt },
      ];

      // All agents use the single main model. Resolve any legacy aliases.
      const resolvedModel = MODELS.foreground;
      const response = await ollamaService.chat(messages, {
        model: resolvedModel,
        stream: false,
      });

      return response.content || '';
    } catch (error) {
      console.error(`[AgentPool] Error calling model for ${this.config.id}:`, error);
      throw error;
    }
  }

  /**
   * Call the AI model with JSON response expected
   */
  protected async callModelForJSON<T>(prompt: string, systemPrompt?: string): Promise<T | null> {
    try {
      const response = await this.callModel(prompt, systemPrompt);
      return ollamaService.parseJson(response) as T | null;
    } catch (error) {
      console.error(`[AgentPool] Error calling model for JSON in ${this.config.id}:`, error);
      return null;
    }
  }

  /**
   * Enable or disable this agent
   */
  setEnabled(enabled: boolean): void {
    this.config.enabled = enabled;
  }
}

// ============================================================================
// Agent Pool
// ============================================================================

/**
 * Agent Pool - Manages multiple agents running in parallel
 *
 * Usage:
 * ```typescript
 * import { agentPool } from './lib/agentPool';
 * import { TaskAgent } from './lib/agents/taskAgent';
 *
 * // Register agents
 * agentPool.register(new TaskAgent());
 *
 * // Start the pool
 * agentPool.start();
 *
 * // Listen for results
 * agentPool.onResult((result) => {
 *   console.log('Agent result:', result);
 * });
 * ```
 */
class AgentPool {
  private agents: Map<string, BaseAgent> = new Map();
  private resultCallbacks: Set<ResultCallback> = new Set();
  private resultHistory: AgentResult[] = [];
  private isRunning: boolean = false;
  private unsubscribeFromEvents?: () => void;
  private transitionLock = false; // Prevents race conditions during start/stop

  /**
   * Register an agent with the pool
   * Idempotent - only logs if actually registering a new agent
   */
  register(agent: BaseAgent): void {
    const config = agent.getConfig();
    if (!this.agents.has(config.id)) {
      this.agents.set(config.id, agent);
      console.log(`[AgentPool] Registered agent: ${config.name} (${config.id})`);
    }
    // Silent idempotent - no warning if already registered (avoids StrictMode noise)
  }

  /**
   * Unregister an agent from the pool
   */
  unregister(agentId: string): void {
    if (this.agents.has(agentId)) {
      this.agents.delete(agentId);
      console.log(`[AgentPool] Unregistered agent: ${agentId}`);
    }
  }

  /**
   * Get all registered agents
   */
  getAgents(): BaseAgent[] {
    return Array.from(this.agents.values());
  }

  /**
   * Get an agent by ID
   */
  getAgent(id: string): BaseAgent | undefined {
    return this.agents.get(id);
  }

  /**
   * Start the agent pool
   *
   * This subscribes to the event bus and starts processing events.
   */
  start(): void {
    // Prevent race condition: wait for any pending stop() call
    if (this.transitionLock || this.isRunning) {
      if (this.isRunning) console.log('[AgentPool] Already running');
      return;
    }

    this.transitionLock = true;
    try {
      this.isRunning = true;
      console.log('[AgentPool] Starting...');

      // Subscribe to all events
      this.unsubscribeFromEvents = eventBus.onAll(async (event) => {
        await this.processEvent(event);
      });

      console.log(`[AgentPool] Started with ${this.agents.size} agents`);
    } finally {
      this.transitionLock = false;
    }
  }

  /**
   * Stop the agent pool and clear all agents
   * This ensures clean re-initialization after shutdown
   */
  stop(): void {
    // Prevent race condition: exclusive access to transition logic
    if (this.transitionLock) {
      console.log('[AgentPool] Stop called while another transition in progress, ignoring');
      return;
    }

    if (!this.isRunning) {
      // Even if not running, clear agents to ensure clean re-init
      this.agents.clear();
      return;
    }

    this.transitionLock = true;
    try {
      this.isRunning = false;

      if (this.unsubscribeFromEvents) {
        this.unsubscribeFromEvents();
        this.unsubscribeFromEvents = undefined;
      }

      // Clear agents for clean re-initialization
      this.agents.clear();

      // Clear result callbacks and history to prevent memory leak during StrictMode re-mounts
      this.resultCallbacks.clear();
      this.resultHistory = [];

      console.log('[AgentPool] Stopped');
    } finally {
      this.transitionLock = false;
    }
  }

  /**
   * Check if the pool is running
   */
  isActive(): boolean {
    return this.isRunning;
  }

  /**
   * Process an event with all interested agents (via scheduler).
   * Background jobs are silently dropped if the Ollama queue is busy or the
   * user has been active recently — prevents competing with user requests.
   */
  private async processEvent(event: AppEvent): Promise<void> {
    const interestedAgents = this.getInterestedAgents(event);
    if (interestedAgents.length === 0) return;

    const { ollamaService: _svc } = await import('./ollamaService');
    const { backgroundAgentsEnabled, idleThresholdMinutes } = useAiSettingsStore.getState();

    if (!backgroundAgentsEnabled) return;

    const idleThresholdMs = idleThresholdMinutes * 60 * 1000;
    const idleMs = Date.now() - _svc.lastUserRequestTime;
    const isIdle = idleMs > idleThresholdMs && !_svc.isQueueBusy;

    if (!isIdle) return;

    // Submit each agent as a job to the single queue
    for (const agent of interestedAgents) {
      const config = agent.getConfig();
      const priority = this.mapPriorityToSchedule(config.priority);

      const processFn = async () => {
        const { agentContextProvider } = await import('./agentContext');
        const context = agentContextProvider.getContext();
        const result = await agent.run(event, context);
        if (result) this.emitResult(result);
        return result;
      };

      await agentScheduler.submitJob(config.id, event, priority, processFn);
    }
  }

  /**
   * Map agent priority to scheduler priority
   */
  private mapPriorityToSchedule(priority: Priority): SchedulePriority {
    switch (priority) {
      case 'critical':
      case 'high':
        return SchedulePriority.NEAR_REALTIME;
      case 'medium':
        return SchedulePriority.NEAR_REALTIME;
      case 'low':
      default:
        return SchedulePriority.BACKGROUND;
    }
  }

  /**
   * Get all agents interested in an event
   */
  private getInterestedAgents(event: AppEvent): BaseAgent[] {
    return Array.from(this.agents.values()).filter((agent) => {
      const config = agent.getConfig();
      return config.enabled && config.triggers.includes(event.type);
    });
  }

  /**
   * Emit a result to all listeners
   */
  private emitResult(result: AgentResult): void {
    // Add to history
    this.resultHistory.push(result);
    if (this.resultHistory.length > 100) {
      this.resultHistory.shift();
    }

    // Notify all callbacks
    this.resultCallbacks.forEach((callback) => {
      try {
        callback(result);
      } catch (error) {
        console.error('[AgentPool] Error in result callback:', error);
      }
    });
  }

  /**
   * Subscribe to result events
   * @returns Unsubscribe function
   */
  onResult(callback: ResultCallback): () => void {
    this.resultCallbacks.add(callback);
    return () => {
      this.resultCallbacks.delete(callback);
    };
  }

  /**
   * Get all results from history
   */
  getResultHistory(): AgentResult[] {
    return [...this.resultHistory];
  }

  /**
   * Get unread results
   */
  getUnreadResults(): AgentResult[] {
    return this.resultHistory.filter((r) => !r.read);
  }

  /**
   * Mark a result as read
   */
  markResultRead(resultId: string): void {
    const result = this.resultHistory.find((r) => `${r.agentId}-${r.timestamp}` === resultId);
    if (result) {
      result.read = true;
    }
  }

  /**
   * Clear result history
   */
  clearHistory(): void {
    this.resultHistory = [];
  }

  /**
   * Enable or disable a specific agent
   */
  setAgentEnabled(agentId: string, enabled: boolean): void {
    const agent = this.agents.get(agentId);
    if (agent) {
      agent.setEnabled(enabled);
    }
  }

  /**
   * Get status of all agents
   */
  getStatus(): {
    id: string;
    name: string;
    enabled: boolean;
    processing: boolean;
    runCount: number;
    lastRun: number;
    lastError?: string;
    consecutiveFailures: number;
  }[] {
    return Array.from(this.agents.values()).map((agent) => {
      const config = agent.getConfig();
      const state = agent.getState();
      return {
        id: config.id,
        name: config.name,
        enabled: config.enabled,
        processing: state.isProcessing,
        runCount: state.runCount,
        lastRun: state.lastRun,
        lastError: state.lastError,
        consecutiveFailures: state.consecutiveFailures,
      };
    });
  }
}

// Export singleton instance
export const agentPool = new AgentPool();

// Also export the class for testing purposes
export { AgentPool };
