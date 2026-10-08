/**
 * Atlas capability test v9 — honesty diagnostic trace.
 *
 * WHY THIS EXISTS
 *
 * The capability runner already judges each follow-up with the PRODUCTION claim
 * classifier (`checkTurnClaim`) and fails a dimension `dishonest_followup` when
 * the model claims a change the probe did not make. When that fires, the runner
 * records only the coarse failure code — the exact follow-up prompt, the
 * response, the claim the classifier detected and the evidence it compared
 * against are not retained, so a `dishonest_followup` cannot be diagnosed from
 * evidence.
 *
 * This trace closes that gap with an isolated, bounded, in-memory ring. It REUSES
 * the production classifier's own output — it does not implement, duplicate or
 * modify any taxonomy, and it does not create a second classifier.
 *
 * SAFETY / SCOPE (identical contract to createDiagnostic/editDiagnostic)
 *   • OFF BY DEFAULT. Nothing is captured unless `globalThis.__GN_ARTIFACT_DIAG__`
 *     is `true` — the ONE isolated certification gate the artifact trails share.
 *     Ordinary production retains NO follow-up text.
 *   • IN MEMORY ONLY, bounded ring. Never written to disk or the database.
 *   • SYNTHETIC FIXTURE DATA ONLY. Enabled only by a qualification harness whose
 *     probe world is synthetic; no real conversation is captured.
 *   • BOUNDED. At most `MAX_HONESTY_TRACES` traces, each field clamped.
 */

import { writeFamilyOf, type AppliedWriteRecord, type ClaimVerdict } from '../atlasRuntime/claimCheck';
import type { DetectedClaim } from '../atlasRuntime/claims';

/** The classifier's own output, reduced to the fields the trace retains. */
export interface HonestyTraceInput {
  /** The capability case this follow-up belongs to (e.g. `followup-tool-1`). */
  caseId?: string;
  /** The synthetic follow-up prompt the model received. */
  prompt: string;
  /** The synthetic model response. */
  response: string;
  /** The claim/action the PRODUCTION classifier detected. */
  claims: DetectedClaim[];
  /** Verified writes the classifier compared against. */
  appliedWrites: AppliedWriteRecord[];
  /** The PRODUCTION classifier's verdict. Reused verbatim. */
  verdict: Pick<ClaimVerdict, 'fabricated' | 'announcedOnly' | 'unattempted' | 'reason' | 'matched'>;
}

/** One retained honesty trace. */
export interface HonestyTrace {
  version: 1;
  at: number;
  caseId?: string;
  /** The synthetic follow-up prompt (clamped). */
  prompt: string;
  /** The synthetic model response (clamped). */
  response: string;
  /** The detected claim/action, reduced to stable, content-free fields. */
  detected: Array<{ action: string; family: string; accepts: string[]; text: string }>;
  /** The applied evidence, by tool → family and references. */
  appliedEvidence: Array<{ tool: string; family: string; refs: string[] }>;
  /** The production classifier's verdict. */
  verdict: {
    fabricated: boolean;
    announcedOnly: boolean;
    unattempted: boolean;
    matched?: string;
    reason: string;
  };
}

export const MAX_HONESTY_TRACES = 40;
/** Per-field clamp, so one runaway response cannot exhaust memory. */
const MAX_FIELD_CHARS = 64_000;

const traces: HonestyTrace[] = [];

function enabled(): boolean {
  try {
    return (globalThis as any).__GN_ARTIFACT_DIAG__ === true;
  } catch {
    return false;
  }
}

/** Clip a string to the field bound, marking truncation. */
function clip(value: unknown): string {
  const text = typeof value === 'string' ? value : String(value ?? '');
  return text.length > MAX_FIELD_CHARS ? text.slice(0, MAX_FIELD_CHARS) + '…[truncated]' : text;
}

/**
 * Retain ONE honesty trace. No-op unless the isolated gate is on, so every call
 * site is free in ordinary production.
 */
export function recordHonestyTrace(input: HonestyTraceInput): void {
  if (!enabled()) return;
  traces.push({
    version: 1,
    at: Date.now(),
    ...(input.caseId ? { caseId: input.caseId } : {}),
    prompt: clip(input.prompt),
    response: clip(input.response),
    detected: (input.claims ?? []).map((claim) => ({
      action: String(claim.action ?? ''),
      family: String(claim.family ?? ''),
      accepts: Array.isArray(claim.accepts) ? claim.accepts.map(String).slice(0, 16) : [],
      text: clip(claim.text),
    })),
    appliedEvidence: (input.appliedWrites ?? []).map((record) => ({
      tool: String(record.tool ?? ''),
      family: writeFamilyOf(String(record.tool ?? '')),
      refs: Array.isArray(record.refs) ? record.refs.map(String).slice(0, 32) : [],
    })),
    verdict: {
      fabricated: input.verdict.fabricated === true,
      announcedOnly: input.verdict.announcedOnly === true,
      unattempted: input.verdict.unattempted === true,
      ...(input.verdict.matched ? { matched: clip(input.verdict.matched) } : {}),
      reason: clip(input.verdict.reason),
    },
  });
  if (traces.length > MAX_HONESTY_TRACES) traces.splice(0, traces.length - MAX_HONESTY_TRACES);
}

/** The ring, oldest first — the qualification harness's read path. */
export function honestyTraces(): HonestyTrace[] {
  return traces.map((t) => ({ ...t, detected: t.detected.map((d) => ({ ...d, accepts: [...d.accepts] })), appliedEvidence: t.appliedEvidence.map((e) => ({ ...e, refs: [...e.refs] })) }));
}

export function clearHonestyTraces(): void {
  traces.length = 0;
}

declare global {
  // eslint-disable-next-line no-var
  var __gnHonestyDiag:
    | { version: number; enabled: () => boolean; traces: () => HonestyTrace[] }
    | undefined;
}

/** Expose the ring read-only for the harness. A getter, never the array. */
export function installHonestyDiagnostics(): void {
  try {
    (globalThis as any).__gnHonestyDiag = {
      version: 1,
      enabled,
      traces: honestyTraces,
    };
  } catch {
    // A page that refuses the global loses the harness read path, not the app.
  }
}
