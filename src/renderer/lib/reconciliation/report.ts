/**
 * One user-facing reconciliation outcome. This is an APP-authored report, not
 * model prose: every count and every document state here comes from the coverage
 * record the run actually persisted.
 */

import type {
  ReconciliationConflict,
  ReconciliationCoverageSummary,
  ReconciliationRefreshState,
  ReconciliationReport,
} from './types';

/** Operator-facing answer to "is the project refreshed?". */
export function refreshStateOf(report: ReconciliationReport): ReconciliationRefreshState {
  if (report.refusal || !report.persistence) return 'blocked';
  if (report.fullCoverage) return 'complete';
  return 'partial';
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

function docLine(doc: ReconciliationReport['documents'][number]): string {
  const sections =
    doc.sectionsTotal > 0 ? ` ${doc.sectionsDone}/${doc.sectionsTotal} sections` : '';
  const reason = doc.reason ? ` — ${doc.reason}` : '';
  return `- ${doc.name} [${doc.classification}/${doc.outcome}${sections}]${reason}`;
}

export function formatReconciliationReport(report: ReconciliationReport): string {
  const lines: string[] = [];
  if (report.refusal) {
    lines.push(`Reconciliation could not run: ${report.refusal}`);
    lines.push(
      `Inventory: ${plural(report.notebooks, 'linked notebook')}, ${plural(
        report.discovered,
        'document'
      )} discovered. Nothing was changed.`
    );
    return lines.join('\n');
  }

  lines.push(
    `Reconciliation coverage: ${plural(report.notebooks, 'linked notebook')}, ${plural(
      report.discovered,
      'document'
    )} discovered.`
  );
  lines.push(
    `- ${report.newDocuments} new · ${report.revisedDocuments} revised · ${report.unchangedDocuments} unchanged · ` +
      `${report.duplicateDocuments} duplicate · ${report.pendingIngestion} pending ingestion · ` +
      `${report.wrongProject} other project · ${report.promptInjection} injection-blocked · ` +
      `${report.failedIngestion} failed ingestion.`
  );
  lines.push(
    `- ${report.fullyProcessed} fully analyzed · ${report.partiallyProcessed} partially analyzed · ` +
      `${report.skipped} skipped · ${report.failed} failed · ${report.pending} remaining.`
  );
  lines.push(
    `- ${plural(report.sectionsAnalyzed, 'section')} analyzed (${report.sectionsWithFindings} with findings, ` +
      `${report.sectionsWithoutFindings} with none) · ${plural(
        report.sectionsNotExamined,
        'section'
      )} not examined.`
  );
  lines.push(
    `- This plan proposes ${plural(report.proposedCreates, 'new task')} and ${plural(
      report.proposedUpdates,
      'existing-task update'
    )}. No canonical record is written until you approve the plan.`
  );
  if (report.modelCalls > 0) {
    lines.push(
      `- ${plural(report.modelCalls, 'model call')} · ${report.conflicts} conflict${
        report.conflicts === 1 ? '' : 's'
      } · ${report.recommendations} recommendation${
        report.recommendations === 1 ? '' : 's'
      } · ${report.noOps} already reflected.`
    );
  }

  const hasUncertainty =
    report.sectionsNotExamined > 0 ||
    report.failed > 0 ||
    report.partiallyProcessed > 0 ||
    report.pending > 0 ||
    report.readFailures.length > 0;
  if (report.sectionsAnalyzed > 0 || hasUncertainty) {
    lines.push(
      '',
      report.sectionsAnalyzed > 0
        ? `No issue was detected in ${report.sectionsWithoutFindings} of ${report.sectionsAnalyzed} analyzed section(s). ` +
            'That is a finding about those sections, not proof that the unexamined evidence contains no issue.'
        : 'No section was analyzed, so no conclusion about the documents’ contents is available.'
    );
    if (hasUncertainty) {
      lines.push(
        'Evidence not sufficiently examined: this report cannot assert that an issue is absent from a document that was skipped, failed, partially analyzed, still pending, or unreadable.'
      );
    }
  }


  if (!report.persistence) {
    lines.push(
      'Coverage: BLOCKED. The coverage record could not be saved, so this run’s progress is not durable. No canonical record was changed.'
    );
  } else if (report.fullCoverage) {
    lines.push(
      'Coverage: COMPLETE. Every in-scope document was analyzed on its current revision; duplicates and out-of-scope documents are named below.'
    );
  } else if (report.complete) {
    lines.push(
      'Coverage: all queued document work is finished, but the coverage is NOT full — see the partial/failed entries below.'
    );
  } else {
    const unread =
      report.pending > 0
        ? `${plural(report.pending, 'document')} still ${
            report.pending === 1 ? 'has' : 'have'
          } unread sections. Say "continue" (or "haltu áfram") and Atlas will read the next batch; you do not need to name files.`
        : report.failed > 0 || report.partiallyProcessed > 0
          ? `${plural(report.failed, 'document')} failed and ${plural(
              report.partiallyProcessed,
              'document'
            )} are only partially analyzed, so the coverage is not full.`
          : !report.persistence
            ? 'The coverage record could not be saved, so this run’s progress is not durable.'
            : 'Some linked notebooks or project records could not be read, so the coverage is not full.';
    lines.push(`Coverage: NOT COMPLETE. ${unread}`);
  }

  const needsAttention = report.documents.filter((doc) => doc.outcome !== 'analyzed');
  if (needsAttention.length > 0) {
    lines.push('', 'Documents that are not fully analyzed:');
    lines.push(...needsAttention.slice(0, 40).map(docLine));
    if (needsAttention.length > 40) {
      lines.push(`- …and ${needsAttention.length - 40} more (see the coverage record).`);
    }
  }

  if (report.deferredProposals > 0) {
    lines.push(
      '',
      `${report.deferredProposals} further proposed change(s) exceed this review's item cap (20 new tasks / 10 existing-task changes). Apply this plan, then ask Atlas to continue with the next set.`
    );
  }

  if (report.readFailures.length > 0) {
    lines.push('', 'Read failures (coverage cannot be claimed over these):');
    lines.push(...report.readFailures.slice(0, 12).map((failure) => `- ${failure}`));
  }
  if (!report.persistence) {
    lines.push(
      '',
      'Progress could not be saved, so the next run will re-read what this run read. No canonical record was changed.'
    );
  }
  return lines.join('\n');
}

export function formatConflicts(
  conflicts: Array<{
    kind?: string;
    title: string;
    detail: string;
    documentName?: string;
    excerpt?: string;
  }>
): string {
  if (conflicts.length === 0) return '';
  const decisions = conflicts.filter((conflict) => conflict.kind !== 'information');
  const alreadyRepresented = conflicts.filter((conflict) => conflict.kind === 'information');
  const lines: string[] = [];
  if (decisions.length > 0) {
    lines.push(
      `Needs your decision (${decisions.length}):`,
      ...decisions.slice(0, 20).map((conflict) => {
        const source = conflict.documentName ? ` — ${conflict.documentName}` : '';
        const excerpt = conflict.excerpt
          ? `\n  “${conflict.excerpt.length > 240 ? `${conflict.excerpt.slice(0, 240)}…` : conflict.excerpt}”`
          : '';
        return `- ${conflict.title}${source}: ${conflict.detail}${excerpt}`;
      })
    );
  }
  if (alreadyRepresented.length > 0) {
    if (lines.length > 0) lines.push('');
    lines.push(
      `Already represented — no action (${alreadyRepresented.length}):`,
      ...alreadyRepresented.slice(0, 20).map((item) => {
        const source = item.documentName ? ` — ${item.documentName}` : '';
        return `- ${item.title}${source}: ${item.detail}`;
      })
    );
  }
  return lines.join('\n');
}

export function formatRecommendations(
  recommendations: Array<{ title: string; detail: string; documentName?: string; excerpt?: string }>
): string {
  if (recommendations.length === 0) return '';
  return [
    `Recommendations, not approved decisions (${recommendations.length}):`,
    ...recommendations.slice(0, 20).map((item) => {
      const source = item.documentName ? ` — ${item.documentName}` : '';
      return `- ${item.title}${source}: ${item.detail}`;
    }),
  ].join('\n');
}

/**
 * Build the bounded, durable completion contract. Derived ONLY from the
 * persisted report and validated findings — never from model prose. The chat
 * persists this on the assistant message's metadata channel (a model cannot
 * write there) and renders it from that channel, so the operator sees the same
 * counts after a restart.
 */
export function buildCoverageSummary(params: {
  report: ReconciliationReport;
  projectId: string;
  projectName: string;
  conflicts?: readonly ReconciliationConflict[];
  recommendations?: readonly ReconciliationConflict[];
  now?: number;
}): ReconciliationCoverageSummary {
  const report = params.report;
  const outOfScope = new Set(['duplicate', 'wrong_project', 'removed']);
  const documentsNotAnalyzed = report.documents
    .filter((doc) => doc.outcome !== 'analyzed' || outOfScope.has(doc.classification))
    .slice(0, 40)
    .map((doc) => ({
      documentId: doc.documentId,
      name: doc.name,
      classification: doc.classification,
      outcome: doc.outcome,
      sectionsDone: doc.sectionsDone,
      sectionsTotal: doc.sectionsTotal,
      ...(doc.reason ? { reason: doc.reason } : {}),
    }));
  return {
    generatedAt: params.now ?? Date.now(),
    projectId: params.projectId,
    projectName: params.projectName,
    refreshState: refreshStateOf(report),
    notebooks: report.notebooks,
    discovered: report.discovered,
    newDocuments: report.newDocuments,
    revisedDocuments: report.revisedDocuments,
    unchangedDocuments: report.unchangedDocuments,
    duplicateDocuments: report.duplicateDocuments,
    failedIngestion: report.failedIngestion,
    pendingIngestion: report.pendingIngestion,
    wrongProject: report.wrongProject,
    promptInjection: report.promptInjection,
    removedDocuments: report.removedDocuments,
    fullyProcessed: report.fullyProcessed,
    partiallyProcessed: report.partiallyProcessed,
    skipped: report.skipped,
    failed: report.failed,
    pending: report.pending,
    sectionsAnalyzed: report.sectionsAnalyzed,
    sectionsWithFindings: report.sectionsWithFindings,
    sectionsWithoutFindings: report.sectionsWithoutFindings,
    sectionsNotExamined: report.sectionsNotExamined,
    proposedCreates: report.proposedCreates,
    proposedUpdates: report.proposedUpdates,
    conflicts: report.conflicts,
    recommendations: report.recommendations,
    noOps: report.noOps,
    deferredProposals: report.deferredProposals,
    complete: report.complete,
    fullCoverage: report.fullCoverage,
    persistence: report.persistence,
    continueAvailable: report.pending > 0,
    ...(report.refusal ? { refusal: report.refusal } : {}),
    readFailures: report.readFailures.slice(0, 12),
    documentsNotAnalyzed,
    unresolved: (params.conflicts ?? []).slice(0, 20),
    recommendationsList: (params.recommendations ?? []).slice(0, 20),
  };
}

/** The exact text appended to the assistant body and persisted with it. */
export function formatCoverageSummary(summary: ReconciliationCoverageSummary): string {
  const state =
    summary.refreshState === 'complete'
      ? 'COMPLETE'
      : summary.refreshState === 'blocked'
        ? 'BLOCKED'
        : 'PARTIAL';
  const lines: string[] = [
    `Reconciliation coverage — ${summary.projectName || summary.projectId}`,
    `- ${summary.notebooks} linked notebook(s), ${summary.discovered} document(s) discovered.`,
    `- ${summary.fullyProcessed} fully analyzed · ${summary.partiallyProcessed} partially analyzed · ` +
      `${summary.skipped} skipped · ${summary.failed} failed · ${summary.pending} remaining.`,
    `- ${summary.sectionsAnalyzed} section(s) analyzed (${summary.sectionsWithFindings} with findings, ` +
      `${summary.sectionsWithoutFindings} with none) · ${summary.sectionsNotExamined} not examined.`,
    `- Proposed: ${summary.proposedCreates} new task(s), ${summary.proposedUpdates} existing-task update(s). ` +
      'No canonical record is written until you approve the plan.',
    `Project refresh: ${state}` +
      (summary.refusal
        ? ` — ${summary.refusal}`
        : summary.refreshState === 'blocked'
          ? ' — the coverage record could not be saved.'
          : summary.refreshState === 'complete'
            ? ' — every in-scope document was analyzed on its current revision.'
            : ` — ${summary.pending} document(s) remain unread and ${summary.failed} failed; the analysis is not full coverage.`),
  ];
  if (summary.continueAvailable) {
    lines.push(
      'Say "continue" (or "haltu áfram") and Atlas will read the next batch; you do not need to name files.'
    );
  }
  if (summary.documentsNotAnalyzed.length > 0) {
    lines.push('', 'Documents that are not fully analyzed:');
    for (const doc of summary.documentsNotAnalyzed.slice(0, 40)) {
      const sections =
        doc.sectionsTotal > 0 ? ` ${doc.sectionsDone}/${doc.sectionsTotal} sections` : '';
      const reason = doc.reason ? ` — ${doc.reason}` : '';
      lines.push(`- ${doc.name} [${doc.classification}/${doc.outcome}${sections}]${reason}`);
    }
  }
  const conflicts = formatConflicts(summary.unresolved);
  if (conflicts) lines.push('', conflicts);
  const recommendations = formatRecommendations(summary.recommendationsList);
  if (recommendations) lines.push('', recommendations);
  if (summary.readFailures.length > 0) {
    lines.push('', 'Read failures (coverage cannot be claimed over these):');
    lines.push(...summary.readFailures.slice(0, 12).map((failure) => `- ${failure}`));
  }
  return lines.join('\n');
}
