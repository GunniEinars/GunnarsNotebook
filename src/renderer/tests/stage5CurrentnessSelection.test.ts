/**
 * ATLAS RUNTIME STAGE 5 — BLOCKER B1: CURRENTNESS MUST AFFECT SELECTION.
 *
 * Independent review reproduction:
 *   5 superseded drawing candidates + 1 known-current drawing candidate, same
 *   project, comparable relevance, a generic current-state question, constrained
 *   by the normal `focused_question` document cap (3). The known-current source
 *   was omitted and which revision survived depended on the id order.
 *
 * Currentness is NOT an authority score and NOT a global relevance score: these
 * tests prove it never overrides explicit targeting or a materially
 * higher-relevance row. It is a bounded tie-break among otherwise comparable
 * document candidates: current → unknown → superseded.
 *
 * Non-vacuity: the "current id sorts LAST" cases fail against 3.79.x ranking
 * (id order consumes the cap), and pass once the currentness tie-break exists.
 */

import { describe, expect, it } from 'vitest';
import { rankEvidence } from '../lib/evidence/ranking';
import { selectForProfile } from '../lib/evidence/selection';
import { profileOf } from '../lib/evidence/profiles';
import type { Currentness, EvidenceCandidate, EvidenceQuery } from '../lib/evidence/types';

const PROJECT = 'p-stage5-currentness';
const NOW = 1_700_000_000_000;
const PROFILE = 'focused_question';
/** The normal focused_question document cap. */
const DOC_CAP = profileOf(PROFILE).types.document!.maxRows;

function doc(id: string, currentness: Currentness, text = 'steypa vegg'): EvidenceCandidate {
  return {
    id,
    sourceType: 'document',
    reference: '',
    title: text,
    status: 'application/pdf',
    timestamp: null,
    updatedAt: NOW - 1000,
    text,
    epistemic: 'observed',
    sourceClass: 'project_evidence',
    evidenceBasis: 'design_intent',
    currentness,
    modality: 'native_text',
    docRole: 'drawing',
    materiality: 12,
    open: false,
    manifestEligible: true,
    raw: { id, type: 'application/pdf', metadata: { docRole: 'drawing', currentness } },
  };
}

function query(over: Partial<EvidenceQuery> = {}): EvidenceQuery {
  return {
    projectId: PROJECT,
    profile: PROFILE,
    requestText: 'steypa vegg',
    explicitTargets: [],
    now: NOW,
    maxChars: 9000,
    mode: 'cloud',
    ...over,
  };
}

function idsIn(bundle: { text: string }): string[] {
  return [...bundle.text.matchAll(/\[id:([^\]]+)\]/g)].map((m) => m[1]);
}

describe('B1 — a known-current document survives the per-type cap', () => {
  it('renders the current revision when its id sorts AFTER five superseded revisions', () => {
    const candidates = [
      doc('a1', 'superseded'),
      doc('a2', 'superseded'),
      doc('a3', 'superseded'),
      doc('a4', 'superseded'),
      doc('a5', 'superseded'),
      doc('z-current', 'current'),
    ];
    expect(candidates.length).toBeGreaterThan(DOC_CAP);

    const ranked = rankEvidence(candidates, query(), profileOf(PROFILE));
    const bundle = selectForProfile(ranked, query());

    expect(idsIn(bundle)).toContain('z-current');
    // The cap is intact — the current revision did not grow the bundle.
    expect(idsIn(bundle)).toHaveLength(DOC_CAP);
  });

  it('renders the current revision when the ids are reversed (outcome is currentness-driven, not id-driven)', () => {
    const candidates = [
      doc('a-current', 'current'),
      doc('z1', 'superseded'),
      doc('z2', 'superseded'),
      doc('z3', 'superseded'),
      doc('z4', 'superseded'),
      doc('z5', 'superseded'),
    ];
    const ranked = rankEvidence(candidates, query(), profileOf(PROFILE));
    const bundle = selectForProfile(ranked, query());
    expect(idsIn(bundle)).toContain('a-current');
  });

  it('orders current before unknown before superseded among otherwise equal candidates', () => {
    const ranked = rankEvidence(
      [doc('d-sup', 'superseded'), doc('d-unk', 'unknown'), doc('d-cur', 'current')],
      query(),
      profileOf(PROFILE)
    );
    const order = ranked.map((r) => r.id);
    expect(order).toEqual(['d-cur', 'd-unk', 'd-sup']);
  });
});

describe('B1 — currentness never overrides explicit targeting', () => {
  it('retains BOTH explicitly named revisions, current and superseded', () => {
    const candidates = [doc('rev-a', 'superseded'), doc('rev-b', 'current'), doc('noise', 'current')];
    const q = query({
      explicitTargets: [
        { entityType: 'source', entityId: 'rev-a', label: 'Rev A' },
        { entityType: 'source', entityId: 'rev-b', label: 'Rev B' },
      ],
    });
    const bundle = selectForProfile(rankEvidence(candidates, q, profileOf(PROFILE)), q);
    const ids = idsIn(bundle);
    expect(ids).toContain('rev-a');
    expect(ids).toContain('rev-b');
  });

  it('a named superseded row leads a current row — explicit wins over currentness', () => {
    const candidates = [doc('zz-named', 'superseded'), doc('aa-current', 'current')];
    const q = query({ explicitTargets: [{ entityType: 'source', entityId: 'zz-named', label: 'Rev A' }] });
    const ranked = rankEvidence(candidates, q, profileOf(PROFILE));
    expect(ranked[0].id).toBe('zz-named');
    expect(ranked[0].tier).toBe('explicit');
  });
});

describe('B1 — superseded evidence remains retrievable; unknown does not become current', () => {
  it('a superseded revision is still collected and rendered when nothing current competes', () => {
    const bundle = selectForProfile(
      rankEvidence([doc('old-rev', 'superseded')], query(), profileOf(PROFILE)),
      query()
    );
    expect(idsIn(bundle)).toContain('old-rev');
  });

  it('an unknown currentness renders as unknown, never as current', () => {
    const bundle = selectForProfile(
      rankEvidence([doc('unk-rev', 'unknown')], query(), profileOf(PROFILE)),
      query()
    );
    const line = bundle.text.split('\n').find((l) => l.includes('[id:unk-rev]')) ?? '';
    expect(line).toContain('[currentness:unknown]');
    expect(line).not.toContain('[currentness:current]');
  });
});

describe('B1 — currentness is a bounded tie-break, not a relevance override', () => {
  it('a materially higher-relevance superseded row still outranks a weakly relevant current row', () => {
    // The superseded row shares BOTH request tokens (high score); the current
    // row shares only a weak overlap and must not leapfrog it.
    const strong = doc('s-strong', 'superseded', 'steypa vegg');
    const weak: EvidenceCandidate = {
      ...doc('c-weak', 'current', 'algjörlega ótengd lýsing'),
    };
    const ranked = rankEvidence([strong, weak], query(), profileOf(PROFILE));
    expect(ranked[0].id).toBe('s-strong');
    expect(ranked[0].score).toBeGreaterThan(ranked[1].score);
  });
});
