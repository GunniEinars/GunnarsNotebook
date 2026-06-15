/**
 * TTF Adaptive Floor — Exponential Moving Average tracker
 *
 * Tracks actual first-token-time (TTF) measurements across sessions using
 * localStorage and computes a calibrated floor for the TTF timeout.
 *
 * Design principles:
 * - Can only LOWER the floor relative to the hardcoded default (never raises it)
 * - Inactive until MIN_SAMPLES real measurements are collected
 * - Rejects implausible measurements (< 500ms or > 10 minutes)
 * - SAFETY_MULTIPLIER = 2.0 — floor is always 2x the rolling average
 * - localStorage failure is silently ignored (non-critical)
 *
 * Integration:
 *   - recordTtfMeasurement(ms) — call after first token received (local requests only)
 *   - getAdaptiveFloor() — call in getLocalPolicy() to replace hardcoded 240_000
 */

import { MODELS } from './models';

// Lazy-initialized so the circular models ↔ ttfEma ESM dep resolves before first access.
// MODELS is fully defined by the time any exported function is first called at runtime.
let _storageKey: string | null = null;
function getStorageKey(): string {
  if (_storageKey) return _storageKey;
  try {
    const tag = MODELS.foreground.replace(/[^a-z0-9]/gi, '').slice(0, 12);
    _storageKey = `gunnars_ttf_ema_v2_${tag}`;
  } catch {
    _storageKey = 'gunnars_ttf_ema_v2';
  }
  return _storageKey;
}

/** EMA weight: 0.15 = stable, slow-adapting. New sample counts 15% of the new value. */
const ALPHA = 0.15;

/** Minimum real-world samples before activating the adaptive floor. */
const MIN_SAMPLES = 10;

/** Safety multiplier: adaptive floor = EMA * 2.0 (generous margin above average). */
const SAFETY_MULTIPLIER = 2.0;

/**
 * Hard minimum floor — never go below 20 seconds regardless of measurements.
 *
 * WHY 20s: qwen3:4b-instruct-2507-q4_K_M on CPU = ~5-10s cold load + KV cache alloc
 * + prefill. Observed warm TTF: 0.7-6s. Worst-case cold first request: ~15s.
 * 20s gives safe margin above the observed worst-case first-request time.
 * Matches the static MODELS.TTF.floorMs value used as the canonical reference.
 */
const MIN_FLOOR_MS = 20_000;

/** Conservative initial default until 10 real measurements are collected. */
const MAX_FLOOR_MS = 45_000;

interface EmaState {
  ema: number;
  sampleCount: number;
  lastUpdate: number;
}

function loadState(): EmaState | null {
  try {
    const raw = localStorage.getItem(getStorageKey());
    if (!raw) return null;
    return JSON.parse(raw) as EmaState;
  } catch {
    return null;
  }
}

function saveState(state: EmaState): void {
  try {
    localStorage.setItem(getStorageKey(), JSON.stringify(state));
  } catch {
    // localStorage unavailable — non-critical
  }
}

/**
 * Record an actual TTF measurement from a completed local request.
 *
 * Only call this when:
 * - A real first token was received (not a TTF timeout / __TTF_EXCEEDED__)
 * - The request was served locally (not cloud fallback)
 * - measuredMs is the wall-clock time from request start to first token
 */
export function recordTtfMeasurement(measuredMs: number): void {
  // Reject implausible values — protects against clock skew or measurement errors
  if (measuredMs < 500 || measuredMs > 600_000) return;

  const state = loadState();
  const newEma = state ? ALPHA * measuredMs + (1 - ALPHA) * state.ema : measuredMs; // First sample: seed EMA with the measurement itself

  saveState({
    ema: newEma,
    sampleCount: (state?.sampleCount ?? 0) + 1,
    lastUpdate: Date.now(),
  });
}

/**
 * Get the adaptive TTF floor based on EMA of recent real measurements.
 *
 * Returns MAX_FLOOR_MS (120s) until MIN_SAMPLES (10) measurements are collected.
 * After that, returns clamp(EMA * 2.0, 90s, 120s).
 *
 * Always safe to call — returns hardcoded default on any error.
 */
export function getAdaptiveFloor(): number {
  try {
    const state = loadState();
    if (!state || state.sampleCount < MIN_SAMPLES) {
      return MAX_FLOOR_MS; // Not enough data — use safe conservative default
    }

    const adaptiveFloor = Math.round(state.ema * SAFETY_MULTIPLIER);
    const clamped = Math.max(MIN_FLOOR_MS, Math.min(adaptiveFloor, MAX_FLOOR_MS));

    console.debug(
      `[TtfEma] n=${state.sampleCount} ema=${Math.round(state.ema / 1000)}s floor=${Math.round(clamped / 1000)}s`
    );

    return clamped;
  } catch {
    return MAX_FLOOR_MS;
  }
}

/**
 * Get current EMA state for diagnostics (Settings → Logs).
 */
export function getTtfEmaStats(): {
  ema: number;
  sampleCount: number;
  adaptiveFloor: number;
} | null {
  try {
    const state = loadState();
    if (!state) return null;
    return {
      ema: state.ema,
      sampleCount: state.sampleCount,
      adaptiveFloor: getAdaptiveFloor(),
    };
  } catch {
    return null;
  }
}
