/**
 * STAGE 5 — TRUSTED DOCUMENT / ATTACHMENT CLASSIFICATION.
 *
 * The ONE deterministic mapping from a stored notebook document (or an email
 * attachment chunk) to the shared evidence vocabulary. It is pure, reads only
 * the row's own TRUSTED metadata and modality, and GUESSES NOTHING:
 *
 *   • A file extension is not semantic role evidence. PDF / DOCX / XLSX stay
 *     `docRole: unknown` unless a trusted writer set one.
 *   • `docRole` and `sourceClass` are independent: a drawing is not thereby
 *     project evidence, and project evidence is not thereby a drawing.
 *   • An image's rendered text is classified by HOW it was obtained. A raw
 *     visual record is `direct_visual_record`; an OCR transcription is
 *     `vision_transcription` + `inferred`; an AI caption is
 *     `visual_observation` + `model_interpretation` + `inferred` and may never
 *     inherit `direct_visual_record` merely because the image is real.
 *   • A PRE-Stage-5 processed image (historical ingest: `processingStatus:
 *     'completed'` + `extractedChars > 0`, no `modality` stamp) fails closed to
 *     `evidenceBasis: unknown` + `epistemic: unknown`: its text is a historical
 *     model caption whose per-proposition provenance the app cannot prove, so
 *     it may never masquerade as a direct visual record.
 *   • The same pre-Stage-5 signature on a NON-image document (historical
 *     `process_pdf` synced only for `ocr`/`vl_ocr`, never for native text) is a
 *     machine OCR transcription: `epistemic: inferred`, never `observed`.
 *   • Digest and PROJECT_STATE documents are model synthesis: `model_narrative`
 *     + `model_interpretation` + `inferred`, never a citable project source.
 *   • A published artifact is a `work_product` (its `artifactId` link is the
 *     trusted writer's stamp).
 *   • Everything else fails CLOSED: `unknown`.
 */

import {
  basisOrUnknown,
  currentnessOrUnknown,
  docRoleOrUnknown,
  modalityOrUnknown,
  parseCurrentness,
  parseDocRole,
  parseEvidenceBasis,
  parseModality,
  parseSourceClass,
} from './vocabulary';
import type {
  Currentness,
  DocRole,
  EvidenceBasis,
  EvidenceEpistemic,
  EvidenceModality,
  SourceClass,
} from './types';

/** The one row shape this reads; every field is optional because rows vary. */
export interface ClassifiableDocument {
  id?: string;
  name?: string;
  type?: string;
  docType?: string;
  metadata?: Record<string, unknown> | null;
}

export interface DocumentClassification {
  sourceClass: SourceClass;
  evidenceBasis: EvidenceBasis;
  docRole: DocRole;
  currentness: Currentness;
  modality: EvidenceModality;
  epistemic: EvidenceEpistemic;
  /** Model synthesis → `[model-generated]` and never a manifest source. */
  modelGenerated: boolean;
  /** A published/revisioned artifact — citable when it is not self-reference. */
  workProduct: boolean;
  /** The artifact this document was published from, when trusted metadata says. */
  artifactId?: string;
}

function metaOf(doc: ClassifiableDocument): Record<string, unknown> {
  return doc.metadata && typeof doc.metadata === 'object'
    ? (doc.metadata as Record<string, unknown>)
    : {};
}

function typeOf(doc: ClassifiableDocument): string {
  return String(doc.type ?? doc.docType ?? '').toLowerCase();
}

export function isImageDocument(doc: ClassifiableDocument): boolean {
  return typeOf(doc) === 'image';
}

export function isDigestDocument(doc: ClassifiableDocument): boolean {
  return metaOf(doc).isDigest === true || typeOf(doc) === 'digest';
}

export function isProjectStateDocument(doc: ClassifiableDocument): boolean {
  return metaOf(doc).isProjectState === true || typeOf(doc) === 'project_state';
}

/**
 * The deterministic classification. `sourceClass` is taken from trusted
 * metadata when present; it is NEVER derived from `docRole`.
 */
export function classifyDocument(doc: ClassifiableDocument): DocumentClassification {
  const meta = metaOf(doc);
  const image = isImageDocument(doc);
  const digest = isDigestDocument(doc);
  const projectState = isProjectStateDocument(doc);
  const artifactId =
    typeof meta.artifactId === 'string' && meta.artifactId.trim() ? String(meta.artifactId) : undefined;

  const trustedSourceClass = parseSourceClass(meta.sourceClass);
  const trustedBasis = parseEvidenceBasis(meta.evidenceBasis);
  const trustedDocRole = parseDocRole(meta.docRole);
  const trustedCurrentness = parseCurrentness(meta.currentness);
  const trustedModality = parseModality(meta.modality);

  // ── docRole: the document kind, never inferred from the file extension ──
  const docRole: DocRole = trustedDocRole ?? (digest ? 'digest' : projectState ? 'project_state' : artifactId ? 'published_work_product' : 'unknown');

  // ── sourceClass: relationship to the project ────────────────────────────
  // `docRole` alone NEVER implies project evidence, and a drawing is not
  // thereby project evidence. The roles that are reference material BY NATURE
  // (a regulation, a standard, a manual) default to `reference_material`
  // unless trusted metadata overrides; every other role fails closed.
  const referenceByNature = docRole === 'regulation' || docRole === 'standard' || docRole === 'manual';
  let sourceClass: SourceClass;
  if (artifactId) sourceClass = 'work_product';
  else if (digest || projectState) sourceClass = 'model_narrative';
  else if (trustedSourceClass) sourceClass = trustedSourceClass;
  else if (referenceByNature) sourceClass = 'reference_material';
  else sourceClass = 'unknown';

  // ── modality: HOW the rendered text exists ──────────────────────────────
  // B3 — the modality is the WRITER's stamp. The production ingest writers
  // (`ingest_worker.rs` and the `knowledge.rs` upload path) write
  // `metadata.modality` with the modality they actually produced: a native
  // extraction (`native_text`), an OCR/machine transcription
  // (`vision_transcription`), or a model visual observation
  // (`visual_observation`). A document whose modality was NOT stamped fails
  // CLOSED to `unknown` — it is never silently promoted to `native_text`, and
  // no fixture-only key (`visualAnalysis`, `ocr`) that no production writer
  // emits is consulted.
  const modality: EvidenceModality = trustedModality ?? 'unknown';

  // ── legacy processed-content signature (PRE-Stage-5 ingest) ─────────────
  // A pre-Stage-5 row whose content was written by the historical ingest worker
  // carries `processingStatus: 'completed'` AND a positive `extractedChars`,
  // but predates the `metadata.modality` stamp this stage introduced. The ONLY
  // writer of `extractedChars` is the ingest worker's
  // `DOCUMENT_CONTENT_SYNC_SQL`, so this exact shape deterministically means
  // "the machine ingest produced this text":
  //
  //   • IMAGE — `process_image` → a MODEL visual caption + visible text
  //     (`visual_observation`). The app cannot PROVE which proposition in it
  //     came from the source material and which from that interpretation, so
  //     it fails CLOSED: never `direct_visual_record` / `observed`.
  //   • NON-IMAGE — the pre-Stage-5 `process_pdf` synced ONLY when the quality
  //     was `ocr`/`vl_ocr` (native extraction did NOT sync before this stage),
  //     so the text is a machine OCR transcription: `inferred`, never
  //     `observed` (the fresh-OCR certainty).
  //
  // Fires ONLY when NO trusted Stage-5 modality was stamped. Explicit fresh
  // Stage-5 metadata (`modality`, and a trusted `evidenceBasis` which is
  // checked first) is never overridden — an unstamped-but-fresh raw image
  // carries neither `processingStatus: 'completed'` nor `extractedChars`, so
  // its raw identity stays intact.
  const legacyProcessedSignature =
    !trustedModality &&
    meta.processingStatus === 'completed' &&
    typeof meta.extractedChars === 'number' &&
    meta.extractedChars > 0;
  const hasLegacyProcessedContent = image && legacyProcessedSignature;
  const hasLegacyTranscribedContent = !image && legacyProcessedSignature;

  // ── evidenceBasis: WHY this source can speak ────────────────────────────
  let evidenceBasis: EvidenceBasis;
  if (artifactId) evidenceBasis = 'authored_work_product';
  else if (digest || projectState) evidenceBasis = 'model_interpretation';
  else if (trustedBasis) evidenceBasis = trustedBasis;
  else if (hasLegacyProcessedContent) evidenceBasis = 'unknown';
  else if (image) {
    evidenceBasis =
      modality === 'vision_transcription' || modality === 'visual_observation'
        ? 'model_interpretation'
        : 'direct_visual_record';
  } else if (docRole === 'regulation') {
    // A regulation is normative BY DEFAULT. A standard is NOT automatically
    // regulatory — only trusted metadata (or configured project context) makes
    // it so; by default a standard is a technical reference.
    evidenceBasis = 'regulatory_requirement';
  } else if (docRole === 'standard' || docRole === 'manual') {
    evidenceBasis = 'technical_reference';
  } else evidenceBasis = 'unknown';

  // ── epistemic: how strongly the app can state THIS candidate ────────────
  let epistemic: EvidenceEpistemic;
  if (digest || projectState) epistemic = 'inferred';
  else if (modality === 'vision_transcription' || modality === 'visual_observation') epistemic = 'inferred';
  else if (hasLegacyProcessedContent) epistemic = 'unknown';
  else if (hasLegacyTranscribedContent) epistemic = 'inferred';
  else epistemic = 'observed';

  const modelGenerated = digest || projectState || modality === 'visual_observation';
  const currentness: Currentness = trustedCurrentness ?? 'unknown';

  return {
    sourceClass,
    evidenceBasis,
    docRole,
    currentness,
    modality,
    epistemic,
    modelGenerated,
    workProduct: Boolean(artifactId),
    ...(artifactId ? { artifactId } : {}),
  };
}

/**
 * An attachment chunk's semantics, from its OWN recorded modality. The chunk
 * text is the file's words; how those words were recovered decides the label.
 */
export interface AttachmentSemantics {
  sourceClass: SourceClass;
  evidenceBasis: EvidenceBasis;
  modality: EvidenceModality;
  epistemic: EvidenceEpistemic;
  modelGenerated: boolean;
}

export function classifyAttachmentModality(
  modality: unknown,
  hedged: boolean
): AttachmentSemantics {
  const parsed = modalityOrUnknown(modality);
  if (parsed === 'vision_transcription') {
    return {
      sourceClass: 'project_evidence',
      evidenceBasis: 'unknown',
      modality: 'vision_transcription',
      epistemic: 'inferred',
      modelGenerated: false,
    };
  }
  if (parsed === 'visual_observation') {
    return {
      sourceClass: 'project_evidence',
      evidenceBasis: 'model_interpretation',
      modality: 'visual_observation',
      epistemic: 'inferred',
      modelGenerated: true,
    };
  }
  return {
    sourceClass: 'project_evidence',
    evidenceBasis: 'reported_information',
    modality: parsed === 'native_text' ? 'native_text' : parsed,
    epistemic: hedged ? 'tentative' : 'observed',
    modelGenerated: false,
  };
}

export { basisOrUnknown, currentnessOrUnknown, docRoleOrUnknown, modalityOrUnknown };
