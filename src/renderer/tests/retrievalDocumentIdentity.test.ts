/**
 * Stage A (2026-11-09) — a retrieved passage must carry the canonical DOCUMENT
 * id, not only its name.
 *
 * Live, Atlas found the right meeting-minutes text and still could not link it:
 * `attach_meeting_minutes` / `create_meeting_minutes` take a `documentId`, and
 * the retrieval result rendered only `**Document: name**`. The model had no
 * legal id to pass and correctly refused to invent one. This is the
 * `listTasksGrounding` rule one step further: a tool must return the field the
 * next action needs.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const invoke = vi.fn(async (command: string) => {
  switch (command) {
    case 'knowledgebase:query':
      return {
        results: [
          {
            id: 'chunk-1',
            assetId: 'asset-1',
            name: 'Fundargerð 006',
            preview: 'Samþykkt: framkvæmd heldur áfram.',
            score: 0.82,
            source: 'semantic_chunk',
          },
        ],
      };
    case 'knowledgebase:listDocuments':
      return [
        {
          id: 'doc-1',
          name: 'G9 - Hönnunarfundur - nr 006.docx',
          // The owning document's asset id lives in the row's metadata JSON
          // (the shape Rust really returns), not a top-level column.
          metadata: { assetId: 'asset-1' },
        },
      ];
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

const run = async (name: string, args: Record<string, unknown>) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  return (await toolExecutor.execute({ name, args } as any)).content;
};

beforeEach(() => invoke.mockClear());

describe('a retrieved passage names its owning document AND its id', () => {
  it('renders the document name', async () => {
    const out = await run('search_knowledge_base', { knowledgeBaseId: 'kb-1', query: 'fundargerð' });
    expect(out).toContain('**Document: G9 - Hönnunarfundur - nr 006.docx**');
  });

  it('renders the canonical document id the meeting tools require', async () => {
    const out = await run('search_knowledge_base', { knowledgeBaseId: 'kb-1', query: 'fundargerð' });
    expect(out).toContain('Document ID: doc-1');
    // The chunk id is not a document id and must never be presented as one.
    expect(out).not.toContain('Document ID: chunk-1');
  });
});
