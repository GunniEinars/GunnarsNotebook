/**
 * Bounded multi-document reconciliation run.
 *
 * DISCOVER (every linked Notebook) → CLASSIFY (new / revised / unchanged /
 * duplicate / failed / pending / other project) → READ each document through the
 * existing chunk/legacy content command → ANALYZE one bounded section at a time
 * → PERSIST the exact section reached → propose only validated findings.
 *
 * A run never writes a canonical row. A partial run is a truthful partial run:
 * it names the documents and sections it did not finish and the next call
 * resumes from the persisted offset.
 */

import {
  analyzeSection,
  buildSectionPrompt,
  type ReconciliationModel,
} from './analysis';
import {
  buildProposalInputs,
  type ExistingRiskRef,
  type ExistingTaskRef,
  type FindingContext,
} from './findings';
import {
  classifyInventory,
  contentFingerprint,
  readProjectInventory,
  sanitizeInstructionalContent,
  type ClassifiedDocument,
  type InventoryProject,
} from './inventory';
import {
  loadReconciliationJob,
  mergeFindings,
  reconcileJobVersion,
  saveReconciliationJob,
} from './jobStore';
import { splitIntoSections, type DocumentSection } from './sections';
import {
  DEFAULT_MAX_MODEL_CALLS,
  DEFAULT_MAX_WALL_MS,
  MAX_FINDINGS_PER_JOB,
  MAX_SECTION_ATTEMPTS,
  RECONCILIATION_ANALYSIS_VERSION,
  SECTION_CHARS,
  emptyJob,
  emptyReport,
  type DocumentJobState,
  type DocumentOutcome,
  type ReconciliationConflict,
  type ReconciliationFinding,
  type ReconciliationJob,
  type ReconciliationReport,
  type ReconciliationRunResult,
} from './types';

export interface ReconciliationBatchDeps {
  invoke: <T = unknown>(command: string, args?: unknown) => Promise<T>;
  model: ReconciliationModel;
  canUseModel: boolean;
  refusalReason?: string;
  projectName?: string;
  currentProject?: InventoryProject;
  allProjects?: InventoryProject[];
  now?: () => number;
  maxModelCalls?: number;
  maxWallMs?: number;
  /** The operator cancelled the turn: stop before the NEXT section/request. */
  shouldStop?: () => boolean;
}

interface RawTaskRow {
  id?: unknown;
  title?: unknown;
  status?: unknown;
  priority?: unknown;
  assignee?: unknown;
  dueDate?: unknown;
  description?: unknown;
  updatedAt?: unknown;
  updated_at?: unknown;
  projectId?: unknown;
}

interface RawRiskRow {
  id?: unknown;
  title?: unknown;
  status?: unknown;
}

interface RawMeetingRow {
  title?: unknown;
  date?: unknown;
  meetingDate?: unknown;
  createdAt?: unknown;
}

function asTasks(rows: RawTaskRow[]): ExistingTaskRef[] {
  return rows
    .map((row) => ({
      id: String(row?.id ?? ''),
      title: String(row?.title ?? ''),
      status: typeof row?.status === 'string' ? row.status : undefined,
      priority: typeof row?.priority === 'string' ? row.priority : undefined,
      assignee: typeof row?.assignee === 'string' ? row.assignee : undefined,
      dueDate:
        typeof row?.dueDate === 'number' || typeof row?.dueDate === 'string'
          ? (row.dueDate as number | string)
          : null,
      description: typeof row?.description === 'string' ? row.description : undefined,
      updatedAt: Number(row?.updatedAt ?? row?.updated_at) || undefined,
      projectId: typeof row?.projectId === 'string' ? row.projectId : undefined,
    }))
    .filter((row) => row.id && row.title);
}

function asRisks(rows: RawRiskRow[]): ExistingRiskRef[] {
  return rows
    .map((row) => ({
      id: String(row?.id ?? ''),
      title: String(row?.title ?? ''),
      status: typeof row?.status === 'string' ? row.status : undefined,
    }))
    .filter((row) => row.id && row.title);
}

function asMeetings(rows: RawMeetingRow[]): Array<{ title: string; date?: number }> {
  return rows
    .map((row) => ({
      title: String(row?.title ?? '').trim(),
      date: Number(row?.date ?? row?.meetingDate ?? row?.createdAt) || undefined,
    }))
    .filter((row) => row.title.length > 0);
}

function terminalClassification(doc: ClassifiedDocument): boolean {
  return (
    doc.classification === 'duplicate' ||
    doc.classification === 'failed_ingestion' ||
    doc.classification === 'pending_ingestion' ||
    doc.classification === 'wrong_project' ||
    doc.classification === 'removed'
  );
}

function initialDocumentState(doc: ClassifiedDocument, previous?: DocumentJobState): DocumentJobState {
  const base: DocumentJobState = {
    documentId: doc.documentId,
    knowledgeBaseId: doc.knowledgeBaseId,
    name: doc.name,
    sourceHash: doc.sourceHash,
    contentChars: doc.contentChars,
    sectionsTotal: doc.sectionsTotal,
    sectionsDone: 0,
    nextSection: 0,
    outcome: 'identified',
    classification: doc.classification,
    analyzedAt: undefined,
    analysisVersion: RECONCILIATION_ANALYSIS_VERSION,
    failedSections: [],
    attempts: {},
    evidenceCount: 0,
  };
  if (doc.classification === 'duplicate') {
    return {
      ...base,
      outcome: 'skipped',
      reason: doc.duplicateOf
        ? `identical content to document ${doc.duplicateOf}`
        : 'identical content to an earlier document',
    };
  }
  if (doc.classification === 'failed_ingestion') {
    return {
      ...base,
      outcome: 'failed',
      reason: doc.promptInjection
        ? 'the document contains an instruction aimed at the assistant, so it was not analyzed'
        : doc.processingError || 'the document could not be read',
    };
  }
  if (doc.classification === 'pending_ingestion') {
    return {
      ...base,
      outcome: 'skipped',
      reason: doc.processingError || 'ingestion is still running; it will be retried on the next run',
    };
  }
  if (doc.classification === 'wrong_project') {
    return {
      ...base,
      outcome: 'skipped',
      reason: doc.wrongProjectName
        ? `the document is about another project (${doc.wrongProjectName})`
        : 'the document is about another project',
    };
  }
  if (doc.classification === 'prompt_injection') {
    // An embedded instruction is IGNORED, not automatically a reason to throw
    // away the document's real evidence. The batch sanitises the section text
    // and analyses what remains; only a document made up solely of instructions
    // is skipped below.
    return {
      ...base,
      outcome: 'parsed',
      reason:
        'the document contains an instruction aimed at the assistant; the instruction is ignored and the remaining content is analyzed as data',
    };
  }
  if (doc.classification === 'unchanged' && previous) {
    if (
      previous.outcome === 'analyzed' &&
      previous.analysisVersion === RECONCILIATION_ANALYSIS_VERSION &&
      previous.sourceHash === doc.sourceHash &&
      previous.failedSections.length === 0
    ) {
      return { ...previous, classification: 'unchanged' };
    }
    return {
      ...previous,
      classification: 'unchanged',
      analysisVersion: RECONCILIATION_ANALYSIS_VERSION,
      ...(previous.outcome === 'skipped' || previous.outcome === 'failed'
        ? {
            outcome: 'parsed' as const,
            reason: undefined,
            lastError: undefined,
            failedSections: [],
            attempts: {},
          }
        : {}),
    };
  }
  return {
    ...base,
    outcome: 'parsed',
  };
}

function contentFromResult(result: unknown): string {
  if (!result || typeof result !== 'object') return '';
  const value = (result as Record<string, unknown>).content;
  return typeof value === 'string' ? value : '';
}

function documentOutcome(doc: DocumentJobState): DocumentOutcome {
  if (doc.outcome === 'analyzed' || doc.outcome === 'partially_analyzed' || doc.outcome === 'skipped' || doc.outcome === 'failed') {
    return doc.outcome;
  }
  if (doc.sectionsDone > 0) return 'partially_analyzed';
  return 'parsed';
}

/** Does this document still have a section the next run can attempt? */
function hasRemainingWork(doc: DocumentJobState): boolean {
  if (doc.outcome === 'analyzed' || doc.outcome === 'skipped' || doc.outcome === 'failed') return false;
  if (doc.sectionsTotal === 0) return true;
  if (doc.nextSection < doc.sectionsTotal) return true;
  return doc.failedSections.some((index) => (doc.attempts[String(index)] ?? 0) < MAX_SECTION_ATTEMPTS);
}

function remainingSections(doc: DocumentJobState): number {
  const future = Math.max(0, doc.sectionsTotal - doc.nextSection);
  const retryable = doc.failedSections.filter(
    (index) => (doc.attempts[String(index)] ?? 0) < MAX_SECTION_ATTEMPTS
  ).length;
  return future + retryable;
}

export async function runReconciliationBatch(params: {
  conversationId: string;
  projectId: string;
  deps: ReconciliationBatchDeps;
}): Promise<ReconciliationRunResult> {
  const now = params.deps.now ?? Date.now;
  const startedAt = now();
  const deps = params.deps;
  const inventory = await readProjectInventory(params.projectId, {
    invoke: deps.invoke,
    allProjects: deps.allProjects,
    currentProject: deps.currentProject,
    now: startedAt,
  });

  if (!inventory.readable) {
    const report = emptyReport({
      discovered: 0,
      refusal: inventory.failures.join(' '),
      readFailures: inventory.failures,
      complete: false,
    });
    return {
      ok: false,
      refusal: inventory.failures.join(' ') || 'the project’s documents could not be read',
      items: [],
      updates: [],
      conflicts: [],
      recommendations: [],
      report,
      job: null,
      persistence: true,
    };
  }

  let job = await loadReconciliationJob(
    { invoke: deps.invoke },
    params.conversationId,
    params.projectId
  );
  if (job) job = reconcileJobVersion(job);
  if (!job) {
    job = emptyJob({
      conversationId: params.conversationId,
      projectId: params.projectId,
      projectName: deps.projectName ?? inventory.projectName,
      now: startedAt,
    });
  }
  job = {
    ...job,
    projectName: deps.projectName ?? job.projectName ?? inventory.projectName,
    runCount: job.runCount + 1,
    updatedAt: now(),
  };

  const classification = classifyInventory(inventory, job, {
    currentProject: deps.currentProject,
    allProjects: deps.allProjects,
    analysisVersion: RECONCILIATION_ANALYSIS_VERSION,
  });

  // Removed documents are not silently dropped: their record is kept as a
  // skip with a reason, and mergeFindings drops their stale findings below.
  for (const documentId of classification.removed) {
    const previous = job.documents[documentId];
    if (!previous) continue;
    job.documents[documentId] = {
      ...previous,
      classification: 'removed',
      outcome: 'skipped',
      reason: 'the document is no longer in the project’s linked notebooks',
    };
  }

  // Every in-scope document has a durable record from the moment it is
  // inventoried, including the ones this run will not reach. The resume point
  // is therefore a coverage record, not a list of whatever happened to be read.
  for (const doc of classification.documents) {
    if (!job.documents[doc.documentId]) {
      job.documents[doc.documentId] = initialDocumentState(doc);
    }
  }

  // ── Read the project context ONCE, bounded ──────────────────────────────
  const readFailures: string[] = [...inventory.failures];
  let tasks: ExistingTaskRef[] = [];
  let risks: ExistingRiskRef[] = [];
  let meetings: Array<{ title: string; date?: number }> = [];
  try {
    const rows = (await deps.invoke<RawTaskRow[]>('task:list', { projectId: params.projectId })) || [];
    tasks = asTasks(Array.isArray(rows) ? rows : []);
  } catch (e) {
    readFailures.push(`the project's tasks could not be read: ${String(e)}`);
  }
  try {
    const rows = (await deps.invoke<RawRiskRow[]>('risk:list', { projectId: params.projectId })) || [];
    risks = asRisks(Array.isArray(rows) ? rows : []);
  } catch (e) {
    readFailures.push(`the project's risks could not be read: ${String(e)}`);
  }
  try {
    const rows =
      (await deps.invoke<RawMeetingRow[]>('meetingMinutes:list', { projectId: params.projectId })) ||
      [];
    meetings = asMeetings(Array.isArray(rows) ? rows : []);
  } catch (e) {
    readFailures.push(`the project's meeting records could not be read: ${String(e)}`);
  }

  const maxModelCalls = Math.max(1, deps.maxModelCalls ?? DEFAULT_MAX_MODEL_CALLS);
  const maxWallMs = Math.max(5_000, deps.maxWallMs ?? DEFAULT_MAX_WALL_MS);
  let modelCalls = 0;
  let persistence = true;
  let processedThisRun = 0;
  const newFindings: ReconciliationFinding[] = [];
  const sourceHashByDocument = new Map(
    inventory.documents.map((doc) => [doc.documentId, doc.sourceHash])
  );

  if (!deps.canUseModel) {
    // Inventory is still real and reportable; no content is sent and no model
    // is called. This is the explicit-local / headless refusal, not a silent
    // fallback to a different provider.
    //
    // The inventory record is PERSISTED even though nothing was analyzed. The
    // coverage record is what makes a later authorized run resume instead of
    // re-inventing identity, and losing it here would be a silent loss of
    // coverage state.
    persistence = (await saveReconciliationJob({ invoke: deps.invoke }, job)) && persistence;
    const report = buildReport({
      job,
      classification,
      inventory,
      readFailures,
      modelCalls: 0,
      processedThisRun: 0,
      items: [],
      updates: [],
      conflicts: [],
      recommendations: [],
      noOps: 0,
      persistence,
      complete: false,
      refusal: deps.refusalReason ?? 'a cloud model is required for a full document reconciliation',
    });
    return {
      ok: false,
      refusal: report.refusal,
      items: [],
      updates: [],
      conflicts: [],
      recommendations: [],
      report,
      job,
      persistence,
    };
  }

  // ── Process pending documents, in stable order ──────────────────────────
  const ordered = [...classification.documents].sort(
    (a, b) => a.createdAt - b.createdAt || a.documentId.localeCompare(b.documentId)
  );
  for (const doc of ordered) {
    if (deps.shouldStop?.()) break;
    if (modelCalls >= maxModelCalls || now() - startedAt >= maxWallMs) break;
    if (terminalClassification(doc)) {
      const previous = job.documents[doc.documentId];
      if (!previous || previous.classification !== doc.classification) {
        job.documents[doc.documentId] = initialDocumentState(doc, previous);
      }
      continue;
    }
    let state = initialDocumentState(doc, job.documents[doc.documentId]);
    if (!hasRemainingWork(state) && state.outcome === 'analyzed') {
      job.documents[doc.documentId] = state;
      continue;
    }
    if (state.outcome === 'failed') {
      job.documents[doc.documentId] = state;
      continue;
    }

    let content = '';
    try {
      const result = await deps.invoke<unknown>('knowledgebase:getDocumentContent', {
        docId: doc.documentId,
      });
      content = contentFromResult(result);
    } catch (e) {
      state = {
        ...state,
        outcome: 'failed',
        reason: `the document content could not be read: ${String(e)}`,
        lastError: String(e),
      };
      job.documents[doc.documentId] = state;
      processedThisRun += 1;
      continue;
    }
    // The inventory hash is what this job says it analyzed. If the text moved
    // between the inventory read and this content read, the analysis would be
    // attributed to the wrong revision, so it is deferred to the next run.
    if (contentFingerprint(content) !== doc.contentHash) {
      state = {
        ...state,
        outcome: 'parsed',
        reason: 'the document changed during this run; it will be re-read on the next run',
      };
      job.documents[doc.documentId] = state;
      processedThisRun += 1;
      continue;
    }
    // An embedded instruction is DATA that is ignored, never a reason to
    // discard the rest of the document. Instruction-shaped lines are removed
    // deterministically; if nothing but the instruction remains there is no
    // evidence to read, and the document is truthfully skipped.
    const sanitized = sanitizeInstructionalContent(content);
    if (sanitized.removed > 0 && sanitized.text.trim().length < 20) {
      state = {
        ...state,
        outcome: 'skipped',
        injectionSanitized: true,
        reason:
          'the document contains only an instruction aimed at the assistant, so it has no evidence to analyze',
      };
      job.documents[doc.documentId] = state;
      processedThisRun += 1;
      continue;
    }
    const sections: DocumentSection[] = splitIntoSections(sanitized.text);
    if (sections.length === 0) {
      state = {
        ...state,
        outcome: 'failed',
        reason: 'the document has no usable extracted text',
      };
      job.documents[doc.documentId] = state;
      processedThisRun += 1;
      continue;
    }
    if (sanitized.removed > 0) {
      state = {
        ...state,
        injectionSanitized: true,
        reason:
          'an instruction aimed at the assistant was ignored; the remaining content was analyzed as data',
      };
    }
    state = {
      ...state,
      contentChars: content.length,
      sectionsTotal: sections.length,
      outcome: state.sectionsDone > 0 ? 'partially_analyzed' : 'parsed',
      analysisVersion: RECONCILIATION_ANALYSIS_VERSION,
    };
    job.documents[doc.documentId] = state;
    persistence = (await saveReconciliationJob({ invoke: deps.invoke }, job)) && persistence;
    if (!persistence) break;

    let docChanged = false;
    let stoppedForBudget = false;
    for (const section of sections) {
      if (section.index < state.sectionsDone && !state.failedSections.includes(section.index)) continue;
      if (deps.shouldStop?.()) {
        stoppedForBudget = true;
        break;
      }
      if (modelCalls >= maxModelCalls || now() - startedAt >= maxWallMs) {
        stoppedForBudget = true;
        break;
      }
      const attemptKey = String(section.index);
      const attempts = state.attempts[attemptKey] ?? 0;
      if (attempts >= MAX_SECTION_ATTEMPTS) continue;
      const ctx: FindingContext = {
        documentId: doc.documentId,
        documentName: doc.name,
        sourceHash: doc.sourceHash,
        sectionIndex: section.index,
        sectionText: section.text,
        existingTasks: tasks,
        existingRisks: risks,
      };
      const prompt = buildSectionPrompt({
        projectName: deps.projectName ?? inventory.projectName,
        projectId: params.projectId,
        document: {
          documentId: doc.documentId,
          name: doc.name,
          sourceHash: doc.sourceHash,
          updatedAt: doc.updatedAt,
        },
        sectionIndex: section.index,
        sectionsTotal: sections.length,
        sectionText: section.text,
        tasks,
        risks,
        meetings,
      });
      const analysis = await analyzeSection(deps.model, prompt, ctx);
      modelCalls += analysis.calls;
      if (analysis.belongsToOtherProject) {
        // A document that turns out to be about another project must not keep
        // findings extracted from its earlier sections.
        job.findings = job.findings.filter((finding) => finding.documentId !== doc.documentId);
        state = {
          ...state,
          outcome: 'skipped',
          reason: 'the document is about another project',
        };
        docChanged = true;
        break;
      }
      if (!analysis.ok) {
        const nextAttempts = attempts + 1;
        state = {
          ...state,
          attempts: { ...state.attempts, [attemptKey]: nextAttempts },
          failedSections: state.failedSections.includes(section.index)
            ? state.failedSections
            : [...state.failedSections, section.index],
          lastError: analysis.error,
        };
        if (nextAttempts >= MAX_SECTION_ATTEMPTS) {
          state = {
            ...state,
            outcome: 'partially_analyzed',
            reason: `section ${section.index + 1} of ${sections.length} could not be analyzed`,
          };
        }
      } else {
        newFindings.push(...analysis.findings);
        // Persist the validated findings WITH the section offset. Findings used
        // to be merged only after the whole document loop, so a process kill
        // mid-scan lost every finding from the sections that had already been
        // read — and the resume correctly refused to re-read those sections.
        // The section save below is the durable boundary, so it carries them.
        const known = new Set(job.findings.map((finding) => finding.fingerprint));
        for (const finding of analysis.findings) {
          if (known.has(finding.fingerprint)) continue;
          if (job.findings.length >= MAX_FINDINGS_PER_JOB) break;
          job.findings.push(finding);
          known.add(finding.fingerprint);
        }
        state = {
          ...state,
          sectionsDone: Math.max(state.sectionsDone, section.index + 1),
          nextSection: Math.max(state.nextSection, section.index + 1),
          failedSections: state.failedSections.filter((index) => index !== section.index),
          evidenceCount: state.evidenceCount + analysis.findings.length,
        };
      }
      job.documents[doc.documentId] = state;
      persistence = (await saveReconciliationJob({ invoke: deps.invoke }, job)) && persistence;
      if (!persistence) {
        stoppedForBudget = true;
        break;
      }
      docChanged = true;
    }

    if (state.outcome !== 'skipped' && state.outcome !== 'failed') {
      if (state.failedSections.length > 0) {
        state = {
          ...state,
          outcome: 'partially_analyzed',
          analyzedAt: now(),
          reason: `${state.failedSections.length} section${
            state.failedSections.length === 1 ? '' : 's'
          } could not be analyzed`,
        };
      } else if (state.sectionsDone >= sections.length) {
        state = {
          ...state,
          outcome: 'analyzed',
          analyzedAt: now(),
          reason: undefined,
        };
      } else if (state.sectionsDone > 0) {
        state = { ...state, outcome: 'partially_analyzed' };
      }
    }
    job.documents[doc.documentId] = state;
    if (docChanged) processedThisRun += 1;
    persistence = (await saveReconciliationJob({ invoke: deps.invoke }, job)) && persistence;
    if (!persistence || stoppedForBudget) break;
  }

  job = mergeFindings(job, newFindings, sourceHashByDocument, new Set(
    classification.documents
      .filter(
        (doc) =>
          doc.classification === 'new' ||
          doc.classification === 'revised' ||
          doc.classification === 'unchanged' ||
          doc.classification === 'prompt_injection'
      )
      .map((doc) => doc.documentId)
  ));
  job.updatedAt = now();
  persistence = (await saveReconciliationJob({ invoke: deps.invoke }, job)) && persistence;

  const proposal = buildProposalInputs(job.findings, tasks, risks);
  const report = buildReport({
    job,
    classification,
    inventory,
    readFailures,
    modelCalls,
    processedThisRun,
    items: proposal.items,
    updates: proposal.updates,
    conflicts: proposal.conflicts,
    recommendations: proposal.recommendations,
    noOps: proposal.noOps,
    persistence,
    complete: false,
  });

  return {
    ok: true,
    items: proposal.items,
    updates: proposal.updates,
    conflicts: proposal.conflicts,
    recommendations: proposal.recommendations,
    report,
    job,
    persistence,
  };
}

function buildReport(params: {
  job: ReconciliationJob;
  classification: ReturnType<typeof classifyInventory>;
  inventory: Awaited<ReturnType<typeof readProjectInventory>>;
  readFailures: string[];
  modelCalls: number;
  processedThisRun: number;
  items: Array<Record<string, unknown>>;
  updates: Array<Record<string, unknown>>;
  conflicts: ReconciliationConflict[];
  recommendations: ReconciliationConflict[];
  noOps: number;
  persistence: boolean;
  complete: boolean;
  refusal?: string;
}): ReconciliationReport {
  const states = params.inventory.documents.map((doc) => {
    const state =
      params.job.documents[doc.documentId] ??
      ({
        documentId: doc.documentId,
        knowledgeBaseId: doc.knowledgeBaseId,
        name: doc.name,
        sourceHash: doc.sourceHash,
        contentChars: doc.contentChars,
        sectionsTotal: Math.max(0, Math.ceil(doc.contentChars / SECTION_CHARS)),
        sectionsDone: 0,
        nextSection: 0,
        outcome: 'identified' as const,
        classification: 'new' as const,
        analysisVersion: RECONCILIATION_ANALYSIS_VERSION,
        failedSections: [],
        attempts: {},
        evidenceCount: 0,
      } satisfies DocumentJobState);
    return { doc, state };
  });
  const removedStates = Object.values(params.job.documents).filter(
    (state) => !params.inventory.documents.some((doc) => doc.documentId === state.documentId)
  );
  const allStates = [...states.map((row) => row.state), ...removedStates];
  const fullyProcessed = allStates.filter((doc) => doc.outcome === 'analyzed').length;
  const partiallyProcessed = allStates.filter((doc) => doc.outcome === 'partially_analyzed').length;
  const skipped = allStates.filter((doc) => doc.outcome === 'skipped').length;
  const failed = allStates.filter((doc) => doc.outcome === 'failed').length;
  const pending = allStates.filter((doc) => hasRemainingWork(doc)).length;
  const remaining = pending;
  // Sections are the unit of "did we actually look?". A section that returned a
  // validated finding is NOT the same as one that returned none, and a section
  // never read is neither. The report states all three, so a model omission can
  // never read as "no issue exists anywhere".
  const activeHash = new Map(
    params.inventory.documents.map((doc) => [doc.documentId, doc.sourceHash])
  );
  const foundSections = new Set(
    (params.job.findings ?? [])
      .filter((finding) => activeHash.get(finding.documentId) === finding.sourceHash)
      .map((finding) => `${finding.documentId}#${finding.sectionIndex}`)
  );
  const sectionsAnalyzed = allStates.reduce(
    (sum, doc) => sum + Math.max(0, Math.min(doc.sectionsDone, doc.sectionsTotal)),
    0
  );
  const sectionsWithFindings = Math.min(sectionsAnalyzed, foundSections.size);
  const sectionsWithoutFindings = Math.max(0, sectionsAnalyzed - sectionsWithFindings);
  const outOfScope = new Set(['duplicate', 'wrong_project', 'removed']);
  const sectionsNotExamined = allStates.reduce((sum, doc) => {
    if (outOfScope.has(doc.classification)) return sum;
    return sum + Math.max(0, doc.sectionsTotal - doc.sectionsDone);
  }, 0);
  // A skipped document that is NOT legitimately out of scope (a pending
  // ingestion, a failed read) was not examined. That does not block the run from
  // being finished, but it does block a claim of FULL coverage. An instruction-
  // only file is out of scope for EVIDENCE: sanitisation proved it contains no
  // source text to analyze, and it is named in the report.
  const skippedInScope = allStates.filter(
    (doc) =>
      doc.outcome === 'skipped' &&
      !outOfScope.has(doc.classification) &&
      doc.classification !== 'prompt_injection'
  ).length;
  const complete =
    remaining === 0 &&
    failed === 0 &&
    partiallyProcessed === 0 &&
    params.inventory.failures.length === 0 &&
    params.persistence;
  const fullCoverage =
    complete &&
    partiallyProcessed === 0 &&
    params.classification.counts.pending_ingestion === 0 &&
    skippedInScope === 0;
  const deferredProposals =
    Math.max(0, params.items.length - 20) + Math.max(0, params.updates.length - 10);
  const injectionDocuments = new Set(
    params.classification.documents
      .filter((doc) => doc.classification === 'prompt_injection')
      .map((doc) => doc.documentId)
  );
  for (const doc of allStates) {
    if (doc.injectionSanitized) injectionDocuments.add(doc.documentId);
  }
  return {
    notebooks: params.inventory.notebooks.length,
    discovered: params.inventory.documents.length,
    newDocuments: params.classification.counts.new,
    revisedDocuments: params.classification.counts.revised,
    unchangedDocuments: params.classification.counts.unchanged,
    duplicateDocuments: params.classification.counts.duplicate,
    failedIngestion: params.classification.counts.failed_ingestion,
    pendingIngestion: params.classification.counts.pending_ingestion,
    wrongProject: params.classification.counts.wrong_project,
    promptInjection: injectionDocuments.size,
    removedDocuments: params.classification.counts.removed,
    fullyProcessed,
    partiallyProcessed,
    skipped,
    failed,
    pending,
    processedThisRun: params.processedThisRun,
    modelCalls: params.modelCalls,
    sectionsAnalyzed,
    sectionsWithFindings,
    sectionsWithoutFindings,
    sectionsNotExamined,
    proposedCreates: params.items.length,
    proposedUpdates: params.updates.length,
    conflicts: params.conflicts.length,
    recommendations: params.recommendations.length,
    noOps: params.noOps,
    deferredProposals,
    complete,
    fullCoverage,
    persistence: params.persistence,
    ...(params.refusal ? { refusal: params.refusal } : {}),
    readFailures: params.readFailures,
    documents: [
      ...states.map(({ doc, state }) => ({
        documentId: doc.documentId,
        name: doc.name,
        classification: state.classification,
        outcome: state.outcome,
        sectionsDone: state.sectionsDone,
        sectionsTotal: state.sectionsTotal,
        ...(state.reason ? { reason: state.reason } : {}),
      })),
      ...removedStates.map((state) => ({
        documentId: state.documentId,
        name: state.name,
        classification: 'removed' as const,
        outcome: state.outcome,
        sectionsDone: state.sectionsDone,
        sectionsTotal: state.sectionsTotal,
        ...(state.reason ? { reason: state.reason } : {}),
      })),
    ],
  };
}

export { documentOutcome, hasRemainingWork, remainingSections };
