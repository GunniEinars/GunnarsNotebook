/**
 * ATLAS RUNTIME STAGE 5 — BLOCKER B3: THE PRODUCTION INGEST MODALITY.
 *
 * The reader (`documentClass.ts`) can only classify what the WRITER actually
 * stamped. The real ingest writer is `src-tauri/src/ingest_worker.rs`
 * (`DOCUMENT_CONTENT_SYNC_SQL` + its call sites), and it must stamp
 * `metadata.modality` with the modality it actually produced:
 *
 *   image vision caption / description → visual_observation
 *   OCR / machine transcription       → vision_transcription
 *   truly native extraction           → native_text
 *
 * These tests use the EXACT metadata shape that writer emits — no
 * `metadata.visualAnalysis`, no `metadata.ocr`, no fixture-only key.
 *
 * Non-vacuity:
 *   • The `legacy document with no modality` case FAILS against 3.79.x, which
 *     silently defaulted a non-image document to `native_text`.
 *   • The Rust test (`ingest_worker::document_sync_tests`) fails against the old
 *     SQL, which stamped no modality at all.
 */

import { describe, expect, it } from 'vitest';
import { classifyDocument } from '../lib/evidence/documentClass';

/** The shape `DOCUMENT_CONTENT_SYNC_SQL` writes after a real image vision ingest. */
function imageVisionIngestMetadata() {
  return {
    assetId: 'asset-img-1',
    originalPath: 'C:/x/site.jpg',
    needsOcr: false,
    processingStatus: 'completed',
    extractedChars: 214,
    modality: 'visual_observation',
  };
}

/** The shape `DOCUMENT_CONTENT_SYNC_SQL` writes after OCR of a scanned PDF. */
function ocrIngestMetadata() {
  return {
    assetId: 'asset-pdf-1',
    originalPath: 'C:/x/scan.pdf',
    needsOcr: false,
    processingStatus: 'completed',
    extractedChars: 880,
    modality: 'vision_transcription',
  };
}

/** The shape written after a truly native extraction (PDF/DOCX text layer). */
function nativeIngestMetadata() {
  return {
    assetId: 'asset-native-1',
    originalPath: 'C:/x/spec.pdf',
    needsOcr: false,
    processingStatus: 'completed',
    extractedChars: 4321,
    modality: 'native_text',
  };
}

describe('B3 — a model-produced image caption is model interpretation, not the pixels', () => {
  it('A. image vision ingest → visual_observation / model_interpretation / inferred / model-generated', () => {
    const c = classifyDocument({
      id: 'doc-img',
      name: 'site.jpg',
      type: 'image',
      metadata: imageVisionIngestMetadata(),
    });
    expect(c.modality).toBe('visual_observation');
    expect(c.evidenceBasis).toBe('model_interpretation');
    expect(c.epistemic).toBe('inferred');
    expect(c.modelGenerated).toBe(true);
  });
});

describe('B3 — OCR / machine transcription never inherits native-text certainty', () => {
  it('B. OCR ingest of a scanned PDF → vision_transcription / inferred', () => {
    const c = classifyDocument({
      id: 'doc-ocr',
      name: 'scan.pdf',
      type: 'application/pdf',
      metadata: ocrIngestMetadata(),
    });
    expect(c.modality).toBe('vision_transcription');
    expect(c.epistemic).toBe('inferred');
    expect(c.epistemic).not.toBe('observed');
  });
});

describe('B3 — native embedded text is observed', () => {
  it('C. native extraction → native_text / observed', () => {
    const c = classifyDocument({
      id: 'doc-native',
      name: 'spec.pdf',
      type: 'application/pdf',
      metadata: nativeIngestMetadata(),
    });
    expect(c.modality).toBe('native_text');
    expect(c.epistemic).toBe('observed');
    expect(c.modelGenerated).toBe(false);
  });
});

describe('B3 — a legacy document with no modality fails closed', () => {
  it('D. no modality is NOT silently native_text', () => {
    const c = classifyDocument({
      id: 'doc-legacy',
      name: 'old.pdf',
      type: 'application/pdf',
      metadata: { assetId: 'asset-legacy' },
    });
    expect(c.modality).toBe('unknown');
    expect(c.modality).not.toBe('native_text');
  });
});

describe('B3 — raw image identity is separate from its generated caption', () => {
  it('E. a raw image with no modality stays a direct_visual_record / observed', () => {
    const raw = classifyDocument({
      id: 'doc-raw',
      name: 'site.jpg',
      type: 'image',
      metadata: { assetId: 'asset-img-1', sourceClass: 'project_evidence', evidenceBasis: 'direct_visual_record' },
    });
    expect(raw.modality).toBe('unknown');
    expect(raw.evidenceBasis).toBe('direct_visual_record');
    expect(raw.epistemic).toBe('observed');
    expect(raw.modelGenerated).toBe(false);
  });

  it('E. the same image WITH a caption is not collapsed with the raw identity', () => {
    const raw = classifyDocument({
      id: 'doc-raw',
      name: 'site.jpg',
      type: 'image',
      metadata: { assetId: 'asset-img-1', sourceClass: 'project_evidence', evidenceBasis: 'direct_visual_record' },
    });
    const caption = classifyDocument({
      id: 'doc-img',
      name: 'site.jpg',
      type: 'image',
      metadata: imageVisionIngestMetadata(),
    });
    expect(caption.evidenceBasis).toBe('model_interpretation');
    expect(caption.modelGenerated).toBe(true);
    expect(raw.modelGenerated).toBe(false);
    expect(raw.evidenceBasis).not.toBe(caption.evidenceBasis);
  });
});
