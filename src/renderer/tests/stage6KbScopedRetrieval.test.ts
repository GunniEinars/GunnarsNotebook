/**
 * ATLAS RUNTIME STAGE 6 — PHASE 6: KB SCOPED RETRIEVAL + RETRIEVAL-LAYER
 * CLASSIFICATION.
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
 *
 * H-1 (this fix): the retrieval LAYER classifies the originating document
 * BEFORE any model-visible text is produced, for both the semantic RAG route and
 * the `search_knowledge_base` tool. A Digest / PROJECT_STATE projection is
 * rendered with its semantic cluster and `[model-generated]`; an unresolvable
 * document renders an explicit fail-closed `unknown` cluster.
 *
 * FALLBACK ISOLATION (regression): a project scope never falls back to the flat
 * shared vector store; zero linked KBs is a hard stop; an explicit source
 * selection is pre-filtered structurally; and explicit global/reference means
 * the WHOLE library by the frozen contract.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeSourceFingerprint } from '../lib/evidence/generatedProjectDocs';

interface Kb {
  id: string;
  name: string;
}

const linkedByProject: Record<string, Kb[]> = {
  'project-a': [{ id: 'kb-a', name: 'A gögn' }],
  'project-b': [{ id: 'kb-b', name: 'B gögn' }],
  'project-empty': [],
  'project-classify': [{ id: 'kb-classify', name: 'Classify gögn' }],
};

const allKbs: Kb[] = [
  { id: 'kb-a', name: 'A gögn' },
  { id: 'kb-b', name: 'B gögn' },
];

// ── H-1 fixtures: one KB with a Digest, a PROJECT_STATE, an unknown doc and an
//    ordinary project document ───────────────────────────────────────────────
const DIGEST_FP = computeSourceFingerprint([{ id: 'src-plain', revision: null, updatedAt: 5 }]);

const kbDocs: Record<string, Array<Record<string, unknown>>> = {
  'kb-a': [],
  'kb-b': [],
  'kb-classify': [
    {
      id: 'doc-digest',
      knowledgeBaseId: 'kb-classify',
      name: 'Samantekt',
      type: 'text/markdown',
      updatedAt: 5,
      metadata: {
        isDigest: true,
        assetId: 'asset-digest',
        sourceDocIds: ['src-plain'],
        sourceFingerprint: DIGEST_FP,
      },
    },
    {
      id: 'doc-ps',
      knowledgeBaseId: 'kb-classify',
      name: 'Staða',
      type: 'project_state',
      updatedAt: 5,
      metadata: { isProjectState: true, assetId: 'asset-ps' },
    },
    {
      id: 'doc-unknown',
      knowledgeBaseId: 'kb-classify',
      name: 'Óþekkt',
      type: 'application/pdf',
      updatedAt: 5,
      metadata: { assetId: 'asset-unknown' },
    },
    {
      id: 'doc-plain',
      knowledgeBaseId: 'kb-classify',
      name: 'Verkskrá',
      type: 'application/pdf',
      updatedAt: 5,
      metadata: { sourceClass: 'project_evidence', assetId: 'asset-plain' },
    },
    {
      id: 'src-plain',
      knowledgeBaseId: 'kb-classify',
      name: 'Heimild',
      type: 'application/pdf',
      updatedAt: 5,
      metadata: {},
    },
  ],
};

/** Force every backend semantic search to throw (fallback-isolation probes). */
let backendShouldThrow = false;

const invoke = vi.fn(async (command: string, args?: unknown): Promise<unknown> => {
  const a = (args ?? {}) as Record<string, unknown>;
  switch (command) {
    case 'knowledgebase:list':
      return allKbs;
    case 'project:getLinkedKnowledgeBases':
      return linkedByProject[String(a.id)] ?? [];
    case 'knowledgebase:listDocuments':
      return kbDocs[String(a.id)] ?? [];
    case 'knowledgebase:semanticSearch':
      if (backendShouldThrow) throw new Error('backend down');
      if (a.kbId === 'kb-a') return [{ chunk_id: 'a-chunk', score: 0.2, text: 'A weak fire door note' }];
      if (a.kbId === 'kb-b') return [{ chunk_id: 'b-chunk', score: 0.99, text: 'B perfect fire door' }];
      if (a.kbId === 'kb-selected') return [{ chunk_id: 's-chunk', score: 0.5, text: 'selected' }];
      if (a.kbId === 'kb-classify') {
        return [
          { chunk_id: 'c-digest', asset_id: 'asset-digest', score: 0.9, text: 'Samantekt texti' },
          { chunk_id: 'c-ps', asset_id: 'asset-ps', score: 0.8, text: 'Staða texti' },
          { chunk_id: 'c-unknown', asset_id: 'asset-unknown', score: 0.7, text: 'Óþekkt texti' },
        ];
      }
      return [];
    case 'knowledgebase:query':
      if (a.id === 'kb-classify') {
        return {
          results: [
            { id: 'c-digest', assetId: 'asset-digest', name: 'Samantekt', score: 0.9, preview: 'Samantekt texti', source: 'semantic_chunk' },
            { id: 'c-ps', assetId: 'asset-ps', name: 'Staða', score: 0.8, preview: 'Staða texti', source: 'semantic_chunk' },
            { id: 'doc-unknown', name: 'Óþekkt', score: 0.7, preview: 'Óþekkt texti', source: 'legacy_document' },
          ],
        };
      }
      return { results: [] };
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
const { vectorStore } = await import('../lib/vectorStore');
const { documentIndexer } = await import('../lib/documentIndexer');
const { ollamaService } = await import('../lib/ollamaService');
const { toolExecutor } = await import('../lib/toolExecutor');

function searchedKbIds(): string[] {
  return invoke.mock.calls
    .filter(([command]) => command === 'knowledgebase:semanticSearch')
    .map(([, args]) => (args as { kbId?: string } | undefined)?.kbId)
    .filter((id): id is string => Boolean(id));
}

/** The RAG segment whose preview contains `needle` (segments split on `---`). */
function segmentFor(text: string, needle: string): string {
  return text.split('\n---\n').find((segment) => segment.includes(needle)) ?? '';
}

const EMB = [1, 0, 0];

beforeEach(async () => {
  invoke.mockClear();
  backendShouldThrow = false;
  await vectorStore.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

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

describe('H-1 — the retrieval layer classifies before render', () => {
  it('semantic RAG renders a trusted Digest as model narrative with a derived currentness', async () => {
    const res = await ragService.query({ query: 'samantekt', projectId: 'project-classify' });
    const text = res.context?.contextText ?? '';

    const digest = segmentFor(text, 'Samantekt texti');
    expect(digest).toContain('[class:model_narrative]');
    expect(digest).toContain('[inferred]');
    expect(digest).toContain('[basis:model_interpretation]');
    expect(digest).toContain('[model-generated]');
    // The recorded fingerprint matches the current sources → derived `current`.
    expect(digest).toContain('[currentness:current]');
  });

  it('semantic RAG renders a PROJECT_STATE as model narrative (unknown when it has no fingerprint)', async () => {
    const res = await ragService.query({ query: 'samantekt', projectId: 'project-classify' });
    const text = res.context?.contextText ?? '';

    const projectState = segmentFor(text, 'Staða texti');
    expect(projectState).toContain('[class:model_narrative]');
    expect(projectState).toContain('[basis:model_interpretation]');
    expect(projectState).toContain('[model-generated]');
    expect(projectState).toContain('[currentness:unknown]');
  });

  it('semantic RAG renders an unknown owning document visibly as unknown', async () => {
    const res = await ragService.query({ query: 'samantekt', projectId: 'project-classify' });
    const text = res.context?.contextText ?? '';

    const unknown = segmentFor(text, 'Óþekkt texti');
    expect(unknown).toContain('[class:unknown]');
    expect(unknown).toContain('[basis:unknown]');
    expect(unknown).not.toContain('[model-generated]');
  });

  it('search_knowledge_base classifies each result before its preview', async () => {
    const out = (
      await toolExecutor.execute({
        name: 'search_knowledge_base',
        args: { query: 'samantekt', knowledgeBaseId: 'kb-classify' },
      } as any)
    ).content as string;

    // Digest → model narrative, BEFORE its preview text.
    const lines = out.split('\n');
    const digestPreviewAt = lines.findIndex((l) => l.includes('Samantekt texti'));
    expect(digestPreviewAt, 'the digest preview must be rendered').toBeGreaterThan(-1);
    const digestPrefix = lines.slice(0, digestPreviewAt).join('\n');
    expect(digestPrefix).toContain('[class:model_narrative]');
    expect(digestPrefix).toContain('[basis:model_interpretation]');
    expect(digestPrefix).toContain('[model-generated]');

    // PROJECT_STATE → same semantics.
    expect(out).toContain('[class:model_narrative]');
    expect(out).toContain('[currentness:unknown]');

    // The legacy unknown document is visibly classified, never raw prose.
    const psPreviewAt = lines.findIndex((l) => l.includes('Staða texti'));
    expect(psPreviewAt).toBeGreaterThan(-1);
    const psPrefix = lines.slice(0, psPreviewAt).join('\n');
    expect(psPrefix).toContain('[model-generated]');
    expect(out).toContain('[class:unknown]');
  });
});

describe('KB fallback isolation (regression)', () => {
  async function seed(entries: Array<{ source: string; preview: string }>): Promise<void> {
    await vectorStore.addBatch(
      entries.map((entry) => ({
        embedding: EMB,
        metadata: {
          source: entry.source,
          title: entry.source,
          chunkIndex: 0,
          contentPreview: entry.preview,
        },
      }))
    );
  }

  it('A — a backend failure under project scope never falls back to the flat store', async () => {
    backendShouldThrow = true;
    await seed([
      { source: 'foreign-global', preview: 'FOREIGN fire door material' },
      { source: 'other-project', preview: 'OTHER PROJECT fire door' },
    ]);
    vi.spyOn(documentIndexer, 'getStats').mockReturnValue({ documents: 2, totalChunks: 2, memoryUsage: 0 });
    const searchSpy = vi.spyOn(ragService, 'search');

    const res = await ragService.query({ query: 'fire door', projectId: 'project-a' });

    expect(searchSpy).not.toHaveBeenCalled();
    expect(res.success).toBe(false);
    expect(res.context).toBeNull();
    expect(JSON.stringify(res)).not.toContain('FOREIGN');
    expect(JSON.stringify(res)).not.toContain('OTHER PROJECT');
  });

  it('B — zero linked KBs plus a populated vector store yields no search and no result', async () => {
    await seed([{ source: 'foreign-global', preview: 'FOREIGN fire door material' }]);
    vi.spyOn(documentIndexer, 'getStats').mockReturnValue({ documents: 1, totalChunks: 1, memoryUsage: 0 });
    const searchSpy = vi.spyOn(ragService, 'search');

    const res = await ragService.query({ query: 'fire door', projectId: 'project-empty' });

    expect(searchedKbIds()).toEqual([]);
    expect(searchSpy).not.toHaveBeenCalled();
    expect(res.success).toBe(false);
    expect(res.context).toBeNull();
  });

  it('C — an explicit source selection structurally pre-filters the flat store', async () => {
    backendShouldThrow = true; // force the explicit-source fallback to run
    await seed([
      { source: 'selected-source', preview: 'SELECTED fire door' },
      { source: 'unselected-source-1', preview: 'UNSELECTED ONE fire door' },
      { source: 'unselected-source-2', preview: 'UNSELECTED TWO fire door' },
    ]);
    vi.spyOn(documentIndexer, 'getStats').mockReturnValue({ documents: 3, totalChunks: 3, memoryUsage: 0 });
    vi.spyOn(ollamaService, 'generateEmbedding').mockResolvedValue(EMB);
    const original = ragService.getConfig();
    ragService.configure({ minSimilarity: 0 });

    const res = await ragService.query({
      query: 'fire door',
      kbIds: ['kb-selected'],
      sources: ['selected-source'],
    });

    const sources = res.context?.relevantDocuments.map((d) => d.metadata.source) ?? [];
    expect(sources).toContain('selected-source');
    expect(sources).not.toContain('unselected-source-1');
    expect(sources).not.toContain('unselected-source-2');
    expect(res.context?.contextText ?? '').not.toContain('UNSELECTED');
    ragService.configure(original);
  });

  it('D — explicit global/reference means the whole library, by the frozen contract', async () => {
    // There is no per-document "global" metadata field. "Global/reference" is
    // exactly: enumerate EVERY knowledge base, and admit the shared flat vector
    // store. This pins that contract honestly rather than inventing a field.
    const scope = await resolveKbScope({ allowGlobalReference: true });
    expect(scope.kind).toBe('explicit_global_reference');
    expect(new Set(scope.kbIds)).toEqual(new Set(['kb-a', 'kb-b']));

    await seed([{ source: 'library-doc', preview: 'LIBRARY fire door' }]);
    vi.spyOn(documentIndexer, 'getStats').mockReturnValue({ documents: 1, totalChunks: 1, memoryUsage: 0 });
    vi.spyOn(ollamaService, 'generateEmbedding').mockResolvedValue(EMB);
    const original = ragService.getConfig();
    ragService.configure({ minSimilarity: 0 });

    const res = await ragService.query({ query: 'fire door', allowGlobalReference: true });

    expect(new Set(searchedKbIds())).toEqual(new Set(['kb-a', 'kb-b']));
    expect(res.context?.relevantDocuments.map((d) => d.metadata.source)).toContain('library-doc');
    ragService.configure(original);
  });
});
