/**
 * ATLAS RUNTIME STAGE 5 — COLLECTOR SEMANTICS THROUGH THE REAL BUNDLE.
 *
 * Drives `buildEvidenceBundle` over the corpus transport, so the assertions are
 * about the rendered context and the persisted-shape manifest, not a helper:
 *   • register status is application state; its prose carries `[reported]`;
 *   • the manifest entry for a narrative row carries the `[reported]` note;
 *   • a digest / PROJECT_STATE document is rendered as model narrative and is
 *     NEVER a manifest source;
 *   • Artifact A cannot cite its own prior publication, but may cite B's;
 *   • a generic document fails closed to unknown class/basis.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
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

const P = 'p-stage5';
const NOW = 1_700_000_000_000;

function corpus(): EvidenceCorpus {
  const base = {
    projects: [{ id: P, name: 'Stage 5 project', status: 'active', projectNr: '5', description: '', metadata: {} }],
    knowledgeBases: { [P]: 'kb-stage5' },
    tasks: [
      {
        id: 't-1',
        projectId: P,
        title: 'Steypa V02 vegg',
        status: 'todo',
        description: 'Ný steypa.',
        dueDate: NOW + 5 * 86_400_000,
        updatedAt: NOW - 86_400_000,
      },
    ],
    risks: [],
    rfis: [],
    deliverables: [],
    events: [],
    minutes: [],
    communications: [],
    loops: [],
    documents: [
      {
        id: 'doc-self',
        knowledgeBaseId: 'kb-stage5',
        name: 'V02 úttekt (published)',
        content: 'V02 skjal um steypu og vegg.',
        metadata: { generated: true, artifactId: 'art-A', artifactRevisionId: 'rev-1' },
        createdAt: NOW - 1000,
        updatedAt: NOW - 1000,
      },
      {
        id: 'doc-other',
        knowledgeBaseId: 'kb-stage5',
        name: 'V01 úttekt (published)',
        content: 'V02 samhengi: V01 skjal um steypu.',
        metadata: { generated: true, artifactId: 'art-B', artifactRevisionId: 'rev-9' },
        createdAt: NOW - 1000,
        updatedAt: NOW - 1000,
      },
      {
        id: 'doc-digest',
        knowledgeBaseId: 'kb-stage5',
        name: 'V02 digest',
        content: 'V02 samantekt: steypa og veggur.',
        metadata: { isDigest: true },
        createdAt: NOW - 1000,
        updatedAt: NOW - 1000,
      },
      {
        id: 'doc-generic',
        knowledgeBaseId: 'kb-stage5',
        name: 'V02 generic.pdf',
        content: 'V02 efni um steypu.',
        metadata: {},
        createdAt: NOW - 1000,
        updatedAt: NOW - 1000,
      },
    ],
    links: [],
  };
  return base as unknown as EvidenceCorpus;
}

beforeEach(() => {
  transport.bind(corpus());
});

describe('Stage 5 — register rows are application state; their prose is [reported]', () => {
  it('a task renders the canonical cluster and a [reported] marker, and its manifest entry carries [reported]', async () => {
    const bundle = await buildEvidenceBundle({
      projectId: P,
      profile: 'freeform_professional',
      requestText: 'Hvað er í gangi með steypuna?',
      explicitTargets: [],
      maxChars: 9000,
      mode: 'cloud',
      now: NOW,
    });
    const taskLine = bundle.text.split('\n').find((l) => l.includes('[id:t-1]')) ?? '';
    expect(taskLine.startsWith('- [class:application_state][confirmed][basis:canonical_application_state] [reported]')).toBe(true);
    const entry = bundle.manifest.find((m) => m.sourceId === 't-1');
    expect(entry?.note).toBe('[reported]');
    expect(entry?.sourceClass).toBe('application_state');
    expect(entry?.evidenceBasis).toBe('canonical_application_state');
  });
});

describe('Stage 5 — model-narrative documents are quarantined', () => {
  it('a digest document is rendered as model narrative and is never a manifest source', async () => {
    const bundle = await buildEvidenceBundle({
      projectId: P,
      profile: 'freeform_professional',
      requestText: 'V02 steypa veggur',
      explicitTargets: [],
      maxChars: 9000,
      mode: 'cloud',
      now: NOW,
    });
    const digestLine = bundle.text.split('\n').find((l) => l.includes('[id:doc-digest]'));
    if (digestLine) {
      expect(digestLine).toContain('[class:model_narrative]');
      expect(digestLine).toContain('[basis:model_interpretation]');
      expect(digestLine).toContain('[model-generated]');
    }
    expect(bundle.manifest.some((m) => m.sourceId === 'doc-digest')).toBe(false);
  });
});

describe('Stage 5 — the Artifact self-reference guard', () => {
  it('excludes the artifact being grounded, but keeps another artifact publication', async () => {
    transport.bind(corpus());
    const bundle = await buildEvidenceBundle({
      projectId: P,
      profile: 'freeform_professional',
      requestText: 'V02 steypa veggur',
      explicitTargets: [],
      maxChars: 9000,
      mode: 'cloud',
      now: NOW,
      excludeArtifactId: 'art-A',
    });
    const ids = [...bundle.text.matchAll(/\[id:([^\]]+)\]/g)].map((m) => m[1]);
    expect(ids).not.toContain('doc-self');
    expect(ids).toContain('doc-other');
  });

  it('without the guard the self publication is collected (proving the guard does the work)', async () => {
    transport.bind(corpus());
    const bundle = await buildEvidenceBundle({
      projectId: P,
      profile: 'freeform_professional',
      requestText: 'V02 steypa veggur',
      explicitTargets: [],
      maxChars: 9000,
      mode: 'cloud',
      now: NOW,
    });
    const ids = [...bundle.text.matchAll(/\[id:([^\]]+)\]/g)].map((m) => m[1]);
    expect(ids).toContain('doc-self');
    expect(ids).toContain('doc-other');
  });
});

describe('Stage 5 — a published work product is a work_product; a generic document fails closed', () => {
  it('classifies each document by its trusted metadata', async () => {
    const bundle = await buildEvidenceBundle({
      projectId: P,
      profile: 'freeform_professional',
      requestText: 'V02 steypa veggur',
      explicitTargets: [],
      maxChars: 9000,
      mode: 'cloud',
      now: NOW,
    });
    const self = bundle.manifest.find((m) => m.sourceId === 'doc-other');
    expect(self?.sourceClass).toBe('work_product');
    expect(self?.evidenceBasis).toBe('authored_work_product');
    const generic = bundle.text.split('\n').find((l) => l.includes('[id:doc-generic]')) ?? '';
    expect(generic).toContain('[class:unknown]');
    expect(generic).toContain('[basis:unknown]');
  });
});
