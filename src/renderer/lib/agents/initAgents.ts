/**
 * Agent Initialization - Registers and starts all AI agents
 *
 * Model Stack (Unified qwen3:4b-instruct-2507-q4_K_M):
 * - Single 4B model for CPU-optimized inference (single-brain architecture)
 * - Fixed num_ctx=8192 (never changes to prevent KV reallocation)
 * - keep_alive=-1 (model stays resident indefinitely)
 * - Q4_K_M quantization for 32GB RAM optimization
 * - All tasks: chat, tools, analysis, routing, background jobs
 * - Vision (qwen3-vl:4b-instruct) and Embeddings (nomic-embed-text) separate
 */

import { agentPool } from '../agentPool';
import { eventBus } from '../eventBus';
import { agentScheduler } from '../agentScheduler';
import { TaskAgent } from './taskAgent';
import { ScheduleAgent } from './scheduleAgent';
import { RiskAgent } from './riskAgent';
import { DocumentAgent } from './documentAgent';
import { InsightAgent } from './insightAgent';
import { VisionAgent } from './visionAgent';
import { PortfolioAgent } from './portfolioAgent';
import { MorningBriefAgent } from './morningBriefAgent';
import { ResourceGuardAgent } from './resourceGuardAgent';
import { RFIWatchdogAgent } from './rfiWatchdogAgent';
import { SelfAnnealAgent } from './selfAnnealAgent';
import { initContextPrefetch, cleanupContextPrefetch } from '../contextCache';
import { userPreferences } from '../userPreferences';
import { aiNotificationService } from '../aiNotificationService';

// Track if agents have been initialized
// Note: This is set to false on shutdown, but agentPool.stop() now clears agents
// so re-initialization will be clean. The flag prevents double-init in normal flow.
let initialized = false;

/**
 * Initialize all agents and start the agent pool
 * Idempotent - safe to call multiple times
 */
export async function initializeAgents(): Promise<void> {
  // Check if already initialized by testing actual state
  // This handles StrictMode remount where module state might be inconsistent
  if (initialized) {
    // Even if marked initialized, verify pool is actually running
    if (agentPool.isActive()) {
      return; // Silent - already running
    }
    // Pool stopped but flag wasn't reset - continue with init
  }

  console.log('[AgentInit] Initializing agents...');

  // Background agents are re-enabled with an idle-gate in agentPool.processEvent():
  // Jobs are only submitted to the Ollama queue when the user has been idle for
  // >2 minutes AND the queue is not currently processing a user request.
  // This prevents any contention with interactive use.
  agentPool.register(new TaskAgent());
  agentPool.register(new ScheduleAgent());
  agentPool.register(new RiskAgent());
  agentPool.register(new DocumentAgent());
  agentPool.register(new InsightAgent());
  agentPool.register(new VisionAgent());
  agentPool.register(new PortfolioAgent());
  agentPool.register(new MorningBriefAgent());
  agentPool.register(new ResourceGuardAgent());
  agentPool.register(new RFIWatchdogAgent());
  agentPool.register(new SelfAnnealAgent());

  agentScheduler.start();
  agentPool.start();

  // Initialize context prefetching (fast, no Ollama calls)
  initContextPrefetch();

  // Load user preferences
  await userPreferences.load();

  // Initialize AI notifications
  await aiNotificationService.init();

  // Warm up the unified AI model BEFORE starting the event bus.
  // eventBus.start() fires 'app:started' which triggers background agents (MorningBrief etc).
  // Agents must not hit Ollama before the model is loaded — cold load takes ~10-30s and
  // competing requests cause TTF timeouts on the user's first chat message.
  const { ollamaService } = await import('../ollamaService');
  const warmupOk = await ollamaService.warmupEssentialModel().catch((err) => {
    console.error('[AgentInit] Warmup error:', err);
    return false;
  });
  if (warmupOk) {
    console.log('[AgentInit] Unified model warmup complete — starting event bus');
  } else {
    console.warn(
      '[AgentInit] Unified model warmup failed — starting event bus anyway (first request may be slow)'
    );
  }

  // Start the event bus NOW (fires 'app:started' → agents run on warm model)
  eventBus.start();

  initialized = true;
}

/**
 * Shutdown agents and stop the agent pool
 */
export function shutdownAgents(): void {
  if (!initialized) {
    return;
  }

  // Stop the agent pool
  agentPool.stop();

  // Stop the event bus
  eventBus.stop();

  // Stop the scheduler
  agentScheduler.stop();

  // Cleanup context prefetch subscriptions
  cleanupContextPrefetch();

  // Cleanup AI notification service
  aiNotificationService.cleanup();

  initialized = false;
}

/**
 * Check if agents are initialized
 */
export function areAgentsInitialized(): boolean {
  return initialized;
}

/**
 * Get agent status for debugging
 */
export function getAgentStatus(): Array<{
  id: string;
  name: string;
  enabled: boolean;
  processing: boolean;
  runCount: number;
  lastRun: number;
  lastError?: string;
  consecutiveFailures: number;
}> {
  return agentPool.getStatus();
}

/**
 * Get scheduler status for debugging
 */
export function getSchedulerStatus(): {
  isRunning: boolean;
  queue: {
    sizes: { interactive: number; nearRealtime: number; background: number };
    busy: boolean;
    currentJob: string | null;
  };
} {
  return agentScheduler.getStatus();
}
