/**
 * Autonomous Agent — Public API
 *
 * Main entry point for the Atlas autonomous agent system.
 * Import from here for clean access to all agent functionality.
 */

export { autonomousAgent } from './AutonomousAgent';
import { autonomousAgent } from './AutonomousAgent';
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
  // Inline import to avoid increasing bundle entrypoint size
  void import('../../store/useAiSettingsStore').then(({ useAiSettingsStore }) => {
    if (!useAiSettingsStore.getState().autonomousAgentEnabled) {
      console.log('[AutonomousAgent] Disabled in settings — not starting');
      return;
    }
    console.log('[AutonomousAgent] Initializing…');
    autonomousAgent.start();
  });
}
