/**
 * STAGE 5 — `update_document_classification` at the executor.
 *
 * Proves the trusted writer is reachable and safe through the ONE executor:
 * it merges metadata (preserving unrelated keys), refuses an invalid value
 * without writing, refuses a notebook that is not the gated project's, and is
 * blocked by the project lifecycle gate.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJECT = 'p-stage5-doc';
const KB = 'kb-stage5-doc';

let projects: any[] = [];
let linkedKbs: Array<{ id: string }> = [];
let docs: any[] = [];
const updates: Array<{ id: string; data: any }> = [];

const invoke = vi.fn(async (command: string, args: any) => {
  const id = typeof args === 'string' ? args : args?.id;
  switch (command) {
    case 'project:get':
    case 'project_get':
      return projects.find((p) => p.id === id) ?? null;
    case 'project_get_linked_knowledge_bases':
    case 'project:getLinkedKnowledgeBases':
      return linkedKbs;
    case 'knowledgebase:listDocuments':
      return docs;
    case 'knowledgebase:updateDocument':
      updates.push({ id: args.id, data: args.data });
      return true;
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => invoke(command, args),
    listen: async () => () => {},
    on: () => () => {},
    off: () => {},
    platform: 'tauri',
  },
}));

beforeEach(() => {
  projects = [{ id: PROJECT, name: 'Stage 5', status: 'active', lifecycle: 'active', metadata: {} }];
  linkedKbs = [{ id: KB }];
  docs = [{ id: 'doc-a', name: 'A-402.pdf', content: 'teikning', metadata: { isArchived: false, assetId: 'asset-1' } }];
  updates.length = 0;
  invoke.mockClear();
});

const run = async (args: Record<string, unknown>, context: Record<string, unknown> = {}) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  return toolExecutor.execute({ name: 'update_document_classification', args } as any, {
    projectId: PROJECT,
    knowledgeBaseId: KB,
    ...context,
  } as any);
};

describe('Stage 5 — update_document_classification', () => {
  it('merges the classification and preserves unrelated metadata', async () => {
    const res = await run({ documentId: 'doc-a', docRole: 'drawing', sourceClass: 'project_evidence', evidenceBasis: 'design_intent' });
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(updates).toHaveLength(1);
    expect(updates[0].data.metadata).toMatchObject({
      isArchived: false,
      assetId: 'asset-1',
      docRole: 'drawing',
      sourceClass: 'project_evidence',
      evidenceBasis: 'design_intent',
    });
  });

  it('refuses an unknown value and writes nothing', async () => {
    const res = await run({ documentId: 'doc-a', docRole: 'teikning' });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toContain('Nothing was changed.');
    expect(updates).toHaveLength(0);
  });

  it('refuses a document that is not in the knowledge base', async () => {
    const res = await run({ documentId: 'missing', docRole: 'report' });
    expect(res.metadata?.notApplied).toBe(true);
    expect(updates).toHaveLength(0);
  });

  it('refuses a notebook that is not the gated project’s', async () => {
    linkedKbs = [{ id: 'kb-someone-else' }];
    const res = await run({ documentId: 'doc-a', docRole: 'report' });
    expect(res.metadata?.notApplied).toBe(true);
    expect(updates).toHaveLength(0);
  });

  it('is blocked by the project lifecycle gate on a frozen project', async () => {
    projects = [{ id: PROJECT, name: 'Stage 5', status: 'active', lifecycle: 'frozen', metadata: {} }];
    const res = await run({ documentId: 'doc-a', docRole: 'report' });
    expect(res.metadata?.notApplied).toBe(true);
    expect(updates).toHaveLength(0);
  });
});
