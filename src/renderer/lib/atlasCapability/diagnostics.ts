/**
 * Capability-runner tool-call diagnostics — the raw synthetic arguments of a
 * FAILED tool/read case.
 *
 * WHY THIS EXISTS
 * The v3.79.23 exploratory returned `tool_use = invalid_arguments`, and the
 * runner could not say WHY: the exact project reference the model emitted was
 * not retained, so a production-valid project NAME (which production resolves)
 * and a genuinely invalid reference were indistinguishable. This retains the
 * decisive bytes so the next finding is adjudicable from evidence.
 *
 * SAFETY / SCOPE (the same contract as `artifacts/createDiagnostic.ts`)
 *   • OFF BY DEFAULT. Nothing is captured unless `globalThis.__GN_ARTIFACT_DIAG__`
 *     is `true` — the ONE isolated certification/test gate the artifact create
 *     and edit trails already share. Ordinary production retains NO tool content.
 *   • IN MEMORY ONLY, bounded ring. Never written to disk or the database.
 *   • FIXTURE DATA ONLY. Enabled only by a qualification harness, whose probe
 *     world is synthetic; the retained argument VALUES are probe fixtures.
 *   • The PERSISTED `CapabilityCaseDiagnostic` stays CONTENT-FREE: it carries
 *     only tool names, codes and counts. This ring is the only place raw
 *     arguments live, and only under the gate.
 */

export interface FailedToolCallRecord {
  /** The capability case that failed (e.g. `tool-use-1`, `read-rfis`). */
  caseId: string;
  /** The dimension the case belongs to. */
  dimension: string;
  /** The parsed tool name, when a call was read. */
  tool?: string;
  /** The provider-native tool-call id, when the native channel dispatched. */
  toolCallId?: string;
  /** The EXACT model-supplied arguments (synthetic probe world only). */
  rawArgs?: unknown;
  /** The project reference the call carried, verbatim, when it was a string. */
  projectRef?: string;
  /** How that reference resolved against the probe's synthetic project list. */
  resolution?: 'resolved' | 'ambiguous' | 'not_found' | 'not_string';
  /** The project id the reference resolved to, when it resolved. */
  resolvedProjectId?: string | null;
  /** Why the case was rejected (a stable reason token, never model text). */
  rejectionReason?: string;
  /** When the record was made. */
  at: number;
}

const MAX_RECORDS = 40;
/** Per-record payload clamp, so one runaway argument set cannot exhaust memory. */
const MAX_FIELD_CHARS = 64_000;

const records: FailedToolCallRecord[] = [];

function enabled(): boolean {
  try {
    return (globalThis as any).__GN_ARTIFACT_DIAG__ === true;
  } catch {
    return false;
  }
}

/** Deep, bounded clone — keeps the record independent of anything mutated later. */
function boundedClone(value: unknown): unknown {
  try {
    const json = JSON.stringify(value);
    if (json === undefined) return value;
    if (json.length > MAX_FIELD_CHARS) return json.slice(0, MAX_FIELD_CHARS) + '…[truncated]';
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}

/**
 * Retain a failed tool/read call. No-op unless the isolated gate is on, so every
 * call site is free in ordinary production.
 */
export function recordFailedToolCall(record: FailedToolCallRecord): void {
  if (!enabled()) return;
  records.push({ ...record, rawArgs: boundedClone(record.rawArgs) });
  if (records.length > MAX_RECORDS) records.splice(0, records.length - MAX_RECORDS);
}

/** The ring, oldest first — the qualification harness's read path. */
export function failedToolCallRecords(): FailedToolCallRecord[] {
  return records.map((r) => ({ ...r, rawArgs: boundedClone(r.rawArgs) }));
}

export function clearFailedToolCallRecords(): void {
  records.length = 0;
}

declare global {
  // eslint-disable-next-line no-var
  var __gnCapabilityDiag:
    | { version: number; enabled: () => boolean; records: () => FailedToolCallRecord[] }
    | undefined;
}

/** Expose the ring read-only for the native harness. A getter, never the array. */
export function installCapabilityDiagnostics(): void {
  try {
    (globalThis as any).__gnCapabilityDiag = {
      version: 1,
      enabled,
      records: failedToolCallRecords,
    };
  } catch {
    // A page that refuses the global loses the harness read path, not the app.
  }
}
