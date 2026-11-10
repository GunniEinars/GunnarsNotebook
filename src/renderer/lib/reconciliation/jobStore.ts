/**
 * Durable reconciliation progress in the existing `app_state` store.
 *
 * The coverage record must survive a restart, so a long document set can be
 * resumed without the owner naming the remaining files. It stores document ids,
 * hashes, section offsets and validated findings — never document bodies.
 */

import { appWarn } from '../../store/useLogStore';
import {
  MAX_CONFLICTS_PER_JOB,
  MAX_DOCUMENTS_PER_JOB,
  MAX_FINDINGS_PER_JOB,
  MAX_SECTION_ATTEMPTS,
  RECONCILIATION_ANALYSIS_VERSION,
  RECONCILIATION_JOB_KEY_PREFIX,
  RECONCILIATION_VERSION,
  type DocumentJobState,
  type ReconciliationFinding,
  type ReconciliationJob,
} from './types';

export interface JobStoreDeps {
  invoke: <T = unknown>(command: string, args?: unknown) => Promise<T>;
}

export function reconciliationJobKey(conversationId: string, projectId: string): string {
  // Conversation-scoped because a proposal set is applied from a conversation;
  // project-scoped because two projects must never share a coverage record.
  return `${RECONCILIATION_JOB_KEY_PREFIX}${conversationId}:${projectId}`;
}

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function boundedString(value: unknown, max: number): string {
  const text = typeof value === 'string' ? value.trim() : '';
  return text.length > max ? text.slice(0, max) : text;
}

function sanitizeDocument(raw: unknown): DocumentJobState | null {
  const value = objectValue(raw);
  const documentId = boundedString(value.documentId, 120);
  if (!documentId) return null;
  const attempts = objectValue(value.attempts);
  return {
    documentId,
    knowledgeBaseId: boundedString(value.knowledgeBaseId, 120),
    name: boundedString(value.name, 400),
    sourceHash: boundedString(value.sourceHash, 160),
    contentChars: Math.max(0, Number(value.contentChars) || 0),
    sectionsTotal: Math.max(0, Number(value.sectionsTotal) || 0),
    sectionsDone: Math.max(0, Number(value.sectionsDone) || 0),
    nextSection: Math.max(0, Number(value.nextSection) || 0),
    outcome:
      value.outcome === 'analyzed' ||
      value.outcome === 'partially_analyzed' ||
      value.outcome === 'skipped' ||
      value.outcome === 'failed' ||
      value.outcome === 'parsed'
        ? value.outcome
        : 'identified',
    classification:
      value.classification === 'new' ||
      value.classification === 'revised' ||
      value.classification === 'unchanged' ||
      value.classification === 'duplicate' ||
      value.classification === 'failed_ingestion' ||
      value.classification === 'pending_ingestion' ||
      value.classification === 'wrong_project' ||
      value.classification === 'prompt_injection' ||
      value.classification === 'removed'
        ? value.classification
        : 'new',
    reason: boundedString(value.reason, 240) || undefined,
    analyzedAt: Number(value.analyzedAt) || undefined,
    analysisVersion: Number(value.analysisVersion) || 0,
    failedSections: Array.isArray(value.failedSections)
      ? value.failedSections
          .map((v) => Number(v))
          .filter((v) => Number.isInteger(v) && v >= 0)
          .slice(0, 200)
      : [],
    attempts: Object.fromEntries(
      Object.entries(attempts)
        .slice(0, 200)
        .map(([key, count]) => [key, Math.max(0, Math.min(10, Number(count) || 0))])
    ),
    evidenceCount: Math.max(0, Number(value.evidenceCount) || 0),
    lastError: boundedString(value.lastError, 240) || undefined,
    ...(value.injectionSanitized === true ? { injectionSanitized: true } : {}),
  };
}

function sanitizeFinding(raw: unknown): ReconciliationFinding | null {
  const value = objectValue(raw);
  const documentId = boundedString(value.documentId, 120);
  const fingerprint = boundedString(value.fingerprint, 400);
  if (!documentId || !fingerprint) return null;
  const kind = value.kind;
  if (
    kind !== 'task_create' &&
    kind !== 'task_update' &&
    kind !== 'conflict' &&
    kind !== 'recommendation' &&
    kind !== 'information' &&
    kind !== 'belongs_to_other_project'
  ) {
    return null;
  }
  return {
    kind,
    title: boundedString(value.title, 200) || undefined,
    targetTitle: boundedString(value.targetTitle, 200) || undefined,
    create: value.create && typeof value.create === 'object' && !Array.isArray(value.create)
      ? (value.create as Record<string, unknown>)
      : undefined,
    changes: value.changes && typeof value.changes === 'object' && !Array.isArray(value.changes)
      ? (value.changes as Record<string, unknown>)
      : undefined,
    excerpt: boundedString(value.excerpt, 1_000),
    sourceClass:
      value.sourceClass === 'authoritative' || value.sourceClass === 'conflicting'
        ? value.sourceClass
        : 'unverified',
    confidence:
      value.confidence === 'confirmed' || value.confidence === 'likely'
        ? value.confidence
        : 'uncertain',
    reason: boundedString(value.reason, 500) || undefined,
    ownerAmbiguous: value.ownerAmbiguous === true || undefined,
    documentId,
    documentName: boundedString(value.documentName, 400),
    sourceHash: boundedString(value.sourceHash, 160),
    sectionIndex: Math.max(0, Number(value.sectionIndex) || 0),
    targetUpdatedAt: Number(value.targetUpdatedAt) || undefined,
    fingerprint,
  };
}

export function parseReconciliationJob(
  raw: string | null | undefined,
  conversationId: string,
  projectId: string
): ReconciliationJob | null {
  if (!raw) return null;
  try {
    const parsed = objectValue(JSON.parse(raw));
    if (Number(parsed.version) !== RECONCILIATION_VERSION) return null;
    if (String(parsed.conversationId ?? '') !== conversationId) return null;
    if (String(parsed.projectId ?? '') !== projectId) return null;
    const documentsRaw = objectValue(parsed.documents);
    const documents: Record<string, DocumentJobState> = {};
    for (const [id, value] of Object.entries(documentsRaw).slice(0, MAX_DOCUMENTS_PER_JOB)) {
      const doc = sanitizeDocument(value);
      if (doc && doc.documentId === id) documents[id] = doc;
    }
    const findings = Array.isArray(parsed.findings)
      ? parsed.findings
          .map(sanitizeFinding)
          .filter((f): f is ReconciliationFinding => !!f)
          .slice(0, MAX_FINDINGS_PER_JOB)
      : [];
    return {
      version: RECONCILIATION_VERSION,
      analysisVersion: Number(parsed.analysisVersion) || 0,
      conversationId,
      projectId,
      projectName: boundedString(parsed.projectName, 400),
      createdAt: Number(parsed.createdAt) || Date.now(),
      updatedAt: Number(parsed.updatedAt) || Date.now(),
      runCount: Math.max(0, Number(parsed.runCount) || 0),
      documents,
      findings,
      proposalSetId: boundedString(parsed.proposalSetId, 120) || undefined,
    };
  } catch {
    return null;
  }
}

export async function loadReconciliationJob(
  deps: JobStoreDeps,
  conversationId: string,
  projectId: string
): Promise<ReconciliationJob | null> {
  try {
    const raw = await deps.invoke<string | null>('appState:get', {
      key: reconciliationJobKey(conversationId, projectId),
    });
    return parseReconciliationJob(raw, conversationId, projectId);
  } catch (e) {
    appWarn('[Reconciliation]', 'Could not read the reconciliation coverage record', {
      error: String(e),
    });
    return null;
  }
}

export function reconcileJobVersion(job: ReconciliationJob): ReconciliationJob {
  if (job.analysisVersion === RECONCILIATION_ANALYSIS_VERSION) return job;
  // A logic change invalidates prior analysis but never the canonical project
  // state: each analyzed document becomes pending again on its current hash.
  return {
    ...job,
    analysisVersion: RECONCILIATION_ANALYSIS_VERSION,
    documents: Object.fromEntries(
      Object.entries(job.documents).map(([id, doc]) => [
        id,
        doc.outcome === 'analyzed' || doc.outcome === 'partially_analyzed'
          ? {
              ...doc,
              outcome: 'parsed' as const,
              sectionsDone: 0,
              nextSection: 0,
              failedSections: [],
              attempts: {},
              lastError: undefined,
            }
          : doc,
      ])
    ),
    // Findings from the old analysis are not re-proposed; the documents are
    // re-read. This avoids a stale finding surviving a contract change.
    findings: [],
  };
}

export function mergeFindings(
  job: ReconciliationJob,
  findings: readonly ReconciliationFinding[],
  sourceHashByDocument: ReadonlyMap<string, string>,
  activeDocumentIds?: ReadonlySet<string>
): ReconciliationJob {
  const kept = job.findings.filter((finding) => {
    if (activeDocumentIds && !activeDocumentIds.has(finding.documentId)) return false;
    const currentHash = sourceHashByDocument.get(finding.documentId);
    // A revised document's old findings are stale; an absent document's are
    // removed. A finding for a doc still on the same hash is kept.
    return currentHash !== undefined && currentHash === finding.sourceHash;
  });
  const seen = new Set(kept.map((f) => f.fingerprint));
  const merged = [...kept];
  for (const finding of findings) {
    if (seen.has(finding.fingerprint)) continue;
    seen.add(finding.fingerprint);
    merged.push(finding);
    if (merged.length >= MAX_FINDINGS_PER_JOB) break;
  }
  return { ...job, findings: merged };
}

export function sanitizeConflicts(
  conflicts: readonly ReconciliationFinding[],
  max = MAX_CONFLICTS_PER_JOB
): ReconciliationFinding[] {
  return conflicts.slice(0, max);
}

export async function saveReconciliationJob(
  deps: JobStoreDeps,
  job: ReconciliationJob
): Promise<boolean> {
  try {
    await deps.invoke('appState:set', {
      key: reconciliationJobKey(job.conversationId, job.projectId),
      value: JSON.stringify(job),
    });
    return true;
  } catch (e) {
    appWarn('[Reconciliation]', 'Could not persist the reconciliation coverage record', {
      error: String(e),
    });
    return false;
  }
}

/**
 * The exact continuation cues the report offers. Deliberately a CLOSED set: a
 * bare "continue" is accepted only when an unfinished reconciliation job exists
 * for this conversation and project, which the caller checks separately.
 */
export function isReconciliationContinuationCue(message: string): boolean {
  const text = String(message ?? '').trim();
  return /^(?:haltu\s+áfram(?:\s+með\s+(?:skjölin|skjölunum|verkefnið))?|halt\s+áfram|continue(?:\s+the\s+reconciliation|\s+with\s+the\s+documents)?|kláraðu|klaradu|rest|næsta\s+lota|naesta\s+lota|next\s+batch)[.!]?$/iu.test(
    text
  );
}

function hasWork(doc: DocumentJobState): boolean {
  if (doc.outcome === 'analyzed' || doc.outcome === 'skipped' || doc.outcome === 'failed') return false;
  if (doc.sectionsTotal === 0) return true;
  if (doc.nextSection < doc.sectionsTotal) return true;
  return doc.failedSections.some((index) => (doc.attempts[String(index)] ?? 0) < MAX_SECTION_ATTEMPTS);
}

/** Is there an unfinished reconciliation for this exact conversation + project? */
export async function hasIncompleteReconciliationJob(
  deps: JobStoreDeps,
  conversationId: string,
  projectId: string
): Promise<boolean> {
  const job = await loadReconciliationJob(deps, conversationId, projectId);
  if (!job) return false;
  return Object.values(job.documents).some(hasWork);
}
