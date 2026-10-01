/**
 * The KEYED operation shape: `{"insert_blocks": {…}}`.
 *
 * Captured LIVE (Gemini Direct / `gemini-3.1-flash-lite`, the 3.79.6 Attempt 1 on
 * the canonical V01 work product). The model emitted a fully-specified, correct
 * operation with its name in the KEY and its arguments as the value. The reader
 * only looked in `op`/`operation`/`action`, so the payload was `malformed_op` and
 * the ONE bounded repair call was spent merely moving the name from a key into
 * `op` — deterministic work that must never cost a model.
 *
 * These tests pin BOTH halves:
 *   • the exact captured payload now reads straight through, for the known patch
 *     operations in general (not an `insert_blocks` special case);
 *   • every conflicting or invalid shape still follows the EXISTING
 *     validation/refusal behaviour — the normalization is structure only.
 */
import { describe, expect, it } from 'vitest';
import {
  canonicalOpShape,
  readModelOps,
  wholeDocumentEchoToOps,
} from '../lib/artifacts/modelInput';
import { normalizeArtifactPatch } from '../lib/artifacts/normalize';
import type { ArtifactBlock } from '../lib/artifacts/blocks';

const doc: ArtifactBlock[] = [
  { id: 'blk_muny747m_0', type: 'heading', level: 1, text: '1. Tilgangur og umfang' },
  { id: 'blk_muny747m_1', type: 'paragraph', text: 'Þessi skýrsla er drög að úttekt.' },
  { id: 'blk_muny747m_2', type: 'paragraph', text: 'Núverandi aðstæður á staðnum.' },
  { id: 'blk_muny747m_3', type: 'visual_evidence', sourceType: 'source', sourceId: 'src-1', caption: 'VESTUR: Framleiðslusalur.' },
  { id: 'tbl_1', type: 'table', columns: ['Verkþáttur', 'Ábyrgð'], rows: [{ id: 'row_1', cells: ['Niðurrif', 'Verkstjóri'] }] },
  {
    id: 'chk_1',
    type: 'checklist',
    items: [
      { id: 'itm_1', text: 'Rafmagnsrof', checked: false },
      { id: 'itm_2', text: 'Einangrun lagna', checked: false },
    ],
  },
];

/** The operation object exactly as the provider returned it in the capture. */
const CAPTURED_GEMINI_OP = {
  insert_blocks: {
    afterId: 'blk_muny747m_2',
    blocks: [
      { content: '# SANNPRÓFUN EDIT-CONTRACT — DIAGNOSTIC', id: 'blk_diag_001' },
      { content: 'Prófun á uppfærslu sömu verkvöru.', id: 'blk_diag_002' },
    ],
  },
};

describe('the exact captured Gemini keyed operation', () => {
  it('is read straight through — no repair required', () => {
    const result = normalizeArtifactPatch([CAPTURED_GEMINI_OP], { documentBlocks: doc });
    expect(result.ok, JSON.stringify(result.issues)).toBe(true);
    expect(result.repairInput).toBeNull();
    expect(result.candidates).toHaveLength(1);
    const op = result.candidates![0] as any;
    expect(op.op).toBe('insert_blocks');
    expect(op.afterId).toBe('blk_muny747m_2');
    expect(op.blocks).toHaveLength(2);
    // Every word the model wrote survives; only the shape is read.
    expect(op.blocks[0]).toMatchObject({ id: 'blk_diag_001', type: 'heading', text: 'SANNPRÓFUN EDIT-CONTRACT — DIAGNOSTIC' });
    expect(op.blocks[1]).toMatchObject({ id: 'blk_diag_002', type: 'paragraph', text: 'Prófun á uppfærslu sömu verkvöru.' });
  });

  it('reads the same through readModelOps directly', () => {
    const read = readModelOps([CAPTURED_GEMINI_OP], new Map(), doc);
    expect(read.ok).toBe(true);
    if (read.ok) expect(read.ops[0]).toMatchObject({ op: 'insert_blocks', afterId: 'blk_muny747m_2' });
  });

  it('is idempotent: feeding the canonical result back changes nothing', () => {
    const first = normalizeArtifactPatch([CAPTURED_GEMINI_OP], { documentBlocks: doc });
    const second = normalizeArtifactPatch(first.candidates, { documentBlocks: doc });
    expect(second.ok).toBe(true);
    expect(second.classification).toBe('canonical_success');
    expect(second.candidates).toEqual(first.candidates);
  });

  it('is an OPERATION, never a whole-document echo', () => {
    // The echo converter must not divert a keyed operation; it is not a document.
    expect(wholeDocumentEchoToOps([CAPTURED_GEMINI_OP], doc, new Map())).toBeNull();
  });
});

describe('general coverage — the keyed form is read for every known operation', () => {
  const opOf = (raw: unknown) => canonicalOpShape(raw) as any;

  it('insert_blocks (canonical name as the key)', () => {
    expect(opOf({ insert_blocks: { afterId: 'blk_muny747m_2', blocks: [{ type: 'paragraph', text: 'x' }] } })).toMatchObject({
      op: 'insert_blocks',
      afterId: 'blk_muny747m_2',
    });
  });

  it('replace_block', () => {
    expect(opOf({ replace_block: { blockId: 'blk_muny747m_1', block: { type: 'paragraph', text: 'nýr texti' } } })).toMatchObject({
      op: 'replace_block',
      blockId: 'blk_muny747m_1',
    });
  });

  it('delete_block', () => {
    expect(opOf({ delete_block: { blockId: 'blk_muny747m_1' } })).toMatchObject({ op: 'delete_block', blockId: 'blk_muny747m_1' });
  });

  it('move_block', () => {
    expect(opOf({ move_block: { blockId: 'blk_muny747m_0', afterId: 'blk_muny747m_2' } })).toMatchObject({
      op: 'move_block',
      blockId: 'blk_muny747m_0',
      afterId: 'blk_muny747m_2',
    });
  });

  it('append_table_rows', () => {
    expect(opOf({ append_table_rows: { blockId: 'tbl_1', rows: [['Steypa', 'Jón']] } })).toMatchObject({
      op: 'append_table_rows',
      blockId: 'tbl_1',
    });
  });

  it('update_checklist_item', () => {
    expect(opOf({ update_checklist_item: { blockId: 'chk_1', itemId: 'itm_1', checked: true } })).toMatchObject({
      op: 'update_checklist_item',
      blockId: 'chk_1',
    });
  });

  it('an ALIAS key resolves through the same alias mapping the `op` field uses', () => {
    expect(opOf({ add: { afterId: null, block: { type: 'paragraph', text: 'x' } } }).op).toBe('insert_blocks');
    expect(opOf({ remove: { blockId: 'blk_muny747m_1' } }).op).toBe('delete_block');
  });

  it('the whole captured payload passes the strict op-name check (no repair input)', () => {
    const result = normalizeArtifactPatch([CAPTURED_GEMINI_OP], { documentBlocks: doc });
    expect(result.classification).toBe('known_variant_normalized');
    expect(result.issues).toEqual([]);
  });
});

describe('negative safety — conflicting or invalid keyed shapes follow existing behaviour', () => {
  it('two known operation keys is a malformed op, not a guess', () => {
    const read = readModelOps([{ insert_blocks: { blocks: [] }, delete_block: { blockId: 'x' } }], new Map(), doc);
    expect(read.ok).toBe(false);
    if (!read.ok) expect(read.code).toBe('malformed_op');
    const result = normalizeArtifactPatch([{ insert_blocks: { blocks: [] }, delete_block: { blockId: 'x' } }], { documentBlocks: doc });
    expect(result.ok).toBe(false);
    expect(result.classification).toBe('schema_validation_error');
    expect(result.repairInput).toBeTruthy();
  });

  it('an explicit `op` wins and the keyed operation is not reinterpreted', () => {
    const op = canonicalOpShape({ op: 'delete_block', insert_blocks: { afterId: 'blk_muny747m_2', blocks: [] } }) as any;
    expect(op.op).toBe('delete_block');
  });

  it('an explicit `operation` wins and the keyed operation is not reinterpreted', () => {
    const op = canonicalOpShape({ operation: 'replace_block', insert_blocks: { afterId: 'blk_muny747m_2', blocks: [] } }) as any;
    expect(op.op).toBe('replace_block');
  });

  it('an explicit `action` wins and the keyed operation is not reinterpreted', () => {
    const op = canonicalOpShape({ action: 'delete_block', insert_blocks: { afterId: 'blk_muny747m_2', blocks: [] } }) as any;
    expect(op.op).toBe('delete_block');
  });

  it('an unknown keyed operation is not read at all', () => {
    const read = readModelOps([{ frobnicate: { blockId: 'x' } }], new Map(), doc);
    expect(read.ok).toBe(false);
    if (!read.ok) expect(read.code).toBe('malformed_op');
  });

  it('a known operation key with a non-object value is refused', () => {
    for (const value of ['text', 42, ['a', 'b']]) {
      const read = readModelOps([{ insert_blocks: value }], new Map(), doc);
      expect(read.ok, JSON.stringify(value)).toBe(false);
      if (!read.ok) expect(read.code).toBe('malformed_op');
    }
  });

  it('an argument object that itself carries an explicit operation name is not unwrapped', () => {
    const read = readModelOps([{ insert_blocks: { op: 'delete_block', blockId: 'blk_muny747m_1' } }], new Map(), doc);
    expect(read.ok).toBe(false);
    if (!read.ok) expect(read.code).toBe('malformed_op');
  });

  it('a disambiguating VERB key is not accepted at the structural layer', () => {
    // `replace`/`update`/`edit` are not canonical operation names nor aliases:
    // the reader resolves them by INSPECTING their arguments (replace_block vs
    // replace_section), which is interpretation, not shape. The keyed form is
    // deliberately left unread rather than guessed at; the explicit `op` field
    // keeps its existing resolution exactly as before.
    expect(readModelOps([{ replace: { content: 'x' } }], new Map(), doc).ok).toBe(false);
    expect(readModelOps([{ replace: { blockId: 'blk_muny747m_1', content: 'x' } }], new Map(), doc).ok).toBe(false);
    const explicit = readModelOps([{ op: 'replace', blockId: 'blk_muny747m_1', content: 'x' }], new Map(), doc);
    expect(explicit.ok).toBe(true);
    if (explicit.ok) expect((explicit.ops[0] as any).op).toBe('replace_block');
  });

  it('canonical op objects are untouched by the keyed rule', () => {
    const op = { op: 'insert_blocks', afterId: 'blk_muny747m_2', blocks: [{ type: 'paragraph', text: 'x' }] };
    expect(canonicalOpShape(op)).toEqual(op);
  });
});
