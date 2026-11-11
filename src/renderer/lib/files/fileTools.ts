/**
 * ONE ATLAS professional file tools — the renderer half (2026-11-10).
 *
 * One client for the ONE bounded Rust worker, one filing path, one Work Product
 * link. Every tool handler in `toolExecutor` calls `runProfessionalFileOperation`
 * rather than re-implementing "write a file, add a document, verify it".
 *
 * The worker returns verified facts. This module never turns a model's prose
 * into a file fact, never files a file the worker did not produce, and never
 * reports success before the Notebook row is read back.
 */

import type { ArtifactBlock } from '../artifacts/blocks';
import { newBlockId } from '../artifacts/blocks';
import { artifactService, type ArtifactDetail, type SourceManifestEntry } from '../artifacts/service';
import { ipc } from '../ipc';
import { tauriAdapter } from '../tauriAdapter';
import { DATA_CHANGED_EVENT } from '../constants';
import type { ProjectFileSource } from './projectDocuments';

/** The same event the executor emits; dispatched directly to avoid importing
 *  `toolExecutor` back into this module (the executor imports US). */
function announceKnowledgeBaseChange(id: string): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(DATA_CHANGED_EVENT, {
        detail: { type: 'knowledgebase', action: 'create', id },
      })
    );
  }
}

export interface FileToolRequest {
  operation: string;
  projectId: string;
  sourceDocumentIds: string[];
  params: Record<string, unknown>;
  outputName?: string;
}

export interface WorkerOutputFile {
  name: string;
  bytes: number;
  sha256: string;
  mime: string;
  base64: string;
}

export interface FileToolResult {
  ok: boolean;
  code?: string;
  reason?: string;
  operation?: string;
  files?: WorkerOutputFile[];
  facts?: Record<string, any>;
  checks?: Record<string, any>;
  warnings?: string[];
  sourceSha256?: Record<string, string>;
  worker?: { kind?: string; packaged?: boolean };
  elapsedMs?: number;
}

export interface FileToolsEnvironment {
  ok: boolean;
  packaged: boolean;
  python: string | null;
  office: { word?: boolean; excel?: boolean; powerpoint?: boolean };
  code?: string;
  reason?: string;
}

export async function executeFileTool(request: FileToolRequest): Promise<FileToolResult> {
  try {
    return (await tauriAdapter.invoke<FileToolResult>('file_tools_execute', {
      data: {
        operation: request.operation,
        projectId: request.projectId,
        sourceDocumentIds: request.sourceDocumentIds,
        params: request.params ?? {},
        outputName: request.outputName,
      },
    })) ?? { ok: false, code: 'empty_result', reason: 'The file worker returned no result.' };
  } catch (e: any) {
    return {
      ok: false,
      code: 'worker_unreachable',
      reason: `The file worker could not be reached: ${e?.message || String(e)}.`,
    };
  }
}

export async function readFileToolsEnvironment(): Promise<FileToolsEnvironment> {
  try {
    return await tauriAdapter.invoke<FileToolsEnvironment>('file_tools_environment');
  } catch (e: any) {
    return {
      ok: false,
      packaged: false,
      python: null,
      office: {},
      code: 'environment_unreadable',
      reason: e?.message || String(e),
    };
  }
}

// ── Format labels and app-authored facts ────────────────────────────────────
const FORMAT_LABEL: Record<string, string> = {
  pdf: 'PDF',
  docx: 'Word',
  xlsx: 'Excel',
  pptx: 'PowerPoint',
  png: 'mynd',
  jpg: 'mynd',
  jpeg: 'mynd',
  webp: 'mynd',
};

export function formatLabel(format: string): string {
  return FORMAT_LABEL[String(format ?? '').toLowerCase()] ?? String(format ?? 'skrá').toUpperCase();
}

function extOf(name: string): string {
  return (/\.([a-z0-9]{1,8})$/i.exec(String(name ?? ''))?.[1] ?? '').toLowerCase();
}

function kbOf(bytes: number): number {
  return Math.max(1, Math.round(Number(bytes || 0) / 1024));
}

function checkLine(checks: Record<string, any> | undefined): string {
  if (!checks) return '';
  const labels: Array<[string, string]> = [
    ['opened', 'skrá opnast'],
    ['opens', 'skrá opnast'],
    ['pageCountPreserved', 'síðufjöldi varðveittur'],
    ['pageSizePreserved', 'síðustærð varðveitt'],
    ['originalTextPreserved', 'upprunalegt efni varðveitt'],
    ['annotationTextPresent', 'merking á síðu'],
    ['renderChanged', 'sjáanleg breyting'],
    ['textPresent', 'efni staðfest'],
    ['originalContentPreserved', 'upprunalegu efni haldið'],
    ['formulasValid', 'formúlur gildar'],
    ['titleTextPresent', 'titlar á kynningu'],
    ['sourceUnchanged', 'upprunaleg skrá óbreytt'],
    ['contentChanged', 'sjáanleg breyting'],
    ['annotationApplied', 'merking beitt'],
    ['regionVerified', 'merking á réttum stað'],
    ['colorVerified', 'litur staðfestur'],
    ['frameVerified', 'rammi á réttum stað'],
    ['textApplied', 'texti staðfestur'],
  ];
  const passed = labels
    .filter(([key]) => checks[key] === true)
    .map(([, label]) => label);
  const failed = labels
    .filter(([key]) => checks[key] === false)
    .map(([, label]) => label);
  const parts: string[] = [];
  if (passed.length) parts.push(`staðfest: ${passed.join(', ')}`);
  if (failed.length) parts.push(`ógilt: ${failed.join(', ')}`);
  return parts.join('; ');
}

export function describeFileFacts(format: string, facts: Record<string, any> = {}, checks?: Record<string, any>): string {
  const bits: string[] = [];
  const pageCount = Number(facts.pageCount);
  if (Number.isFinite(pageCount) && pageCount > 0) bits.push(`${pageCount} síða/síður`);
  const slideCount = Number(facts.slideCount);
  if (Number.isFinite(slideCount) && slideCount > 0) bits.push(`${slideCount} skyggnur`);
  if (format === 'xlsx') {
    const sheets = Array.isArray(facts.sheetNames) ? facts.sheetNames : [];
    if (sheets.length) bits.push(`vinnublöð: ${sheets.join(', ')}`);
    if (facts.calculationEngine) bits.push(`reiknað af ${facts.calculationEngine}`);
  }
  if (format === 'pdf' && facts.pageSizes?.[0]) {
    const size = facts.pageSizes[0];
    if (Number(size.width) && Number(size.height)) {
      bits.push(`síðustærð ${Math.round(Number(size.width))} × ${Math.round(Number(size.height))} pt`);
    }
  }
  if (format === 'png' || format === 'jpg' || format === 'jpeg' || format === 'webp') {
    if (Number(facts.width) && Number(facts.height)) bits.push(`${Math.round(Number(facts.width))} × ${Math.round(Number(facts.height))} px`);
    if (Number.isFinite(Number(facts.changedPixels)) && Number(facts.changedPixels) > 0) {
      bits.push(`${Math.round(Number(facts.changedPixels))} breyttir punktar`);
    }
  }
  const verification = checkLine(checks);
  if (verification) bits.push(verification);
  // Rendering is a SEPARATE verification level from structure. An unrendered but
  // valid DOCX must never read as "visually verified", and a document whose Word
  // render was unavailable is not "invalid" either.
  const renderedVerified = checks?.renderVerified;
  const verificationLevel = String(facts.verificationLevel ?? '');
  if (renderedVerified === true) {
    bits.push('frágangur staðfestur skoðaður');
  } else if (verificationLevel === 'structurally_verified' && !facts.recalculation) {
    bits.push('skrá og efni staðfest; sjónræn frágangur ekki staðfestur');
  } else if (renderedVerified === false) {
    bits.push('ógilt: frágangur staðfestur skoðaður');
  }
  // Formula recalculation is a separate level. A workbook whose formulas are
  // valid and saved is not invalid merely because Excel could not recalculate.
  const recalculated = checks?.recalculated;
  if (recalculated === true) {
    bits.push('endurreiknað');
  } else if (facts.recalculation && verificationLevel === 'structurally_verified') {
    bits.push('formúlur vistaðar; Excel endurreikningur ekki staðfestur');
  } else if (recalculated === false) {
    bits.push('ógilt: endurreiknað');
  }
  return bits.join(', ');
}

// ── Work Products ───────────────────────────────────────────────────────────
interface LinkFileWorkProductArgs {
  projectId: string;
  seriesKey: string;
  title: string;
  operation: string;
  outputNames: string[];
  outputDocumentIds: string[];
  sources: ProjectFileSource[];
  facts: Record<string, any>;
  checks?: Record<string, any>;
}

interface LinkFileWorkProductResult {
  artifactId: string;
  revisionNumber: number;
  created: boolean;
}

export function fileSeriesKey(
  operation: string,
  projectId: string,
  sourceIds: readonly string[],
  outputNames: readonly string[]
): string {
  const src = [...sourceIds].sort().join('+') || 'new';
  const outputs = [...outputNames].sort().join('+');
  return `file_work_v1:${projectId}:${operation}:${src}:${outputs}`.slice(0, 180);
}

async function linkFileWorkProduct(
  args: LinkFileWorkProductArgs
): Promise<LinkFileWorkProductResult | { error: string }> {
  const checkItems = Object.entries(args.checks ?? {})
    .filter(([, value]) => typeof value === 'boolean')
    .map(([key, value]) => ({
      id: newBlockId('chk'),
      text: key,
      checked: value === true,
    }));
  const factsLine = describeFileFacts(
    extOf(args.outputNames[0] ?? ''),
    args.facts,
    args.checks
  );
  const blocks: ArtifactBlock[] = [
    { id: newBlockId('h'), type: 'heading', level: 1, text: args.title },
    {
      id: newBlockId('p'),
      type: 'paragraph',
      text:
        `Skrá${args.outputNames.length > 1 ? 'ar' : ''}: ${args.outputNames.join(', ')}. ` +
        `Aðgerð: ${args.operation}.`,
    },
    ...(factsLine
      ? [{ id: newBlockId('c'), type: 'callout' as const, tone: 'info' as const, text: `Staðfest af forritinu: ${factsLine}.` }]
      : []),
    ...(checkItems.length
      ? [{ id: newBlockId('list'), type: 'checklist' as const, items: checkItems }]
      : []),
    ...args.sources.map((source) => ({
      id: newBlockId('src'),
      type: 'source_reference' as const,
      sourceType: 'source' as const,
      sourceId: source.documentId,
      label: source.name,
      note: 'Upprunalegt skjal — óbreytt.',
    })),
    ...args.outputNames.map((name, index) => ({
      id: newBlockId('src'),
      type: 'source_reference' as const,
      sourceType: 'source' as const,
      sourceId: args.outputDocumentIds[index] ?? '',
      label: name,
      note: 'Afurð — vistað í skjalasafni verkefnisins.',
    })),
  ];
  const manifest: SourceManifestEntry[] = [
    ...args.sources.map((source) => ({
      sourceType: 'source',
      sourceId: source.documentId,
      label: source.name,
      note: 'Original source; never modified.',
    })),
    ...args.outputNames.map((name, index) => ({
      sourceType: 'source',
      sourceId: args.outputDocumentIds[index] ?? '',
      label: name,
      note: `Generated output (${args.operation}).`,
    })),
  ];
  try {
    const existing = (await artifactService.list(args.projectId)).find(
      (artifact) => artifact.templateKey === args.seriesKey
    );
    if (!existing) {
      const created = await artifactService.create({
        projectId: args.projectId,
        title: args.title,
        artifactType: 'freeform_professional',
        templateKey: args.seriesKey,
        blocks,
        sourceManifest: manifest,
        createdBy: 'atlas',
      });
      return {
        artifactId: created.summary.id,
        revisionNumber: created.revision.revisionNumber,
        created: true,
      };
    }
    const current: ArtifactDetail | null = await artifactService.get(existing.id);
    if (!current) return { error: `Work Product ${existing.id} could not be read back.` };
    const currentManifest = Array.isArray(current.revision.sourceManifest)
      ? (current.revision.sourceManifest as SourceManifestEntry[])
      : [];
    const alreadyLinked = args.outputDocumentIds.every((id) =>
      currentManifest.some((entry) => String(entry?.sourceId ?? '') === id)
    );
    if (alreadyLinked && args.outputDocumentIds.length > 0) {
      return {
        artifactId: existing.id,
        revisionNumber: current.revision.revisionNumber,
        created: false,
      };
    }
    const revised = await artifactService.revise({
      id: existing.id,
      title: args.title,
      blocks,
      changeSummary: `${args.operation}: ${args.outputNames.join(', ')}`,
      sourceManifest: manifest,
      baseRevisionId: current.revision.id,
      createdBy: 'atlas',
    });
    return {
      artifactId: revised.summary.id,
      revisionNumber: revised.revision.revisionNumber,
      created: false,
    };
  } catch (e: any) {
    return { error: e?.message || String(e) };
  }
}

// ── Filing ──────────────────────────────────────────────────────────────────
export interface FiledFile {
  name: string;
  documentId: string;
  libraryPath: string;
  bytes: number;
  mime: string;
  format: string;
  sha256: string;
  /** The physical file name chosen by the storage writer (unique). */
  storedFileName?: string;
  /** An identical earlier request already produced this file. */
  reused?: boolean;
}

interface FileOneOutputArgs {
  projectId: string;
  knowledgeBaseId: string;
  output: WorkerOutputFile;
  operation: string;
  sources: ProjectFileSource[];
  facts: Record<string, any>;
  checks?: Record<string, any>;
  /** Deterministic identity of the whole operation; a replay reuses the row. */
  operationKey: string;
  /** 3.79.46 — the source content hash the worker reported, for provenance. */
  sourceSha256?: Record<string, string>;
  /** 3.79.46 — app-authored dependent-export binding, persisted on the row. */
  sourceProvenance?: {
    sourceDocumentId: string;
    dependencyTool: string;
    boundByApp: boolean;
    requestedSourceReference?: string;
  };
}

/** Stable JSON (object keys sorted) so a retry fingerprints the same request. */
function stableStringify(value: unknown): string {
  try {
    return (
      JSON.stringify(value, (_key, v) => {
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          const source = v as Record<string, unknown>;
          const ordered: Record<string, unknown> = {};
          for (const key of Object.keys(source).sort()) ordered[key] = source[key];
          return ordered;
        }
        return v;
      }) ?? ''
    );
  } catch {
    return '';
  }
}

function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * The deterministic identity of a file operation.
 *
 * It covers the operation, the project, the ordered source documents AND their
 * content hashes, the parameters and the requested output. A genuine replay of
 * an unchanged source reuses the earlier document; a changed source or a changed
 * request is a new version. Neither creates a duplicate by accident.
 */
export function fileOperationKey(args: {
  operation: string;
  projectId: string;
  sources: ProjectFileSource[];
  params: Record<string, unknown>;
  outputName?: string;
  sourceSha256?: Record<string, string>;
}): string {
  const sourceHashes = args.sourceSha256 ?? {};
  const payload = stableStringify({
    operation: args.operation,
    projectId: args.projectId,
    sources: args.sources.map((source) => ({
      id: source.documentId,
      sha256: String(sourceHashes[source.documentId] ?? ''),
    })),
    params: args.params,
    outputName: String(args.outputName ?? ''),
  });
  return `file-op-v1:${fnv1a(payload)}`;
}

async function fileOneOutput(args: FileOneOutputArgs): Promise<FiledFile | { error: string; partial?: string }> {
  const format = extOf(args.output.name);
  // The requested name is the DISPLAY name. The storage writer chooses a unique
  // physical name, so a second revision with the same display name cannot
  // overwrite the bytes an earlier document still references.
  const displayName = String(args.output.name ?? '').trim() || 'output';
  let rowsBefore: any[] = [];
  try {
    rowsBefore = (await tauriAdapter.invoke<any[]>('knowledgebase:listDocuments', args.knowledgeBaseId)) || [];
  } catch {
    // The read is an optimisation for replay detection. The write below still
    // performs its own read-back; an unreadable list is not a refusal by itself.
    rowsBefore = [];
  }
  const existing = rowsBefore.find((row: any) => {
    const metadata = row?.metadata;
    return (
      String(metadata?.fileOperationKey ?? '') === args.operationKey &&
      String(metadata?.projectId ?? '') === args.projectId &&
      typeof metadata?.libraryPath === 'string' &&
      metadata.libraryPath.trim().length > 0
    );
  });
  if (existing) {
    return {
      name: String(existing.name ?? displayName),
      documentId: String(existing.id ?? ''),
      libraryPath: String(existing.metadata.libraryPath),
      bytes: Number(existing.metadata.bytes ?? args.output.bytes),
      mime: String(existing.metadata.mime ?? args.output.mime),
      format: String(existing.metadata.format ?? format),
      sha256: String(existing.metadata.sha256 ?? args.output.sha256),
      storedFileName: String(existing.metadata.storedFileName ?? ''),
      reused: true,
    };
  }
  let written: any;
  try {
    written = await ipc.knowledgebase.writeLibraryFile(
      args.knowledgeBaseId,
      displayName,
      args.output.base64
    );
  } catch (e: any) {
    return { error: `The file could not be written: ${e?.message || String(e)}.` };
  }
  if (!written?.success) {
    return { error: 'The file could not be written to the project library.' };
  }
  const sourcesLine = args.sources.map((s) => `${s.name} (${s.documentId})`).join(', ');
  const factsText = describeFileFacts(format, args.facts, args.checks);
  let doc: any;
  try {
    doc = await tauriAdapter.invoke<any>('knowledgebase:addDocument', {
      knowledgeBaseId: args.knowledgeBaseId,
      name: displayName,
      content:
        `${formatLabel(format)} file "${displayName}" (stored as "${written.fileName}").\n` +
        `Operation: ${args.operation}. Sources: ${sourcesLine || 'none'}.\n` +
        (factsText ? `Verified: ${factsText}.\n` : '') +
        `Source bytes: ${args.output.sha256}.`,
      type: 'text/plain',
      metadata: {
        generated: true,
        format,
        displayName,
        storedFileName: written.fileName,
        libraryPath: written.path,
        bytes: written.bytes,
        sha256: args.output.sha256,
        mime: args.output.mime,
        operation: args.operation,
        projectId: args.projectId,
        fileOperationKey: args.operationKey,
        sourceDocumentIds: args.sources.map((s) => s.documentId),
        ...(args.sourceSha256 ? { sourceSha256: args.sourceSha256 } : {}),
        ...(args.sourceProvenance ? { sourceProvenance: args.sourceProvenance } : {}),
        fileFacts: args.facts,
        checks: args.checks,
        createdAt: Date.now(),
      },
    });
  } catch (e: any) {
    return {
      error: `The file was written as "${written.fileName}", but its document record could not be created (${e?.message || String(e)}).`,
      partial: written.path,
    };
  }
  const documentId = String(doc?.id ?? '');
  if (!documentId) {
    return {
      error: `The file was written as "${written.fileName}", but no document record was returned.`,
      partial: written.path,
    };
  }
  try {
    const rows = (await tauriAdapter.invoke<any[]>('knowledgebase:listDocuments', args.knowledgeBaseId)) || [];
    const row = rows.find((candidate: any) => String(candidate?.id ?? '') === documentId);
    if (!row) {
      return {
        error: `The file was written, but its document row was not found on read-back, so the association is NOT confirmed.`,
        partial: written.path,
      };
    }
    const recordedPath = String(row?.metadata?.libraryPath ?? '');
    if (recordedPath !== String(written.path)) {
      return {
        error: `The file was written, but its document row points to "${recordedPath || 'nothing'}" instead of the new file, so the association is NOT confirmed.`,
        partial: written.path,
      };
    }
  } catch (e: any) {
    return {
      error: `The file was written, but the document list could not be read back (${e?.message || String(e)}).`,
      partial: written.path,
    };
  }
  announceKnowledgeBaseChange(documentId);
  return {
    name: displayName,
    documentId,
    libraryPath: written.path,
    bytes: Number(written.bytes ?? args.output.bytes),
    mime: args.output.mime,
    format,
    sha256: args.output.sha256,
    storedFileName: written.fileName,
    reused: false,
  };
}

export interface FileOperationOutcome {
  ok: boolean;
  content: string;
  metadata: Record<string, unknown>;
}

interface RunFileOperationArgs {
  operation: string;
  projectId: string;
  knowledgeBaseId: string;
  sources: ProjectFileSource[];
  params: Record<string, unknown>;
  outputName?: string;
  /** A short, operator-facing title for the Work Product series. */
  workProductTitle?: string;
  /**
   * 3.79.46 — the SHA-256 of the Word document this export must be derived from.
   * The worker returns the staged source's hash; a mismatch means the PDF did not
   * come from the document the app bound, so nothing is filed.
   */
  expectedSourceSha256?: string;
  /**
   * 3.79.46 — app-authored provenance for a dependent export (identity binding),
   * recorded on the filed document so the source relationship stays auditable.
   */
  sourceProvenance?: {
    sourceDocumentId: string;
    dependencyTool: string;
    boundByApp: boolean;
    requestedSourceReference?: string;
  };
}

/**
 * Execute, verify, file and link ONE professional file operation.
 *
 * The caller has already resolved the project, the lifecycle and the sources.
 */
export async function runProfessionalFileOperation(
  args: RunFileOperationArgs
): Promise<FileOperationOutcome> {
  let result: FileToolResult;
  try {
    result = await executeFileTool({
      operation: args.operation,
      projectId: args.projectId,
      sourceDocumentIds: args.sources.map((s) => s.documentId),
      params: args.params,
      outputName: args.outputName,
    });
  } catch (e: any) {
    return {
      ok: false,
      content: `The file worker could not be reached: ${e?.message || String(e)}. Nothing was changed.`,
      metadata: { notApplied: true },
    };
  }
  if (!result.ok) {
    return {
      ok: false,
      content: `${result.reason || 'The file operation was refused.'} Nothing was changed.`,
      metadata: {
        notApplied: true,
        code: result.code ?? 'file_refused',
        operation: args.operation,
        // Keep the worker's own cause so the partial-work manifest names it
        // instead of the generic "the operation was refused".
        ...(result.reason ? { error: String(result.reason) } : {}),
      },
    };
  }
  const files = Array.isArray(result.files) ? result.files : [];
  if (!files.length) {
    return {
      ok: false,
      content: 'The file worker reported success but returned no file, so nothing was saved. Nothing was changed.',
      metadata: { notApplied: true, code: 'no_output' },
    };
  }
  const facts = result.facts ?? {};
  const checks = result.checks ?? {};

  // 3.79.46 — a dependent export must prove its SOURCE. A matching display name
  // is not provenance: the worker returns the staged source's content hash, and
  // it must equal the hash of the Word document this turn produced. This is the
  // guard against exporting an unrelated older document after a failed create.
  if (args.expectedSourceSha256) {
    const returned = result.sourceSha256 ?? {};
    const hashes = Object.values(returned).map((value) => String(value ?? '').toLowerCase());
    if (!hashes.includes(String(args.expectedSourceSha256).toLowerCase())) {
      return {
        ok: false,
        content:
          'The PDF export did not prove it was made from the Word document created in this turn, ' +
          'so it was NOT saved. Nothing was changed.',
        metadata: {
          notApplied: true,
          code: 'provenance_mismatch',
          expectedSourceSha256: args.expectedSourceSha256,
          returnedSourceSha256: returned,
        },
      };
    }
  }
  const operationKey = fileOperationKey({
    operation: args.operation,
    projectId: args.projectId,
    sources: args.sources,
    params: args.params,
    outputName: args.outputName,
    sourceSha256: result.sourceSha256,
  });

  // Independent render QA for a PDF: the worker verified the bytes, and the
  // app renders the OUTPUT back with the same pdfjs pipeline the vision layer
  // uses. A PDF that cannot be rendered back is not filed.
  for (const output of files) {
    if (extOf(output.name) !== 'pdf') continue;
    try {
      const { renderPdfPages } = await import('../vision/render');
      const rendered = await renderPdfPages(output.base64, [1]);
      const page = rendered.pages[0];
      if (!page || !page.imageBase64 || page.imageBase64.length < 500) {
        return {
          ok: false,
          content:
            'The PDF could not be rendered back for verification, so it was NOT saved. ' +
            `${rendered.failures[0]?.error ?? ''} Nothing was changed.`,
          metadata: { notApplied: true, code: 'render_failed' },
        };
      }
    } catch (e: any) {
      return {
        ok: false,
        content: `The PDF could not be rendered back for verification (${e?.message || String(e)}), so it was NOT saved. Nothing was changed.`,
        metadata: { notApplied: true, code: 'render_failed' },
      };
    }
  }

  const filed: FiledFile[] = [];
  for (const output of files) {
    const saved = await fileOneOutput({
      projectId: args.projectId,
      knowledgeBaseId: args.knowledgeBaseId,
      output,
      operation: args.operation,
      sources: args.sources,
      facts,
      checks,
      operationKey,
      ...(result.sourceSha256 ? { sourceSha256: result.sourceSha256 } : {}),
      ...(args.sourceProvenance ? { sourceProvenance: args.sourceProvenance } : {}),
    });
    if ('error' in saved) {
      return {
        ok: filed.length > 0,
        content:
          `${saved.error} ` +
          (filed.length
            ? `${filed.length} earlier output(s) were filed; this one is incomplete.`
            : 'Nothing was changed.'),
        metadata: {
          notApplied: filed.length === 0,
          partial: true,
          operation: args.operation,
          documentIds: filed.map((f) => f.documentId),
        },
      };
    }
    filed.push(saved);
  }

  const primaryFormat = filed[0]?.format ?? '';
  const title =
    args.workProductTitle?.trim() ||
    `Skrá — ${filed.map((f) => f.name).join(', ')}`.slice(0, 160);
  const workProduct = await linkFileWorkProduct({
    projectId: args.projectId,
    seriesKey: fileSeriesKey(
      args.operation,
      args.projectId,
      args.sources.map((s) => s.documentId),
      filed.map((f) => f.name)
    ),
    title,
    operation: args.operation,
    outputNames: filed.map((f) => f.name),
    outputDocumentIds: filed.map((f) => f.documentId),
    sources: args.sources,
    facts,
    checks,
  });

  const factsText = describeFileFacts(primaryFormat, facts, checks);
  const warningText =
    Array.isArray(result.warnings) && result.warnings.length
      ? ` Athugasemdir: ${result.warnings.slice(0, 3).join(' ')}`
      : '';
  const workProductText =
    'artifactId' in workProduct
      ? ` Tengt við Work Product (${workProduct.artifactId}, útgáfa ${workProduct.revisionNumber}${workProduct.created ? ', stofnað' : ''}).`
      : ` Tenging við Work Product mistókst: ${workProduct.error}`;
  const sizeText = filed
    .map((f) => `"${f.name}" (${formatLabel(f.format)}, ${kbOf(f.bytes)} KB)`)
    .join(', ');
  const reusedCount = filed.filter((f) => f.reused).length;
  const reusedAll = reusedCount > 0 && reusedCount === filed.length;
  const openingText = reusedAll
    ? 'Þegar búið til (sama beiðni; engin tvítekning var stofnuð):'
    : reusedCount > 0
      ? 'Búið til/endurnýtt:'
      : 'Búið til';
  const content =
    `${openingText} ${sizeText}. ` +
    (factsText ? `Staðfest: ${factsText}. ` : '') +
    `Vistað í skjalasafn verkefnisins (Document ID: ${filed
      .map((f) => f.documentId)
      .join(', ')}).` +
    workProductText +
    warningText;

  return {
    ok: true,
    content,
    metadata: {
      documentId: filed[0]?.documentId,
      documentIds: filed.map((f) => f.documentId),
      outputName: filed[0]?.name,
      outputNames: filed.map((f) => f.name),
      storedFileNames: filed.map((f) => f.storedFileName),
      format: primaryFormat,
      libraryPath: filed[0]?.libraryPath,
      bytes: filed.reduce((sum, f) => sum + f.bytes, 0),
      sha256: filed[0]?.sha256,
      fileFacts: facts,
      checks,
      operation: args.operation,
      sourceDocumentIds: args.sources.map((source) => source.documentId),
      ...(result.sourceSha256 ? { sourceSha256: result.sourceSha256 } : {}),
      ...(args.sourceProvenance ? { sourceProvenance: args.sourceProvenance } : {}),
      fileOperationKey: operationKey,
      idempotent: reusedAll,
      reusedDocumentIds: filed.filter((f) => f.reused).map((f) => f.documentId),
      worker: result.worker,
      ...('artifactId' in workProduct
        ? {
            workProductId: workProduct.artifactId,
            workProductRevision: workProduct.revisionNumber,
            workProductCreated: workProduct.created,
          }
        : { workProductError: workProduct.error }),
    },
  };
}

/** A read-only inspection result (no file produced). */
export async function runFileInspection(
  operation: string,
  projectId: string,
  sourceDocumentIds: string[],
  params: Record<string, unknown> = {}
): Promise<FileOperationOutcome> {
  const result = await executeFileTool({ operation, projectId, sourceDocumentIds, params });
  if (!result.ok) {
    return {
      ok: false,
      content: `${result.reason || 'The file inspection was refused.'} Nothing was changed.`,
      metadata: { notApplied: true, code: result.code ?? 'inspection_refused' },
    };
  }
  return {
    ok: true,
    content: JSON.stringify(result.facts ?? {}, null, 2),
    metadata: { inspection: true, fileFacts: result.facts ?? {}, checks: result.checks ?? {} },
  };
}
