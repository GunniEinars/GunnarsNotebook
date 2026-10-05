/**
 * F8 — the synthetic V02 fixture: the deterministic proof of the formal Work
 * Product quality gate WITHOUT a live provider.
 *
 * Sources S1–S9 describe a small wall-survey situation, plus 13 unrelated tasks
 * and 5 unrelated emails that a real selection would have carried as context.
 * A deliberately defective generated candidate must FAIL; a corrected candidate
 * built only from the sources must PASS. No model is involved.
 */

import { describe, it, expect } from 'vitest';
import {
  buildQualityManifest,
  evaluateWorkProductQuality,
  type QualityFinding,
  type QualityList,
  type QualityManifestRef,
  type QualitySource,
} from '../lib/artifacts/quality';

// ── S1–S9, the survey sources ──────────────────────────────────────────────
const SURVEY_SOURCES: QualitySource[] = [
  { id: 'src-s1', sourceType: 'rfi', epistemic: 'confirmed', evidenceBasis: 'canonical_application_state', manifestEligible: true, label: 'RFI-031 — burðarveggur staðfestur' },
  { id: 'src-s2', sourceType: 'document', epistemic: 'unknown', evidenceBasis: 'reported_information', manifestEligible: true, label: 'Efnisskoðun — efni óþekkt' },
  { id: 'src-s3', sourceType: 'communication', epistemic: 'observed', evidenceBasis: 'direct_site_observation', manifestEligible: true, label: 'Vettvangsathugasemd — lagnir sáust' },
  { id: 'src-s4', sourceType: 'meeting_minutes', epistemic: 'observed', evidenceBasis: 'reported_information', manifestEligible: true, openDecision: true, label: 'Fundargerð — ákvörðun um færslu lagna OPN' },
  { id: 'src-s5', sourceType: 'document', epistemic: 'observed', evidenceBasis: 'design_intent', manifestEligible: true, label: 'Opnun 1' },
  { id: 'src-s6', sourceType: 'document', epistemic: 'observed', evidenceBasis: 'design_intent', manifestEligible: true, label: 'Opnun 2' },
  { id: 'src-s7', sourceType: 'document', epistemic: 'observed', evidenceBasis: 'design_intent', manifestEligible: true, label: 'Opnun 3' },
  { id: 'src-s8', sourceType: 'document', epistemic: 'observed', evidenceBasis: 'design_intent', manifestEligible: true, label: 'Opnun 4' },
  { id: 'src-s9', sourceType: 'document', epistemic: 'observed', evidenceBasis: 'design_intent', manifestEligible: true, label: 'Teikning A-101' },
];

// ── Context that was passed to the model but is NOT evidence for this document ─
const UNRELATED_SOURCES: QualitySource[] = [
  ...Array.from({ length: 13 }, (_, i): QualitySource => ({
    id: `task-${i + 1}`, sourceType: 'task', epistemic: 'confirmed', evidenceBasis: 'canonical_application_state', manifestEligible: true, label: `Ótengdur verkþáttur ${i + 1}`,
  })),
  ...Array.from({ length: 5 }, (_, i): QualitySource => ({
    id: `email-${i + 1}`, sourceType: 'communication', epistemic: 'observed', evidenceBasis: 'reported_information', manifestEligible: true, label: `Ótengdur póstur ${i + 1}`,
  })),
];

const ALL_SOURCES = [...SURVEY_SOURCES, ...UNRELATED_SOURCES];
const LINEAGE: QualityManifestRef[] = [{ sourceType: 'project', sourceId: 'proj-1', label: 'Menningarhúsið' }];

// ── The BAD candidate — defects across every required category ──────────────
const BAD_FINDINGS: QualityFinding[] = [
  // EPISTEMIC_UPGRADE: source S2 says the material is UNKNOWN; the candidate
  // states it as a confirmed material.
  { statementId: 'stmt-wall', blockId: 'blk-wall', text: 'Veggurinn er úr málmklæðningu.', epistemic: 'confirmed', evidenceBasis: 'reported_information', sourceIds: ['src-s2'] },
  // OPEN_DECISION_UPGRADED: source S4 records the relocation as OPEN; the
  // candidate states it as a finished action.
  { statementId: 'stmt-move', blockId: 'blk-move', text: 'Þarf að aftengja og færa.', epistemic: 'observed', evidenceBasis: 'reported_information', sourceIds: ['src-s4'] },
  // UNSUPPORTED_ASSERTION: a photo claim with no source at all.
  { statementId: 'stmt-photo', blockId: 'blk-photo', text: 'Ljósmynd sýnir sprungu.', epistemic: 'confirmed', evidenceBasis: 'direct_visual_record', sourceIds: [] },
  // MISSING_TRACEABILITY: cites an id that resolves to nothing.
  { statementId: 'stmt-old', blockId: 'blk-old', text: 'Samkvæmt fyrri skýrslu.', epistemic: 'observed', evidenceBasis: 'historical_precedent', sourceIds: ['does-not-exist'] },
  // MISSING_QUALITY_METADATA: no epistemic classification at all.
  { statementId: 'stmt-mar', blockId: 'blk-mar', text: 'Framkvæmd skal hefjast í mars.' } as QualityFinding,
  // OK on its own, but its source must still reach the manifest.
  { statementId: 'stmt-struct', blockId: 'blk-struct', text: 'Burðarveggur er staðfestur.', epistemic: 'confirmed', evidenceBasis: 'canonical_application_state', sourceIds: ['src-s1'] },
];

// 10 adjacent one-item bullet lists, same role and provenance.
const BAD_LISTS: QualityList[] = Array.from({ length: 10 }, (_, i): QualityList => ({
  blockId: `blk-list-${i + 1}`,
  type: 'bullet_list',
  itemCount: 1,
  role: 'scope',
  provenance: 'document',
}));

// Manifest that forwards everything the model was given: survey sources AND
// the unrelated tasks/emails. Most are never referenced by a finding.
const BAD_MANIFEST: QualityManifestRef[] = [
  ...LINEAGE,
  ...ALL_SOURCES.map((s): QualityManifestRef => ({ sourceType: s.sourceType, sourceId: s.id, label: s.label })),
];

// ── The GOOD candidate — same facts, uncertainty preserved ──────────────────
const GOOD_FINDINGS: QualityFinding[] = [
  { statementId: 'g-struct', blockId: 'g-struct', text: 'Burðarveggur er staðfestur.', epistemic: 'confirmed', evidenceBasis: 'canonical_application_state', sourceIds: ['src-s1'] },
  { statementId: 'g-material', blockId: 'g-material', text: 'Efni veggjar er ekki þekkt.', epistemic: 'unknown', evidenceBasis: 'reported_information', sourceIds: ['src-s2'] },
  { statementId: 'g-services', blockId: 'g-services', text: 'Lagnir sáust á vettvangi.', epistemic: 'observed', evidenceBasis: 'direct_site_observation', sourceIds: ['src-s3'] },
  { statementId: 'g-relocate', blockId: 'g-relocate', text: 'Ákvörðun um færslu lagna er óleyst.', epistemic: 'observed', evidenceBasis: 'reported_information', sourceIds: ['src-s4'], openDecision: true },
  { statementId: 'g-openings', blockId: 'g-openings', text: 'Fjórar opnanir skráðar.', epistemic: 'observed', evidenceBasis: 'design_intent', sourceIds: ['src-s5', 'src-s6', 'src-s7', 'src-s8'] },
  { statementId: 'g-drawing', blockId: 'g-drawing', text: 'Teikning A-101 lögð til grundvallar.', epistemic: 'observed', evidenceBasis: 'design_intent', sourceIds: ['src-s9'] },
];

const GOOD_LISTS: QualityList[] = [
  { blockId: 'g-l1', type: 'bullet_list', itemCount: 4, role: 'openings', provenance: 'document' },
  { blockId: 'g-l2', type: 'bullet_list', itemCount: 3, role: 'observations', provenance: 'communication' },
];

describe('F8 — formal Work Product quality gate (deterministic, no provider)', () => {
  const goodManifest = buildQualityManifest(GOOD_FINDINGS, ALL_SOURCES, LINEAGE);

  it('the defective candidate FAILS, across every required category', () => {
    const report = evaluateWorkProductQuality({
      findings: BAD_FINDINGS,
      sources: ALL_SOURCES,
      manifest: BAD_MANIFEST,
      lists: BAD_LISTS,
      requiredLineage: LINEAGE,
    });
    expect(report.passed, 'the defective candidate must FAIL').toBe(false);
    const codes = new Set(report.issues.map((i) => i.code));
    for (const required of [
      'EPISTEMIC_UPGRADE',
      'MISSING_TRACEABILITY',
      'UNUSED_MANIFEST_SOURCE',
      'LIST_FRAGMENTATION',
      'UNSUPPORTED_ASSERTION',
      'OPEN_DECISION_UPGRADED',
      'MISSING_QUALITY_METADATA',
    ]) {
      expect(codes, `missing issue code ${required}`).toContain(required);
    }
    expect(report.issues.every((i) => i.blockId !== undefined)).toBe(true);
  });

  it('the corrected candidate PASSES', () => {
    const report = evaluateWorkProductQuality({
      findings: GOOD_FINDINGS,
      sources: ALL_SOURCES,
      manifest: goodManifest,
      lists: GOOD_LISTS,
      requiredLineage: LINEAGE,
    });
    expect(report.issues, JSON.stringify(report.issues, null, 2)).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it('the manifest builder emits ONLY referenced evidence plus lineage', () => {
    const ids = goodManifest.map((m) => m.sourceId);
    expect(ids).toContain('proj-1');
    for (const s of SURVEY_SOURCES) expect(ids, `manifest missing ${s.id}`).toContain(s.id);
    // No unrelated task/email leaked into the manifest.
    expect(ids.some((id) => id.startsWith('task-'))).toBe(false);
    expect(ids.some((id) => id.startsWith('email-'))).toBe(false);
  });

  it('is NON-VACUOUS: a single uncertainty upgrade flips a passing document to failing', () => {
    const upgraded = GOOD_FINDINGS.map((f) =>
      f.statementId === 'g-material' ? { ...f, epistemic: 'confirmed' as const } : f
    );
    const report = evaluateWorkProductQuality({
      findings: upgraded,
      sources: ALL_SOURCES,
      manifest: buildQualityManifest(upgraded, ALL_SOURCES, LINEAGE),
      lists: GOOD_LISTS,
      requiredLineage: LINEAGE,
    });
    expect(report.passed).toBe(false);
    expect(report.issues.map((i) => i.code)).toContain('EPISTEMIC_UPGRADE');
    expect(report.issues.find((i) => i.code === 'EPISTEMIC_UPGRADE')?.statementId).toBe('g-material');
  });

  it('a resolver source may legitimately close an open decision', () => {
    const resolver = SURVEY_SOURCES.map((s) =>
      s.id === 'src-s4' ? { ...s, openDecision: false, epistemic: 'confirmed' as const } : s
    );
    const resolved: QualityFinding[] = GOOD_FINDINGS.map((f) =>
      f.statementId === 'g-relocate'
        ? { ...f, openDecision: false, epistemic: 'confirmed' as const }
        : f
    );
    const report = evaluateWorkProductQuality({
      findings: resolved,
      sources: resolver,
      manifest: buildQualityManifest(resolved, resolver, LINEAGE),
      lists: GOOD_LISTS,
      requiredLineage: LINEAGE,
    });
    expect(report.issues.filter((i) => i.code === 'OPEN_DECISION_UPGRADED')).toEqual([]);
  });

  it('distinct list roles/provenance are NOT fragmented', () => {
    const report = evaluateWorkProductQuality({
      findings: [],
      sources: [],
      manifest: [],
      lists: [
        { blockId: 'a', type: 'bullet_list', itemCount: 1, role: 'scope', provenance: 'document' },
        { blockId: 'b', type: 'bullet_list', itemCount: 1, role: 'risks', provenance: 'document' },
        { blockId: 'c', type: 'bullet_list', itemCount: 1, role: 'risks', provenance: 'communication' },
      ],
    });
    expect(report.issues.filter((i) => i.code === 'LIST_FRAGMENTATION')).toEqual([]);
  });
});
