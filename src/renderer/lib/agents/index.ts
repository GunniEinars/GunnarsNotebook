/**
 * Agent Exports
 * 
 * Export all agents from a single location for easy registration.
 */

export { TaskAgent } from './taskAgent';
export { ScheduleAgent } from './scheduleAgent';
export { RiskAgent } from './riskAgent';
export { DocumentAgent } from './documentAgent';
export { InsightAgent } from './insightAgent';
export { VisionAgent } from './visionAgent';

// Export initialization functions
export {
    initializeAgents,
    shutdownAgents,
    areAgentsInitialized,
    getAgentStatus,
    getSchedulerStatus
} from './initAgents';

// Re-export types from agentPool
export type {
    AgentConfig,
    AgentResult,
    AgentAction,
    AgentModel,
    Priority,
    ResultType
} from '../agentPool';

// Re-export scheduler types
export { Priority as SchedulePriority } from '../agentScheduler';
export type { JobModelFamily, AgentJob } from '../agentScheduler';

