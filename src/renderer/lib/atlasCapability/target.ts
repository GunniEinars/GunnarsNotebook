/**
 * Capability target resolution — WHICH provider/model a verification is about.
 *
 * A result is only reusable for an identical target. That identity is
 * `provider | model | scope`, where the scope exists only for custom
 * OpenAI-compatible endpoints and is SANITISED (scheme + host + path; query,
 * fragment and userinfo dropped) so no credential can ever reach a record.
 */

import { MODELS } from '../models';
import { useAiSettingsStore } from '../../store/useAiSettingsStore';
import { createCloudServiceFor, type CloudProvider } from '../cloudProviderFactory';
import { capabilityTargetKey, type CapabilityTarget } from './types';

/** Bumped only by a release that changes the probe contract — see types.ts. */
export { CAPABILITY_SCHEMA_VERSION, CAPABILITY_TEST_VERSION } from './types';

/**
 * Strip everything a credential could hide in. An unparseable value yields no
 * scope at all — the raw string is never stored.
 */
export function sanitiseEndpointScope(url: string): string | undefined {
  const raw = String(url ?? '').trim();
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    const path = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.protocol}//${parsed.host}${path}`;
  } catch {
    return undefined;
  }
}

/** Build a target from an explicit (e.g. on-screen, unsaved) provider/model. */
export function capabilityTargetFor(input: {
  provider: CloudProvider;
  model: string;
  endpointUrl?: string;
}): CapabilityTarget {
  const model = String(input.model ?? '').trim();
  const scope = input.provider === 'openai-compatible' ? sanitiseEndpointScope(input.endpointUrl ?? '') : undefined;
  return {
    provider: input.provider,
    model,
    ...(scope ? { scope } : {}),
  };
}

/** The configured model id for a cloud provider, read from its own service. */
function configuredModelFor(provider: CloudProvider): string {
  if (provider === 'openai-compatible') {
    return String(useAiSettingsStore.getState().customEndpointModel ?? '').trim();
  }
  try {
    return String(createCloudServiceFor(provider).getModel() ?? '').trim();
  } catch {
    return '';
  }
}

/**
 * The target the SAVED configuration points at — what a guardrail or a status
 * line outside Settings must ask about. In explicit Local mode this is the
 * local text model, never a cloud provider.
 */
export function currentCapabilityTarget(): CapabilityTarget {
  const state = useAiSettingsStore.getState();
  if (state.aiProvider === 'ollama') {
    return { provider: 'local', model: MODELS.foreground };
  }
  const provider = state.cloudProvider;
  return capabilityTargetFor({
    provider,
    model: configuredModelFor(provider),
    endpointUrl: state.customEndpointUrl,
  });
}

/** Convenience for callers that only need the key. */
export function currentCapabilityTargetKey(): string {
  return capabilityTargetKey(currentCapabilityTarget());
}

export { capabilityTargetKey };
export type { CapabilityTarget };
