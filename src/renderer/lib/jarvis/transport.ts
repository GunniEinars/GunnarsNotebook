/**
 * JARVIS worker transport seam.
 *
 * One bounded interface with two implementations:
 *
 *   cloud  — the existing `CloudService.chat` path, byte-for-byte the request
 *            the Phase B workers have always made. This is the DEFAULT.
 *   local  — the production llama.cpp server on the application's configured
 *            loopback endpoint, verified against the expected Qwen3.5-4B model
 *            identity. Never Ollama, never a cloud provider, never a fallback.
 *
 * The seam exists so a read-only worker can be run on either runtime without
 * changing the worker's prompt, parsing or evidence validation. Selection is
 * EXPLICIT: `resolveWorkerTransport` never falls back from local to cloud, and
 * it never treats a stored cloud credential as permission to go online.
 *
 * Nothing here executes a tool, writes a row or composes an action envelope.
 */

import type { CloudService } from '../cloudProviderFactory';
import type { ReasoningRequestSignals } from '../atlasReasoning/bands';
import {
  JARVIS_LIMITS,
  LOCAL_EXPECTED_MODEL_ALIAS,
  LOCAL_EXPECTED_MODEL_FILE,
  LOCAL_EXPECTED_MODEL_PATH,
  type JarvisDispatchState,
  type JarvisWorkerMode,
  type JarvisWorkerRuntime,
} from './types';

export type { JarvisWorkerRuntime } from './types';

export type JarvisTransportErrorCode =
  | 'cancelled'
  | 'endpoint_malformed'
  | 'endpoint_not_loopback'
  | 'endpoint_not_http'
  | 'endpoint_userinfo_rejected'
  | 'endpoint_query_rejected'
  | 'endpoint_fragment_rejected'
  | 'endpoint_path_rejected'
  | 'endpoint_port_rejected'
  | 'local_unavailable'
  | 'local_identity_mismatch'
  | 'local_build_mismatch'
  | 'local_build_unverified'
  | 'local_response_too_large'
  | 'local_malformed_response'
  | 'local_timeout'
  | 'local_http_error'
  | 'local_transport_error'
  | 'local_request_too_large'
  | 'cloud_not_configured';

export class JarvisTransportError extends Error {
  readonly code: JarvisTransportErrorCode;
  readonly identity?: JarvisLocalIdentity;
  /**
   * What the transport could PROVE about dispatch. A pause of a request that
   * was never sent is not a provider attempt; a pause of one that was sent is.
   */
  readonly dispatchState?: JarvisDispatchState;

  constructor(
    code: JarvisTransportErrorCode,
    message: string,
    identity?: JarvisLocalIdentity,
    dispatchState?: JarvisDispatchState
  ) {
    super(message);
    this.name = 'JarvisTransportError';
    this.code = code;
    if (identity) this.identity = identity;
    if (dispatchState) this.dispatchState = dispatchState;
  }
}

/**
 * Facts a user can act on before an offline run. v3.79.37 — ADVISORY only:
 * `freeMemoryProbe: 'unavailable'` is a stated limit, never a claim that enough
 * memory exists, and nothing here force-disables a run.
 */
export interface JarvisLocalPrerequisites {
  /** The machine-specific pinned GGUF path this deployment requires. */
  modelPath: string;
  modelFilePresent: boolean;
  modelFileBytes: number | null;
  expectedBuild: string;
  workerTimeoutMs: number;
  freeMemoryProbe: string;
  guidance: string[];
}

export interface JarvisLocalIdentity {
  endpoint: string;
  loopback: boolean;
  reachable: boolean;
  modelLoaded: boolean;
  expectedModel: string;
  expectedModelFile: string;
  expectedBuild: string;
  reportedModels: string[];
  modelPath: string | null;
  buildInfo: string | null;
  modelIdentityVerified: boolean;
  /** `true` = production build reported; `false` = a different build answered; `null` = not reported. */
  buildVerified: boolean | null;
  /** True only when THIS process still owns the child on the port (a signal, not auth). */
  serverProcessOwned?: boolean;
  /** The `model` field the chat response reported. */
  responseModel?: string | null;
  /** True when the chat-response model agreed with the pinned identity. */
  responseModelVerified?: boolean;
  /** True when preflight and chat-response identities agreed. */
  identityConsistent?: boolean;
  /** Read-only prerequisites and honest troubleshooting guidance. */
  prerequisites?: JarvisLocalPrerequisites;
}

export interface JarvisTransportPreflight {
  ok: boolean;
  errorCode?: JarvisTransportErrorCode;
  error?: string;
  identity?: JarvisLocalIdentity;
}

export interface JarvisTransportRequest {
  system: string;
  user: string;
  maxTokens: number;
  temperature?: number;
  timeoutMs: number;
  signal?: AbortSignal;
  mode: JarvisWorkerMode;
  /** The ONE reasoning policy's signals, computed by the worker. Cloud only. */
  reasoning?: ReasoningRequestSignals;
}

export interface JarvisTransportUsage {
  inputTokens: number;
  outputTokens: number;
  /** Only when the provider actually broke the split out. */
  reasoningTokens?: number;
}

export interface JarvisTransportResponse {
  content: string;
  provider: string;
  model: string;
  reportedModel?: string;
  finishReason?: string;
  /** Why a 200 carried nothing usable, when the provider said. */
  diagnostic?: string;
  /** The effort the route actually carried, or null when it exposes no such control. */
  reasoningEffort?: string | null;
  usage: JarvisTransportUsage;
  latencyMs: number;
  /** Present only on the local runtime, so a failure is attributable. */
  identity?: JarvisLocalIdentity;
  /** What the transport proved about dispatch (local only). */
  dispatchState?: JarvisDispatchState;
}

export interface JarvisWorkerTransport {
  readonly kind: JarvisWorkerRuntime;
  describe(): { runtime: JarvisWorkerRuntime; provider: string; model: string };
  /** Local only: verify the configured runtime BEFORE a run is created. */
  preflight?(): Promise<JarvisTransportPreflight>;
  chat(request: JarvisTransportRequest): Promise<JarvisTransportResponse>;
}

function numberOrZero(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** The existing cloud worker request, unchanged. */
export function createCloudWorkerTransport(cloud: CloudService): JarvisWorkerTransport {
  return {
    kind: 'cloud',
    describe: () => ({ runtime: 'cloud', provider: cloud.getProviderName(), model: cloud.getModel() }),
    async chat(request) {
      const startedAt = Date.now();
      const response = await cloud.chat(request.user, request.system, {
        maxTokens: request.maxTokens,
        temperature: request.temperature ?? 0.1,
        taskProfile: 'tool_use',
        ...(request.reasoning ? { reasoning: request.reasoning } : {}),
        signal: request.signal,
      });
      const reasoningRaw = response?.usage?.reasoning_tokens;
      const reasoning =
        reasoningRaw !== undefined && reasoningRaw !== null && Number.isFinite(Number(reasoningRaw))
          ? Number(reasoningRaw)
          : undefined;
      return {
        content: String(response?.response ?? ''),
        // The fallback wrapper names the provider that ACTUALLY answered. The
        // configured primary is only a fallback for a response that carries no
        // attribution, so an authorized fallback is never mislabelled as the
        // primary.
        provider: String(response?.provider ?? cloud.getProviderName()),
        model: cloud.getModel(),
        ...(response?.reportedModel || response?.model
          ? { reportedModel: String(response.reportedModel || response.model) }
          : {}),
        ...(response?.finishReason ? { finishReason: String(response.finishReason) } : {}),
        ...(response?.diagnostic ? { diagnostic: String(response.diagnostic) } : {}),
        ...(response?.reasoningEffort !== undefined
          ? { reasoningEffort: response.reasoningEffort }
          : {}),
        usage: {
          inputTokens: numberOrZero(response?.usage?.prompt_tokens),
          outputTokens: numberOrZero(response?.usage?.completion_tokens),
          ...(reasoning !== undefined ? { reasoningTokens: reasoning } : {}),
        },
        latencyMs: Date.now() - startedAt,
      };
    },
  };
}

export interface LocalWorkerTransportOptions {
  invoke: (command: string, args?: Record<string, unknown>) => Promise<any>;
  /** Defaults to the production Qwen3.5-4B alias. */
  expectedModel?: string;
}

function createRequestId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `jarvis-local-${crypto.randomUUID()}`;
    }
  } catch {
    /* fall through */
  }
  return `jarvis-local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function prerequisitesFrom(raw: any): JarvisLocalPrerequisites | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  return {
    modelPath: String(raw.modelPath ?? ''),
    modelFilePresent: raw.modelFilePresent === true,
    modelFileBytes:
      raw.modelFileBytes == null ? null : Number.isFinite(Number(raw.modelFileBytes)) ? Number(raw.modelFileBytes) : null,
    expectedBuild: String(raw.expectedBuild ?? ''),
    workerTimeoutMs: Number.isFinite(Number(raw.workerTimeoutMs)) ? Number(raw.workerTimeoutMs) : 0,
    freeMemoryProbe: String(raw.freeMemoryProbe ?? 'unavailable'),
    guidance: Array.isArray(raw.guidance) ? raw.guidance.map(String) : [],
  };
}

function identityFrom(raw: any): JarvisLocalIdentity | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const prerequisites = prerequisitesFrom(raw.prerequisites);
  return {
    endpoint: String(raw.endpoint ?? ''),
    loopback: raw.loopback === true,
    reachable: raw.reachable === true,
    modelLoaded: raw.modelLoaded === true,
    expectedModel: String(raw.expectedModel ?? ''),
    expectedModelFile: String(raw.expectedModelFile ?? ''),
    expectedBuild: String(raw.expectedBuild ?? ''),
    reportedModels: Array.isArray(raw.reportedModels) ? raw.reportedModels.map(String) : [],
    modelPath: raw.modelPath == null ? null : String(raw.modelPath),
    buildInfo: raw.buildInfo == null ? null : String(raw.buildInfo),
    modelIdentityVerified: raw.modelIdentityVerified === true,
    buildVerified:
      raw.buildVerified === true ? true : raw.buildVerified === false ? false : null,
    serverProcessOwned: raw.serverProcessOwned === true,
    responseModel: raw.responseModel == null ? null : String(raw.responseModel),
    responseModelVerified: raw.responseModelVerified === true,
    identityConsistent: raw.identityConsistent === true,
    ...(prerequisites ? { prerequisites } : {}),
  };
}

export function mapJarvisTransportErrorCode(raw: unknown): JarvisTransportErrorCode {
  const value = String(raw ?? '');
  const known: JarvisTransportErrorCode[] = [
    'cancelled',
    'endpoint_malformed',
    'endpoint_not_loopback',
    'endpoint_not_http',
    'endpoint_userinfo_rejected',
    'endpoint_query_rejected',
    'endpoint_fragment_rejected',
    'endpoint_path_rejected',
    'endpoint_port_rejected',
    'local_unavailable',
    'local_identity_mismatch',
    'local_build_mismatch',
    'local_build_unverified',
    'local_response_too_large',
    'local_malformed_response',
    'local_timeout',
    'local_http_error',
    'local_transport_error',
    'local_request_too_large',
  ];
  return (known as string[]).includes(value) ? (value as JarvisTransportErrorCode) : 'local_transport_error';
}

function codeFrom(raw: any): JarvisTransportErrorCode {
  return mapJarvisTransportErrorCode(raw);
}

/**
 * Normalise an absolute Windows or POSIX file path into comparable components.
 *
 * Deliberately strict: relative paths, UNC/device paths, traversal, `.`, empty
 * segments, percent-encoded separators, NUL bytes and alternate data streams
 * return `null`. Only separators and Windows drive case are normalised.
 */
function localPathComponents(raw: unknown): string[] | null {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || trimmed.includes('\0') || trimmed.includes('%')) return null;
  if (trimmed.includes('://') || trimmed.startsWith('\\\\')) return null;
  const looksLikeDrive = trimmed.length >= 2 && trimmed[1] === ':' && /[A-Za-z]/.test(trimmed[0]);
  if (trimmed.includes(':') && !looksLikeDrive) return null;
  const unified = trimmed.replace(/\\/g, '/');
  if (unified.includes('//') || unified.endsWith('/')) return null;
  let prefix = '';
  let rest = unified;
  if (looksLikeDrive) {
    prefix = unified.slice(0, 2).toLowerCase();
    rest = unified.slice(2);
  } else if (unified.startsWith('/')) {
    prefix = '/';
  } else {
    return null;
  }
  rest = rest.replace(/^\/+/, '');
  const parts = prefix === '/' ? [] : [prefix];
  for (const segment of rest.split('/')) {
    if (!segment || segment === '.' || segment === '..' || segment.includes(':')) return null;
    parts.push(segment.toLowerCase());
  }
  return parts.length > 0 ? parts : null;
}

/** Exact production path comparison (separators only; no basename fallback). */
export function localModelPathMatches(
  value: unknown,
  expectedPath = LOCAL_EXPECTED_MODEL_PATH
): boolean {
  const actual = localPathComponents(value);
  const expected = localPathComponents(expectedPath);
  return Boolean(actual && expected && actual.length === expected.length && actual.every((part, i) => part === expected[i]));
}

/** Exact pinned identity match. No substring, no legacy alias, no basename-only path. */
export function localModelIdMatches(value: unknown, expectedModel = LOCAL_EXPECTED_MODEL_ALIAS): boolean {
  const candidate = String(value ?? '').trim();
  if (!candidate) return false;
  const alias = expectedModel.trim();
  const file = LOCAL_EXPECTED_MODEL_FILE;
  const stem = file.replace(/\.gguf$/i, '');
  return (
    [alias, file, stem].some((expected) => candidate.toLowerCase() === expected.toLowerCase()) ||
    localModelPathMatches(candidate)
  );
}

/**
 * The identity is usable ONLY when the pinned model, the production build and a
 * consistent chat-response identity are all established. `buildVerified: null`
 * is a refusal, not a pass.
 */
export function localIdentityAccepted(identity: JarvisLocalIdentity | undefined): boolean {
  return Boolean(
    identity &&
      identity.loopback &&
      identity.reachable &&
      identity.modelLoaded &&
      identity.modelIdentityVerified &&
      identity.buildVerified === true &&
      identity.expectedModel === LOCAL_EXPECTED_MODEL_ALIAS &&
      identity.expectedModelFile === LOCAL_EXPECTED_MODEL_FILE &&
      localModelPathMatches(identity.modelPath)
  );
}

async function withAbort<T>(
  promise: Promise<T>,
  signal?: AbortSignal,
  onCancel?: () => Promise<JarvisCancelOutcome | undefined>
): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    const outcome = await cancelWithinGrace(onCancel);
    throw new JarvisTransportError(
      'cancelled',
      'The local worker was cancelled before it started.',
      undefined,
      dispatchStateFromCancel(outcome)
    );
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => signal.removeEventListener('abort', onAbort);
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      void (async () => {
        // Ask Rust which side of dispatch the request had reached. This is the
        // only way to distinguish a free pre-send pause from a real provider
        // attempt whose response was discarded.
        const outcome = await cancelWithinGrace(onCancel);
        reject(
          new JarvisTransportError(
            'cancelled',
            'The local worker was cancelled.',
            undefined,
            dispatchStateFromCancel(outcome)
          )
        );
      })();
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      }
    );
  });
}

export interface JarvisCancelOutcome {
  cancelled: boolean;
  dispatched: boolean;
  responded: boolean;
}

const CANCEL_STATE_GRACE_MS = 2_000;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function cancelWithinGrace(
  onCancel?: () => Promise<JarvisCancelOutcome | undefined>
): Promise<JarvisCancelOutcome | undefined> {
  if (!onCancel) return undefined;
  try {
    return await Promise.race([onCancel(), delay(CANCEL_STATE_GRACE_MS).then(() => undefined)]);
  } catch {
    return undefined;
  }
}

function dispatchStateFromCancel(outcome: JarvisCancelOutcome | undefined): JarvisDispatchState {
  if (!outcome) return 'unknown';
  if (outcome.responded) return 'response-received';
  if (outcome.dispatched) return 'dispatched';
  return 'not-dispatched';
}

function dispatchStateFrom(raw: unknown): JarvisDispatchState | undefined {
  const value = String(raw ?? '');
  return value === 'not-dispatched' ||
    value === 'dispatched' ||
    value === 'response-received' ||
    value === 'unknown'
    ? value
    : undefined;
}

/**
 * The ONLY local runtime. It calls the dedicated read-only Rust command, which
 * verifies loopback + model identity + build, and never falls back.
 */
export function createLocalWorkerTransport(options: LocalWorkerTransportOptions): JarvisWorkerTransport {
  const expectedModel = options.expectedModel || LOCAL_EXPECTED_MODEL_ALIAS;

  return {
    kind: 'local',
    describe: () => ({ runtime: 'local', provider: 'local', model: expectedModel }),
    async preflight() {
      try {
        const result = await options.invoke('jarvis_local_worker_status');
        const verified = identityFrom(result?.identity);
        if (result?.ok === true && localIdentityAccepted(verified)) {
          return { ok: true, identity: verified };
        }
        if (result?.ok === true) {
          return {
            ok: false,
            errorCode: verified?.buildVerified === false ? 'local_build_mismatch' : 'local_build_unverified',
            error:
              'The local runtime answered without a verified production model identity and build. ' +
              'A missing build is not accepted as verified.',
            ...(verified ? { identity: verified } : {}),
          };
        }
        return {
          ok: false,
          errorCode: codeFrom(result?.errorCode),
          error: String(result?.error ?? 'The configured local runtime is unavailable.'),
          ...(verified ? { identity: verified } : {}),
        };
      } catch (e) {
        return {
          ok: false,
          errorCode: 'local_unavailable',
          error: `The configured local runtime could not be inspected: ${e instanceof Error ? e.message : String(e)}`,
        };
      }
    },
    async chat(request) {
      if (request.signal?.aborted) {
        throw new JarvisTransportError(
          'cancelled',
          'The local worker was cancelled before it started.',
          undefined,
          'not-dispatched'
        );
      }
      // Reject an oversized payload BEFORE it crosses IPC. Rust enforces the
      // same bound in bytes; this stops the slow path earlier.
      if (
        String(request.system ?? '').length + String(request.user ?? '').length >
        JARVIS_LIMITS.localMaxRequestChars
      ) {
        throw new JarvisTransportError(
          'local_request_too_large',
          `The local worker prompt exceeds ${JARVIS_LIMITS.localMaxRequestChars} characters. Nothing was sent.`
        );
      }
      const startedAt = Date.now();
      const requestId = createRequestId();
      const cancel = async (): Promise<JarvisCancelOutcome | undefined> => {
        try {
          const result = await options.invoke('jarvis_local_worker_cancel', { requestId });
          return {
            cancelled: result?.cancelled === true,
            dispatched: result?.dispatched === true,
            responded: result?.responded === true,
          };
        } catch {
          // Cancellation must not turn a transport failure into a different
          // failure. An unknown dispatch state is treated conservatively by the
          // engine (never as a free attempt).
          return undefined;
        }
      };
      const call = options.invoke('jarvis_local_worker_chat', {
        messages: [
          { role: 'system', content: request.system },
          { role: 'user', content: request.user },
        ],
        model: expectedModel,
        maxTokens: request.maxTokens,
        temperature: request.temperature ?? 0.1,
        timeoutMs: request.timeoutMs,
        requestId,
      });
      const raw = await withAbort(call, request.signal, cancel);
      if (raw?.ok !== true) {
        const identity = identityFrom(raw?.identity);
        throw new JarvisTransportError(
          codeFrom(raw?.errorCode),
          String(raw?.error ?? 'The local worker failed.'),
          identity,
          dispatchStateFrom(raw?.dispatchState)
        );
      }
      const identity = identityFrom(raw?.identity);
      if (!identity || !localIdentityAccepted(identity)) {
        throw new JarvisTransportError(
          identity?.buildVerified === false ? 'local_build_mismatch' : 'local_build_unverified',
          identity?.buildVerified == null
            ? 'The local worker answered without a verified build identity. An unverified build is refused.'
            : 'The local worker answered without a verified production model identity.',
          identity,
          'response-received'
        );
      }
      // The preflight identity and the chat-response identity must agree. Rust
      // refuses this before returning content; this is the independent renderer
      // check of the same contract.
      if (
        identity.identityConsistent !== true ||
        identity.responseModelVerified !== true ||
        !localModelIdMatches(raw?.model, expectedModel) ||
        (identity.responseModel != null && !localModelIdMatches(identity.responseModel, expectedModel))
      ) {
        throw new JarvisTransportError(
          'local_identity_mismatch',
          'The local chat response model did not agree with the verified runtime identity. Its content was refused.',
          identity,
          'response-received'
        );
      }
      const reasoningRaw = raw?.usage?.reasoningTokens;
      const reasoning =
        reasoningRaw !== undefined && reasoningRaw !== null && Number.isFinite(Number(reasoningRaw))
          ? Number(reasoningRaw)
          : undefined;
      return {
        content: String(raw?.content ?? ''),
        provider: 'local',
        model: String(raw?.model ?? expectedModel),
        ...(raw?.model ? { reportedModel: String(raw.model) } : {}),
        ...(raw?.finishReason ? { finishReason: String(raw.finishReason) } : {}),
        dispatchState: dispatchStateFrom(raw?.dispatchState) ?? 'response-received',
        usage: {
          inputTokens: numberOrZero(raw?.usage?.promptTokens),
          outputTokens: numberOrZero(raw?.usage?.completionTokens),
          ...(reasoning !== undefined ? { reasoningTokens: reasoning } : {}),
        },
        latencyMs: Number.isFinite(Number(raw?.latencyMs)) ? Number(raw.latencyMs) : Date.now() - startedAt,
        ...(identity ? { identity } : {}),
      };
    },
  };
}

/**
 * Select one transport, explicitly. There is no fallback:
 *
 *   • `local`  — the local transport or a clear failure. Cloud is never consulted.
 *   • `cloud`  — the cloud transport or a clear failure. Local is never silently used.
 *
 * `cloud` being configured is NOT considered here; the caller's cloud policy is
 * the existing one (`cloudAllowed` + `isConfigured`) and is not widened.
 */
export function resolveWorkerTransport(input: {
  runtime: JarvisWorkerRuntime;
  cloud?: CloudService;
  local?: JarvisWorkerTransport;
}): JarvisWorkerTransport {
  if (input.runtime === 'local') {
    if (!input.local || input.local.kind !== 'local') {
      throw new JarvisTransportError(
        'local_unavailable',
        'No local JARVIS worker transport is configured. Nothing was sent and nothing was changed.'
      );
    }
    return input.local;
  }
  if (!input.cloud) {
    throw new JarvisTransportError(
      'cloud_not_configured',
      'No cloud provider is available for this JARVIS worker. Nothing was sent and nothing was changed.'
    );
  }
  return createCloudWorkerTransport(input.cloud);
}
