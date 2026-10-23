/**
 * Playbook Engine Types
 *
 * Defines TypeScript interfaces/types for the Playbook automation system.
 * Playbooks enable automated workflows triggered by events, schedules, or manual invocation.
 *
 * Usage:
 * ```typescript
 * import type { Playbook, PlaybookExecution, PlaybookStep } from './playbooks/types';
 * ```
 */

import type { CancellationToken } from '../autonomousAgent/cancellation';

/**
 * Playbook trigger types - what starts a playbook execution
 */
export type PlaybookTriggerType = 'manual' | 'scheduled' | 'event' | 'threshold';

/**
 * Playbook trigger configuration
 *
 * - 'manual': User-initiated only
 * - 'scheduled': Cron-based schedule
 * - 'event': React to AppEventType from eventBus (e.g., 'task:created', 'rfi:pending')
 * - 'threshold': Evaluate against a field with comparison operators
 */
export interface PlaybookTriggerConfig {
  /** Cron expression for scheduled triggers (e.g., "0 8 * * 1-5" = 8am weekdays) */
  schedule?: string;
  /** eventBus event type (AppEventType from lib/eventBus.ts) */
  event?: string;
  /** Threshold condition for automatic trigger evaluation */
  threshold?: PlaybookThresholdCondition;
}

/**
 * Threshold condition - evaluated against entity data
 */
export interface PlaybookThresholdCondition {
  /** Field name to evaluate (e.g., 'daysOverdue', 'priority', 'status') */
  field: string;
  /** Comparison operator */
  operator: 'gt' | 'lt' | 'eq' | 'gte' | 'lte';
  /** Value to compare against */
  value: number;
}

/**
 * Playbook trigger definition
 */
export interface PlaybookTrigger {
  type: PlaybookTriggerType;
  config: PlaybookTriggerConfig;
}

/**
 * Playbook step types - what actions a playbook performs
 */
export type PlaybookStepType =
  | 'ai_analysis'
  | 'tool_call'
  | 'approval'
  | 'notification'
  | 'conditional'
  | 'scaffold'
  | 'document_scan'
  | 'brief_update'
  | 'parallel'
  | 'loop';

/**
 * Step configuration based on step type
 */
export interface PlaybookStepConfig {
  /** AI model override ('local' = ollama, 'cloud' = openrouter) */
  model?: AiMode;
  /** System prompt for AI analysis steps */
  systemPrompt?: string;
  /** toolExecutor tool name for tool_call steps */
  toolName?: string;
  /** Arguments to pass to the tool */
  toolArgs?: Record<string, unknown>;
  /** Conditions for conditional/logic steps */
  conditions?: PlaybookCondition[];
  /** Sub-steps for parallel and loop step types */
  subSteps?: PlaybookStep[];
  /** Max iterations for loop steps (default 3) */
  maxIterations?: number;
  /** Auto-apply threshold for scaffold steps (default 0.7 confidence) */
  autoApplyThreshold?: number;
  /** Project ID for scaffold/document_scan/brief_update steps */
  projectId?: string;
  /** Project name for scaffold steps */
  projectName?: string;
  /** Template ID for scaffold steps */
  templateId?: string;
  /** Condition expression for loop steps (evaluated between iterations) */
  loopCondition?: PlaybookCondition[];
}

/**
 * Condition for conditional steps
 */
export interface PlaybookCondition {
  /** Field name to evaluate */
  field: string;
  /** Comparison operator */
  operator: 'eq' | 'contains' | 'exists' | 'not_exists';
  /** Expected value (optional for exists/not_exists) */
  value?: unknown;
}

/**
 * A single step in a playbook workflow
 */
export interface PlaybookStep {
  /** Unique step identifier */
  id: string;
  /** Human-readable step name */
  name: string;
  /** Step action type */
  type: PlaybookStepType;
  /** Step-specific configuration */
  config: PlaybookStepConfig;
  /** Whether this step requires human approval before executing */
  requiresApproval: boolean;
}

/**
 * Playbook categories - organize playbooks by domain
 */
export type PlaybookCategory = 'rfi' | 'submittal' | 'meeting' | 'project' | 'weekly' | 'catchup';

/**
 * Playbook execution status
 */
export type PlaybookExecutionStatus =
  | 'pending'
  | 'running'
  | 'paused'
  | 'completed'
  | 'cancelled'
  | 'failed';

/**
 * The main playbook definition
 */
export interface Playbook {
  /** Unique playbook identifier */
  id: string;
  /** Human-readable playbook name */
  name: string;
  /** Description of what this playbook does */
  description: string;
  /** Category for organization */
  category: PlaybookCategory;
  /** Trigger configuration */
  trigger: PlaybookTrigger;
  /** Ordered list of steps to execute */
  steps: PlaybookStep[];
  /** Whether this playbook is active */
  enabled: boolean;
}

/**
 * Playbook step result status
 */
export type StepResultStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'skipped'
  | 'waiting_approval';

/**
 * Context passed through playbook execution
 * Contains entity IDs and metadata for the current execution
 */
export interface PlaybookContext {
  /** Unique execution identifier (set during execution) */
  executionId?: string;
  /** Project ID if applicable */
  projectId?: string;
  /** Note/Task/RFI ID if applicable */
  noteId?: string;
  /** User ID if applicable */
  userId?: string;
  /** What triggered this execution */
  trigger?: string;
  /** Additional execution metadata */
  metadata?: Record<string, unknown>;
  /**
   * The cancellation generation this execution belongs to (v3.79.36).
   *
   * Runtime-only and never serialized. An automatic run passes the loop's cycle
   * token so a pause/stop between playbooks — or immediately before a tool call
   * — refuses the next step instead of letting fire-and-forget work continue.
   */
  cancellation?: CancellationToken;
}

/**
 * Result of a single step execution
 */
export interface StepResult {
  /** Step identifier (references PlaybookStep.id) */
  stepId: string;
  /** Step execution status */
  status: StepResultStatus;
  /** Step output data (if completed) */
  result?: unknown;
  /** Error message (if failed) */
  error?: string;
  /** Durable approval this step is waiting on, if any */
  approvalId?: string;
  /**
   * True when the step stopped because the execution was cancelled. The run
   * settles as `cancelled`, never `failed` — a user pause is not a defect.
   */
  cancelled?: boolean;
  /** When this step completed/failed */
  timestamp: string;
}

/**
 * Active playbook execution instance
 */
export interface PlaybookExecution {
  /** Unique execution identifier */
  id: string;
  /** Playbook being executed */
  playbookId: string;
  /** Current execution status */
  status: PlaybookExecutionStatus;
  /** Index of the current step (0-based) */
  currentStepIndex: number;
  /** Execution context passed through steps */
  context: PlaybookContext;
  /** Results from all completed steps */
  results: StepResult[];
  /** When this execution started */
  startedAt: string;
  /** Last time this execution was updated */
  updatedAt: string;
}

/**
 * Approval request for human review
 */
export interface ApprovalRequest {
  /** Unique approval request ID */
  id: string;
  /** Execution this approval is part of */
  executionId: string;
  /** The step requiring approval */
  step: PlaybookStep;
  /** Context at time of approval request */
  context: PlaybookContext;
  /** Data to present for review */
  data: unknown;
  /** When the approval was requested */
  createdAt: string;
}

/**
 * AI mode types - local vs cloud execution
 */
export type AiMode = 'ollama' | 'hybrid' | 'openrouter';

/**
 * Result of model routing decision
 */
export interface ModelRouteResult {
  /** Selected provider */
  provider: 'ollama' | 'cloud';
  /** Model name if specified */
  model?: string;
  /** Rationale for routing decision */
  reason: string;
}

/**
 * Approval action types
 */
export type ApprovalAction = 'approve' | 'reject' | 'skip';

/**
 * Approval response
 */
export interface ApprovalResponse {
  /** Approval request ID */
  requestId: string;
  /** User's action */
  action: ApprovalAction;
  /** Optional comment */
  comment?: string;
  /** Timestamp of response */
  respondedAt: string;
}
