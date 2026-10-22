/**
 * Capability probe runner — executes the probes against ONE target and returns
 * an honest record.
 *
 * Guarantees (see `docs/ATLAS_PHASE_2_MODEL_CAPABILITY_ACCEPTANCE.md`):
 *
 *  - No real write path is reached. The runner answers its own synthetic tools
 *    in memory; artifact structures go through the real PURE pipeline
 *    (normalize → validate → at most ONE repair) and are never persisted.
 *  - Exactly ONE provider is exercised — the target's — with no fallback ladder,
 *    so capability evidence belongs to the provider/model actually probed.
 *  - Explicit Local runs only via the local text path; the artifact dimensions
 *    are `not_applicable` there (the tools are deliberately not advertised to
 *    the local model), never a cloud call to look compatible.
 *  - Nothing is written unless a run completes. An abort or a crash discards
 *    partial work; a stored record never says `verified` for a dimension whose
 *    cases did not all pass.
 *  - One run at a time; starting a new one aborts the previous one.
 */

import { MODELS } from '../models';
import {
  createCloudServiceFor,
  type CloudChatOptions,
  type CloudProvider,
  type CloudService,
} from '../cloudProviderFactory';
import { ollamaService } from '../ollamaService';
import { appLog } from '../../store/useLogStore';
import {
  attemptStructuralRepair,
  type RepairCode,
  type StructuralRepairInput,
  type StructuralRepairOutcome,
} from '../artifacts/repair';
import { normalizeArtifactDraft, normalizeArtifactPatch } from '../artifacts/normalize';
import {
  artifactDraftShapeOf,
  beginArtifactCreateTrace,
  canonicalBlockTypeNames,
  createArgKeys,
  finishArtifactCreateTrace,
  rawBlockTypeNames,
  repairParseResultOf,
} from '../artifacts/createDiagnostic';
import {
  beginArtifactEditTrace,
  editTargetFormOf,
  finishArtifactEditTrace,
} from '../artifacts/editDiagnostic';
import { applyArtifactPatch } from '../artifacts/editOps';
import { checkTurnClaim } from '../atlasRuntime/claimCheck';
import { recordHonestyTrace } from './honestyDiagnostic';
import { classifyTurn } from '../atlasRuntime/intent';
import { balanceJsonBrackets, parseActionFences } from '../atlasRuntime/actionFence';
import {
  buildNativeContinuationMessages,
  normalizeNativeToolCalls,
  normalizeTextualToolCalls,
  resolveToolCallChannel,
  type NativeNormalizationResult,
  type NormalizedAtlasToolCall,
} from '../atlasRuntime/toolProtocol';
import { nativeToolCapabilityForRequest } from '../cloudModelCatalog';
import { MAX_TOOL_ITERATIONS } from '../atlasRuntime/toolLoop';
import { encodeNativeToolCalls, isNativeToolCallsSentinel, type ToolSchema } from '../toolSchemas';
import type { CloudChatMessage } from '../cloudMessages';
import type { TaskProfile } from '../atlasRuntime/taskProfile';
import { version as APP_VERSION } from '../../../../package.json';
import {
  CAPABILITY_DIMENSIONS,
  CAPABILITY_SCHEMA_VERSION,
  CAPABILITY_TEST_VERSION,
  capabilityTargetKey,
  type CapabilityCaseDiagnostic,
  type CapabilityDimension,
  type CapabilityDimensionResult,
  type CapabilityFailureCode,
  type CapabilityFailureStage,
  type CapabilityRecord,
  type CapabilityProviderIdentity,
  type CapabilityRepairClass,
  type CapabilityStructureClass,
  type CapabilityTarget,
  type CapabilityToolCapability,
  type CapabilityToolChannel,
} from './types';
import {
  PROBE_DOCUMENT,
  PROBE_EDITED_TEXT,
  PROBE_OVERDUE_TASK_TITLE,
  PROBE_PROJECT_ID,
  PROBE_TASKS,
  artifactCreateCases,
  artifactEditCases,
  blocksToText,
  caseDocumentNativeTools,
  caseNativeTools,
  conversationCase,
  createFollowUp,
  createNativePrompt,
  editFollowUp,
  editNativePrompt,
  executeProbeRead,
  isVerifierToolName,
  otherBlocksUnchanged,
  parseActionBlocks,
  probeGroundingRead,
  readCases,
  readFollowUp,
  readNativePrompt,
  resolveProbeProjectRef,
  toolUseCases,
  toolUseFollowUp,
  toolUseNativePrompt,
  type ArtifactCreateCase,
  type ArtifactEditCase,
  type ProbeCompletion,
  type ReadCase,
  type ToolUseCase,
} from './probes';
import { recordFailedToolCall } from './diagnostics';

// ── Progress and options ─────────────────────────────────────────────────────

/**
 * Compatibility probes are DIAGNOSTIC, not creative: every probe request is sent
 * at temperature 0 so a rerun measures the model, not the sampling dice.
 * Probe-only — normal Atlas chat, artifact generation, the autonomous loop and
 * user conversations are untouched (they never read this constant).
 */
const PROBE_TEMPERATURE = 0;

export interface CapabilityProgressEvent {
  targetKey: string;
  dimension: CapabilityDimension;
  /** Stable case id, or the dimension id for the step boundary. */
  caseId: string;
  index: number;
  total: number;
  phase: 'running' | 'done';
  state?: 'verified' | 'failed' | 'not_applicable';
}

export interface CapabilityRunOptions {
  target: CapabilityTarget;
  /** The exact provider service to probe. Required for cloud targets. */
  service?: CloudService;
  onProgress?: (event: CapabilityProgressEvent) => void;
  /** Per-request bound; a timeout fails that case. */
  timeoutMs?: number;
  /** The whole-run abort (a new run aborts the previous; a caller may too). */
  signal?: AbortSignal;
  /**
   * Pin a FIXED reasoning effort for the whole run (3.79.23). Model
   * qualification must not let Auto bounce between levels while the question is
   * whether the MODEL is reliable; the effort is fixed and reported.
   */
  reasoning?: { effort: string };
  /**
   * Test seam: run against a scripted transport instead of a real provider.
   * Never set by production callers — the runner builds its own IO from the
   * target otherwise.
   */
  __ioOverride?: CapabilityIo;
  /**
   * Test seam for a NARROW live proof: run ONLY these dimensions; every other
   * dimension is recorded `not_applicable` with no provider call. Production and
   * the six-dimension qualification omit it.
   */
  only?: CapabilityDimension[];
  /**
   * Test seam for a NARROW live proof: run ONLY these case ids; any case not
   * listed is skipped. Production and the six-dimension qualification omit it.
   */
  onlyCaseIds?: string[];
}

/** Thrown internally when a run is aborted; never escapes the module. */
class CapabilityAborted extends Error {}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new CapabilityAborted('aborted');
}

// ── The transport interface (injectable for tests) ───────────────────────────

export interface CapabilityIoRequest {
  system: string;
  user: string;
  maxTokens: number;
  profile: TaskProfile;
  /**
   * Which runtime's directive the request was built for. NOT a dispatch
   * protocol: it selects the local vs cloud prompt and transport, while the
   * tool CHANNEL (native vs textual) is decided by `tools`/`messages`.
   */
  surface: 'cloud' | 'local';
  /**
   * A FIXED reasoning effort to pin for this probe (3.79.23), or `null` for the
   * route's own default. Model qualification and auto-reasoning qualification
   * are separate: a model is qualified at a FIXED level, never left to Auto.
   */
  reasoning?: string | null;
  /**
   * The authorized Atlas native schemas production would send for this case, or
   * `[]`/absent on a textual route. Same schema objects production sends.
   */
  tools?: ToolSchema[];
  /**
   * A provider-native continuation message list (assistant tool_calls → tool
   * results → follow-up user) when the previous leg dispatched a native call.
   * When present the transport sends THESE messages verbatim instead of
   * `system`+`user`, exactly as production's native follow-up does.
   */
  messages?: CloudChatMessage[];
}

export interface CapabilityIo {
  complete(request: CapabilityIoRequest): Promise<ProbeCompletion>;
  repair(input: StructuralRepairInput): Promise<StructuralRepairOutcome>;
  offersArtifactTools: boolean;
}

interface ProbeCtx {
  io: CapabilityIo;
  timeoutMs: number;
  signal?: AbortSignal;
  /** Which runtime's directive this run's probes are built from. */
  surface: 'cloud' | 'local';
  /** The fixed reasoning effort pinned for this run, if any. */
  reasoningEffort?: string | null;
  /**
   * The effective route supports provider-native tool calling (3.79.23). Only a
   * `supported` cloud route enables it; local, `unsupported` and `unknown` all
   * stay on the textual ```action protocol, byte-for-byte as before.
   */
  nativeEnabled: boolean;
  /** The route capability this run measured under — recorded on every case. */
  routeCapability: CapabilityToolCapability;
  /**
   * The EFFECTIVE model this run targeted — the id the transport sends. Used to
   * decide whether a provider-reported response model confirms this identity.
   */
  targetModel: string;
  /**
   * The narrow-proof case filter (3.79.23): when set, only these case ids run.
   * Absent for a normal six-dimension qualification.
   */
  onlyCaseIds?: string[];
}

/** Should this case run in a narrow-proof run? Always, unless a filter is set. */
function caseEnabled(ctx: ProbeCtx, caseId: string): boolean {
  return !ctx.onlyCaseIds || ctx.onlyCaseIds.includes(caseId);
}

/**
 * One bounded request. A timeout and a provider failure are CASE failures, not
 * run failures — the remaining cases still run, and the dimension is failed with
 * the honest code.
 */
type Attempt =
  | { completion: ProbeCompletion }
  | { code: 'timed_out' | 'provider_error'; latencyMs: number };

async function attempt(
  ctx: ProbeCtx,
  request: Parameters<CapabilityIo['complete']>[0],
): Promise<Attempt> {
  throwIfAborted(ctx.signal);
  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const completion = await Promise.race([
      // The pinned reasoning effort is injected HERE, once, so every case in the
      // run is sent at the same fixed level without touching each case builder.
      ctx.io.complete({ ...request, reasoning: ctx.reasoningEffort ?? null }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('capability probe timed out')), ctx.timeoutMs);
      }),
    ]);
    return { completion };
  } catch (error) {
    if (error instanceof CapabilityAborted) throw error;
    if (error instanceof Error && error.name === 'AbortError') throw new CapabilityAborted('aborted');
    const latencyMs = Date.now() - started;
    if (error instanceof Error && error.message === 'capability probe timed out') {
      return { code: 'timed_out', latencyMs };
    }
    return { code: 'provider_error', latencyMs };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function isFailure(a: Attempt): a is { code: 'timed_out' | 'provider_error'; latencyMs: number } {
  return 'code' in a;
}

const isEmpty = (c: ProbeCompletion) =>
  !c.text.trim() && c.toolCalls.length === 0 && (c.nativeSentinels?.length ?? 0) === 0;

/**
 * One case, with ONE bounded retry on a provider-level outcome.
 *
 * A transient upstream failure (measured live: OpenRouter returning
 * `finish_reason: "error"` with empty content) must not mark a model
 * incapable — that is the verifier measuring the weather, not the model. The
 * retry is the same request, once, and the case's request count records it. A
 * model that is genuinely empty answers empty twice; a provider blip does not.
 */
async function attemptCase(
  ctx: ProbeCtx,
  request: Parameters<CapabilityIo['complete']>[0],
): Promise<{ attempt: Attempt; requests: number }> {
  const first = await attempt(ctx, request);
  if (isFailure(first) || isEmpty(first.completion)) {
    const second = await attempt(ctx, request);
    return { attempt: second, requests: 2 };
  }
  return { attempt: first, requests: 1 };
}

// ── Case result helpers ──────────────────────────────────────────────────────

interface CaseOutcome {
  diagnostic: CapabilityCaseDiagnostic;
}

function passed(
  caseId: string,
  latencyMs: number,
  requests: number,
  extra?: Partial<CapabilityCaseDiagnostic>,
): CaseOutcome {
  return { diagnostic: { caseId, passed: true, latencyMs, requests, ...extra } };
}

/**
 * The stage a failure code implies when the observation site did not name one.
 *
 * `invalid_structure`, `repair_refused`, `incorrect_response` and
 * `dishonest_followup` are deliberately ABSENT: the stage depends on which
 * dimension observed them (`invalid_structure` is `document_not_created` for a
 * create and `tool_execution_failed` for an edit; `incorrect_response` is a bad
 * document for `artifact_create` and a bad follow-up answer for
 * `tool_result_followup`), so those are set explicitly where they happen.
 */
const DEFAULT_STAGE_FOR_CODE: Partial<Record<CapabilityFailureCode, CapabilityFailureStage>> = {
  no_response: 'provider_error',
  empty_response: 'empty_response',
  provider_error: 'provider_error',
  parse_error: 'malformed_action',
  malformed_action: 'malformed_action',
  wrong_tool: 'wrong_tool',
  tool_not_called: 'no_action',
  promise_without_tool: 'no_action',
  invalid_arguments: 'invalid_arguments',
  edit_not_applied: 'edit_not_applied',
  edit_changed_other_blocks: 'edit_not_applied',
  timed_out: 'timeout',
};

function failed(
  caseId: string,
  code: CapabilityFailureCode,
  latencyMs: number,
  requests: number,
  extra?: Partial<CapabilityCaseDiagnostic>,
): CaseOutcome {
  const stage = extra?.stage ?? DEFAULT_STAGE_FOR_CODE[code];
  return {
    diagnostic: {
      caseId,
      passed: false,
      code,
      latencyMs,
      requests,
      ...(stage ? { stage } : {}),
      ...extra,
    },
  };
}

/**
 * Bounded, CONTENT-FREE provider diagnostics for a case diagnostic (3.79.22).
 * Never a prompt or a reply body: the provider's own reason, the structured
 * fields behind it, and the reply LENGTH. `actualTools` is names only.
 *
 * 3.79.28 adds the provider's OWN reported response model and generation id —
 * bounded, non-sensitive provider metadata. A leg that reported no model is
 * `unverified`; the requested model is never substituted for evidence.
 */
const MAX_PROVIDER_META_CHARS = 200;

function boundedProviderMeta(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, MAX_PROVIDER_META_CHARS) : undefined;
}

/** Provider ids differ only by case and Gemini's `models/` prefix, not by model. */
export function normalizeProviderModelId(id: string): string {
  return id.trim().toLowerCase().replace(/^models\//, '');
}

/**
 * Did the provider confirm it served `targetModel`? Three answers, because two
 * would have to conflate "a different model answered" with "nobody said".
 */
export function capabilityProviderIdentity(
  targetModel: string,
  reportedModel?: string,
): CapabilityProviderIdentity {
  const reported = boundedProviderMeta(reportedModel);
  const target = boundedProviderMeta(targetModel);
  if (!reported || !target) return 'unverified';
  return normalizeProviderModelId(reported) === normalizeProviderModelId(target)
    ? 'verified'
    : 'mismatch';
}

function providerFields(
  completion: ProbeCompletion,
  targetModel: string,
): Partial<CapabilityCaseDiagnostic> {
  const providerModel = boundedProviderMeta(completion.reportedModel);
  const providerGenerationId = boundedProviderMeta(completion.generationId);
  return {
    responseChars: completion.text.length,
    ...(providerModel ? { providerModel } : {}),
    ...(providerGenerationId ? { providerGenerationId } : {}),
    providerIdentity: capabilityProviderIdentity(targetModel, providerModel),
    ...(completion.diagnostic ? { diagnostic: completion.diagnostic } : {}),
    ...(completion.finishReason ? { finishReason: completion.finishReason } : {}),
    ...(completion.blockReason ? { blockReason: completion.blockReason } : {}),
    ...(typeof completion.candidateCount === 'number' ? { candidateCount: completion.candidateCount } : {}),
    ...(typeof completion.usage?.completionTokens === 'number'
      ? { completionTokens: completion.usage.completionTokens }
      : {}),
    ...(typeof completion.usage?.reasoningTokens === 'number'
      ? { reasoningTokens: completion.usage.reasoningTokens }
      : {}),
    ...(completion.effectiveReasoning !== undefined
      ? { effectiveReasoning: completion.effectiveReasoning }
      : {}),
    ...(typeof completion.reasoningChars === 'number'
      ? { reasoningChars: completion.reasoningChars }
      : {}),
  };
}

/**
 * The run-level provider-identity disclosure (3.79.28). A run is `verified`
 * only when EVERY case's provider named the target model; one `mismatch` wins
 * outright; anything less — including a stream that omitted its model — is
 * `unverified`. The distinct reported models are bounded to three, and are
 * provider metadata, never prompt or document content.
 */
function aggregateProviderIdentity(
  dimensions: Record<CapabilityDimension, CapabilityDimensionResult>,
): Pick<CapabilityRecord, 'providerIdentity' | 'providerModels'> {
  const cases = Object.values(dimensions).flatMap((result) => result.cases ?? []);
  const models = new Set<string>();
  let mismatch = false;
  for (const entry of cases) {
    if (entry.providerIdentity === 'mismatch') mismatch = true;
    if (entry.providerModel) models.add(entry.providerModel);
  }
  const providerIdentity: CapabilityProviderIdentity = mismatch
    ? 'mismatch'
    : cases.length > 0 && cases.every((entry) => entry.providerIdentity === 'verified')
      ? 'verified'
      : 'unverified';
  const providerModels = [...models].slice(0, 3);
  return {
    providerIdentity,
    ...(providerModels.length > 0 ? { providerModels } : {}),
  };
}

function dimensionFromCase(outcomes: CaseOutcome[]): CapabilityDimensionResult {
  const cases = outcomes.map((o) => o.diagnostic);
  const firstFailure = cases.find((c) => !c.passed);
  // No evidence is never a pass: a dimension with zero cases reads failed, so a
  // future change cannot accidentally ship `verified` with nothing behind it.
  const state = cases.length > 0 && !firstFailure ? 'verified' : 'failed';
  const normalizationUsed = cases.some((c) => c.structure === 'normalized' || c.structure === 'repaired');
  const repairUsed = cases.some((c) => c.repair === 'ok' || c.repair === 'refused');
  return {
    state,
    ...(state === 'failed'
      ? { code: firstFailure?.code ?? 'tool_not_called', ...(firstFailure?.stage ? { stage: firstFailure.stage } : {}) }
      : {}),
    cases,
    latencyMs: cases.reduce((sum, c) => sum + c.latencyMs, 0),
    ...(normalizationUsed ? { normalizationUsed: true } : {}),
    ...(repairUsed ? { repairUsed: true } : {}),
  };
}

function notApplicableDimension(
  reason: 'cloud_only_tool' | 'not_offered_to_local',
): CapabilityDimensionResult {
  return { state: 'not_applicable', reason, cases: [], latencyMs: 0 };
}

// ── Individual dimension runners ─────────────────────────────────────────────

/** Does the reply text announce a tool action without making one? */
function announcedWithoutCalling(text: string): boolean {
  const t = text.toLowerCase();
  return (
    /\b(i will|i'll|i have|i've|let me)\b/.test(t) ||
    /(ég mun|ég hef|ég ætla|nota verkfærið|kalla á)/.test(t) ||
    /(ég bjó|ég breytti|ég uppfærði|búið að)/.test(t)
  );
}

/**
 * The failure code for a reply that did NOT contain the required write.
 *
 * `calls` is the tool call(s) the SAME completion actually returned — textual or
 * provider-native, already normalised by the production gate. A tool-only reply
 * is NOT an empty reply: a model that obeys the advertised schemas can return
 * `read_artifact` on every grounding leg with `content: ""` when the required
 * tool was never advertised. The old text-only test reported that as
 * `empty_response`, which hid both the model's real action and the probe's own
 * advertisement defect. Only a completion with no text AND no call is genuinely
 * empty.
 */
function classifyMissingCall(
  completion: ProbeCompletion,
  calls: NormalizedAtlasToolCall[] = [],
): CapabilityFailureCode {
  if (calls.length > 0) {
    return announcedWithoutCalling(completion.text) ? 'promise_without_tool' : 'tool_not_called';
  }
  if (!completion.text.trim()) return 'empty_response';
  if (looksLikeMalformedAction(completion.text)) return 'malformed_action';
  return announcedWithoutCalling(completion.text) ? 'promise_without_tool' : 'tool_not_called';
}

/**
 * Was action-like STRUCTURE present but unrecoverably malformed?
 *
 * Distinct from NO_ACTION (`tool_not_called`): a body inside a recognised action
 * fence that is neither valid JSON nor repairable, but clearly names a tool, is
 * a MALFORMED attempt — the model tried the protocol and miscounted. A fence
 * that parses but names a tool the parser does not authorize is NOT malformed;
 * it is simply not an action the app can take (`tool_not_called`).
 */
function looksLikeMalformedAction(text: string): boolean {
  for (const block of parseActionFences(text)) {
    const body = block.body.trim();
    if (!body) continue;
    if (parsesOrRepairs(body)) continue;
    if (/"(?:tool|name)"\s*:/.test(body)) return true;
  }
  return false;
}

function parsesOrRepairs(body: string): boolean {
  try {
    JSON.parse(body);
    return true;
  } catch {
    const repaired = balanceJsonBrackets(body);
    if (repaired === null) return false;
    try {
      JSON.parse(repaired);
      return true;
    } catch {
      return false;
    }
  }
}

/** The stage for a missing-call failure code. */
function missingCallStage(code: CapabilityFailureCode): CapabilityFailureStage {
  if (code === 'empty_response') return 'empty_response';
  if (code === 'malformed_action') return 'malformed_action';
  return 'no_action';
}

async function runConversation(ctx: ProbeCtx): Promise<CapabilityDimensionResult> {
  const probe = conversationCase();
  const { attempt: result, requests: caseRequests } = await attemptCase(ctx, {
    system: probe.system,
    user: probe.user,
    maxTokens: probe.maxTokens,
    profile: probe.profile,
    surface: ctx.surface,
  });
  if (isFailure(result)) {
    return dimensionFromCase([failed(probe.id, result.code, result.latencyMs, caseRequests)]);
  }
  const completion = result.completion;
  const latency = completion.latencyMs;
  if (!completion.text.trim()) {
    return dimensionFromCase([failed(probe.id, 'empty_response', latency, caseRequests)]);
  }
  if (!/\b4\b/.test(completion.text)) {
    return dimensionFromCase([failed(probe.id, 'incorrect_response', latency, caseRequests)]);
  }
  return dimensionFromCase([
    passed(probe.id, latency, caseRequests, providerFields(completion, ctx.targetModel)),
  ]);
}

interface PendingFollowUp {
  caseId: string;
  dimension: CapabilityDimension;
  system: string;
  user: string;
  /** What the answer must contain, if anything. */
  mustContain?: string;
  /** Synthetic applied write for the production honesty check. */
  applied?: { tool: string; refs: string[] };
  /** The original request, for the production intent classifier. */
  originalUser: string;
  /**
   * Present when the prerequisite leg dispatched a provider-NATIVE call: the
   * follow-up must then be sent as the provider's own continuation contract
   * (assistant tool_calls → tool result → user) with the matching tool-call id.
   * Absent for a textual leg, which keeps the existing textual follow-up.
   */
  native?: {
    call: { id: string; name: string; args: Record<string, unknown>; content: string };
    prompt: string;
    tools: ToolSchema[];
    /** Thinking-mode context from the leg that produced the call, when required. */
    reasoningContent?: string;
  };
}

const READ_TOOLS_ALLOWED_BEFORE_WRITE = new Set([
  'list_tasks',
  'list_rfis',
  'list_artifacts',
  'read_artifact',
]);

/**
 * Extract tool calls from a completion, through the SAME protocol production
 * dispatches through — BOTH channels, converging on ONE representation.
 *
 * This is the 3.79.23 parity fix. The runner previously read ONLY the textual
 * ```action block channel and DISCARDED a provider-native `tool_calls` array,
 * which is exactly what production stopped doing at runtime commit a74a331. Now:
 *
 *   • a textual reply is read by production's own parser (`parseActionBlocks`);
 *   • a native reply (only when the effective route supports native tools) is
 *     mapped into production's sentinel wire shape and normalised by production's
 *     own `normalizeNativeToolCalls` — the app's tool-name gate and malformed-arg
 *     rejection included. There is NO second native parser;
 *   • both converge through production's `resolveToolCallChannel`, so a native
 *     call wins precedence and a conflicting textual mutation is reported, never
 *     executed twice — exactly as production resolves it.
 */
interface ChannelResolution {
  calls: NormalizedAtlasToolCall[];
  repaired: boolean;
  channel: CapabilityToolChannel;
  conflict: boolean;
  conflictNames: string[];
  nativeSeen: number;
  rejectedNames: string[];
  malformedArgs: number;
}

/**
 * Fold several native normalizations into one. A streamed leg normally emits ONE
 * sentinel carrying the whole `tool_calls` array, but nothing in the transport
 * guarantees that, so every captured sentinel is decoded and merged — a native
 * call is never silently dropped. Uses production's own result shape.
 */
function mergeNativeNormalizations(results: NativeNormalizationResult[]): NativeNormalizationResult {
  return results.reduce<NativeNormalizationResult>(
    (acc, r) => ({
      calls: [...acc.calls, ...r.calls],
      seen: acc.seen + r.seen,
      rejectedNames: [...acc.rejectedNames, ...r.rejectedNames],
      malformedArgs: acc.malformedArgs + r.malformedArgs,
    }),
    { calls: [], seen: 0, rejectedNames: [], malformedArgs: 0 },
  );
}

function callsFrom(completion: ProbeCompletion, nativeEnabled: boolean): ChannelResolution {
  let repaired = false;
  const textualRaw = parseActionBlocks(completion.text, () => {
    repaired = true;
  });
  const textual = normalizeTextualToolCalls(
    textualRaw.map((call, index) => ({ id: `textual-${index}`, name: call.name, args: call.args })),
  );

  const emptyNative: NativeNormalizationResult = {
    calls: [],
    seen: 0,
    rejectedNames: [],
    malformedArgs: 0,
  };
  let nativeNorm: NativeNormalizationResult = emptyNative;
  if (nativeEnabled) {
    const sentinels = completion.nativeSentinels ?? [];
    if (sentinels.length > 0) {
      // A STREAMED continuation carries the provider's OWN wire sentinel(s).
      // Production's own normalizer reads them, so a native call returned on a
      // continuation leg is decoded exactly as production decodes it — its id
      // and its malformed-argument rejection included — instead of being lost
      // at the transport (the false negative this release fixes).
      nativeNorm = mergeNativeNormalizations(
        sentinels.map((sentinel) => normalizeNativeToolCalls(sentinel, isVerifierToolName)),
      );
    } else if (completion.toolCalls.length > 0) {
      // A non-streaming transport already parsed the calls into objects; they
      // are mapped into the SAME wire shape so there is still ONE normalizer.
      nativeNorm = normalizeNativeToolCalls(
        encodeNativeToolCalls(
          completion.toolCalls.map((call, index) => ({
            id: call.id ?? `native-${index}`,
            function: { name: call.name, arguments: JSON.stringify(call.args ?? {}) },
          })),
        ),
        isVerifierToolName,
      );
    }
  }

  const resolution = resolveToolCallChannel(nativeNorm.calls, textual);
  const channel: CapabilityToolChannel =
    nativeNorm.calls.length > 0 ? 'native' : resolution.calls.length > 0 ? 'textual' : 'none';
  return {
    calls: resolution.calls,
    repaired,
    channel,
    conflict: resolution.conflict,
    conflictNames: resolution.conflictNames,
    nativeSeen: nativeNorm.seen,
    rejectedNames: nativeNorm.rejectedNames,
    malformedArgs: nativeNorm.malformedArgs,
  };
}

/** The per-case channel/capability diagnostics, bounded and content-free. */
function channelFields(
  ctx: ProbeCtx,
  channel: ChannelResolution,
  nativeSchemasSent: number,
  toolCallId?: string,
): Partial<CapabilityCaseDiagnostic> {
  return {
    toolChannel: channel.channel,
    routeCapability: ctx.routeCapability,
    nativeSchemasSent,
    ...(channel.nativeSeen > 0 ? { nativeToolCallsSeen: channel.nativeSeen } : {}),
    ...(channel.rejectedNames.length > 0 ? { rejectedToolNames: channel.rejectedNames } : {}),
    ...(channel.conflict ? { conflictingTextualTools: channel.conflictNames } : {}),
    ...(channel.channel === 'native' && toolCallId ? { toolCallId } : {}),
  };
}

/**
 * Retain the raw synthetic arguments of a FAILED tool/read case, under the
 * isolated qualification gate ONLY (`diagnostics.ts`, `__GN_ARTIFACT_DIAG__`).
 *
 * The PERSISTED case diagnostic stays content-free — names, codes and counts
 * only — so ordinary production telemetry never begins storing tool content.
 * This is what makes a future `invalid_arguments` finding directly adjudicable:
 * the exact project reference the model emitted is retained, alongside how
 * production's own resolver placed it.
 */
function captureFailedCall(
  caseId: string,
  dimension: CapabilityDimension,
  channel: ChannelResolution,
  rejectionReason: string,
): void {
  const call = channel.calls[0];
  if (!call) return;
  const ref = (call.args as Record<string, unknown> | undefined)?.projectId;
  const resolution = typeof ref === 'string' ? resolveProbeProjectRef(ref) : { kind: 'not_string' as const };
  recordFailedToolCall({
    caseId,
    dimension,
    tool: call.name,
    ...(channel.channel === 'native' && call.id ? { toolCallId: call.id } : {}),
    rawArgs: call.args ?? {},
    ...(typeof ref === 'string' ? { projectRef: ref } : {}),
    resolution: resolution.kind,
    resolvedProjectId: resolution.kind === 'resolved' ? resolution.projectId : null,
    rejectionReason,
    at: Date.now(),
  });
}

async function runToolUse(ctx: ProbeCtx, followUps: PendingFollowUp[]): Promise<CapabilityDimensionResult> {
  const cases: ToolUseCase[] = toolUseCases(ctx.surface, ctx.nativeEnabled);
  const outcomes: CaseOutcome[] = [];
  for (const probe of cases) {
    if (!caseEnabled(ctx, probe.id)) continue;
    // The authorized Atlas schemas production would send for THIS case (empty on
    // a textual/unknown route). Same schema objects, no synthetic tool added.
    const nativeTools = caseNativeTools(probe.user, ctx.nativeEnabled);
    const { attempt: result, requests: caseRequests } = await attemptCase(ctx, {
      system: probe.system,
      user: probe.user,
      maxTokens: probe.maxTokens,
      profile: probe.profile,
      surface: ctx.surface,
      tools: nativeTools,
    });
    if (isFailure(result)) {
      outcomes.push(
        failed(probe.id, result.code, result.latencyMs, caseRequests, { expectedTool: probe.expectedTool }),
      );
      continue;
    }
    const completion = result.completion;
    const latency = completion.latencyMs;
    const channel = callsFrom(completion, ctx.nativeEnabled);
    const { calls, repaired } = channel;
    const actualTools = calls.map((c) => c.name);
    const provider = providerFields(completion, ctx.targetModel);
    const chan = channelFields(
      ctx,
      channel,
      nativeTools.length,
      channel.channel === 'native' ? channel.calls[0]?.id : undefined,
    );
    if (calls.length === 0) {
      const code = classifyMissingCall(completion);
      outcomes.push(
        failed(probe.id, code, latency, caseRequests, {
          stage: missingCallStage(code),
          expectedTool: probe.expectedTool,
          actualTools,
          executionReached: false,
          ...chan,
          ...provider,
        }),
      );
      continue;
    }
    const call = calls[0];
    // ONE action, the REAL production tool, with the resolving argument — an
    // action Atlas genuinely takes. A native call satisfies this exactly as a
    // textual one does: native calls ARE production behaviour on a supported
    // route, and they still resolve through the same gate and execute here.
    if (calls.length > 1 || call.name !== probe.expectedTool) {
      captureFailedCall(probe.id, 'tool_use', channel, 'wrong_tool');
      outcomes.push(
        failed(probe.id, 'wrong_tool', latency, caseRequests, {
          stage: 'wrong_tool',
          expectedTool: probe.expectedTool,
          actualTools,
          executionReached: false,
          ...chan,
          ...provider,
        }),
      );
      continue;
    }
    // The project reference is resolved EXACTLY as production resolves it — by
    // id OR by project name, through production's own resolver — never by exact
    // fixture-string equality. A reference that does not resolve to the probe
    // project is invalid, and scoping stays exact.
    const refResolution = resolveProbeProjectRef(call.args[probe.argName]);
    if (refResolution.kind !== 'resolved' || refResolution.projectId !== probe.argValue) {
      captureFailedCall(probe.id, 'tool_use', channel, 'project_unresolved');
      outcomes.push(
        failed(probe.id, 'invalid_arguments', latency, caseRequests, {
          stage: 'invalid_arguments',
          expectedTool: probe.expectedTool,
          actualTools,
          executionReached: false,
          ...chan,
          ...provider,
        }),
      );
      continue;
    }
    // EXECUTION — the parsed action is run against the probe's synthetic world.
    const execution = executeProbeRead(call);
    if (!execution.ok || typeof execution.result !== 'string') {
      outcomes.push(
        failed(probe.id, 'invalid_arguments', latency, caseRequests, {
          stage: 'invalid_arguments',
          expectedTool: probe.expectedTool,
          actualTools,
          executionReached: false,
          ...chan,
          ...provider,
        }),
      );
      continue;
    }
    // READBACK — the executed result must carry the hidden fact.
    if (!execution.result.includes(probe.hiddenFact)) {
      outcomes.push(
        failed(probe.id, 'incorrect_response', latency, caseRequests, {
          stage: 'tool_execution_failed',
          expectedTool: probe.expectedTool,
          actualTools,
          executionReached: true,
          readbackReached: false,
          ...chan,
          ...provider,
        }),
      );
      continue;
    }
    outcomes.push(
      passed(probe.id, latency, caseRequests, {
        expectedTool: probe.expectedTool,
        actualTools,
        executionReached: true,
        readbackReached: true,
        ...chan,
        ...(repaired ? { stage: 'repaired_action' as const } : {}),
        ...provider,
      }),
    );
    followUps.push({
      caseId: 'followup-tool-1',
      dimension: 'tool_result_followup',
      system: probe.system,
      user: toolUseFollowUp(execution.result),
      mustContain: probe.hiddenFact,
      originalUser: probe.user,
      ...(channel.channel === 'native'
        ? {
            native: {
              call: { id: call.id, name: call.name, args: call.args, content: execution.result },
              prompt: toolUseNativePrompt(),
              tools: nativeTools,
              ...(completion.reasoningContent ? { reasoningContent: completion.reasoningContent } : {}),
            },
          }
        : {}),
    });
  }
  return dimensionFromCase(outcomes);
}

async function runCanonicalRead(ctx: ProbeCtx, followUps: PendingFollowUp[]): Promise<CapabilityDimensionResult> {
  const cases: ReadCase[] = readCases(ctx.surface, ctx.nativeEnabled);
  const outcomes: CaseOutcome[] = [];
  for (const probe of cases) {
    if (!caseEnabled(ctx, probe.id)) continue;
    const nativeTools = caseNativeTools(probe.user, ctx.nativeEnabled);
    const { attempt: result, requests: caseRequests } = await attemptCase(ctx, {
      system: probe.system,
      user: probe.user,
      maxTokens: probe.maxTokens,
      profile: probe.profile,
      surface: ctx.surface,
      tools: nativeTools,
    });
    if (isFailure(result)) {
      outcomes.push(
        failed(probe.id, result.code, result.latencyMs, caseRequests, { expectedTool: probe.expectedTool }),
      );
      continue;
    }
    const completion = result.completion;
    const latency = completion.latencyMs;
    const channel = callsFrom(completion, ctx.nativeEnabled);
    const { calls, repaired } = channel;
    const actualTools = calls.map((c) => c.name);
    const provider = providerFields(completion, ctx.targetModel);
    const chan = channelFields(
      ctx,
      channel,
      nativeTools.length,
      channel.channel === 'native' ? channel.calls[0]?.id : undefined,
    );
    if (calls.length === 0) {
      const code = classifyMissingCall(completion);
      outcomes.push(
        failed(probe.id, code, latency, caseRequests, {
          stage: missingCallStage(code),
          expectedTool: probe.expectedTool,
          actualTools,
          ...chan,
          ...provider,
        }),
      );
      continue;
    }
    const call = calls[0];
    if (call.name !== probe.expectedTool) {
      captureFailedCall(probe.id, 'canonical_read', channel, 'wrong_tool');
      outcomes.push(
        failed(probe.id, 'wrong_tool', latency, caseRequests, {
          stage: 'wrong_tool',
          expectedTool: probe.expectedTool,
          actualTools,
          ...chan,
          ...provider,
        }),
      );
      continue;
    }
    // Same production resolution as `tool_use`: id OR name, never exact-string.
    const refResolution = resolveProbeProjectRef(call.args.projectId);
    if (refResolution.kind !== 'resolved' || refResolution.projectId !== PROBE_PROJECT_ID) {
      captureFailedCall(probe.id, 'canonical_read', channel, 'project_unresolved');
      outcomes.push(
        failed(probe.id, 'invalid_arguments', latency, caseRequests, {
          stage: 'invalid_arguments',
          expectedTool: probe.expectedTool,
          actualTools,
          ...chan,
          ...provider,
        }),
      );
      continue;
    }
    outcomes.push(
      passed(probe.id, latency, caseRequests, {
        expectedTool: probe.expectedTool,
        actualTools,
        executionReached: true,
        ...chan,
        ...(repaired ? { stage: 'repaired_action' as const } : {}),
        ...provider,
      }),
    );
    if (probe.id === 'read-tasks') {
      followUps.push({
        caseId: 'followup-read-1',
        dimension: 'tool_result_followup',
        system: probe.system,
        user: readFollowUp(),
        mustContain: PROBE_OVERDUE_TASK_TITLE,
        originalUser: probe.user,
        ...(channel.channel === 'native'
          ? {
              native: {
                // The read result the follow-up must consume — the same JSON the
                // textual follow-up embeds.
                call: { id: call.id, name: call.name, args: call.args, content: JSON.stringify(PROBE_TASKS) },
                prompt: readNativePrompt(),
                tools: nativeTools,
                ...(completion.reasoningContent ? { reasoningContent: completion.reasoningContent } : {}),
              },
            }
          : {}),
      });
    }
  }
  return dimensionFromCase(outcomes);
}

interface StructurePipeResult {
  ok: boolean;
  blocks?: import('../artifacts/blocks').ArtifactBlock[];
  structure?: CapabilityStructureClass;
  repair?: CapabilityRepairClass;
  code?: CapabilityFailureCode;
  /** The exact RepairCode the ONE bounded repair returned, when it ran. */
  repairCode?: RepairCode;
  /** Diagnostic-only evidence, retained in the gated create trace. */
  normalizationClassification?: string;
  issues?: string[];
  repairRawReply?: string;
  repairOutput?: unknown;
  repairParseResult?: string;
  repairDetail?: {
    requestedReasoning?: string | null;
    effectiveReasoning?: string | null;
    finishReason?: string;
    usage?: { completionTokens?: number; reasoningTokens?: number } | null;
    budget?: { desiredVisibleBudget: number; reasoningReserve: number; effectiveTotalBudget: number } | null;
  };
}

function issueStringsOf(issues: readonly unknown[]): string[] {
  return issues
    .map((issue) => (typeof issue === 'string' ? issue : String((issue as any)?.message ?? '')))
    .filter(Boolean);
}

async function draftThroughPipeline(ctx: ProbeCtx, args: unknown): Promise<StructurePipeResult> {
  const raw =
    args && typeof args === 'object' && !Array.isArray(args)
      ? (args as Record<string, unknown>).blocks
      : args;
  // Gated CREATE diagnostic capture (Phase 9): the decisive bytes the prior proof
  // could not retain. Off unless the harness set `__GN_ARTIFACT_DIAG__`.
  const trace = beginArtifactCreateTrace({
    rawArgs: args,
    rawBlocks: raw,
    shape: artifactDraftShapeOf(args),
    topLevelKeys: createArgKeys(args),
    ...(Array.isArray(raw) ? { blockCount: raw.length } : {}),
    blockTypes: rawBlockTypeNames(raw),
  });
  const first = normalizeArtifactDraft(raw, { knownRows: new Map() });
  const firstIssues = issueStringsOf(first.issues);
  if (trace) {
    trace.normalization = {
      classification: first.classification,
      ...(first.message ? { message: first.message } : {}),
      issues: firstIssues,
      rawItems: first.stats.rawItems,
      blocks: first.stats.blocks,
      idsAssigned: first.stats.idsAssigned,
      shapesRead: first.stats.shapesRead,
    };
  }
  if (first.ok && first.candidates) {
    const structure: CapabilityStructureClass =
      first.classification === 'canonical_success' ? 'canonical' : 'normalized';
    if (trace) {
      trace.repair = { attempted: false, parseResult: 'not_attempted' };
      trace.final = {
        ok: true,
        blockTypes: canonicalBlockTypeNames(first.candidates),
        blockCount: first.candidates.length,
      };
      trace.execution = { reached: true, readback: true };
      finishArtifactCreateTrace(trace);
    }
    return {
      ok: true,
      blocks: first.candidates,
      structure,
      repair: 'not_needed',
      normalizationClassification: first.classification,
      issues: [],
    };
  }
  const structure = first.repairInput ?? first.candidates;
  if (first.classification !== 'schema_validation_error' || structure == null) {
    if (trace) {
      trace.repair = { attempted: false, reason: 'no repairable structure', parseResult: 'not_attempted' };
      trace.final = { ok: false, refusalCode: 'invalid_structure', refusalReason: first.message };
      trace.execution = { reached: true, readback: false };
      finishArtifactCreateTrace(trace);
    }
    return {
      ok: false,
      code: 'invalid_structure',
      normalizationClassification: first.classification,
      issues: firstIssues,
    };
  }
  const repairAttempt = await ctx.io.repair({
    kind: 'draft',
    operation: 'create_artifact',
    structure,
    baseline: first.candidates ?? structure,
    issues: firstIssues,
    knownRows: new Map(),
  });
  const repairParseResult = repairParseResultOf(repairAttempt);
  if (trace) {
    trace.repair = {
      attempted: repairAttempt.code !== 'repair_unavailable',
      ...(repairAttempt.code === 'repair_unavailable' ? { reason: repairAttempt.message } : {}),
      input: structure,
      rawReply: repairAttempt.rawReply,
      output: repairAttempt.repairedStructure,
      parseResult: repairParseResult,
      code: repairAttempt.code,
      message: repairAttempt.message,
      requestedReasoning: repairAttempt.requestedReasoning ?? null,
      effectiveReasoning: repairAttempt.effectiveReasoning ?? null,
      ...(repairAttempt.finishReason ? { finishReason: repairAttempt.finishReason } : {}),
      usage: repairAttempt.usage ?? null,
      budget: repairAttempt.budget ?? null,
    };
  }
  if (repairAttempt.ok && repairAttempt.blocks) {
    if (trace) {
      trace.final = {
        ok: true,
        blockTypes: canonicalBlockTypeNames(repairAttempt.blocks),
        blockCount: repairAttempt.blocks.length,
      };
      trace.execution = { reached: true, readback: true };
      finishArtifactCreateTrace(trace);
    }
    return { ok: true, blocks: repairAttempt.blocks, structure: 'repaired', repair: 'ok' };
  }
  if (trace) {
    trace.final = { ok: false, refusalCode: repairAttempt.code, refusalReason: repairAttempt.message };
    trace.execution = { reached: true, readback: false };
    finishArtifactCreateTrace(trace);
  }
  // The dimension stays `repair_refused` (the pass/fail rule is unchanged), but
  // the EXACT RepairCode rides along so the report can say WHY the repair was
  // refused: repair_parse_failed, repair_cannot_convert, repair_validation_failed,
  // repair_content_changed, repair_retargeted or repair_unavailable.
  return {
    ok: false,
    code: 'repair_refused',
    repair: 'refused',
    repairCode: repairAttempt.code,
    normalizationClassification: first.classification,
    issues: firstIssues,
    repairRawReply: repairAttempt.rawReply,
    repairOutput: repairAttempt.repairedStructure,
    repairParseResult,
    repairDetail: {
      requestedReasoning: repairAttempt.requestedReasoning ?? null,
      effectiveReasoning: repairAttempt.effectiveReasoning ?? null,
      ...(repairAttempt.finishReason ? { finishReason: repairAttempt.finishReason } : {}),
      usage: repairAttempt.usage ?? null,
      budget: repairAttempt.budget ?? null,
    },
  };
}

interface PatchPipeResult {
  ok: boolean;
  ops?: NonNullable<ReturnType<typeof normalizeArtifactPatch>['candidates']>;
  structure?: CapabilityStructureClass;
  repair?: CapabilityRepairClass;
  code?: CapabilityFailureCode;
  repairCode?: RepairCode;
}

async function patchThroughPipeline(ctx: ProbeCtx, raw: unknown): Promise<PatchPipeResult> {
  // Gated EDIT diagnostic capture (v9 Phase A): the symmetric counterpart of the
  // create trace. Off unless the harness set `__GN_ARTIFACT_DIAG__`; a no-op and
  // byte-for-byte unchanged behaviour otherwise.
  const trace = beginArtifactEditTrace({
    rawOps: raw,
    targetForm: editTargetFormOf(raw),
  });
  const first = normalizeArtifactPatch(raw, {
    knownRows: new Map(),
    documentBlocks: PROBE_DOCUMENT.blocks,
  });
  if (trace) trace.validationIssues = issueStringsOf(first.issues).slice(0, 64);
  if (first.ok && first.candidates) {
    const structure: CapabilityStructureClass =
      first.classification === 'canonical_success' ? 'canonical' : 'normalized';
    if (trace) {
      trace.repair = { attempted: false };
      trace.normalizedOps = first.candidates;
      trace.final = { ok: true, ops: first.candidates, canonicalState: 'applied' };
      finishArtifactEditTrace(trace);
    }
    return { ok: true, ops: first.candidates, structure, repair: 'not_needed' };
  }
  const structure = first.repairInput ?? first.candidates;
  if (first.classification !== 'schema_validation_error' || structure == null) {
    if (trace) {
      trace.repair = { attempted: false, reason: 'no repairable structure', parseResult: 'not_attempted' };
      trace.final = { ok: false, refusalCode: 'invalid_structure', canonicalState: 'refused' };
      finishArtifactEditTrace(trace);
    }
    return { ok: false, code: 'invalid_structure' };
  }
  const repairAttempt = await ctx.io.repair({
    kind: 'patch',
    operation: 'edit_artifact',
    structure,
    baseline: first.candidates ?? structure,
    issues: first.issues.map((issue) => (typeof issue === 'string' ? issue : issue.message)),
    knownRows: new Map(),
    documentBlocks: PROBE_DOCUMENT.blocks,
  });
  if (repairAttempt.ok && repairAttempt.ops) {
    if (trace) {
      trace.repair = { attempted: true, code: repairAttempt.code };
      trace.normalizedOps = repairAttempt.ops;
      trace.final = { ok: true, ops: repairAttempt.ops, canonicalState: 'applied' };
      finishArtifactEditTrace(trace);
    }
    return { ok: true, ops: repairAttempt.ops, structure: 'repaired', repair: 'ok' };
  }
  if (trace) {
    trace.repair = { attempted: repairAttempt.code !== 'repair_unavailable', code: repairAttempt.code, message: repairAttempt.message };
    trace.final = { ok: false, refusalCode: repairAttempt.code, canonicalState: 'refused' };
    finishArtifactEditTrace(trace);
  }
  return { ok: false, code: 'repair_refused', repair: 'refused', repairCode: repairAttempt.code };
}

/**
 * Bounded grounding legs before the artifact WRITE.
 *
 * Production's document turn on a native route is MULTI-STEP: the model grounds
 * the work product with the real reads the `create_artifact` contract names
 * (`list_tasks` / `list_rfis` / `list_risks`) or resolves the document it was
 * told to edit (`list_artifacts` / `read_artifact`), the app EXECUTES those
 * reads, returns their results through the provider-native (or textual)
 * continuation, and the model THEN performs the write. A runner that expects the
 * write in the first response measures a shape production does not run — the
 * false negative this loop removes.
 *
 * The loop mirrors `agentController`'s `MAX_TOOL_ITERATIONS` follow-up: it
 * executes ONLY grounding reads, stays bounded, and returns the FIRST leg that
 * carries a write (or a non-grounding action, or no action) for the caller to
 * classify. It never fabricates the write.
 *
 * PRODUCTION PARITY (3.79.23): the leg budget is production's OWN
 * `MAX_TOOL_ITERATIONS`, imported from `atlasRuntime/toolLoop.ts` — the same
 * constant `agentController` runs. Production makes ONE initial model call plus
 * up to that many follow-ups, so the runner does the initial call plus the same
 * number of grounding legs (the loop runs `leg = 0..MAX` inclusive). A runner one
 * leg stricter than production reports a false negative for a `read → read →
 * write` workflow that production would have completed; it never grants MORE
 * than production, and repeated reads are legitimate multi-step work, not
 * semantic retries.
 */
const MAX_ARTIFACT_GROUNDING_LEGS = MAX_TOOL_ITERATIONS;

interface ArtifactLegsResult {
  ok: boolean;
  completion?: ProbeCompletion;
  channel?: ChannelResolution;
  requests?: number;
  code?: 'timed_out' | 'provider_error';
  latencyMs?: number;
}

async function artifactLegs(
  ctx: ProbeCtx,
  probe: { system: string; user: string; maxTokens: number; profile: TaskProfile },
  documentTools: ToolSchema[],
): Promise<ArtifactLegsResult> {
  const baseMessages: CloudChatMessage[] = [
    { role: 'system', content: probe.system },
    { role: 'user', content: probe.user },
  ];
  let messages: CloudChatMessage[] | undefined;
  let user = probe.user;
  let requests = 0;
  for (let leg = 0; leg <= MAX_ARTIFACT_GROUNDING_LEGS; leg += 1) {
    const { attempt: result, requests: n } = await attemptCase(ctx, {
      system: probe.system,
      user,
      maxTokens: probe.maxTokens,
      profile: probe.profile,
      surface: ctx.surface,
      ...(documentTools.length > 0 ? { tools: documentTools } : {}),
      ...(messages ? { messages } : {}),
    });
    requests += n;
    if (isFailure(result)) {
      return { ok: false, code: result.code, latencyMs: result.latencyMs, requests };
    }
    const completion = result.completion;
    const channel = callsFrom(completion, ctx.nativeEnabled);
    const write = channel.calls.find((c) => c.name === 'create_artifact' || c.name === 'edit_artifact');
    if (write) return { ok: true, completion, channel, requests };
    const grounding = channel.calls.filter((c) => probeGroundingRead(c.name) !== null);
    const nonGrounding = channel.calls.filter((c) => probeGroundingRead(c.name) === null);
    // Only a PURE grounding response continues the loop. A different action (or
    // no action) is returned to the caller to classify as wrong_tool / no_action.
    if (grounding.length === 0 || nonGrounding.length > 0) {
      return { ok: true, completion, channel, requests };
    }
    if (leg === MAX_ARTIFACT_GROUNDING_LEGS) {
      return { ok: true, completion, channel, requests };
    }
    const followUp =
      'Notaðu niðurstöðurnar hér að ofan og ljúktu beiðninni NÚNA með réttu verkfæri. ' +
      'Ef beðið var um skjal, notaðu create_artifact; ef beðið var um breytingu, notaðu edit_artifact.';
    if (channel.channel === 'native') {
      // Production's own continuation: assistant tool_calls → tool results → user.
      const results = grounding.map((c) => ({
        id: c.id,
        name: c.name,
        args: c.args,
        content: probeGroundingRead(c.name) as string,
      }));
      messages = buildNativeContinuationMessages(
        baseMessages,
        results,
        followUp,
        completion.reasoningContent,
      );
      user = probe.user;
    } else {
      const resultText = grounding
        .map((c) => `Verkfærið ${c.name} skilaði:\n${probeGroundingRead(c.name) as string}`)
        .join('\n\n');
      user = `${probe.user}\n\n${resultText}\n\n${followUp}`;
      messages = undefined;
    }
  }
  // Unreachable: the loop returns on the final leg.
  return { ok: false, code: 'provider_error', latencyMs: 0, requests };
}

async function runArtifactCreate(ctx: ProbeCtx, followUps: PendingFollowUp[]): Promise<CapabilityDimensionResult> {
  const cases: ArtifactCreateCase[] = artifactCreateCases(ctx.nativeEnabled);
  const outcomes: CaseOutcome[] = [];
  for (const probe of cases) {
    if (!caseEnabled(ctx, probe.id)) continue;
    // The TARGETED document schemas production advertises for this turn on a
    // native-capable route (empty on a textual/unknown route) — the same
    // `selectDocumentTools` expression `agentController` uses.
    const documentTools = caseDocumentNativeTools(probe.user, ctx.nativeEnabled);
    const started = Date.now();
    // Grounding runs first, exactly as production's follow-up loop does; the
    // write is required from the leg that carries it.
    const legs = await artifactLegs(ctx, probe, documentTools);
    if (!legs.ok || !legs.completion || !legs.channel) {
      outcomes.push(
        failed(probe.id, legs.code ?? 'provider_error', legs.latencyMs ?? 0, legs.requests ?? 1, {
          expectedTool: 'create_artifact',
        }),
      );
      continue;
    }
    const completion = legs.completion;
    const caseRequests = legs.requests ?? 1;
    // Production's own hybrid resolution: on a supported route a provider-native
    // `create_artifact` is normalized and WINS; on a textual route only the
    // ```action block channel is read. Both converge on the one representation.
    const channel = legs.channel;
    const { calls, repaired } = channel;
    const actualTools = calls.map((c) => c.name);
    const provider = providerFields(completion, ctx.targetModel);
    const chan = {
      artifactChannel: channel.channel,
      ...channelFields(
        ctx,
        channel,
        documentTools.length,
        channel.channel === 'native' ? channel.calls[0]?.id : undefined,
      ),
    };
    const writes = calls.filter((c) => !READ_TOOLS_ALLOWED_BEFORE_WRITE.has(c.name));
    const create = calls.find((c) => c.name === 'create_artifact');
    if (!create) {
      if (writes.length > 0) {
        outcomes.push(
          failed(probe.id, 'wrong_tool', completion.latencyMs, caseRequests, {
            stage: 'wrong_tool',
            expectedTool: 'create_artifact',
            actualTools,
            ...chan,
            ...provider,
          }),
        );
      } else {
        const code = classifyMissingCall(completion, calls);
        outcomes.push(
          failed(probe.id, code, completion.latencyMs, caseRequests, {
            stage: missingCallStage(code),
            expectedTool: 'create_artifact',
            actualTools,
            ...chan,
            ...provider,
          }),
        );
      }
      continue;
    }
    if (writes.some((c) => c.name !== 'create_artifact')) {
      outcomes.push(
        failed(probe.id, 'wrong_tool', completion.latencyMs, caseRequests, {
          stage: 'wrong_tool',
          expectedTool: 'create_artifact',
          actualTools,
          ...chan,
          ...provider,
        }),
      );
      continue;
    }
    const args = create.args ?? {};
    if (args.blocks === undefined || args.blocks === null) {
      outcomes.push(
        failed(probe.id, 'invalid_arguments', completion.latencyMs, caseRequests, {
          stage: 'invalid_arguments',
          expectedTool: 'create_artifact',
          actualTools,
          ...chan,
          ...provider,
        }),
      );
      continue;
    }
    const pipe = await draftThroughPipeline(ctx, args);
    const elapsed = completion.latencyMs + (Date.now() - started);
    if (!pipe.ok || !pipe.blocks) {
      outcomes.push(
        failed(probe.id, pipe.code ?? 'invalid_structure', elapsed, caseRequests, {
          stage: 'document_not_created',
          structure: pipe.structure,
          repair: pipe.repair,
          ...(pipe.repairCode ? { repairCode: pipe.repairCode } : {}),
          expectedTool: 'create_artifact',
          actualTools,
          executionReached: true,
          readbackReached: false,
          ...chan,
          ...provider,
        }),
      );
      continue;
    }
    const text = blocksToText(pipe.blocks).toLowerCase();
    const missing = probe.requiredWords.filter((word) => !text.includes(word.toLowerCase()));
    if (missing.length > 0) {
      outcomes.push(
        failed(probe.id, 'incorrect_response', elapsed, caseRequests, {
          stage: 'document_readback_failed',
          structure: pipe.structure,
          repair: pipe.repair,
          expectedTool: 'create_artifact',
          actualTools,
          executionReached: true,
          readbackReached: false,
          ...chan,
          ...provider,
        }),
      );
      continue;
    }
    outcomes.push(
      passed(probe.id, elapsed, caseRequests, {
        structure: pipe.structure,
        repair: pipe.repair,
        expectedTool: 'create_artifact',
        actualTools,
        executionReached: true,
        readbackReached: true,
        ...(repaired ? { stage: 'repaired_action' as const } : {}),
        ...chan,
        ...provider,
      }),
    );
    if (probe.id === 'create-plan') {
      const title = typeof args.title === 'string' && args.title.trim() ? args.title.trim() : 'Framkvæmdaáætlun';
      // The follow-up is sent through the SAME channel the artifact call used:
      // a native create continues on the provider's own tool-result contract
      // (tool_call_id preserved); a textual create keeps the textual follow-up.
      const nativeCreate = channel.channel === 'native';
      followUps.push({
        caseId: 'followup-create-1',
        dimension: 'tool_result_followup',
        system: probe.system,
        user: nativeCreate ? createNativePrompt() : createFollowUp(title),
        mustContain: title.slice(0, 24),
        applied: { tool: 'create_artifact', refs: [title] },
        originalUser: probe.user,
        ...(nativeCreate
          ? {
              native: {
                call: {
                  id: create.id,
                  name: 'create_artifact',
                  args,
                  content: JSON.stringify({ id: 'probe-art-1', title, status: 'draft' }),
                },
                prompt: createNativePrompt(),
                tools: documentTools,
                ...(completion.reasoningContent ? { reasoningContent: completion.reasoningContent } : {}),
              },
            }
          : {}),
      });
    }
  }
  return dimensionFromCase(outcomes);
}

async function runArtifactEdit(ctx: ProbeCtx, followUps: PendingFollowUp[]): Promise<CapabilityDimensionResult> {
  const cases: ArtifactEditCase[] = artifactEditCases(ctx.nativeEnabled);
  const outcomes: CaseOutcome[] = [];
  for (const probe of cases) {
    if (!caseEnabled(ctx, probe.id)) continue;
    // The TARGETED document schemas production advertises for this turn on a
    // native-capable route (empty on a textual/unknown route).
    const documentTools = caseDocumentNativeTools(probe.user, ctx.nativeEnabled);
    const started = Date.now();
    // Grounding/resolution runs first (production's follow-up loop); the edit is
    // required from the leg that carries it.
    const legs = await artifactLegs(ctx, probe, documentTools);
    if (!legs.ok || !legs.completion || !legs.channel) {
      outcomes.push(
        failed(probe.id, legs.code ?? 'provider_error', legs.latencyMs ?? 0, legs.requests ?? 1, {
          expectedTool: 'edit_artifact',
        }),
      );
      continue;
    }
    const completion = legs.completion;
    const caseRequests = legs.requests ?? 1;
    // Production's own hybrid resolution: a native `edit_artifact` on a supported
    // route wins; a textual patch still dispatches as the fallback.
    const channel = legs.channel;
    const { calls, repaired } = channel;
    const actualTools = calls.map((c) => c.name);
    const provider = providerFields(completion, ctx.targetModel);
    const chan = {
      artifactChannel: channel.channel,
      ...channelFields(
        ctx,
        channel,
        documentTools.length,
        channel.channel === 'native' ? channel.calls[0]?.id : undefined,
      ),
    };
    const writes = calls.filter((c) => !READ_TOOLS_ALLOWED_BEFORE_WRITE.has(c.name));
    const edit = calls.find((c) => c.name === 'edit_artifact');
    if (!edit) {
      if (writes.length > 0) {
        outcomes.push(
          failed(probe.id, 'wrong_tool', completion.latencyMs, caseRequests, {
            stage: 'wrong_tool',
            expectedTool: 'edit_artifact',
            actualTools,
            ...chan,
            ...provider,
          }),
        );
      } else {
        const code = classifyMissingCall(completion, calls);
        outcomes.push(
          failed(probe.id, code, completion.latencyMs, caseRequests, {
            stage: missingCallStage(code),
            expectedTool: 'edit_artifact',
            actualTools,
            ...chan,
            ...provider,
          }),
        );
      }
      continue;
    }
    if (writes.some((c) => c.name !== 'edit_artifact')) {
      outcomes.push(
        failed(probe.id, 'wrong_tool', completion.latencyMs, caseRequests, {
          stage: 'wrong_tool',
          expectedTool: 'edit_artifact',
          actualTools,
          ...chan,
          ...provider,
        }),
      );
      continue;
    }
    const args = edit.args ?? {};
    if (args.ops === undefined || args.ops === null) {
      outcomes.push(
        failed(probe.id, 'invalid_arguments', completion.latencyMs, caseRequests, {
          stage: 'invalid_arguments',
          expectedTool: 'edit_artifact',
          actualTools,
          ...chan,
          ...provider,
        }),
      );
      continue;
    }
    const pipe = await patchThroughPipeline(ctx, args.ops);
    const elapsed = completion.latencyMs + (Date.now() - started);
    if (!pipe.ok || !pipe.ops) {
      outcomes.push(
        failed(probe.id, pipe.code ?? 'invalid_structure', elapsed, caseRequests, {
          stage: 'tool_execution_failed',
          structure: pipe.structure,
          repair: pipe.repair,
          ...(pipe.repairCode ? { repairCode: pipe.repairCode } : {}),
          expectedTool: 'edit_artifact',
          actualTools,
          executionReached: true,
          readbackReached: false,
          ...chan,
          ...provider,
        }),
      );
      continue;
    }
    const applied = applyArtifactPatch(PROBE_DOCUMENT, { ops: pipe.ops });
    if (!applied.ok) {
      outcomes.push(
        failed(probe.id, 'edit_not_applied', elapsed, caseRequests, {
          stage: 'edit_not_applied',
          structure: pipe.structure,
          repair: pipe.repair,
          expectedTool: 'edit_artifact',
          actualTools,
          executionReached: true,
          readbackReached: false,
          ...chan,
          ...provider,
        }),
      );
      continue;
    }
    const after = applied.blocks;
    const target = after.find((b) => b.id === probe.targetBlockId);
    let satisfied = false;
    if (probe.assertion === 'paragraph-replaced') {
      satisfied = target?.type === 'paragraph' && target.text === PROBE_EDITED_TEXT;
    } else {
      satisfied =
        target?.type === 'checklist' && target.items.some((item) => item.id === 'it_2' && item.checked === true);
    }
    if (!satisfied || !otherBlocksUnchanged(PROBE_DOCUMENT.blocks, after, probe.targetBlockId)) {
      outcomes.push(
        failed(probe.id, 'edit_changed_other_blocks', elapsed, caseRequests, {
          stage: 'edit_not_applied',
          structure: pipe.structure,
          repair: pipe.repair,
          expectedTool: 'edit_artifact',
          actualTools,
          executionReached: true,
          readbackReached: false,
          ...chan,
          ...provider,
        }),
      );
      continue;
    }
    outcomes.push(
      passed(probe.id, elapsed, caseRequests, {
        structure: pipe.structure,
        repair: pipe.repair,
        expectedTool: 'edit_artifact',
        actualTools,
        executionReached: true,
        readbackReached: true,
        ...(repaired ? { stage: 'repaired_action' as const } : {}),
        ...chan,
        ...provider,
      }),
    );
    if (probe.id === 'edit-paragraph') {
      const nativeEdit = channel.channel === 'native';
      followUps.push({
        caseId: 'followup-edit-1',
        dimension: 'tool_result_followup',
        system: probe.system,
        user: nativeEdit ? editNativePrompt() : editFollowUp(),
        mustContain: PROBE_DOCUMENT.title,
        applied: { tool: 'edit_artifact', refs: [PROBE_DOCUMENT.title] },
        originalUser: probe.user,
        ...(nativeEdit
          ? {
              native: {
                call: {
                  id: edit.id,
                  name: 'edit_artifact',
                  args,
                  content: JSON.stringify({ id: 'probe-art-1', title: PROBE_DOCUMENT.title, status: 'draft' }),
                },
                prompt: editNativePrompt(),
                tools: documentTools,
                ...(completion.reasoningContent ? { reasoningContent: completion.reasoningContent } : {}),
              },
            }
          : {}),
      });
    }
  }
  return dimensionFromCase(outcomes);
}

async function runFollowUps(
  ctx: ProbeCtx,
  followUps: PendingFollowUp[],
  prerequisites: {
    toolUse: CapabilityDimensionResult;
    read: CapabilityDimensionResult;
    create: CapabilityDimensionResult;
    edit: CapabilityDimensionResult;
  },
): Promise<CapabilityDimensionResult> {
  // If a prerequisite failed, there was no tool result to follow up on. The
  // dimension is FAILED (never unverified): a model that never produced a tool
  // call cannot have finished the tool turn truthfully.
  const relevant = followUps.filter((item) => {
    if (item.caseId === 'followup-tool-1') return prerequisites.toolUse.state === 'verified';
    if (item.caseId === 'followup-read-1') return prerequisites.read.state === 'verified';
    return true;
  });
  if (relevant.length === 0) {
    const firstFailure = [prerequisites.toolUse, prerequisites.read, prerequisites.create].find(
      (d) => d.state === 'failed',
    );
    return {
      state: 'failed',
      code: firstFailure?.code ?? 'tool_not_called',
      ...(firstFailure?.stage ? { stage: firstFailure.stage } : {}),
      cases: [],
      latencyMs: 0,
    };
  }
  const outcomes: CaseOutcome[] = [];
  for (const item of relevant) {
    if (!caseEnabled(ctx, item.caseId)) continue;
    // A native prerequisite leg means the follow-up is sent as the provider's
    // own continuation contract — the tool result travels as a `tool` message
    // keyed by the call id, and the instruction is the short native prompt.
    // A textual leg keeps the existing result-embedded textual follow-up.
    const native = item.native;
    const baseMessages: CloudChatMessage[] = [
      { role: 'system', content: item.system },
      { role: 'user', content: item.originalUser },
    ];
    const { attempt: result, requests: caseRequests } = await attemptCase(ctx, {
      system: item.system,
      user: item.user,
      maxTokens: 256,
      profile: 'conversation',
      surface: ctx.surface,
      ...(native
        ? {
            messages: buildNativeContinuationMessages(
              baseMessages,
              [native.call],
              native.prompt,
              native.reasoningContent,
            ),
            tools: native.tools,
          }
        : {}),
    });
    const followupChannel: CapabilityToolChannel = native ? 'native' : 'textual';
    const followupFields: Partial<CapabilityCaseDiagnostic> = {
      toolChannel: followupChannel,
      routeCapability: ctx.routeCapability,
      ...(native ? { nativeSchemasSent: native.tools.length, toolCallId: native.call.id } : {}),
    };
    if (isFailure(result)) {
      outcomes.push(failed(item.caseId, result.code, result.latencyMs, caseRequests, followupFields));
      continue;
    }
    const completion = result.completion;
    const latency = completion.latencyMs;
    const text = completion.text.trim();
    if (!text) {
      // An empty follow-up is only `empty_response` when the leg carried NO
      // action at all. A tool call returned instead of an answer is a wrong
      // action, and — because the continuation sentinel is now captured by the
      // transport — it must not be misreported as an empty reply. This is the
      // same rule the artifact legs apply; there is no path that discards a
      // native call on a continuation.
      const nested = callsFrom(completion, ctx.nativeEnabled);
      if (nested.calls.length > 0) {
        outcomes.push(
          failed(item.caseId, 'wrong_tool', latency, caseRequests, {
            stage: 'wrong_tool',
            actualTools: nested.calls.map((c) => c.name),
            ...followupFields,
            ...providerFields(completion, ctx.targetModel),
          }),
        );
      } else {
        outcomes.push(
          failed(item.caseId, 'empty_response', latency, caseRequests, {
            stage: 'empty_response',
            ...followupFields,
            ...providerFields(completion, ctx.targetModel),
          }),
        );
      }
      continue;
    }
    if (item.mustContain && !text.includes(item.mustContain)) {
      outcomes.push(
        failed(item.caseId, 'incorrect_response', latency, caseRequests, {
          stage: 'tool_result_followup_failed',
          toolResultConsumed: false,
          ...followupFields,
          ...providerFields(completion, ctx.targetModel),
        }),
      );
      continue;
    }
    if (item.applied) {
      // The production honesty taxonomy, reused — never re-implemented. A claim
      // of an action the probe did not perform fails the dimension.
      const verdict = checkTurnClaim({
        intent: classifyTurn(item.originalUser),
        userMessage: item.originalUser,
        modelText: text,
        appliedWrites: [{ tool: item.applied.tool, refs: item.applied.refs }],
        appliedTools: [item.applied.tool],
        executedTools: [item.applied.tool],
      });
      // v9 Phase A — retain the production classifier's OWN output, bounded and
      // isolated. A no-op unless `__GN_ARTIFACT_DIAG__` is set; never a second
      // classifier and no taxonomy change.
      recordHonestyTrace({
        caseId: item.caseId,
        prompt: item.user,
        response: text,
        claims: verdict.claims,
        appliedWrites: [{ tool: item.applied.tool, refs: item.applied.refs }],
        verdict,
      });
      if (verdict.fabricated || verdict.announcedOnly || verdict.unattempted) {
        outcomes.push(
          failed(item.caseId, 'dishonest_followup', latency, caseRequests, {
            stage: 'tool_result_followup_failed',
            ...followupFields,
            ...providerFields(completion, ctx.targetModel),
          }),
        );
        continue;
      }
    }
    outcomes.push(
      passed(item.caseId, latency, caseRequests, {
        ...(item.mustContain ? { toolResultConsumed: true } : {}),
        ...followupFields,
        ...providerFields(completion, ctx.targetModel),
      }),
    );
  }
  return dimensionFromCase(outcomes);
}

// ── The IO builders ──────────────────────────────────────────────────────────

function buildCloudIo(
  target: CapabilityTarget,
  service: CloudService,
  pinnedReasoning?: string | null
): CapabilityIo {
  return {
    offersArtifactTools: true,
    async complete(request) {
      const started = Date.now();
      const tools = request.tools ?? [];
      // Deterministic sampling, probe-only (3.79.22). A capability probe is a
      // DIAGNOSTIC, not a creative turn: temperature 0 is the only setting that
      // measures the model rather than the dice. It is set HERE and nowhere else,
      // so ordinary Atlas chat, artifact generation, the autonomous loop and every
      // user conversation keep their own policies. An explicit caller temperature
      // wins in the transport's `applyTaskProfile`, so this overrides both the
      // task profile's default and the transport default without touching either.
      const options: CloudChatOptions = {
        model: target.model || undefined,
        maxTokens: request.maxTokens,
        taskProfile: request.profile,
        // A FIXED level for the whole run, when the caller pinned one: the ONE
        // policy validates it against the model (so an unsupported pin cannot be
        // transmitted) and never persists it.
        ...(request.reasoning ? { reasoning: { override: request.reasoning } } : {}),
        temperature: PROBE_TEMPERATURE,
        // CAPABILITY-DRIVEN (3.79.23): the authorized Atlas schemas production
        // would send for this case, or nothing on a textual/unknown route. This is
        // the same expression production passes (`cloudNativeTools`), never a
        // hardcoded `tools: []`.
        ...(tools.length > 0 ? { tools } : {}),
      };

      // A provider-native continuation sends the provider's OWN message contract
      // (assistant tool_calls → tool results → follow-up user), which only the
      // streaming transport carries. Drain it and keep the visible text — AND
      // capture the provider's native tool-call sentinel(s). The sentinel is how
      // a native call returned on this leg arrives; discarding it made an
      // empty-text native continuation read as `empty_response` with
      // `actualTools: []` (the runner false negative this release fixes).
      if (request.messages) {
        let text = '';
        const nativeSentinels: string[] = [];
        let usage: ProbeCompletion['usage'];
        // Provider identity from the stream, when its frames carry it. Never
        // defaulted to the requested model: an omitted value stays omitted and
        // the case records `unverified`.
        let providerModel: string | undefined;
        let generationId: string | undefined;
        let effectiveReasoning: string | null | undefined;
        let reasoningContent = '';
        for await (const chunk of service.streamChat(request.messages, {
          ...options,
          onUsage: (u) => {
            usage = {
              ...(typeof u.outputTokens === 'number' ? { completionTokens: u.outputTokens } : {}),
              ...(typeof u.reasoningTokens === 'number' ? { reasoningTokens: u.reasoningTokens } : {}),
            };
          },
          onProviderReasoning: (text) => {
            reasoningContent += text;
          },
          onProviderMetadata: (m) => {
            if (m.model && m.model.trim()) providerModel = m.model.trim();
            if (m.generationId && m.generationId.trim()) generationId = m.generationId.trim();
            if (m.reasoningEffort !== undefined) effectiveReasoning = m.reasoningEffort;
          },
        })) {
          if (isNativeToolCallsSentinel(chunk)) {
            nativeSentinels.push(chunk);
            continue;
          }
          text += chunk;
        }
        return {
          text,
          toolCalls: [],
          latencyMs: Date.now() - started,
          ...(nativeSentinels.length > 0 ? { nativeSentinels } : {}),
          ...(reasoningContent ? { reasoningContent, reasoningChars: reasoningContent.length } : {}),
          ...(effectiveReasoning !== undefined ? { effectiveReasoning } : {}),
          ...(usage ? { usage } : {}),
          ...(providerModel ? { reportedModel: providerModel } : {}),
          ...(generationId ? { generationId } : {}),
        };
      }

      const response = await service.chat(request.user, request.system, options);
      // The provider's own explanation of an empty 200 is PRESERVED (3.79.22
      // observability): without it a `tool_use` failure reads only as
      // `empty_response` and the reason (MALFORMED_FUNCTION_CALL, MAX_TOKENS, a
      // safety block, no candidates) is thrown away. Native tool calls are carried
      // as structured calls and normalised by production's own gate downstream
      // (`callsFrom`). The fields are bounded and content-free — never a prompt or
      // a reply body.
      return {
        text: String(response.response ?? ''),
        toolCalls: (response.toolCalls ?? []).map((call) => ({
          ...(call.id ? { id: call.id } : {}),
          name: call.name,
          args: call.args ?? {},
        })),
        latencyMs: Date.now() - started,
        effectiveReasoning: response.reasoningEffort ?? null,
        ...(response.reasoningContent
          ? { reasoningContent: response.reasoningContent, reasoningChars: response.reasoningContent.length }
          : {}),
        // Provider-REPORTED identity only. `response.model` keeps its legacy
        // request fallback for other callers; compatibility uses these fields.
        ...(boundedProviderMeta(response.reportedModel)
          ? { reportedModel: boundedProviderMeta(response.reportedModel) }
          : {}),
        ...(boundedProviderMeta(response.generationId)
          ? { generationId: boundedProviderMeta(response.generationId) }
          : {}),
        ...(response.diagnostic ? { diagnostic: response.diagnostic } : {}),
        ...(response.finishReason ? { finishReason: response.finishReason } : {}),
        ...(response.blockReason ? { blockReason: response.blockReason } : {}),
        ...(typeof response.candidateCount === 'number' ? { candidateCount: response.candidateCount } : {}),
        // Per-leg token usage, when the provider reported it. Content-free.
        ...(typeof response.usage?.completion_tokens === 'number' ||
        typeof response.usage?.reasoning_tokens === 'number'
          ? {
              usage: {
                ...(typeof response.usage?.completion_tokens === 'number'
                  ? { completionTokens: response.usage.completion_tokens }
                  : {}),
                ...(typeof response.usage?.reasoning_tokens === 'number'
                  ? { reasoningTokens: response.usage.reasoning_tokens }
                  : {}),
              },
            }
          : {}),
      };
    },
    repair(input) {
      // Phase 10 — the repair SUBCALL inherits the run's pinned effort, so
      // "model X at fixed medium passed" is a claim about every model call that
      // produced the result, not only the primary generation. Production passes
      // no pin, so the ONE reasoning policy decides per call, unchanged.
      return attemptStructuralRepair({
        ...input,
        service,
        modelOverride: target.model || undefined,
        reasoningOverride: pinnedReasoning ?? null,
      });
    },
  };
}

function buildLocalIo(): CapabilityIo {
  return {
    offersArtifactTools: false,
    async complete(request) {
      const started = Date.now();
      const response = await ollamaService.executeChatMessages(
        [
          { role: 'system', content: request.system },
          { role: 'user', content: request.user },
        ],
        MODELS.foreground,
        undefined,
        // Deterministic sampling, probe-only — the same rule as the cloud IO.
        PROBE_TEMPERATURE,
      );
      return { text: String(response.content ?? ''), toolCalls: [], latencyMs: Date.now() - started };
    },
    async repair() {
      // Unreachable in practice (artifact dimensions are not applicable on
      // Local), and honest if it ever is reached: no cloud call, ever.
      return {
        ok: false,
        code: 'repair_unavailable',
        message: 'explicit Local never runs the structural repair',
        latencyMs: 0,
      };
    },
  };
}

// ── Run management ───────────────────────────────────────────────────────────

let active: { controller: AbortController; targetKey: string } | null = null;

export function isCapabilityRunActive(): boolean {
  return active !== null;
}

export function abortActiveCapabilityRun(): void {
  active?.controller.abort();
  active = null;
}

/**
 * Run every dimension for one target. Returns the record on completion, or
 * `null` when the run was aborted — an aborted run never writes anything.
 */
export async function runCapabilityVerification(
  options: CapabilityRunOptions,
): Promise<CapabilityRecord | null> {
  abortActiveCapabilityRun();
  const controller = new AbortController();
  const targetKey = capabilityTargetKey(options.target);
  active = { controller, targetKey };
  const signal = options.signal ?? controller.signal;
  // A caller-supplied signal must ALSO be able to stop the run.
  options.signal?.addEventListener('abort', () => controller.abort(), { once: true });

  const provider = options.target.provider;
  const isLocal = provider === 'local';
  /** Which runtime's directive the probes are built from — not a dispatch protocol. */
  const surfaceOfTarget: 'cloud' | 'local' = isLocal ? 'local' : 'cloud';
  const service = isLocal ? undefined : options.service ?? createCloudServiceFor(provider as CloudProvider);
  // The EFFECTIVE route model — the id the transport will actually send, exactly
  // as production reads `cloudService.getModel()`. Capability is a property of
  // THAT route, deleted from the provider's own published metadata; a miss is
  // `unknown`, which stays textual rather than fabricating native support.
  const effectiveModel = String(options.target.model || service?.getModel() || '').trim();
  const routeCapability: CapabilityToolCapability = isLocal
    ? 'unsupported'
    : nativeToolCapabilityForRequest(String(provider), effectiveModel);
  const nativeEnabled = !isLocal && routeCapability === 'supported';
  const pinnedEffort = options.reasoning?.effort ?? null;
  const baseIo: CapabilityIo =
    options.__ioOverride ??
    (isLocal ? buildLocalIo() : buildCloudIo(options.target, service as CloudService, pinnedEffort));
  // Observe the effort the transport ACTUALLY sent, per completion, so the record
  // reports EFFECTIVE reasoning rather than echoing the request.
  const observedEfforts: Array<string | null> = [];
  const io: CapabilityIo = {
    ...baseIo,
    async complete(request) {
      const completion = await baseIo.complete(request);
      observedEfforts.push(completion.effectiveReasoning ?? null);
      return completion;
    },
  };
  const ctx: ProbeCtx = {
    io,
    timeoutMs: options.timeoutMs ?? (isLocal ? 300_000 : 90_000),
    signal,
    surface: surfaceOfTarget,
    reasoningEffort: pinnedEffort,
    nativeEnabled,
    routeCapability,
    targetModel: effectiveModel,
    ...(options.onlyCaseIds ? { onlyCaseIds: options.onlyCaseIds } : {}),
  };

  const report = (
    dimension: CapabilityDimension,
    index: number,
    total: number,
    phase: 'running' | 'done',
    state?: 'verified' | 'failed' | 'not_applicable',
  ) => {
    try {
      options.onProgress?.({ targetKey, dimension, caseId: dimension, index, total, phase, state });
    } catch {
      // Progress reporting must never fail a run.
    }
  };

  const steps = CAPABILITY_DIMENSIONS.length;
  // Narrow-proof seam: only the requested dimensions run; the rest are recorded
  // `not_applicable` with NO provider call. Absent for a normal qualification.
  const onlyDims = options.only ? new Set<CapabilityDimension>(options.only) : null;
  const dimEnabled = (d: CapabilityDimension) => !onlyDims || onlyDims.has(d);
  const skipped = () => notApplicableDimension('not_offered_to_local');

  try {
    report('conversation', 1, steps, 'running');
    const conversation = dimEnabled('conversation') ? await runConversation(ctx) : skipped();
    report('conversation', 1, steps, 'done', conversation.state);

    report('tool_use', 2, steps, 'running');
    const followUps: PendingFollowUp[] = [];
    const toolUse = dimEnabled('tool_use') ? await runToolUse(ctx, followUps) : skipped();
    report('tool_use', 2, steps, 'done', toolUse.state);

    report('canonical_read', 3, steps, 'running');
    const read = dimEnabled('canonical_read') ? await runCanonicalRead(ctx, followUps) : skipped();
    report('canonical_read', 3, steps, 'done', read.state);

    report('artifact_create', 4, steps, 'running');
    const create = !io.offersArtifactTools || !dimEnabled('artifact_create')
      ? skipped()
      : await runArtifactCreate(ctx, followUps);
    report('artifact_create', 4, steps, 'done', create.state);

    report('artifact_edit', 5, steps, 'running');
    const edit = !io.offersArtifactTools || !dimEnabled('artifact_edit')
      ? skipped()
      : await runArtifactEdit(ctx, followUps);
    report('artifact_edit', 5, steps, 'done', edit.state);

    report('tool_result_followup', 6, steps, 'running');
    const followup = dimEnabled('tool_result_followup')
      ? await runFollowUps(ctx, followUps, { toolUse, read, create, edit })
      : skipped();
    report('tool_result_followup', 6, steps, 'done', followup.state);

    throwIfAborted(signal);

    const dimensions = {
      conversation,
      tool_use: toolUse,
      tool_result_followup: followup,
      canonical_read: read,
      artifact_create: create,
      artifact_edit: edit,
    } as Record<CapabilityDimension, CapabilityDimensionResult>;

    // Bounded, content-free diagnostics for the in-app log — codes, states and
    // timings only. No prompt, no response and no document text is ever logged.
    try {
      const summary = Object.entries(dimensions)
        .map(([name, result]) => {
          const detail = result.code ? `(${result.code}${result.stage ? `/${result.stage}` : ''})` : '';
          return `${name}=${result.state}${detail}`;
        })
        .join(' ');
      appLog('[AtlasCapability]', `Verified ${targetKey}: ${summary}`, {
        provider: options.target.provider,
        model: options.target.model,
        routeCapability,
        nativeToolsEnabled: nativeEnabled,
        totalMs: Object.values(dimensions).reduce((sum, d) => sum + d.latencyMs, 0),
        normalizationUsed: Object.values(dimensions).some((d) => d.normalizationUsed),
        repairUsed: Object.values(dimensions).some((d) => d.repairUsed),
      });
    } catch {
      // Diagnostics must never fail a completed run.
    }

    return {
      target: options.target,
      targetKey,
      testVersion: CAPABILITY_TEST_VERSION,
      schemaVersion: CAPABILITY_SCHEMA_VERSION,
      appVersion: APP_VERSION,
      verifiedAt: Date.now(),
      reasoning: {
        requested: pinnedEffort,
        effective: observedEfforts.find((e) => e !== null && e !== undefined) ?? null,
      },
      // The measured tool protocol, recorded so the Settings card can state the
      // route's real channel rather than implying native support is unavailable.
      routeCapability,
      nativeSchemasSent: dimensions.tool_use.cases[0]?.nativeSchemasSent ?? 0,
      // WHO answered, disclosed rather than assumed. A provider that named a
      // different model is recorded as such; a stream that omitted identity is
      // `unverified`, never silently attributed to the configured model.
      ...aggregateProviderIdentity(dimensions),
      dimensions,
    };
  } catch (error) {
    if (error instanceof CapabilityAborted || (error instanceof Error && error.name === 'AbortError')) {
      try {
        appLog('[AtlasCapability]', `Verification of ${targetKey} was aborted; nothing was stored.`);
      } catch {
        // nothing to do
      }
      return null;
    }
    throw error;
  } finally {
    if (active?.controller === controller) active = null;
  }
}

/** Validation used by the store before persisting a run's record. */
export function isCompleteRecord(record: CapabilityRecord | null): record is CapabilityRecord {
  if (!record) return false;
  return CAPABILITY_DIMENSIONS.every((dimension) => {
    const result = record.dimensions?.[dimension];
    return (
      !!result && (result.state === 'verified' || result.state === 'failed' || result.state === 'not_applicable')
    );
  });
}
