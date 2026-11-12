/**
 * A linked Notebook is a FOLDER LINK, not a provenance guarantee.
 *
 * The live G9 project has a linked "M-Hús Notebook" whose documents belong to
 * Menningarhús í Skagafirði. The previous analysis stamped every linked document
 * of unknown provenance as project evidence, so another project's cost estimate
 * could be cited as a G9 fact. Project linkage alone is not enough: the document
 * must name THIS project. Coverage is still shown; it is just not evidence.
 */
import { describe, expect, it, vi } from 'vitest';

const G9_DOC = {
  id: 'doc-g9',
  name: 'G9 - Hönnunarfundur - nr 007 - 20261103.pdf',
  content: 'G9 - Ölgerðin. 3.11.2026: unnið að gögnum vegna gata milli G9 og G11.',
  knowledgeBaseId: 'kb-g9',
  createdAt: 1,
  updatedAt: 5,
};

const MHUS_DOC = {
  id: 'doc-mhus',
  name: 'M-Hús kostnaðaráætlun verkfræðifaga (ID 515999).xlsx',
  content: 'Menningarhús í Skagafirði — kostnaðaráætlun verkfræðifaga.',
  knowledgeBaseId: 'kb-mhus',
  createdAt: 1,
  updatedAt: 9,
};

const invoke = vi.fn(async (command: string, args: Record<string, unknown>) => {
  if (command === 'project_get_linked_knowledge_bases') {
    return [
      { id: 'kb-g9', name: 'Ölgerðin — skjöl' },
      { id: 'kb-mhus', name: 'M-Hús Notebook' },
    ];
  }
  if (command === 'knowledgebase_list_documents') {
    if (args.id === 'kb-g9') return [G9_DOC];
    if (args.id === 'kb-mhus') return [MHUS_DOC];
  }
  if (command === 'knowledgebase:query') return { results: [] };
  return [];
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (...args: unknown[]) => invoke(...(args as [string, Record<string, unknown>])),
  },
}));

import { collectProjectEvidence } from '../lib/evidence/collect';
import { profileOf } from '../lib/evidence/profiles';

describe('linked Notebook document relevance', () => {
  it('does not promote another project’s document to project evidence', async () => {
    const result = await collectProjectEvidence({
      projectId: 'project-g9',
      projectName: 'G9 - Ölgerðin',
      profile: profileOf('project_analysis'),
      requestText: 'Farðu yfir verkefnið og skjölin í öllum Notebook-möppum.',
      explicitTargets: [],
      now: 1_700_000_000_000,
      mode: 'cloud',
    });
    const documents = result.candidates.filter((row) => row.sourceType === 'document');
    const g9 = documents.find((row) => row.id === 'doc-g9');
    const mhus = documents.find((row) => row.id === 'doc-mhus');

    // The G9 folder's own document is project evidence and citable.
    expect(g9?.manifestEligible).toBe(true);
    expect(g9?.sourceClass).toBe('project_evidence');
    expect(g9?.title).toBe('G9 - Hönnunarfundur - nr 007 - 20261103.pdf — Ölgerðin — skjöl');

    // The M-Hús folder is still COVERAGE (the folder was opened), but the
    // document does not name G9 and must not be citable project evidence.
    expect(mhus).toBeDefined();
    expect(mhus?.manifestEligible).toBe(false);
    expect(mhus?.sourceClass).not.toBe('project_evidence');
    expect(mhus?.title).toContain('does not name this project');
    expect(mhus?.note).toContain('not project evidence');
  });
});
