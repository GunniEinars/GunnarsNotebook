/**
 * The renderer half of the one-assistant bridge.
 *
 * Gunnars Notebook ran **two** assistants. In-app chat went through
 * `toolExecutor` with every guard the incident log produced —
 * [`targetResolution`](./targetResolution.ts) so a write resolves a row or
 * refuses, [`wasApplied`](./toolOutcome.ts) so a refusal is never narrated as a
 * success, [`updateDiff`](./updateDiff.ts) so a no-op is not an action. The
 * Telegram bot chatted through the Rust API server, which parsed its own action
 * blocks and ran them through a separate `execute_crud_action`: it trusted
 * `args.id` outright, knew seven verb families and none of the nine registers,
 * and had no notion of a refusal.
 *
 * Telegram is how a PM uses this from site. Every safety fix had landed on the
 * surface they were not using.
 *
 * Rust now emits `atlas:tool-request`; this module runs the call through the
 * ONE executor and replies with `renderer_tool_result`. The `ToolResult` goes
 * back whole — `content` **and** `metadata` — because `metadata.notApplied` is
 * how the Rust side tells "done" from "declined".
 *
 * It also publishes the tool catalogue on boot. `toolSchemas.ts` is the single
 * source of truth for what Atlas can call and it is TypeScript, so Rust cannot
 * read it at compile time; hand-maintaining a second list there is exactly how
 * the Rust executor came to know seven verbs while this one knew 86.
 */
import { tauriAdapter } from './tauriAdapter';
import { toolExecutor } from './toolExecutor';
import { renderToolCatalog } from './toolCatalog';
import { routedChat } from './routedChat';
import { agentController } from './agentController';
import type { AgentResponse } from '../types/agent';
import { appError, appWarn } from '../store/useLogStore';
import { outcomeFromToolResult, type ExecutionOutcome } from './atlasRuntime/executionOutcome';
import { claimCorrection } from './atlasRuntime/claimVerification';
import type { ClaimScope } from './atlasRuntime/claimCheck';
import { buildClaimEvidence } from './atlasRuntime/claimEvidence';
import { classifyTurn, routeCapability } from './atlasRuntime';
import { claimWriteFamilyFor } from './atlasRuntime/documentWriteTurn';
import { isWriteOperationName } from './writePredicate';

interface ToolRequest {
  requestId: string;
  tool: string;
  args: Record<string, unknown>;
  source: string;
}

/**
 * One claim-verification request from a NON-renderer surface (today, the
 * Telegram / Notebook API chat endpoint in Rust).
 *
 * Rust already knows what the turn DID — which tool calls ran and which were
 * refused (`metadata.notApplied`) — because every action travels through
 * `execute_via_renderer`. What it cannot know is whether the model's REPLY
 * asserts a completed change, and it must not re-implement that bilingual
 * taxonomy in a second place. So the outcome facts travel up here and the ONE
 * verifier (`atlasRuntime/claimVerification`) produces the correction.
 */
interface ClaimVerifyRequest {
  requestId: string;
  /** MODEL-authored reply text, action/think blocks already removed. */
  modelText: string;
  /** App-authored notices already appended (refusals, created-lines). */
  trustedText?: string;
  /** The user's message, so the turn's intent and family can be derived. */
  userMessage: string;
  source: string;
  /**
   * Stage 4 cross-project remediation — the application-owned CLAIM scope: the
   * project / canonical target the app already knows for this turn, supplied by
   * the caller. Rust transports it verbatim and never derives it from user text;
   * the renderer's ONE verifier compares it against the executed evidence so a
   * same-reference write in another project cannot clear the claim. Absent means
   * "no trusted scope", which fails closed.
   */
  claimScope?: ClaimScope | null;
  /**
   * EVERY action the turn executed, with the structured evidence that preserves
   * canonical execution identity: the app-owned `outcome` (target id/kind/
   * project, actual effects, status/code), the `refs` from the call's own
   * arguments and read-back, and the operation `effects`. `applied` is read from
   * the same `metadata.notApplied` the executor sets — never from prose.
   *
   * This replaced a lossy `(toolName, applied)` pair, which discarded the target
   * and let a write to Row B clear a model claim about Row A.
   */
  executed: ClaimExecutionWire[];
}

/** The bounded transport shape for one executed action (Stage 4 remediation). */
interface ClaimExecutionWire {
  tool: string;
  applied?: boolean;
  refs?: string[];
  effects?: { status?: string } | null;
  outcome?: ExecutionOutcome | null;
}

let unlisten: (() => void) | null = null;
let unlistenChat: (() => void) | null = null;
let unlistenClaim: (() => void) | null = null;
let unlistenTurn: (() => void) | null = null;

/**
 * Reply to one request. Any failure to execute still gets a reply — a silent
 * drop would leave the Telegram user waiting out the Rust-side timeout with no
 * idea why, which is worse than an error they can read.
 */
async function reply(requestId: string, result: Record<string, unknown>) {
  try {
    await tauriAdapter.invoke('bridge:toolResult', { requestId, result });
  } catch (e) {
    // The waiter has probably timed out. Nothing further to do, but do not let
    // this bubble into the listener and kill the subscription.
    appError('[ToolBridge]', `Could not return the result for ${requestId}`, { error: String(e) });
  }
}

async function handleRequest(req: ToolRequest): Promise<void> {
  if (!req?.requestId || !req?.tool) return;

  try {
    const result = await toolExecutor.execute(
      { name: req.tool, args: (req.args ?? {}) as Record<string, any> },
      {
        // Recorded in the AI audit log, so a write that arrived over Telegram is
        // distinguishable from one made in the app.
        aiSource: req.source || 'telegram',
        // Stage 6 Phase 2 (B2): the bridge is a non-chat executor with no active
        // project of its own and no shared working-set state with the in-app
        // chat. Fully isolate it — its temporary ids can never be misattributed
        // to, evict, or leak into the chat's set. `executionProjectId` is kept so
        // the isolated set is stamped with the project the call names, for any
        // diagnostic reading of that boundary — see `toolExecutor.execute`.
        executionProjectId:
          typeof (req.args as any)?.projectId === 'string'
            ? String((req.args as any).projectId)
            : undefined,
        isolateWorkingSet: true,
        // No operator UI is attached to this bridge. A tool that needs cloud
        // content authorization (communications review) must therefore fail
        // closed unless a grant for this conversation is ALREADY live.
        cloudConsentSurface: 'headless',
        conversationId: `bridge:${req.source || 'operator'}`,
        // v3.79.23 checkpoint 2b-1 — NO `mutationAuthority` is provided here, on
        // purpose. This bridge is MODEL-origin: Rust hands us a tool call the
        // model produced, without the originating Telegram user message, so no
        // conversational authority can be derived. Every WRITE from this bridge
        // therefore FAILS CLOSED at the mutation-authority gate. Do NOT mint a
        // `system`/`deterministic`/`playbook` authority here — the fix is a
        // coordinated Rust+TypeScript change to carry the user message (2b-3).
        // READ tools are unaffected: reads are never judged by that gate.
      }
    );

    // Stage 4 — normalize the result into the application-owned outcome contract
    // before it leaves the renderer. Existing metadata (notApplied, isError,
    // targetResolution, lifecycle reason, …) is preserved UNTOUCHED and the
    // structured outcome travels beside it, so a surface can tell refused from
    // failed from not-found without parsing prose and without a second executor.
    const outcome = outcomeFromToolResult(req.tool, result);
    const isWrite = isWriteOperationName(req.tool);

    await reply(req.requestId, {
      content: result.content,
      // Carry metadata through untouched. Dropping it would strip notApplied
      // and turn every refusal back into a reported success.
      metadata: {
        ...(result.metadata ?? {}),
        outcome,
        // The bounded claim evidence: canonical target identity (via `outcome`),
        // the call's own reference-like arguments, and the operation effect. Rust
        // transports this verbatim to the ONE verifier; it reinterprets nothing.
        claimEvidence: buildClaimEvidence(req.tool, req.args, result.content || '', outcome, isWrite),
      },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    appError('[ToolBridge]', `Tool '${req.tool}' threw`, { error: String(e) });
    const failedOutcome = outcomeFromToolResult(req.tool, {
      content: `Error running ${req.tool}: ${message}. Nothing was changed.`,
      metadata: { notApplied: true, isError: true },
    });
    await reply(req.requestId, {
      // The wording matters: this is the sentence wasApplied() and the Rust
      // side both read as "no change happened".
      content: `Error running ${req.tool}: ${message}. Nothing was changed.`,
      metadata: {
        notApplied: true,
        outcome: failedOutcome,
        // A thrown write keeps its target scope (Phase 10), so a later success
        // on another row cannot stand in for it.
        claimEvidence: buildClaimEvidence(
          req.tool,
          req.args,
          '',
          failedOutcome,
          isWriteOperationName(req.tool)
        ),
      },
    });
  }
}

/**
 * Verify one model-authored reply against the app's execution evidence.
 *
 * This is the surface-independent half of the Telegram claim-boundary fix: the
 * chat TURN still runs on the local backend in Rust (no renderer dependency for
 * generation, no cloud routing surprise), but the VERDICT is the one shared
 * verifier, so the answer a PM receives on Telegram obeys the same invariant as
 * the in-app chat. It may accept, correct and append; it never executes.
 */
async function handleClaimVerify(req: ClaimVerifyRequest): Promise<void> {
  if (!req?.requestId) return;
  try {
    const intent = classifyTurn(req.userMessage ?? '');
    const family = claimWriteFamilyFor(routeCapability(req.userMessage ?? '', intent));
    const executed = Array.isArray(req.executed) ? req.executed : [];
    const executedTools = executed.map((e) => String(e.tool));
    // This turn's APPLIED writes carry their canonical identity + effects; the
    // FULL set carries the refused/stale writes too, so a generic claim is not
    // cleared across a row that actually failed.
    const evidenceRecords = executed.map((e) => ({
      tool: String(e.tool),
      applied: e.applied === true,
      refs: e.refs ?? [],
      ...(e.effects ? { effects: e.effects } : {}),
      ...(e.outcome ? { outcome: e.outcome } : {}),
      source: 'turn' as const,
    }));
    const appliedWrites = evidenceRecords.filter((e) => e.applied);
    const appliedTools = appliedWrites.map((e) => e.tool);
    const toolRefusalReported = executed.some(
      (e) => e.applied !== true && isWriteOperationName(String(e.tool))
    );
    const { verdict, correction } = claimCorrection(
      {
        intent,
        modelText: String(req.modelText ?? ''),
        trustedText: String(req.trustedText ?? ''),
        appliedTools,
        executedTools,
        appliedWrites,
        executedEvidence: evidenceRecords,
        // The CLAIM side of the identity comparison, transported from the
        // caller. The verifier NEVER resolves it; it only compares it.
        claimScope: req.claimScope ?? undefined,
        toolRefusalReported,
        userMessage: req.userMessage,
      },
      family
    );
    if (verdict.fabricated) {
      appError('[ToolBridge]', 'Telegram/API reply claimed a change that no tool made', {
        source: req.source,
        reason: verdict.reason,
        matched: verdict.matched,
        readMismatch: verdict.readMismatch,
      });
    } else if (verdict.announcedOnly || verdict.unattempted) {
      appWarn('[ToolBridge]', 'Telegram/API reply asserted an unperformed action', {
        source: req.source,
        reason: verdict.reason,
      });
    }
    await replyClaim(req.requestId, {
      verdict: verdict.fabricated ? 'fabricated' : verdict.announcedOnly ? 'announcedOnly' : verdict.unattempted ? 'unattempted' : 'ok',
      reason: verdict.reason,
      correction,
    });
  } catch (e) {
    // A verifier failure must NOT silently pass an unverified claim through,
    // and it must NOT be reported as an ordinary "ok" with an empty correction
    // either — `correction === ''` only means "checked and honest". The reply
    // is an explicit UNAVAILABLE verdict, which Rust distinguishes from a
    // completed check and answers by failing closed (raw model prose is not
    // delivered as authoritative text). This is the ONE application-owned
    // fallback boundary; no user-facing text is composed here.
    appError('[ToolBridge]', 'Claim verification failed to run', { error: String(e) });
    await replyClaim(req.requestId, { verdict: 'unavailable', reason: 'verifier-error', correction: '' });
  }
}

/** Reply to one `atlas:claim-verify-request`. */
async function replyClaim(requestId: string, result: Record<string, unknown>) {
  try {
    await tauriAdapter.invoke('bridge:claimVerifyResult', { requestId, result });
  } catch (e) {
    appError('[ToolBridge]', `Could not return the claim verdict for ${requestId}`, { error: String(e) });
  }
}

interface ChatRequest {
  requestId: string;
  system: string;
  prompt: string;
  source: string;
  maxTokens: number;
  temperature: number;
}

/**
 * One headless Atlas TURN from a non-renderer surface (v3.79.20 operator
 * control).
 *
 * The turn enters the SAME application flow as the in-app chat: it is handed to
 * `agentController.processMessageStream`, so classification (`classifyTurn`),
 * capability routing (`routeCapability`), context construction, the write
 * envelope, target resolution, the pending-confirmation mechanism, the ONE
 * executor, the claim check and verification are all the production ones. This
 * bridge exists precisely so the endpoint does NOT reach for a mutation command
 * of its own.
 */
interface TurnRequest {
  requestId: string;
  message: string;
  conversationId?: string;
  projectId?: string;
  source?: string;
}

/**
 * Run one headless Atlas turn through the real chat pipeline and return its
 * final `AgentResponse` verbatim.
 *
 * The generator is driven MANUALLY: `for await` sees yielded values only and
 * would discard the `AgentResponse` returned at the end — the exact trap that
 * once meant a model-driven write's verified confirmation never reached the
 * live chat.
 */
async function handleTurnRequest(req: TurnRequest): Promise<void> {
  if (!req?.requestId) return;
  const conversationId = req.conversationId || `operator:${req.requestId}`;
  try {
    const iterator = agentController.processMessageStream(String(req.message ?? ''), {
      // The endpoint carries the operator's own message, not a composed
      // document prompt. Stating that here is the provenance contract; a
      // future caller that concatenates sources must not reuse this field.
      userMessage: String(req.message ?? ''),
      conversationId,
      projectId: req.projectId,
      source: req.source || 'operator',
      // No operator UI is attached to this headless turn. The cloud-content
      // gate therefore fails closed unless a live grant already exists for
      // this conversation/project; it never sends content on a provider
      // setting alone and never opens an unanswerable prompt.
      cloudConsentSurface: 'headless',
      // The bridge's operator conversation is the consent scope it can match.
      cloudConsentConversationId: conversationId,
    });
    let step = await iterator.next();
    while (!step.done) step = await iterator.next();
    const final = step.value as AgentResponse | undefined;
    await replyTurn(req.requestId, {
      content: final?.content ?? '',
      agentName: final?.agentName ?? 'Atlas',
      toolCalls: final?.toolCalls ?? [],
      sources: final?.sources ?? [],
      metadata: final?.metadata ?? {},
      // Reported from the app's own pending-proposal state, never inferred from
      // the prose. A "yes" on the same conversation re-enters this same flow.
      confirmationRequired: agentController.hasPendingProposal(conversationId),
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    appError('[ToolBridge]', 'Operator turn failed', { error: message });
    await replyTurn(req.requestId, { error: message, content: '', confirmationRequired: false });
  }
}

/** Reply to one `atlas:turn-request`. */
async function replyTurn(requestId: string, result: Record<string, unknown>) {
  try {
    await tauriAdapter.invoke('bridge:turnResult', { requestId, result });
  } catch (e) {
    appError('[ToolBridge]', `Could not return the operator turn result for ${requestId}`, { error: String(e) });
  }
}

/**
 * Run one chat turn with the user's configured provider.
 *
 * **DORMANT since v3.79.15.** This listener is fed by the `atlas:chat-request`
 * event, which only `renderer_bridge::chat_via_renderer` emits — and that
 * function's only caller was the retired laptop-assistant endpoint. The Telegram
 * chat turn does not use this path. Retained as deferred technical debt; the TOOL
 * listener above is the part Telegram actually uses.
 *
 * Rust still composes the prompt; this only decides which backend answers, which
 * keeps prompt assembly in one place and routing in another.
 */
async function handleChatRequest(req: ChatRequest): Promise<void> {
  if (!req?.requestId) return;

  try {
    const result = await routedChat(req.prompt, req.system, {
      source: req.source || 'telegram',
      maxTokens: req.maxTokens || 2000,
      temperature: typeof req.temperature === 'number' ? req.temperature : 0.7,
    });
    await reply(req.requestId, {
      text: result.text,
      usedCloud: result.usedCloud,
      // Carried, not swallowed: a fallback answer the user cannot explain is
      // how "check your API key" came to be shown for a rate limit.
      cloudError: result.cloudError,
    } as any);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    appError('[ToolBridge]', 'Chat turn failed', { error: message });
    await reply(req.requestId, { error: message } as any);
  }
}

/**
 * Publish the model-facing tool catalogue to Rust.
 *
 * The cloud surface is used deliberately: the Telegram endpoint runs against a
 * local model, but the local catalogue emits signatures only, and its budget is
 * shaped by `LOCAL_DIRECTIVE_RESERVE_CHARS` for a context window this endpoint
 * does not share. Descriptions are worth more here than the bytes cost.
 */
async function publishCatalog(): Promise<void> {
  try {
    const markdown = renderToolCatalog('cloud');
    await tauriAdapter.invoke('bridge:setToolCatalog', { markdown });
  } catch (e) {
    // Non-fatal: Rust falls back to its built-in action-block examples, which
    // still cover tasks, notes and events.
    appError('[ToolBridge]', 'Could not publish the tool catalogue', { error: String(e) });
  }
}

/** Start listening. Safe to call twice; the second call is a no-op. */
export async function initRendererToolBridge(): Promise<void> {
  if (unlisten) return;

  try {
    unlisten = await tauriAdapter.listen<ToolRequest>('atlas:tool-request', (event) => {
      // Deliberately not awaited: one slow tool call must not block the next
      // request, and each reply carries its own requestId.
      void handleRequest(event.payload);
    });
    unlistenChat = await tauriAdapter.listen<ChatRequest>('atlas:chat-request', (event) => {
      void handleChatRequest(event.payload);
    });
    unlistenClaim = await tauriAdapter.listen<ClaimVerifyRequest>(
      'atlas:claim-verify-request',
      (event) => {
        void handleClaimVerify(event.payload);
      }
    );
    unlistenTurn = await tauriAdapter.listen<TurnRequest>(
      'atlas:turn-request',
      (event) => {
        void handleTurnRequest(event.payload);
      }
    );
    await publishCatalog();
    console.log('[ToolBridge] Listening — Telegram now runs through the one executor');
  } catch (e) {
    appError('[ToolBridge]', 'Could not start the tool bridge', { error: String(e) });
  }
}

export function shutdownRendererToolBridge(): void {
  try {
    unlisten?.();
    unlistenChat?.();
    unlistenClaim?.();
    unlistenTurn?.();
  } finally {
    unlisten = null;
    unlistenChat = null;
    unlistenClaim = null;
    unlistenTurn = null;
  }
}

/** Exposed for the guard test. */
export const __testing = { handleRequest, handleChatRequest, handleClaimVerify, handleTurnRequest, publishCatalog };
