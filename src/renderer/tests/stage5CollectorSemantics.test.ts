/**
 * ATLAS RUNTIME STAGE 5 — DOCUMENT / ATTACHMENT SEMANTICS.
 *
 * The deterministic mapping from a stored document to the shared vocabulary,
 * proved against the G9 acceptance shapes. It guesses nothing: file extensions
 * carry no meaning, `docRole` never implies `sourceClass`, an image's rendered
 * text is classified by HOW it was obtained, and an unclassifiable row fails
 * closed to `unknown`.
 */

import { describe, expect, it } from 'vitest';
import {
  classifyAttachmentModality,
  classifyDocument,
  isDigestDocument,
  isImageDocument,
  isProjectStateDocument,
} from '../lib/evidence/documentClass';

describe('Stage 5 — a file extension is not semantic role evidence', () => {
  it('generic PDF / DOCX / XLSX stay docRole unknown and sourceClass unknown', () => {
    for (const type of ['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']) {
      const c = classifyDocument({ id: 'd', name: `file.${type}`, type, metadata: {} });
      expect(c.docRole).toBe('unknown');
      expect(c.sourceClass).toBe('unknown');
      expect(c.evidenceBasis).toBe('unknown');
      expect(c.currentness).toBe('unknown');
    }
  });

  it('a legacy row missing all new fields does not crash and fails closed', () => {
    const c = classifyDocument({ id: 'legacy', name: 'gömlu teikningar', type: 'application/pdf' });
    expect(c.sourceClass).toBe('unknown');
    expect(c.evidenceBasis).toBe('unknown');
    expect(c.docRole).toBe('unknown');
    expect(c.currentness).toBe('unknown');
  });
});

describe('Stage 5 — docRole and sourceClass are independent', () => {
  it('a current issued drawing is project_evidence / design_intent', () => {
    const c = classifyDocument({
      id: 'd-cur',
      name: 'A-402.pdf',
      type: 'application/pdf',
      metadata: { docRole: 'drawing', sourceClass: 'project_evidence', evidenceBasis: 'design_intent' },
    });
    expect(c.docRole).toBe('drawing');
    expect(c.sourceClass).toBe('project_evidence');
    expect(c.evidenceBasis).toBe('design_intent');
  });

  it('a historical drawing is reference_material / historical_precedent (docRole drawing does NOT force project_evidence)', () => {
    const c = classifyDocument({
      id: 'd-old',
      name: 'Gömul teikning.pdf',
      type: 'application/pdf',
      metadata: { docRole: 'drawing', sourceClass: 'reference_material', evidenceBasis: 'historical_precedent' },
    });
    expect(c.docRole).toBe('drawing');
    expect(c.sourceClass).toBe('reference_material');
    expect(c.evidenceBasis).toBe('historical_precedent');
  });

  it('a regulation is regulatory_requirement; a standard defaults to technical_reference', () => {
    const reg = classifyDocument({
      id: 'reg',
      name: 'Byggingarreglugerð.pdf',
      type: 'application/pdf',
      metadata: { docRole: 'regulation', sourceClass: 'reference_material', evidenceBasis: 'regulatory_requirement' },
    });
    expect(reg.sourceClass).toBe('reference_material');
    expect(reg.evidenceBasis).toBe('regulatory_requirement');

    const standard = classifyDocument({
      id: 'std',
      name: 'IST-35.pdf',
      type: 'application/pdf',
      metadata: { docRole: 'standard', sourceClass: 'reference_material', evidenceBasis: 'technical_reference' },
    });
    expect(standard.evidenceBasis).toBe('technical_reference');
  });

  it('docRole does not IMPLY a basis: a drawing with no basis set is basis unknown, not design_intent', () => {
    const c = classifyDocument({
      id: 'd-nb',
      name: 'A-1.pdf',
      type: 'application/pdf',
      metadata: { docRole: 'drawing', sourceClass: 'project_evidence' },
    });
    expect(c.evidenceBasis).toBe('unknown');
  });

  it('a regulation defaults to regulatory_requirement; a standard to technical_reference', () => {
    const reg = classifyDocument({ id: 'r', name: 'Reglugerð.pdf', type: 'application/pdf', metadata: { docRole: 'regulation' } });
    expect(reg.sourceClass).toBe('reference_material');
    expect(reg.evidenceBasis).toBe('regulatory_requirement');
    const std = classifyDocument({ id: 's', name: 'IST.pdf', type: 'application/pdf', metadata: { docRole: 'standard' } });
    expect(std.sourceClass).toBe('reference_material');
    expect(std.evidenceBasis).toBe('technical_reference');
    // A trusted explicit basis always wins over the default.
    const stdReg = classifyDocument({
      id: 'sr',
      name: 'Norm.pdf',
      type: 'application/pdf',
      metadata: { docRole: 'standard', evidenceBasis: 'regulatory_requirement' },
    });
    expect(stdReg.evidenceBasis).toBe('regulatory_requirement');
  });
});

describe('Stage 5 — visual semantics: raw image vs model caption vs OCR', () => {
  it('a raw image with a trusted direct_visual_record basis stays direct_visual_record / observed', () => {
    const c = classifyDocument({
      id: 'photo',
      name: 'V02.jpg',
      type: 'image',
      metadata: { sourceClass: 'project_evidence', evidenceBasis: 'direct_visual_record' },
    });
    expect(isImageDocument({ type: 'image' })).toBe(true);
    expect(c.sourceClass).toBe('project_evidence');
    expect(c.evidenceBasis).toBe('direct_visual_record');
    expect(c.epistemic).toBe('observed');
    expect(c.modelGenerated).toBe(false);
  });

  it('an AI caption is visual_observation / model_interpretation / inferred / model-generated', () => {
    const c = classifyDocument({
      id: 'cap',
      name: 'V02.jpg',
      type: 'image',
      metadata: { sourceClass: 'project_evidence', modality: 'visual_observation' },
    });
    expect(c.modality).toBe('visual_observation');
    expect(c.evidenceBasis).toBe('model_interpretation');
    expect(c.epistemic).toBe('inferred');
    expect(c.modelGenerated).toBe(true);
  });

  it('an OCR transcription is vision_transcription / inferred and never observed', () => {
    const c = classifyDocument({
      id: 'ocr',
      name: 'scan.png',
      type: 'image',
      metadata: { sourceClass: 'project_evidence', modality: 'vision_transcription' },
    });
    expect(c.modality).toBe('vision_transcription');
    expect(c.epistemic).toBe('inferred');
    expect(c.modelGenerated).toBe(false);
  });

  it('attachment chunks follow the same modality rules', () => {
    expect(classifyAttachmentModality('vision_transcription', false)).toMatchObject({
      modality: 'vision_transcription',
      epistemic: 'inferred',
      modelGenerated: false,
    });
    expect(classifyAttachmentModality('visual_observation', false)).toMatchObject({
      modality: 'visual_observation',
      evidenceBasis: 'model_interpretation',
      epistemic: 'inferred',
      modelGenerated: true,
    });
    expect(classifyAttachmentModality('native_text', true)).toMatchObject({
      evidenceBasis: 'reported_information',
      epistemic: 'tentative',
    });
  });
});

describe('Stage 5 — model-narrative quarantine', () => {
  it('a digest document is model_narrative / model_interpretation / inferred / model-generated', () => {
    const c = classifyDocument({ id: 'dig', name: 'Digest', type: 'text/markdown', metadata: { isDigest: true } });
    expect(isDigestDocument({ metadata: { isDigest: true } })).toBe(true);
    expect(c.sourceClass).toBe('model_narrative');
    expect(c.evidenceBasis).toBe('model_interpretation');
    expect(c.epistemic).toBe('inferred');
    expect(c.docRole).toBe('digest');
    expect(c.modelGenerated).toBe(true);
  });

  it('a PROJECT_STATE document is model_narrative and never a citable source', () => {
    const c = classifyDocument({ id: 'ps', name: 'Project State', type: 'project_state', metadata: { isProjectState: true } });
    expect(isProjectStateDocument({ type: 'project_state' })).toBe(true);
    expect(c.sourceClass).toBe('model_narrative');
    expect(c.docRole).toBe('project_state');
    expect(c.modelGenerated).toBe(true);
  });

  it('a published artifact document is a work_product via its trusted artifactId', () => {
    const c = classifyDocument({
      id: 'pub',
      name: 'V02 — Úttekt.docx',
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      metadata: { generated: true, artifactId: 'art-A', artifactRevisionId: 'rev-1' },
    });
    expect(c.sourceClass).toBe('work_product');
    expect(c.evidenceBasis).toBe('authored_work_product');
    expect(c.docRole).toBe('published_work_product');
    expect(c.artifactId).toBe('art-A');
    expect(c.workProduct).toBe(true);
  });
});

describe('Stage 5 — currentness', () => {
  it('unknown is not current; superseded remains classified and retrievable', () => {
    const legacy = classifyDocument({ id: 'l', name: 'x.pdf', type: 'application/pdf', metadata: {} });
    expect(legacy.currentness).toBe('unknown');

    const sup = classifyDocument({
      id: 's',
      name: 'A-402 Rev A.pdf',
      type: 'application/pdf',
      metadata: { docRole: 'drawing', sourceClass: 'project_evidence', currentness: 'superseded', supersededById: 'd-b' },
    });
    expect(sup.currentness).toBe('superseded');
  });
});
