/**
 * ATLAS RUNTIME STAGE 5 — MODEL NARRATIVE IS NEVER THE SOURCE.
 *
 * The stored `analysisJson` is MODEL-GENERATED synthesis. Its validated
 * findings may anchor a message (their excerpt is a verbatim quote from the
 * message), but the model's `summary` must never be what the candidate renders
 * as the source. The raw message remains the citable evidence; the analysis may
 * reference it, never replace it.
 *
 * G9-I: an AI meeting analysis must not become Artifact provenance — the
 * underlying meeting/message record remains the source.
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

const P = 'p-stage5-narr';
const NOW = 1_700_000_000_000;

const FABRICATED = 'V02 ER ELDHERBERGI MED SAMÞYKKTU LEYFI';

function corpus(): EvidenceCorpus {
  return {
    projects: [{ id: P, name: 'Stage 5', status: 'active', projectNr: '5', description: '', metadata: {} }],
    knowledgeBases: { [P]: 'kb-narr' },
    tasks: [],
    risks: [],
    rfis: [],
    deliverables: [],
    events: [],
    minutes: [],
    communications: [
      {
        id: 'c-narr',
        projectId: P,
        provider: 'outlook',
        externalId: 'ENTRY-NARR',
        threadId: 'THREAD-NARR',
        kind: 'email',
        subject: 'Staða á V02',
        // The message itself says something narrow and factual.
        bodyText: 'Nákvæm staða: steypa í V02 vegg er kláruð.',
        timestamp: NOW - 86_400_000,
        updatedAt: NOW - 86_400_000,
        senderName: 'Hekla Birna',
        senderEmail: 'hekla@arkis.example',
        participants: '[]',
        associationState: 'trusted',
        analysisState: 'analyzed',
        // The MODEL invented a much stronger claim that is NOT in the message.
        analysisJson: JSON.stringify({
          summary: FABRICATED,
          findings: [],
          analyzedAt: NOW - 86_400_000,
          version: 'lci-2',
        }),
        dismissed: false,
      },
    ],
    loops: [],
    documents: [],
    links: [],
  } as unknown as EvidenceCorpus;
}

beforeEach(() => {
  transport.bind(corpus());
});

describe('Stage 5 — the model summary never becomes the source', () => {
  it('renders the message’s own words, never the stored model summary', async () => {
    const bundle = await buildEvidenceBundle({
      projectId: P,
      profile: 'freeform_professional',
      requestText: 'V02 steypa staða',
      explicitTargets: [],
      maxChars: 9000,
      mode: 'cloud',
      now: NOW,
    });
    expect(bundle.text).not.toContain(FABRICATED);
    expect(bundle.text).not.toContain('eldherbergi');
    expect(bundle.text).toContain('steypa í V02 vegg er kláruð');
  });

  it('the message is still the manifested source — the analysis does not replace it', async () => {
    const bundle = await buildEvidenceBundle({
      projectId: P,
      profile: 'freeform_professional',
      requestText: 'V02 steypa staða',
      explicitTargets: [],
      maxChars: 9000,
      mode: 'cloud',
      now: NOW,
    });
    const entry = bundle.manifest.find((m) => m.sourceId === 'c-narr');
    expect(entry).toBeDefined();
    expect(entry?.sourceClass).toBe('project_evidence');
    expect(entry?.evidenceBasis).toBe('reported_information');
    expect(entry?.note).toBe('[reported]');
  });
});
