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
import { getCloudService, type CloudResponse } from '../cloudProviderFactory';
import { playbookModelRouter } from './modelRouter';
import { usePlaybookStore, type PlaybookStore } from '../../store/usePlaybookStore';
import { useAiSettingsStore } from '../../store/useAiSettingsStore';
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

  private constructor() {
    this.modelRouter = playbookModelRouter;
    this.toolExecutor = new ToolExecutor();
    this.eventBus = eventBus;
    this.store = usePlaybookStore.getState();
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

    const enrichedContext: PlaybookContext = {
      ...context,
      trigger: context.trigger || 'manual',
      executionId: `exec_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
    };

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
    executionId: string
  ): Promise<PlaybookExecution> {
    const steps = playbook.steps;
    let stepCount = 0;

    for (let i = 0; i < steps.length; i++) {
      if (stepCount >= this.maxStepsPerExecution) {
        console.warn(`${LOG_PREFIX} Max steps reached, stopping execution`);
        break;
      }

      const step = steps[i];
      console.log(`${LOG_PREFIX} Executing step ${i + 1}/${steps.length}: ${step.name}`);

      this.store.updateExecution(executionId, { currentStepIndex: i });

      try {
        const result = await this.executeStep(step, context, executionId);

        if (result.status === 'waiting_approval') {
          console.log(`${LOG_PREFIX} Step paused for approval: ${step.name}`);
          return this.store.activeExecutions[executionId]!;
        }

        this.store.addStepResult(executionId, result);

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
          return this.store.activeExecutions[executionId]!;
        }

        stepCount++;
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        console.error(`${LOG_PREFIX} Step failed: ${step.name}`, errorMessage);

        const failResult: StepResult = {
          stepId: step.id,
          status: 'failed',
          error: errorMessage,
          timestamp: new Date().toISOString(),
        };

        this.store.addStepResult(executionId, failResult);
        this.store.updateExecutionStatus(executionId, 'failed');

        this.eventBus.emit('playbook:failed', {
          executionId,
          stepId: step.id,
          error: errorMessage,
        });

        return this.store.activeExecutions[executionId]!;
      }
    }

    this.store.updateExecutionStatus(executionId, 'completed');
    this.eventBus.emit('playbook:completed', { executionId, playbookId: playbook.id });

    return this.store.activeExecutions[executionId]!;
  }

  async executeStep(
    step: PlaybookStep,
    context: PlaybookContext,
    executionId: string
  ): Promise<StepResult> {
    try {
      if (step.requiresApproval && step.type !== 'approval') {
        return await this.handleApprovalRequired(step, context, executionId);
      }

      switch (step.type) {
        case 'ai_analysis':
          return await this.executeAiAnalysis(step, context);

        case 'tool_call':
          return await this.executeToolCall(step, context);

        case 'approval':
          return await this.createApprovalRequest(step, context, context.metadata);

        case 'notification':
          return await this.sendNotification(step, context);

        case 'conditional':
          return await this.evaluateConditional(step, context);

        case 'scaffold':
          return await this.executeScaffoldStep(step, context);

        case 'document_scan':
          return await this.executeDocumentScanStep(step, context);

        case 'brief_update':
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
      const cloudService = getCloudService();
      const response: CloudResponse = await cloudService.chat(content, step.config.systemPrompt);
      return {
        stepId: step.id,
        status: 'completed',
        result: response.response,
        timestamp: new Date().toISOString(),
      };
    }
  }

  private async executeToolCall(step: PlaybookStep, context: PlaybookContext): Promise<StepResult> {
    const toolName = step.config.toolName;
    if (!toolName) {
      return {
        stepId: step.id,
        status: 'failed',
        error: 'No toolName specified in step config',
        timestamp: new Date().toISOString(),
      };
    }

    const resolvedArgs = this.resolveToolArgs(step.config.toolArgs || {}, context);

    const toolCall = {
      id: `playbook_${Date.now()}`,
      name: toolName,
      args: resolvedArgs,
    };

    console.log(`${LOG_PREFIX} Executing tool:`, toolCall);

    const execContext = {
      lastCreatedProjectId: context.projectId,
      lastCreatedNoteId: context.noteId,
      // v3.79.23 2b-1 — a playbook the user chose to run is a separately
      // authorized pathway. Scoped to the playbook's project and to the ONE
      // tool this declared step uses; it grants no general write authority.
      mutationAuthority: createSystemAuthority({
        subsystem: 'playbook',
        projectId: context.projectId,
        tools: [toolName],
      }),
    };
    const result: ToolResult = await this.toolExecutor.execute(toolCall, execContext);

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
    data: unknown
  ): Promise<StepResult> {
    const approvalId = `approval_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

    const request: ApprovalRequest = {
      id: approvalId,
      executionId: context.executionId || '',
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
      executionId: context.executionId,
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

  private getFieldValue(field: string, context: PlaybookContext): unknown {
    const parts = field.split('.');
    let value: unknown = context;

    for (const part of parts) {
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
   * Scaffold step — runs scaffold extraction on a project.
   * Auto-applies items with confidence > autoApplyThreshold (default 0.7).
   */
  private async executeScaffoldStep(
    step: PlaybookStep,
    context: PlaybookContext
  ): Promise<StepResult> {
    const projectId = step.config.projectId || context.projectId || '';
    const projectName = step.config.projectName || 'Project';
    const templateId = step.config.templateId;
    const autoApplyThreshold = step.config.autoApplyThreshold ?? 0.7;

    if (!projectId) {
      return {
        stepId: step.id,
        status: 'failed',
        error: 'No projectId specified for scaffold step',
        timestamp: new Date().toISOString(),
      };
    }

    try {
      const { createAndExtractSession, applyScaffoldItems } = await import('../scaffoldSessionService');

      const session = await createAndExtractSession(
        projectId,
        projectName,
        { templateId: templateId as string | undefined },
        (msg) => console.log(`${LOG_PREFIX} [ScaffoldStep] ${msg}`)
      );

      if (session.error) {
        return {
          stepId: step.id,
          status: 'failed',
          error: session.error,
          timestamp: new Date().toISOString(),
        };
      }

      // Auto-apply items above threshold
      const highConfidenceItems = session.pendingItems.filter(
        (item) => item.confidence >= autoApplyThreshold
      );

      let applyResult = null;
      if (highConfidenceItems.length > 0) {
        applyResult = await applyScaffoldItems(
          session,
          highConfidenceItems,
          (msg) => console.log(`${LOG_PREFIX} [ScaffoldStep] ${msg}`)
        );
      }

      const totalItems = session.synthesisResult?.synthesis.allItems.length || 0;
      const appliedCount = highConfidenceItems.length;

      return {
        stepId: step.id,
        status: 'completed',
        result: {
          sessionId: session.id,
          totalItems,
          appliedCount,
          applyResult,
        },
        timestamp: new Date().toISOString(),
      };
    } catch (err) {
      return {
        stepId: step.id,
        status: 'failed',
        error: `Scaffold step failed: ${err instanceof Error ? err.message : String(err)}`,
        timestamp: new Date().toISOString(),
      };
    }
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
      const { updateBriefWithScaffold, updateBriefWithMeeting } = await import('../livingProjectBrief');

      // If scaffold data exists in context, update with scaffold
      if (context.metadata?.scaffoldData) {
        updateBriefWithScaffold(projectId, context.metadata.scaffoldData as any);
      }
      // If meeting data exists in context, update with meeting
      else if (context.metadata?.meetingAnalysis) {
        updateBriefWithMeeting(projectId, context.metadata.meetingAnalysis as any);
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

  async resumeExecution(executionId: string, approvalData?: unknown): Promise<PlaybookExecution> {
    const execution = usePlaybookStore.getState().activeExecutions[executionId];

    if (!execution) {
      throw new Error(`Execution not found: ${executionId}`);
    }

    const playbook = this.getPlaybook(execution.playbookId);
    if (!playbook) {
      throw new Error(`Playbook not found for execution: ${executionId}`);
    }

    console.log(`${LOG_PREFIX} Resuming execution: ${executionId}`);

    const enrichedContext: PlaybookContext = {
      ...execution.context,
      ...(approvalData ? { metadata: { ...execution.context.metadata, approvalData } } : {}),
    };

    this.store.updateExecutionStatus(executionId, 'running');

    return this.runExecution(playbook, enrichedContext, executionId);
  }

  cancelExecution(executionId: string): void {
    this.store.cancelExecution(executionId);
    console.log(`${LOG_PREFIX} Cancelled execution: ${executionId}`);

    this.eventBus.emit('playbook:cancelled', { executionId });
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Approval Flow
  // ─────────────────────────────────────────────────────────────────────────

  requestApproval(step: PlaybookStep, context: PlaybookContext, data: unknown): string {
    const approvalId = `approval_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

    const request: ApprovalRequest = {
      id: approvalId,
      executionId: context.executionId || '',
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
      executionId: context.executionId,
    });

    console.log(`${LOG_PREFIX} Approval requested: ${approvalId}`);

    return approvalId;
  }

  approveStep(executionId: string, stepId: string, modifiedData?: unknown): void {
    const approvals = usePlaybookStore.getState().pendingApprovals;
    const approval = approvals.find((a) => a.executionId === executionId && a.step.id === stepId);

    if (!approval) {
      console.warn(`${LOG_PREFIX} No approval found for step: ${stepId}`);
      return;
    }

    this.store.removeApprovalRequest(approval.id);
    console.log(`${LOG_PREFIX} Approved step: ${stepId}`);

    this.resumeExecution(executionId, modifiedData || approval.data);
  }

  rejectStep(executionId: string, stepId: string): void {
    const approvals = usePlaybookStore.getState().pendingApprovals;
    const approval = approvals.find((a) => a.executionId === executionId && a.step.id === stepId);

    if (!approval) {
      console.warn(`${LOG_PREFIX} No approval found for step: ${stepId}`);
      return;
    }

    this.store.removeApprovalRequest(approval.id);
    this.store.updateExecutionStatus(executionId, 'cancelled');

    console.log(`${LOG_PREFIX} Rejected step: ${stepId}`);

    this.eventBus.emit('playbook:rejected', { executionId, stepId });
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
   */
  async evaluateThresholds(observations: import('../autonomousAgent/types').AgentObservation[]): Promise<void> {
    const thresholdPlaybooks = this.listPlaybooks().filter(
      (p) => p.enabled && p.trigger.type === 'threshold' && p.trigger.config.threshold
    );

    if (thresholdPlaybooks.length === 0) return;

    const now = Date.now();

    for (const observation of observations) {
      for (const playbook of thresholdPlaybooks) {
        const cooldownKey = `${playbook.id}:${observation.projectId}`;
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
          });
        } catch (err) {
          console.error(`${LOG_PREFIX} Threshold-triggered execution failed: ${playbook.name}`, err);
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
    if (AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED) {
      console.warn(
        `${LOG_PREFIX} Automatic scheduled execution is quarantined in this build — ` +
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
    if (AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED) return;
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
    // the only path in this build.
    if (AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED) {
      console.log(`${LOG_PREFIX} Automatic event execution is quarantined — ignoring ${eventType}`);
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
    if (AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED) return;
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
      if (typeof value === 'string' && value.startsWith('{') && value.endsWith('}')) {
        const fieldName = value.slice(1, -1);
        const contextValue = this.getFieldValue(fieldName, context);
        resolved[key] = contextValue !== undefined ? contextValue : value;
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
