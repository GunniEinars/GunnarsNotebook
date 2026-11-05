/**
 * Document deletion — the renderer half.
 *
 * The Rust purge removes durable records; this proves the renderer also clears
 * the LIVE index (otherwise a deleted source keeps answering for the rest of
 * the session) and that a cleanup failure is reported rather than swallowed.
 *
 * These are not mocks of the deletion itself: the mocked boundary is the IPC and
 * the index owner, and the assertions are about which calls happen and what the
 * caller is told.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const { invoke, removeDocument, refTreeEvict } = vi.hoisted(() => ({
  invoke: vi.fn(),
  removeDocument: vi.fn(),
  refTreeEvict: vi.fn(),
}));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (...args: unknown[]) => invoke(...args),
  },
}));

vi.mock('../lib/ragService', () => ({
  ragService: {
    removeDocument: (...args: unknown[]) => removeDocument(...args),
  },
}));

vi.mock('../lib/refTreeService', () => ({
  refTreeService: {
    evict: (...args: unknown[]) => refTreeEvict(...args),
  },
}));

const { deleteKnowledgeBaseDocument, deleteKnowledgeBase } = await import('../lib/documentDeletion');

const ROOT = process.cwd();

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), 'utf8');
}

beforeEach(() => {
  invoke.mockReset();
  removeDocument.mockReset();
  removeDocument.mockResolvedValue(true);
  refTreeEvict.mockReset();
  refTreeEvict.mockResolvedValue(undefined);
});

describe('deleting one document', () => {
  it('clears the live index only when the backend actually removed the row', async () => {
    invoke.mockResolvedValueOnce({
      removed: 0,
      assetsRemoved: 0,
      embeddingsRemoved: 0,
      cachedTreesRemoved: 0,
      filesRemoved: 0,
      fileCleanupErrors: [],
    });

    const report = await deleteKnowledgeBaseDocument('doc-gone');

    expect(invoke).toHaveBeenCalledWith('knowledgebase:deleteDocument', 'doc-gone');
    expect(report.removed).toBe(0);
    expect(removeDocument).not.toHaveBeenCalled();
    expect(refTreeEvict).not.toHaveBeenCalled();
  });

  it('removes the document from the index when the source was deleted', async () => {
    invoke.mockResolvedValueOnce({
      removed: 1,
      assetsRemoved: 1,
      embeddingsRemoved: 2,
      cachedTreesRemoved: 1,
      filesRemoved: 2,
      fileCleanupErrors: [],
    });

    const report = await deleteKnowledgeBaseDocument('doc-1');

    expect(removeDocument).toHaveBeenCalledWith('doc-1');
    expect(refTreeEvict).toHaveBeenCalledWith('doc-1');
    expect(report).toMatchObject({
      removed: 1,
      assetsRemoved: 1,
      embeddingsRemoved: 2,
      cachedTreesRemoved: 1,
      filesRemoved: 2,
      fileCleanupErrors: [],
    });
  });

  it('reports an index-cleanup failure instead of a clean success', async () => {
    invoke.mockResolvedValueOnce({
      removed: 1,
      assetsRemoved: 0,
      embeddingsRemoved: 1,
      cachedTreesRemoved: 0,
      filesRemoved: 0,
      fileCleanupErrors: ['stored source a1: access denied'],
    });
    removeDocument.mockRejectedValueOnce(new Error('vector store offline'));

    const report = await deleteKnowledgeBaseDocument('doc-2');

    expect(report.removed).toBe(1);
    expect(report.fileCleanupErrors).toHaveLength(2);
    expect(report.fileCleanupErrors[0]).toContain('access denied');
    expect(report.fileCleanupErrors[1]).toContain('vector store offline');
  });
});

describe('deleting a whole Notebook', () => {
  it('clears the index for every document that lived in it', async () => {
    invoke.mockImplementation(async (command: string, args: any) => {
      if (command === 'knowledgebase:listDocuments') {
        return [{ id: 'd1' }, { id: 'd2' }, { id: 'd3' }];
      }
      if (command === 'knowledgebase:delete') {
        expect(args).toEqual({ id: 'kb1' });
        return {
          removed: 1,
          documentsRemoved: 3,
          assetsRemoved: 2,
          embeddingsRemoved: 3,
          cachedTreesRemoved: 1,
          filesRemoved: 4,
          fileCleanupErrors: [],
        };
      }
      return undefined;
    });

    const report = await deleteKnowledgeBase('kb1');

    expect(removeDocument.mock.calls.map((c) => c[0])).toEqual(['d1', 'd2', 'd3']);
    expect(refTreeEvict.mock.calls.map((c) => c[0])).toEqual(['d1', 'd2', 'd3']);
    expect(report).toMatchObject({ removed: 1, documentsRemoved: 3 });
    expect(report.fileCleanupErrors).toEqual([]);
  });

  it('still deletes, but reports it, when the document list cannot be read', async () => {
    invoke.mockImplementation(async (command: string) => {
      if (command === 'knowledgebase:listDocuments') throw new Error('db busy');
      return {
        removed: 1,
        documentsRemoved: 0,
        assetsRemoved: 0,
        embeddingsRemoved: 0,
        cachedTreesRemoved: 0,
        filesRemoved: 0,
        fileCleanupErrors: [],
      };
    });

    const report = await deleteKnowledgeBase('kb2');

    expect(report.removed).toBe(1);
    expect(report.fileCleanupErrors).toHaveLength(1);
    expect(report.fileCleanupErrors[0]).toContain('db busy');
    expect(removeDocument).not.toHaveBeenCalled();
  });
});

describe('the UI surfaces use the one deletion path', () => {
  it('Notebook deletes through the helper and checks the rows affected', () => {
    const notebook = read('src/renderer/pages/Notebook.tsx');
    expect(notebook).toContain("from '../lib/documentDeletion'");
    expect(notebook).toContain('deleteKnowledgeBaseDocument(docId)');
    expect(notebook).toContain('deleteKnowledgeBase(kbId)');
    expect(notebook).toContain('if (!report.removed)');
    expect(notebook).toContain('report.fileCleanupErrors.length');
    // The old bare invoke that deleted only the row must be gone.
    expect(notebook).not.toContain("tauriAdapter.invoke<number>('knowledgebase:deleteDocument'");
  });

  it('DigestModal bulk deletion uses the same helper', () => {
    const modal = read('src/renderer/components/notebook/DigestModal.tsx');
    expect(modal).toContain('deleteKnowledgeBaseDocument(doc.id)');
    expect(modal).toContain('if (!report.removed)');
    expect(modal).not.toContain("tauriAdapter.invoke<any>('knowledgebase:deleteDocument'");
  });

  it('both locales describe source deletion honestly', () => {
    for (const locale of ['en', 'is']) {
      const json = JSON.parse(read(`src/renderer/i18n/locales/${locale}/notebook.json`));
      expect(json.nbDeleteDocDescription).toMatch(/index|vís[ií]/i);
      expect(json.nbDeleteKbDescription).toMatch(/index|vís[ií]/i);
      expect(json.nbDeleteCleanupWarning).toBeTruthy();
    }
  });

  it('the chat delete path reads the purge report and clears the notebook index', () => {
    const executor = read('src/renderer/lib/toolExecutor.ts');
    // A report object must not be mistaken for "unknown -> success".
    expect(executor).toContain("typeof raw.removed === 'number'");
    expect(executor).toContain('raw.fileCleanupErrors');
    expect(executor).toContain('spec.afterDelete');
    // Deleting a Notebook from chat also invalidates the live index.
    expect(executor).toContain("await deleteKnowledgeBase(String(entityId))");
    expect(executor).toContain('ragService.removeDocument(documentId)');
    expect(executor).toContain('refTreeService.evict(documentId)');
  });

  it('the dev-browser mock returns the same purge report shape as the command', () => {
    const mock = read('src/renderer/lib/mockElectron.ts');
    // Both commands return a purge report; a bare boolean/number would make the
    // browser-mode UI report a successful deletion as "failed".
    expect(mock).toContain("'knowledgebase:delete': (input");
    expect(mock).toMatch(/return \{\s*removed: existed \? 1 : 0/);
    expect(mock).toContain("'knowledgebase:deleteDocument': (input");
    expect(mock).toMatch(/return \{\s*removed,\s*assetsRemoved: 0/);
    expect(mock.match(/fileCleanupErrors: \[\]/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });

  it('the whole-Notebook delete control is addressable by the native harness', () => {
    const notebook = read('src/renderer/pages/Notebook.tsx');
    expect(notebook).toContain('data-testid="notebook-delete-kb"');
    expect(notebook).toContain('data-knowledge-base-id={selectedKb.id}');
  });

  it('the TS purge-report interfaces cannot silently drift from the Rust structs', () => {
    const snakeToCamel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
    const rust = read('src-tauri/src/commands/knowledge.rs');
    const ts = read('src/renderer/lib/documentDeletion.ts');
    for (const name of ['DocumentPurgeReport', 'KnowledgeBasePurgeReport']) {
      const rustBody = new RegExp(`pub struct ${name}\\s*\\{([\\s\\S]*?)\\n\\}`).exec(rust)?.[1];
      const tsBody = new RegExp(`export interface ${name}\\s*\\{([\\s\\S]*?)\\n\\}`).exec(ts)?.[1];
      expect(rustBody, `${name} missing from Rust`).toBeTruthy();
      expect(tsBody, `${name} missing from documentDeletion.ts`).toBeTruthy();
      const rustFields = [...rustBody!.matchAll(/pub\s+([a-z_]+)\s*:/g)]
        .map((m) => snakeToCamel(m[1]))
        .sort();
      const tsFields = [...tsBody!.matchAll(/^\s+([a-zA-Z]+)\s*:/gm)].map((m) => m[1]).sort();
      expect(tsFields).toEqual(rustFields);
    }
  });
});
