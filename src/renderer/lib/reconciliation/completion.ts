/**
 * The operator-visible reconciliation completion contract.
 *
 * The app-authored coverage report is derived from the durable job/report, not
 * from model prose. This module composes the assistant body and the metadata the
 * chat persists and renders. It is pure so the rules are unit-testable:
 *
 *   • the raw scan result is removed from the body (the expandable tool summary
 *     keeps it), so the bubble is the answer plus the app-owned report;
 *   • the report is appended exactly once — a model echo or a retry cannot
 *     create a second copy;
 *   • the same bounded summary travels on `metadata.reconciliationCoverage`,
 *     which a model cannot write to, so hydration and continuation still show
 *     the true counts.
 */

import { formatCoverageSummary } from './report';
import type {
  ReconciliationAppliedSummary,
  ReconciliationConflict,
  ReconciliationCoverageSummary,
  ReconciliationReport,
} from './types';

export interface ReconciliationScanResult {
  report: ReconciliationReport;
  conflicts: ReconciliationConflict[];
  recommendations: ReconciliationConflict[];
}

interface ToolCallLike {
  name: string;
  resultMetadata?: Record<string, unknown> | null;
  resultContent?: string;
}

function isReport(value: unknown): value is ReconciliationReport {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as Record<string, unknown>).discovered === 'number' &&
    Array.isArray((value as Record<string, unknown>).documents)
  );
}

/** The LAST reconciliation scan in this turn, if one ran. */
export function reconciliationScanFromCalls(
  calls: readonly ToolCallLike[] | undefined
): ReconciliationScanResult | null {
  for (let i = (calls?.length ?? 0) - 1; i >= 0; i -= 1) {
    const call = calls![i];
    const meta = (call.resultMetadata ?? {}) as Record<string, unknown>;
    if (!isReport(meta.reconciliation)) continue;
    return {
      report: meta.reconciliation,
      conflicts: Array.isArray(meta.reconciliationConflicts)
        ? (meta.reconciliationConflicts as ReconciliationConflict[])
        : [],
      recommendations: Array.isArray(meta.reconciliationRecommendations)
        ? (meta.reconciliationRecommendations as ReconciliationConflict[])
        : [],
    };
  }
  return null;
}

/**
 * Remove the raw scan-result block(s) from the assistant body.
 *
 * The tool call's own `resultContent` is still persisted on the message and is
 * rendered by the expandable tool summary. Only the text that duplicated the
 * result into the answer is removed, by exact match, so unrelated model prose
 * cannot be eaten.
 */
export function stripReconciliationToolResults(
  body: string,
  calls: readonly ToolCallLike[] | undefined
): string {
  let next = String(body ?? '');
  for (const call of calls ?? []) {
    const meta = (call.resultMetadata ?? {}) as Record<string, unknown>;
    if (!isReport(meta.reconciliation)) continue;
    const result = call.resultContent;
    if (!result || !result.trim()) continue;
    const at = next.indexOf(result);
    if (at >= 0) next = next.slice(0, at) + next.slice(at + result.length);
  }
  return next.replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Remove the repeat-guard refusal for the scan itself.
 *
 * When the application injected the scan and the follow-up model called it
 * again, the guard produced "I did not repeat \"propose_canonical_records\" …".
 * That is an internal tool note, not an answer; the app-authored coverage below
 * already states what happened. Only that exact refusal paragraph is removed.
 */
export function stripReconciliationGuardNoise(body: string): string {
  const text = String(body ?? '');
  const start = text.indexOf('I did not repeat "propose_canonical_records"');
  if (start < 0) return text;
  const endMarker = 'Nothing was changed.';
  const end = text.indexOf(endMarker, start);
  if (end < 0) return text;
  const before = text.slice(0, start);
  const after = text.slice(end + endMarker.length);
  return `${before}${after}`.replace(/\n{3,}/g, '\n\n').trim();
}

/** Compose the persisted assistant body: the answer, then the app report once. */
export function composeReconciliationBody(
  body: string,
  calls: readonly ToolCallLike[] | undefined,
  summary: ReconciliationCoverageSummary
): string {
  const block = formatCoverageSummary(summary);
  const cleaned = stripReconciliationGuardNoise(stripReconciliationToolResults(body, calls));
  if (!block) return cleaned;
  // Idempotent: an exact copy already present (a model echo or a retried
  // composition) is not appended twice.
  if (cleaned.includes(block)) return cleaned;
  // The marker line is a stable identity, so a paraphrased/trimmed copy is
  // replaced rather than duplicated. Everything from the marker onwards is the
  // app-owned block.
  const marker = block.split('\n')[0];
  const markerAt = cleaned.indexOf(marker);
  const base = markerAt >= 0 ? cleaned.slice(0, markerAt).trim() : cleaned;
  return base ? `${base}\n\n${block}` : block;
}

/**
 * Canonical records the approved plan actually wrote, read from the apply
 * tool's own result metadata. Never derived from model prose.
 */
export function reconciliationAppliedFromCalls(
  calls: readonly ToolCallLike[] | undefined
): ReconciliationAppliedSummary | null {
  for (let i = (calls?.length ?? 0) - 1; i >= 0; i -= 1) {
    const call = calls![i];
    const meta = (call.resultMetadata ?? {}) as Record<string, unknown>;
    // The toolExecutor attaches this ONLY when the applied set is linked to a
    // reconciliation job. Deriving it from any `workflowApply` would describe a
    // normal proposal set as an approved reconciliation.
    const value = meta.reconciliationApplied;
    if (!value || typeof value !== 'object') continue;
    const row = value as Record<string, unknown>;
    const created = Number(row.created) || 0;
    const updated = Number(row.updated) || 0;
    return {
      created,
      existing: Number(row.existing) || 0,
      blocked: Number(row.blocked) || 0,
      updated,
      refused: Number(row.refused) || 0,
      applied: row.applied === true || created > 0 || updated > 0,
    };
  }
  return null;
}

/** One bounded, app-authored line for an apply turn. */
export function formatAppliedSummary(applied: ReconciliationAppliedSummary): string {
  const parts = [
    `${applied.created} task(s) created`,
    `${applied.existing} already existed`,
    `${applied.updated} existing task(s) updated`,
  ];
  if (applied.blocked > 0) parts.push(`${applied.blocked} blocked`);
  if (applied.refused > 0) parts.push(`${applied.refused} update(s) refused`);
  return `Applied from the approved reconciliation plan: ${parts.join(' · ')}.`;
}
