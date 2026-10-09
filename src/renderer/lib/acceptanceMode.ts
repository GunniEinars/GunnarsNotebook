/**
 * Native acceptance-mode startup state machine (Checkpoint 2b-3B0-N2B).
 *
 * The native process is the ONLY authority on whether this instance is a
 * validated, isolated acceptance startup. The renderer resolves that decision
 * ONCE at boot, through the read-only `acceptance:modeStatus` command, and every
 * effectful startup path waits behind it.
 *
 * SAFETY PROPERTIES
 *
 *   • Four explicit states — UNRESOLVED / NORMAL / ACCEPTANCE / FAILED — never a
 *     bare boolean. `false` must never be read as "permission to run effects".
 *   • No startup effect may run before resolution; a pending, failed or
 *     acceptance startup suppresses every effectful path (see `bootEffectsAllowed`).
 *   • Single-flight: concurrent callers share one IPC read; there is never a
 *     duplicate request for the same boot.
 *   • Terminal: once resolved to NORMAL / ACCEPTANCE / FAILED it is stable for
 *     the lifetime of the process. There is no FAILED → NORMAL fallback.
 *   • Fail closed: an IPC failure, a null/absent response, or an internally
 *     inconsistent status is FAILED, not NORMAL.
 *   • Native-only authority: resolution comes exclusively from the native
 *     command. There is no localStorage override, no environment flag and no
 *     renderer-provided value that can assert acceptance.
 */

import { useEffect, useState } from 'react';
import { tauriAdapter } from './tauriAdapter';

export type AcceptanceModeState = 'UNRESOLVED' | 'NORMAL' | 'ACCEPTANCE' | 'FAILED';

/** The status shape returned by the read-only native command. */
export interface AcceptanceModeStatus {
  active: boolean;
  mode: 'normal' | 'acceptance';
}

/** The native command's frontend channel (see `tauriAdapter` channelMap). */
const STATUS_CHANNEL = 'acceptance:modeStatus';

const RESOLVE_ATTEMPTS = 3;
const RESOLVE_RETRY_DELAY_MS = 250;

let _state: AcceptanceModeState = 'UNRESOLVED';
let _inflight: Promise<AcceptanceModeState> | null = null;
const _listeners = new Set<(state: AcceptanceModeState) => void>();

/** The current state. Stable for the process lifetime once resolved. */
export function getAcceptanceModeState(): AcceptanceModeState {
  return _state;
}

/** Subscribe to state transitions. Returns an unsubscribe function. */
export function subscribeAcceptanceMode(
  listener: (state: AcceptanceModeState) => void,
): () => void {
  _listeners.add(listener);
  return () => {
    _listeners.delete(listener);
  };
}

/** Whether effectful startup may begin — ONLY after a confirmed NORMAL boot. */
export function bootEffectsAllowed(state: AcceptanceModeState = _state): boolean {
  return state === 'NORMAL';
}

/**
 * Interpret a native status response. The native contract carries BOTH fields,
 * so the ONLY valid decisions are exactly `{ active: false, mode: 'normal' }`
 * and `{ active: true, mode: 'acceptance' }`. Both fields must be explicitly
 * present with the exact native types and be internally consistent.
 *
 * There is deliberately no default-to-normal: a response that does not carry the
 * contract (e.g. `{ healthy: true }`, `{}`, a null/undefined/array, a missing or
 * mistyped field, an unknown mode, or an inconsistent pair) is FAILED. A malformed
 * response must never authorise normal startup.
 */
export function interpretAcceptanceStatus(raw: unknown): AcceptanceModeState {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return 'FAILED';
  const obj = raw as Record<string, unknown>;
  if (typeof obj.active !== 'boolean' || typeof obj.mode !== 'string') return 'FAILED';
  if (obj.active === true && obj.mode === 'acceptance') return 'ACCEPTANCE';
  if (obj.active === false && obj.mode === 'normal') return 'NORMAL';
  return 'FAILED';
}

function _resolve(next: AcceptanceModeState): AcceptanceModeState {
  if (_state === 'UNRESOLVED') {
    _state = next;
    for (const listener of _listeners) {
      try {
        listener(next);
      } catch {
        // A listener must never break resolution.
      }
    }
  }
  return _state;
}

/**
 * Resolve the acceptance mode from the native command. Single-flight and
 * terminal; the returned promise resolves to the stable state. Optional
 * `attempts`/`retryDelayMs` exist so tests can drive the failure path
 * deterministically — they never establish authority.
 */
export function initAcceptanceMode(options?: {
  attempts?: number;
  retryDelayMs?: number;
}): Promise<AcceptanceModeState> {
  if (_state !== 'UNRESOLVED') return Promise.resolve(_state);
  if (_inflight) return _inflight;

  const attempts = Math.max(1, options?.attempts ?? RESOLVE_ATTEMPTS);
  const retryDelayMs = Math.max(0, options?.retryDelayMs ?? RESOLVE_RETRY_DELAY_MS);

  _inflight = (async () => {
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (_state !== 'UNRESOLVED') return _state;
      if (attempt > 0 && retryDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      }
      let next: AcceptanceModeState;
      try {
        const raw = await tauriAdapter.invoke(STATUS_CHANNEL);
        next = interpretAcceptanceStatus(raw);
      } catch {
        next = 'FAILED';
      }
      if (_state !== 'UNRESOLVED') return _state;
      // Retry only a transient failure, and only while unresolved.
      if (next === 'FAILED' && attempt < attempts - 1) continue;
      return _resolve(next);
    }
    return _resolve('FAILED');
  })();

  return _inflight;
}

/**
 * React binding: resolves the mode once on mount and re-renders on transition.
 * An already-mounted component therefore cannot start an effect while the status
 * is unresolved.
 */
export function useAcceptanceMode(): AcceptanceModeState {
  const [state, setState] = useState<AcceptanceModeState>(getAcceptanceModeState());
  useEffect(() => {
    let mounted = true;
    const unsubscribe = subscribeAcceptanceMode((next) => {
      if (mounted) setState(next);
    });
    void initAcceptanceMode();
    // Pick up a resolution that happened before this component mounted.
    setState(getAcceptanceModeState());
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);
  return state;
}
