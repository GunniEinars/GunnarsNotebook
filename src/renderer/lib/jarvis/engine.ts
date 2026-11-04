/**
 * The JARVIS workflow engine.
 *
 * One engine, one executor. This module orchestrates work; it does not add a
 * second assistant, a second tool layer or a second approval queue:
 *
 *   • analysis workers  — bounded cloud calls with NO tools, read-only by
 *                         construction (`worker.ts`)
 *   • synthesis         — one bounded parent call that may only write CONTENT
 *                         for action steps the app already settled
 *   • actions           — executed by the parent through `toolExecutor`, under
 *                         the authority derived from the ORIGINAL user request,
 *                         with the existing lifecycle, envelope, approval and
 *                         read-back gates unchanged
 *
 * Durability: every checkpoint replaces one `app_state` document. A restart
 * pauses in-flight runs; completed analysis and synthesis steps are reused. A
 * write that was in flight is never retried automatically.
 *
 * Supervision: `eventBus`'s existing minute heartbeat calls `supervise()`. There
 * is no second scheduler.
 */

import { appError, appLog, appWarn } from '../../store/useLogStore';
import { useAiSettingsStore } from '../../store/useAiSettingsStore';
import { eventBus } from '../eventBus';
import { tauriAdapter } from '../tauriAdapter';
import {
  createCloudServiceFor,
  getCloudServiceWithFallback,
  type CloudService,
} from '../cloudProviderFactory';
import {
  isTurnCloudAuthorizationActive,
  type CloudRecipient,
  type TurnCloudAuthorization,
} from '../cloudConsent';
import {
  authorizeFeatureCloudDispatch,
  featureCloudService,
} from '../featureCloudConsent';
import { toolExecutor, renderBlocksForModel, type ExecutionContext, type ToolResult } from '../toolExecutor';
import { wasApplied } from '../toolOutcome';
import { artifactService } from '../artifacts/service';
import { classifyTurn } from '../atlasRuntime/intent';
import { preflightEntities, preflightProject, type ResolvedEntity } from '../atlasRuntime/entityPreflight';
import { resolveChatMutationAuthority, resolveArtifactMutationGrants } from '../atlasRuntime/chatAuthority';
import { createChatMutationAuthority } from '../atlasRuntime/mutationAuthority';
import { deriveWriteEnvelope } from '../atlasRuntime/writeEnvelope';
import { deriveTurnMutationPolicy } from '../atlasRuntime/turnPolicy';
import { findExplicitWriteCandidates } from '../atlasRuntime/writeBasis';
import { approvalFingerprint } from '../humanApproval';
import { CancellationToken } from '../autonomousAgent/cancellation';
import {
  buildJarvisPlan,
  describeJarvisRequest,
  digestUserMessage,
  instantiateSteps,
  isExplicitOfflineRequest,
  planProgress,
  runtimeIntegrityIssue,
  validateJarvisPlan,
} from './plan';
import { splitInstructionAndContent } from './instructionBoundary';
import { jarvisWriteAuthority } from './writeInstructionLead';
import { planIntegrityDigest, restoredRunScopeIssues, withholdStoredSynthesis } from './runIntegrity';
import { loadJarvisRuns, persistJarvisRuns, recoverJarvisRunsOnBoot } from './store';
import { runAnalysisWorker, workerModeForStep } from './worker';
import {
  dispatchedForAccounting,
  finalizeLocalAttempt,
  localAttemptLimits,
  localDispatchRefusal,
  localResumeRefusal,
  reserveLocalAttempt,
} from './attemptLedger';
import { describeContradiction, detectSourceContradictions } from './contradictions';
import {
  allowedSynthesisIds,
  buildSynthesisPrompt,
  composeLocalEvidenceSummary,
  parseSynthesisReply,
  verifyAnswerReferences,
} from './synthesis';
import {
  createLocalWorkerTransport,
  type JarvisWorkerTransport,
} from './transport';
import {
  JARVIS_LIMITS,
  type JarvisActionRecord,
  type JarvisApprovalOutcome,
  type JarvisAttemptRecord,
  type JarvisDispatchState,
  type JarvisRun,
  type JarvisRunStatus,
  type JarvisRunSummary,
  type JarvisRuntimeIntent,
  type JarvisSource,
  type JarvisSourceCoverage,
  type JarvisStep,
  type JarvisUsage,
  type JarvisWorkerRuntime,
  type StartJarvisWorkflowInput,
  type JarvisStartResult,
} from './types';

export interface JarvisCloudAuthorizationInput {
  /** Stable identity for this request, used only as the feature-scope subject. */
  runKey: string;
  projectId?: string | null;
  projectName?: string;
  /** `interactive` only when a real UI surface is waiting for the run. */
  surface: 'interactive' | 'headless';
  /**
   * The source/goal content the user is authorizing (bounded). This is a
   * representative content binding for the run, not a per-worker payload
   * fingerprint; liveness + recipient scope are re-checked at every dispatch.
   */
  content: string;
  /** The prepared messages the prompt names (bounded). */
  payload: Array<{ role: string; content: string }>;
}

export interface JarvisCloudAuthorizationGrant {
  allowed: boolean;
  reason?: string;
  authorization?: TurnCloudAuthorization;
  recipients?: CloudRecipient[];
}

export interface JarvisEngineDeps {
  /** Returns the cloud service workers and synthesis use. */
  cloud?: () => CloudService;
  /** Whether a cloud provider is allowed for this install (explicit Local says no). */
  cloudAllowed?: () => { ok: boolean; reason?: string };
  /**
   * P1-02a — the ONE cloud-consent gate for a JARVIS cloud run. The production
   * default asks the shared consent prompt (interactive) or fails closed
   * (headless). An injected `cloud` is the explicit TEST seam: it substitutes
   * the provider AND the gate together, exactly as `repair.ts` does with its
   * injected `service`. Production (`jarvisEngine`) injects neither, so every
   * real cloud run passes the gate.
   */
  authorizeCloud?: (
    input: JarvisCloudAuthorizationInput
  ) => Promise<JarvisCloudAuthorizationGrant>;
  /**
   * The OFFLINE read-only transport. Cloud never uses it; a local run never
   * falls back to cloud if it is missing or fails.
   */
  localTransport?: () => JarvisWorkerTransport;
  executeTool?: (toolCall: { id: string; name: string; args: Record<string, unknown> }, context: ExecutionContext) => Promise<ToolResult>;
  persist?: (runs: JarvisRun[]) => Promise<boolean>;
  load?: () => Promise<JarvisRun[]>;
  invoke?: (command: string, args?: Record<string, unknown>) => Promise<any>;
  listArtifacts?: (projectId: string) => Promise<Array<{ id: string; title: string; projectId?: string }>>;
  getArtifact?: (id: string) => Promise<any>;
  listPublications?: (artifactId: string) => Promise<any[]>;
  listRevisions?: (artifactId: string) => Promise<any[]>;
  now?: () => number;
  /** Injected for deterministic tests; defaults to a real CancellationToken. */
  createToken?: (runId: string, onChange: (status: unknown) => void) => CancellationToken;
}

type Listener = (runs: JarvisRun[]) => void;

/**
 * Sixth-gate M1. `unloaded` is the pre-boot state and is treated exactly like
 * `restoring`: a surface sees an explicit non-ready state, never a run whose
 * restored attribution has not been verified.
 */
export type JarvisRestorePhase = 'unloaded' | 'restoring' | 'ready';

function emptyUsage(): JarvisUsage {
  return {
    requests: 0,
    attempts: 0,
    providerAttempts: 0,
    workerBudgetAttempts: 0,
    recoveryAttempts: 0,
    recoveryOverflowAttempts: 0,
    preDispatchCancellations: 0,
    attemptLedger: [],
    inputTokens: 0,
    outputTokens: 0,
    estimatedCostUsd: 0,
  };
}

/**
 * What a persisted read-back established. The ids are EVIDENCE: a restored run
 * may credit a write only when its durable execution attestation names the same
 * ids and those records still exist.
 */
interface VerifiedEffect {
  ok: true;
  id?: string;
  detail?: string;
  artifactId?: string;
  publicationId?: string;
  revisionId?: string;
  resultId?: string;
}

interface ActionAttestation {
  runId: string;
  /** Present on the engine's own record; the approval execution row binds by run+tool+fingerprint. */
  stepId?: string;
  tool: string;
  fingerprint: string;
  resultId?: string;
  artifactId?: string;
  publicationId?: string;
  revisionId?: string;
  at: number;
}

function mergeUsage(target: JarvisUsage, add: JarvisUsage): void {
  target.requests += add.requests;
  target.inputTokens += add.inputTokens;
  target.outputTokens += add.outputTokens;
  target.estimatedCostUsd += add.estimatedCostUsd;
  // Only when the provider actually reported the split — an unknown split is
  // not zero, and a zero here would claim reasoning was measured.
  if (add.reasoningTokens !== undefined) {
    target.reasoningTokens = (target.reasoningTokens ?? 0) + add.reasoningTokens;
  }
}

function defaultCloudAllowed(): { ok: boolean; reason?: string } {
  try {
    const provider = useAiSettingsStore.getState().aiProvider;
    if (provider === 'ollama') {
      return {
        ok: false,
        reason:
          'JARVIS multi-worker analysis needs a cloud provider. This install is set to Local only, so no cloud credit is spent behind your back. Switch to Hybrid or Cloud in Settings → AI.',
      };
    }
  } catch {
    /* no store: cloud policy is the caller's */
  }
  return { ok: true };
}

function defaultCloud(): CloudService {
  // DeepSeek Direct is the documented initial preference for the worker fleet.
  try {
    const deepseek = createCloudServiceFor('deepseek');
    if (deepseek.isConfigured()) return deepseek;
  } catch {
    /* fall through */
  }
  return getCloudServiceWithFallback();
}

/**
 * P1-02a — the production cloud-consent gate for one JARVIS run.
 *
 * A JARVIS run is started by an explicit operator turn, so its workers may be
 * interactive. The gate still asks through the ONE consent store: a feature
 * request is bound to the provider/model/endpoint list, the project and a hash
 * of the exact content the workers will receive. An explicit Local selection,
 * a denial, an expired/revoked grant or a headless caller fails closed.
 */
async function defaultAuthorizeJarvisCloud(
  input: JarvisCloudAuthorizationInput
): Promise<JarvisCloudAuthorizationGrant> {
  const gate = await authorizeFeatureCloudDispatch({
    feature: 'jarvis_workflow',
    subjectId: input.runKey,
    projectId: input.projectId ?? null,
    projectName: input.projectName,
    surface: input.surface,
    content: input.content,
    payload: input.payload,
    // Deliberately NO reuse of the enclosing chat turn's grant. A chat grant
    // authorized a chat payload; a JARVIS run sends a different, larger set of
    // worker prompts. Reusing it would widen the proven payload, so the run
    // always obtains its own per-run feature grant (or fails closed).
    authorization: null,
  });
  if (!gate.allowed) return { allowed: false, reason: gate.notice };
  return {
    allowed: true,
    authorization: gate.authorization,
    recipients: gate.recipients,
  };
}

function withTimeout<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  outer?: AbortSignal
): Promise<T> {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  outer?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (outer?.aborted) controller.abort();
  return operation(controller.signal).finally(() => {
    clearTimeout(timer);
    outer?.removeEventListener('abort', onAbort);
  });
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * A cheap, deliberately conservative prompt-size estimate for the LOCAL budget.
 * It is computed before prefill so a run cannot exceed its persisted token
 * ceiling by discovering the answer. Three characters per token is deliberate:
 * Icelandic compounds tokenise worse than English, and an estimate that is
 * lower than reality would let the run exceed its ceiling before the measured
 * count arrives. The extra 16 covers message framing. Measured provider counts
 * are recorded separately in `usage.inputTokens`.
 */
function estimatePromptTokens(system: string, user: string): number {
  return (
    Math.ceil(
      (String(system ?? '').length + String(user ?? '').length) /
        JARVIS_LIMITS.localPromptCharsPerToken
    ) + 16
  );
}

function rowExcerpt(row: Record<string, any>, keys: string[]): string {
  const parts: string[] = [];
  for (const key of keys) {
    const v = row?.[key];
    if (v == null || v === '') continue;
    const text = typeof v === 'string' ? v : String(v);
    if (!text.trim()) continue;
    parts.push(`${key}: ${text.trim().slice(0, 900)}`);
  }
  return parts.join('\n');
}

export class JarvisEngine {
  private readonly deps: Required<Pick<JarvisEngineDeps, 'persist' | 'load' | 'invoke'>> &
    Omit<JarvisEngineDeps, 'persist' | 'load' | 'invoke'>;
  private runs = new Map<string, JarvisRun>();
  private listeners = new Set<Listener>();
  private tokens = new Map<string, CancellationToken>();
  private aborts = new Map<string, Set<AbortController>>();
  private pauseRequested = new Set<string>();
  private driving = new Set<string>();
  private drivePromises = new Map<string, Promise<void>>();
  private loading: Promise<void> | null = null;
  private loaded = false;
  /**
   * Sixth-gate M1 — restored state may not be published until every integrity
   * and attribution check has finished. `restoring` is the explicit state a
   * surface renders while `ensureLoaded` validates; `unloaded` behaves the same
   * way (nothing to show yet), and `ready` is the only state where `get`/`list`
   * expose a run.
   */
  private restorePhase: JarvisRestorePhase = 'unloaded';
  /**
   * FINAL H2/M1 — if restoration fails unexpectedly AFTER runs were loaded, the
   * partially validated set must never be published. It is cleared, this records
   * why, and `ready` then means "restoration settled", not "every run verified".
   */
  private restoreError: string | null = null;
  private writeChain: Promise<boolean> = Promise.resolve(true);
  private supervisorBound = false;
  private now: () => number;
  /**
   * P1-02a — the live cloud authorization for each run, held in MEMORY only.
   *
   * It is deliberately not a field on `JarvisRun`: the run is serialized to
   * `app_state`, and persisting a 30-minute grant (or its grant id) would turn
   * a temporary permission into a durable credential. A restart therefore has
   * no authorization, which is exactly what blocks a resumed cloud run.
   */
  private readonly runAuthorizations = new Map<string, TurnCloudAuthorization>();
  /** True when `cloud` was injected: the explicit test/qualification seam. */
  private readonly cloudInjected: boolean;
  private readonly authorizeCloud: (
    input: JarvisCloudAuthorizationInput
  ) => Promise<JarvisCloudAuthorizationGrant>;

  constructor(deps: JarvisEngineDeps = {}) {
    this.deps = {
      persist: deps.persist ?? persistJarvisRuns,
      load: deps.load ?? loadJarvisRuns,
      invoke: deps.invoke ?? ((command, args) => tauriAdapter.invoke(command, args)),
      cloud: deps.cloud ?? defaultCloud,
      cloudAllowed: deps.cloudAllowed ?? defaultCloudAllowed,
      localTransport:
        deps.localTransport ??
        (() =>
          createLocalWorkerTransport({
            invoke: deps.invoke ?? ((command, args) => tauriAdapter.invoke(command, args)),
          })),
      executeTool:
        deps.executeTool ??
        ((toolCall, context) => toolExecutor.execute(toolCall as any, context)),
      listArtifacts: deps.listArtifacts ?? ((projectId) => artifactService.list(projectId)),
      getArtifact: deps.getArtifact ?? ((id) => artifactService.getDocument(id)),
      listPublications: deps.listPublications ?? ((artifactId) => artifactService.listPublications(artifactId)),
      listRevisions: deps.listRevisions ?? ((artifactId) => artifactService.listRevisions(artifactId)),
      now: deps.now,
      createToken: deps.createToken,
    };
    this.now = deps.now ?? (() => Date.now());
    this.cloudInjected = deps.cloud !== undefined;
    // An injected provider is the explicit test seam (it substitutes the
    // provider and the gate together). Production injects neither, so the real
    // consent gate below is used for every run.
    this.authorizeCloud =
      deps.authorizeCloud ??
      (deps.cloud ? async () => ({ allowed: true }) : defaultAuthorizeJarvisCloud);
  }

  /**
   * Resolve the provider for a cloud run. In production the run must still hold
   * a LIVE authorization; the returned service re-checks it before every
   * request and pins the request to the grant's recipient list.
   */
  private cloudForRun(run: JarvisRun): CloudService {
    if (this.cloudInjected) return this.deps.cloud?.() ?? defaultCloud();
    const authorization = this.runAuthorizations.get(run.id);
    if (!authorization || !isTurnCloudAuthorizationActive(authorization)) {
      throw new Error(
        'The cloud authorization for this workflow is no longer live (it may have expired, been revoked, or been lost when the app restarted), so no provider request was sent. Start a new workflow from your current instruction.'
      );
    }
    if (!authorization.recipients || authorization.recipients.length === 0) {
      throw new Error(
        'The cloud authorization for this workflow does not name an authorized destination, so no provider request was sent.'
      );
    }
    return featureCloudService({
      allowed: true,
      basis: 'operation-authorization',
      authorization,
      recipients: authorization.recipients,
    });
  }

  /** Drop the in-memory grant when a run ends. It is never persisted. */
  private forgetRunAuthorization(runId: string): void {
    this.runAuthorizations.delete(runId);
  }

  // ── Lifecycle / inspection ─────────────────────────────────────────────────

  async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    if (this.loading) return this.loading;
    // Sixth-gate M1 — the WHOLE asynchronous restore runs in this phase. No
    // listener, `get()` or `list()` may observe a restored run until it ends.
    this.restorePhase = 'restoring';
    this.loading = (async () => {
      try {
        const stored = await this.deps.load();
        const { runs, recovered } = recoverJarvisRunsOnBoot(stored);
        for (const run of runs) this.runs.set(run.id, run);
        // FIFTH GATE — `deps.load` is an injection point, so a caller can supply
        // runs that did not pass through `parseJarvisRuns`. Project/source
        // consistency is enforced here too, BEFORE any worker or approval
        // reconciliation, so a project-scoped plan without a run project (or a
        // project-labelled source without one) can never reach a provider.
        let scopeInvalidated = false;
        for (const run of runs) {
          const scopeIssues = restoredRunScopeIssues(run);
          if (scopeIssues.length === 0) continue;
          scopeInvalidated = true;
          run.status = 'failed';
          run.completedAt = this.now();
          run.integrityIssues = [...(run.integrityIssues ?? []), ...scopeIssues].slice(0, 20);
          run.error =
            `Stored workflow rejected on load: ${run.integrityIssues.slice(0, 3).join('; ')}. ` +
            'Nothing was sent to a provider and nothing was executed.';
          withholdStoredSynthesis(run);
          for (const step of Object.values(run.steps)) {
            if (['pending', 'running', 'awaiting_approval'].includes(step.status)) {
              step.status = 'failed';
              step.completedAt = this.now();
              step.error = 'Not executed: stored project/source scope is inconsistent.';
            }
          }
        }
        // M2 — a stored `applied` action is a CLAIM, not proof. Verify it
        // against the application's durable execution ledger before ANY surface
        // can render it as done. This runs before approval reconciliation.
        await this.revalidateRestoredWriteAttribution();
        if (scopeInvalidated) await this.checkpoint();
        if (recovered.length > 0) {
          appLog('[Jarvis]', `${recovered.length} workflow(s) paused after an application restart`, {
            recovered,
          });
          await this.checkpoint();
        }
        // A restored write-capable run cannot be re-authorised from its own
        // record. Its pending approval must be withdrawn too: leaving the card
        // would let a later click perform the write the recovery refused.
        let withdrewApproval = false;
        for (const run of runs) {
          if (run.recoveryStatus !== 'reauthorization-required') continue;
          for (const action of run.actions) {
            if (action.approvalId) {
              const removal = await this.removeApproval(action.approvalId);
              if (!removal.ok) {
                run.error =
                  `${run.error ?? ''} The approval row could not be removed from the queue; ` +
                  'it cannot execute because the run is no longer waiting on it.'.trim();
              }
              withdrewApproval = true;
            }
          }
        }
        if (withdrewApproval) await this.checkpoint();
        // An approval is a separate durable state machine. A restored run that
        // was waiting on one is reconciled ONLY against its durable execution
        // attestation: an existing publication is not proof that THIS approval
        // applied, and the editable card fields are not evidence.
        //
        // INTERNAL, already-loaded reconciliation: calling the public method
        // here would await `this.loading` (the promise currently executing) and
        // deadlock. This is why `ensureLoaded` never self-awaits.
        if (runs.some((run) => run.status === 'awaiting_approval')) {
          await this.reconcileAwaitingApprovalsLoaded();
        }
        // If a restored approval was GENUINELY still pending after that
        // reconciliation, the stored record is not authority for it. Invalidate
        // the run and withdraw the card before any surface can act on it.
        await this.finalizeRestoredAuthority();
        this.loaded = true;
      } catch (e) {
        // FINAL H2/M1 — an unexpected exception between loading and validation
        // used to publish whatever happened to be in `this.runs` (a stored
        // `completed`/`applied` claim whose attribution check never ran). Clear
        // the unverified set so `ready` cannot expose it, keep a truthful error,
        // and do NOT retry anything: a historical write is never re-executed.
        this.runs.clear();
        this.restoreError = e instanceof Error ? e.message : String(e);
        this.loaded = true;
        appError('[Jarvis]', 'Workflow store could not be loaded; restored runs were withheld', {
          error: this.restoreError,
        });
      } finally {
        // Only NOW is the restored state publishable. One emit carries the
        // fully validated snapshot; everything above ran with `emit()` inert.
        this.restorePhase = 'ready';
        this.emit();
        this.loading = null;
      }
    })();
    return this.loading;
  }

  /**
   * M2 — restored write attribution.
   *
   * `app_state` is editable. `approvalRequestedAt`, `approvalTargetRevisionId`,
   * `resultId` and an action's `applied` status are therefore CLAIMS. A write is
   * credited after a restart only when the application's durable execution
   * ledger (`agent_action_log`, written by the approval execution path or by
   * this engine after a verified read-back) contains a matching attestation AND
   * the persisted record it names still exists in the run's project.
   *
   * No cryptographic provenance is introduced: the ledger is the existing
   * SQLite record, not an editable app_state field.
   */
  private async revalidateRestoredWriteAttribution(): Promise<void> {
    let changed = false;
    for (const run of this.runs.values()) {
      let unverified = false;
      const verifiedStepIds = new Set<string>();
      const applied = run.actions.filter((action) => action.status === 'applied');

      // (1) Every stored `applied` record is a CLAIM. Verify it against the
      // durable execution attestation and the persisted effect.
      for (const record of applied) {
        const step = run.steps[record.stepId];
        const verified = step
          ? await this.verifyFromAttestation(run, step, record)
          : { ok: false as const, reason: 'the action step is missing' };
        if (verified.ok) {
          // Refresh the read-back with what the durable evidence establishes;
          // the stored read-back text is not authority.
          record.resultId = verified.resultId ?? verified.id ?? record.resultId;
          record.readBack = verified.detail;
          verifiedStepIds.add(record.stepId);
          continue;
        }
        unverified = true;
        record.status = 'refused';
        record.summary =
          `This restored write could not be attributed to a durable execution record (${verified.reason}). ` +
          'It is not presented as applied. Nothing was executed by this recovery.';
        if (step) {
          step.status = 'failed';
          step.completedAt = this.now();
          step.error = record.summary;
        }
      }

      // (2) FIFTH GATE — the mirror image. A step recorded as a COMPLETED write
      // must have exactly one attributed `applied` record. Before this check a
      // record list could be emptied (`actions: []`) while the step still said
      // `completed`, and the restored run presented a write as done that no
      // durable evidence established. A completed action step with no record is
      // deterministically a failed restoration; the historical write is NEITHER
      // retried NOR executed.
      for (const step of Object.values(run.steps)) {
        if (step.kind !== 'action' || step.status !== 'completed') continue;
        const records = run.actions.filter(
          (record) => record.stepId === step.id && record.status === 'applied'
        );
        if (records.length !== 1) {
          unverified = true;
          step.status = 'failed';
          step.completedAt = this.now();
          step.error =
            `This restored action step is marked completed but ` +
            (records.length === 0
              ? 'has no applied action record. '
              : `has ${records.length} applied action records. `) +
            'It is not presented as done and is NOT retried automatically. Nothing was executed by this recovery.';
          continue;
        }
        if (!verifiedStepIds.has(step.id)) {
          unverified = true;
          step.status = 'failed';
          step.completedAt = this.now();
          step.error =
            'This restored action step is marked completed but its durable execution attestation could not be verified. ' +
            'It is not presented as done and is NOT retried automatically. Nothing was executed by this recovery.';
        }
      }

      if (!unverified) continue;
      run.status = 'failed';
      run.completedAt = this.now();
      run.error =
        'The stored workflow claimed a write that its durable execution record cannot establish. ' +
        'Nothing was executed by this recovery; inspect the target before retrying.';
      run.integrityIssues = [
        ...(run.integrityIssues ?? []),
        'a restored action step or applied action could not be attributed to a durable execution attestation',
      ].slice(0, 20);
      // A synthesis written before execution must not keep claiming a result
      // the application cannot verify.
      if (run.synthesis) {
        run.synthesis = {
          ...run.synthesis,
          summary: '',
          answer:
            'This stored workflow claimed a write that could not be verified after restart, so its stored summary is not presented as verified. Nothing was executed by this recovery.',
          contradictions: [],
          uncertainties: [],
          verifiedEvidence: 0,
        };
      }
      changed = true;
    }
    if (changed) {
      this.emit();
      await this.checkpoint();
    }
  }

  private async readAttestationRow(id: string): Promise<Record<string, any> | null> {
    try {
      const rows = await this.deps.invoke('agent_log_list', { id, limit: 1 });
      if (!Array.isArray(rows) || rows.length === 0) return null;
      return (rows[0] ?? null) as Record<string, any> | null;
    } catch (e) {
      appWarn('[Jarvis]', 'A durable execution record could not be read', { id, error: String(e) });
      return null;
    }
  }

  private parseAttestation(row: Record<string, any> | null): ActionAttestation | null {
    if (!row || typeof row.argsSummary !== 'string') return null;
    try {
      const parsed = JSON.parse(row.argsSummary) as Partial<ActionAttestation>;
      if (!parsed || typeof parsed !== 'object') return null;
      if (typeof parsed.runId !== 'string') return null;
      if (typeof parsed.tool !== 'string' || typeof parsed.fingerprint !== 'string') return null;
      return {
        runId: parsed.runId,
        ...(typeof parsed.stepId === 'string' ? { stepId: parsed.stepId } : {}),
        tool: parsed.tool,
        fingerprint: parsed.fingerprint,
        ...(typeof parsed.resultId === 'string' ? { resultId: parsed.resultId } : {}),
        ...(typeof parsed.artifactId === 'string' ? { artifactId: parsed.artifactId } : {}),
        ...(typeof parsed.publicationId === 'string' ? { publicationId: parsed.publicationId } : {}),
        ...(typeof parsed.revisionId === 'string' ? { revisionId: parsed.revisionId } : {}),
        at: Number(parsed.at) || 0,
      };
    } catch {
      return null;
    }
  }

  /**
   * The durable attestation for THIS action. The approval execution path writes
   * `jarvis-exec:<approvalId>`; this engine writes
   * `jarvis-action:<runId>:<stepId>`. Either is authoritative when its tool,
   * argument fingerprint, run, step and persisted result all agree.
   */
  private async findActionAttestation(
    run: JarvisRun,
    step: JarvisStep,
    record: JarvisActionRecord
  ): Promise<ActionAttestation | null> {
    const keys = [
      ...(record.approvalId ? [`jarvis-exec:${record.approvalId}`] : []),
      `jarvis-action:${run.id}:${step.id}`,
    ];
    const expectedFingerprint = approvalFingerprint(record.toolName, this.actionArgsFor(run, step));
    for (const key of keys) {
      const approvalKey = key.startsWith('jarvis-exec:');
      const row = await this.readAttestationRow(key);
      if (row && row.result !== 'applied') continue;
      const attestation = this.parseAttestation(row);
      if (!attestation) continue;
      if (attestation.runId !== run.id) continue;
      // The engine record names its step; the approval execution row is bound
      // by run + tool + argument fingerprint (it cannot know the step id).
      if (approvalKey ? attestation.stepId && attestation.stepId !== step.id : attestation.stepId !== step.id) {
        continue;
      }
      if (attestation.tool !== record.toolName) continue;
      if (attestation.fingerprint !== expectedFingerprint) continue;
      if (row && row.toolName && String(row.toolName) !== record.toolName) continue;
      return attestation;
    }
    return null;
  }

  /** Verify a persisted effect against its durable attestation and the record. */
  private async verifyFromAttestation(
    run: JarvisRun,
    step: JarvisStep,
    record: JarvisActionRecord
  ): Promise<VerifiedEffect | { ok: false; reason: string }> {
    const attestation = await this.findActionAttestation(run, step, record);
    if (!attestation) {
      return {
        ok: false,
        reason: 'no durable execution attestation matches this action',
      };
    }
    if (record.toolName === 'publish_artifact') {
      const artifactId = attestation.artifactId ?? '';
      const publicationId = attestation.publicationId ?? '';
      if (!artifactId || !publicationId) {
        return { ok: false, reason: 'the execution record did not name the publication' };
      }
      const doc = this.deps.getArtifact ? await this.deps.getArtifact(artifactId).catch(() => null) : null;
      if (!doc?.detail?.summary?.id) return { ok: false, reason: 'the document is not on record' };
      if (run.projectId && doc.detail.summary.projectId !== run.projectId) {
        return { ok: false, reason: 'the document belongs to another project' };
      }
      const publications = this.deps.listPublications
        ? await this.deps.listPublications(artifactId).catch(() => [])
        : [];
      const match: any = publications.find((p: any) => String(p?.id ?? '') === publicationId);
      if (!match) return { ok: false, reason: 'the publication is not on the document record' };
      if (attestation.revisionId && String(match.revisionId ?? '') !== attestation.revisionId) {
        return { ok: false, reason: 'the publication was made from a different revision' };
      }
      return {
        ok: true,
        id: artifactId,
        artifactId,
        publicationId,
        revisionId: String(match.revisionId ?? ''),
        resultId: artifactId,
        detail: `Read back publication ${match.documentRevision ?? match.label ?? match.id} (${match.fileName ?? 'file'}).`,
      };
    }
    if (record.toolName === 'create_artifact' || record.toolName === 'edit_artifact') {
      const artifactId = attestation.artifactId ?? '';
      const revisionId = attestation.revisionId ?? '';
      if (!artifactId || !revisionId) {
        return { ok: false, reason: 'the execution record did not name the document revision' };
      }
      const doc = this.deps.getArtifact ? await this.deps.getArtifact(artifactId).catch(() => null) : null;
      if (!doc?.detail?.summary?.id) return { ok: false, reason: 'the document is not on record' };
      if (run.projectId && doc.detail.summary.projectId !== run.projectId) {
        return { ok: false, reason: 'the document belongs to another project' };
      }
      const revisions = this.deps.listRevisions
        ? await this.deps.listRevisions(artifactId).catch(() => [])
        : [];
      if (!revisions.some((revision: any) => String(revision?.id ?? '') === revisionId)) {
        return { ok: false, reason: 'the named revision does not exist on the document record' };
      }
      return {
        ok: true,
        id: artifactId,
        artifactId,
        revisionId,
        resultId: artifactId,
        detail: `Read back "${doc.detail.summary.title}" at revision ${doc.detail.summary.currentRevisionNumber ?? '?'}.`,
      };
    }
    if (record.toolName === 'create_task' || record.toolName === 'update_task') {
      const resultId = attestation.resultId ?? '';
      if (!resultId) return { ok: false, reason: 'the execution record did not name the task' };
      const row = await this.deps.invoke('task:get', { id: resultId }).catch(() => null);
      if (!row || row.id !== resultId) return { ok: false, reason: 'the task is not on record' };
      if (run.projectId && row.projectId && row.projectId !== run.projectId) {
        return { ok: false, reason: 'the task belongs to another project' };
      }
      return { ok: true, id: resultId, resultId, detail: `Read back task "${row.title}" (${row.status}).` };
    }
    return { ok: false, reason: 'the tool has no persisted effect to verify' };
  }

  /**
   * Write the engine's own durable evidence after a verified read-back. The id
   * is deterministic so a retry/restart REPLACES it rather than accumulating.
   */
  private async recordActionAttestation(
    run: JarvisRun,
    step: JarvisStep,
    record: JarvisActionRecord,
    verified: VerifiedEffect
  ): Promise<void> {
    const payload: ActionAttestation = {
      runId: run.id,
      stepId: step.id,
      tool: record.toolName,
      fingerprint: approvalFingerprint(record.toolName, this.actionArgsFor(run, step)),
      ...(verified.resultId ? { resultId: verified.resultId } : {}),
      ...(verified.artifactId ? { artifactId: verified.artifactId } : {}),
      ...(verified.publicationId ? { publicationId: verified.publicationId } : {}),
      ...(verified.revisionId ? { revisionId: verified.revisionId } : {}),
      at: this.now(),
    };
    try {
      await this.deps.invoke('agent_log_add', {
        entry: {
          id: `jarvis-action:${run.id}:${step.id}`,
          timestamp: this.now(),
          projectId: run.projectId ?? '',
          projectName: run.projectName ?? '',
          goalId: `jarvis:${run.id}`,
          toolName: record.toolName,
          argsSummary: JSON.stringify(payload),
          result: 'applied',
          resultSummary: String(verified.detail ?? '').slice(0, 500),
          relatedTaskId: verified.resultId ?? null,
          reasoning: 'JARVIS action executed by the parent after a verified read-back.',
        },
      });
    } catch (e) {
      appError('[Jarvis]', 'A durable action attestation could not be written', {
        runId: run.id,
        stepId: step.id,
        error: String(e),
      });
    }
  }

  private async finalizeRestoredAuthority(): Promise<void> {
    let changed = false;
    for (const run of this.runs.values()) {
      if (!run.requiresReauthorization) continue;
      if (['completed', 'failed', 'cancelled'].includes(run.status)) continue;
      const writeCapable =
        run.plan.steps.some((step) => step.kind === 'action') ||
        Object.values(run.steps).some((step) => step.kind === 'action');
      if (!writeCapable) continue;
      run.status = 'failed';
      run.completedAt = this.now();
      run.recoveryStatus = 'reauthorization-required';
      run.error =
        `${run.authorizationInvalidationReason || 'Restored write authority was not re-established.'} ` +
        'Nothing was executed by this recovery.';
      for (const step of Object.values(run.steps)) {
        if (['pending', 'running', 'awaiting_approval'].includes(step.status)) {
          step.status = 'failed';
          step.completedAt = this.now();
          step.error = 'Not resumed: restored write authority was not re-established. Nothing was executed.';
        }
      }
      for (const action of run.actions) {
        if (action.status === 'awaiting_approval' || action.status === 'pending') {
          action.status = 'refused';
          action.summary = 'Not resumed after restart: the stored approval is not authority. Nothing was executed.';
          const removal = await this.removeApproval(action.approvalId);
          if (!removal.ok) {
            run.error =
              `${run.error} The approval row could not be removed; it remains non-executable because the run is failed.`.trim();
          }
        }
      }
      changed = true;
    }
    if (changed) {
      this.emit();
      await this.checkpoint();
    }
  }

  /**
   * Sixth-gate M1 — the explicit restore state. A surface renders
   * "restoring" rather than an empty list, so absence and validation are
   * distinguishable.
   */
  getRestorePhase(): JarvisRestorePhase {
    return this.restorePhase;
  }

  isRestoring(): boolean {
    return this.restorePhase !== 'ready';
  }

  /** FINAL H2/M1 — a truthful reason when restored runs were withheld. */
  getRestoreError(): string | null {
    return this.restoreError;
  }

  /**
   * The internal snapshot. Used by persistence/reconciliation, which must run
   * while `restorePhase` is still `restoring`. NEVER exposed to a surface; the
   * public `list()` is the visibility boundary.
   */
  private allRuns(): JarvisRun[] {
    return Array.from(this.runs.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  list(): JarvisRun[] {
    // No restored run is visible until attribution/integrity validation ends.
    if (this.restorePhase !== 'ready') return [];
    return this.allRuns();
  }

  get(runId: string): JarvisRun | undefined {
    if (this.restorePhase !== 'ready') return undefined;
    const run = this.runs.get(runId);
    return run ? (JSON.parse(JSON.stringify(run)) as JarvisRun) : undefined;
  }

  summaries(): JarvisRunSummary[] {
    return this.list().map((run) => {
      const progress = planProgress(run.steps);
      return {
        id: run.id,
        goal: run.goal,
        status: run.status,
        ...(run.projectId ? { projectId: run.projectId } : {}),
        ...(run.projectName ? { projectName: run.projectName } : {}),
        ...(run.workerRuntime ? { workerRuntime: run.workerRuntime } : {}),
        createdAt: run.createdAt,
        updatedAt: run.updatedAt,
        progress,
        activeWorkers: Object.values(run.steps).filter((s) => s.kind === 'analysis' && s.status === 'running').length,
        pendingApprovals: run.actions.filter((a) => a.status === 'awaiting_approval').length,
        estimatedCostUsd: run.usage.estimatedCostUsd,
        lastActivityAt: run.lastActivityAt,
      };
    });
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    // Before validation finishes, the only truthful snapshot is EMPTY. The
    // listener never receives a restored `completed`/`applied` state that a
    // later attribution check may turn into `failed`.
    listener(this.list());
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    // Sixth-gate M1 — inert until the restore has finished. `ensureLoaded` emits
    // exactly once, after every integrity/attribution check.
    if (this.restorePhase !== 'ready') return;
    const snapshot = this.list();
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch {
        /* a UI listener must never break the engine */
      }
    }
  }

  private touch(run: JarvisRun): void {
    run.updatedAt = this.now();
    run.lastActivityAt = run.updatedAt;
  }

  private checkpoint(): Promise<boolean> {
    const snapshot = this.allRuns()
      .filter((run) => run.status !== 'cancelled' || run.completedAt)
      .slice(0, JARVIS_LIMITS.maxRunsKept);
    this.writeChain = this.writeChain
      .then(() => this.deps.persist(snapshot))
      .catch((e) => {
        appError('[Jarvis]', 'Workflow checkpoint could not be persisted', { error: String(e) });
        return false;
      });
    return this.writeChain;
  }

  private setStatus(run: JarvisRun, status: JarvisRunStatus, error?: string): void {
    run.status = status;
    if (error) run.error = error;
    this.touch(run);
    this.emit();
  }

  /**
   * The one offline transport. It is created lazily and has no cloud fallback:
   * if it is missing, the local path fails instead of silently going online.
   */
  private localTransport(): JarvisWorkerTransport {
    const transport = this.deps.localTransport?.();
    if (!transport || transport.kind !== 'local') {
      throw new Error(
        'No local JARVIS worker transport is configured. Nothing was sent and nothing was changed.'
      );
    }
    return transport;
  }

  /**
   * Revalidate a stored run's runtime declaration against its own originating
   * intent. Applied on load (store.ts), on resume, at the top of every drive
   * iteration and immediately before every worker. A tampered plan cannot
   * silently turn an offline run into a cloud run.
   */
  private assertRuntimeIntegrity(run: JarvisRun): void {
    const issue = runtimeIntegrityIssue(run);
    if (issue) throw new Error(issue);
    // M4 — the run, its validated plan and the source scope must name the SAME
    // project. A stored `run.projectId` is editable; when it disagrees with the
    // plan the record cannot say which project it is authorised for, so nothing
    // is sent to a provider.
    if (run.projectId && run.plan.projectId && run.projectId !== run.plan.projectId) {
      throw new Error(
        'The stored workflow project disagrees with its validated plan. Nothing was sent and nothing was changed.'
      );
    }
    if (!run.projectId && run.plan.steps.some((step) => step.kind === 'action')) {
      throw new Error('A write-capable workflow has no established project. Nothing was sent.');
    }
    if (run.workerRuntime === 'local' && run.plan.workerRuntime !== 'local') {
      throw new Error('The offline plan does not declare the local runtime. Nothing was sent.');
    }
    if (run.workerRuntime !== 'local' && isExplicitOfflineRequest(run.goal)) {
      throw new Error(
        'The run goal asked for offline processing but the run is not local. Nothing was sent to a cloud provider.'
      );
    }
  }

  /**
   * Defense in depth over the transport's own check: a preflight is usable only
   * when it reports the pinned model AND the production build. `buildVerified:
   * null` is a refusal, never a pass.
   */
  private localPreflightOk(preflight: { ok?: boolean; identity?: { modelIdentityVerified?: boolean; buildVerified?: boolean | null } } | undefined): boolean {
    return Boolean(
      preflight?.ok === true &&
        preflight.identity?.modelIdentityVerified === true &&
        preflight.identity?.buildVerified === true
    );
  }

  /** The ACTUAL verified local identity, for the summary and the UI. */
  private localIdentityLabel(run: JarvisRun): string | undefined {
    const step = Object.values(run.steps).find(
      (s) => s.kind === 'analysis' && s.stages?.transport.identity?.modelIdentityVerified
    );
    const identity = step?.stages?.transport.identity;
    if (!identity) return undefined;
    return [
      identity.expectedModel || 'qwen3.5:4b',
      identity.buildInfo ? `build ${identity.buildInfo}` : undefined,
      identity.expectedModelFile || undefined,
    ]
      .filter(Boolean)
      .join(' · ');
  }

  /**
   * What the workers actually received. `supplied` is the union of sources any
   * analysis step handed the model, which is the number the user is told; it is
   * deliberately not `run.sources.length`.
   */
  private computeCoverage(
    run: Pick<JarvisRun, 'sources' | 'workerRuntime'>,
    plan: { steps: Array<{ kind: string; sourceId?: string; topic?: string }> },
    base: JarvisSourceCoverage
  ): JarvisSourceCoverage {
    const supplied = new Set<string>();
    for (const step of plan.steps) {
      if (step.kind !== 'analysis') continue;
      for (const source of this.sourcesForStep(run as JarvisRun, step as JarvisStep)) {
        supplied.add(source.id);
      }
    }
    const known = base.potentiallyRelevant;
    const perWorker = run.workerRuntime === 'local' ? JARVIS_LIMITS.localMaxSources : 40;
    const omitted = known == null ? base.omittedByCap : Math.max(0, known - supplied.size);
    return {
      ...base,
      supplied: supplied.size,
      omittedByCap: omitted,
      perWorkerSourceLimit: perWorker,
      partial:
        known == null ||
        supplied.size < known ||
        base.retrieved < (known ?? 0) ||
        (base.refusedDocuments ?? 0) > 0,
      ...(known == null
        ? {
            unknownReason:
              base.unknownReason ||
              'the full potentially relevant record count could not be established',
          }
        : {}),
    };
  }

  // ── Start ─────────────────────────────────────────────────────────────────

  /**
   * Start a supervised run. Returns after the plan is durable and the worker
   * pool has been kicked off; it never waits for the whole workflow, because a
   * workflow is a background object the user can pause or cancel.
   */
  async start(
    input: StartJarvisWorkflowInput,
    options: { startPaused?: boolean } = {}
  ): Promise<JarvisStartResult> {
    await this.ensureLoaded();
    const requestedRuntime: JarvisWorkerRuntime = input.workerRuntime === 'local' ? 'local' : 'cloud';
    // FIFTH GATE — authority is EVIDENCE, not a default. `=== true` is
    // deliberate: an omitted flag is not consent. Every production caller
    // (`startJarvisFromChat`, `proposeJarvisWorkflow`, the tool bridge) sets it
    // explicitly; a direct engine call must do the same.
    if (input.userMessageTrusted !== true) {
      throw new Error(
        'This workflow request could not be tied to the operator’s own message, so it could not be authorised. ' +
          'Nothing was started and nothing was changed.'
      );
    }
    // The AUTHORITATIVE message is the user's own text. On the tool path the
    // model's `goal` is descriptive only; it never selects the runtime, the
    // project, or an action the user did not ask for.
    const userMessage = String(input.userMessage ?? input.goal ?? '').trim();
    // Separate the instruction from pasted/quoted material WITHIN the trusted
    // user message BEFORE any authority decision. Only `instruction` may
    // authorise a runtime, project, document operation or task; `content` is
    // read-only data. The trusted FIELD is the boundary; this splitter is a
    // conservative content heuristic applied inside it, never a delimiter
    // search over the composed prompt.
    const boundary = splitInstructionAndContent(userMessage);
    const goal = String(input.instructionText ?? boundary.instruction).trim() || boundary.instruction.trim();
    // FINAL H2 — the SAME bounded write decision the controller and the tool
    // authority use. Plan generation and execution cannot disagree: a directive
    // embedded in pasted content, a greeting or a later clause is never a write.
    const writeDecision = jarvisWriteAuthority(userMessage);
    // `=== true` — an omitted flag is not consent. The plan builder applies the
    // same rule; this is the execution-side half so a caller that skipped the
    // plan builder cannot widen a run either.
    const writesAuthorized =
      input.writesAuthorized === true && writeDecision.writesAllowed;
    if (!goal) throw new Error('A JARVIS workflow needs a goal.');
    if (goal.length > 4000) throw new Error('The JARVIS goal is too long (4000 characters maximum).');
    const userAskedOffline = isExplicitOfflineRequest(goal);
    if (requestedRuntime === 'local' && !userAskedOffline) {
      throw new Error(
        'Offline processing was not requested by the user, so the local runtime was not selected. ' +
          'Nothing was started and nothing was changed.'
      );
    }
    if (requestedRuntime !== 'local' && userAskedOffline) {
      throw new Error(
        'The user asked for offline processing, so a cloud runtime is not permitted. Nothing was sent to a cloud provider.'
      );
    }
    const runtime: JarvisWorkerRuntime = userAskedOffline ? 'local' : requestedRuntime;

    // A model-supplied goal may describe the work, but it may not ADD a write
    // intention the authoritative message does not contain. This is what stops
    // a prompt-injected document or a model-authored tool call from turning a
    // read-only user request into a write workflow.
    const requestedGoal = String(input.goal ?? '').trim();
    // On the direct chat path `goal` and `userMessage` are the same text, so the
    // model-goal comparison does not apply. It exists for the TOOL path, where
    // `goal` is model-authored and `userMessage` is the operator's turn.
    if (requestedGoal && requestedGoal !== userMessage && requestedGoal !== goal) {
      const userShape = describeJarvisRequest(goal);
      const modelShape = describeJarvisRequest(requestedGoal);
      const userOps = writesAuthorized ? userShape.documentOps : [];
      const userTask = writesAuthorized && userShape.wantsTaskCreate;
      const addedOps = modelShape.documentOps.filter((op) => !userOps.includes(op));
      if (addedOps.length > 0 || (modelShape.wantsTaskCreate && !userTask)) {
        throw new Error(
          'The proposed workflow adds an action the user did not request. Nothing was started and nothing was changed.'
        );
      }
    }

    if (runtime === 'local') {
      // OFFLINE: no cloud policy, key or provider is consulted. The only thing
      // that can authorise this run is the verified local runtime itself.
      const local = this.localTransport();
      const preflight = await local.preflight?.();
      if (!this.localPreflightOk(preflight)) {
        throw new Error(
          `${preflight?.error || 'The local JARVIS runtime is unavailable.'} ` +
            'A verified production model and build are required. Nothing was sent to any cloud provider and no workflow was started.'
        );
      }
    } else {
      const allowed = this.deps.cloudAllowed?.() ?? { ok: true };
      if (!allowed.ok) throw new Error(allowed.reason || 'Cloud access is not available.');

      const cloud = this.deps.cloud?.();
      if (!cloud || !cloud.isConfigured()) {
        throw new Error(
          'JARVIS needs a configured cloud provider for its read-only workers. Configure one in Settings → AI, or use ordinary Atlas chat with the local model.'
        );
      }
    }

    const intent = classifyTurn(goal);
    const trustedProjectId = input.projectId?.trim() || undefined;
    let projectId = trustedProjectId;
    let projectName = input.projectName || input.projectNameHint;
    // Resolve the project named in the AUTHORITATIVE message, not in a
    // model-supplied goal. A conflict with the app-resolved context refuses.
    try {
      const scope = await preflightProject(goal, intent);
      if (scope.kind === 'trusted') {
        if (trustedProjectId && scope.projectId !== trustedProjectId) {
          throw new Error(
            `The user message names a different project than the app-resolved context (${scope.projectName}). ` +
              'Name one project explicitly. Nothing was started.'
          );
        }
        projectId = scope.projectId;
        projectName = projectName || scope.projectName;
      } else if (scope.kind === 'ambiguous') {
        throw new Error(
          `The workflow names more than one project (${scope.candidates.map((c) => c.name).join(', ')}). ` +
            'Name one project explicitly. Nothing was started.'
        );
      }
    } catch (e) {
      if (e instanceof Error && (e.message.includes('more than one project') || e.message.includes('different project'))) {
        throw e;
      }
      // no project resolved: analysis-only workflows are still allowed
    }
    if (projectId && !projectName) {
      try {
        const row = await this.deps.invoke('project:get', { id: projectId });
        projectName = row?.name;
      } catch {
        /* the name is a label, not authority */
      }
    }
    // A work-product id may come from the UI (trusted) or from a model-supplied
    // tool argument (untrusted). It is bound only when its OWN project agrees
    // with the resolved project; otherwise it is refused before a plan exists.
    const surfaceArtifactId = String(input.surfaceArtifactId ?? '').trim();
    if (surfaceArtifactId && projectId) {
      const doc = this.deps.getArtifact
        ? await this.deps.getArtifact(surfaceArtifactId).catch(() => null)
        : null;
      if (!doc?.detail?.summary || doc.detail.summary.projectId !== projectId) {
        throw new Error(
          'The workflow named a work product that does not belong to the resolved project, so it was refused. ' +
            'Nothing was started and nothing was changed.'
        );
      }
    }
    const collected = await this.collectSources(input, projectId, runtime, boundary.content);
    const sources = collected.sources;
    const plan = buildJarvisPlan({
      input: {
        ...input,
        userMessage: goal,
        goal,
        instructionText: goal,
        writesAuthorized,
        projectId,
        ...(runtime === 'local' ? { workerRuntime: 'local' as const } : {}),
        ...(projectName ? { projectName } : {}),
      },
      intent,
      // Only READABLE documents become analysis steps. An unread document is a
      // named gap in coverage, not a thing a worker was asked to analyse.
      sources: sources.filter((s) => s.kind === 'document' && s.unread !== true),
    });
    const validation = validateJarvisPlan(plan);
    if (!validation.ok) {
      throw new Error(`The workflow plan was rejected before execution: ${validation.errors.join('; ')}`);
    }
    if (!writesAuthorized) {
      plan.summary =
        `${plan.summary} The message's instruction and pasted content could not be reliably separated, ` +
        'so no action was planned.';
    }

    // P1-02a — the cloud-content authorization for THIS run. It is acquired
    // BEFORE the run is created and before any worker can start, so a refusal
    // starts nothing. It is held in memory only (see `runAuthorizations`).
    let cloudAuthorization: TurnCloudAuthorization | undefined;
    if (runtime !== 'local' && !this.cloudInjected) {
      const sourceText = sources
        .filter((s) => s.unread !== true && String(s.text ?? '').trim())
        .map((s) => `[${s.label}] ${String(s.text).trim()}`)
        .join('\n\n')
        .slice(0, 24_000);
      const content = `${goal}${sourceText ? `\n\n${sourceText}` : ''}`.slice(0, 24_000);
      const payload: Array<{ role: string; content: string }> = [
        { role: 'user', content: `JARVIS workflow: ${goal}` },
        ...(sourceText ? [{ role: 'user', content: sourceText }] : []),
      ];
      const grant = await this.authorizeCloud({
        // A per-run subject, not a standing conversation permission.
        runKey: `jarvis:${String(input.conversationId || 'default-main-chat')}:${digestUserMessage(goal)}`,
        projectId: projectId ?? null,
        projectName,
        surface: input.surface === 'interactive' ? 'interactive' : 'headless',
        content,
        payload,
      });
      if (!grant.allowed || !grant.authorization) {
        throw new Error(
          `${grant.reason || 'Cloud access was not authorized for this workflow.'} ` +
            'Nothing was started and nothing was sent to a cloud provider.'
        );
      }
      cloudAuthorization = grant.authorization;
    }

    const now = this.now();
    const runtimeIntent: JarvisRuntimeIntent = {
      requested: runtime,
      offlineRequested: userAskedOffline,
      userMessageDigest: digestUserMessage(goal),
      createdAt: now,
    };
    const steps = instantiateSteps(plan);
    const coverage = this.computeCoverage(
      { sources, ...(runtime === 'local' ? { workerRuntime: 'local' as const } : {}) },
      plan,
      collected.coverage
    );
    const run: JarvisRun = {
      id: `jarvis_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      version: 1,
      conversationId: String(input.conversationId || 'default-main-chat'),
      ...(projectId ? { projectId } : {}),
      ...(projectName ? { projectName } : {}),
      goal,
      createdAt: now,
      updatedAt: now,
      lastActivityAt: now,
      status: 'planning',
      plan,
      planDigest: planIntegrityDigest(plan),
      ...(runtime === 'local' ? { workerRuntime: 'local' as const } : {}),
      runtimeIntent,
      coverage,
      sources,
      steps,
      findings: [],
      actions: [],
      usage: emptyUsage(),
    };
    this.runs.set(run.id, run);
    if (cloudAuthorization) this.runAuthorizations.set(run.id, cloudAuthorization);
    this.prune();
    if (options.startPaused) {
      run.pauseReason = 'proposed';
      this.setStatus(run, 'paused');
    } else {
      this.setStatus(run, 'running');
    }
    const persisted = await this.checkpoint();
    if (!persisted) {
      this.runs.delete(run.id);
      this.forgetRunAuthorization(run.id);
      throw new Error(
        'The workflow could not be saved to durable storage. It was not started and no worker or action ran.'
      );
    }
    appLog('[Jarvis]', `Workflow started ${run.id}`, {
      mode: plan.mode,
      steps: plan.steps.length,
      workers: plan.steps.filter((s) => s.kind === 'analysis').length,
    });
    const analysisCount = plan.steps.filter((s) => s.kind === 'analysis').length;
    const actionCount = plan.steps.filter((s) => s.kind === 'action').length;
    const counts =
      runtime === 'local'
        ? `${analysisCount} read-only local worker(s) on the production Qwen3.5-4B, one deterministic evidence summary, ` +
          'no cloud request and no action.'
        : `${analysisCount} read-only worker(s), one synthesis, ${actionCount} authorised action(s).`;
    const result: JarvisStartResult = {
      runId: run.id,
      plan,
      message: options.startPaused
        ? `JARVIS workflow proposed — ${plan.title}. ${counts} Nothing has run and nothing will run until you press Resume.`
        : runtime === 'local'
          ? `Offline JARVIS analysis started — ${plan.title}. ${counts} Nothing will be sent to a cloud provider and no action will run.`
          : `JARVIS workflow started — ${plan.title}. ${counts} Workers cannot change records. Follow progress, pause, resume or cancel it in the workflow panel.`,
    };
    if (!options.startPaused) void this.drive(run.id);
    return result;
  }

  /**
   * Proactive integration point. A future watcher may PROPOSE a workflow, but a
   * proposal is a durable paused run: no worker, model call or action executes
   * until a person presses Resume. Proactive monitoring can therefore never
   * acquire execution authority by proposing.
   */
  async proposeWorkflow(input: StartJarvisWorkflowInput): Promise<JarvisStartResult> {
    return this.start(input, { startPaused: true });
  }

  private prune(): void {
    if (this.runs.size <= JARVIS_LIMITS.maxRunsKept) return;
    const sorted = this.list();
    const removable = sorted
      .slice(JARVIS_LIMITS.maxRunsKept)
      .filter((r) => ['completed', 'failed', 'cancelled'].includes(r.status));
    for (const run of removable) {
      this.runs.delete(run.id);
      this.forgetRunAuthorization(run.id);
    }
  }

  // ── Control ───────────────────────────────────────────────────────────────

  async pause(runId: string): Promise<boolean> {
    await this.ensureLoaded();
    const run = this.runs.get(runId);
    if (!run || !['running', 'planning'].includes(run.status)) return false;
    this.pauseRequested.add(runId);
    run.pauseReason = 'manual';
    this.setStatus(run, 'paused');
    // Abort in-flight READ-ONLY model calls so Pause is prompt. An action is
    // never aborted: interrupting a write mid-execution is unsafe.
    for (const controller of this.aborts.get(runId) ?? []) {
      try {
        controller.abort();
      } catch {
        /* already gone */
      }
    }
    await this.checkpoint();
    return true;
  }

  async resume(runId: string, options: { reauthorize?: boolean } = {}): Promise<boolean> {
    await this.ensureLoaded();
    const run = this.runs.get(runId);
    if (!run || run.status !== 'paused') return false;
    // P1-02a — a cloud run may only resume while its ORIGINAL cloud
    // authorization is still live in this process. The store is memory-only, so
    // a restart always ends up here: a click is not consent, and the stored
    // record is not a credential. Nothing is sent; the truth is that a new
    // workflow is required.
    if (run.workerRuntime !== 'local' && !this.cloudInjected) {
      const authorization = this.runAuthorizations.get(run.id);
      if (!authorization || !isTurnCloudAuthorizationActive(authorization)) {
        run.error =
          'This workflow needs a fresh cloud authorization, and none is live (it may have expired, been revoked, or been lost when the app restarted). ' +
          'It was not resumed and no provider request was sent. Start a new workflow from your current instruction.';
        this.touch(run);
        this.emit();
        await this.checkpoint();
        return false;
      }
    }
    // A restored CLOUD run carries no independently established authority. A
    // fresh, explicit operator action is required; for write-capable runs the
    // load policy has already made that impossible (status failed).
    if (run.requiresReauthorization) {
      if (!options.reauthorize) {
        run.error =
          run.authorizationInvalidationReason ||
          'This restored workflow needs an explicit operator re-authorisation before it can resume. Nothing was sent.';
        this.touch(run);
        this.emit();
        await this.checkpoint();
        return false;
      }
      delete run.requiresReauthorization;
      delete run.authorizationInvalidationReason;
      delete run.recoveryStatus;
      run.restartRecovered = false;
    }
    try {
      this.assertRuntimeIntegrity(run);
      if (run.workerRuntime === 'local') {
        // A pause that consumed the full recovery allowance must fail before
        // another real provider request is made. This is the bounded stop that
        // prevents repeated pauses from becoming an unlimited retry loop.
        const refusal = localResumeRefusal(run);
        if (refusal) throw new Error(refusal);
        // The offline guarantee is re-established BEFORE the run is resumed. A
        // server that went away or changed model fails the resume; it never
        // falls back to cloud.
        const preflight = await this.localTransport().preflight?.();
        if (!this.localPreflightOk(preflight)) {
          throw new Error(
            preflight?.error ||
              'The local JARVIS runtime is unavailable or its production model/build is unverified.'
          );
        }
      }
    } catch (e) {
      run.status = 'failed';
      run.completedAt = this.now();
      run.error = `${e instanceof Error ? e.message : String(e)} The run was not resumed and nothing was sent to a cloud provider.`;
      this.touch(run);
      this.emit();
      await this.checkpoint();
      return false;
    }
    this.pauseRequested.delete(runId);
    delete run.pauseReason;
    run.restartRecovered = false;
    this.tokenFor(runId);
    this.setStatus(run, 'running');
    await this.checkpoint();
    void this.drive(runId);
    return true;
  }

  async cancel(runId: string, reason = 'cancelled by the user'): Promise<boolean> {
    await this.ensureLoaded();
    const run = this.runs.get(runId);
    if (!run || ['completed', 'failed', 'cancelled'].includes(run.status)) return false;
    // A cancelled run must not hold a live grant it can never use.
    this.forgetRunAuthorization(runId);
    run.cancelReason = reason;
    this.pauseRequested.delete(runId);
    const token = this.tokens.get(runId);
    token?.cancel(reason);
    for (const controller of this.aborts.get(runId) ?? []) {
      try {
        controller.abort();
      } catch {
        /* already gone */
      }
    }
    if (this.driving.has(runId)) {
      this.setStatus(run, 'cancelling');
    } else {
      await this.markCancelled(run);
      await this.checkpoint();
    }
    return true;
  }

  /**
   * Cancel a run truthfully.
   *
   * A pending approval is an execution path too: it is removed from the durable
   * queue AND from the live card, because a later click could otherwise perform
   * the very write this cancel refused. But "cancel" must not turn an approval
   * that ALREADY applied into a false "nothing was published": the persisted
   * publication is checked first, and the run records that the write had landed
   * before the cancel.
   */
  private async markCancelled(run: JarvisRun): Promise<void> {
    let appliedBeforeCancel = false;
    for (const step of Object.values(run.steps)) {
      if (['pending', 'running', 'awaiting_approval'].includes(step.status)) {
        step.status = 'cancelled';
        step.completedAt = this.now();
        step.error = 'Cancelled before this step completed — nothing from it was applied.';
      }
    }
    for (const action of run.actions) {
      if (action.status !== 'awaiting_approval') continue;
      const step = run.steps[action.stepId];
      const verified = step ? await this.verifyApprovedEffect(run, step, action) : { ok: false as const, reason: 'the step is missing' };
      if (verified.ok && step) {
        await this.markActionApplied(run, step, action, verified, '');
        appliedBeforeCancel = true;
        continue;
      }
      action.status = 'refused';
      action.summary = 'Cancelled before approval — nothing was published.';
      const removal = await this.removeApproval(action.approvalId);
      if (!removal.ok) {
        run.error =
          `${run.error ?? ''} The approval row could not be removed; it cannot execute because the run is cancelled.`.trim();
      }
    }
    run.status = 'cancelled';
    run.completedAt = this.now();
    run.error = appliedBeforeCancel
      ? `${run.cancelReason || 'Cancelled.'} One approved action had already been applied and was verified on the project record before the cancel.`
      : run.cancelReason;
    this.touch(run);
    this.emit();
  }

  /** Remove a resolved approval from the durable queue and the live card. */
  /**
   * Remove a durable approval card. Returns the truth: a failed deletion is
   * NOT success. The execution path independently checks `isApprovalLive`, so a
   * surviving stale card cannot write, but the user is told the row remains.
   */
  private async removeApproval(
    approvalId: string | undefined
  ): Promise<{ ok: boolean; error?: string }> {
    if (!approvalId) return { ok: true };
    let ok = true;
    let error: string | undefined;
    try {
      await this.deps.invoke('agent_approval_delete', { id: approvalId });
    } catch (e) {
      ok = false;
      error = String(e);
      // A discrete safety cleanup that failed is not a debug detail.
      appError('[Jarvis]', 'An approval row could not be removed from the queue', {
        approvalId,
        error,
      });
    }
    try {
      const { useAutonomousAgentStore } = await import('../../store/useAutonomousAgentStore');
      useAutonomousAgentStore.getState().removeApprovalRequest(approvalId);
    } catch {
      /* the card will disappear when the store next hydrates */
    }
    return { ok, ...(error ? { error } : {}) };
  }

  /**
   * Reconcile a JARVIS action with the outcome of the ONE human-approval card.
   *
   * This is the bridge that was missing in the first v3.79.34 build: the card
   * executed the publication and removed its approval row, while the run kept
   * reporting `awaiting_approval` for ever. This method NEVER executes a tool —
   * the approval path already did that — and it is idempotent, so a duplicate
   * callback, the minute heartbeat or a boot recovery can call it repeatedly
   * without repeating the write.
   *
   * A completed step always requires PERSISTED evidence: a publication on the
   * document record for the revision the approval named. An approval that ran
   * but cannot be verified is a failure, never a completion.
   */
  /**
   * Synchronous liveness check for the execution path. `ensureLoaded()` runs at
   * boot before any card can be clicked; if a run is not in memory, this is
   * false (fail closed).
   */
  async isApprovalLive(approvalId: string): Promise<boolean> {
    const approval = String(approvalId ?? '');
    if (!approval) return false;
    await this.ensureLoaded();
    let live = false;
    for (const run of this.runs.values()) {
      const record = run.actions.find((action) => action.approvalId === approval);
      if (!record) continue;
      const step = run.steps[record.stepId];
      live =
        run.status === 'awaiting_approval' &&
        record.status === 'awaiting_approval' &&
        step?.status === 'awaiting_approval';
      break;
    }
    if (!live) return false;
    // And the durable request must still exist. A card whose row was deleted
    // (applied, rejected, expired or withdrawn) is no longer a decision point,
    // even if a stale surface still holds it. A failed read fails closed.
    try {
      const rows = await this.deps.invoke('agent_approval_list', undefined);
      if (!Array.isArray(rows)) return false;
      return rows.some((row: any) => String(row?.id ?? '') === approval);
    } catch (e) {
      appWarn('[Jarvis]', 'Approval queue could not be read for a liveness check', {
        approvalId: approval,
        error: String(e),
      });
      return false;
    }
  }

  async reconcileApproval(approvalId: string, outcome: JarvisApprovalOutcome): Promise<boolean> {
    await this.ensureLoaded();
    const approval = String(approvalId ?? '');
    if (!approval) return false;
    const run = this.list().find((r) => r.actions.some((a) => a.approvalId === approval));
    if (!run) return false;
    const record = run.actions.find((a) => a.approvalId === approval);
    if (!record) return false;
    const step = run.steps[record.stepId];
    if (!step) return false;
    // Already resolved: a second callback, heartbeat or restart is a no-op.
    if (['applied', 'refused', 'failed'].includes(record.status)) return true;

    const verified = await this.verifyApprovedEffect(
      run,
      step,
      record,
      outcome.status === 'applied' ? outcome : undefined
    );

    if (verified.ok) {
      await this.markActionApplied(
        run,
        step,
        record,
        verified,
        outcome.status === 'applied' ? outcome.content ?? '' : ''
      );
      if (run.status === 'cancelled') {
        // The run was cancelled, but the write had already landed. Record that
        // truth rather than letting the refusal summary claim nothing happened.
        run.error = `${run.error || 'Cancelled.'} The approved action had already been applied and was verified on the project record.`;
        this.touch(run);
        this.emit();
        await this.checkpoint();
        return true;
      }
      run.status = 'running';
      this.touch(run);
      this.emit();
      await this.checkpoint();
      // The next step may be another distinct approval; `drive` raises that
      // card truthfully. If nothing remains, it finalises the run.
      void this.drive(run.id);
      return true;
    }

    if (outcome.status === 'applied') {
      // The approval ran, but its effect is not on the record. Never claim a
      // completion, and never run anything that depended on it.
      step.status = 'failed';
      step.completedAt = this.now();
      step.error =
        `The approval was granted and the action ran, but its result could not be verified (${verified.reason}). ` +
        'The target may contain a partial result — inspect it before retrying.';
      record.status = 'failed';
      record.summary = step.error;
      this.failDependents(run, step.id);
      this.finalize(run);
      this.touch(run);
      this.emit();
      await this.checkpoint();
      return true;
    }

    const reason =
      outcome.status === 'rejected'
        ? outcome.reason || 'The action was rejected in the approval card. Nothing was applied.'
        : outcome.reason || 'The action was cancelled before approval. Nothing was applied.';
    await this.stopAfterUnappliedApproval(run, step, record, reason);
    await this.checkpoint();
    return true;
  }

  /**
   * Reconcile every `awaiting_approval` run against the durable approval queue
   * AND the persisted result of the action.
   *
   * Three honest outcomes, in this order of authority:
   *   1. the effect is on the project record  → the step completed;
   *   2. the approval is still queued         → the run genuinely still waits;
   *   3. the approval left the queue and no effect exists → rejected, expired or
   *      cancelled elsewhere; the run stops truthfully instead of waiting for a
   *      decision that no longer exists.
   */
  async reconcileAwaitingApprovals(): Promise<void> {
    await this.ensureLoaded();
    await this.reconcileAwaitingApprovalsLoaded();
  }

  /**
   * The reconciliation itself, runnable from INSIDE `ensureLoaded`'s loading
   * promise. It must never call `ensureLoaded` (that would await the promise
   * currently executing), and it reads `allRuns()` because `list()` is
   * intentionally empty while restoring.
   */
  private async reconcileAwaitingApprovalsLoaded(): Promise<void> {
    const awaitingRuns = this.allRuns().filter((run) => run.status === 'awaiting_approval');
    if (awaitingRuns.length === 0) return;

    let rows: unknown;
    try {
      rows = await this.deps.invoke('agent_approval_list', undefined);
    } catch (e) {
      // Without the queue we cannot tell "still pending" from "resolved", and
      // guessing either way would be a lie. Leave the run waiting; retry next tick.
      appWarn('[Jarvis]', 'Approval state could not be read during reconciliation', { error: String(e) });
      return;
    }
    const pending = new Set(
      (Array.isArray(rows) ? rows : []).map((row: any) => String(row?.id ?? '')).filter(Boolean)
    );

    for (const run of awaitingRuns) {
      if (run.status !== 'awaiting_approval') continue;
      let changed = false;
      let appliedAny = false;
      const awaiting = run.actions.filter((action) => action.status === 'awaiting_approval');
      for (const record of awaiting) {
        const step = run.steps[record.stepId];
        if (!step) continue;
        const verified = await this.verifyApprovedEffect(run, step, record);
        if (verified.ok) {
          await this.markActionApplied(run, step, record, verified, '');
          changed = true;
          appliedAny = true;
          // The write landed but the queue still holds the card: a partial
          // failure between commit and deletion. Resolve the stale row now, so
          // a later click cannot attempt the same publication again.
          if (record.approvalId && pending.has(record.approvalId)) {
            pending.delete(record.approvalId);
            const removal = await this.removeApproval(record.approvalId);
            if (!removal.ok) {
              run.error =
                `${run.error ?? ''} The approval row could not be removed; it cannot execute because the action is already applied.`.trim();
            }
          }
          continue;
        }
        if (record.approvalId && !pending.has(record.approvalId)) {
          await this.stopAfterUnappliedApproval(
            run,
            step,
            record,
            'The approval is no longer pending and no applied result was found on the project record. ' +
              'This action was not performed; nothing was changed by it.'
          );
          changed = true;
          break;
        }
      }
      if (!changed) continue;
      if (appliedAny && run.status === 'awaiting_approval') {
        const stillWaiting = run.actions.some((action) => action.status === 'awaiting_approval');
        if (!stillWaiting) run.status = 'running';
      }
      this.touch(run);
      this.emit();
      await this.checkpoint();
      if (run.status === 'running' && !this.driving.has(run.id)) void this.drive(run.id);
    }
  }

  /** A rejected/expired approval: terminal, truthful, and nothing else runs. */
  private async stopAfterUnappliedApproval(
    run: JarvisRun,
    step: JarvisStep,
    record: JarvisActionRecord,
    reason: string
  ): Promise<void> {
    step.status = 'cancelled';
    step.completedAt = this.now();
    step.error = reason;
    record.status = 'refused';
    record.summary = reason;
    for (const other of Object.values(run.steps)) {
      if (other.id === step.id) continue;
      if (['pending', 'running', 'awaiting_approval'].includes(other.status)) {
        other.status = 'skipped';
        other.completedAt = this.now();
        other.error = `Skipped because the approval was not granted: ${reason}`;
      }
    }
    for (const other of run.actions) {
      if (other === record || other.status !== 'awaiting_approval') continue;
      other.status = 'refused';
      other.summary = reason;
      const removal = await this.removeApproval(other.approvalId);
      if (!removal.ok) {
        run.error =
          `${run.error ?? reason} The approval row could not be removed; it cannot execute because the run is cancelled.`.trim();
      }
    }
    run.status = 'cancelled';
    run.completedAt = this.now();
    run.cancelReason = reason;
    run.error = run.error || reason;
    this.touch(run);
    this.emit();
  }

  private async markActionApplied(
    run: JarvisRun,
    step: JarvisStep,
    record: JarvisActionRecord,
    verified: VerifiedEffect,
    content: string
  ): Promise<void> {
    step.status = 'completed';
    step.completedAt = this.now();
    step.output = verified.detail || content || step.title;
    delete step.error;
    record.status = 'applied';
    record.appliedAt = this.now();
    record.resultId = verified.resultId ?? verified.id;
    record.readBack = verified.detail;
    record.summary = content || record.summary || step.title;
    // Durable evidence for restore. Written BEFORE the checkpoint that records
    // `applied`, so a crash cannot leave a claimed write with no record.
    await this.recordActionAttestation(run, step, record, verified);
  }

  /**
   * Verify that the approved action is on the project record.
   *
   * `outcome` carries the executor's metadata when the approval ran in this
   * process. After a restart there is no metadata, so a publication is matched
   * by the revision the approval was raised against (or, when that could not be
   * read, by a publication created after the card was raised).
   */
  private async verifyApprovedEffect(
    run: JarvisRun,
    step: JarvisStep,
    record: JarvisActionRecord,
    outcome?: { status: 'applied'; content?: string; metadata?: Record<string, unknown> }
  ): Promise<VerifiedEffect | { ok: false; reason: string }> {
    // RESTORED: there is no in-process executor metadata and no live approval.
    // Editable app_state fields (`approvalRequestedAt`,
    // `approvalTargetRevisionId`, `resultId`) are NOT evidence, and an existing
    // publication/revision is not evidence that THIS action produced it. Only
    // the durable execution attestation is.
    if (!outcome) {
      return this.verifyFromAttestation(run, step, record);
    }

    const args = this.actionArgsFor(run, step);
    const metadata = outcome.metadata ?? {};
    if (record.toolName === 'publish_artifact') {
      const artifactId = String(metadata.artifactId ?? args.id ?? '');
      // The executor names the publication it created. Without that id a
      // candidate publication could be an unrelated earlier one.
      const publicationId = String(metadata.publicationId ?? '');
      if (!artifactId || !publicationId) {
        return { ok: false, reason: 'the executor did not return the document and publication ids' };
      }
      const doc = this.deps.getArtifact ? await this.deps.getArtifact(artifactId).catch(() => null) : null;
      if (!doc?.detail?.summary?.id) return { ok: false, reason: 'the document is not on record' };
      if (run.projectId && doc.detail.summary.projectId !== run.projectId) {
        return { ok: false, reason: 'the document belongs to another project' };
      }
      const publications = this.deps.listPublications
        ? await this.deps.listPublications(artifactId).catch(() => [])
        : [];
      const match: any = publications.find((p: any) => String(p?.id ?? '') === publicationId);
      if (!match) {
        return { ok: false, reason: 'the publication is not on the document record' };
      }
      return {
        ok: true,
        id: artifactId,
        artifactId,
        publicationId,
        revisionId: String(match.revisionId ?? ''),
        resultId: artifactId,
        detail: `Read back publication ${match.documentRevision ?? match.label ?? match.id} (${match.fileName ?? 'file'}).`,
      };
    }
    return this.readBack(
      record.toolName,
      args,
      { content: outcome.content ?? '', metadata } as ToolResult,
      metadata,
      run.projectId
    );
  }

  /** The exact arguments the approved execution used, re-derived from the run. */
  private actionArgsFor(run: JarvisRun, step: JarvisStep): Record<string, unknown> {
    const args: Record<string, unknown> = { ...(step.actionArgs ?? {}) };
    if (step.actionTool === 'publish_artifact') {
      const created = run.actions.find((a) => a.toolName === 'create_artifact' && a.resultId);
      if (created?.resultId) args.id = created.resultId;
    }
    return args;
  }

  private tokenFor(runId: string): CancellationToken {
    let token = this.tokens.get(runId);
    if (!token) {
      token =
        this.deps.createToken?.(runId, () => undefined) ??
        new CancellationToken(`jarvis:${runId}`, {
          onChange: (status) => {
            if (status.phase === 'cancelled') {
              const run = this.runs.get(runId);
              if (run && run.status === 'cancelling') {
                run.status = 'cancelled';
                run.completedAt = this.now();
                this.touch(run);
                this.emit();
                void this.checkpoint();
              }
            }
          },
        });
      this.tokens.set(runId, token);
    }
    return token;
  }

  private registerAbort(runId: string, controller: AbortController): () => void {
    const set = this.aborts.get(runId) ?? new Set<AbortController>();
    set.add(controller);
    this.aborts.set(runId, set);
    return () => {
      set.delete(controller);
      if (set.size === 0) this.aborts.delete(runId);
    };
  }

  // ── Drive ─────────────────────────────────────────────────────────────────

  async drive(runId: string): Promise<void> {
    const existing = this.drivePromises.get(runId);
    if (existing) return existing;
    const run = this.runs.get(runId);
    if (!run) return;
    if (!['running', 'planning', 'cancelling'].includes(run.status)) return;
    const promise = this.runDrive(runId, run).finally(() => {
      this.drivePromises.delete(runId);
    });
    this.drivePromises.set(runId, promise);
    return promise;
  }

  private async runDrive(runId: string, run: JarvisRun): Promise<void> {
    this.driving.add(runId);
    try {
      const token = this.tokenFor(runId);
      for (;;) {
        if (token.isCancelled()) {
          await this.markCancelled(run);
          await this.checkpoint();
          return;
        }
        try {
          this.assertRuntimeIntegrity(run);
        } catch (e) {
          run.status = 'failed';
          run.completedAt = this.now();
          run.error = `${e instanceof Error ? e.message : String(e)} Nothing was sent.`;
          this.touch(run);
          this.emit();
          await this.checkpoint();
          return;
        }
        if (this.pauseRequested.has(runId)) {
          run.status = 'paused';
          run.pauseReason = 'manual';
          for (const step of Object.values(run.steps)) {
            if (step.status === 'running' && step.kind !== 'action') {
              step.status = 'pending';
              // Attempt counts are NEVER decremented: an invocation happened and
              // the durable ledger must keep saying so. The provider-attempt
              // charge is decided by `executeAnalysis` when it observes dispatch.
              step.error = 'Paused — the read-only step will be retried on resume.';
            }
          }
          this.touch(run);
          this.emit();
          await this.checkpoint();
          return;
        }
        if (run.status === 'cancelling') {
          await this.markCancelled(run);
          await this.checkpoint();
          return;
        }

        run.status = 'running';
        const readyAnalyses = Object.values(run.steps).filter(
          (s) => s.kind === 'analysis' && s.status === 'pending' && s.dependsOn.every((d) => run.steps[d]?.status === 'completed')
        );
        if (readyAnalyses.length > 0) {
          if (run.workerRuntime === 'local') {
            // The production llama.cpp server has ONE slot. Broad concurrency
            // against it would queue the requests and make every worker look
            // stalled, so local analysis is deliberately sequential.
            for (const step of readyAnalyses) {
              if (token.isCancelled() || this.pauseRequested.has(run.id)) break;
              await this.executeAnalysis(run, step, token);
              this.touch(run);
              this.emit();
              await this.checkpoint();
            }
          } else {
            await Promise.all(readyAnalyses.map((step) => this.executeAnalysis(run, step, token)));
          }
          this.touch(run);
          this.emit();
          await this.checkpoint();
          continue;
        }

        const synthesis = Object.values(run.steps).find(
          (s) => s.kind === 'synthesis' && s.status === 'pending' && this.synthesisReady(run, s)
        );
        if (synthesis) {
          await this.executeSynthesis(run, synthesis, token);
          this.touch(run);
          this.emit();
          await this.checkpoint();
          continue;
        }

        // A failed worker means the evidence is incomplete. The synthesis may
        // still be shown as a partial answer, but NO action may execute on it:
        // an incomplete picture must never cause a contractual write.
        const failedAnalysis = Object.values(run.steps).some(
          (s) => s.kind === 'analysis' && s.status === 'failed'
        );
        if (failedAnalysis) {
          for (const step of Object.values(run.steps)) {
            if (step.kind === 'action' && step.status === 'pending') {
              step.status = 'skipped';
              step.completedAt = this.now();
              step.error =
                'Withheld because at least one analysis worker failed. The evidence was incomplete, so no action was executed. Nothing was changed.';
            }
          }
        }

        const action = Object.values(run.steps).find(
          (s) => s.kind === 'action' && s.status === 'pending' && s.dependsOn.every((d) => run.steps[d]?.status === 'completed')
        );
        if (action) {
          await this.executeAction(run, action, token);
          this.touch(run);
          this.emit();
          await this.checkpoint();
          if ((run.status as JarvisRunStatus) === 'awaiting_approval') return;
          continue;
        }

        this.finalize(run);
        this.touch(run);
        this.emit();
        await this.checkpoint();
        return;
      }
    } catch (e) {
      const runNow = this.runs.get(runId);
      if (runNow && !['completed', 'failed', 'cancelled', 'awaiting_approval'].includes(runNow.status)) {
        runNow.status = 'failed';
        runNow.error = `The workflow stopped unexpectedly: ${e instanceof Error ? e.message : String(e)}`;
        runNow.completedAt = this.now();
        this.touch(runNow);
        this.emit();
        await this.checkpoint();
      }
      appError('[Jarvis]', 'Workflow driver failed', { runId, error: String(e) });
    } finally {
      this.driving.delete(runId);
    }
  }

  /**
   * Synthesis may run once every analysis step is TERMINAL and at least one
   * COMPLETED. A valid no-findings worker is a completed worker: the honest
   * answer is then "no verified finding", not a failed run. A run in which every
   * worker failed has no completed dependency and is never summarised.
   */
  private synthesisReady(run: JarvisRun, step: JarvisStep): boolean {
    const deps = step.dependsOn.map((id) => run.steps[id]).filter(Boolean) as JarvisStep[];
    const terminal = deps.every((s) =>
      ['completed', 'failed', 'skipped', 'cancelled'].includes(s.status)
    );
    return terminal && deps.some((s) => s.status === 'completed');
  }

  // ── Analysis ──────────────────────────────────────────────────────────────

  private sourcesForStep(run: JarvisRun, step: JarvisStep): JarvisSource[] {
    const focused = step.sourceId ? run.sources.find((s) => s.id === step.sourceId) : undefined;
    const registerSources = run.sources.filter(
      (s) => s.kind === 'task' || s.kind === 'rfi' || s.kind === 'risk' || s.kind === 'artifact'
    );
    const topic = String(step.topic ?? '');
    let selected: JarvisSource[];
    if (focused) {
      selected = [focused, ...registerSources];
    } else if (topic === 'task' || topic === 'rfi' || topic === 'risk') {
      selected = run.sources.filter((s) => s.kind === topic);
    } else {
      selected = run.sources.filter((s) => s.kind !== 'document' || !step.sourceId);
    }
    // An unread document is a NAME, not evidence. It never reaches a worker and
    // therefore can never become a finding or inflate the supplied count.
    selected = selected.filter((source) => source.unread !== true);
    // M4 — a source from another project (or one with no project provenance on
    // a project-scoped run) must not be sent to a provider at all. Evidence
    // rejection after the fact is too late: the content has already left.
    if (run.projectId) {
      selected = selected.filter((source) => source.projectId === run.projectId);
    }
    // Local prefill is the bottleneck. The 4B gets a bounded slice, not the
    // whole source set; the worker is told when its source text was clipped.
    return selected.slice(0, run.workerRuntime === 'local' ? JARVIS_LIMITS.localMaxSources : 40);
  }

  private async executeAnalysis(run: JarvisRun, step: JarvisStep, token: CancellationToken): Promise<void> {
    if (token.isCancelled()) return;
    // Revalidate the runtime and the originating intent immediately before this
    // worker. A stored run is untrusted input; this is the last point at which
    // a flip can be caught.
    this.assertRuntimeIntegrity(run);
    const sources = this.sourcesForStep(run, step);
    if (sources.length === 0) {
      // NEVER ask a model to analyse nothing. A register-topic step exists
      // because the register COULD hold evidence; when it holds none, the only
      // truthful result is "nothing was supplied". Calling the provider here is
      // how a worker comes to write an unsourced finding against an empty
      // register, which then fails the whole run and hides the findings that
      // DID arrive — measured on a project with tasks but no RFIs or risks.
      // No model request is made, no provider budget is consumed, and the step
      // is a valid no-findings result rather than a failure.
      step.status = 'completed';
      step.completedAt = this.now();
      step.outcome = 'no_findings';
      step.findings = [];
      step.output =
        'No records of this kind were supplied to this workflow, so there was nothing to analyse. ' +
        'No model was called and nothing is claimed about this register.';
      delete step.error;
      this.touch(run);
      this.emit();
      return;
    }
    step.status = 'running';
    step.startedAt = this.now();
    step.lastActivityAt = step.startedAt;
    this.touch(run);
    this.emit();

    const controller = new AbortController();
    const release = this.registerAbort(run.id, controller);
    const local = run.workerRuntime === 'local';
    // P1-02a: resolving the provider is a DISPATCH decision. `cloudForRun` asks
    // the run's live cloud authorization (or the explicit test seam) and throws
    // truthfully BEFORE any request when the grant is absent, expired or revoked.
    let cloud: CloudService | undefined;
    let attempt: JarvisAttemptRecord | undefined;
    const finalizeIfPending = (
      patch: Parameters<typeof finalizeLocalAttempt>[2]
    ): void => {
      if (attempt) finalizeLocalAttempt(run, attempt, patch);
    };
    try {
      cloud = local ? undefined : this.cloudForRun(run);
      if (!local && run.usage.estimatedCostUsd >= run.plan.budget.maxCostUsd) {
        throw new Error(`Cost budget reached ($${run.plan.budget.maxCostUsd.toFixed(2)}). The worker was not started.`);
      }
      if (local) {
        // The runtime is re-established before EVERY local worker, not only at
        // start/resume: a server that changed model mid-run must not answer.
        const preflight = await this.localTransport().preflight?.();
        if (!this.localPreflightOk(preflight)) {
          throw new Error(
            `${preflight?.error || 'The local JARVIS runtime is unavailable.'} Nothing was sent.`
          );
        }
        if (token.isCancelled()) {
          throw new Error('The workflow was cancelled before a local request was made. Nothing was sent.');
        }
        if (this.pauseRequested.has(run.id)) {
          step.status = 'pending';
          step.error =
            'Paused before a provider request was sent. No attempt was consumed; this read-only step will be retried on resume.';
          this.touch(run);
          this.emit();
          return;
        }
        // Reserve BEFORE the request, then checkpoint it. A crash therefore
        // cannot hide an invocation, and the pre-dispatch budget gate can see
        // it. Dispatch is NOT charged yet; the transport must prove that.
        attempt = reserveLocalAttempt(run, step, this.now());
        const refusal = localDispatchRefusal(run, step);
        if (refusal) {
          finalizeIfPending({
            dispatched: false,
            disposition: 'budget-refused',
            reason: refusal,
          });
          const error = new Error(refusal) as Error & { dispatchState?: JarvisDispatchState };
          error.dispatchState = 'not-dispatched';
          throw error;
        }
        this.touch(run);
        await this.checkpoint();
      } else {
        step.attempts += 1;
      }
      const common = {
        stepId: step.id,
        goal: run.goal,
        projectName: run.projectName,
        instruction: step.instruction,
        focus: step.title,
        sources,
        signal: controller.signal,
        maxAttempts: step.maxAttempts,
        timeoutMs: step.timeoutMs,
        maxTokens: step.maxTokens,
        mode: workerModeForStep(step),
        ...(run.projectId ? { projectId: run.projectId } : {}),
      };
      const outcome = local
        ? await runAnalysisWorker({
            ...common,
            transport: this.localTransport(),
            runtime: 'local',
            maxSourceChars: JARVIS_LIMITS.localMaxSourceChars,
            beforeRequest: (system, user) => {
              // Cancellation and the persisted total-run budget are checked
              // BEFORE the slow prefill starts, not after it has been paid for.
              token.throwIfCancelled();
              if (this.pauseRequested.has(run.id)) {
                const error = new Error(
                  'Paused before the provider request was sent. No provider attempt was made.'
                ) as Error & { dispatchState?: JarvisDispatchState };
                error.dispatchState = 'not-dispatched';
                throw error;
              }
              const refusal = localDispatchRefusal(run, step);
              if (refusal) {
                finalizeIfPending({
                  dispatched: false,
                  disposition: 'budget-refused',
                  reason: refusal,
                });
                const error = new Error(refusal) as Error & { dispatchState?: JarvisDispatchState };
                error.dispatchState = 'not-dispatched';
                throw error;
              }
              const ceiling = run.plan.budget.maxLocalTotalTokens ?? JARVIS_LIMITS.localMaxTotalTokens;
              const used = run.usage.inputTokens + run.usage.outputTokens;
              const estimate = estimatePromptTokens(system, user);
              const projected = estimate + step.maxTokens;
              run.usage.estimatedPromptTokens = (run.usage.estimatedPromptTokens ?? 0) + estimate;
              run.usage.estimatedCompletionTokens =
                (run.usage.estimatedCompletionTokens ?? 0) + step.maxTokens;
              if (attempt) {
                // Estimates are recorded separately from measured tokens. An
                // attempt abandoned in flight still preserves the estimate; its
                // exact provider usage is unknown and says so.
                attempt.estimatedPromptTokens = estimate;
                attempt.estimatedCompletionTokens = step.maxTokens;
              }
              if (used + projected > ceiling) {
                const message =
                  `The local workflow would exceed its ${ceiling}-token ceiling ` +
                  `(${used} used + ${projected} projected). The request was not sent.`;
                finalizeIfPending({
                  dispatched: false,
                  disposition: 'budget-refused',
                  reason: message,
                });
                const error = new Error(message) as Error & { dispatchState?: JarvisDispatchState };
                error.dispatchState = 'not-dispatched';
                throw error;
              }
            },
          })
        : await runAnalysisWorker({
            ...common,
            ...(cloud ? { cloud } : {}),
            runtime: 'cloud',
          });
      const dispatchState: JarvisDispatchState = outcome.dispatchState;
      // A response that arrives after a cancellation/pause is a LATE response:
      // it must not be committed, and it must not revive the run. Its usage is
      // still counted because the request really happened.
      const shouldCommit = !token.isCancelled() && !this.pauseRequested.has(run.id) && this.runs.get(run.id) === run;
      mergeUsage(run.usage, outcome.usage);
      mergeUsage((step.usage ??= emptyUsage()), outcome.usage);
      step.provider = outcome.provider;
      step.model = outcome.model;
      step.runtime = outcome.runtime;
      step.stages = outcome.stages;
      step.reasoningMode = outcome.reasoningMode;
      step.reasoningTokens = outcome.reasoningTokens ?? undefined;
      step.parseFailures = outcome.parseFailures;
      step.truncatedAttempts = outcome.truncatedAttempts;
      step.retries = outcome.retries;
      const dispatched = local ? dispatchedForAccounting(dispatchState) : true;
      const measured =
        outcome.usage.requests > 0
          ? {
              usageMeasured: true,
              inputTokens: outcome.usage.inputTokens,
              outputTokens: outcome.usage.outputTokens,
            }
          : { usageMeasured: false };

      if (!shouldCommit) {
        if (token.isCancelled()) {
          finalizeIfPending({
            dispatched,
            disposition: dispatched ? 'cancelled-after-dispatch' : 'cancelled-before-dispatch',
            ...measured,
            reason: 'Cancelled — the late worker response was not used.',
          });
          step.status = 'cancelled';
          step.completedAt = this.now();
          step.outcome = 'cancelled';
          step.error = 'Cancelled — the late worker response was not used.';
        } else {
          finalizeIfPending({
            dispatched,
            disposition: dispatched ? 'paused-after-dispatch' : 'paused-before-dispatch',
            ...measured,
            reason: dispatched
              ? 'Paused after the provider accepted the request; the response was not used.'
              : 'Paused before a provider request was sent.',
          });
          step.status = 'pending';
          const limits = localAttemptLimits(run);
          step.error = dispatched
            ? `Paused after the provider accepted this request. It is recorded as an actual provider attempt and charged to the recovery allowance (${run.usage.recoveryAttempts ?? 0}/${limits.recoveryLimit}); this step will be retried on resume.`
            : 'Paused before a provider request was sent. No attempt was consumed; this step will be retried on resume.';
          if (attempt?.charge === 'recovery-overflow') {
            step.error =
              `Paused after the provider accepted this request, but the recovery allowance is already exhausted ` +
              `(${limits.recoveryLimit}/${limits.recoveryLimit}). The attempt is recorded and cannot be refunded; ` +
              'resuming would require another real inference attempt, so this workflow will fail rather than send one silently.';
          }
        }
        this.touch(run);
        this.emit();
        await this.checkpoint();
        return;
      }
      if (local) {
        const ceiling = run.plan.budget.maxLocalTotalTokens ?? JARVIS_LIMITS.localMaxTotalTokens;
        const used = run.usage.inputTokens + run.usage.outputTokens;
        if (used > ceiling) {
          // The pre-call estimate is deliberately conservative, but the provider
          // reports the truth. If the truth exceeds the persisted ceiling, the
          // result is NOT used and the run fails with the measured number.
          finalizeIfPending({
            dispatched,
            disposition: 'worker-failed',
            ...measured,
            reason: `The local workflow exceeded its ${ceiling}-token ceiling (${used} measured).`,
          });
          step.status = 'failed';
          step.completedAt = this.now();
          step.error =
            `The local workflow exceeded its ${ceiling}-token ceiling (${used} measured). ` +
            'The result was not used and nothing was changed.';
          return;
        }
      }
      // Record what actually happened, so a truncated reply is attributable
      // from the run itself rather than only from a provider log.
      if (outcome.ok) {
        finalizeIfPending({
          dispatched,
          disposition: outcome.outcome === 'no_findings' ? 'no-findings' : 'completed',
          committed: true,
          ...measured,
        });
        step.status = 'completed';
        step.completedAt = this.now();
        step.outcome = outcome.outcome;
        step.findings = outcome.findings;
        step.uncertainties = outcome.uncertainties.slice(0, JARVIS_LIMITS.maxListItems);
        step.output =
          outcome.outcome === 'no_findings'
            ? 'The worker returned a parseable reply with no supported finding for this focus. That is a valid no-findings result, not a failed check.'
            : outcome.summary;
        delete step.error;
        run.findings = run.findings.filter((f) => f.stepId !== step.id).concat(outcome.findings);
      } else if (this.pauseRequested.has(run.id)) {
        finalizeIfPending({
          dispatched,
          disposition: dispatched ? 'paused-after-dispatch' : 'paused-before-dispatch',
          ...measured,
          reason: 'Paused — the response was not used.',
        });
        step.status = 'pending';
        step.error = 'Paused — the read-only step will be retried on resume.';
      } else if (token.isCancelled()) {
        finalizeIfPending({
          dispatched,
          disposition: dispatched ? 'cancelled-after-dispatch' : 'cancelled-before-dispatch',
          ...measured,
          reason: 'Cancelled — nothing from this worker was used.',
        });
        step.status = 'cancelled';
        step.completedAt = this.now();
        step.outcome = 'cancelled';
        step.error = 'Cancelled — nothing from this worker was used.';
      } else {
        const timedOut =
          outcome.stages.transport.errorCode === 'local_timeout' ||
          /(^|\s)local_timeout:/.test(outcome.error ?? '');
        finalizeIfPending({
          dispatched,
          disposition: timedOut
            ? 'timeout'
            : outcome.outcome === 'transport_failed'
              ? 'transport-failed'
              : 'worker-failed',
          ...measured,
          reason: outcome.error || 'The worker produced no verified finding.',
        });
        step.status = 'failed';
        step.completedAt = this.now();
        step.outcome = outcome.outcome;
        step.error = outcome.error || 'The worker produced no verified finding.';
      }
    } catch (e) {
      const state = (e as { dispatchState?: unknown })?.dispatchState as JarvisDispatchState | undefined;
      const dispatched = attempt ? dispatchedForAccounting(state) : false;
      const message = e instanceof Error ? e.message : String(e);
      if (this.pauseRequested.has(run.id)) {
        finalizeIfPending({
          dispatched,
          disposition: dispatched ? 'paused-after-dispatch' : 'paused-before-dispatch',
          reason: message,
        });
        step.status = 'pending';
        step.error = dispatched
          ? 'Paused after the provider accepted the request. The attempt is recorded and this step will be retried on resume.'
          : 'Paused before a provider request was sent. No attempt was consumed; this step will be retried on resume.';
      } else if (token.isCancelled()) {
        finalizeIfPending({
          dispatched,
          disposition: dispatched ? 'cancelled-after-dispatch' : 'cancelled-before-dispatch',
          reason: message,
        });
        step.status = 'cancelled';
        step.completedAt = this.now();
        step.outcome = 'cancelled';
        step.error = 'Cancelled — nothing from this worker was used.';
      } else {
        // A reservation that is still pending at this point threw BEFORE the
        // transport was called (preflight, budget or token ceiling). It is not
        // a provider attempt.
        finalizeIfPending({
          dispatched,
          disposition: dispatched ? 'transport-failed' : 'budget-refused',
          reason: message,
        });
        step.status = 'failed';
        step.completedAt = this.now();
        step.outcome = 'transport_failed';
        step.error = message;
      }
    } finally {
      release();
    }
  }

  // ── Synthesis ─────────────────────────────────────────────────────────────

  /**
   * Offline synthesis is APP-COMPOSED, not model-composed.
   *
   * The local 4B already produced the findings; asking it again to summarise
   * them would double the slowest part of a CPU job and give it a second chance
   * to assert a change it cannot make. The application renders only the evidence
   * its own validator accepted, and says plainly that nothing was executed.
   */
  private executeLocalSynthesis(run: JarvisRun, step: JarvisStep): void {
    const startedAt = this.now();
    step.status = 'running';
    // No provider attempt: offline synthesis is app-composed. Keeping this at
    // zero is what lets `usage.attempts` mean worker invocations, not steps.
    step.startedAt = startedAt;
    step.lastActivityAt = startedAt;
    step.runtime = 'local';
    const language = classifyTurn(run.goal).language;
    const workerUncertainties = Object.values(run.steps)
      .flatMap((s) => s.uncertainties ?? [])
      .filter(Boolean);
    run.synthesis = composeLocalEvidenceSummary({
      findings: run.findings,
      sources: run.sources,
      language,
      ...(run.coverage ? { coverage: run.coverage } : {}),
      ...(this.localIdentityLabel(run) ? { modelIdentity: this.localIdentityLabel(run) } : {}),
      uncertainties: workerUncertainties,
    });
    step.status = 'completed';
    step.completedAt = this.now();
    step.output = run.synthesis.answer;
    step.provider = 'local';
    step.model = 'app-composed evidence summary';
    step.stages = {
      transport: { ok: true, attempts: 0, latencyMs: 0, runtime: 'local' },
      parse: { ok: true, attempts: 0 },
      evidence: {
        ok: true,
        acceptedFindings: run.findings.length,
        rejectedReferences: 0,
        rejectedCompletionClaims: 0,
      },
    };
    delete step.error;
  }

  private async executeSynthesis(run: JarvisRun, step: JarvisStep, token: CancellationToken): Promise<void> {
    if (token.isCancelled()) return;
    this.assertRuntimeIntegrity(run);
    if (run.workerRuntime === 'local') {
      this.executeLocalSynthesis(run, step);
      this.touch(run);
      this.emit();
      return;
    }
    step.status = 'running';
    step.attempts += 1;
    step.startedAt = this.now();
    step.lastActivityAt = step.startedAt;
    this.touch(run);
    this.emit();

    const controller = new AbortController();
    const release = this.registerAbort(run.id, controller);
    // P1-02a: resolve the provider INSIDE the guarded block, so a missing or
    // revoked cloud authorization fails the synthesis truthfully and sends
    // nothing.
    let cloud: CloudService;
    const actionSteps = run.plan.steps.filter((s) => s.kind === 'action');
    const artifactContext = await this.buildArtifactContext(run);
    const prompt = buildSynthesisPrompt({
      goal: run.goal,
      projectName: run.projectName,
      findings: run.findings,
      actionSteps,
      sources: run.sources,
      artifactContext,
    });

    let lastError = '';
    try {
      cloud = this.cloudForRun(run);
      for (let attempt = 1; attempt <= Math.max(1, step.maxAttempts); attempt += 1) {
        if (run.usage.estimatedCostUsd >= run.plan.budget.maxCostUsd) {
          lastError = `Cost budget reached ($${run.plan.budget.maxCostUsd.toFixed(2)}).`;
          break;
        }
        const user =
          lastError && attempt > 1
            ? `${prompt.user}\n\nYOUR PREVIOUS REPLY WAS REJECTED: ${lastError}. Return the required JSON only.`
            : prompt.user;
        const response = await withTimeout(
          (signal) =>
            cloud.chat(user, prompt.system, {
              maxTokens: step.maxTokens,
              temperature: 0.1,
              taskProfile: 'tool_use',
              signal,
            }),
          step.timeoutMs,
          controller.signal
        );
        const input = Number(response?.usage?.prompt_tokens) || 0;
        const output = Number(response?.usage?.completion_tokens) || 0;
        const reasoningRaw = response?.usage?.reasoning_tokens;
        const reasoningTokens =
          reasoningRaw !== undefined && reasoningRaw !== null && Number.isFinite(Number(reasoningRaw))
            ? Number(reasoningRaw)
            : undefined;
        const usage: JarvisUsage = {
          requests: 1,
          inputTokens: input,
          outputTokens: output,
          estimatedCostUsd: 0,
          ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
        };
        if (input + output > 0) {
          const { costForUsage } = await import('../aiPerformanceTracker');
          usage.estimatedCostUsd = costForUsage(
            String(response.provider ?? cloud.getProviderName()),
            response.model || cloud.getModel(),
            {
              inputTokens: input,
              outputTokens: output,
              reported: true,
            }
          );
        }
        mergeUsage(run.usage, usage);
        mergeUsage((step.usage ??= emptyUsage()), usage);

        if (!response.response || !response.response.trim()) {
          lastError = response.diagnostic || 'the provider returned an empty reply';
          continue;
        }
        const parsed = parseSynthesisReply(response.response, actionSteps);
        if (!parsed.ok) {
          lastError = parsed.error;
          continue;
        }
        const allowed = allowedSynthesisIds(run.findings, run.sources);
        const verified = verifyAnswerReferences(parsed.reply.answer, allowed);
        // A late synthesis must not be committed to a cancelled/paused run.
        if (token.isCancelled() || this.pauseRequested.has(run.id) || this.runs.get(run.id) !== run) {
          step.status = token.isCancelled() ? 'cancelled' : 'pending';
          step.completedAt = token.isCancelled() ? this.now() : undefined;
          step.error = token.isCancelled()
            ? 'Cancelled — the late synthesis response was not used.'
            : 'Paused — synthesis will run again on resume.';
          return;
        }
        const droppedActions = parsed.dropped.length > 0 ? `Dropped ${parsed.dropped.length} unusable action(s).` : '';
        // A cross-document conflict is a synthesis-stage fact. The deterministic
        // detector is quote-grounded, so its entries are added even when the
        // parent model missed the disagreement — and they are the only entries
        // that carry two verbatim quotes from two named sources.
        const detected = detectSourceContradictions(run.sources);
        run.synthesis = {
          summary: parsed.reply.answer.slice(0, 500),
          answer: verified.answer,
          contradictions: [
            ...detected.map(describeContradiction),
            ...parsed.reply.contradictions,
          ].slice(0, JARVIS_LIMITS.maxListItems),
          ...(detected.length > 0 ? { contradictionEntries: detected } : {}),
          uncertainties: [
            ...parsed.reply.uncertainties,
            ...(detected.length === 0
              ? [
                  'No direct cross-source contradiction was established by the deterministic check (same proposition asserted and negated in two sources).',
                ]
              : []),
            ...(verified.removed.length > 0
              ? [`${verified.removed.length} cited id(s) were not part of the verified evidence and were removed.`]
              : []),
            ...(droppedActions ? [droppedActions] : []),
          ],
          verifiedEvidence: new Set(run.findings.flatMap((f) => f.evidence.map((e) => `${e.sourceId}|${e.quote ?? ''}`))).size,
          provider: String(response.provider ?? cloud.getProviderName()),
          model: response.reportedModel || response.model || cloud.getModel(),
        };
        for (const proposal of parsed.reply.actions) {
          const target = run.steps[proposal.stepId];
          if (!target) continue;
          // Content only. The tool, project and target are app-owned and cannot
          // be changed by synthesis (`sanitizeSynthesisArgs` enforces the keys).
          target.actionArgs = { ...(target.actionArgs ?? {}), ...proposal.args };
        }
        step.status = 'completed';
        step.completedAt = this.now();
        step.output = run.synthesis.answer;
        step.provider = run.synthesis.provider;
        step.model = run.synthesis.model;
        delete step.error;
        return;
      }

      if (this.pauseRequested.has(run.id)) {
        step.status = 'pending';
        step.attempts = Math.max(0, step.attempts - 1);
        step.error = 'Paused — synthesis will run again on resume.';
      } else if (token.isCancelled()) {
        step.status = 'cancelled';
        step.completedAt = this.now();
        step.error = 'Cancelled before synthesis completed.';
      } else {
        step.status = 'failed';
        step.completedAt = this.now();
        step.error = lastError || 'Synthesis produced no valid result.';
      }
    } catch (e) {
      if (this.pauseRequested.has(run.id)) {
        step.status = 'pending';
        step.attempts = Math.max(0, step.attempts - 1);
        step.error = 'Paused — synthesis will run again on resume.';
      } else if (token.isCancelled()) {
        step.status = 'cancelled';
        step.completedAt = this.now();
        step.error = 'Cancelled before synthesis completed.';
      } else {
        step.status = 'failed';
        step.completedAt = this.now();
        step.error = e instanceof Error ? e.message : String(e);
      }
    } finally {
      release();
    }
  }

  private async buildArtifactContext(run: JarvisRun): Promise<string | undefined> {
    const step = run.plan.steps.find((s) => s.kind === 'action' && (s.actionTool === 'edit_artifact' || s.actionTool === 'publish_artifact'));
    if (!step) return undefined;
    const targetId = String(step.actionArgs?.id ?? '');
    const targetName = String(step.actionArgs?.targetName ?? '');
    if (!targetId && !targetName) return undefined;
    try {
      let id = targetId;
      if (!id && targetName && run.projectId) {
        const list = await this.deps.listArtifacts?.(run.projectId);
        id = list?.find((a) => a.title === targetName)?.id ?? '';
      }
      if (!id) return undefined;
      const doc = await this.deps.getArtifact?.(id);
      if (!doc?.document?.blocks) return undefined;
      // A model-supplied artifact id is untrusted. Never read another project's
      // document into the synthesis prompt, and never treat an unowned
      // document as in scope.
      if (!run.projectId || doc.detail?.summary?.projectId !== run.projectId) return undefined;
      return `Document: "${doc.detail?.summary?.title ?? targetName}" (id: ${id}, revision ${doc.detail?.summary?.currentRevisionNumber ?? '?'})\n${renderBlocksForModel(doc.document.blocks)}`;
    } catch {
      return undefined;
    }
  }

  // ── Actions (the ONLY writer) ─────────────────────────────────────────────

  private async executeAction(run: JarvisRun, step: JarvisStep, token: CancellationToken): Promise<void> {
    this.assertRuntimeIntegrity(run);
    const tool = step.actionTool;
    if (!tool) {
      step.status = 'failed';
      step.error = 'The action step has no app-authorised tool.';
      return;
    }
    if (run.workerRuntime === 'local') {
      // A local/offline run is read-only by construction. Even a tampered
      // stored plan cannot turn it into a writer.
      step.status = 'failed';
      step.completedAt = this.now();
      step.error =
        'This is an offline read-only run. No action may execute and nothing was changed.';
      return;
    }
    if (token.isCancelled()) {
      step.status = 'cancelled';
      step.completedAt = this.now();
      return;
    }
    step.status = 'running';
    step.attempts += 1;
    step.startedAt = this.now();
    step.lastActivityAt = step.startedAt;
    this.touch(run);
    this.emit();

    const args: Record<string, unknown> = this.actionArgsFor(run, step);
    // A publication that follows a create in THIS run targets the exact
    // document this run created, never a same-titled one.
    if (tool === 'publish_artifact') {
      if (step.actionTarget === 'created' && !args.id && !args.targetName) {
        step.status = 'failed';
        step.completedAt = this.now();
        step.error = 'The document this publication names was not created by this run. Nothing was published.';
        return;
      }
    }
    if (tool === 'edit_artifact' && !args.id && !args.targetName) {
      step.status = 'failed';
      step.completedAt = this.now();
      step.error = 'No document was resolved for the requested edit. Nothing was changed.';
      return;
    }

    const record: JarvisActionRecord = {
      stepId: step.id,
      toolName: tool,
      status: 'pending',
      summary: step.title,
      ...(step.actionTarget ? { target: step.actionTarget } : {}),
    };
    run.actions = run.actions.filter((a) => a.stepId !== step.id).concat(record);

    try {
      const context = await this.buildExecutionContext(run);
      // The executor's own pre-dispatch gate rechecks this; the token check
      // here is what prevents the call from being MADE after a cancel.
      token.throwIfCancelled();
      // The cost budget governs MODEL calls. A write costs no provider tokens,
      // so a reached budget must not silently block an already-authorised,
      // evidence-backed action.
      const executeTool = this.deps.executeTool!;
      const result = await executeTool(
        { id: `jarvis-${run.id}-${step.id}`, name: tool, args },
        context
      );
      const metadata = result.metadata ?? {};

      if (metadata.requiresApproval) {
        step.status = 'awaiting_approval';
        step.completedAt = this.now();
        step.error = 'Waiting for the existing human approval card. Nothing was published or deleted.';
        record.status = 'awaiting_approval';
        record.approvalId = String(metadata.approvalId ?? '');
        record.approvalRequestedAt = this.now();
        record.summary = textOf(result.content) || step.title;
        // Pin the document revision the card names, so reconciliation can tell
        // THIS publication from a later manual one.
        if (tool === 'publish_artifact' && args.id) {
          try {
            const doc = await this.deps.getArtifact?.(String(args.id));
            const revisionId = doc?.detail?.summary?.currentRevisionId;
            if (revisionId) record.approvalTargetRevisionId = String(revisionId);
          } catch {
            /* the revision is a precision aid; createdAt still bounds the match */
          }
        }
        run.status = 'awaiting_approval';
        this.touch(run);
        this.emit();
        return;
      }

      if (!wasApplied(result.content, metadata)) {
        step.status = 'failed';
        step.completedAt = this.now();
        step.error = textOf(result.content) || 'The executor refused the action.';
        record.status = 'refused';
        record.summary = step.error;
        this.failDependents(run, step.id);
        return;
      }

      const readBack = await this.readBack(tool, args, result, metadata, run.projectId);
      if (!readBack.ok) {
        step.status = 'failed';
        step.completedAt = this.now();
        step.error =
          `The executor reported a change, but it did not read back as written (${readBack.reason}). ` +
          'The target may contain a partial result — inspect it before retrying.';
        record.status = 'failed';
        record.summary = step.error;
        this.failDependents(run, step.id);
        return;
      }

      await this.markActionApplied(run, step, record, readBack, textOf(result.content));
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (token.isCancelled()) {
        step.status = 'cancelled';
        record.status = 'refused';
        record.summary = 'Cancelled before the action executed — nothing was changed.';
      } else {
        step.status = 'failed';
        record.status = 'failed';
        record.summary = message;
      }
      step.completedAt = this.now();
      step.error = record.summary;
      this.failDependents(run, step.id);
    }
  }

  private failDependents(run: JarvisRun, failedId: string): void {
    let changed = true;
    while (changed) {
      changed = false;
      for (const step of Object.values(run.steps)) {
        if (step.status !== 'pending') continue;
        if (!step.dependsOn.includes(failedId) && !step.dependsOn.some((d) => run.steps[d]?.status === 'skipped')) continue;
        step.status = 'skipped';
        step.completedAt = this.now();
        step.error = `Skipped because "${failedId}" did not complete. Nothing was changed by this step.`;
        changed = true;
      }
    }
  }

  /** Read the persisted row/document back. Success is not claimed on the executor's word alone. */
  private async readBack(
    tool: string,
    args: Record<string, unknown>,
    result: ToolResult,
    metadata: Record<string, any>,
    projectId?: string
  ): Promise<VerifiedEffect | { ok: false; reason: string }> {
    try {
      if (tool === 'create_task') {
        const id = String(metadata.createdId ?? metadata.id ?? '');
        if (!id) return { ok: false, reason: 'the executor returned no task id' };
        const row = await this.deps.invoke('task:get', { id });
        if (!row || row.id !== id) return { ok: false, reason: 'the task could not be read back' };
        if (projectId && row.projectId && row.projectId !== projectId) {
          return { ok: false, reason: 'the task belongs to another project' };
        }
        return { ok: true, id, resultId: id, detail: `Read back task "${row.title}" (${row.status}).` };
      }
      if (tool === 'create_artifact' || tool === 'edit_artifact') {
        const id = String(metadata.artifactId ?? args.id ?? '');
        // A revision id is REQUIRED. Without it "the document exists" would
        // credit any pre-existing artifact, which is the restored-attribution
        // defect the fourth-gate review found.
        const revisionId = String(metadata.revisionId ?? '');
        if (!id) return { ok: false, reason: 'the executor returned no artifact id' };
        if (!revisionId) return { ok: false, reason: 'the executor returned no revision id' };
        const doc = await this.deps.getArtifact?.(id);
        if (!doc?.detail?.summary) return { ok: false, reason: 'the document could not be read back' };
        if (projectId && doc.detail.summary.projectId !== projectId) {
          return { ok: false, reason: 'the document belongs to another project' };
        }
        const revision = doc.detail.summary.currentRevisionNumber;
        if (doc.detail.revision?.id && revisionId !== doc.detail.revision.id) {
          return { ok: false, reason: 'the current revision is not the one the executor reported' };
        }
        return {
          ok: true,
          id,
          artifactId: id,
          revisionId,
          resultId: id,
          detail: `Read back "${doc.detail.summary.title}" at revision ${revision}.`,
        };
      }
      if (tool === 'publish_artifact') {
        const artifactId = String(metadata.artifactId ?? args.id ?? '');
        const publicationId = String(metadata.publicationId ?? '');
        if (!artifactId || !publicationId) return { ok: false, reason: 'the publication record was not returned' };
        const doc = await this.deps.getArtifact?.(artifactId).catch(() => null);
        if (!doc?.detail?.summary?.id) return { ok: false, reason: 'the document could not be read back' };
        if (projectId && doc.detail.summary.projectId !== projectId) {
          return { ok: false, reason: 'the document belongs to another project' };
        }
        const pubs = (await this.deps.listPublications?.(artifactId).catch(() => [])) ?? [];
        if (!pubs.some((p: any) => p.id === publicationId)) {
          return { ok: false, reason: 'the publication is not on the document record' };
        }
        const pub: any = pubs.find((p: any) => p.id === publicationId);
        return {
          ok: true,
          id: artifactId,
          artifactId,
          publicationId,
          revisionId: String(pub?.revisionId ?? ''),
          resultId: artifactId,
          detail: `Read back publication ${pub?.label ?? publicationId} (${pub?.fileName ?? 'file'}).`,
        };
      }
      if (tool === 'update_task') {
        const id = String(args.id ?? '');
        if (!id) return { ok: false, reason: 'no task id to read back' };
        const row = await this.deps.invoke('task:get', { id });
        if (!row || row.id !== id) return { ok: false, reason: 'the task could not be read back' };
        if (projectId && row.projectId && row.projectId !== projectId) {
          return { ok: false, reason: 'the task belongs to another project' };
        }
        return { ok: true, id, resultId: id, detail: `Read back task "${row.title}" (${row.status}).` };
      }
      return { ok: true, detail: textOf(result.content) };
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
  }

  // ── Authority (the original user request, not the workers) ────────────────

  private async buildExecutionContext(run: JarvisRun): Promise<ExecutionContext> {
    const goal = run.goal;
    const intent = classifyTurn(goal);
    let entities: ResolvedEntity[] = [];
    try {
      entities = await preflightEntities(goal, intent);
    } catch {
      entities = [];
    }
    const actionTools = run.plan.steps.filter((s) => s.kind === 'action').map((s) => s.actionTool).filter(Boolean);
    const documentOps = actionTools
      .map((tool) => (tool === 'create_artifact' ? 'create' : tool === 'edit_artifact' ? 'edit' : tool === 'publish_artifact' ? 'publish' : null))
      .filter((op): op is 'create' | 'edit' | 'publish' => Boolean(op));
    const canonicalAsks = actionTools
      .map((tool) => (tool === 'create_task' || tool === 'update_task' ? ('task' as const) : null))
      .filter((r): r is 'task' => Boolean(r));

    const baseGrants = resolveChatMutationAuthority({
      userMessage: goal,
      writeBasisCandidates: findExplicitWriteCandidates(goal),
      establishedProjectContext: { projectId: run.projectId },
      entityResolution: entities,
      turnIdentity: run.id,
    });

    let resolvedArtifactTarget: { artifactId: string; projectId?: string; title?: string } | undefined;
    if (documentOps.length > 0) {
      const action = run.plan.steps.find((s) => s.kind === 'action' && (s.actionTool === 'edit_artifact' || s.actionTool === 'publish_artifact'));
      const id = String(action?.actionArgs?.id ?? '');
      const name = String(action?.actionArgs?.targetName ?? '');
      if (id) {
        const doc = this.deps.getArtifact ? await this.deps.getArtifact(id).catch(() => null) : null;
        // The target is bound only when the artifact's OWN project agrees with
        // the run's trusted project. A foreign or unowned id is left unbound,
        // so no cross-project grant is created.
        if (
          doc?.detail?.summary &&
          run.projectId &&
          doc.detail.summary.projectId === run.projectId
        ) {
          resolvedArtifactTarget = {
            artifactId: id,
            projectId: run.projectId,
            title: doc.detail.summary.title,
          };
        }
      } else if (name && run.projectId) {
        const list = await this.deps.listArtifacts?.(run.projectId).catch(() => []);
        const match = list?.find((a) => a.title === name);
        if (match) {
          resolvedArtifactTarget = { artifactId: match.id, projectId: run.projectId, title: match.title };
        }
      }
    }

    const artifactGrants =
      documentOps.length > 0
        ? resolveArtifactMutationGrants({
            resolvedArtifactTarget,
            documentOps,
            projectBinding: run.projectId,
            userMessage: goal,
          })
        : [];

    const authority = createChatMutationAuthority({
      turnId: run.id,
      projectBinding: run.projectId,
      grants: [...baseGrants, ...artifactGrants],
    });

    const envelope = deriveWriteEnvelope(goal, intent, {
      ...(documentOps.length > 0
        ? { documentScope: true, documentOps, canonicalAsks }
        : {}),
      ...(actionTools.includes('create_artifact') ? { artifact: true } : {}),
    });

    return {
      sessionId: run.conversationId,
      projectId: run.projectId,
      rawUserMessage: goal,
      // The run's goal was derived from the operator's own message at creation
      // (a restored write-capable run is failed before it can execute). It is
      // still the one trusted text a nested capability may read.
      trustedUserMessage: goal,
      jarvisRunId: run.id,
      aiSource: 'jarvis',
      isolateWorkingSet: true,
      turnId: run.id,
      projectScope: run.projectId
        ? { kind: 'trusted', projectId: run.projectId, projectName: run.projectName ?? '' }
        : { kind: 'none' },
      ...(run.projectId ? { namedProjectId: run.projectId, namedProjectName: run.projectName ?? '' } : {}),
      mutationAuthority: authority,
      mutationPolicy: deriveTurnMutationPolicy(goal, intent),
      writeEnvelope: envelope,
      // Both the surface hint and the turn target come from the VALIDATED
      // artifact target (same project as the run). A raw `args.id` is never
      // promoted to a turn target on its own.
      ...(documentOps.length > 0 && resolvedArtifactTarget
        ? { surfaceArtifactId: resolvedArtifactTarget.artifactId, turnArtifactId: resolvedArtifactTarget.artifactId }
        : {}),
    } as ExecutionContext;
  }

  // ── Finalisation ─────────────────────────────────────────────────────────

  finalize(run: JarvisRun): void {
    // Any still-pending step whose dependency did not complete is truthfully
    // skipped, never left "pending" under a completed run.
    let changed = true;
    while (changed) {
      changed = false;
      for (const step of Object.values(run.steps)) {
        if (step.status !== 'pending') continue;
        const blocked = step.dependsOn.some((d) =>
          ['failed', 'skipped', 'cancelled'].includes(run.steps[d]?.status)
        );
        if (blocked) {
          step.status = 'skipped';
          step.completedAt = this.now();
          step.error = 'Skipped because a dependency did not complete. Nothing was changed by this step.';
          changed = true;
        }
      }
    }

    const steps = Object.values(run.steps);
    const failed = steps.filter((s) => s.status === 'failed');
    const awaiting = steps.filter((s) => s.status === 'awaiting_approval');
    const pending = steps.filter((s) => s.status === 'pending' || s.status === 'running');
    const cancelled = steps.filter((s) => s.status === 'cancelled');

    if (run.cancelReason || cancelled.length > 0) {
      run.status = 'cancelled';
      run.completedAt = this.now();
      run.error = run.cancelReason || 'Cancelled.';
      return;
    }
    if (awaiting.length > 0) {
      run.status = 'awaiting_approval';
      return;
    }
    if (pending.length > 0) {
      run.status = 'failed';
      run.completedAt = this.now();
      run.error = 'The workflow could not progress: work remains pending with no runnable step.';
      return;
    }
    if (failed.length > 0) {
      run.status = 'failed';
      run.completedAt = this.now();
      const analysisSteps = steps.filter((s) => s.kind === 'analysis');
      const completedAnalysis = analysisSteps.filter((s) => s.status === 'completed');
      const partialNote =
        completedAnalysis.length > 0
          ? `${completedAnalysis.length} of ${analysisSteps.length} analysis step(s) completed. ` +
            'The verified findings from those steps are shown, and the analysis is NOT complete. '
          : '';
      run.error =
        `${partialNote}${failed.length} step(s) failed. ` +
        failed.slice(0, 3).map((s) => `${s.title}: ${s.error ?? 'failed'}`).join(' | ');
      return;
    }
    run.status = 'completed';
    run.completedAt = this.now();
  }

  // ── Sources ───────────────────────────────────────────────────────────────

  /**
   * Documents the project actually owns. Membership is resolved from the
   * project's linked knowledge bases, never assumed: an absent `projectId` is
   * NOT permission to read a document, and a document from another project is
   * refused before its text enters a worker or a cloud request.
   */
  private async allowedDocumentIds(projectId: string): Promise<Set<string>> {
    const allowed = new Set<string>();
    const knowledgeBases = (await this.deps.invoke('project:getLinkedKnowledgeBases', {
      id: projectId,
    })) as Array<{ id?: string }>;
    for (const kb of Array.isArray(knowledgeBases) ? knowledgeBases : []) {
      const kbId = String(kb?.id ?? '').trim();
      if (!kbId) continue;
      const documents = (await this.deps.invoke('knowledgebase:listDocuments', { id: kbId })) as Array<{
        id?: string;
      }>;
      for (const doc of Array.isArray(documents) ? documents : []) {
        const docId = String(doc?.id ?? '').trim();
        if (docId) allowed.add(docId);
      }
    }
    return allowed;
  }

  private async collectSources(
    input: StartJarvisWorkflowInput,
    projectId: string | undefined,
    runtime: JarvisWorkerRuntime,
    pastedContent = ''
  ): Promise<{ sources: JarvisSource[]; coverage: JarvisSourceCoverage }> {
    const docs: JarvisSource[] = [];
    // Pasted content is DATA the user supplied, not a project document. It has
    // no notebook id to resolve; it is bounded here and supplied to read-only
    // workers only. It never authorises anything.
    const pasted = pastedContent.trim()
      ? [
          {
            id: 'pasted-content',
            label: 'Pasted content (user-supplied, not a project document)',
            kind: 'document' as const,
            ...(projectId ? { projectId } : {}),
            text: pastedContent.trim().slice(0, JARVIS_LIMITS.cloudMaxSourceChars),
          },
        ]
      : [];
    const requestedAll = input.sources ?? [];
    const requested = requestedAll.slice(0, JARVIS_LIMITS.maxWorkers);
    // A document beyond the worker cap is a KNOWN omission and must be counted,
    // not silently disappear from the coverage report.
    let collectorOmitted = Math.max(0, requestedAll.length - requested.length);
    if (requested.length > 0 && !projectId) {
      throw new Error(
        'A document analysis needs a project, because a document with no project association is not evidence of permission. ' +
          'Link the notebook to the project and retry. Nothing was started and nothing was changed.'
      );
    }
    let refusedDocuments = 0;
    let unreadDocuments = 0;
    const unreadReasons: string[] = [];
    if (requested.length > 0 && projectId) {
      let allowed: Set<string>;
      try {
        allowed = await this.allowedDocumentIds(projectId);
      } catch (e) {
        throw new Error(
          `The project's linked documents could not be resolved (${e instanceof Error ? e.message : String(e)}). ` +
            'No document text was read and nothing was started.'
        );
      }
      for (const source of requested) {
        const id = String(source.id ?? '').trim();
        if (!id) continue;
        if (!allowed.has(id)) {
          // Refused, but the rest of a mixed collection may still be analysed.
          // The refusal is reported, never silently dropped and never read.
          refusedDocuments += 1;
          unreadReasons.push(`Document ${id} was refused: it is not part of this project's linked notebooks.`);
          continue;
        }
        const label = String(source.label || source.name || id);
        let text = '';
        let reason = '';
        try {
          const content = await this.deps.invoke('knowledgebase:getDocumentContent', { docId: id });
          text = String(content?.content ?? content?.text ?? '');
          if (!text.trim()) reason = 'the document returned no extractable text';
        } catch (e) {
          reason = `the document could not be read (${e instanceof Error ? e.message : String(e)})`;
          appWarn('[Jarvis]', 'A source document could not be read', { id, error: String(e) });
        }
        const safeLabel = `Document: ${contentName(source, id)}`.replace(/^Document: Document: /, 'Document: ');
        if (!text.trim()) {
          unreadDocuments += 1;
          unreadReasons.push(`Document "${label}" was not read: ${reason || 'no extractable text'}.`);
          docs.push({
            id,
            label: safeLabel,
            kind: 'document',
            projectId,
            unread: true,
            unreadReason: reason || 'no extractable text',
          });
          continue;
        }
        docs.push({
          id,
          label: safeLabel,
          kind: 'document',
          projectId,
          text,
        });
      }
    }

    const registers: JarvisSource[] = [];
    let unknownReason: string | undefined;
    if (projectId) {
      const list = async (command: string, kind: JarvisSource['kind'], keys: string[], label: (r: any) => string) => {
        try {
          const rows = (await this.deps.invoke(command, { projectId })) || [];
          for (const row of Array.isArray(rows) ? rows : []) {
            if (!row?.id) continue;
            registers.push({
              id: String(row.id),
              label: label(row),
              kind,
              projectId,
              text: rowExcerpt(row, keys),
            });
          }
        } catch (e) {
          unknownReason = `the ${kind} register could not be read, so its total is unknown`;
          appWarn('[Jarvis]', `Project ${kind} records could not be read`, { error: String(e) });
        }
      };
      await Promise.all([
        list('task:list', 'task', ['title', 'status', 'priority', 'dueDate', 'assignee', 'description'], (r) =>
          `Task: ${r.title ?? r.id} [${r.status ?? '?'}]`
        ),
        list('rfi:list', 'rfi', ['rfiNo', 'subject', 'status', 'responseDue', 'question', 'answer'], (r) =>
          `RFI ${r.rfiNo ?? ''}: ${r.subject ?? r.id} [${r.status ?? '?'}]`
        ),
        list('risk:list', 'risk', ['title', 'status', 'riskScore', 'probability', 'impact', 'description', 'mitigation'], (r) =>
          `Risk: ${r.title ?? r.id} [${r.status ?? '?'}]`
        ),
      ]);
      try {
        const artifactRows = (await this.deps.listArtifacts?.(projectId)) ?? [];
        collectorOmitted += Math.max(0, artifactRows.length - 10);
        for (const a of artifactRows.slice(0, 10)) {
          registers.push({
            id: a.id,
            label: `Work product: ${a.title}`,
            kind: 'artifact',
            projectId,
            text: `Work product "${a.title}" (id: ${a.id}) exists on this project.`,
          });
        }
      } catch {
        unknownReason = unknownReason || 'the work-product list could not be read, so its total is unknown';
      }
    }

    const all = [...pasted, ...docs, ...registers];
    const bounded = all.slice(0, JARVIS_LIMITS.maxCollectedSources);
    const potentiallyRelevant = unknownReason ? null : all.length + collectorOmitted;
    return {
      sources: bounded,
      coverage: {
        potentiallyRelevant,
        retrieved: bounded.length,
        supplied: 0,
        omittedByCap: potentiallyRelevant == null ? 0 : Math.max(0, potentiallyRelevant - bounded.length),
        collectorLimit: JARVIS_LIMITS.maxCollectedSources,
        perWorkerSourceLimit: runtime === 'local' ? JARVIS_LIMITS.localMaxSources : 40,
        truncationChars: runtime === 'local' ? JARVIS_LIMITS.localMaxSourceChars : JARVIS_LIMITS.cloudMaxSourceChars,
        // Unread or refused documents are a known gap even when the total is
        // otherwise established.
        partial: true,
        ...(unknownReason ? { unknownReason } : {}),
        ...(refusedDocuments > 0 ? { refusedDocuments } : {}),
        ...(unreadDocuments > 0
          ? { unreadDocuments, unreadReasons: unreadReasons.slice(0, 10) }
          : {}),
      },
    };
  }

  // ── Supervision (the existing minute heartbeat) ───────────────────────────

  /**
   * Bind to the application's existing `timer:minute`. A run left `running`
   * without a driver (for example after an exceptional exit) is resumed; a
   * paused run is NOT auto-resumed, because Pause is a human decision.
   */
  startSupervisor(): void {
    if (this.supervisorBound) return;
    this.supervisorBound = true;
    // `eventBus` is the application's existing heartbeat. Nothing else in the
    // app currently starts it, and no other module listens to its timer events,
    // so starting it here adds ONE shared minute tick rather than a second
    // scheduler. `start()` is idempotent.
    try {
      eventBus.start();
    } catch (e) {
      appWarn('[Jarvis]', 'The application heartbeat could not be started', { error: String(e) });
    }
    eventBus.on('timer:minute' as any, () => {
      void this.supervise();
    });
  }

  async supervise(): Promise<void> {
    await this.ensureLoaded();
    // A resolved approval is a durable fact even when the click happened in
    // another surface (or the process was killed before the checkpoint). Check
    // it before driving, so a run cannot wait on a decision that no longer
    // exists.
    await this.reconcileAwaitingApprovals();
    for (const run of this.list()) {
      if (run.status === 'running' && !this.driving.has(run.id)) {
        // It has a durable plan and completed steps; only unfinished work runs.
        void this.drive(run.id);
      }
    }
  }
}

function contentName(source: { id: string; label?: string; name?: string }, fallback: string): string {
  return String(source.label || source.name || fallback);
}

/** The one production engine. Tests construct their own with injected deps. */
export const jarvisEngine = new JarvisEngine();
