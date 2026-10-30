/**
 * ATLAS RUNTIME STAGE 6 — PHASE 6: GENERATED PROJECT DOCUMENTS.
 *
 * A Digest / PROJECT_STATE is MODEL NARRATIVE, classified BEFORE rendering, and
 * its currentness is derived AT READ TIME from trusted lineage — never a
 * timestamp. The collector half drives the REAL `buildEvidenceBundle`
 * (collect → rank → select → render), so it is the production seam, not a
 * helper re-implementation.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EvidenceCorpus } from './fixtures/evidenceCorpus';
import {
  classifyProjectDocument,
  computeSourceFingerprint,
  deriveGeneratedDocCurrentness,
  isTrustedGeneratedProjectDoc,
  looksLikeGeneratedDocName,
  type GeneratedDocLineage,
} from '../lib/evidence/generatedProjectDocs';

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

const P = 'p-stage6-gen';
const NOW = 1_700_000_000_000;

const SOURCE_DOCS = [
  { id: 's1', revision: null as string | null, updatedAt: NOW - 1000 },
  { id: 's2', revision: null as string | null, updatedAt: NOW - 2000 },
];
const CURRENT_FP = computeSourceFingerprint(SOURCE_DOCS);
const LINEAGE: GeneratedDocLineage = { sources: SOURCE_DOCS };

function corpus(): EvidenceCorpus {
  const base = {
    projects: [{ id: P, name: 'Stage 6 project', status: 'active', projectNr: '6', description: '', metadata: {} }],
    knowledgeBases: { [P]: 'kb-stage6' },
    tasks: [],
    risks: [],
    rfis: [],
    deliverables: [],
    events: [],
    minutes: [],
    communications: [],
    loops: [],
    documents: [
      {
        id: 's1',
        knowledgeBaseId: 'kb-stage6',
        name: 'V02 skjal',
        content: 'steypa vegg V02',
        docType: 'application/pdf',
        metadata: {},
        createdAt: NOW - 3000,
        updatedAt: NOW - 1000,
      },
      {
        id: 's2',
        knowledgeBaseId: 'kb-stage6',
        name: 'V01 skjal',
        content: 'steypa vegg V01',
        docType: 'application/pdf',
        metadata: {},
        createdAt: NOW - 3000,
        updatedAt: NOW - 2000,
      },
      {
        id: 'digest-current',
        knowledgeBaseId: 'kb-stage6',
        name: 'Digest current',
        content: 'samantekt steypa vegg',
        docType: 'text/markdown',
        metadata: { isDigest: true, sourceDocIds: ['s1', 's2'], sourceFingerprint: CURRENT_FP },
        createdAt: NOW - 1000,
        updatedAt: NOW - 1000,
      },
      {
        // NEWER than digest-current, but its lineage does not match the current
        // sources: NEWEST != CURRENT.
        id: 'digest-stale',
        knowledgeBaseId: 'kb-stage6',
        name: 'Digest newest',
        content: 'samantekt steypa vegg',
        docType: 'text/markdown',
        metadata: { isDigest: true, sourceDocIds: ['s1'], sourceFingerprint: 'deadbeef' },
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: 'project-state-stale',
        knowledgeBaseId: 'kb-stage6',
        name: 'Project State',
        content: 'samantekt steypa vegg',
        docType: 'project_state',
        metadata: { isProjectState: true, sourceDocIds: ['s1', 's2'], sourceFingerprint: 'deadbeef' },
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        // Filename-only hint, NO trusted generation metadata → stays unknown.
        id: 'legacy-named',
        knowledgeBaseId: 'kb-stage6',
        name: 'PROJECT_STATE.md',
        content: 'steypa vegg gögn',
        docType: 'application/pdf',
        metadata: {},
        createdAt: NOW - 500,
        updatedAt: NOW - 500,
      },
    ],
    links: [],
  };
  return base as unknown as EvidenceCorpus;
}

beforeEach(() => {
  transport.bind(corpus());
});

describe('generated classification — trusted metadata only, never filename', () => {
  it('a trusted digest is model_narrative / model_interpretation / inferred', () => {
    const c = classifyProjectDocument({ id: 'd', name: 'anything', type: 'text/markdown', metadata: { isDigest: true } });
    expect(c.generated).toBe(true);
    expect(c.sourceClass).toBe('model_narrative');
    expect(c.evidenceBasis).toBe('model_interpretation');
    expect(c.epistemic).toBe('inferred');
    expect(c.modelGenerated).toBe(true);
    expect(c.docRole).toBe('digest');
    expect(c.manifestEligible).toBe(false);
  });

  it('a trusted PROJECT_STATE has identical generated semantics', () => {
    const c = classifyProjectDocument({ id: 'ps', name: 'Project State', type: 'project_state', metadata: { isProjectState: true } });
    expect(c.sourceClass).toBe('model_narrative');
    expect(c.evidenceBasis).toBe('model_interpretation');
    expect(c.epistemic).toBe('inferred');
    expect(c.modelGenerated).toBe(true);
    expect(c.docRole).toBe('project_state');
    expect(c.manifestEligible).toBe(false);
  });

  it('a document MERELY NAMED PROJECT_STATE.md fails closed to unknown', () => {
    const doc = { id: 'x', name: 'PROJECT_STATE.md', type: 'application/pdf', metadata: {} };
    expect(isTrustedGeneratedProjectDoc(doc)).toBe(false);
    expect(looksLikeGeneratedDocName(doc)).toBe(true);
    const c = classifyProjectDocument(doc);
    expect(c.generated).toBe(false);
    expect(c.sourceClass).toBe('unknown');
    expect(c.evidenceBasis).toBe('unknown');
    expect(c.epistemic).toBe('observed');
    expect(c.modelGenerated).toBe(false);
    expect(c.manifestEligible).toBe(false);
  });
});

describe('currentness — read-time lineage, never a timestamp', () => {
  it('a matching source fingerprint yields current', () => {
    const doc = { metadata: { isDigest: true, sourceDocIds: ['s1', 's2'], sourceFingerprint: CURRENT_FP } };
    expect(deriveGeneratedDocCurrentness(doc, LINEAGE)).toBe('current');
  });

  it('a fingerprint that no longer matches yields superseded', () => {
    const doc = { metadata: { isDigest: true, sourceDocIds: ['s1', 's2'], sourceFingerprint: 'stale' } };
    expect(deriveGeneratedDocCurrentness(doc, LINEAGE)).toBe('superseded');
  });

  it('a recorded source that no longer exists yields superseded', () => {
    const doc = { metadata: { isDigest: true, sourceDocIds: ['s1', 'gone'], sourceFingerprint: CURRENT_FP } };
    expect(deriveGeneratedDocCurrentness(doc, LINEAGE)).toBe('superseded');
  });

  it('an id-only lineage that is fully present yields UNKNOWN — same ids ≠ same revisions', () => {
    // The pre-Phase-6 corpus records source ids but no fingerprint. The ids
    // still existing proves the sources EXIST, not that they are unchanged, so
    // the read-time derivation must fail closed.
    const doc = { metadata: { isDigest: true, sourceDocIds: ['s1', 's2'] } };
    expect(deriveGeneratedDocCurrentness(doc, LINEAGE)).toBe('unknown');
  });

  it('same source ids with CHANGED revisions and no fingerprint yields UNKNOWN, never current', () => {
    // A source edited in place keeps the same id but not the same revision. With
    // no trusted fingerprint the change is invisible to an id-only check, so the
    // only safe answer is `unknown`.
    const changed: GeneratedDocLineage = {
      sources: [
        { id: 's1', revision: 'rev-9', updatedAt: NOW },
        { id: 's2', revision: null, updatedAt: NOW },
      ],
    };
    const doc = { metadata: { isDigest: true, sourceDocIds: ['s1', 's2'] } };
    expect(deriveGeneratedDocCurrentness(doc, changed)).toBe('unknown');
    // And the unchanged-revision variant is likewise unknown, because id-only
    // lineage can never prove the recorded content is what is on disk now.
    expect(deriveGeneratedDocCurrentness(doc, LINEAGE)).toBe('unknown');
  });

  it('no trustworthy lineage yields unknown (a timestamp cannot make it current)', () => {
    const doc = { metadata: { isDigest: true, generatedAt: NOW } };
    expect(deriveGeneratedDocCurrentness(doc, LINEAGE)).toBe('unknown');
    expect(deriveGeneratedDocCurrentness(doc, null)).toBe('unknown');
  });

  it('a NEWER document with stale lineage is superseded while an older matching one is current', () => {
    const older = { metadata: { isDigest: true, sourceDocIds: ['s1', 's2'], sourceFingerprint: CURRENT_FP, generatedAt: 1 } };
    const newer = { metadata: { isDigest: true, sourceDocIds: ['s1'], sourceFingerprint: 'stale', generatedAt: NOW } };
    expect(deriveGeneratedDocCurrentness(older, LINEAGE)).toBe('current');
    expect(deriveGeneratedDocCurrentness(newer, LINEAGE)).toBe('superseded');
  });
});

describe('collector seam — classify BEFORE rendering, never a manifest source', () => {
  it('renders generated docs classified with read-time currentness and keeps them out of the manifest', async () => {
    const bundle = await buildEvidenceBundle({
      projectId: P,
      profile: 'freeform_professional',
      requestText: 'steypa vegg',
      explicitTargets: [],
      maxChars: 9000,
      mode: 'cloud',
      now: NOW,
    });

    const lineOf = (id: string) => bundle.text.split('\n').find((l) => l.includes(`[id:${id}]`)) ?? '';

    const current = lineOf('digest-current');
    expect(current).toContain('[class:model_narrative]');
    expect(current).toContain('[basis:model_interpretation]');
    expect(current).toContain('[model-generated]');
    expect(current).toContain('[currentness:current]');

    const stale = lineOf('digest-stale');
    expect(stale).toContain('[model-generated]');
    expect(stale).toContain('[currentness:superseded]');

    const projectState = lineOf('project-state-stale');
    expect(projectState).toContain('[class:model_narrative]');
    expect(projectState).toContain('[currentness:superseded]');

    const legacy = lineOf('legacy-named');
    expect(legacy).toContain('[class:unknown]');
    expect(legacy).not.toContain('[model-generated]');

    for (const id of ['digest-current', 'digest-stale', 'project-state-stale']) {
      expect(bundle.manifest.some((m) => m.sourceId === id)).toBe(false);
    }
  });

  it('H-2: an UNKNOWN-class document with text is NOT a manifest source', async () => {
    const bundle = await buildEvidenceBundle({
      projectId: P,
      profile: 'freeform_professional',
      requestText: 'steypa vegg',
      explicitTargets: [],
      maxChars: 9000,
      mode: 'cloud',
      now: NOW,
    });
    // `legacy-named` is unstamped metadata (sourceClass unknown) and DOES render
    // an excerpt — the exact shape the old `Boolean(text) && !modelGenerated`
    // rule let into the manifest.
    const legacy = bundle.text.split('\n').find((l) => l.includes('[id:legacy-named]')) ?? '';
    expect(legacy).toContain('[class:unknown]');
    expect(bundle.manifest.some((m) => m.sourceId === 'legacy-named')).toBe(false);
    // The unstamped source documents s1/s2 are likewise unknown and excluded.
    expect(bundle.manifest.some((m) => m.sourceId === 's1')).toBe(false);
    expect(bundle.manifest.some((m) => m.sourceId === 's2')).toBe(false);
  });

  it('H-2: a trusted PROJECT_STATE is NOT a manifest source', async () => {
    const bundle = await buildEvidenceBundle({
      projectId: P,
      profile: 'freeform_professional',
      requestText: 'steypa vegg',
      explicitTargets: [],
      maxChars: 9000,
      mode: 'cloud',
      now: NOW,
    });
    expect(bundle.manifest.some((m) => m.sourceId === 'project-state-stale')).toBe(false);
  });

  it('H-2: an eligible project document REMAINS a manifest source', async () => {
    // A dedicated corpus: one classified project_evidence document. Under the
    // Stage-5 class rule it is manifest-eligible, so it must stay a source.
    const c = corpus();
    (c as { documents: unknown[] }).documents = [
      {
        id: 'doc-eligible',
        knowledgeBaseId: 'kb-stage6',
        name: 'Verkskrá steypa vegg',
        content: 'Steypa vegg V02 skv. teikningu.',
        docType: 'application/pdf',
        metadata: { sourceClass: 'project_evidence', evidenceBasis: 'reported_information' },
        createdAt: NOW - 4000,
        updatedAt: NOW - 4000,
      },
    ];
    transport.bind(c);

    const bundle = await buildEvidenceBundle({
      projectId: P,
      profile: 'freeform_professional',
      requestText: 'steypa vegg',
      explicitTargets: [],
      maxChars: 9000,
      mode: 'cloud',
      now: NOW,
    });
    const entry = bundle.manifest.find((m) => m.sourceId === 'doc-eligible');
    expect(entry, 'a classified project_evidence document must stay in the manifest').toBeTruthy();
    expect(entry?.sourceClass).toBe('project_evidence');
  });
});

describe('Notebook surface — no raw ambient PROJECT_STATE, explicit selection classified', () => {
  const PANEL = join(
    process.cwd(),
    'src',
    'renderer',
    'components',
    'notebook',
    'EnhancedChatPanel.tsx'
  );
  // The classification moved into the ONE shared document-context builder so
  // the existing panel and the unified ATLAS surface cannot drift apart.
  const SHARED_CONTEXT = join(
    process.cwd(),
    'src',
    'renderer',
    'lib',
    'notebookDocumentContext.ts'
  );

  it('does not raw-inject PROJECT_STATE and classifies selected documents before rendering', () => {
    const src = readFileSync(PANEL, 'utf8');
    const shared = readFileSync(SHARED_CONTEXT, 'utf8');
    expect(src).not.toContain('auto-injected');
    expect(src).not.toContain('[PROJECT MEMORY');
    // The panel delegates to the shared builder; the builder owns classification.
    expect(src).toContain('buildNotebookDocumentContext');
    expect(shared).toContain('classifyProjectDocument');
    expect(shared).toContain('[model-generated]');
  });
});

