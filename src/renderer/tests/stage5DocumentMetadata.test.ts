/**
 * ATLAS RUNTIME STAGE 5 — THE TRUSTED DOCUMENT METADATA WRITER.
 *
 * The one place Stage-5 semantic metadata is written. It exists because
 * `knowledgebase_update_document` replaces the metadata column WHOLESALE — the
 * regression this file guards is that `isArchived` / `isDigest` /
 * `isProjectState` / `needsOcr` / `assetId` / `processingStatus` /
 * `originalPath` survive a classification edit.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const listDocuments = vi.fn();
const updateDocument = vi.fn();

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: Record<string, unknown>) => {
      if (command === 'knowledgebase:listDocuments') return listDocuments(args);
      if (command === 'knowledgebase:updateDocument') return updateDocument(args);
      throw new Error(`unexpected command ${command}`);
    },
  },
}));

const {
  STAGE5_DOCUMENT_METADATA_KEYS,
  mergeStage5DocumentMetadata,
  validateDocumentClassification,
  classifyStoredDocument,
} = await import('../lib/evidence/documentMetadata');

beforeEach(() => {
  listDocuments.mockReset();
  updateDocument.mockReset();
});

describe('Stage 5 — read-modify-write merge preserves unrelated metadata', () => {
  it('never wipes isArchived / isDigest / needsOcr / assetId / originalPath', () => {
    const existing = {
      isArchived: true,
      isDigest: false,
      isProjectState: false,
      needsOcr: true,
      assetId: 'asset-9',
      processingStatus: 'done',
      originalPath: 'C:/x/y.pdf',
    };
    const merged = mergeStage5DocumentMetadata(existing, {
      docRole: 'drawing',
      sourceClass: 'project_evidence',
      evidenceBasis: 'design_intent',
    });
    for (const [key, value] of Object.entries(existing)) {
      expect(merged[key]).toEqual(value);
    }
    expect(merged.docRole).toBe('drawing');
    expect(merged.sourceClass).toBe('project_evidence');
    expect(merged.evidenceBasis).toBe('design_intent');
  });

  it('touches ONLY the Stage-5 keys — an arbitrary patch key is ignored', () => {
    const merged = mergeStage5DocumentMetadata({ assetId: 'a' }, { assetId: 'hacked', docRole: 'report' } as never);
    expect(merged.assetId).toBe('a');
    expect(merged.docRole).toBe('report');
  });

  it('an explicit null removes a Stage-5 key but leaves the rest', () => {
    const merged = mergeStage5DocumentMetadata({ currentness: 'superseded', assetId: 'a' }, { currentness: null });
    expect('currentness' in merged).toBe(false);
    expect(merged.assetId).toBe('a');
  });

  it('all declared Stage-5 keys are writable', () => {
    const merged = mergeStage5DocumentMetadata({}, {
      docRole: 'regulation',
      sourceClass: 'reference_material',
      evidenceBasis: 'regulatory_requirement',
      currentness: 'current',
      revision: 'Rev B',
      issuedAt: 1700000000000,
      approved: true,
      validFrom: 1700000000000,
      supersedesId: 'doc-a',
      supersededById: null,
    } as never);
    for (const key of STAGE5_DOCUMENT_METADATA_KEYS) {
      if (key !== 'supersededById') expect(key in merged).toBe(true);
    }
  });
});

describe('Stage 5 — validation fails closed and enforces same-project supersession', () => {
  const docs = [{ id: 'doc-a' }, { id: 'doc-b' }];

  it('refuses an unknown vocabulary value', () => {
    expect(validateDocumentClassification({ docRole: 'teikning' }, docs).ok).toBe(false);
    expect(validateDocumentClassification({ sourceClass: 'truth' }, docs).ok).toBe(false);
    expect(validateDocumentClassification({ evidenceBasis: 'vibes' }, docs).ok).toBe(false);
    expect(validateDocumentClassification({ currentness: 'fresh' }, docs).ok).toBe(false);
  });

  it('accepts real values and an empty patch', () => {
    expect(validateDocumentClassification({}, docs).ok).toBe(true);
    expect(
      validateDocumentClassification(
        { docRole: 'drawing', sourceClass: 'reference_material', evidenceBasis: 'historical_precedent' },
        docs
      ).ok
    ).toBe(true);
  });

  it('refuses a supersession target in another project (not in this KB)', () => {
    const other = validateDocumentClassification({ supersedesId: 'doc-in-another-project' }, docs);
    expect(other.ok).toBe(false);
    expect(validateDocumentClassification({ supersededById: 'doc-in-another-project' }, docs).ok).toBe(false);
    expect(validateDocumentClassification({ supersedesId: 'doc-a' }, docs).ok).toBe(true);
  });

  it('refuses wrong-typed fields', () => {
    expect(validateDocumentClassification({ approved: 'yes' } as never, docs).ok).toBe(false);
    expect(validateDocumentClassification({ issuedAt: 'yesterday' } as never, docs).ok).toBe(false);
    expect(validateDocumentClassification({ revision: 3 } as never, docs).ok).toBe(false);
  });
});

describe('Stage 5 — the writer reads, merges and writes back', () => {
  it('preserves unrelated metadata on a real classification write', async () => {
    listDocuments.mockResolvedValue([
      { id: 'doc-a', name: 'A-402.pdf', content: 'teikning', metadata: { isArchived: false, assetId: 'asset-1' } },
    ]);
    updateDocument.mockResolvedValue(true);

    const result = await classifyStoredDocument({
      documentId: 'doc-a',
      knowledgeBaseId: 'kb-1',
      patch: { docRole: 'drawing', sourceClass: 'project_evidence', evidenceBasis: 'design_intent' },
    });

    expect(result.ok).toBe(true);
    expect(result.metadata).toMatchObject({
      isArchived: false,
      assetId: 'asset-1',
      docRole: 'drawing',
      sourceClass: 'project_evidence',
      evidenceBasis: 'design_intent',
    });
    const call = updateDocument.mock.calls[0][0] as { id: string; data: { metadata: Record<string, unknown> } };
    expect(call.id).toBe('doc-a');
    expect(call.data.metadata.assetId).toBe('asset-1');
  });

  it('refuses a document that is not in the knowledge base — nothing is written', async () => {
    listDocuments.mockResolvedValue([{ id: 'doc-other', metadata: {} }]);
    const result = await classifyStoredDocument({ documentId: 'missing', knowledgeBaseId: 'kb-1', patch: { docRole: 'report' } });
    expect(result.ok).toBe(false);
    expect(updateDocument).not.toHaveBeenCalled();
  });

  it('refuses an invalid value — nothing is written', async () => {
    listDocuments.mockResolvedValue([{ id: 'doc-a', metadata: {} }]);
    const result = await classifyStoredDocument({ documentId: 'doc-a', knowledgeBaseId: 'kb-1', patch: { docRole: 'teikning' } });
    expect(result.ok).toBe(false);
    expect(updateDocument).not.toHaveBeenCalled();
  });
});
