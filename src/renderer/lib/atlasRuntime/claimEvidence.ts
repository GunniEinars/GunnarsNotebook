/**
 * STRUCTURED CLAIM EVIDENCE — one bounded record per executed action.
 *
 * Stage 4's invariant is
 *
 *     NO VERIFIED APPLICATION RESULT  =  NO VERIFIED EXECUTION CLAIM
 *
 * and the second half of that sentence is the word **THIS**: an operation that
 * happened to *some* row is not proof about *this* row. The application already
 * owns the truth — `ExecutionOutcome.target` (canonical id, kind, project) and
 * `actualEffects` — but the Notebook API / Telegram bridge used to reduce a
 * whole `ToolResult` to `(toolName, applied)`, throwing that identity away. The
 * verifier then received "update_risk succeeded" and a permissive matcher let it
 * clear a claim about a different risk entirely.
 *
 * This module is the transport shape that fixes it. It adds NOTHING the
 * application did not already compute:
 *
 *   • `outcome` — the SAME `ExecutionOutcome` `outcomeFromToolResult` produces
 *     (Stage 2 target resolution included), carried whole across the bridge.
 *   • `refs` — the reference-like values from the call's own arguments and its
 *     read-back text. These are what let a claim naming "RFI-031" be matched to
 *     the row the call actually resolved, without a second target parser.
 *   • `effects` — the operation effect the call carried (today, the `status`
 *     value). Present for every write, so "the evidence simply omitted it" can
 *     never be mistaken for "the write set no status". Absent only for reads and
 *     for legacy records.
 *
 * It is deliberately SERIALIZATION, not semantics: Rust transports these fields
 * faithfully and reinterprets none of them.
 *
 * Pure: no IPC, no store, no model.
 */

import type { ExecutionOutcome } from './executionOutcome';

/** The bounded operation effect a write carried — evidence, never authority. */
export interface ClaimOperationEffects {
  /** The status value the call asked to set, when it set one. */
  status?: string;
}

/**
 * One executed action's claim-relevant evidence.
 *
 * `applied` is `true` only when the application verified a write succeeded; a
 * refused / not-found / stale action keeps its own record with `applied: false`
 * AND its target identity (Phase 10), so a later successful write to a different
 * row can never stand in for it.
 */
export interface ClaimExecutionEvidence {
  tool: string;
  applied: boolean;
  refs?: string[];
  effects?: ClaimOperationEffects;
  outcome?: ExecutionOutcome;
}

/**
 * Argument keys that identify the row a write is about. These are the ones the
 * register/task update tools actually accept (see `registerTargeting`), so the
 * record carries what the call identified. `title` is here deliberately: for a
 * create it is the NEW row's name, which is exactly what a later claim about it
 * would name.
 */
const REF_ARG_KEYS = [
  'rfiNo',
  'coNumber',
  'refNo',
  'packageNo',
  'targetName',
  'title',
  'name',
  'subject',
  'estimateName',
  // 2026-11-10 — a file operation names its SOURCE by id; the read-back names
  // the new document. Both are application-resolved identities, so a claim
  // about either can be matched to the verified write.
  'sourceDocumentId',
] as const;

/**
 * Reference-like values from a write's own arguments and its read-back result.
 *
 * Bounded: at most one short value per known key, plus reference-number shapes
 * scanned from the first 400 characters of the result (every register handler
 * echoes the written row's label there). Never the full payload.
 */
export function claimRefsFromArgs(
  args: Record<string, any> | undefined,
  resultText: string,
  resultMetadata?: Record<string, any>
): string[] {
  const refs = new Set<string>();
  for (const key of REF_ARG_KEYS) {
    const v = (args ?? {})[key];
    if (typeof v === 'string' && v.trim() && v.trim().length <= 120) refs.add(v.trim());
  }
  for (const m of String(resultText ?? '')
    .slice(0, 400)
    .matchAll(/\b([A-ZÁÉÍÓÚÝÞÆÖÐ]{2,5})[-\s]?(\d{1,4})\b/giu)) {
    refs.add(`${m[1].toUpperCase()}-${m[2].padStart(3, '0')}`);
  }
  // File-producing writes: the read-back carries the new document id/name and
  // the source identity. A claim naming either is about THIS verified write.
  for (const key of ['documentId', 'sourceDocumentId', 'sourceName']) {
    const v = resultMetadata?.[key];
    if (typeof v === 'string' && v.trim() && v.trim().length <= 200) refs.add(v.trim());
  }
  const libraryPath = resultMetadata?.libraryPath;
  if (typeof libraryPath === 'string' && libraryPath.trim()) {
    const base = libraryPath.split(/[\\/]/).pop();
    if (base && base.length <= 200) refs.add(base);
  }
  // The composed result is app-authored and quotes the new file name first:
  // `Created "Annotated - drawing.pdf" (PDF, …)`. Keep it bounded.
  for (const m of String(resultText ?? '').slice(0, 400).matchAll(/"([^"\n]{3,120})"/gu)) {
    refs.add(m[1].trim());
  }
  return [...refs];
}

/**
 * The operation effect a call carried, from its own arguments.
 *
 * Returns `undefined` when no status was set, so the caller can tell "the write
 * did not touch status" from "no effect information exists" — the distinction
 * that lets a title-only update refuse a "closed" claim without weakening
 * legacy evidence that predates this field.
 */
export function claimEffectsFromArgs(
  args: Record<string, any> | undefined
): ClaimOperationEffects | undefined {
  const status = (args ?? {})['status'];
  if (typeof status === 'string' && status.trim()) return { status: status.trim() };
  return undefined;
}

/**
 * One bounded evidence record for an executed tool call.
 *
 * `effects` is emitted for every WRITE (an empty object when the write set no
 * status), so the absence of the field means "read, or a record from before this
 * contract" — never "a write whose status we forgot to carry".
 */
export function buildClaimEvidence(
  tool: string,
  args: Record<string, any> | undefined,
  resultText: string,
  outcome: ExecutionOutcome | undefined,
  isWrite: boolean
): ClaimExecutionEvidence {
  return {
    tool,
    applied: outcome?.status === 'success',
    refs: claimRefsFromArgs(args, resultText),
    ...(isWrite ? { effects: claimEffectsFromArgs(args) ?? {} } : {}),
    ...(outcome ? { outcome } : {}),
  };
}
