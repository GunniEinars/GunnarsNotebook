/**
 * Narrow live-acceptance seam for the Atlas compatibility runner (3.79.28).
 *
 * WHY THIS EXISTS
 *
 * A full compatibility run spends real provider requests across six dimensions.
 * A release gate sometimes needs to answer a much smaller question — does THIS
 * model, on THIS route, select `edit_artifact` and apply the two document edits
 * EXACTLY? — without running (or paying for) the other dimensions.
 *
 * The runner already exposes a narrow-proof seam (`only` + `onlyCaseIds`). This
 * module is the renderer-side half: a strictly validated configuration read from
 * `localStorage` (the same test-only pattern as `CAPABILITY_FIXED_REASONING_KEY`),
 * plus a service wrapper that makes the run's BUDGET and IDENTITY rules
 * enforceable and auditable.
 *
 * WHAT IS ENFORCED
 *
 *   • a hard cap on provider requests — a refused call never reaches the network;
 *   • a stop on a provider-reported model that does not match the target;
 *   • a stop on an authorization failure (401/403 / invalid key);
 *   • a content-free audit: per call, only the model ids the provider reported,
 *     the generation id, the advertised tool NAMES, the token limit and a code.
 *
 * WHAT IS NOT HERE
 *
 * No prompt, no reply body and no document text ever enters the audit, and this
 * module never changes authority: the runner's writes go through the same
 * in-memory probe world as before, and the app's real write gates are untouched.
 * Normal verification never sets the configuration, so this code is inert.
 */

import type { CloudChatOptions, CloudResponse, CloudService } from '../cloudProviderFactory';
import { capabilityProviderIdentity } from './runner';
import { CAPABILITY_DIMENSIONS, type CapabilityDimension } from './types';

/** The only localStorage key that activates a narrow acceptance run. */
export const CAPABILITY_NARROW_KEY = 'gn.capability.narrow';

/** The two document-edit cases this gate selects; nothing else is accepted here. */
export const NARROW_ARTIFACT_EDIT_CASE_IDS = ['edit-paragraph', 'edit-checklist'] as const;

/**
 * The documented per-request output bounds for the selected probes
 * (`artifactEditCases` and `REPAIR_VISIBLE_BUDGET`). The audit records the value
 * actually sent, so a future probe change shows up instead of being assumed.
 */
export const NARROW_EDIT_CASE_MAX_TOKENS = 768;
export const NARROW_REPAIR_MAX_TOKENS = 6000;

/** The hard provider-request ceiling for one narrow run. */
export const NARROW_MAX_PROVIDER_CALLS = 16;

/** Stable, content-free reason the run stopped. */
export type NarrowStopReason =
  | 'running'
  | 'completed'
  | 'budget_exhausted'
  | 'provider_model_mismatch'
  | 'authorization_failure'
  | 'aborted';

export interface CapabilityNarrowConfig {
  /** The dimensions to run; every other dimension is not_applicable. */
  only: CapabilityDimension[];
  /** The exact case ids to run within those dimensions. */
  onlyCaseIds: string[];
  /** Hard ceiling on provider requests (including the bounded structural repair). */
  maxProviderCalls: number;
}

/** One observed provider request. Content-free by construction. */
export interface CapabilityCallAudit {
  /** 1-based order within the run. */
  index: number;
  /** The task profile the request declared. */
  profile: string;
  /** The output bound the request carried. */
  maxTokens: number;
  /** The model id the request asked for. */
  requestedModel: string;
  /** Provider-advertised tool NAMES only (never schemas, args or content). */
  advertisedTools: string[];
  /** The provider's own reported model, when it stated one. */
  reportedModel?: string;
  /** The provider's own generation id, when it stated one. */
  generationId?: string;
  /** Confirmation of identity against the target model. */
  providerIdentity: 'verified' | 'unverified' | 'mismatch';
  ok: boolean;
  /** Stable failure code only — never a provider message. */
  errorCode?: 'AUTHORIZATION_FAILURE' | 'PROVIDER_ERROR';
  latencyMs: number;
}

export interface CapabilityNarrowAudit {
  targetKey: string;
  model: string;
  startedAt: number;
  finishedAt?: number;
  maxProviderCalls: number;
  calls: CapabilityCallAudit[];
  stopped: NarrowStopReason;
  /** Bounded, content-free detail (model ids or a count). */
  stopDetail?: string;
}

const CASE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

function isDimension(value: unknown): value is CapabilityDimension {
  return typeof value === 'string' && (CAPABILITY_DIMENSIONS as readonly string[]).includes(value);
}

/**
 * Parse and validate a narrow configuration. Anything malformed returns `null`
 * (normal verification), never a partially-applied budget or a widened scope.
 *
 * Deliberately conservative: this seam exists for one bounded gate; a typo must
 * not silently select a different case set or raise the request ceiling.
 */
export function parseCapabilityNarrowConfig(raw: string | null | undefined): CapabilityNarrowConfig | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  const obj = value as Record<string, unknown>;

  const onlyRaw = Array.isArray(obj.only) ? obj.only : null;
  const only = onlyRaw && onlyRaw.length > 0 && onlyRaw.every(isDimension) ? [...new Set(onlyRaw)] : [];
  if (only.length === 0) return null;

  const casesRaw = Array.isArray(obj.onlyCaseIds) ? obj.onlyCaseIds : null;
  if (!casesRaw || casesRaw.length === 0) return null;
  const onlyCaseIds = casesRaw.filter(
    (id): id is string => typeof id === 'string' && CASE_ID.test(id),
  );
  if (onlyCaseIds.length !== casesRaw.length || onlyCaseIds.length === 0) return null;

  const budgetRaw = obj.maxProviderCalls;
  if (budgetRaw !== undefined && (typeof budgetRaw !== 'number' || !Number.isInteger(budgetRaw))) {
    return null;
  }
  const maxProviderCalls =
    typeof budgetRaw === 'number' ? budgetRaw : NARROW_MAX_PROVIDER_CALLS;
  if (maxProviderCalls < 1 || maxProviderCalls > NARROW_MAX_PROVIDER_CALLS) return null;

  return {
    only: only as CapabilityDimension[],
    onlyCaseIds: [...new Set(onlyCaseIds)],
    maxProviderCalls,
  };
}

/** Read the narrow configuration. Never throws; absent/invalid means normal use. */
export function readCapabilityNarrowConfig(): CapabilityNarrowConfig | null {
  try {
    return typeof localStorage === 'undefined'
      ? null
      : parseCapabilityNarrowConfig(localStorage.getItem(CAPABILITY_NARROW_KEY));
  } catch {
    return null;
  }
}

export function createNarrowAudit(
  target: { provider: string; model: string; scope?: string },
  config: CapabilityNarrowConfig,
  now = Date.now(),
): CapabilityNarrowAudit {
  return {
    targetKey: [target.provider, target.model.trim(), target.scope ?? ''].join('|'),
    model: target.model,
    startedAt: now,
    maxProviderCalls: config.maxProviderCalls,
    calls: [],
    stopped: 'running',
  };
}

/** Publish the audit where the native harness can read it (content-free only). */
export function publishNarrowAudit(audit: CapabilityNarrowAudit): void {
  try {
    (window as unknown as { __gnCapabilityNarrowAudit?: CapabilityNarrowAudit }).__gnCapabilityNarrowAudit = audit;
  } catch {
    // A test/profile without a window simply has no audit sink.
  }
}

/** Finish the audit honestly: only the guard may claim a non-completed stop. */
export function finalizeNarrowAudit(
  audit: CapabilityNarrowAudit,
  completed: boolean,
  now = Date.now(),
): CapabilityNarrowAudit {
  audit.finishedAt = now;
  if (audit.stopped === 'running') audit.stopped = completed ? 'completed' : 'aborted';
  publishNarrowAudit(audit);
  return audit;
}

/** Stable classification of a thrown provider failure. Never stores the message. */
export function classifyNarrowFailure(message: string): 'AUTHORIZATION_FAILURE' | 'PROVIDER_ERROR' {
  const text = String(message ?? '').toLowerCase();
  if (
    /(^|\D)(401|403)(\D|$)/.test(text) ||
    /unauthor|authentication|invalid[^.]{0,24}(api[_ ]?key|token|credential)|incorrect[^.]{0,16}api[_ ]?key/.test(text)
  ) {
    return 'AUTHORIZATION_FAILURE';
  }
  return 'PROVIDER_ERROR';
}

function toolNames(tools: unknown): string[] {
  if (!Array.isArray(tools)) return [];
  const names: string[] = [];
  for (const tool of tools) {
    const name = (tool as { function?: { name?: unknown } } | null)?.function?.name;
    if (typeof name === 'string' && name.trim()) names.push(name.trim());
  }
  return names;
}

function abortError(): Error {
  const error = new Error('narrow acceptance run aborted');
  error.name = 'AbortError';
  return error;
}

export interface NarrowGuardOptions {
  targetModel: string;
  config: CapabilityNarrowConfig;
  controller: AbortController;
  audit: CapabilityNarrowAudit;
  now?: () => number;
}

/**
 * Wrap the service so every request is counted, identity-checked and bounded.
 *
 * The wrapper never edits a request or a response: it observes, and when a stop
 * condition is reached it aborts the run's own controller. The runner treats the
 * abort as an aborted run and stores nothing.
 */
export function createNarrowGuardedService(
  service: CloudService,
  options: NarrowGuardOptions,
): CloudService {
  const { targetModel, config, controller, audit } = options;
  const now = options.now ?? Date.now;

  const begin = (requestOptions?: CloudChatOptions): CapabilityCallAudit => {
    if (controller.signal.aborted) throw abortError();
    if (audit.calls.length >= config.maxProviderCalls) {
      audit.stopped = 'budget_exhausted';
      audit.stopDetail = `${audit.calls.length}/${config.maxProviderCalls}`;
      controller.abort();
      throw abortError();
    }
    const entry: CapabilityCallAudit = {
      index: audit.calls.length + 1,
      profile: String((requestOptions as { taskProfile?: unknown })?.taskProfile ?? 'none'),
      maxTokens: Number(requestOptions?.maxTokens ?? 0),
      requestedModel: String(requestOptions?.model ?? service.getModel?.() ?? ''),
      advertisedTools: toolNames(requestOptions?.tools),
      providerIdentity: 'unverified',
      ok: false,
      latencyMs: 0,
    };
    audit.calls.push(entry);
    return entry;
  };

  const observe = (
    entry: CapabilityCallAudit,
    started: number,
    reportedModel: string | undefined,
    generationId: string | undefined,
  ): void => {
    entry.latencyMs = Math.max(0, now() - started);
    entry.ok = true;
    if (reportedModel && reportedModel.trim()) entry.reportedModel = reportedModel.trim();
    if (generationId && generationId.trim()) entry.generationId = generationId.trim();
    entry.providerIdentity = capabilityProviderIdentity(targetModel, entry.reportedModel);
    if (entry.providerIdentity === 'mismatch') {
      // The case that received this completion still records the mismatch; the
      // next leg/case is refused because the controller is now aborted.
      audit.stopped = 'provider_model_mismatch';
      audit.stopDetail = `${entry.reportedModel ?? ''} != ${targetModel}`;
      controller.abort();
    }
  };

  const fail = (entry: CapabilityCallAudit, started: number, error: unknown): void => {
    entry.latencyMs = Math.max(0, now() - started);
    entry.ok = false;
    entry.errorCode = classifyNarrowFailure(error instanceof Error ? error.message : String(error));
    if (entry.errorCode === 'AUTHORIZATION_FAILURE') {
      audit.stopped = 'authorization_failure';
      audit.stopDetail = 'provider rejected the credential';
      controller.abort();
    }
  };

  return {
    isConfigured: () => service.isConfigured(),
    getModel: () => service.getModel(),
    setApiKey: (key: string) => service.setApiKey(key),
    setModel: (model: string) => service.setModel(model),
    getProviderName: () => service.getProviderName(),
    ping: () => service.ping(),

    async chat(prompt: string, systemPrompt?: string, requestOptions?: CloudChatOptions): Promise<CloudResponse> {
      const entry = begin(requestOptions);
      const started = now();
      try {
        const response = await service.chat(prompt, systemPrompt, requestOptions);
        observe(entry, started, response?.reportedModel, response?.generationId);
        return response;
      } catch (error) {
        fail(entry, started, error);
        throw error;
      }
    },

    async *streamChat(
      messages,
      requestOptions?: CloudChatOptions,
    ): AsyncGenerator<string, void, unknown> {
      const entry = begin(requestOptions);
      const started = now();
      let reportedModel: string | undefined;
      let generationId: string | undefined;
      try {
        for await (const chunk of service.streamChat(messages, {
          ...requestOptions,
          onProviderMetadata: (metadata) => {
            if (metadata?.model && metadata.model.trim()) reportedModel = metadata.model.trim();
            if (metadata?.generationId && metadata.generationId.trim()) {
              generationId = metadata.generationId.trim();
            }
            requestOptions?.onProviderMetadata?.(metadata);
          },
        })) {
          yield chunk;
        }
        observe(entry, started, reportedModel, generationId);
      } catch (error) {
        fail(entry, started, error);
        throw error;
      }
    },
  };
}
