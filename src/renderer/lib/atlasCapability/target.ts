/**
 * Capability target resolution — WHICH provider/model a verification is about.
 *
 * A result is only reusable for an identical target. That identity is
 * `provider | model | scope`, where the scope exists only for custom
 * OpenAI-compatible endpoints and is SANITISED (scheme + host + path; query,
 * fragment and userinfo dropped) so no credential can ever reach a record.
 */

import type { CloudProvider } from '../cloudProviderFactory';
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

/**
 * Deliberately NOT provided: a "target the SAVED configuration points at".
 *
 * The first cut exported `currentCapabilityTarget()` /
 * `currentCapabilityTargetKey()` for "a guardrail or a status line outside
 * Settings". No such surface exists, nothing called them, and a reader would
 * reasonably assume capability was being consulted somewhere it is not. The card
 * verifies and reads the ON-SCREEN identity, which is the rule the contract sets
 * (§7, the same rule Test Model follows). Add these back with the surface that
 * needs them, not before.
 */

export { capabilityTargetKey };
export type { CapabilityTarget };
