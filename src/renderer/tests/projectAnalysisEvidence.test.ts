/**
 * A broad project analysis must read EVERY linked Notebook.
 *
 * Reproduced from the owner's request: "skjöl í öllum Notebook-möppum". The
 * evidence collector read only `linked[0]`, so four of five linked folders were
 * invisible. The guard below makes a second linked folder a required source.
 */
import { describe, expect, it, vi } from 'vitest';

const invoke = vi.fn(async (command: string, args: Record<string, unknown>) => {
  if (command === 'project_get_linked_knowledge_bases') {
    return [
      { id: 'kb-1', name: 'Fundargerðir' },
      { id: 'kb-2', name: 'Ölgerðin — skjöl' },
    ];
  }
  if (command === 'knowledgebase_list_documents') {
    if (args.id === 'kb-1') {
      return [
        {
          id: 'doc-1',
          name: 'Fundargerð 004.txt',
          content: 'Fundur um steypu og burðarvirki.',
          knowledgeBaseId: 'kb-1',
          createdAt: 1,
          updatedAt: 3,
        },
      ];
    }
    if (args.id === 'kb-2') {
      return [
        {
          id: 'doc-2',
          name: 'Hönnunarforsendur.txt',
          content: 'Brunahólfun og flóttaleiðir í kjallara.',
          knowledgeBaseId: 'kb-2',
          createdAt: 1,
          updatedAt: 2,
        },
      ];
    }
  }
  return [];
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (...args: unknown[]) => invoke(...(args as [string, Record<string, unknown>])),
  },
}));

import { collectProjectEvidence } from '../lib/evidence/collect';
import { profileOf } from '../lib/evidence/profiles';

describe('project analysis document coverage', () => {
  it('reads documents from every linked Notebook, not just the first', async () => {
    const result = await collectProjectEvidence({
      projectId: 'project-1',
      profile: profileOf('project_analysis'),
      requestText: 'Farðu yfir verkefnið og skjölin í öllum Notebook-möppum.',
      explicitTargets: [],
      now: 1_700_000_000_000,
      mode: 'cloud',
    });
    const documents = result.candidates.filter((row) => row.sourceType === 'document');
    expect(documents.map((row) => row.id).sort()).toEqual(['doc-1', 'doc-2']);
    expect(documents.map((row) => row.title)).toEqual(
      expect.arrayContaining([
        'Fundargerð 004.txt — Fundargerðir',
        'Hönnunarforsendur.txt — Ölgerðin — skjöl',
      ])
    );
  });
});
