/**
 * ATLAS RUNTIME STAGE 6 — PHASE 0G: KB RETRIEVAL SCOPE.
 *
 * FROZEN FUTURE CONTRACT (architecture §23, Correction 11):
 *   With NO active project and NO explicit KB selection, there is NO implicit
 *   search across every project's KB. Global/reference KB access requires either
 *   `knowledge_bases.metadata.scope = global` or an explicit KB selection /
 *   explicit search intent.
 *
 * CURRENT v3.79.18 BEHAVIOUR (the defect):
 *   `ragService.autoDetectKbIds(undefined)` falls back to
 *   `knowledgebase:list` (EVERY knowledge base) and searches all of them.
 *
 * The first test encodes the FUTURE contract and is RED today. The two frozen
 * tests prove that explicit selection and project-scoped retrieval — the
 * ALLOWED targets — keep working, so the future fix cannot over-correct.
 *
 * Expected green phase: Phase 6 (architecture §31).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const invoke = vi.fn(async (command: string, _args?: unknown): Promise<unknown> => {
  switch (command) {
    case 'knowledgebase:list':
      return [
        { id: 'kb-a', name: 'Verkefni A gögn' },
        { id: 'kb-b', name: 'Verkefni B gögn' },
      ];
    case 'project:getLinkedKnowledgeBases': {
      const projectId = (_args as { id?: string } | undefined)?.id;
      if (projectId === 'project-a') return [{ id: 'kb-a-linked', name: 'Verkefni A tengd gögn' }];
      if (projectId === 'project-b') return [{ id: 'kb-b-linked', name: 'Verkefni B tengd gögn' }];
      return [{ id: 'kb-linked', name: 'Tengd gögn' }];
    }
    case 'knowledgebase:semanticSearch':
      return [];
    default:
      return undefined;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args?: unknown) => invoke(command, args),
    listen: async () => () => {},
  },
}));

import { ragService } from '../lib/ragService';

/** Every kbId the retrieval layer actually searched this test. */
function searchedKbIds(): string[] {
  return invoke.mock.calls
    .filter(([command]) => command === 'knowledgebase:semanticSearch')
    .map(([, args]) => (args as { kbId?: string } | undefined)?.kbId)
    .filter((id): id is string => Boolean(id));
}

beforeEach(() => invoke.mockClear());

describe('KB scope — no implicit cross-project search (RED — Phase 6)', () => {
  it('with no active project and no explicit selection, searches NO knowledge base', async () => {
    await ragService.query({ query: 'steypa' });

    expect(
      searchedKbIds(),
      'retrieval searched every project KB without an active project or explicit selection'
    ).toEqual([]);
  });
});

describe('KB scope — explicitly allowed targets remain (frozen)', () => {
  it('an explicitly selected KB is still searched', async () => {
    await ragService.query({ query: 'steypa', kbIds: ['kb-selected'] });

    expect(searchedKbIds()).toContain('kb-selected');
  });

  it('a project-scoped search still uses that project linked KBs', async () => {
    await ragService.query({ query: 'steypa', projectId: 'project-1' });

    expect(searchedKbIds()).toEqual(['kb-linked']);
  });

  it('Project A retrieval never searches Project B linked KBs', async () => {
    await ragService.query({ query: 'steypa', projectId: 'project-a' });

    expect(searchedKbIds()).toEqual(['kb-a-linked']);
    expect(searchedKbIds()).not.toContain('kb-b-linked');
  });
});
