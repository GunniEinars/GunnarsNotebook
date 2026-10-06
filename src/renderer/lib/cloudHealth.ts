/**
 * Cloud provider health — credential-scoped, and updated by real requests.
 *
 * The header status chip used to read a single module-global test cache
 * (`_cloudTestCache` in `cloudProviderFactory.ts`) that was keyed on NOTHING: a
 * success recorded while testing provider A made provider B's dot show
 * "Responding" for up to five minutes, and a real 401/403 on an actual turn
 * never touched the cache at all. So the chip could honestly show
 * "Cloud AI: Responding (gemini)" while every real Gemini call was being
 * rejected.
 *
 * This module is the single source of truth for "what did the provider last do
 * for us", scoped BY PROVIDER, and written by the transport chokepoints
 * (`trackAiPerformance` for chat, `recordStreamPerformance` for streams) as well
 * as by the explicit Settings probe. A rejected credential stays rejected until
 * a real request succeeds or a newly saved credential is installed.
 *
 * It stores NO secret material: a provider name, a code, a timestamp and a
 * human-readable cause. The credential itself never enters this module.
 */

import { classifyCloudFailure, type CloudFailureCode } from './cloudErrors';

export type CloudHealthState = 'ok' | 'unhealthy' | 'unknown';

export interface ProviderHealth {
  state: CloudHealthState;
  code: CloudFailureCode;
  at: number;
  /** Human-readable cause for the status row/tooltip; never a secret. */
  detail?: string;
}

const UNKNOWN: ProviderHealth = { state: 'unknown', code: 'UNKNOWN', at: 0 };

/** provider name → last recorded health. */
const HEALTH = new Map<string, ProviderHealth>();

/**
 * Strip anything key-shaped from a stored detail. The classified `reason` is
 * generic for the codes the chip branches on, but an UNKNOWN failure echoes the
 * provider's own message — which a provider may have populated with the key it
 * rejected. Health state must never become a second home for a secret.
 */
function redactDetail(detail: string | undefined): string | undefined {
  if (!detail) return detail;
  return detail
    .replace(/AIza[0-9A-Za-z_-]{8,}/g, 'AIza…')
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-…')
    .replace(/Bearer\s+\S+/gi, 'Bearer …');
}

/** Record a classified outcome for one provider. */
export function recordProviderHealth(
  provider: string,
  code: CloudFailureCode,
  detail?: string,
  at: number = Date.now(),
): ProviderHealth {
  const state: CloudHealthState = code === 'OK' ? 'ok' : 'unhealthy';
  const health: ProviderHealth = { state, code, at, detail: redactDetail(detail) };
  HEALTH.set(provider, health);
  return health;
}

/** A real request (or probe) succeeded for this provider — clears a rejection. */
export function recordProviderSuccess(provider: string, at: number = Date.now()): ProviderHealth {
  return recordProviderHealth(provider, 'OK', undefined, at);
}

/**
 * A real request failed. In `recordStreamPerformance`/`trackAiPerformance` this
 * is the ONLY place a provider failure is classified for the status chip, so a
 * 401/403 on an ordinary turn flips the chip immediately.
 */
export function recordProviderFailure(
  provider: string,
  err: unknown,
  model?: string,
  at: number = Date.now(),
): ProviderHealth {
  const classified = classifyCloudFailure(err, model);
  return recordProviderHealth(provider, classified.code, classified.reason, at);
}

/**
 * A newly saved/installed credential supersedes any prior verdict for the
 * provider: the old rejection must not linger against the new key. The next
 * real request decides the new state.
 */
export function clearProviderHealth(provider: string): void {
  HEALTH.delete(provider);
}

export function getProviderHealth(provider: string): ProviderHealth {
  return HEALTH.get(provider) ?? UNKNOWN;
}

/** Test seam: clear every provider's recorded health. */
export function resetCloudHealthForTest(): void {
  HEALTH.clear();
}
