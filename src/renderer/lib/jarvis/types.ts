/**
 * Atlas JARVIS — Phase B workflow model.
 *
 * These types describe ONE supervised workflow over the EXISTING Atlas runtime.
 * There is deliberately no second assistant, worker runtime, tool executor,
 * approval queue or memory system here: a run is a durable record of a plan
 * whose read-only steps are executed by bounded DeepSeek workers and whose
 * writes are executed by the parent through `toolExecutor`.
 *
 * Durable state lives in `app_state` (see `store.ts`) rather than a new SQLite
 * table: `app_state` is already backed up and replaced on restore, so a run's
 * plan, completed steps, findings, approvals and cost survive a restart without
 * a schema migration. The live installation is never migrated by this feature.
 */

export type JarvisRunStatus =
  | 'planning'
  | 'running'
  | 'paused'
  | 'cancelling'
  | 'cancelled'
  | 'awaiting_approval'
  | 'completed'
  | 'failed';

export type JarvisStepStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'skipped'
  | 'awaiting_approval'
  | 'cancelled';

export type JarvisStepKind = 'analysis' | 'synthesis' | 'action';

export type JarvisActionTool =
  | 'create_artifact'
  | 'edit_artifact'
  | 'publish_artifact'
  | 'create_task'
  | 'update_task';

export type JarvisSourceKind = 'document' | 'task' | 'rfi' | 'risk' | 'artifact';

/**
 * What a read-only analysis step is doing, for REASONING purposes only.
 *
 * `extraction` — pull the facts out of one supplied source and quote them. This
 * is a bounded reading task, so on a route that can switch thinking off it asks
 * for exactly that: reasoning tokens are billed inside the completion budget and
 * can otherwise consume the JSON it was supposed to write.
 *
 * `analysis`  — inspect a register / several records and reason about status,
 * dates and relationships. It keeps the structured-work thinking band it had
 * before this split. The parent synthesis is deliberately NOT this type: it
 * keeps its own separate profile (see `synthesis.ts`).
 */
export type JarvisWorkerMode = 'extraction' | 'analysis';

export interface JarvisSource {
  id: string;
  label: string;
  kind: JarvisSourceKind;
  /** Bounded excerpt. Never the whole file; workers see only what is handed to them. */
  text?: string;
  projectId?: string;
}

export interface JarvisUsage {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  /**
   * Reasoning tokens the provider broke out of `outputTokens`, when it reports
   * the split. Absent means the provider stated no split — never zero.
   */
  reasoningTokens?: number;
}

export interface JarvisEvidenceRef {
  sourceType: JarvisSourceKind | 'project';
  sourceId: string;
  label: string;
  quote?: string;
}

export interface JarvisFinding {
  stepId: string;
  summary: string;
  evidence: JarvisEvidenceRef[];
  confidence: number;
  uncertainty?: string;
  contradictions: string[];
  provider?: string;
  model?: string;
}

export interface JarvisPlanStep {
  id: string;
  kind: JarvisStepKind;
  title: string;
  instruction: string;
  dependsOn: string[];
  /** Tools the step may cause to run. Analysis steps are ALWAYS empty. */
  permittedTools: JarvisActionTool[];
  maxAttempts: number;
  timeoutMs: number;
  maxTokens: number;
  evidenceRequirement: string;
  /** Analysis focus (register or document id). */
  topic?: string;
  sourceId?: string;
  /**
   * App-decided reasoning task for a read-only analysis step. Omitted on an
   * older stored plan; the engine then infers it from `sourceId` (document →
   * extraction, register → analysis).
   */
  workerMode?: JarvisWorkerMode;
  /** Action steps carry an app-decided tool; the model never selects it. */
  actionTool?: JarvisActionTool;
  /** App-resolved action target (artifact title/id, task id when updating). */
  actionTarget?: string;
  /** Deterministic args the app already knows; synthesis may add content only. */
  actionArgs?: Record<string, unknown>;
}

export interface JarvisPlanBudget {
  maxModelCalls: number;
  maxCostUsd: number;
  maxSteps: number;
  perWorkerTimeoutMs: number;
}

export interface JarvisPlan {
  title: string;
  mode: 'direct' | 'sequential' | 'parallel';
  summary: string;
  projectId?: string;
  projectName?: string;
  steps: JarvisPlanStep[];
  budget: JarvisPlanBudget;
  evidenceRequirements: string[];
}

export interface JarvisSynthesis {
  summary: string;
  answer: string;
  contradictions: string[];
  uncertainties: string[];
  verifiedEvidence: number;
  provider?: string;
  model?: string;
}

export interface JarvisActionRecord {
  stepId: string;
  toolName: JarvisActionTool;
  status: 'pending' | 'applied' | 'refused' | 'awaiting_approval' | 'failed';
  summary: string;
  target?: string;
  /** The persisted row/document the executor reported (read back before completion). */
  resultId?: string;
  approvalId?: string;
  /** When the existing human-approval card was raised for this action. */
  approvalRequestedAt?: number;
  /**
   * The document revision the approval was raised against, when the app could
   * read it. Reconciliation matches the persisted publication to THIS revision,
   * so a later manual publication cannot be mistaken for the approved action.
   */
  approvalTargetRevisionId?: string;
  appliedAt?: number;
  readBack?: string;
}

/**
 * The outcome of the ONE existing human-approval queue for a JARVIS action.
 *
 * An approval is a separate state machine from a workflow run. This type is the
 * narrow contract between them: the approval path says what happened; the engine
 * verifies the persisted result and advances, or records a truthful terminal
 * state. It never executes anything itself.
 */
export type JarvisApprovalOutcome =
  | { status: 'applied'; content?: string; metadata?: Record<string, unknown> }
  | { status: 'rejected'; reason?: string }
  | { status: 'cancelled'; reason?: string };

export interface JarvisStep {
  id: string;
  kind: JarvisStepKind;
  title: string;
  instruction: string;
  dependsOn: string[];
  permittedTools: JarvisActionTool[];
  maxAttempts: number;
  timeoutMs: number;
  maxTokens: number;
  evidenceRequirement: string;
  topic?: string;
  sourceId?: string;
  /** How much reasoning this analysis step needs (see `JarvisWorkerMode`). */
  workerMode?: JarvisWorkerMode;
  actionTool?: JarvisActionTool;
  actionTarget?: string;
  actionArgs?: Record<string, unknown>;

  status: JarvisStepStatus;
  attempts: number;
  startedAt?: number;
  completedAt?: number;
  lastActivityAt?: number;
  error?: string;
  /** A completed analysis step's validated output. Reused after restart. */
  findings?: JarvisFinding[];
  /** A completed synthesis step's answer. Reused after restart. */
  output?: string;
  usage?: JarvisUsage;
  provider?: string;
  model?: string;
  /**
   * The reasoning mode the provider ACTUALLY carried on the last worker attempt
   * (`none`, `low`, …), or `null` when the route exposes no such control.
   * Recorded so a reliability failure is attributable without replaying a run.
   */
  reasoningMode?: string | null;
  /** Reasoning tokens the provider reported for the completed worker step. */
  reasoningTokens?: number;
  /** How many worker attempts returned unparseable / incomplete JSON. */
  parseFailures?: number;
  /** Worker attempts cut off at the visible output budget. */
  truncatedAttempts?: number;
  /** Provider requests beyond the first (bounded retries actually used). */
  retries?: number;
}

export interface JarvisRun {
  id: string;
  version: 1;
  conversationId: string;
  projectId?: string;
  projectName?: string;
  goal: string;
  createdAt: number;
  updatedAt: number;
  lastActivityAt: number;
  completedAt?: number;
  status: JarvisRunStatus;
  pauseReason?: 'manual' | 'application-restart' | 'proposed';
  cancelReason?: string;
  /** True when a restart found this run mid-flight. */
  restartRecovered?: boolean;
  plan: JarvisPlan;
  /** Bounded source set the parent collected for this run (durable, for resume). */
  sources: JarvisSource[];
  steps: Record<string, JarvisStep>;
  findings: JarvisFinding[];
  synthesis?: JarvisSynthesis;
  actions: JarvisActionRecord[];
  usage: JarvisUsage;
  error?: string;
}

export interface JarvisRunSummary {
  id: string;
  goal: string;
  status: JarvisRunStatus;
  projectId?: string;
  projectName?: string;
  createdAt: number;
  updatedAt: number;
  progress: { completed: number; total: number; percent: number };
  activeWorkers: number;
  pendingApprovals: number;
  estimatedCostUsd: number;
  lastActivityAt: number;
}

export interface StartJarvisWorkflowInput {
  goal: string;
  conversationId: string;
  projectId?: string;
  projectName?: string;
  sources?: Array<{ id: string; label?: string; name?: string; type?: string }>;
  surfaceArtifactId?: string;
  surfaceArtifactTitle?: string;
  /** The project the app resolved for the originating surface, when any. */
  projectNameHint?: string;
  /** Optional explicit job description used by tests and the tool bridge. */
  requestedSources?: Array<{ id: string; label?: string; kind?: JarvisSourceKind }>;
}

export interface JarvisStartResult {
  runId: string;
  plan: JarvisPlan;
  message: string;
}

export const JARVIS_RUN_VERSION = 1 as const;
/** Plan-level ceilings. The planner cannot exceed these and a stored plan is re-validated.
 *  One deliberate exception sits inside the worker: a truncation retry may raise its
 *  VISIBLE budget up to `WORKER_VISIBLE_TOKEN_CEILING` (worker.ts). */
export const JARVIS_LIMITS = {
  maxWorkers: 3,
  maxAnalysisSteps: 3,
  maxSteps: 6,
  maxModelCalls: 5,
  maxCostUsd: 0.5,
  /**
   * Visible (non-reasoning) content budget for one worker reply. The reasoning
   * reserve is added ON TOP of this at the provider boundary, so this number is
   * the JSON's own allowance. 2,400 rather than the previous 1,600: a worker
   * quoting several findings verbatim needs the room, and a reply cut off
   * mid-JSON is a wasted request. The worker raises it further (bounded) on a
   * truncation retry — see `nextTruncationBudget`.
   */
  maxWorkerTokens: 2400,
  maxSynthesisTokens: 2200,
  workerTimeoutMs: 90_000,
  synthesisTimeoutMs: 120_000,
  maxRunsKept: 20,
} as const;
