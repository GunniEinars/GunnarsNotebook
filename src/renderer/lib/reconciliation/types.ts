/**
 * MULTI-DOCUMENT PROJECT RECONCILIATION — domain types.
 *
 * This is a bounded COVERAGE layer over the existing document/chunk pipeline and
 * the existing proposal system, not a second RAG engine. It records what was
 * actually read, against which canonical document revision, and what remains.
 * Document bodies are never persisted here; only ids, hashes, offsets and the
 * reviewed findings.
 */

export const RECONCILIATION_VERSION = 1;
export const RECONCILIATION_ANALYSIS_VERSION = 1;
export const RECONCILIATION_JOB_KEY_PREFIX = 'atlas_reconciliation_v1:';
export const SECTION_CHARS = 12_000;
export const SECTION_OVERLAP_CHARS = 500;
export const MAX_SECTION_ATTEMPTS = 2;
export const MAX_FINDINGS_PER_JOB = 300;
export const MAX_CONFLICTS_PER_JOB = 100;
export const MAX_DOCUMENTS_PER_JOB = 500;
export const DEFAULT_MAX_MODEL_CALLS = 6;
export const DEFAULT_MAX_WALL_MS = 75_000;

/** How a document's coverage stands, independent of whether it produced changes. */
export type DocumentOutcome =
  | 'identified'
  | 'parsed'
  | 'analyzed'
  | 'partially_analyzed'
  | 'skipped'
  | 'failed';

/** Why this document is (or is not) in the current work set. */
export type DocumentClassification =
  | 'new'
  | 'revised'
  | 'unchanged'
  | 'duplicate'
  | 'failed_ingestion'
  | 'pending_ingestion'
  | 'wrong_project'
  | 'prompt_injection'
  | 'removed';

export interface InventoryDocument {
  documentId: string;
  knowledgeBaseId: string;
  knowledgeBaseName: string;
  name: string;
  type: string;
  /** Asset SHA-256 + extracted-text fingerprint; a text change is a revision. */
  sourceHash: string;
  /** Extracted-text-only fingerprint used for duplicate-content detection. */
  contentHash: string;
  contentChars: number;
  /** Bounded prefix used only for project/placeholder/injection checks. */
  prefix: string;
  assetId?: string;
  assetSha256?: string;
  assetStatus?: string;
  processingError?: string;
  createdAt: number;
  updatedAt: number;
}

export interface ReconciliationInventory {
  projectId: string;
  projectName: string;
  notebooks: Array<{ id: string; name: string }>;
  documents: InventoryDocument[];
  readable: boolean;
  failures: string[];
}

export interface DocumentJobState {
  documentId: string;
  knowledgeBaseId: string;
  name: string;
  sourceHash: string;
  contentChars: number;
  sectionsTotal: number;
  sectionsDone: number;
  /** Next section index to process. */
  nextSection: number;
  outcome: DocumentOutcome;
  classification: DocumentClassification;
  reason?: string;
  analyzedAt?: number;
  analysisVersion: number;
  /** Section indexes that failed their bounded retries. */
  failedSections: number[];
  attempts: Record<string, number>;
  evidenceCount: number;
  lastError?: string;
  /** An instruction aimed at the assistant was removed before analysis. */
  injectionSanitized?: boolean;
}

export type FindingKind =
  | 'task_create'
  | 'task_update'
  | 'conflict'
  | 'recommendation'
  | 'information'
  | 'belongs_to_other_project';

export type FindingConfidence = 'confirmed' | 'likely' | 'uncertain';
export type FindingSourceClass = 'authoritative' | 'unverified' | 'conflicting';

export interface ReconciliationFinding {
  kind: FindingKind;
  /** Create or report title. */
  title?: string;
  /** Existing task title for an update. */
  targetTitle?: string;
  /** Create payload fields (only the task create vocabulary). */
  create?: Record<string, unknown>;
  /** Update fields (only the task update vocabulary). */
  changes?: Record<string, unknown>;
  excerpt: string;
  sourceClass: FindingSourceClass;
  confidence: FindingConfidence;
  reason?: string;
  /** The model reported more than one person for this finding. */
  ownerAmbiguous?: boolean;
  documentId: string;
  documentName: string;
  sourceHash: string;
  sectionIndex: number;
  /** The target row's `updatedAt` when the app attached this finding. */
  targetUpdatedAt?: number;
  fingerprint: string;
}

export interface ReconciliationConflict {
  kind: 'conflict' | 'ambiguous' | 'recommendation' | 'needs_decision' | 'information';
  title: string;
  detail: string;
  documentId?: string;
  documentName?: string;
  excerpt?: string;
  field?: string;
  values?: string[];
}

export interface ReconciliationJob {
  version: number;
  analysisVersion: number;
  conversationId: string;
  projectId: string;
  projectName: string;
  createdAt: number;
  updatedAt: number;
  runCount: number;
  documents: Record<string, DocumentJobState>;
  findings: ReconciliationFinding[];
  proposalSetId?: string;
  lastReport?: ReconciliationReport;
}

export interface ReconciliationReport {
  notebooks: number;
  discovered: number;
  newDocuments: number;
  revisedDocuments: number;
  unchangedDocuments: number;
  duplicateDocuments: number;
  failedIngestion: number;
  pendingIngestion: number;
  wrongProject: number;
  promptInjection: number;
  removedDocuments: number;
  fullyProcessed: number;
  partiallyProcessed: number;
  skipped: number;
  failed: number;
  pending: number;
  processedThisRun: number;
  modelCalls: number;
  /** Sections the model actually read and returned a valid answer for. */
  sectionsAnalyzed: number;
  /** Analyzed sections that produced at least one validated finding. */
  sectionsWithFindings: number;
  /** Analyzed sections that produced none — "no issue detected HERE". */
  sectionsWithoutFindings: number;
  /** Sections that could not be examined (failed / not reached). */
  sectionsNotExamined: number;
  conflicts: number;
  recommendations: number;
  noOps: number;
  proposedCreates: number;
  proposedUpdates: number;
  deferredProposals: number;
  complete: boolean;
  /** True only when every in-scope document was fully analyzed on its current revision. */
  fullCoverage: boolean;
  persistence: boolean;
  refusal?: string;
  readFailures: string[];
  documents: Array<{
    documentId: string;
    name: string;
    classification: DocumentClassification;
    outcome: DocumentOutcome;
    sectionsDone: number;
    sectionsTotal: number;
    reason?: string;
  }>;
}

/**
 * The app-authored completion contract the chat persists and renders.
 *
 * It is derived ONLY from the durable job/report, never from model prose, and
 * it is bounded so a 35-document run does not put the whole register into every
 * chat message. `refreshState` is the operator-facing answer to "is the project
 * refreshed?":
 *   complete — every in-scope document analyzed on its current revision;
 *   partial  — the run completed its work but some evidence was not examined;
 *   blocked  — the run could not proceed (refusal, unreadable source, or the
 *              coverage record could not be saved).
 */
export type ReconciliationRefreshState = 'complete' | 'partial' | 'blocked';

export interface ReconciliationCoverageDocument {
  documentId: string;
  name: string;
  classification: DocumentClassification;
  outcome: DocumentOutcome;
  sectionsDone: number;
  sectionsTotal: number;
  reason?: string;
}

export interface ReconciliationCoverageSummary {
  generatedAt: number;
  projectId: string;
  projectName: string;
  refreshState: ReconciliationRefreshState;
  notebooks: number;
  discovered: number;
  newDocuments: number;
  revisedDocuments: number;
  unchangedDocuments: number;
  duplicateDocuments: number;
  failedIngestion: number;
  pendingIngestion: number;
  wrongProject: number;
  promptInjection: number;
  removedDocuments: number;
  fullyProcessed: number;
  partiallyProcessed: number;
  skipped: number;
  failed: number;
  pending: number;
  sectionsAnalyzed: number;
  sectionsWithFindings: number;
  sectionsWithoutFindings: number;
  sectionsNotExamined: number;
  conflicts: number;
  recommendations: number;
  noOps: number;
  proposedCreates: number;
  proposedUpdates: number;
  deferredProposals: number;
  complete: boolean;
  fullCoverage: boolean;
  persistence: boolean;
  continueAvailable: boolean;
  refusal?: string;
  readFailures: string[];
  /** Only documents that are NOT fully analyzed (bounded). */
  documentsNotAnalyzed: ReconciliationCoverageDocument[];
  /** Documents that could not be fully analyzed but are not already listed. */
  unresolved: ReconciliationConflict[];
  recommendationsList: ReconciliationConflict[];
}

/** Canonical records the approved plan actually wrote, read from tool results. */
export interface ReconciliationAppliedSummary {
  created: number;
  existing: number;
  blocked: number;
  updated: number;
  refused: number;
  /** True when at least one canonical row was created or updated. */
  applied: boolean;
}

export interface ReconciliationRunResult {
  ok: boolean;
  refusal?: string;
  items: Array<Record<string, unknown>>;
  updates: Array<Record<string, unknown>>;
  conflicts: ReconciliationConflict[];
  recommendations: ReconciliationConflict[];
  report: ReconciliationReport;
  job: ReconciliationJob | null;
  persistence: boolean;
}

export function emptyReport(partial: Partial<ReconciliationReport> = {}): ReconciliationReport {
  const base: ReconciliationReport = {
    notebooks: 0,
    discovered: 0,
    newDocuments: 0,
    revisedDocuments: 0,
    unchangedDocuments: 0,
    duplicateDocuments: 0,
    failedIngestion: 0,
    pendingIngestion: 0,
    wrongProject: 0,
    promptInjection: 0,
    removedDocuments: 0,
    fullyProcessed: 0,
    partiallyProcessed: 0,
    skipped: 0,
    failed: 0,
    pending: 0,
    processedThisRun: 0,
    modelCalls: 0,
    sectionsAnalyzed: 0,
    sectionsWithFindings: 0,
    sectionsWithoutFindings: 0,
    sectionsNotExamined: 0,
    conflicts: 0,
    recommendations: 0,
    noOps: 0,
    proposedCreates: 0,
    proposedUpdates: 0,
    deferredProposals: 0,
    complete: false,
    fullCoverage: false,
    persistence: true,
    readFailures: [],
    documents: [],
  };
  return { ...base, ...partial, documents: partial.documents ?? base.documents };
}

export function emptyJob(params: {
  conversationId: string;
  projectId: string;
  projectName: string;
  now: number;
}): ReconciliationJob {
  return {
    version: RECONCILIATION_VERSION,
    analysisVersion: RECONCILIATION_ANALYSIS_VERSION,
    conversationId: params.conversationId,
    projectId: params.projectId,
    projectName: params.projectName,
    createdAt: params.now,
    updatedAt: params.now,
    runCount: 0,
    documents: {},
    findings: [],
  };
}
