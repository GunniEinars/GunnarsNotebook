/**
 * ATLAS RUNTIME STAGE 5 — LEGACY PROCESSED-CONTENT PROVENANCE.
 *
 * The blocker: a PRE-Stage-5 image row whose `content` is a historical
 * model-generated vision caption carries `processingStatus: 'completed'` and a
 * positive `extractedChars`, but predates `metadata.modality`. Before this fix
 * it was classified `observed` + `direct_visual_record` — historical model
 * interpretation masquerading as direct observed source truth.
 *
 * The fix is deterministic and reads ONLY the row's own TRUSTED metadata — never
 * the filename, never the text, never a model. The historical ingest writer is
 * the ONLY writer of `extractedChars` (`DOCUMENT_CONTENT_SYNC_SQL`):
 *   • image  + the signature → a model visual caption → unknown / unknown / unknown
 *   • non-image + the signature (pre-Stage-5 `process_pdf` synced ONLY for
 *     ocr/vl_ocr, never native) → a machine transcription → epistemic inferred
 *
 * Non-vacuity: the bundle cases below FAIL against bcc945c, where the rendered
 * line contained `[observed]` and `[basis:direct_visual_record]`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { classifyDocument } from '../lib/evidence/documentClass';
import type { EvidenceCorpus } from './fixtures/evidenceCorpus';

vi.mock('../lib/tauriAdapter', async () => {
  const { transport: t } = await import('./fixtures/evidenceTransport');
  return {
    tauriAdapter: {
      invoke: (cmd: string, args: Record<string, unknown>) => t.invoke(cmd, args),
      listen: async () => () => {},
      on: () => () => {},
      off: () => {},
      platform: 'tauri',
    },
  };
});

const { transport } = await import('./fixtures/evidenceTransport');
const { buildEvidenceBundle } = await import('../lib/evidence');

const P = 'p-stage5-legacy-processed';
const NOW = 1_700_000_000_000;

const LEGACY_IMAGE_TEXT = 'Fire compartment sign visible on V02 wall.';
/** EXACT pre-Stage-5 image metadata: processed, text written, NO modality. */
function legacyProcessedImageMetadata() {
  return { processingStatus: 'completed', extractedChars: LEGACY_IMAGE_TEXT.length };
}

const LEGACY_OCR_TEXT = 'Greinargerð um brunahólfun í kjallara.';
/** The same pre-Stage-5 signature on a non-image (OCR'd scanned PDF). */
function legacyProcessedOcrMetadata() {
  return { processingStatus: 'completed', extractedChars: LEGACY_OCR_TEXT.length };
}

function corpus(): EvidenceCorpus {
  return {
    projects: [
      { id: P, name: 'Legacy ingest project', status: 'active', projectNr: 'L', description: '', metadata: {} },
    ],
    knowledgeBases: { [P]: 'kb-legacy' },
    tasks: [],
    risks: [],
    rfis: [],
    deliverables: [],
    events: [],
    minutes: [],
    communications: [],
    loops: [],
    links: [],
    documents: [
      {
        id: 'doc-legacy-img',
        knowledgeBaseId: 'kb-legacy',
        name: 'site.jpg',
        content: LEGACY_IMAGE_TEXT,
        docType: 'image',
        metadata: legacyProcessedImageMetadata(),
        createdAt: NOW - 1000,
        updatedAt: NOW - 1000,
      },
      {
        id: 'doc-legacy-ocr',
        knowledgeBaseId: 'kb-legacy',
        name: 'uttekt.pdf',
        content: LEGACY_OCR_TEXT,
        docType: 'pdf',
        metadata: legacyProcessedOcrMetadata(),
        createdAt: NOW - 1000,
        updatedAt: NOW - 1000,
      },
    ],
  } as unknown as EvidenceCorpus;
}

beforeEach(() => {
  transport.bind(corpus());
});

// ============================================================================
// A–F: the classifier controls.
// ============================================================================

describe('A — a pre-Stage-5 processed image fails closed', () => {
  it('modality / evidenceBasis / epistemic are all unknown, never observed or direct_visual_record', () => {
    const c = classifyDocument({
      id: 'doc-legacy-img',
      name: 'site.jpg',
      type: 'image',
      // The ACTUAL historical shape: no modality, no visualAnalysis, no ocr key.
      metadata: legacyProcessedImageMetadata(),
    });
    expect(c.modality).toBe('unknown');
    expect(c.evidenceBasis).toBe('unknown');
    expect(c.epistemic).toBe('unknown');
    expect(c.epistemic).not.toBe('observed');
    expect(c.evidenceBasis).not.toBe('direct_visual_record');
  });
});

describe('B — a raw unprocessed image keeps its raw source identity', () => {
  it('no processed signature (no processingStatus/extractedChars) stays direct_visual_record / observed', () => {
    const c = classifyDocument({
      id: 'doc-raw-img',
      name: 'site.jpg',
      type: 'image',
      metadata: { assetId: 'asset-raw', needsOcr: true },
    });
    expect(c.modality).toBe('unknown');
    expect(c.evidenceBasis).toBe('direct_visual_record');
    expect(c.epistemic).toBe('observed');
    expect(c.modelGenerated).toBe(false);
  });

  it('an explicit trusted basis on a modality-less image is honoured (not downgraded)', () => {
    const c = classifyDocument({
      id: 'doc-raw-img-2',
      name: 'site.jpg',
      type: 'image',
      metadata: { assetId: 'asset-raw', sourceClass: 'project_evidence', evidenceBasis: 'direct_visual_record' },
    });
    expect(c.evidenceBasis).toBe('direct_visual_record');
    expect(c.epistemic).toBe('observed');
  });
});

describe('C — a fresh AI visual caption', () => {
  it('visual_observation → model_interpretation / inferred / model-generated', () => {
    const c = classifyDocument({
      id: 'doc-cap',
      name: 'site.jpg',
      type: 'image',
      metadata: {
        assetId: 'a',
        processingStatus: 'completed',
        extractedChars: 214,
        modality: 'visual_observation',
      },
    });
    expect(c.evidenceBasis).toBe('model_interpretation');
    expect(c.epistemic).toBe('inferred');
    expect(c.modelGenerated).toBe(true);
  });
});

describe('D — a fresh OCR transcription', () => {
  it('vision_transcription → inferred, never observed', () => {
    const c = classifyDocument({
      id: 'doc-ocr',
      name: 'scan.pdf',
      type: 'application/pdf',
      metadata: {
        assetId: 'a',
        processingStatus: 'completed',
        extractedChars: 880,
        modality: 'vision_transcription',
      },
    });
    expect(c.modality).toBe('vision_transcription');
    expect(c.epistemic).toBe('inferred');
    expect(c.epistemic).not.toBe('observed');
  });
});

describe('E — fresh native text', () => {
  it('native_text → observed', () => {
    const c = classifyDocument({
      id: 'doc-native',
      name: 'spec.pdf',
      type: 'application/pdf',
      metadata: {
        assetId: 'a',
        processingStatus: 'completed',
        extractedChars: 4321,
        modality: 'native_text',
      },
    });
    expect(c.modality).toBe('native_text');
    expect(c.epistemic).toBe('observed');
    expect(c.modelGenerated).toBe(false);
  });
});

describe('F — explicit trusted Stage-5 metadata is not overwritten by the legacy heuristic', () => {
  it('a trusted evidenceBasis wins over the legacy processed signature', () => {
    const c = classifyDocument({
      id: 'doc-trusted',
      name: 'site.jpg',
      type: 'image',
      metadata: {
        processingStatus: 'completed',
        extractedChars: 214,
        docRole: 'drawing',
        sourceClass: 'project_evidence',
        evidenceBasis: 'design_intent',
      },
    });
    expect(c.evidenceBasis).toBe('design_intent');
  });

  it('a trusted modality makes the fresh path apply, not the legacy path', () => {
    const c = classifyDocument({
      id: 'doc-trusted-modality',
      name: 'site.jpg',
      type: 'image',
      metadata: {
        processingStatus: 'completed',
        extractedChars: 214,
        modality: 'visual_observation',
      },
    });
    expect(c.evidenceBasis).toBe('model_interpretation');
    expect(c.epistemic).toBe('inferred');
  });
});

// ============================================================================
// The legacy OCR signature on a non-image document.
// ============================================================================

describe('legacy OCR — the non-image pre-Stage-5 signature', () => {
  it('is inferred (a machine transcription), never observed', () => {
    const c = classifyDocument({
      id: 'doc-legacy-ocr',
      name: 'uttekt.pdf',
      type: 'application/pdf',
      metadata: legacyProcessedOcrMetadata(),
    });
    expect(c.modality).toBe('unknown');
    expect(c.evidenceBasis).toBe('unknown');
    expect(c.epistemic).toBe('inferred');
    expect(c.epistemic).not.toBe('observed');
  });

  it('a non-image upload WITHOUT the signature stays observed (no deterministic OCR proof)', () => {
    const c = classifyDocument({
      id: 'doc-plain-upload',
      name: 'spec.pdf',
      type: 'application/pdf',
      metadata: { assetId: 'a', processingStatus: 'completed' },
    });
    expect(c.epistemic).toBe('observed');
  });
});

// ============================================================================
// The actual serialized evidence line, through the real bundle.
// ============================================================================

describe('the serialized model-facing line never claims observed direct-visual truth for legacy content', () => {
  it('a legacy processed image renders basis/epistemic unknown and no direct_visual_record token', async () => {
    transport.bind(corpus());
    const bundle = await buildEvidenceBundle({
      projectId: P,
      profile: 'freeform_professional',
      requestText: 'Fire compartment sign visible on V02 wall',
      explicitTargets: [],
      maxChars: 9000,
      mode: 'cloud',
      now: NOW,
    });
    const line = bundle.text.split('\n').find((l) => l.includes('[id:doc-legacy-img]')) ?? '';
    expect(line).not.toBe('');
    expect(line).not.toContain('[observed]');
    expect(line).not.toContain('[basis:direct_visual_record]');
    expect(line).toContain('[basis:unknown]');
    expect(line).toContain('[unknown]');
  });

  it('a legacy processed non-image (OCR) renders inferred, never observed', async () => {
    transport.bind(corpus());
    const bundle = await buildEvidenceBundle({
      projectId: P,
      profile: 'freeform_professional',
      requestText: 'Greinargerð um brunahólfun í kjallara',
      explicitTargets: [],
      maxChars: 9000,
      mode: 'cloud',
      now: NOW,
    });
    const line = bundle.text.split('\n').find((l) => l.includes('[id:doc-legacy-ocr]')) ?? '';
    expect(line).not.toBe('');
    expect(line).not.toContain('[observed]');
    expect(line).toContain('[inferred]');
  });
});
