/**
 * The operator-visible completion contract for a multi-document reconciliation.
 *
 * Rendered from `metadata.reconciliationCoverage` / `metadata.reconciliationApplied`
 * only. A model can write prose that copies these numbers, but it cannot write
 * response metadata — so this card is the app's own statement, and it survives a
 * restart because the metadata is persisted with the assistant message.
 *
 * It never claims a canonical write that the apply tool did not report.
 */
import { AlertTriangle, CheckCircle2, CircleSlash, Loader2 } from 'lucide-react';
import type {
  ReconciliationAppliedSummary,
  ReconciliationCoverageSummary,
} from '@/renderer/lib/reconciliation/types';

function stateLabel(state: ReconciliationCoverageSummary['refreshState']): string {
  if (state === 'complete') return 'Project refresh complete';
  if (state === 'blocked') return 'Project refresh blocked';
  return 'Project refresh partial';
}

function StateIcon({ state }: { state: ReconciliationCoverageSummary['refreshState'] }) {
  if (state === 'complete') {
    return <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />;
  }
  if (state === 'blocked') {
    return <CircleSlash className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />;
  }
  return <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />;
}

export function ReconciliationCoverageCard({
  coverage,
  applied,
}: {
  coverage?: ReconciliationCoverageSummary | null;
  applied?: ReconciliationAppliedSummary | null;
}) {
  if (!coverage && !applied) return null;
  const skipped = coverage?.documentsNotAnalyzed.filter((doc) => doc.outcome === 'skipped') ?? [];
  const failed = coverage?.documentsNotAnalyzed.filter((doc) => doc.outcome === 'failed') ?? [];

  return (
    <div
      className="mt-3 space-y-2 rounded-md border bg-background/60 p-3"
      data-testid="atlas-reconciliation-coverage"
      data-refresh-state={coverage?.refreshState ?? 'applied'}
      aria-label="Reconciliation coverage"
    >
      {coverage && (
        <>
          <div className="flex items-start gap-2">
            <StateIcon state={coverage.refreshState} />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold">{stateLabel(coverage.refreshState)}</div>
              <div className="text-[11px] text-muted-foreground">
                {coverage.notebooks} linked notebook(s) · {coverage.discovered} document(s)
                discovered · {coverage.fullyProcessed} fully analyzed ·{' '}
                {coverage.partiallyProcessed} partially analyzed · {coverage.pending} pending
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] sm:grid-cols-4">
            <span>Discover: {coverage.discovered}</span>
            <span>Analyzed: {coverage.fullyProcessed + coverage.partiallyProcessed}</span>
            <span>Skipped: {coverage.skipped}</span>
            <span>Failed: {coverage.failed}</span>
            <span>Pending: {coverage.pending}</span>
            <span>Conflicts: {coverage.conflicts}</span>
            <span>Recommendations: {coverage.recommendations}</span>
            <span>Deferred: {coverage.deferredProposals}</span>
          </div>

          <div className="text-[11px] text-muted-foreground">
            {coverage.sectionsAnalyzed} section(s) analyzed ({coverage.sectionsWithFindings} with
            findings, {coverage.sectionsWithoutFindings} with none) ·{' '}
            {coverage.sectionsNotExamined} not examined.
          </div>
          {coverage.sectionsNotExamined > 0 && (
            <div className="text-[11px] text-amber-700 dark:text-amber-300">
              No issue detected in an analyzed section is not proof that the unexamined evidence
              contains none.
            </div>
          )}

          <div className="text-[11px]">
            Proposed, not written: {coverage.proposedCreates} new task(s),{' '}
            {coverage.proposedUpdates} existing-task update(s). Canonical records created by this
            scan: <strong>0</strong>.
          </div>

          {skipped.length > 0 && (
            <div className="text-[11px]">
              <div className="font-medium">Skipped</div>
              <ul className="list-disc pl-4">
                {skipped.slice(0, 8).map((doc) => (
                  <li key={`skip-${doc.documentId}`}>
                    {doc.name}
                    {doc.reason ? ` — ${doc.reason}` : ''}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {failed.length > 0 && (
            <div className="text-[11px]">
              <div className="font-medium">Failed</div>
              <ul className="list-disc pl-4">
                {failed.slice(0, 8).map((doc) => (
                  <li key={`fail-${doc.documentId}`}>
                    {doc.name}
                    {doc.reason ? ` — ${doc.reason}` : ''}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {coverage.unresolved.length > 0 && (
            <div className="text-[11px]">
              <div className="font-medium">Needs your decision ({coverage.unresolved.length})</div>
              <ul className="list-disc pl-4">
                {coverage.unresolved.slice(0, 8).map((item, index) => (
                  <li key={`conflict-${index}`}>
                    {item.title}
                    {item.documentName ? ` — ${item.documentName}` : ''}: {item.detail}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {coverage.recommendationsList.length > 0 && (
            <div className="text-[11px]">
              <div className="font-medium">
                Recommendations, not approved decisions ({coverage.recommendationsList.length})
              </div>
              <ul className="list-disc pl-4">
                {coverage.recommendationsList.slice(0, 8).map((item, index) => (
                  <li key={`recommendation-${index}`}>
                    {item.title}
                    {item.documentName ? ` — ${item.documentName}` : ''}: {item.detail}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {coverage.readFailures.length > 0 && (
            <div className="text-[11px] text-red-700 dark:text-red-300">
              Read failures: {coverage.readFailures.slice(0, 4).join(' ')}
            </div>
          )}
          {coverage.continueAvailable && (
            <div className="text-[11px] text-muted-foreground">
              Say &quot;continue&quot; (or &quot;haltu áfram&quot;) to read the next batch.
            </div>
          )}
        </>
      )}

      {applied && (
        <div className="flex items-start gap-2 border-t pt-2 text-[11px]">
          {applied.applied ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <Loader2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          )}
          <span>
            Applied: {applied.created} created · {applied.existing} already existed ·{' '}
            {applied.updated} updated
            {applied.blocked > 0 ? ` · ${applied.blocked} blocked` : ''}
            {applied.refused > 0 ? ` · ${applied.refused} refused` : ''}
          </span>
        </div>
      )}
    </div>
  );
}
