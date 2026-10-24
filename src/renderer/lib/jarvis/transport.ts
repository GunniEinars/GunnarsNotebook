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
import type { JarvisWorkerMode, JarvisWorkerRuntime } from './types';

export type { JarvisWorkerRuntime } from './types';

export type JarvisTransportErrorCode =
  | 'cancelled'
  | 'local_unavailable'
  | 'local_identity_mismatch'
  | 'local_build_mismatch'
  | 'local_timeout'
  | 'local_http_error'
  | 'local_transport_error'
  | 'local_request_too_large'
  | 'cloud_not_configured';

export class JarvisTransportError extends Error {
  readonly code: JarvisTransportErrorCode;
  readonly identity?: JarvisLocalIdentity;

  constructor(code: JarvisTransportErrorCode, message: string, identity?: JarvisLocalIdentity) {
    super(message);
    this.name = 'JarvisTransportError';
    this.code = code;
    if (identity) this.identity = identity;
  }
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
        provider: cloud.getProviderName(),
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

const DEFAULT_LOCAL_MODEL = 'qwen3.5:4b';

function identityFrom(raw: any): JarvisLocalIdentity | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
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
  };
}

function codeFrom(raw: any): JarvisTransportErrorCode {
  const value = String(raw ?? '');
  const known: JarvisTransportErrorCode[] = [
    'local_unavailable',
    'local_identity_mismatch',
    'local_build_mismatch',
    'local_timeout',
    'local_http_error',
    'local_transport_error',
    'local_request_too_large',
  ];
  return (known as string[]).includes(value) ? (value as JarvisTransportErrorCode) : 'local_transport_error';
}

async function withAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    throw new JarvisTransportError('cancelled', 'The local worker was cancelled before it started.');
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new JarvisTransportError('cancelled', 'The local worker was cancelled.'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      }
    );
  });
}

/**
 * The ONLY local runtime. It calls the dedicated read-only Rust command, which
 * verifies loopback + model identity + build, and never falls back.
 */
export function createLocalWorkerTransport(options: LocalWorkerTransportOptions): JarvisWorkerTransport {
  const expectedModel = options.expectedModel || DEFAULT_LOCAL_MODEL;

  return {
    kind: 'local',
    describe: () => ({ runtime: 'local', provider: 'local', model: expectedModel }),
    async preflight() {
      try {
        const result = await options.invoke('jarvis_local_worker_status');
        const verified = identityFrom(result?.identity);
        if (result?.ok === true && verified?.modelIdentityVerified === true) {
          return { ok: true, identity: verified };
        }
        if (result?.ok === true) {
          return {
            ok: false,
            errorCode: 'local_identity_mismatch',
            error: 'The local runtime answered without a verified model identity.',
            ...(verified ? { identity: verified } : {}),
          };
        }
        const identity = verified;
        return {
          ok: false,
          errorCode: codeFrom(result?.errorCode),
          error: String(result?.error ?? 'The configured local runtime is unavailable.'),
          ...(identity ? { identity } : {}),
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
        throw new JarvisTransportError('cancelled', 'The local worker was cancelled before it started.');
      }
      const startedAt = Date.now();
      const call = options.invoke('jarvis_local_worker_chat', {
        messages: [
          { role: 'system', content: request.system },
          { role: 'user', content: request.user },
        ],
        model: expectedModel,
        maxTokens: request.maxTokens,
        temperature: request.temperature ?? 0.1,
        timeoutMs: request.timeoutMs,
      });
      const raw = await withAbort(call, request.signal);
      if (raw?.ok !== true) {
        const identity = identityFrom(raw?.identity);
        throw new JarvisTransportError(
          codeFrom(raw?.errorCode),
          String(raw?.error ?? 'The local worker failed.'),
          identity
        );
      }
      const identity = identityFrom(raw?.identity);
      if (!identity || identity.modelIdentityVerified !== true) {
        throw new JarvisTransportError(
          'local_identity_mismatch',
          'The local worker answered without a verified model identity.',
          identity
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
