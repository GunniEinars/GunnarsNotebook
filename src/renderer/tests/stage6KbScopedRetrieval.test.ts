/**
 * ATLAS RUNTIME STAGE 6 — PHASE 6: KB SCOPED RETRIEVAL.
 *
 * SCOPE BEFORE RANKING, proved through the REAL `ragService.query` and the REAL
 * `kbScope.resolveKbScope` — only the IPC boundary is mocked.
 *
 *   • No project + no explicit selection + no explicit global intent → NOTHING
 *     is searched. There is no "search every knowledge base" fallback.
 *   • A project scope enumerates only that project's linked KBs, and a foreign
 *     project is STRUCTURALLY impossible to enter the candidate set — a
 *     stronger-scoring foreign chunk cannot displace a weak in-project one.
 *   • An explicit selection is honoured exactly, and does not broaden.
 *   • An explicit global/reference scope is honoured only when asked for.
 *   • Switching projects re-scopes the candidate set; dropping the project with
 *     no explicit selection yields no search.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

interface Kb {
  id: string;
  name: string;
}

const linkedByProject: Record<string, Kb[]> = {
  'project-a': [{ id: 'kb-a', name: 'A gögn' }],
  'project-b': [{ id: 'kb-b', name: 'B gögn' }],
  'project-empty': [],
};

const allKbs: Kb[] = [
  { id: 'kb-a', name: 'A gögn' },
  { id: 'kb-b', name: 'B gögn' },
];

const invoke = vi.fn(async (command: string, args?: unknown): Promise<unknown> => {
  const a = (args ?? {}) as Record<string, unknown>;
  switch (command) {
    case 'knowledgebase:list':
      return allKbs;
    case 'project:getLinkedKnowledgeBases':
      return linkedByProject[String(a.id)] ?? [];
    case 'knowledgebase:semanticSearch':
      if (a.kbId === 'kb-a') return [{ chunk_id: 'a-chunk', score: 0.2, text: 'A weak fire door note' }];
      if (a.kbId === 'kb-b') return [{ chunk_id: 'b-chunk', score: 0.99, text: 'B perfect fire door' }];
      if (a.kbId === 'kb-selected') return [{ chunk_id: 's-chunk', score: 0.5, text: 'selected' }];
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

const { ragService } = await import('../lib/ragService');
const { resolveKbScope } = await import('../lib/kbScope');

function searchedKbIds(): string[] {
  return invoke.mock.calls
    .filter(([command]) => command === 'knowledgebase:semanticSearch')
    .map(([, args]) => (args as { kbId?: string } | undefined)?.kbId)
    .filter((id): id is string => Boolean(id));
}

beforeEach(() => invoke.mockClear());

describe('resolveKbScope — the one structural scope contract', () => {
  it('no project + no selection + no global intent resolves to NONE', async () => {
    expect(await resolveKbScope({})).toMatchObject({ kind: 'none', kbIds: [] });
    expect(await resolveKbScope({ projectId: null })).toMatchObject({ kind: 'none', kbIds: [] });
  });

  it('a project resolves to that project’s linked KBs only', async () => {
    expect(await resolveKbScope({ projectId: 'project-a' })).toMatchObject({
      kind: 'project',
      projectId: 'project-a',
      kbIds: ['kb-a'],
    });
  });

  it('a project with no linked KBs resolves to the project scope with NO candidates (never global)', async () => {
    const scope = await resolveKbScope({ projectId: 'project-empty' });
    expect(scope.kind).toBe('project');
    expect(scope.kbIds).toEqual([]);
  });

  it('an explicit selection wins and is never broadened', async () => {
    expect(await resolveKbScope({ kbIds: ['kb-selected'] })).toMatchObject({
      kind: 'explicit_selected_documents',
      kbIds: ['kb-selected'],
    });
  });

  it('global/reference requires an explicit signal; a project still wins over it', async () => {
    expect(await resolveKbScope({ allowGlobalReference: true })).toMatchObject({
      kind: 'explicit_global_reference',
      kbIds: ['kb-a', 'kb-b'],
    });
    expect(await resolveKbScope({ projectId: 'project-a', allowGlobalReference: true })).toMatchObject({
      kind: 'project',
      kbIds: ['kb-a'],
    });
  });
});

describe('ragService — scope is applied BEFORE retrieval', () => {
  it('no project and no explicit scope searches NO knowledge base', async () => {
    await ragService.query({ query: 'steypa' });
    expect(searchedKbIds()).toEqual([]);
  });

  it('project A cannot see project B, even when B scores FAR higher', async () => {
    const res = await ragService.query({ query: 'fire door', projectId: 'project-a' });

    expect(searchedKbIds()).toEqual(['kb-a']);
    const text = res.context?.contextText ?? '';
    expect(text).toContain('A weak fire door note');
    expect(text).not.toContain('B perfect fire door');
    expect(res.context?.relevantDocuments.map((d) => d.id)).toEqual(['a-chunk']);
  });

  it('switching project re-scopes the candidate set', async () => {
    await ragService.query({ query: 'fire door', projectId: 'project-a' });
    expect(searchedKbIds()).toEqual(['kb-a']);

    invoke.mockClear();
    await ragService.query({ query: 'fire door', projectId: 'project-b' });
    expect(searchedKbIds()).toEqual(['kb-b']);
  });

  it('dropping the project (no explicit selection) re-scopes to nothing', async () => {
    await ragService.query({ query: 'fire door', projectId: 'project-a' });
    invoke.mockClear();
    await ragService.query({ query: 'fire door' });
    expect(searchedKbIds()).toEqual([]);
  });

  it('an explicit selected KB is searched and no other KB is touched', async () => {
    const res = await ragService.query({ query: 'fire door', kbIds: ['kb-selected'] });
    expect(searchedKbIds()).toEqual(['kb-selected']);
    expect(res.context?.relevantDocuments.map((d) => d.id)).toEqual(['s-chunk']);
  });

  it('an explicit global/reference request may search the whole library', async () => {
    await ragService.query({ query: 'fire door', allowGlobalReference: true });
    expect(new Set(searchedKbIds())).toEqual(new Set(['kb-a', 'kb-b']));
  });
});
