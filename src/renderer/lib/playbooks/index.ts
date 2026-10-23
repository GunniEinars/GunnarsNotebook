/**
 * Playbook Engine - Public API
 *
 * Main entry point for the Playbook automation system.
 * Provides centralized access to playbook types, engine, routing, and store.
 *
 * Usage:
 * ```typescript
 * import { getPlaybookEngine, initializePlaybookEngine } from '../lib/playbooks';
 * import type { Playbook, PlaybookExecution } from '../lib/playbooks';
 * ```
 */

import { usePlaybookStore } from '../../store/usePlaybookStore';
import type { Playbook } from './types';
// v3.79.36 corrective — STATIC imports. The previous loader built a table of
// string paths and called `import(/* @vite-ignore */ path)`. Rollup cannot see
// a runtime-variable specifier, emitted no chunks, and every built-in failed at
// boot in the packaged app — the Playbooks page was empty. Static imports put
// the definitions in the bundle and make registration deterministic.
import { registerMeetingMinutesPlaybook } from './meetingMinutes';
import { registerOverdueChasePlaybook } from './overdueChase';
import { registerSubmittalChasePlaybook } from './submittalChase';
import { registerRFIWorkflowPlaybook } from './rfiWorkflow';
import { registerProjectHealthCheckPlaybook } from './projectHealthCheck';
import { registerNewDocumentScaffoldPlaybook } from './newDocumentScaffold';
import { registerWeeklyDigestPlaybook } from './weeklyDigest';

// ============================================================================
// Types - Re-exported from types.ts for convenience
// ============================================================================

/**
 * Playbook trigger types - what starts a playbook execution
 * @see PlaybookTriggerType
 */
export type { PlaybookTriggerType } from './types';

/**
 * Playbook trigger configuration
 * @see PlaybookTriggerConfig
 */
export type { PlaybookTriggerConfig } from './types';

/**
 * Threshold condition for automatic trigger evaluation
 * @see PlaybookThresholdCondition
 */
export type { PlaybookThresholdCondition } from './types';

/**
 * A single step in a playbook workflow
 * @see PlaybookStep
 */
export type { PlaybookStep } from './types';

/**
 * The main playbook definition
 * @see Playbook
 */
export type { Playbook } from './types';

/**
 * Playbook categories - organize playbooks by domain
 * @see PlaybookCategory
 */
export type { PlaybookCategory } from './types';

/**
 * Playbook execution status
 * @see PlaybookExecutionStatus
 */
export type { PlaybookExecutionStatus } from './types';

/**
 * Active playbook execution instance
 * @see PlaybookExecution
 */
export type { PlaybookExecution } from './types';

/**
 * Approval request for human review
 * @see ApprovalRequest
 */
export type { ApprovalRequest } from './types';

/**
 * AI mode types - local vs cloud execution
 * @see AiMode
 */
export type { AiMode } from './types';

/**
 * Result of model routing decision
 * @see ModelRouteResult
 */
export type { ModelRouteResult } from './types';

/**
 * Context passed through playbook execution
 * @see PlaybookContext
 */
export type { PlaybookContext } from './types';

/**
 * Result of a single step execution
 * @see StepResult
 */
export type { StepResult } from './types';

/**
 * Approval action types
 * @see ApprovalAction
 */
export type { ApprovalAction } from './types';

/**
 * Approval response
 * @see ApprovalResponse
 */
export type { ApprovalResponse } from './types';

// ============================================================================
// Classes - Lazy-loaded to avoid circular dependencies
// ============================================================================

/**
 * PlaybookEngine singleton instance accessor
 *
 * @example
 * ```typescript
 * const engine = getPlaybookEngine();
 * engine.registerPlaybook(somePlaybook);
 * ```
 */
export function getPlaybookEngine() {
  if (!PlaybookEngineClass) {
    console.warn('[PlaybookEngine] Engine not yet initialized');
    return null;
  }
  return PlaybookEngineClass.getInstance();
}

/**
 * PlaybookEngine class - loaded dynamically
 * This allows the engine to be initialized without causing circular dependency issues
 */
let PlaybookEngineClass: typeof import('./PlaybookEngine').PlaybookEngine | null = null;

/**
 * PlaybookModelRouter class - re-exported from modelRouter.ts
 * Routes playbook AI calls based on user AI mode settings
 */
export { AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED } from './PlaybookEngine';
export { PlaybookModelRouter } from './modelRouter';

/**
 * Model routing types from modelRouter
 */
export type { ModelRouteResult as RouterModelRouteResult } from './modelRouter';
export type { RoutingOptions } from './modelRouter';

/**
 * Telegram adapter for formatting playbook outputs
 */
export { TelegramPlaybookAdapter, telegramAdapter } from './telegramAdapter';

// ============================================================================
// Store - Zustand state management exports
// ============================================================================

/**
 * Main playbook store - use this to access playbook state
 *
 * @example
 * ```typescript
 * const playbooks = usePlaybookStore((s) => s.playbooks);
 * ```
 */
export { usePlaybookStore } from '../../store/usePlaybookStore';

/**
 * Selector hook: returns all registered playbooks
 */
export { usePlaybooks } from '../../store/usePlaybookStore';

/**
 * Selector hook: returns playbooks filtered by category
 *
 * @param category - Playbook category to filter by
 *
 * @example
 * ```typescript
 * const rfiPlaybooks = usePlaybooksByCategory('rfi');
 * ```
 */
export { usePlaybooksByCategory } from '../../store/usePlaybookStore';

/**
 * Selector hook: returns all active executions
 */
export { useActiveExecutions } from '../../store/usePlaybookStore';

/**
 * Selector hook: returns pending approval requests
 */
export { usePendingApprovals } from '../../store/usePlaybookStore';

/**
 * Selector hook: returns the current execution being displayed
 */
export { useCurrentExecution } from '../../store/usePlaybookStore';

/**
 * Selector hook: returns whether any playbook is currently executing
 */
export { useIsExecuting } from '../../store/usePlaybookStore';

// ============================================================================
// Initialization
// ============================================================================

/**
 * Initialize the Playbook Engine.
 * Call this once at app startup (e.g., in main.tsx or App.tsx).
 *
 * Sets up the scheduler and registers all built-in playbooks.
 *
 * @example
 * ```typescript
 * import { initializePlaybookEngine } from '../lib/playbooks';
 *
 * // In your app initialization
 * initializePlaybookEngine().catch(console.error);
 * ```
 */
export async function initializePlaybookEngine(): Promise<void> {
  console.log('[PlaybookEngine] Initializing...');

  // Dynamically load PlaybookEngine to avoid circular dependencies
  if (!PlaybookEngineClass) {
    try {
      const module = await import('./PlaybookEngine');
      PlaybookEngineClass = module.PlaybookEngine;
      console.log('[PlaybookEngine] PlaybookEngine class loaded');
    } catch (err) {
      console.warn('[PlaybookEngine] PlaybookEngine.ts not found, engine unavailable:', err);
      console.log('[PlaybookEngine] Playbook system available with limited functionality');
      return;
    }
  }

  const engine = PlaybookEngineClass.getInstance();
  // Wire event/timer subscriptions. The gate decides whether they may act; with
  // the quarantine in place every one of them is refused. Without this call the
  // onEvent/onTimerEvent ingress existed only in tests.
  engine.initialize();
  engine.startScheduler();

  // Register built-in playbooks (async — uses proper import() not require())
  await registerBuiltInPlaybooks();

  console.log('[PlaybookEngine] Initialized', { playbookCount: engine.listPlaybooks().length });
}

// ============================================================================
// Registration Helper
// ============================================================================

/**
 * Registers all built-in playbooks with the engine.
 *
 * Built-in playbooks include:
 * - Meeting Minutes → Action Items (Phase 1 validation)
 * - Weekly digest generation
 * - RFI catchup automation
 * - Submittal status review
 * - Meeting prep automation
 */
export async function registerBuiltInPlaybooks(): Promise<void> {
  if (!PlaybookEngineClass) {
    console.warn('[PlaybookEngine] Engine not initialized, skipping playbook registration');
    return;
  }

  const register = (playbook: Playbook) => PlaybookEngineClass!.getInstance().registerPlaybook(playbook);

  const modules: Array<{ name: string; fn: (registerFn: (playbook: Playbook) => void) => void }> = [
    { name: 'Meeting Minutes',       fn: registerMeetingMinutesPlaybook },
    { name: 'Overdue Chase',         fn: registerOverdueChasePlaybook },
    { name: 'Submittal Chase',       fn: registerSubmittalChasePlaybook },
    { name: 'RFI Workflow',          fn: registerRFIWorkflowPlaybook },
    { name: 'Project Health Check',  fn: registerProjectHealthCheckPlaybook },
    { name: 'New Document Scaffold', fn: registerNewDocumentScaffoldPlaybook },
    { name: 'Weekly Digest',         fn: registerWeeklyDigestPlaybook },
  ];

  for (const { name, fn } of modules) {
    try {
      fn(register);
      console.log(`[PlaybookEngine] ${name} playbook registered`);
    } catch (err) {
      console.warn(`[PlaybookEngine] ${name} playbook failed to register:`, err);
    }
  }

  console.log('[PlaybookEngine] Built-in playbooks registration complete');
}

// ============================================================================
// Utility Functions
// ============================================================================

/**
 * Get a registered playbook by ID
 *
 * @param playbookId - The playbook identifier
 * @returns The playbook or undefined if not found
 */
export function getPlaybook(playbookId: string): Playbook | undefined {
  return usePlaybookStore.getState().getPlaybook(playbookId);
}

/**
 * List all registered playbook IDs
 *
 * @returns Array of playbook IDs
 */
export function listPlaybookIds(): string[] {
  return usePlaybookStore.getState().playbooks.map((p) => p.id);
}

/**
 * Unregister a playbook by ID
 *
 * @param playbookId - The playbook identifier to remove
 */
export function unregisterPlaybook(playbookId: string): void {
  usePlaybookStore.getState().unregisterPlaybook(playbookId);
}
