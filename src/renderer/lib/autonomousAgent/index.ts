/**
 * Autonomous Agent — Public API
 *
 * Main entry point for the Atlas autonomous agent system.
 * Import from here for clean access to all agent functionality.
 */

export { autonomousAgent } from './AutonomousAgent';
import { autonomousAgent } from './AutonomousAgent';
import { startCommitmentRuntime } from './commitmentRuntime';
import { decideAutonomyStart } from './startDecision';
import { getAcceptanceModeState } from '../acceptanceMode';
export { observeProject, observeAllProjects } from './observationLayer';
export { generatePlan } from './planningLayer';
export {
  executePlan,
  executeApprovedAction,
  getCurrentDailyActionCount,
  getCurrentSessionActionCount,
  getEffectiveRateLimits,
  getLastExecutionTime,
  canExecuteNow,
} from './executionLayer';
export { reportResult, getActionLog, clearActionLog, getRecentHistoryForProject } from './reportingLayer';
export { useAgentNotifications } from './useAgentNotifications';
export {
  snoozeTask,
  unsnoozeTask,
  isTaskSnoozed,
  getSnoozedTasks,
  purgeSnoozedTasks,
} from './snoozeService';
export type { SnoozedTask } from './snoozeService';

// Re-export types
export type {
  AgentGoal,
  AgentStep,
  AgentObservation,
  AgentPlan,
  AgentLoopState,
  AgentActionLogEntry,
  AgentApprovalRequest,
  AgentTaskItem,
  StepResultData,
} from './types';

export {
  AUTONOMOUS_TOOL_WHITELIST,
  APPROVAL_REQUIRED_TOOLS,
  STORAGE_KEYS,
} from './types';

/**
 * Initialize the autonomous agent.
 * Called from App.tsx after the app mounts (12s delay).
 * Only starts if the agent is enabled in settings.
 */
export function initializeAutonomousAgent(): void {
  // Checkpoint 2b-3B0-N2B — the validated (or unresolved/failed) native startup
  // mode suppresses the autonomous loop AND both Outlook watchers BEFORE the
  // existing decision runs. This is defence in depth behind the App bootstrap
  // barrier: even a direct caller cannot start the loop outside a NORMAL boot.
  if (getAcceptanceModeState() !== 'NORMAL') {
    console.log(
      '[AutonomousAgent] Startup effects not permitted (acceptance/unresolved/failed) — not starting',
    );
    return;
  }

  // Inline import to avoid increasing bundle entrypoint size. The test-provider
  // override is resolved FIRST so an isolated test instance is held back before
  // any autonomous work starts.
  void Promise.all([
    import('../../store/useAiSettingsStore'),
    import('../testProviderOverride'),
    import('../autonomyPermissions'),
  ]).then(async ([storeMod, tp, permissions]) => {
    await tp.initTestProviderOverride();
    // Permission settings are durable (app_state / backup). Reconcile them
    // BEFORE the start decision: a restored record is the user's explicit
    // choice, and a corrupt one must fail closed rather than inherit a `true`
    // left in this machine's localStorage.
    const permissionsOk = await permissions.initializeAutonomyPermissionPersistence();
    // M1 — time-based commitments are NOT proactive AI. A reminder the user
    // explicitly asked for must fire while the app is running even when
    // `autonomousAgentEnabled` is false (the default) or the proactive
    // permission record is unreadable. This starts only the existing heartbeat
    // subscription + `runDueIntents`; the loop, watchers, event triggers and
    // Missions stay behind `decideAutonomyStart()` below.
    //
    // A test-provider instance is the one exception: its whole contract is that
    // external side effects are suppressed, and firing a real reminder there
    // could reach the user's phone. The harness that needs a reminder to fire
    // uses an isolated data root with a localhost provider, not this mode.
    if (tp.isTestProviderActive()) {
      console.log('[CommitmentRuntime] Test-provider mode — external deliveries held back');
    } else {
      startCommitmentRuntime();
    }
    if (!permissionsOk) {
      console.error(
        '[AutonomousAgent] Permission settings could not be reconciled — refusing to start (fail closed)',
      );
      return;
    }
    // Goals are durable too (app_state). Hydrate them regardless of whether
    // proactive monitoring is on, so the Dashboard shows the user's definitions
    // after a restart even while the loop is disabled.
    await autonomousAgent.hydrateGoalsFromDurable();
    const decision = decideAutonomyStart(
      storeMod.useAiSettingsStore.getState().autonomousAgentEnabled,
      storeMod.hasAiSettingsHydrationFailed(),
      tp.isTestProviderActive(),
    );
    if (!decision.start) {
      if (decision.reason === 'hydration_failed') {
        console.error(
          '[AutonomousAgent] Persisted settings unreadable — refusing to start (fail closed)'
        );
      } else if (decision.reason === 'external_suppressed') {
        console.log('[AutonomousAgent] Test-provider mode active — autonomous loop held back');
      } else {
        console.log('[AutonomousAgent] Disabled in settings — not starting');
      }
      return;
    }
    console.log('[AutonomousAgent] Initializing…');
    autonomousAgent.start();
  }).catch((e) => {
    console.error('[AutonomousAgent] initialization failed', e);
  });
}
