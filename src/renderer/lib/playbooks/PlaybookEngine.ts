/**
 * Playbook Engine - Core orchestration for playbook execution
 *
 * Manages playbook registration, execution, step processing, approvals,
 * and integration with the event bus for automated workflows.
 *
 * Usage:
 * ```typescript
 * import { PlaybookEngine } from './playbooks/PlaybookEngine';
 *
 * const engine = PlaybookEngine.getInstance();
 * engine.startScheduler();
 *
 * // Execute a playbook
 * const execution = await engine.executePlaybook('my-playbook-id', { projectId: 'abc' });
 * ```
 */

import { eventBus, type AppEvent, type AppEventType } from '../eventBus';
import { ToolExecutor, type ToolResult } from '../toolExecutor';
import { createSystemAuthority } from '../atlasRuntime/mutationAuthority';
import { wasApplied } from '../toolOutcome';
import { ollamaService, type OllamaChatMessage } from '../ollamaService';
import { type CloudResponse } from '../cloudProviderFactory';
import {
  authorizeFeatureCloudDispatch,
  featureCloudService,
} from '../featureCloudConsent';
import { playbookModelRouter } from './modelRouter';
import { usePlaybookStore, type PlaybookStore } from '../../store/usePlaybookStore';
import {
  useAiSettingsStore,
  hasAiSettingsHydrationFailed,
} from '../../store/useAiSettingsStore';
import { isTestProviderActive } from '../testProviderOverride';
import { requiresBoundHumanApproval } from '../humanApproval';
import { decideAutonomyStart } from '../autonomousAgent/startDecision';
import type { CancellationToken } from '../autonomousAgent/cancellation';
import { useAutonomousAgentStore } from '../../store/useAutonomousAgentStore';
import {
  AutomaticPlaybookRefusedError,
  PLAYBOOK_NOT_APPLIED,
  decideAutomaticPlaybookExecution,
  isManualPlaybookTrigger,
  playbookApprovalStepRefusal,
  playbookRefusalMessage,
  readPlaybookRuntimeStatus,
  type AutomaticPlaybookGateDecision,
} from './automaticExecutionGate';
import {
  setPlaybookApprovalHandler,
  setPlaybookApprovalValidator,
  type PlaybookApprovalOutcome,
} from './approvalBridge';
import type {
  Playbook,
  PlaybookStep,
  PlaybookContext,
  PlaybookExecution,
  StepResult,
  PlaybookTrigger,
  ApprovalRequest,
  PlaybookCondition,
} from './types';

const LOG_PREFIX = '[PlaybookEngine]';

/**
 * v3.79.33 — automatic Playbook execution is QUARANTINED.
 *
 * The scheduler ran every enabled `scheduled` playbook once a minute and never
 * evaluated `trigger.config.schedule` (the built-ins say weekdays 08:00 and
 * Monday 08:00). That is background AI work with no user request behind it.
 * Definitions, Run Now and the approval flow are preserved; only the automatic
 * trigger paths are closed until the unified JARVIS scheduler exists.
 */
export const AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED = true;

export class PlaybookEngine {
  private static instance: PlaybookEngine | null = null;

  private modelRouter: typeof playbookModelRouter;
  private toolExecutor: ToolExecutor;
  private eventBus: typeof eventBus;
  private store: PlaybookStore;

  private schedulerInterval: ReturnType<typeof setInterval> | null = null;
  private maxStepsPerExecution = 50;

  private eventUnsubscribers: Map<string, () => void> = new Map();
  private isInitialized = false;

  /** Cooldown tracker: key = `${playbookId}:${projectId}`, value = last-triggered timestamp */
  private thresholdCooldowns: Map<string, number> = new Map();
  private readonly THRESHOLD_COOLDOWN_MS = 24 * 60 * 60 * 1000; // 24 hours
  /** In-flight threshold keys, so two concurrent evaluations never double-run one playbook. */
  private thresholdInFlight: Set<string> = new Set();
  /** One log line per denial reason, so a closed gate cannot spam the console. */
  private loggedGateRefusals: Set<string> = new Set();
  /**
   * Durable approval id -> the Playbook step it belongs to. The engine NEVER
   * executes the approved action; the card did that. This only lets a verified
   * completion continue the run AFTER the step. Runtime-only: a restart loses
   * the map, so a stale card cannot resume a run that no longer exists.
   */
  private durableContinuations: Map<string, { executionId: string; stepId: string }> = new Map();

  private constructor() {
    this.modelRouter = playbookModelRouter;
    this.toolExecutor = new ToolExecutor();
    this.eventBus = eventBus;
    this.store = usePlaybookStore.getState();
    setPlaybookApprovalHandler((approvalId, outcome) =>
      this.handleDurableApproval(approvalId, outcome),
    );
    setPlaybookApprovalValidator((approvalId) => this.isDurableApprovalLive(approvalId));
  }

  static getInstance(): PlaybookEngine {
    if (!PlaybookEngine.instance) {
      PlaybookEngine.instance = new PlaybookEngine();
    }
    return PlaybookEngine.instance;
  }

  /**
   * Initialize the playbook engine - subscribe to events and start scheduler
   */
  initialize(): void {
    if (this.isInitialized) {
      console.log(`${LOG_PREFIX} Already initialized`);
      return;
    }

    console.log(`${LOG_PREFIX} Initializing...`);
    setPlaybookApprovalHandler((approvalId, outcome) =>
      this.handleDurableApproval(approvalId, outcome),
    );
    setPlaybookApprovalValidator((approvalId) => this.isDurableApprovalLive(approvalId));
    this.subscribeToEvents();
    this.isInitialized = true;
    console.log(`${LOG_PREFIX} Initialized successfully`);
  }

  /**
   * Cleanup on shutdown
   */
  destroy(): void {
    this.stopScheduler();
    this.unsubscribeFromEvents();
    setPlaybookApprovalHandler(null);
    setPlaybookApprovalValidator(null);
    this.durableContinuations.clear();
    this.isInitialized = false;
    console.log(`${LOG_PREFIX} Destroyed`);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Playbook Management
  // ─────────────────────────────────────────────────────────────────────────

  registerPlaybook(playbook: Playbook): void {
    this.store.registerPlaybook(playbook);
    console.log(`${LOG_PREFIX} Registered playbook: ${playbook.name} (${playbook.id})`);
  }

  unregisterPlaybook(playbookId: string): void {
    this.store.unregisterPlaybook(playbookId);
    console.log(`${LOG_PREFIX} Unregistered playbook: ${playbookId}`);
  }

  getPlaybook(playbookId: string): Playbook | undefined {
    return this.store.getPlaybook(playbookId);
  }

  listPlaybooks(): Playbook[] {
    return usePlaybookStore.getState().playbooks;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Automatic-execution gate (v3.79.36 / Phase C M0)
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Build the live gate input from the ONE authority sources.
   *
   * Every field is read at CALL time, never cached: the user may freeze, pause
   * or disable proactive work while a step is awaiting a model reply. Any read
   * failure is a denial, not a default.
   */
  private automaticExecutionDecision(
    context: Pick<PlaybookContext, 'trigger' | 'cancellation'>,
  ): AutomaticPlaybookGateDecision {
    // ONE autonomy-start decision. Hydration failure, isolated test-provider
    // suppression and the proactive master switch are NOT re-implemented here;
    // a condition added to `decideAutonomyStart` reaches Playbooks too.
    let enabled = false;
    let hydrationFailed = true;
    let testProviderActive = true;
    try {
      enabled = useAiSettingsStore.getState().autonomousAgentEnabled === true;
      hydrationFailed = hasAiSettingsHydrationFailed();
      testProviderActive = isTestProviderActive();
    } catch {
      // An unreadable settings/test-provider state cannot prove a production run.
      hydrationFailed = true;
      testProviderActive = true;
    }

    return decideAutomaticPlaybookExecution({
      quarantined: AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED,
      trigger: context.trigger,
      autonomy: decideAutonomyStart(enabled, hydrationFailed, testProviderActive),
      runtimeStatus: readPlaybookRuntimeStatus(),
      cancellationRequested: context.cancellation?.isCancelled() === true,
    });
  }

  /** Log a closed gate once per reason. Denial is an outcome, never a silent skip. */
  private logGateRefusal(
    decision: AutomaticPlaybookGateDecision,
    source: string,
  ): void {
    if (this.loggedGateRefusals.has(decision.reason)) return;
    this.loggedGateRefusals.add(decision.reason);
    console.warn(
      `${LOG_PREFIX} Automatic execution refused in ${source}: ${decision.reason} — ${PLAYBOOK_NOT_APPLIED}`,
    );
  }

  /**
   * The CURRENT execution record.
   *
   * `this.store` is the zustand state object captured at construction; every
   * `set()` produces a NEW object, so reading `this.store.activeExecutions`
   * returned the initial empty map. Ask the live store instead — the public
   * actions already did.
   */
  private currentExecution(executionId: string): PlaybookExecution {
    return usePlaybookStore.getState().activeExecutions[executionId]!;
  }

  /**
   * Is this durable approval still the verified pause of a LIVE Playbook run?
   *
   * The approval card executes the action itself; this predicate is the
   * execution boundary's second question: is there still a run that raised this
   * card and is waiting on it? A consumed approval, a cancelled or rejected run,
   * a restart (the continuation map is in memory) and a completed run all
   * answer NO, so a stale card cannot execute a write for a dead run.
   *
   * Pure/read-only, so it may be called from `executeApprovedAction` through
   * the dependency-free bridge.
   */
  private isDurableApprovalLive(approvalId: string): boolean {
    const pending = this.durableContinuations.get(approvalId);
    if (!pending) return false;
    const execution = usePlaybookStore.getState().activeExecutions[pending.executionId];
    if (!execution || execution.status !== 'paused') return false;
    const playbook = this.getPlaybook(execution.playbookId);
    const step = playbook?.steps.find((candidate) => candidate.id === pending.stepId);
    return Boolean(step && step.type === 'tool_call');
  }

  /**
   * Stop an execution that lost its authority mid-run. The status is
   * `cancelled` (not `failed`): the user's pause is not a defect in the playbook.
   */
  private stopExecution(
    executionId: string,
    decision: AutomaticPlaybookGateDecision,
  ): PlaybookExecution {
    console.warn(
      `${LOG_PREFIX} Stopping execution ${executionId}: ${decision.reason} — ${PLAYBOOK_NOT_APPLIED}`,
    );
    this.store.updateExecutionStatus(executionId, 'cancelled');
    // A stopped run must not leave a card that could write after the stop.
    this.withdrawExecutionApprovals(executionId);
    this.eventBus.emit('playbook:cancelled', {
      executionId,
      reason: decision.reason,
    });
    return this.currentExecution(executionId);
  }

  /** Remove every in-memory AND durable approval belonging to an execution. */
  private withdrawExecutionApprovals(executionId: string): void {
    for (const approval of usePlaybookStore
      .getState()
      .pendingApprovals.filter((a) => a.executionId === executionId)) {
      this.store.removeApprovalRequest(approval.id);
    }
    for (const [approvalId, pending] of Array.from(this.durableContinuations.entries())) {
      if (pending.executionId !== executionId) continue;
      this.durableContinuations.delete(approvalId);
      // Removes the card from the ONE durable queue and its SQLite row, so a
      // cancelled/rejected execution cannot be executed by a stale approval.
      useAutonomousAgentStore.getState().removeApprovalRequest(approvalId);
    }
  }

  /** A refused step is a failure with the shared not-applied contract sentence. */
  private refusedStep(step: PlaybookStep, decision: AutomaticPlaybookGateDecision): StepResult {
    return {
      stepId: step.id,
      status: 'failed',
      error: playbookRefusalMessage(decision.reason),
      timestamp: new Date().toISOString(),
    };
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Execution
  // ─────────────────────────────────────────────────────────────────────────

  async executePlaybook(playbookId: string, context: PlaybookContext): Promise<PlaybookExecution> {
    const playbook = this.getPlaybook(playbookId);

    if (!playbook) {
      throw new Error(`Playbook not found: ${playbookId}`);
    }

    if (!playbook.enabled) {
      throw new Error(`Playbook is disabled: ${playbook.name}`);
    }

    // FAIL CLOSED ON PROVENANCE. The old code defaulted a missing trigger to
    // `manual`, so a future programmatic caller (or the threshold path) that
    // omitted it was silently treated as a user running it. A missing trigger is
    // now an automatic attempt with unknown provenance and is refused.
    const trigger = typeof context.trigger === 'string' ? context.trigger.trim() : '';

    const enrichedContext: PlaybookContext = {
      ...context,
      trigger,
      executionId: `exec_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
    };

    // INGRESS BOUNDARY: refuse before `startExecution`, so a closed gate cannot
    // leave an execution record that looks like something ran.
    const decision = this.automaticExecutionDecision(enrichedContext);
    if (!decision.allowed) {
      this.logGateRefusal(decision, 'executePlaybook');
      throw new AutomaticPlaybookRefusedError(decision.reason, trigger);
    }

    console.log(`${LOG_PREFIX} Executing playbook: ${playbook.name}`, { context: enrichedContext });

    const executionId = this.store.startExecution(playbookId, enrichedContext);

    this.eventBus.emit('playbook:executed', {
      playbookId,
      executionId,
      context: enrichedContext,
      playbookName: playbook.name,
    });

    try {
      const execution = await this.runExecution(playbook, enrichedContext, executionId);
      return execution;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.error(`${LOG_PREFIX} Execution failed:`, errorMessage);

      this.store.updateExecutionStatus(executionId, 'failed');
      this.eventBus.emit('playbook:failed', {
        playbookId,
        executionId,
        error: errorMessage,
      });

      throw error;
    }
  }

  private async runExecution(
    playbook: Playbook,
    context: PlaybookContext,
    executionId: string,
    startIndex = 0
  ): Promise<PlaybookExecution> {
    const steps = playbook.steps;
    let stepCount = 0;
    let stoppedAtStepLimit = false;

    for (let i = startIndex; i < steps.length; i++) {
      // A CANCELLED run is terminal. `cancelExecution` sets this status and
      // removes every approval; a callback or stale card must never restart it.
      const live = usePlaybookStore.getState().activeExecutions[executionId];
      if (!live) throw new Error(`Execution not found: ${executionId}`);
      if (live.status === 'cancelled') return live;

      // EXECUTION BOUNDARY: the gate is re-read between steps. A pause/stop or
      // the loop leaving `running` after the first step refuses the next one,
      // and a cancelled token stops a fire-and-forget threshold run.
      const decision = this.automaticExecutionDecision(context);
      if (!decision.allowed) {
        return this.stopExecution(executionId, decision);
      }

      if (stepCount >= this.maxStepsPerExecution) {
        console.warn(`${LOG_PREFIX} Max steps reached, stopping execution`);
        stoppedAtStepLimit = true;
        break;
      }

      const step = steps[i];
      console.log(`${LOG_PREFIX} Executing step ${i + 1}/${steps.length}: ${step.name}`);

      this.store.updateExecution(executionId, { currentStepIndex: i });

      try {
        const result = await this.executeStep(step, context, executionId);

        // A cancel that landed WHILE the step was awaited is terminal. Without
        // this re-read, a step returning `completed`/`failed`/`paused` would
        // overwrite `cancelled` and the run could report success after a pause.
        const afterStep = usePlaybookStore.getState().activeExecutions[executionId];
        if (afterStep?.status === 'cancelled') {
          this.store.addStepResult(executionId, { ...result, cancelled: true });
          // A card raised during the step may not have existed when cancel ran.
          this.withdrawExecutionApprovals(executionId);
          return afterStep;
        }

        // A cancellation observed inside the step (the executor's own
        // `metadata.cancelled`) is NOT a playbook defect. Record the step, but
        // settle the run as `cancelled` so the user's pause is truthful.
        if (result.cancelled) {
          this.store.addStepResult(executionId, result);
          return this.stopExecution(executionId, { allowed: false, reason: 'cancelled' });
        }

        this.store.addStepResult(executionId, result);

        // Step outputs are the declared `{{steps.<id>.<field>}}` vocabulary.
        // A later tool step (create_rfi, create_reminder) reads them through
        // `getFieldValue`; without this the arguments were literal placeholders.
        if (result.status === 'completed' && result.result !== undefined) {
          const steps = {
            ...((context.metadata?.steps as Record<string, unknown> | undefined) ?? {}),
          };
          steps[step.id] = result.result;
          context.metadata = { ...context.metadata, steps };
        }

        if (result.status === 'waiting_approval') {
          console.log(`${LOG_PREFIX} Step paused for approval: ${step.name}`);
          // `paused` is the terminal-for-now state; `approveStep` or the durable
          // approval bridge is the ONLY way back to `running`.
          this.store.updateExecutionStatus(executionId, 'paused');
          this.eventBus.emit('playbook:waiting_approval', {
            executionId,
            stepId: step.id,
            stepName: step.name,
            approvalId: result.approvalId,
          });
          return this.currentExecution(executionId);
        }

        this.eventBus.emit('playbook:step_completed', {
          executionId,
          stepId: step.id,
          stepName: step.name,
          status: result.status,
        });

        if (result.status === 'failed') {
          this.store.updateExecutionStatus(executionId, 'failed');
          this.eventBus.emit('playbook:failed', {
            executionId,
            stepId: step.id,
            error: result.error,
          });
          return this.currentExecution(executionId);
        }

        stepCount++;
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        // A manual run has no cancellation token. If the user cancelled while
        // the step was throwing, the live status is the only truthful signal;
        // without this re-read the catch wrote `failed` over `cancelled`.
        const afterError = usePlaybookStore.getState().activeExecutions[executionId];
        const cancelled =
          afterError?.status === 'cancelled' ||
          (error instanceof AutomaticPlaybookRefusedError && error.reason === 'cancelled') ||
          context.cancellation?.isCancelled() === true;

        const failResult: StepResult = {
          stepId: step.id,
          status: 'failed',
          error: errorMessage,
          cancelled,
          timestamp: new Date().toISOString(),
        };

        this.store.addStepResult(executionId, failResult);

        if (cancelled) {
          return this.stopExecution(executionId, { allowed: false, reason: 'cancelled' });
        }

        console.error(`${LOG_PREFIX} Step failed: ${step.name}`, errorMessage);
        this.store.updateExecutionStatus(executionId, 'failed');

        this.eventBus.emit('playbook:failed', {
          executionId,
          stepId: step.id,
          error: errorMessage,
        });

        return this.currentExecution(executionId);
      }
    }

    // A bounded run that stopped BEFORE its last step is not a completion.
    // Reporting `completed` here was a false success: earlier steps may have
    // applied while the remaining ones never ran.
    if (stoppedAtStepLimit) {
      const error =
        `Playbook stopped after ${this.maxStepsPerExecution} steps; ` +
        `the remaining ${steps.length - startIndex - stepCount} step(s) were not executed.`;
      this.store.updateExecutionStatus(executionId, 'failed');
      this.eventBus.emit('playbook:failed', {
        executionId,
        playbookId: playbook.id,
        error,
      });
      return this.currentExecution(executionId);
    }

    this.store.updateExecutionStatus(executionId, 'completed');
    this.eventBus.emit('playbook:completed', { executionId, playbookId: playbook.id });

    return this.currentExecution(executionId);
  }

  async executeStep(
    step: PlaybookStep,
    context: PlaybookContext,
    executionId: string
  ): Promise<StepResult> {
    // Defence in depth for a direct/internal caller of this public method. The
    // provenance rule is the same one `executePlaybook` applies: no trigger is
    // not a manual run.
    const gate = this.automaticExecutionDecision(context);
    if (!gate.allowed) {
      this.logGateRefusal(gate, 'executeStep');
      return {
        ...this.refusedStep(step, gate),
        ...(gate.reason === 'cancelled' ? { cancelled: true } : {}),
      };
    }

    try {
      if (step.requiresApproval && step.type !== 'approval') {
        // The in-memory approval store is a MANUAL workflow pause. It is not an
        // authorization: every sensitive tool call still hits the durable
        // executor gate. An automatic execution cannot satisfy it durably, so
        // it refuses rather than pausing on state that will not survive.
        if (!isManualPlaybookTrigger(context.trigger)) {
          return {
            stepId: step.id,
            status: 'failed',
              error: playbookApprovalStepRefusal(),
            timestamp: new Date().toISOString(),
          };
        }
        // A resumed manual run carries the exact step id the user approved.
        // Only THAT step skips the pause, so approving cannot re-run an earlier
        // step or grant a later one.
        if (context.metadata?.approvedStepId !== step.id) {
          return await this.handleApprovalRequired(step, context, executionId);
        }
      }

      switch (step.type) {
        case 'ai_analysis':
          return await this.executeAiAnalysis(step, context);

        case 'tool_call':
          return await this.executeToolCall(step, context, executionId);

        case 'approval':
          if (!isManualPlaybookTrigger(context.trigger)) {
            return {
              stepId: step.id,
              status: 'failed',
            error: playbookApprovalStepRefusal(),
              timestamp: new Date().toISOString(),
            };
          }
          // Resumed after this exact approval: a pure approval step has no
          // action of its own, so it is complete and the run continues.
          if (context.metadata?.approvedStepId === step.id) {
            return {
              stepId: step.id,
              status: 'completed',
              result: { approved: true },
              timestamp: new Date().toISOString(),
            };
          }
          return await this.createApprovalRequest(step, context, context.metadata, executionId);

        case 'notification':
          return await this.sendNotification(step, context);

        case 'conditional':
          return await this.evaluateConditional(step, context);

        case 'scaffold':
          return await this.executeScaffoldStep(step, context);

        case 'document_scan':
          return await this.executeDocumentScanStep(step, context);

        case 'brief_update':
          // The living brief is a transient PROJECTION, not a canonical row,
          // so it cannot carry a durable approval card. An automatic run must
          // still not mutate it: background work may only READ. A manual Run
          // Now is a human action, and the handler below re-checks the project
          // lifecycle before touching the projection.
          if (!isManualPlaybookTrigger(context.trigger)) {
            return {
              stepId: step.id,
              status: 'failed',
              error:
                `An automatic Playbook cannot update the living brief — ${PLAYBOOK_NOT_APPLIED}`,
              timestamp: new Date().toISOString(),
            };
          }
          return await this.executeBriefUpdateStep(step, context);

        case 'parallel':
          return await this.executeParallelStep(step, context, executionId);

        case 'loop':
          return await this.executeLoopStep(step, context, executionId);

        default:
          return {
            stepId: step.id,
            status: 'failed',
            error: `Unknown step type: ${(step as any).type}`,
            timestamp: new Date().toISOString(),
          };
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.error(`${LOG_PREFIX} Step execution error: ${step.name}`, errorMessage);

      return {
        stepId: step.id,
        status: 'failed',
        error: errorMessage,
        timestamp: new Date().toISOString(),
      };
    }
  }

  private async executeAiAnalysis(
    step: PlaybookStep,
    context: PlaybookContext
  ): Promise<StepResult> {
    const { aiProvider } = useAiSettingsStore.getState();
    const stepConfig = {
      model: step.config.model as 'local' | 'cloud' | undefined,
      complexity: 1,
      contentLength: this.extractContent(context).length,
    };
    const route = this.modelRouter.getModelForStep('ai_analysis', stepConfig, aiProvider);

    const content = this.extractContent(context);

    console.log(`${LOG_PREFIX} AI Analysis with route:`, route.reason);

    if (route.provider === 'ollama') {
      // RequestQueue safety: defer playbook if user requests are pending
      // Prevents playbook AI from starving user interactions on slow systems
      if (ollamaService.isQueueBusy) {
        console.log(`${LOG_PREFIX} Queue busy, deferring playbook analysis (max 5s wait)`);
        await new Promise(resolve => setTimeout(resolve, 5000));
      }

      const messages: OllamaChatMessage[] = [];
      if (step.config.systemPrompt) {
        messages.push({ role: 'system', content: step.config.systemPrompt });
      }
      messages.push({ role: 'user', content });

      const response = await ollamaService.chat(messages);
      return {
        stepId: step.id,
        status: 'completed',
        result: response.content,
        timestamp: new Date().toISOString(),
      };
    } else {
      // P1-02: a manual Run Now may ask through the ONE consent prompt. An
      // automatic run is quarantined upstream and is `headless` here, so it
      // fails truthfully instead of sending without authorization.
      const gate = await authorizeFeatureCloudDispatch({
        feature: 'playbook',
        subjectId: context.executionId ?? 'playbook',
        projectId: context.projectId ?? null,
        surface: context.trigger === 'manual' ? 'interactive' : 'headless',
        content,
        payload: [{ role: 'user', content }],
      });
      if (!gate.allowed) {
        return {
          stepId: step.id,
          status: 'failed',
          error: gate.notice,
          timestamp: new Date().toISOString(),
        };
      }
      const cloudService = featureCloudService(gate);
      const response: CloudResponse = await cloudService.chat(content, step.config.systemPrompt);
      return {
        stepId: step.id,
        status: 'completed',
        result: response.response,
        timestamp: new Date().toISOString(),
      };
    }
  }

  private async executeToolCall(
    step: PlaybookStep,
    context: PlaybookContext,
    executionId: string,
  ): Promise<StepResult> {
    const toolName = step.config.toolName;
    if (!toolName) {
      return {
        stepId: step.id,
        status: 'failed',
        error: 'No toolName specified in step config',
        timestamp: new Date().toISOString(),
      };
    }

    // A cancelled run is terminal, even if the cancellation landed after the
    // step's own gate check. Nothing may be written.
    if (this.currentExecution(executionId)?.status === 'cancelled') {
      return {
        stepId: step.id,
        status: 'failed',
        cancelled: true,
        error: `Cancelled before the ${toolName} step — ${PLAYBOOK_NOT_APPLIED}`,
        timestamp: new Date().toISOString(),
      };
    }

    // The last check before the tool boundary. The gate includes the execution's
    // cancellation token, so a pause during an AI step cannot let this write run.
    const decision = this.automaticExecutionDecision(context);
    if (!decision.allowed) {
      this.logGateRefusal(decision, 'executeToolCall');
      return {
        ...this.refusedStep(step, decision),
        ...(decision.reason === 'cancelled' ? { cancelled: true } : {}),
      };
    }

    const resolvedArgs = this.resolveToolArgs(step.config.toolArgs || {}, context);

    // A template that cannot resolve must NOT become a literal argument. A
    // Playbook that would write `projectId: "{{context.projectId}}"` (or a
    // nested/legacy `{steps.x.y}`) is refused before the tool boundary. Walk
    // the whole arg tree: `resolveToolArgs` recurses into objects, so checking
    // only top-level strings let nested placeholders through.
    const unresolvedKeys: string[] = [];
    this.collectUnresolvedArgs(resolvedArgs, '', unresolvedKeys);
    if (unresolvedKeys.length > 0) {
      return {
        stepId: step.id,
        status: 'failed',
        error:
          `Could not resolve ${unresolvedKeys.join(', ')} for ${toolName}. ` +
          `Refusing to write literal placeholders — ${PLAYBOOK_NOT_APPLIED}`,
        timestamp: new Date().toISOString(),
      };
    }

    const toolCall = {
      id: `playbook_${Date.now()}`,
      name: toolName,
      args: resolvedArgs,
    };

    console.log(`${LOG_PREFIX} Executing tool:`, toolCall);

    const execContext = {
      lastCreatedProjectId: context.projectId,
      lastCreatedNoteId: context.noteId,
      aiSource: 'playbook',
      // Tags a durable card as belonging to THIS in-memory run; boot discards
      // untracked Playbook cards so a restart cannot execute a write for a run
      // that no longer exists.
      playbookExecutionId: executionId,
      playbookStepId: step.id,
      // v3.79.23 2b-1 — a playbook the user chose to run is a separately
      // authorized pathway. Scoped to the playbook's project and to the ONE
      // tool this declared step uses; it grants no general write authority.
      //
      // v3.79.36 — `playbook` is now an approval origin, and a register create
      // additionally uses the loop's shared APPROVAL_REQUIRED_TOOLS policy.
      // The executor therefore raises the ONE durable ApprovalCard for every
      // sensitive step; this path never mints a HumanApprovalGrant.
      mutationAuthority: createSystemAuthority({
        subsystem: 'playbook',
        projectId: context.projectId,
        tools: [toolName],
      }),
      // Cancellation reaches the executor's own last-moment write check.
      ...(context.cancellation ? { cancellation: context.cancellation } : {}),
    };
    const result: ToolResult = await this.toolExecutor.execute(toolCall, execContext);

    // The executor's own last-moment cancellation check. It is a cancellation,
    // not a playbook failure; `runExecution` settles the run as `cancelled`.
    if (result.metadata?.cancelled === true) {
      return {
        stepId: step.id,
        status: 'failed',
        cancelled: true,
        result: result.content,
        error: result.content,
        timestamp: new Date().toISOString(),
      };
    }

    // A sensitive step was NOT executed; the ONE durable ApprovalCard was
    // raised. Pause the run and record the exact approval id. The card executes
    // the action through `executeApprovedAction`; this engine only continues
    // AFTER the step when that verified completion arrives. Resuming the step
    // itself would raise a second card for the same write.
    if (result.metadata?.requiresApproval === true) {
      const approvalId = typeof result.metadata.approvalId === 'string'
        ? result.metadata.approvalId.trim()
        : '';

      if (!isManualPlaybookTrigger(context.trigger)) {
        // The executor persisted the request BEFORE returning. An automatic run
        // cannot pause for it, so withdraw it: a card must never outlive a run
        // that will not resume.
        if (approvalId) {
          this.durableContinuations.delete(approvalId);
          useAutonomousAgentStore.getState().removeApprovalRequest(approvalId);
        }
        return {
          stepId: step.id,
          status: 'failed',
          result: result.content,
          error: `An automatic Playbook cannot pause for the shared ApprovalCard — ${PLAYBOOK_NOT_APPLIED}`,
          timestamp: new Date().toISOString(),
        };
      }

      if (!approvalId) {
        return {
          stepId: step.id,
          status: 'failed',
          result: result.content,
          error: `The approval request did not return its id, so the run cannot be reconciled — ${PLAYBOOK_NOT_APPLIED}`,
          timestamp: new Date().toISOString(),
        };
      }

      this.durableContinuations.set(approvalId, { executionId, stepId: step.id });
      return {
        stepId: step.id,
        status: 'waiting_approval',
        result: result.content,
        approvalId,
        timestamp: new Date().toISOString(),
      };
    }

    // Delegates to the shared predicate rather than a prefix-only check — the
    // same bug executionLayer.ts had (see its isErrorContent): a
    // resolveWriteTarget refusal ("No task matching …") starts with an
    // ordinary word, not "Error:", so a refused write was being recorded as
    // a COMPLETED playbook step.
    const isError = !wasApplied(result.content, result.metadata);
    return {
      stepId: step.id,
      status: isError ? 'failed' : 'completed',
      result: result.content,
      error: isError ? result.content : undefined,
      timestamp: new Date().toISOString(),
    };
  }

  private async createApprovalRequest(
    step: PlaybookStep,
    context: PlaybookContext,
    data: unknown,
    executionId: string,
  ): Promise<StepResult> {
    const approvalId = `approval_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

    const request: ApprovalRequest = {
      id: approvalId,
      // Use the execution id the store actually created. `context.executionId`
      // is the pre-store value; the two can differ, and an orphaned approval
      // could never be approved or rejected.
      executionId,
      step,
      context,
      data,
      createdAt: new Date().toISOString(),
    };

    this.store.addApprovalRequest(request);

    this.eventBus.emit('playbook:approval_required', {
      approvalId,
      stepId: step.id,
      stepName: step.name,
      executionId,
      context,
    });

    console.log(`${LOG_PREFIX} Approval requested: ${approvalId} for step "${step.name}"`);

    return {
      stepId: step.id,
      status: 'waiting_approval',
      timestamp: new Date().toISOString(),
    };
  }

  private async handleApprovalRequired(
    step: PlaybookStep,
    context: PlaybookContext,
    executionId: string
  ): Promise<StepResult> {
    const approvalId = `approval_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

    const request: ApprovalRequest = {
      id: approvalId,
      executionId,
      step,
      context,
      data: context.metadata,
      createdAt: new Date().toISOString(),
    };

    this.store.addApprovalRequest(request);

    this.eventBus.emit('playbook:approval_required', {
      approvalId,
      stepId: step.id,
      stepName: step.name,
      executionId,
      context,
    });

    return {
      stepId: step.id,
      status: 'waiting_approval',
      timestamp: new Date().toISOString(),
    };
  }

  private async sendNotification(
    step: PlaybookStep,
    _context: PlaybookContext
  ): Promise<StepResult> {
    const notificationConfig = step.config.toolArgs || {};

    console.log(`${LOG_PREFIX} Sending notification:`, notificationConfig);

    this.eventBus.emit('ai:notification', {
      title: (notificationConfig.title as string) || 'Playbook Notification',
      message: (notificationConfig.message as string) || '',
    });

    return {
      stepId: step.id,
      status: 'completed',
      result: 'Notification sent',
      timestamp: new Date().toISOString(),
    };
  }

  private async evaluateConditional(
    step: PlaybookStep,
    context: PlaybookContext
  ): Promise<StepResult> {
    const conditions = step.config.conditions || [];
    let allPassed = true;

    for (const condition of conditions) {
      const passed = this.evaluateCondition(condition, context);
      if (!passed) {
        allPassed = false;
        break;
      }
    }

    return {
      stepId: step.id,
      status: allPassed ? 'completed' : 'skipped',
      result: { conditionsPassed: allPassed },
      timestamp: new Date().toISOString(),
    };
  }

  private evaluateCondition(condition: PlaybookCondition, context: PlaybookContext): boolean {
    const fieldValue = this.getFieldValue(condition.field, context);

    switch (condition.operator) {
      case 'eq':
        return fieldValue === condition.value;

      case 'contains':
        if (typeof fieldValue === 'string' && typeof condition.value === 'string') {
          return fieldValue.toLowerCase().includes(condition.value.toLowerCase());
        }
        return false;

      case 'exists':
        return fieldValue !== undefined && fieldValue !== null;

      case 'not_exists':
        return fieldValue === undefined || fieldValue === null;

      default:
        console.warn(`${LOG_PREFIX} Unknown condition operator: ${condition.operator}`);
        return false;
    }
  }

  /** Collect every path whose value is still an unresolved template. */
  private collectUnresolvedArgs(value: unknown, path: string, out: string[]): void {
    if (typeof value === 'string') {
      // Double-brace anywhere, or the whole-string single-brace form the
      // resolver accepts. A resolved value cannot contain either shape.
      if (/\{\{[^}]+\}\}/.test(value) || /^\{[^{}]+\}$/.test(value.trim())) {
        out.push(path || 'value');
      }
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item, index) =>
        this.collectUnresolvedArgs(item, path ? `${path}[${index}]` : `[${index}]`, out),
      );
      return;
    }
    if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        this.collectUnresolvedArgs(child, path ? `${path}.${key}` : key, out);
      }
    }
  }

  private getFieldValue(field: string, context: PlaybookContext): unknown {
    // The declared template vocabulary is `{{context.x}}` and
    // `{{steps.<stepId>.<field>}}`. The old reader treated the leading word as a
    // property OF the context, so every `context.projectId` resolved to
    // undefined and create_rfi received a literal placeholder as its project.
    let parts = field.split('.');
    let value: unknown = context;
    if (parts[0] === 'context') parts = parts.slice(1);
    if (parts[0] === 'steps') {
      value = context.metadata?.steps;
      parts = parts.slice(1);
    }

    for (const part of parts) {
      if (typeof value === 'string') {
        try {
          value = JSON.parse(value);
        } catch {
          return undefined;
        }
      }
      if (value && typeof value === 'object') {
        value = (value as Record<string, unknown>)[part];
      } else {
        return undefined;
      }
    }

    return value;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // New Step Type Handlers (v1.7.0)
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Scaffold step — REFUSED in a Playbook (v3.79.36 corrective).
   *
   * A scaffold write is not one tool call: `applyScaffoldItems` runs a LOOP of
   * `create_task` / `create_event` / `create_note` / `create_risk` / `create_rfi`
   * / `create_submittal` under its own `scaffold` authority. A Playbook cannot
   * bind that loop to one origin, one argument set or one durable card, and it
   * cannot safely resume half-applied items after an approval.
   *
   * Refuse BEFORE any session or item is created. The user reviews and applies
   * the scaffold in the project Notebook, where each item is visible; a Playbook
   * must not become a second, bulk register writer.
   */
  private async executeScaffoldStep(
    step: PlaybookStep,
    _context: PlaybookContext
  ): Promise<StepResult> {
    return {
      stepId: step.id,
      status: 'failed',
      error:
        'Scaffold steps are not supported in Playbook execution: they write multiple ' +
        `register rows that cannot be bound to one approval. Run the scaffold from the project Notebook. ${PLAYBOOK_NOT_APPLIED}`,
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Document scan step — reads and processes documents from attached folder or linked KB.
   * Uses getProjectDocuments (which now includes folder docs from Phase 1).
   */
  private async executeDocumentScanStep(
    step: PlaybookStep,
    context: PlaybookContext
  ): Promise<StepResult> {
    const projectId = step.config.projectId || context.projectId || '';

    if (!projectId) {
      return {
        stepId: step.id,
        status: 'failed',
        error: 'No projectId specified for document_scan step',
        timestamp: new Date().toISOString(),
      };
    }

    try {
      const { getProjectDocuments } = await import('../multiDocSynthesisService');
      const documents = await getProjectDocuments(projectId);

      this.eventBus.emit('document:scanned', {
        projectId,
        documentCount: documents.length,
        sources: {
          kb: documents.filter((d: any) => d.source !== 'folder').length,
          folder: documents.filter((d: any) => d.source === 'folder').length,
        },
      }, projectId);

      return {
        stepId: step.id,
        status: 'completed',
        result: {
          documentCount: documents.length,
          documents: documents.map((d) => ({ id: d.id, name: d.name, source: (d as any).source || 'kb' })),
        },
        timestamp: new Date().toISOString(),
      };
    } catch (err) {
      return {
        stepId: step.id,
        status: 'failed',
        error: `Document scan failed: ${err instanceof Error ? err.message : String(err)}`,
        timestamp: new Date().toISOString(),
      };
    }
  }

  /**
   * Brief update step — updates the living project brief.
   */
  private async executeBriefUpdateStep(
    step: PlaybookStep,
    context: PlaybookContext
  ): Promise<StepResult> {
    const projectId = step.config.projectId || context.projectId || '';

    if (!projectId) {
      return {
        stepId: step.id,
        status: 'failed',
        error: 'No projectId specified for brief_update step',
        timestamp: new Date().toISOString(),
      };
    }

    try {
      // The brief is a projection, but it is still project-keyed work: a
      // Frozen/Closed project must not be managed by a manual Playbook either.
      const { blockMutationForProjectId } = await import('../projectAuthority');
      const lifecycleBlock = await blockMutationForProjectId(projectId);
      if (lifecycleBlock) {
        return {
          stepId: step.id,
          status: 'failed',
          error: lifecycleBlock.content,
          timestamp: new Date().toISOString(),
        };
      }

      const { updateBriefWithScaffold, updateBriefWithMeeting } = await import('../livingProjectBrief');

      // If scaffold data exists in context, update with scaffold
      if (context.metadata?.scaffoldData) {
        await updateBriefWithScaffold(projectId, context.metadata.scaffoldData as any);
      }
      // If meeting data exists in context, update with meeting
      else if (context.metadata?.meetingAnalysis) {
        await updateBriefWithMeeting(projectId, context.metadata.meetingAnalysis as any);
      } else {
        // No relevant metadata to update the brief with — skip rather than falsely report success
        return {
          stepId: step.id,
          status: 'skipped',
          result: { updated: false, reason: 'No scaffoldData or meetingAnalysis in context metadata' },
          timestamp: new Date().toISOString(),
        };
      }

      return {
        stepId: step.id,
        status: 'completed',
        result: { updated: true },
        timestamp: new Date().toISOString(),
      };
    } catch (err) {
      return {
        stepId: step.id,
        status: 'failed',
        error: `Brief update failed: ${err instanceof Error ? err.message : String(err)}`,
        timestamp: new Date().toISOString(),
      };
    }
  }

  /**
   * A write or approval sub-step cannot be reconciled inside a composite step.
   * Returns the offending step so the parent can refuse before execution.
   */
  private nestedApprovalSubStep(subSteps: PlaybookStep[]): PlaybookStep | undefined {
    return subSteps.find((subStep) => {
      if (subStep.requiresApproval || subStep.type === 'approval') return true;
      if (subStep.type !== 'tool_call') return false;
      return requiresBoundHumanApproval(
        String(subStep.config.toolName ?? ''),
        (subStep.config.toolArgs ?? {}) as Record<string, unknown>,
      );
    });
  }

  /**
   * Parallel step — executes sub-steps in parallel via Promise.allSettled().
   * Capped at 10 sub-steps to prevent resource exhaustion.
   */
  private async executeParallelStep(
    step: PlaybookStep,
    context: PlaybookContext,
    executionId: string
  ): Promise<StepResult> {
    const MAX_PARALLEL_SUB_STEPS = 10;
    const rawSubSteps = step.config.subSteps || [];
    const subSteps = rawSubSteps.slice(0, MAX_PARALLEL_SUB_STEPS);

    if (subSteps.length === 0) {
      return {
        stepId: step.id,
        status: 'completed',
        result: { message: 'No sub-steps to execute' },
        timestamp: new Date().toISOString(),
      };
    }

    if (rawSubSteps.length > MAX_PARALLEL_SUB_STEPS) {
      console.warn(
        `${LOG_PREFIX} Parallel step capped from ${rawSubSteps.length} to ${MAX_PARALLEL_SUB_STEPS} sub-steps`
      );
    }

    // A write inside a parallel group cannot be reconciled: its card pauses a
    // sub-step, the parent still reports completed, and the card outlives the
    // run. Refuse before executing anything.
    const unsupported = this.nestedApprovalSubStep(subSteps);
    if (unsupported) {
      return {
        stepId: step.id,
        status: 'failed',
        error: `Parallel sub-step "${unsupported.name}" changes data or needs approval; approval-gated sub-steps are not supported — ${PLAYBOOK_NOT_APPLIED}`,
        timestamp: new Date().toISOString(),
      };
    }

    const results = await Promise.allSettled(
      subSteps.map((subStep) => this.executeStep(subStep, context, executionId))
    );

    const completed = results.filter((r) => r.status === 'fulfilled' && r.value.status === 'completed').length;
    const failed = results.filter((r) => r.status === 'rejected' || (r.status === 'fulfilled' && r.value.status === 'failed')).length;

    return {
      stepId: step.id,
      status: failed === results.length ? 'failed' : 'completed',
      result: {
        totalSubSteps: subSteps.length,
        completed,
        failed,
        results: results.map((r) => r.status === 'fulfilled' ? r.value : { status: 'failed', error: String(r.reason) }),
      },
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Loop step — repeats sub-steps while a condition holds (max 3 iterations by default, hard cap at 10).
   */
  private async executeLoopStep(
    step: PlaybookStep,
    context: PlaybookContext,
    executionId: string
  ): Promise<StepResult> {
    const MAX_LOOP_ITERATIONS = 10;
    const subSteps = step.config.subSteps || [];
    const requestedIterations = step.config.maxIterations ?? 3;
    const maxIterations = Math.min(requestedIterations, MAX_LOOP_ITERATIONS);

    if (subSteps.length === 0) {
      return {
        stepId: step.id,
        status: 'completed',
        result: { message: 'No sub-steps to execute', iterations: 0 },
        timestamp: new Date().toISOString(),
      };
    }

    const unsupported = this.nestedApprovalSubStep(subSteps);
    if (unsupported) {
      return {
        stepId: step.id,
        status: 'failed',
        error: `Loop sub-step "${unsupported.name}" changes data or needs approval; approval-gated sub-steps are not supported — ${PLAYBOOK_NOT_APPLIED}`,
        timestamp: new Date().toISOString(),
      };
    }

    const iterationResults: StepResult[][] = [];
    let iterations = 0;

    for (let i = 0; i < maxIterations; i++) {
      iterations++;
      const iterResults: StepResult[] = [];

      for (const subStep of subSteps) {
        const result = await this.executeStep(subStep, context, executionId);
        iterResults.push(result);

        // If any step fails, stop the loop
        if (result.status === 'failed') {
          iterationResults.push(iterResults);
          return {
            stepId: step.id,
            status: 'completed',
            result: {
              iterations,
              iterationResults,
              stoppedEarly: true,
              reason: `Sub-step ${subStep.name} failed`,
            },
            timestamp: new Date().toISOString(),
          };
        }
      }

      iterationResults.push(iterResults);

      // Check loop conditions (if any)
      const loopConditions = step.config.loopCondition || step.config.conditions || [];
      if (loopConditions.length > 0) {
        const allConditionsMet = loopConditions.every((condition) =>
          this.evaluateCondition(condition, context)
        );
        if (!allConditionsMet) break;
      }
    }

    return {
      stepId: step.id,
      status: 'completed',
      result: {
        iterations,
        iterationResults,
      },
      timestamp: new Date().toISOString(),
    };
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Resume / Cancel Execution
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Resume a MANUAL execution that paused on the Playbook's own in-memory
   * approval. The pending approval is the verified resume point; the caller
   * cannot choose a start index. CatchUp and the Playbooks page both go through
   * `approveStep`, which delegates here after removing the approval.
   */
  async resumeExecution(executionId: string, approvalData?: unknown): Promise<PlaybookExecution> {
    const execution = usePlaybookStore.getState().activeExecutions[executionId];
    if (!execution) throw new Error(`Execution not found: ${executionId}`);

    const playbook = this.getPlaybook(execution.playbookId);
    if (!playbook) throw new Error(`Playbook not found for execution: ${executionId}`);

    const approval = usePlaybookStore
      .getState()
      .pendingApprovals.find((a) => a.executionId === executionId);
    if (!approval) {
      throw new Error(
        `No verified pending step for execution ${executionId}; refusing to guess a resume point. ${PLAYBOOK_NOT_APPLIED}`,
      );
    }

    const stepIndex = playbook.steps.findIndex((s) => s.id === approval.step.id);
    if (stepIndex < 0) {
      throw new Error(
        `The pending step is not in playbook ${playbook.id}; refusing to resume. ${PLAYBOOK_NOT_APPLIED}`,
      );
    }

    const startIndex =
      playbook.steps[stepIndex].type === 'approval' ? stepIndex + 1 : stepIndex;

    // Consume the verified pause. A resumed run must not leave its approval
    // behind (a card outliving a completed run) or be resumable twice.
    this.store.removeApprovalRequest(approval.id);

    return this.continueWithApproval(
      executionId,
      playbook,
      execution.context,
      startIndex,
      approval.step.id,
      approvalData ?? approval.data,
    );
  }

  /**
   * The ONE continuation path for an in-memory approval. The step id is
   * supplied from the verified pending approval, never from a caller.
   */
  private async continueWithApproval(
    executionId: string,
    playbook: Playbook,
    context: PlaybookContext,
    startIndex: number,
    approvedStepId: string,
    approvalData: unknown,
  ): Promise<PlaybookExecution> {
    const execution = usePlaybookStore.getState().activeExecutions[executionId];
    if (!execution || !this.isResumableStatus(execution.status)) {
      throw new Error(
        `Execution ${executionId} is ${execution?.status ?? 'missing'} and cannot be resumed. ${PLAYBOOK_NOT_APPLIED}`,
      );
    }

    const enrichedContext: PlaybookContext = {
      ...context,
      metadata: {
        ...context.metadata,
        ...(approvalData !== undefined ? { approvalData } : {}),
        // Only the exact approved step may skip its pause.
        approvedStepId,
      },
    };

    return this.enterRunningAndContinue(executionId, playbook, enrichedContext, startIndex);
  }

  private isResumableStatus(status: PlaybookExecution['status']): boolean {
    return status === 'running' || status === 'paused';
  }

  private async enterRunningAndContinue(
    executionId: string,
    playbook: Playbook,
    enrichedContext: PlaybookContext,
    startIndex: number,
  ): Promise<PlaybookExecution> {
    // A resumed execution is still bound by the gate. A manual approval is a
    // human decision, but a cancelled token or a closed automatic gate must not
    // let the continuation write.
    const decision = this.automaticExecutionDecision(enrichedContext);
    if (!decision.allowed) {
      this.logGateRefusal(decision, 'resumeExecution');
      this.store.updateExecutionStatus(executionId, 'cancelled');
      this.withdrawExecutionApprovals(executionId);
      throw new AutomaticPlaybookRefusedError(decision.reason, enrichedContext.trigger ?? '');
    }

    // The resumed context is the ONE the run mutates with step outputs. Without
    // persisting it, a later durable card would resume from the ORIGINAL
    // context and lose every step executed since the in-memory approval, so
    // `{{steps.*}}` in the next tool call would be unresolved.
    this.store.updateExecution(executionId, { context: enrichedContext });
    this.store.updateExecutionStatus(executionId, 'running');
    return this.runExecution(playbook, enrichedContext, executionId, startIndex);
  }

  /**
   * The ONE durable-approval callback. It never executes the action; the card
   * already did through `executeApprovedAction`. It resumes AFTER the completed
   * step only when the live execution is still paused and the step matches.
   * Duplicate callbacks, cancellation, rejection and a restart find no valid
   * continuation and perform no write.
   */
  private handleDurableApproval(
    approvalId: string,
    outcome: PlaybookApprovalOutcome,
  ): void {
    const pending = this.durableContinuations.get(approvalId);
    if (!pending) return;
    this.durableContinuations.delete(approvalId);

    const execution = usePlaybookStore.getState().activeExecutions[pending.executionId];
    if (!execution || execution.status !== 'paused') {
      // Cancelled, rejected, completed or lost to a restart: never resume.
      return;
    }

    const playbook = this.getPlaybook(execution.playbookId);
    const stepIndex = playbook
      ? playbook.steps.findIndex((s) => s.id === pending.stepId)
      : -1;

    if (!playbook || stepIndex < 0 || playbook.steps[stepIndex].type !== 'tool_call') {
      this.store.updateExecutionStatus(pending.executionId, 'failed');
      this.eventBus.emit('playbook:failed', {
        executionId: pending.executionId,
        stepId: pending.stepId,
        error: `The approved step is no longer resolvable — ${PLAYBOOK_NOT_APPLIED}`,
      });
      return;
    }

    const step = playbook.steps[stepIndex];
    const requiresBoundApproval =
      requiresBoundHumanApproval(
        String(step.config.toolName ?? ''),
        (step.config.toolArgs ?? {}) as Record<string, unknown>,
      );
    if (!requiresBoundApproval) {
      // The step no longer needs a bound card; do not invent a continuation.
      return;
    }

    if (outcome.status === 'rejected') {
      this.store.updateExecutionStatus(pending.executionId, 'cancelled');
      this.eventBus.emit('playbook:rejected', {
        executionId: pending.executionId,
        stepId: pending.stepId,
      });
      return;
    }

    this.store.addStepResult(pending.executionId, {
      stepId: pending.stepId,
      status: 'completed',
      result: outcome.content,
      approvalId,
      timestamp: new Date().toISOString(),
    });

    // The approved step's output is the declared `{{steps.<id>.*}}` source for
    // later steps. Prefer structured tool metadata; fall back to the content.
    const stepOutput =
      outcome.metadata && Object.keys(outcome.metadata).length > 0
        ? outcome.metadata
        : outcome.content;
    const steps = {
      ...((execution.context.metadata?.steps as Record<string, unknown> | undefined) ?? {}),
      [pending.stepId]: stepOutput,
    };
    execution.context.metadata = { ...execution.context.metadata, steps };

    this.store.updateExecutionStatus(pending.executionId, 'running');

    void this.enterRunningAndContinue(
      pending.executionId,
      playbook,
      execution.context,
      stepIndex + 1,
    ).catch((error) => {
      console.error(`${LOG_PREFIX} Durable-approved continuation failed:`, error);
    });
  }

  cancelExecution(executionId: string): boolean {
    const execution = usePlaybookStore.getState().activeExecutions[executionId];
    if (!execution || execution.status === 'completed') return false;

    this.store.cancelExecution(executionId);
    // Removes in-memory approvals AND the durable card for this run. A stale
    // approval must never be able to write after the user cancelled.
    this.withdrawExecutionApprovals(executionId);
    console.log(`${LOG_PREFIX} Cancelled execution: ${executionId} — ${PLAYBOOK_NOT_APPLIED}`);

    this.eventBus.emit('playbook:cancelled', { executionId });
    return true;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Approval Flow
  // ─────────────────────────────────────────────────────────────────────────

  requestApproval(step: PlaybookStep, context: PlaybookContext, data: unknown): string {
    const approvalId = `approval_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    // Prefer the LIVE store-created execution id; `context.executionId` is the
    // pre-store value and an orphaned approval could never be resolved.
    const executionId =
      usePlaybookStore.getState().currentExecutionId || context.executionId || '';

    const request: ApprovalRequest = {
      id: approvalId,
      executionId,
      step,
      context,
      data,
      createdAt: new Date().toISOString(),
    };

    this.store.addApprovalRequest(request);

    this.eventBus.emit('playbook:approval_required', {
      approvalId,
      stepId: step.id,
      stepName: step.name,
      executionId,
    });

    console.log(`${LOG_PREFIX} Approval requested: ${approvalId}`);

    return approvalId;
  }

  approveStep(executionId: string, stepId: string, modifiedData?: unknown): boolean {
    const approvals = usePlaybookStore.getState().pendingApprovals;
    const approval = approvals.find((a) => a.executionId === executionId && a.step.id === stepId);

    if (!approval) {
      console.warn(`${LOG_PREFIX} No approval found for step: ${stepId}`);
      return false;
    }

    const execution = usePlaybookStore.getState().activeExecutions[executionId];
    const playbook = execution ? this.getPlaybook(execution.playbookId) : undefined;
    const stepIndex = playbook
      ? playbook.steps.findIndex((s) => s.id === stepId)
      : -1;

    if (!execution || !this.isResumableStatus(execution.status)) {
      // The run was cancelled, completed or failed. Remove the stale pause and
      // never write.
      this.store.removeApprovalRequest(approval.id);
      console.warn(
        `${LOG_PREFIX} Execution ${executionId} is ${execution?.status ?? 'missing'}; approval ignored. ${PLAYBOOK_NOT_APPLIED}`,
      );
      return false;
    }

    if (!playbook || stepIndex < 0) {
      // Without the exact step, the only safe continuation is none: restarting
      // at 0 could re-run a completed tool step.
      this.store.removeApprovalRequest(approval.id);
      console.warn(`${LOG_PREFIX} Cannot resume ${executionId}: the approved step is not in the playbook`);
      return false;
    }

    // A pure approval step has no action, so continue after it. An action step
    // marked `requiresApproval` still has to run, so continue AT it; the
    // `approvedStepId` marker skips only its pause.
    const startIndex = playbook.steps[stepIndex].type === 'approval' ? stepIndex + 1 : stepIndex;

    this.store.removeApprovalRequest(approval.id);
    console.log(`${LOG_PREFIX} Approved step: ${stepId}`);

    void this.continueWithApproval(
      executionId,
      playbook,
      execution.context,
      startIndex,
      stepId,
      modifiedData ?? approval.data,
    ).catch((error) => {
      // `continueWithApproval` has already set the truthful status (cancelled
      // on a closed gate, failed from `runExecution`); this only makes the
      // cause visible instead of an unhandled rejection.
      console.error(`${LOG_PREFIX} Approved continuation failed:`, error);
    });
    return true;
  }

  rejectStep(executionId: string, stepId: string): boolean {
    const approvals = usePlaybookStore.getState().pendingApprovals;
    const approval = approvals.find((a) => a.executionId === executionId && a.step.id === stepId);

    if (!approval) {
      console.warn(`${LOG_PREFIX} No approval found for step: ${stepId}`);
      return false;
    }

    // Rejection is a terminal cancellation for this run: remove every approval
    // (in-memory and durable) so nothing can resume it. If the run was already
    // terminal (a stale card), `cancelExecution` returns false — still remove
    // THIS approval, otherwise it remains approvable after its run is over.
    const cancelled = this.cancelExecution(executionId);
    if (!cancelled) {
      this.store.removeApprovalRequest(approval.id);
      console.warn(
        `${LOG_PREFIX} Rejected a stale approval for ${executionId}; the run was already terminal. ${PLAYBOOK_NOT_APPLIED}`,
      );
      return false;
    }
    console.log(`${LOG_PREFIX} Rejected step: ${stepId} — ${PLAYBOOK_NOT_APPLIED}`);

    this.eventBus.emit('playbook:rejected', { executionId, stepId });
    return true;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Trigger Evaluation
  // ─────────────────────────────────────────────────────────────────────────

  evaluateTrigger(trigger: PlaybookTrigger, context: PlaybookContext): boolean {
    switch (trigger.type) {
      case 'manual':
        return true;

      case 'event':
        return this.evaluateEventTrigger(trigger.config.event, context);

      case 'scheduled':
        return true;

      case 'threshold':
        return this.evaluateThresholdTrigger(trigger.config.threshold, context);

      default:
        return false;
    }
  }

  private evaluateEventTrigger(eventType: string | undefined, context: PlaybookContext): boolean {
    if (!eventType) return false;
    return eventType === context.trigger;
  }

  private evaluateThresholdTrigger(
    threshold: { field: string; operator: string; value: number } | undefined,
    context: PlaybookContext
  ): boolean {
    if (!threshold) return false;

    const fieldValue = this.getFieldValue(threshold.field, context) as number;
    if (typeof fieldValue !== 'number') return false;

    switch (threshold.operator) {
      case 'gt':
        return fieldValue > threshold.value;
      case 'lt':
        return fieldValue < threshold.value;
      case 'eq':
        return fieldValue === threshold.value;
      case 'gte':
        return fieldValue >= threshold.value;
      case 'lte':
        return fieldValue <= threshold.value;
      default:
        return false;
    }
  }

  getTriggeredPlaybooks(context?: PlaybookContext): Playbook[] {
    const playbooks = this.listPlaybooks();
    return playbooks.filter((p) => p.enabled && this.evaluateTrigger(p.trigger, context || {}));
  }

  /**
   * Evaluate threshold triggers against fresh observation data from the autonomous agent.
   * Called by AutonomousAgent after every observeAllProjects() cycle.
   *
   * v3.79.36 — this path is now INSIDE the one automatic-execution gate. It used
   * to call `executePlaybook()` directly, making it a second automatic writer
   * beside the loop while the Playbooks page promised nothing ran in the
   * background. The gate is checked at entry and again before EACH playbook, so
   * a pause/stop that arrives mid-evaluation stops the remaining work, and the
   * loop's cancellation token is passed all the way into the tool boundary.
   */
  async evaluateThresholds(
    observations: import('../autonomousAgent/types').AgentObservation[],
    cancellation?: CancellationToken,
  ): Promise<void> {
    if (cancellation?.isCancelled()) return;

    const entryDecision = this.automaticExecutionDecision({ trigger: 'threshold', cancellation });
    if (!entryDecision.allowed) {
      this.logGateRefusal(entryDecision, 'evaluateThresholds');
      return;
    }

    const thresholdPlaybooks = this.listPlaybooks().filter(
      (p) => p.enabled && p.trigger.type === 'threshold' && p.trigger.config.threshold
    );

    if (thresholdPlaybooks.length === 0) return;

    const now = Date.now();

    for (const observation of observations) {
      for (const playbook of thresholdPlaybooks) {
        // Pause/cancel between playbooks: nothing further may start.
        if (cancellation?.isCancelled()) return;
        const decision = this.automaticExecutionDecision({ trigger: 'threshold', cancellation });
        if (!decision.allowed) {
          this.logGateRefusal(decision, 'evaluateThresholds');
          return;
        }

        const cooldownKey = `${playbook.id}:${observation.projectId}`;
        // Two concurrent evaluations (or a repeated event) must never run the
        // same playbook/project twice. The in-flight set is checked and claimed
        // synchronously, before the first await.
        if (this.thresholdInFlight.has(cooldownKey)) continue;

        const lastTriggered = this.thresholdCooldowns.get(cooldownKey) ?? 0;
        if (now - lastTriggered < this.THRESHOLD_COOLDOWN_MS) continue;

        const threshold = playbook.trigger.config.threshold!;
        const fieldValue = this.resolveObservationField(threshold.field, observation);

        if (typeof fieldValue !== 'number') continue;

        const conditionMet = this.compareThreshold(fieldValue, threshold.operator, threshold.value);
        if (!conditionMet) continue;

        console.log(
          `${LOG_PREFIX} Threshold trigger: ${playbook.name} on ${observation.projectName} ` +
          `(${threshold.field}=${fieldValue} ${threshold.operator} ${threshold.value})`
        );

        this.thresholdInFlight.add(cooldownKey);
        this.thresholdCooldowns.set(cooldownKey, now);

        try {
          await this.executePlaybook(playbook.id, {
            trigger: 'threshold',
            projectId: observation.projectId,
            metadata: {
              projectName: observation.projectName,
              triggeredField: threshold.field,
              triggeredValue: fieldValue,
              observation,
            },
            ...(cancellation ? { cancellation } : {}),
          });
        } catch (err) {
          if (err instanceof AutomaticPlaybookRefusedError) {
            // The gate closed between the pre-check and the call. Log once with
            // the real reason; the cooldown stays set so a closed gate cannot
            // turn into a retry storm.
            this.logGateRefusal({ allowed: false, reason: err.reason }, 'evaluateThresholds');
          } else {
            console.error(`${LOG_PREFIX} Threshold-triggered execution failed: ${playbook.name}`, err);
          }
        } finally {
          this.thresholdInFlight.delete(cooldownKey);
        }
      }
    }
  }

  private resolveObservationField(
    field: string,
    observation: import('../autonomousAgent/types').AgentObservation
  ): unknown {
    const parts = field.split('.');
    let value: unknown = observation;
    for (const part of parts) {
      if (value === null || value === undefined || typeof value !== 'object') return undefined;
      value = (value as Record<string, unknown>)[part];
    }
    return value;
  }

  private compareThreshold(fieldValue: number, operator: string, threshold: number): boolean {
    switch (operator) {
      case 'gt':  return fieldValue > threshold;
      case 'gte': return fieldValue >= threshold;
      case 'lt':  return fieldValue < threshold;
      case 'lte': return fieldValue <= threshold;
      case 'eq':  return fieldValue === threshold;
      default:    return false;
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Scheduler
  // ─────────────────────────────────────────────────────────────────────────

  startScheduler(): void {
    const decision = this.automaticExecutionDecision({ trigger: 'scheduled' });
    if (!decision.allowed) {
      console.warn(
        `${LOG_PREFIX} Automatic scheduled execution is closed (${decision.reason}) — ` +
          `playbooks run only when the user presses Run Now`,
      );
      return;
    }
    if (this.schedulerInterval) {
      console.log(`${LOG_PREFIX} Scheduler already running`);
      return;
    }

    console.log(`${LOG_PREFIX} Starting scheduler (60s interval)`);

    this.schedulerInterval = setInterval(async () => {
      await this.runScheduledChecks();
    }, 60000);

    this.eventBus.emit('playbook:scheduler_started', {});
  }

  stopScheduler(): void {
    if (this.schedulerInterval) {
      clearInterval(this.schedulerInterval);
      this.schedulerInterval = null;
      console.log(`${LOG_PREFIX} Scheduler stopped`);
      this.eventBus.emit('playbook:scheduler_stopped', {});
    }
  }

  private async runScheduledChecks(): Promise<void> {
    const decision = this.automaticExecutionDecision({ trigger: 'scheduled' });
    if (!decision.allowed) {
      this.logGateRefusal(decision, 'runScheduledChecks');
      return;
    }
    const playbooks = this.listPlaybooks();
    const scheduledPlaybooks = playbooks.filter((p) => p.enabled && p.trigger.type === 'scheduled');

    console.log(`${LOG_PREFIX} Running scheduled check for ${scheduledPlaybooks.length} playbooks`);

    for (const playbook of scheduledPlaybooks) {
      try {
        await this.executePlaybook(playbook.id, { trigger: 'scheduled' });
      } catch (error) {
        console.error(`${LOG_PREFIX} Scheduled execution failed: ${playbook.name}`, error);
      }
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Event Bus Integration
  // ─────────────────────────────────────────────────────────────────────────

  private subscribeToEvents(): void {
    const eventMappings: Array<{
      eventType: string;
      handler: (data: any, projectId?: string) => void;
    }> = [
      {
        eventType: 'note:created',
        handler: (data, projectId) => this.onEvent('note:created', data, projectId),
      },
      {
        eventType: 'project:created',
        handler: (data, projectId) => this.onEvent('project:created', data, projectId),
      },
      {
        eventType: 'task:created',
        handler: (data, projectId) => this.onEvent('task:created', data, projectId),
      },
      {
        eventType: 'rfi:created',
        handler: (data, projectId) => this.onEvent('rfi:created', data, projectId),
      },
      {
        eventType: 'task:updated',
        handler: (data, projectId) => this.onEvent('task:updated', data, projectId),
      },
      {
        eventType: 'timer:minute',
        handler: () => this.onTimerEvent('timer:minute'),
      },
      {
        eventType: 'timer:hour',
        handler: () => this.onTimerEvent('timer:hour'),
      },
    ];

    for (const { eventType, handler } of eventMappings) {
      const wrappedHandler = (event: AppEvent) => {
        handler(event.data, event.projectId);
      };

      this.eventBus.on(eventType as AppEventType, wrappedHandler);
      this.eventUnsubscribers.set(eventType, () => {
        this.eventBus.off(eventType as AppEventType, wrappedHandler);
      });
    }

    console.log(`${LOG_PREFIX} Subscribed to ${eventMappings.length} event types`);
  }

  private unsubscribeFromEvents(): void {
    for (const [eventType, unsubscribe] of this.eventUnsubscribers) {
      unsubscribe();
      console.log(`${LOG_PREFIX} Unsubscribed from: ${eventType}`);
    }
    this.eventUnsubscribers.clear();
  }

  onEvent(eventType: string, data: any, projectId?: string): void {
    // Event-triggered playbooks are automatic AI work too. Manual execution is
    // the only path in this build, and the ONE gate decides it — never a local
    // constant that a future entry point could forget.
    const decision = this.automaticExecutionDecision({ trigger: eventType });
    if (!decision.allowed) {
      this.logGateRefusal(decision, 'onEvent');
      return;
    }
    console.log(`${LOG_PREFIX} Event received: ${eventType}`, { projectId });

    const context: PlaybookContext = {
      projectId,
      trigger: eventType,
      metadata: data,
    };

    const triggeredPlaybooks = this.getTriggeredPlaybooks(context);

    for (const playbook of triggeredPlaybooks) {
      const isEventTrigger =
        playbook.trigger.type === 'event' && playbook.trigger.config.event === eventType;

      if (isEventTrigger) {
        console.log(`${LOG_PREFIX} Triggered playbook: ${playbook.name}`);
        this.executePlaybook(playbook.id, context).catch((error) => {
          console.error(`${LOG_PREFIX} Event-triggered execution failed:`, error);
        });
      }
    }
  }

  private onTimerEvent(_timerType: string): void {
    const decision = this.automaticExecutionDecision({ trigger: 'scheduled' });
    if (!decision.allowed) {
      this.logGateRefusal(decision, 'onTimerEvent');
      return;
    }
    console.log(`${LOG_PREFIX} Timer event received, running scheduled checks`);
    this.runScheduledChecks().catch((error) => {
      console.error(`${LOG_PREFIX} Timer-triggered checks failed:`, error);
    });
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Context Resolution
  // ─────────────────────────────────────────────────────────────────────────

  private resolveToolArgs(
    args: Record<string, unknown>,
    context: PlaybookContext
  ): Record<string, unknown> {
    const resolved: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(args)) {
      // The declared vocabulary is `{{context.x}}` / `{{steps.id.field}}`.
      // Stripping only one brace pair left `{context.x}` as the field name, so
      // every declared template resolved to undefined and was passed through
      // literally. A single-brace form is still read for older definitions.
      if (typeof value === 'string') {
        const doubleBraced = value.startsWith('{{') && value.endsWith('}}');
        const singleBraced = value.startsWith('{') && value.endsWith('}');
        if (doubleBraced || singleBraced) {
          const fieldName = doubleBraced
            ? value.slice(2, -2).trim()
            : value.slice(1, -1).trim();
          const contextValue = this.getFieldValue(fieldName, context);
          resolved[key] = contextValue !== undefined ? contextValue : value;
        } else if (value.includes('{{')) {
          // Embedded templates (`"RFI Follow-up: {{steps.x.rfiNumber}}"`) must
          // interpolate; the whole-string branch above cannot see them.
          resolved[key] = value.replace(/\{\{([^}]+)\}\}/g, (match, field) => {
            const contextValue = this.getFieldValue(String(field).trim(), context);
            return contextValue === undefined ? match : String(contextValue);
          });
        } else {
          resolved[key] = value;
        }
      } else if (typeof value === 'object' && value !== null) {
        resolved[key] = this.resolveToolArgs(value as Record<string, unknown>, context);
      } else {
        resolved[key] = value;
      }
    }

    return resolved;
  }

  private extractContent(context: PlaybookContext): string {
    const metadata = context.metadata;

    if (!metadata) {
      return JSON.stringify(context);
    }

    if (typeof metadata === 'string') {
      return metadata;
    }

    const contentFields = ['content', 'text', 'description', 'body'];
    for (const field of contentFields) {
      if (metadata[field]) {
        return String(metadata[field]);
      }
    }

    return JSON.stringify(metadata);
  }
}

export const playbookEngine = PlaybookEngine.getInstance();
