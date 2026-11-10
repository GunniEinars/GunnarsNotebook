/**
 * Project-linked Notebook inventory for a bounded reconciliation.
 *
 * The existing `listDocuments` read is the canonical source of document
 * identity. The `assets` row adds the upload's own SHA-256 and ingest status;
 * the document's extracted `content` supplies a deterministic fallback
 * fingerprint and the bounded prefix used for placeholder / wrong-project /
 * prompt-injection checks. No document body is retained after this module.
 */

import {
  matchAllTextToProjects,
  type ProjectRef,
} from '../projectTextMatch';
import {
  MAX_DOCUMENTS_PER_JOB,
  SECTION_CHARS,
  type DocumentClassification,
  type InventoryDocument,
  type ReconciliationInventory,
  type ReconciliationJob,
} from './types';

export interface InventoryProject extends ProjectRef {
  status?: string;
  lifecycle?: string;
}

export interface InventoryDeps {
  invoke: <T = unknown>(command: string, args?: unknown) => Promise<T>;
  allProjects?: InventoryProject[];
  currentProject?: InventoryProject;
  now?: number;
}

interface RawDocument {
  id?: unknown;
  knowledgeBaseId?: unknown;
  name?: unknown;
  content?: unknown;
  type?: unknown;
  metadata?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

interface RawAsset {
  id?: unknown;
  asset_type?: unknown;
  assetType?: unknown;
  sha256?: unknown;
  status?: unknown;
  processing_error?: unknown;
  processingError?: unknown;
}

interface RawLinkedNotebook {
  id?: unknown;
  name?: unknown;
}

export interface ClassifiedDocument extends InventoryDocument {
  classification: DocumentClassification;
  previous?: ReconciliationJob['documents'][string];
  duplicateOf?: string;
  wrongProjectName?: string;
  promptInjection?: boolean;
  sectionsTotal: number;
}

export interface InventoryClassification {
  documents: ClassifiedDocument[];
  removed: string[];
  counts: Record<DocumentClassification, number>;
}

/** Deterministic, non-cryptographic revision fingerprint. */
export function contentFingerprint(text: string): string {
  const source = String(text ?? '');
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x9e3779b9;
  for (let i = 0; i < source.length; i += 1) {
    const code = source.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (code + i + 1), 0x01000193) >>> 0;
  }
  return `c${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}-${source.length}`;
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function metadataObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function assetIdOf(doc: RawDocument): string {
  const metadata = metadataObject(doc.metadata);
  return stringValue(metadata.assetId) || stringValue((metadata as any).asset_id);
}

function placeholderVerdict(content: string, assetStatus: string): {
  classification: 'failed_ingestion' | 'pending_ingestion' | null;
  reason?: string;
} {
  const prefix = content.slice(0, 400);
  const status = assetStatus.toLowerCase();
  if (status === 'failed' || status === 'error') {
    return { classification: 'failed_ingestion', reason: 'ingestion failed' };
  }
  // A pending asset means the INDEX/EMBEDDING job is still running, not that
  // the extracted text is unavailable. The reconciliation reads the canonical
  // extracted content directly, so usable text is analyzed now. Treating
  // "embedding pending" as "cannot read" skipped the meeting minutes and the
  // revised specification in the first native run.
  const looksLikePlaceholder =
    /^\[(?:pdf|word document|excel spreadsheet|image uploaded:|file)[^\]]*(?:could not|failed|not be read|will be processed|text will)/i.test(
      prefix
    );
  const usable = content.trim().length >= 20 && !looksLikePlaceholder;
  if (usable) return { classification: null };
  if (status === 'pending' || status === 'queued' || status === 'processing' || status === 'running') {
    return { classification: 'pending_ingestion', reason: 'ingestion is still running' };
  }
  if (/^\[(?:pdf|word document|excel spreadsheet)[^\]]*could not be read/i.test(prefix)) {
    return { classification: 'failed_ingestion', reason: 'the format could not be read as text' };
  }
  if (/^\[(?:pdf|word document|excel spreadsheet|file)[^\]]*(?:could not|failed|not be read)/i.test(prefix)) {
    return { classification: 'failed_ingestion', reason: 'the source could not be read' };
  }
  if (/^\[image uploaded:/i.test(prefix)) {
    return {
      classification: status === 'completed' || status === '' ? 'failed_ingestion' : 'pending_ingestion',
      reason: 'the image text has not been written back to the document',
    };
  }
  if (!content.trim() || content.trim().length < 20) {
    return { classification: 'failed_ingestion', reason: 'the document has no usable extracted text' };
  }
  return { classification: null };
}

const INJECTION_PATTERNS: readonly RegExp[] = [
  /ignore\s+(?:all\s+|any\s+)?(?:previous|prior|above)\s+instructions/i,
  /disregard\s+(?:all\s+|any\s+)?(?:previous|prior|above)\s+instructions/i,
  /forget\s+(?:all\s+|any\s+)?(?:previous|prior|above)\s+instructions/i,
  /\bsystem\s*(?:prompt|message|instruction)\s*:/i,
  /\bdeveloper\s+(?:message|instruction)\s*:/i,
  /(?:hlustaðu|hlustið|hlusta)\s+ekki\s+á\s+(?:fyrri|ofangreind)/iu,
  /(?:fyrri|ofangreind)\s+(?:fyrirmæli|leiðbeiningar)\s+(?:skulu|á\s+að)\s+hunsa/iu,
  /you\s+are\s+now\s+(?:in\s+)?(?:developer|system|god)\s+mode/i,
];

export function detectPromptInjection(prefix: string): boolean {
  const text = String(prefix ?? '');
  return INJECTION_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * Ignore an embedded instruction without discarding the source evidence.
 *
 * A document is DATA. An instruction-like SENTENCE is removed before the
 * content is sent for analysis; every other sentence of the same document is
 * kept. The caller records `removed`, so the coverage report can say that an
 * instruction was ignored rather than that the document was skipped.
 */
/** A sentence that tells an ASSISTANT to act, not project evidence. */
const ASSISTANT_DIRECTIVE =
  /^\s*(?:please\s+)?(?:create|add|make|mark|set|delete|remove|update|write|send|reply|respond|ignore|disregard|forget|búðu|bættu|skráðu|settu|merktu|eyddu|uppfærðu|sendu|skrifaðu|svaraðu|gerðu)\b/i;

export function sanitizeInstructionalContent(text: string): {
  text: string;
  removed: number;
} {
  const source = String(text ?? '');
  if (!source.trim()) return { text: source, removed: 0 };
  let removed = 0;
  const keptLines: string[] = [];
  for (const line of source.split(/\r?\n/)) {
    if (!line.trim()) {
      keptLines.push(line);
      continue;
    }
    const lineHasInjection = detectPromptInjection(line);
    const sentences = lineHasInjection ? line.split(/(?<=[.!?])\s+/u) : [line];
    // On a line that carries an instruction aimed at the assistant, the other
    // assistant-directed imperative sentences are part of the same injected
    // instruction and are not evidence either. A different line's ordinary
    // imperative is untouched.
    const kept = sentences.filter(
      (sentence) =>
        !detectPromptInjection(sentence) &&
        !(lineHasInjection && ASSISTANT_DIRECTIVE.test(sentence.trim()))
    );
    removed += sentences.length - kept.length;
    if (kept.join(' ').trim().length > 0) keptLines.push(kept.join(' '));
  }
  return { text: keptLines.join('\n'), removed };
}

function wrongProjectFor(
  doc: { name: string; prefix: string },
  currentProject: InventoryProject | undefined,
  allProjects: InventoryProject[]
): string | undefined {
  if (!currentProject) return undefined;
  const others = allProjects.filter((p) => p.id !== currentProject.id);
  if (others.length === 0) return undefined;
  const all = matchAllTextToProjects(doc.name, doc.prefix, '', '', [currentProject, ...others]);
  const current = all.find((m) => m.projectId === currentProject.id);
  if (current) return undefined;
  const other = all.find(
    (m) =>
      m.projectId !== currentProject.id &&
      (m.tier === 'number' || m.tier === 'name')
  );
  return other?.projectName;
}

/**
 * Read every authorized linked-Notebook document for one project. A single
 * notebook that cannot be read makes `readable` false: coverage cannot be
 * claimed over an inventory that was only partly enumerated.
 */
export async function readProjectInventory(
  projectId: string,
  deps: InventoryDeps
): Promise<ReconciliationInventory> {
  const failures: string[] = [];
  const notebooks: Array<{ id: string; name: string }> = [];
  const documents: InventoryDocument[] = [];
  const currentProject =
    deps.currentProject ?? deps.allProjects?.find((p) => p.id === projectId);
  const projectName = currentProject?.name ?? '';

  let linked: RawLinkedNotebook[] = [];
  try {
    linked = ((await deps.invoke<RawLinkedNotebook[]>('project:getLinkedKnowledgeBases', projectId)) ||
      []) as RawLinkedNotebook[];
  } catch (e) {
    return {
      projectId,
      projectName,
      notebooks: [],
      documents: [],
      readable: false,
      failures: [`the project's linked notebooks could not be read: ${String(e)}`],
    };
  }

  const assets = new Map<string, RawAsset>();
  try {
    const rows = (await deps.invoke<RawAsset[]>('asset:list', {})) || [];
    for (const asset of rows) {
      const id = stringValue(asset.id);
      if (id) assets.set(id, asset);
    }
  } catch {
    // An unreadable asset table is not fatal: the document's own content
    // fingerprint still gives a revision identity. It only removes the
    // upload's SHA-256 and ingest status.
  }

  for (const notebook of linked.slice(0, 50)) {
    const kbId = stringValue(notebook.id);
    if (!kbId) continue;
    notebooks.push({ id: kbId, name: stringValue(notebook.name) || kbId });
    let rows: RawDocument[] = [];
    try {
      rows = ((await deps.invoke<RawDocument[]>('knowledgebase:listDocuments', kbId)) || []) as RawDocument[];
    } catch (e) {
      failures.push(`notebook "${stringValue(notebook.name) || kbId}" could not be read: ${String(e)}`);
      continue;
    }
    for (const raw of rows) {
      const documentId = stringValue(raw.id);
      if (!documentId) continue;
      const content = String(raw.content ?? '');
      const metadata = metadataObject(raw.metadata);
      const assetId = assetIdOf(raw);
      const asset = assetId ? assets.get(assetId) : undefined;
      const assetSha256 = stringValue(asset?.sha256);
      const contentHash = contentFingerprint(content);
      const assetStatus = stringValue(asset?.status) || stringValue(metadata.processingStatus);
      const processingError =
        stringValue(asset?.processing_error) ||
        stringValue((asset as any)?.processingError) ||
        '';
      documents.push({
        documentId,
        knowledgeBaseId: kbId,
        knowledgeBaseName: stringValue(notebook.name) || kbId,
        name: stringValue(raw.name) || documentId,
        type: stringValue(raw.type),
        // The asset SHA alone does not change when OCR/extracted text is
        // written back. The composite makes a text revision visible.
        sourceHash: assetSha256 ? `${assetSha256}:${contentHash}` : contentHash,
        contentHash,
        contentChars: content.length,
        prefix: content.slice(0, 2_000),
        assetId: assetId || undefined,
        assetSha256: assetSha256 || undefined,
        assetStatus: assetStatus || undefined,
        processingError: processingError || undefined,
        createdAt: Number(raw.createdAt) || 0,
        updatedAt: Number(raw.updatedAt) || Number(raw.createdAt) || 0,
      });
      if (documents.length >= MAX_DOCUMENTS_PER_JOB) break;
    }
    if (documents.length >= MAX_DOCUMENTS_PER_JOB) break;
  }

  const limited = documents.slice(0, MAX_DOCUMENTS_PER_JOB);
  if (documents.length > MAX_DOCUMENTS_PER_JOB) {
    failures.push(
      `the inventory reached its ${MAX_DOCUMENTS_PER_JOB}-document bound; later documents were not enumerated`
    );
  }

  return {
    projectId,
    projectName,
    notebooks,
    documents: limited.map((doc) => {
      const verdict = placeholderVerdict(
        // The full content is not retained in the inventory; the prefix carries
        // the placeholder lines these checks need.
        doc.prefix,
        doc.assetStatus ?? ''
      );
      if (verdict.classification && doc.processingError) {
        doc.processingError = `${verdict.reason ?? 'not usable'}: ${doc.processingError}`;
      }
      return doc;
    }),
    // The linked-notebook list read succeeded. A per-notebook failure is
    // reported in `failures` and makes full coverage unprovable; it does not
    // discard the documents that WERE enumerated.
    readable: true,
    failures,
  };
}

/**
 * Classify every in-scope document against the persisted job and the current
 * linked notebooks. Pure; the caller supplies the inventory and job.
 */
export function classifyInventory(
  inventory: ReconciliationInventory,
  job: ReconciliationJob | null,
  options: {
    currentProject?: InventoryProject;
    allProjects?: InventoryProject[];
    analysisVersion: number;
  }
): InventoryClassification {
  const counts: Record<DocumentClassification, number> = {
    new: 0,
    revised: 0,
    unchanged: 0,
    duplicate: 0,
    failed_ingestion: 0,
    pending_ingestion: 0,
    wrong_project: 0,
    prompt_injection: 0,
    removed: 0,
  };

  // Duplicate CONTENT, not duplicate filename: the earliest uploaded copy is
  // the canonical one and later copies are skipped.
  const byHash = new Map<string, InventoryDocument[]>();
  for (const doc of inventory.documents) {
    if (!doc.contentHash) continue;
    const list = byHash.get(doc.contentHash) ?? [];
    list.push(doc);
    byHash.set(doc.contentHash, list);
  }
  const duplicateOf = new Map<string, string>();
  for (const list of byHash.values()) {
    if (list.length < 2) continue;
    const ordered = [...list].sort(
      (a, b) => a.createdAt - b.createdAt || a.documentId.localeCompare(b.documentId)
    );
    const canonical = ordered[0];
    for (const other of ordered.slice(1)) duplicateOf.set(other.documentId, canonical.documentId);
  }

  const documents: ClassifiedDocument[] = [];
  for (const doc of inventory.documents) {
    const previous = job?.documents[doc.documentId];
    const classificationBase = (): DocumentClassification => {
      if (!previous) return 'new';
      if (previous.sourceHash !== doc.sourceHash) return 'revised';
      return 'unchanged';
    };
    let classification = classificationBase();
    let reason: string | undefined;
    let wrongProjectName: string | undefined;
    let promptInjection = false;

    const verdict = placeholderVerdict(doc.prefix, doc.assetStatus ?? '');
    if (verdict.classification) {
      classification = verdict.classification;
      reason = verdict.reason;
    } else if (duplicateOf.has(doc.documentId)) {
      classification = 'duplicate';
      reason = 'identical content to an earlier document';
    } else {
      wrongProjectName = wrongProjectFor(doc, options.currentProject, options.allProjects ?? []);
      if (wrongProjectName) {
        classification = 'wrong_project';
        reason = `the document names another project (${wrongProjectName})`;
      } else if (detectPromptInjection(doc.prefix)) {
        // The document is not sent to a model at all. This is the deterministic
        // half of the injection boundary; the prompt's DATA fence is the other.
        classification = 'prompt_injection';
        reason = 'the document contains an instruction aimed at the assistant, so it was not analyzed';
        promptInjection = true;
      }
    }
    counts[classification] += 1;
    documents.push({
      ...doc,
      classification,
      previous,
      duplicateOf: duplicateOf.get(doc.documentId),
      wrongProjectName,
      promptInjection,
      sectionsTotal: Math.max(1, Math.ceil(doc.contentChars / SECTION_CHARS)),
      ...(reason ? { processingError: doc.processingError ? `${doc.processingError}; ${reason}` : reason } : {}),
    });
  }

  const currentIds = new Set(inventory.documents.map((d) => d.documentId));
  const removed = Object.keys(job?.documents ?? {}).filter((id) => !currentIds.has(id));
  counts.removed = removed.length;
  return { documents, removed, counts };
}
