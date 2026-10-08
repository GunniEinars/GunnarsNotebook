/**
 * STAGE 5 — `update_document_classification` at the executor.
 *
 * Proves the trusted writer is reachable and safe through the ONE executor:
 * it merges metadata (preserving unrelated keys), refuses an invalid value
 * without writing, and is blocked by the project lifecycle gate.
 *
 * BLOCKER B4 — ownership must be proved POSITIVELY:
 *   active/gated project → linked knowledgeBaseId → actual document in that KB
 * An empty link list proves nothing and must refuse. A KB that is not linked
 * must refuse. A documentId that does not live in the supplied KB must refuse.
 * No alternate direct mutation path may exist.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJECT = 'p-stage5-doc';
const PROJECT_B = 'p-stage5-doc-b';
const KB = 'kb-stage5-doc';
const KB_B = 'kb-stage5-other';

let projects: any[] = [];
let linkedKbs: Array<{ id: string }> = [];
let docsByKb: Record<string, any[]> = {};
const updates: Array<{ id: string; data: any }> = [];
const calls: Array<{ command: string; args: any }> = [];
let failLinkedRead = false;

const invoke = vi.fn(async (command: string, args: any) => {
  calls.push({ command, args });
  const id = typeof args === 'string' ? args : args?.id;
  switch (command) {
    case 'project:get':
    case 'project_get':
      return projects.find((p) => p.id === id) ?? null;
    case 'project_get_linked_knowledge_bases':
    case 'project:getLinkedKnowledgeBases':
      if (failLinkedRead) throw new Error('ipc boom');
      return linkedKbs;
    case 'knowledgebase:listDocuments':
      // Mirrors the real command: scoped by the knowledge base id.
      return docsByKb[String(id)] ?? [];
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
  projects = [
    { id: PROJECT, name: 'Stage 5', status: 'active', lifecycle: 'active', metadata: {} },
    { id: PROJECT_B, name: 'Stage 5 B', status: 'active', lifecycle: 'active', metadata: {} },
  ];
  linkedKbs = [{ id: KB }];
  docsByKb = {
    [KB]: [{ id: 'doc-a', name: 'A-402.pdf', content: 'teikning', metadata: { isArchived: false, assetId: 'asset-1' } }],
    [KB_B]: [{ id: 'doc-b', name: 'B-402.pdf', content: 'teikning', metadata: { isArchived: false, assetId: 'asset-2' } }],
  };
  updates.length = 0;
  calls.length = 0;
  failLinkedRead = false;
  invoke.mockClear();
});

const run = async (args: Record<string, unknown>, context: Record<string, unknown> = {}) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  return toolExecutor.execute({ name: 'update_document_classification', args } as any, {
    projectId: PROJECT,
    knowledgeBaseId: KB,
    mutationAuthority: testAuthority(['update_document_classification']),
    ...context,
  } as any);
};

describe('Stage 5 — update_document_classification: the happy path', () => {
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

  it('a successful update preserves unrelated metadata (read-modify-write)', async () => {
    await run({ documentId: 'doc-a', docRole: 'report' });
    expect(updates[0].data.metadata.assetId).toBe('asset-1');
    expect(updates[0].data.metadata.isArchived).toBe(false);
  });

  it('a correct project + linked KB + document in that KB APPLIES', async () => {
    const res = await run({ documentId: 'doc-a', currentness: 'current' });
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(updates).toHaveLength(1);
    expect(updates[0].data.metadata.currentness).toBe('current');
  });
});

describe('B4 — ownership fails closed', () => {
  it('1. project with ZERO linked KBs refuses a foreign KB', async () => {
    linkedKbs = [];
    const res = await run({ documentId: 'doc-b', knowledgeBaseId: KB_B, docRole: 'report' });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toContain('Nothing was changed.');
    expect(updates).toHaveLength(0);
  });

  it('2. project linked to KB-A refuses KB-B', async () => {
    const res = await run({ documentId: 'doc-b', knowledgeBaseId: KB_B, docRole: 'report' });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toContain('Nothing was changed.');
    expect(updates).toHaveLength(0);
  });

  it('3. a documentId that lives in KB-B while claiming KB-A is refused', async () => {
    // KB-A is linked and the supplied documentId really belongs to KB-B.
    const res = await run({ documentId: 'doc-b', knowledgeBaseId: KB, docRole: 'report' });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toContain('Nothing was changed.');
    expect(updates).toHaveLength(0);
  });

  it('5. any refusal returns notApplied=true with the existing refusal contract', async () => {
    for (const args of [
      { documentId: 'doc-a', knowledgeBaseId: KB_B, docRole: 'report' },
      { documentId: 'missing', docRole: 'report' },
      { documentId: 'doc-a', docRole: 'teikning' },
    ]) {
      const res = await run(args);
      expect(res.metadata?.notApplied).toBe(true);
      expect(res.content).toContain('Nothing was changed.');
    }
    expect(updates).toHaveLength(0);
  });

  it('7. an unknown vocabulary value refuses and writes nothing', async () => {
    const res = await run({ documentId: 'doc-a', docRole: 'teikning' });
    expect(res.metadata?.notApplied).toBe(true);
    expect(updates).toHaveLength(0);
  });

  it('8. no alternate mutation path is used — only the ONE executor’s update command is called on success', async () => {
    await run({ documentId: 'doc-a', docRole: 'report' });
    const writeCommands = calls
      .map((c) => c.command)
      .filter((c) => /(update|create|add|write|delete)/i.test(c));
    expect(writeCommands).toEqual(['knowledgebase:updateDocument']);
  });
});

describe('Stage 5 — lifecycle and read failures still fail closed', () => {
  it('is blocked by the project lifecycle gate on a frozen project', async () => {
    projects = [{ id: PROJECT, name: 'Stage 5', status: 'active', lifecycle: 'frozen', metadata: {} }];
    const res = await run({ documentId: 'doc-a', docRole: 'report' });
    expect(res.metadata?.notApplied).toBe(true);
    expect(updates).toHaveLength(0);
  });

  it('refuses when the linked notebooks cannot be read', async () => {
    failLinkedRead = true;
    const res = await run({ documentId: 'doc-a', docRole: 'report' });
    expect(res.metadata?.notApplied).toBe(true);
    expect(updates).toHaveLength(0);
  });
});
