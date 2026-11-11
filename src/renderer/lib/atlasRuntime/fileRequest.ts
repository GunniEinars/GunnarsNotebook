/**
 * File-work request recognition (2026-11-10).
 *
 * Kept outside `chatAuthority.ts` so the chat grant, the follow-up obligation
 * and the tests all ask the SAME question. The app must know that a turn asked
 * for a real file to be produced, because a live model measured on 2026-11-10
 * listed the project's notebooks and answered with the listing instead of
 * calling `annotate_pdf` — a read cannot satisfy a file request.
 *
 * This module executes nothing. It recognises the operator's own words; the
 * source document, its project, the placement and the output are still proved by
 * the executor and the Rust worker.
 */

import type { TurnIntent } from './intent';
import { ownWords } from './quotedSpans';
import { looksLikeDocumentReference, quotedValues } from './meetingSourceRoute';

/** An annotation/markup verb. */
const ANNOTATE_VERB =
  /(?<!\p{L})(?:merktu|merkja|merkið|athugasemd\p{L}*|annotate|annotation|comment|mark)(?!\p{L})|\b(?:annotate|annotation|comment(?:\s+on)?)\b/iu;

/** The object: a PDF, drawing, plan or document. */
const ANNOTATE_FILE_NOUN =
  /(?<!\p{L})(?:pdf|teikning\p{L}*|drawing\p{L}*|plan\p{L}*|skjal\p{L}*)(?!\p{L})|\b(?:pdf|drawing|plan|document|file)s?\b/iu;

/** Every file format a professional operation can produce or read. */
const FORMAT_PATTERNS: Array<{ format: 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'image'; pattern: RegExp }> = [
  { format: 'pdf', pattern: /(?<!\p{L})(?:pdf|teikning\p{L}*|drawing\p{L}*)(?!\p{L})|\b(?:pdf|drawing)s?\b/iu },
  { format: 'docx', pattern: /(?<!\p{L})(?:word|docx|skýrsl\p{L}*|skýrslu\p{L}*)(?!\p{L})|\b(?:word|docx|report|report)s?\b/iu },
  { format: 'xlsx', pattern: /(?<!\p{L})(?:excel|xlsx|töflureikni\p{L}*|vinnubók\p{L}*)(?!\p{L})|\b(?:excel|xlsx|spreadsheet|workbook)s?\b/iu },
  { format: 'pptx', pattern: /(?<!\p{L})(?:powerpoint|pptx|kynning\p{L}*)(?!\p{L})|\b(?:powerpoint|pptx|presentation|slide)s?\b/iu },
  { format: 'image', pattern: /(?<!\p{L})(?:mynd\p{L}*|ljósmynd\p{L}*)(?!\p{L})|\b(?:image|photo|picture)s?\b/iu },
];

const EDIT_VERB =
  /(?<!\p{L})(?:breyttu|breyta|breytið|uppfærðu|uppfæra|uppfærið|edit|modify|update|revise)(?!\p{L})/iu;
const CREATE_VERB =
  /(?<!\p{L})(?:bú[ðd]u(?:\s+(?:núna|nú|aftur|einnig|svo|þá|hér|líka))*\s+til|búa\s+til|skrifaðu|skrifa|gerðu|gera|framleið\p{L}*|create|write|generate|make|produce|draft)(?!\p{L})/iu;
const ANNOTATE_ANY =
  /(?<!\p{L})(?:merktu|merkja|merkið|athugasemd\p{L}*|annotate|annotation|mark|comment)(?!\p{L})/iu;
const MERGE_VERB = /(?<!\p{L})(?:sameina|sameinið|sameinaðu|merge|combine)(?!\p{L})/iu;
const SPLIT_VERB = /(?<!\p{L})(?:kljúfa|kljúfið|split|extract\s+pages?|veldu\s+síður)(?!\p{L})/iu;
const ROTATE_VERB = /(?<!\p{L})(?:snúa|snúið|rotate)(?!\p{L})/iu;
const COMPARE_VERB = /(?<!\p{L})(?:bera\s+saman|berið\s+saman|berðu\s+saman|compare|revision)(?!\p{L})/iu;
const INSPECT_VERB =
  /(?<!\p{L})(?:skoðaðu|skoða|lesa|lesið|inspect|read|analyse|analyze|analyze)(?!\p{L})/iu;

export type FileToolOperation = 'create' | 'update' | 'read';

export interface FileToolRequestIntent {
  tool: string;
  operation: FileToolOperation;
  format: 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'image';
  reason: string;
}

/**
 * Is this turn an explicit request to ANNOTATE an existing file?
 *
 * Intent is optional so the follow-up can re-ask with the turn's intent; a
 * question, a no-write request and a turn that mentions neither a file nor an
 * annotation verb are not file work.
 */
export function isAnnotatePdfRequest(message: string, intent?: TurnIntent): boolean {
  const text = String(message ?? '').trim();
  if (!text) return false;
  if (/\?\s*$/u.test(text)) return false;
  if (intent?.noWrite) return false;
  const own = ownWords(text);
  const quotedDocument = quotedValues(text).some((value) => looksLikeDocumentReference(value));
  return ANNOTATE_VERB.test(own) && (ANNOTATE_FILE_NOUN.test(own) || quotedDocument);
}

/**
 * Every professional file operation the operator's own words request.
 *
 * A compound request ("a Word report, a PDF copy and an Excel summary") yields
 * ONE intent per format. Bounded and deterministic; the executor still proves
 * the project, the sources and every output.
 */
export function detectFileToolRequests(message: string, intent?: TurnIntent): FileToolRequestIntent[] {
  const text = String(message ?? '').trim();
  if (!text) return [];
  if (intent?.noWrite) return [];
  // A question is not a request to produce a file. A write intent whose only
  // clause is a question ("could you make a PDF?") falls through to the model,
  // which may ask; this detector is for explicit file work.
  const own = ownWords(text);
  if (!own.trim()) return [];

  const formats = FORMAT_PATTERNS.filter((entry) => entry.pattern.test(own)).map((entry) => entry.format);
  if (formats.length === 0) return [];

  // A SOURCE document named in quotes is not a requested OUTPUT format. The live
  // failure: "Búðu til PDF-afrit af „Stöðuskýrsla – samantekt.docx“" lost the
  // `docx` signal because `ownWords` (correctly) strips the quoted filename, so
  // the app issued a `create_pdf` grant while the model correctly chose
  // `export_docx_pdf` and was refused. The quoted document's extension settles
  // that the PDF is a copy OF a Word file.
  const sourceFormats = new Set<FileToolRequestIntent['format']>();
  for (const value of quotedValues(text)) {
    if (!looksLikeDocumentReference(value)) continue;
    const ext = (/\.([a-z0-9]{2,6})$/iu.exec(value)?.[1] ?? '').toLowerCase();
    if (ext === 'pdf') sourceFormats.add('pdf');
    else if (ext === 'docx' || ext === 'doc') sourceFormats.add('docx');
    else if (ext === 'xlsx' || ext === 'xls') sourceFormats.add('xlsx');
    else if (ext === 'pptx' || ext === 'ppt') sourceFormats.add('pptx');
    else if (['png', 'jpg', 'jpeg', 'webp', 'bmp', 'tif', 'tiff'].includes(ext)) sourceFormats.add('image');
  }

  const wantsEdit = EDIT_VERB.test(own);
  const wantsCreate = CREATE_VERB.test(own);
  const wantsAnnotate = ANNOTATE_ANY.test(own);
  const wantsMerge = MERGE_VERB.test(own);
  const wantsSplit = SPLIT_VERB.test(own);
  const wantsRotate = ROTATE_VERB.test(own);
  const wantsCompare = COMPARE_VERB.test(own);
  const wantsInspect = INSPECT_VERB.test(own);

  const requests: FileToolRequestIntent[] = [];
  const add = (tool: string, operation: FileToolOperation, format: FileToolRequestIntent['format'], reason: string) => {
    if (!requests.some((row) => row.tool === tool)) {
      requests.push({ tool, operation, format, reason });
    }
  };

  for (const format of formats) {
    if (format === 'pdf') {
      // `annotate_pdf` produces a NEW document, so its mutation family is
      // CREATE even though it reads an existing source. The old grant used
      // create and the executor's operation derivation agrees.
      if (wantsAnnotate) add('annotate_pdf', 'create', 'pdf', 'the operator asked to annotate a PDF');
      else if (wantsMerge) add('merge_pdfs', 'create', 'pdf', 'the operator asked to merge PDFs');
      else if (wantsSplit) add('split_pdf', 'create', 'pdf', 'the operator asked to extract pages');
      else if (wantsRotate) add('rotate_pdf', 'create', 'pdf', 'the operator asked to rotate pages');
      else if (wantsCompare) add('compare_pdf_revisions', 'read', 'pdf', 'the operator asked to compare revisions');
      else if (wantsInspect) add('inspect_pdf', 'read', 'pdf', 'the operator asked to inspect a PDF');
      else if (wantsEdit) add('create_pdf', 'create', 'pdf', 'the operator asked for a PDF');
      else if (wantsCreate) add('create_pdf', 'create', 'pdf', 'the operator asked to create a PDF');
      continue;
    }
    if (format === 'docx') {
      if (wantsEdit) add('edit_docx', 'update', 'docx', 'the operator asked to edit a Word document');
      else if (wantsCreate) add('create_docx', 'create', 'docx', 'the operator asked for a Word document');
      continue;
    }
    if (format === 'xlsx') {
      if (wantsEdit) add('edit_xlsx', 'update', 'xlsx', 'the operator asked to edit an Excel workbook');
      else if (wantsCreate) add('create_xlsx', 'create', 'xlsx', 'the operator asked for an Excel workbook');
      continue;
    }
    if (format === 'pptx') {
      if (wantsCreate || wantsEdit) add('create_pptx', 'create', 'pptx', 'the operator asked for a PowerPoint presentation');
      continue;
    }
    if (format === 'image') {
      // Inserting an image INTO a report is not an image edit. Only an explicit
      // annotate/edit request creates an edit_image grant; otherwise a Word
      // request that mentions a photo would also force the image tool.
      if (wantsAnnotate || wantsEdit) add('edit_image', 'update', 'image', 'the operator asked to edit an image');
    }
  }

  // A requested PDF copy OF a Word deliverable is a Word export, not a second
  // independent document generation. The Word source may be named in the
  // operator's prose ("Word-samantekt") OR only in a quoted filename
  // („Stöðuskýrsla.docx“), which `ownWords` removes from the instruction text.
  // Both mean the same operation; a separate "create a PDF" request still gets
  // create_pdf.
  if (formats.includes('pdf') && (formats.includes('docx') || sourceFormats.has('docx'))) {
    const copyPhrase = /(?<!\p{L})(?:afrit|copy|af\s+henni|of\s+it|af\s+því)(?!\p{L})/iu.test(own);
    if (copyPhrase) {
      for (let index = requests.length - 1; index >= 0; index -= 1) {
        if (requests[index].tool === 'create_pdf') requests.splice(index, 1);
      }
      // A NAMED Word document after "copy of" is the SOURCE, not a requested
      // output: "Búðu til PDF-afrit af Word-skjalinu" must not also authorise
      // create_docx. A pronoun ("af henni", "of it") points back at a Word
      // report this same request asked to create, so that create stays.
      const namesCopySource =
        /(?<!\p{L})(?:af|of)\s+(?:the\s+)?(?:\p{L}[\p{L}\d-]*\s+){0,2}(?:word[\p{L}-]*|docx|skjal[\p{L}]*|skýrsl[\p{L}]*|report|document)(?!\p{L})/iu.test(
          own
        );
      if (namesCopySource) {
        for (let index = requests.length - 1; index >= 0; index -= 1) {
          if (requests[index].tool === 'create_docx') requests.splice(index, 1);
        }
      }
    }
    add('export_docx_pdf', 'create', 'pdf', 'the operator asked for a PDF copy of a Word document');
  }
  return requests.slice(0, 5);
}

/**
 * Is this turn a request to PRODUCE a file (not merely read one)?
 *
 * Used before the deterministic project-overview route: a file request that
 * happens to mention "staðan" is still file work, and answering it with a
 * status roll-up would skip the very operation the user asked for.
 */
export function isFileWorkRequest(message: string, intent?: TurnIntent): boolean {
  return detectFileToolRequests(message, intent).some((request) => request.operation !== 'read');
}

/**
 * The follow-up obligation for a file turn.
 *
 * A first leg that only READ (list notebooks, search, list documents) has not
 * produced the file the operator asked for. The app states the obligation —
 * exactly as it does for a durable work product — and grants nothing: the
 * executor still checks the chat grant, the project, the lifecycle, the source
 * proof and every verification step.
 *
 * Empty when no file was requested, or when at least one requested file tool
 * already ran (a refused call is terminal: its own message is the truth).
 */
export function fileFollowUpObligation(
  message: string,
  intent: TurnIntent | undefined,
  executedToolNames: readonly string[] = []
): string {
  const requests = detectFileToolRequests(message, intent);
  if (requests.length === 0) return '';
  const writes = requests.filter((request) => request.operation !== 'read');
  if (writes.length === 0) return '';
  // A COMPOUND request is only satisfied when EVERY requested file tool ran.
  // Returning '' after the first create was the other half of the cross-format
  // failure: the Word document existed, so the obligation to produce the PDF and
  // the workbook disappeared from the follow-up.
  const outstanding = writes.filter((request) => !executedToolNames.includes(request.tool));
  if (outstanding.length === 0) return '';
  const names = outstanding.map((request) => `\`${request.tool}\``).join(', ');
  const callClause =
    outstanding.length === 1
      ? `Call ${names} NOW`
      : `Call the outstanding tool(s) NOW (${names})`;
  return (
    '\n\nThe user asked you to produce REAL professional files, and these are still outstanding: ' +
    `${names}. Listing notebooks or documents is NOT the task. ${callClause} ` +
    'with the source document ids, the exact format, and the content the user supplied. If a ' +
    'required source, page or value is genuinely missing, ask ONE focused question instead. ' +
    'Never guess a measurement or a position. A text answer is not a file deliverable.'
  );
}

/** Backward-compatible name used by the annotation route. */
export function annotateFollowUpObligation(
  message: string,
  intent: TurnIntent | undefined,
  executedToolNames: readonly string[] = []
): string {
  return fileFollowUpObligation(message, intent, executedToolNames);
}

// ── The app-owned operation manifest (2026-11-11) ──────────────────────────
//
// A compound file request is several operations. The tool results are the
// evidence, but the final answer needs one app-owned record of what was
// requested, what was produced, what failed and what is still pending. This is
// bookkeeping, not a second executor: every status is read from the ONE
// executor's metadata.

export interface FileOperationExecutedCall {
  name: string;
  resultMetadata?: Record<string, any>;
  resultContent?: string;
}

export type FileOperationStatus = 'completed' | 'failed' | 'pending' | 'blocked';

export interface FileOperationManifestEntry {
  tool: string;
  operation: string;
  format: string;
  status: FileOperationStatus;
  documentIds: string[];
  outputNames: string[];
  storedFileNames: string[];
  workProductId?: string;
  workProductRevision?: number;
  reason?: string;
}

export interface FileOperationManifest {
  requested: Array<{ tool: string; operation: string; format: string }>;
  completed: FileOperationManifestEntry[];
  failed: FileOperationManifestEntry[];
  pending: FileOperationManifestEntry[];
  /** A dependent operation withheld because a required earlier one did not complete. */
  blocked: FileOperationManifestEntry[];
  artifacts: Array<{ tool: string; documentId: string; workProductId?: string; revision?: number }>;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item ?? '')).filter(Boolean);
}

export function buildFileOperationManifest(
  requests: readonly FileToolRequestIntent[],
  executed: readonly FileOperationExecutedCall[],
  blocked: Readonly<Record<string, string>> = {}
): FileOperationManifest {
  const writes = requests.filter((request) => request.operation !== 'read');
  const requested = writes.map((request) => ({
    tool: request.tool,
    operation: request.operation,
    format: request.format,
  }));
  const entries: FileOperationManifestEntry[] = [];
  for (const request of writes) {
    const calls = executed.filter((call) => call.name === request.tool);
    const call = calls[calls.length - 1];
    const base = {
      tool: request.tool,
      operation: request.operation,
      format: request.format,
    };
    if (!call) {
      const blockedReason = blocked[request.tool];
      entries.push({
        ...base,
        status: blockedReason ? 'blocked' : 'pending',
        documentIds: [],
        outputNames: [],
        storedFileNames: [],
        ...(blockedReason ? { reason: blockedReason } : {}),
      });
      continue;
    }
    const metadata = call.resultMetadata ?? {};
    const dependencyBlocked = metadata.dependencyBlocked === true;
    const refused =
      metadata.notApplied === true ||
      metadata.isError === true ||
      metadata.partial === true;
    const documentIds = stringList(metadata.documentIds).length
      ? stringList(metadata.documentIds)
      : stringList([metadata.documentId]);
    const outputNames = stringList(metadata.outputNames).length
      ? stringList(metadata.outputNames)
      : stringList([metadata.outputName]);
    const storedFileNames = stringList(metadata.storedFileNames);
    if (dependencyBlocked) {
      entries.push({
        ...base,
        status: 'blocked',
        documentIds,
        outputNames,
        storedFileNames,
        reason: String(call.resultContent ?? metadata.error ?? 'a required earlier operation did not complete'),
      });
    } else if (refused) {
      entries.push({
        ...base,
        status: 'failed',
        documentIds,
        outputNames,
        storedFileNames,
        reason: String(call.resultContent ?? metadata.error ?? 'the operation was refused'),
      });
    } else {
      entries.push({
        ...base,
        status: 'completed',
        documentIds,
        outputNames,
        storedFileNames,
        ...(metadata.workProductId ? { workProductId: String(metadata.workProductId) } : {}),
        ...(Number.isFinite(Number(metadata.workProductRevision))
          ? { workProductRevision: Number(metadata.workProductRevision) }
          : {}),
      });
    }
  }
  return {
    requested,
    completed: entries.filter((entry) => entry.status === 'completed'),
    failed: entries.filter((entry) => entry.status === 'failed'),
    pending: entries.filter((entry) => entry.status === 'pending'),
    blocked: entries.filter((entry) => entry.status === 'blocked'),
    artifacts: entries
      .filter((entry) => entry.status === 'completed' && entry.documentIds.length > 0)
      .map((entry) => ({
        tool: entry.tool,
        documentId: entry.documentIds[0],
        ...(entry.workProductId ? { workProductId: entry.workProductId } : {}),
        ...(entry.workProductRevision ? { revision: entry.workProductRevision } : {}),
      })),
  };
}

/** A short app-authored incomplete notice; never claims the failed step happened. */
export function describeIncompleteFileOperations(
  manifest: FileOperationManifest,
  language: 'is' | 'en' = 'en'
): string {
  const problems = [...manifest.failed, ...manifest.blocked, ...manifest.pending];
  if (problems.length === 0) return '';
  const shortReason = (reason?: string) => {
    const text = String(reason ?? '').replace(/\s+/g, ' ').trim();
    return text.length > 220 ? `${text.slice(0, 220)}…` : text;
  };
  const produced = manifest.completed
    .flatMap((entry) => entry.outputNames)
    .filter(Boolean);
  if (language === 'is') {
    const lines = problems.map((entry) =>
      entry.status === 'failed'
        ? `- ${entry.tool}: mistókst${entry.reason ? ` (${shortReason(entry.reason)})` : ''}.`
        : entry.status === 'blocked'
          ? `- ${entry.tool}: lokað þar til undanfari klárast${entry.reason ? ` (${shortReason(entry.reason)})` : ''}.`
          : `- ${entry.tool}: ekki búið að keyra${entry.reason ? ` (${shortReason(entry.reason)})` : ''}.`
    );

    return (
      `\n\n⚠️ Ekki tókst að ljúka öllum skrám: \n${lines.join('\n')}\n` +
      (produced.length
        ? `Þær skrár sem tókust eru vistaðar: ${produced.join(', ')}.`
        : 'Engin skrá var búin til.')
    );
  }
  const lines = problems.map((entry) =>
    entry.status === 'failed'
      ? `- ${entry.tool}: failed${entry.reason ? ` (${shortReason(entry.reason)})` : ''}.`
      : entry.status === 'blocked'
        ? `- ${entry.tool}: blocked until its required earlier step completes${entry.reason ? ` (${shortReason(entry.reason)})` : ''}.`
        : `- ${entry.tool}: not run${entry.reason ? ` (${shortReason(entry.reason)})` : ''}.`
  );
  return (
    `\n\n⚠️ Not every requested file was completed:\n${lines.join('\n')}\n` +
    (produced.length
      ? `The files that did succeed are saved: ${produced.join(', ')}.`
      : 'No file was created.')
  );
}
