/**
 * The structured artifact model and its edit engine.
 *
 * The product claim under test: a targeted edit is TARGETED. "Add a
 * responsibility column" changes a table; "move the demolition section" moves
 * that section and its content; neither can touch the rest of the document,
 * and neither can be done with a whole-document regeneration.
 */

import { describe, it, expect } from 'vitest';
import {
  type ArtifactBlock,
  type ArtifactDocument,
  outlineOf,
  sectionBlocks,
  validateBlocks,
  blocksToPlainText,
} from '../lib/artifacts/blocks';
import { applyArtifactPatch, assessEditSize } from '../lib/artifacts/editOps';

const doc = (): ArtifactDocument => ({
  title: 'Production Floor Change — Execution Plan',
  artifactType: 'execution_plan',
  blocks: [
    { id: 'h1', type: 'heading', level: 1, text: 'Prework' },
    { id: 'p1', type: 'paragraph', text: 'Survey completed before demolition.' },
    { id: 't1', type: 'table', columns: ['Task', 'Owner'], rows: [{ id: 'r1', cells: ['Survey', 'Jón'] }] },
    { id: 'h2', type: 'heading', level: 1, text: 'Demolition' },
    { id: 'p2', type: 'paragraph', text: 'Remove the old line.' },
    { id: 'c1', type: 'checklist', items: [{ id: 'i1', text: 'Isolate power', checked: false }] },
    { id: 'h3', type: 'heading', level: 1, text: 'Construction' },
    { id: 'p3', type: 'paragraph', text: 'Install the new line.' },
  ],
});

describe('the document derives structure from itself', () => {
  it('outline: a heading owns everything until the next same-or-shallower heading', () => {
    const sections = outlineOf(doc().blocks);
    expect(sections.map((s) => s.title)).toEqual(['Prework', 'Demolition', 'Construction']);
    expect(sections[1].blockIds).toEqual(['h2', 'p2', 'c1']);
  });

  it('sectionBlocks returns exactly one section, heading included', () => {
    expect(sectionBlocks(doc().blocks, 'h2').map((b) => b.id)).toEqual(['h2', 'p2', 'c1']);
  });

  it('plain text renders the structure — a table cannot be mistaken for prose', () => {
    const text = blocksToPlainText(doc().blocks);
    expect(text).toContain('# Prework');
    expect(text).toContain('| Task | Owner |');
    expect(text).toContain('[ ] Isolate power');
  });
});

describe('validation refuses what would corrupt a document', () => {
  it('duplicate ids', () => {
    const blocks: ArtifactBlock[] = [
      { id: 'x', type: 'paragraph', text: 'a' },
      { id: 'x', type: 'paragraph', text: 'b' },
    ];
    expect(validateBlocks(blocks)[0].message).toMatch(/duplicate/);
  });

  it('a table row that is not the width of its columns', () => {
    const blocks: ArtifactBlock[] = [
      { id: 't', type: 'table', columns: ['a', 'b'], rows: [{ id: 'r', cells: ['only-one'] }] },
    ];
    expect(validateBlocks(blocks)[0].message).toMatch(/1 cells against 2 columns/);
  });

  it('an unknown entity type on a link', () => {
    const blocks = [
      { id: 'e', type: 'entity_reference', entityType: 'unicorn', entityId: '1' },
    ] as unknown as ArtifactBlock[];
    expect(validateBlocks(blocks)[0].message).toMatch(/unknown entity type/);
  });

  it('an empty heading', () => {
    expect(validateBlocks([{ id: 'h', type: 'heading', level: 1, text: '  ' }])[0].message).toMatch(/empty heading/);
  });
});

describe('a targeted edit touches only its target', () => {
  it('update_table adds a column without touching anything else', () => {
    const res = applyArtifactPatch(doc(), {
      ops: [
        {
          op: 'update_table',
          blockId: 't1',
          columns: ['Task', 'Owner', 'Responsibility'],
          rows: [{ id: 'r1', cells: ['Survey', 'Jón', 'Jón'] }],
        },
      ],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.changedBlockIds).toEqual(['t1']);
    const table = res.blocks.find((b) => b.id === 't1') as any;
    expect(table.columns).toEqual(['Task', 'Owner', 'Responsibility']);
    // Every other block is byte-identical.
    expect(res.blocks.filter((b) => b.id !== 't1')).toEqual(doc().blocks.filter((b) => b.id !== 't1'));
  });

  it('append_table_rows widens nothing and appends in order', () => {
    const res = applyArtifactPatch(doc(), {
      ops: [{ op: 'append_table_rows', blockId: 't1', rows: [{ cells: ['Pour', 'Anna'] }, { cells: ['Cure', 'Anna'] }] }],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect((res.blocks.find((b) => b.id === 't1') as any).rows).toHaveLength(3);
  });

  it('a row with the wrong width is refused', () => {
    const res = applyArtifactPatch(doc(), {
      ops: [{ op: 'append_table_rows', blockId: 't1', rows: [{ cells: ['one'] }] }],
    });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toMatch(/2 cells/);
    expect(res.error).toContain('Nothing was changed.');
  });

  it('update_checklist_item flips one item by its own id', () => {
    const res = applyArtifactPatch(doc(), {
      ops: [{ op: 'update_checklist_item', blockId: 'c1', itemId: 'i1', checked: true, owner: 'Anna' }],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const list = res.blocks.find((b) => b.id === 'c1') as any;
    expect(list.items[0]).toMatchObject({ checked: true, owner: 'Anna', text: 'Isolate power' });
  });

  it('moving a HEADING moves its section with it — no orphaned content', () => {
    const res = applyArtifactPatch(doc(), {
      ops: [{ op: 'move_block', blockId: 'h2', beforeId: 'h1' }],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.blocks.slice(0, 3).map((b) => b.id)).toEqual(['h2', 'p2', 'c1']);
    expect(res.blocks.slice(3).map((b) => b.id)).toEqual(['h1', 'p1', 't1', 'h3', 'p3']);
  });

  it('replacing a section replaces exactly that section', () => {
    const res = applyArtifactPatch(doc(), {
      ops: [
        {
          op: 'replace_section',
          headingId: 'h2',
          blocks: [
            { id: 'p2', type: 'paragraph', text: 'Demolition sequence revised.' },
          ],
        },
      ],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.blocks.map((b) => b.id)).toEqual(['h1', 'p1', 't1', 'h2', 'p2', 'h3', 'p3']);
    expect((res.blocks.find((b) => b.id === 'p2') as any).text).toBe('Demolition sequence revised.');
  });
});

describe('refusals — a stale or malformed patch changes nothing', () => {
  it('an unknown block id', () => {
    const res = applyArtifactPatch(doc(), { ops: [{ op: 'delete_block', blockId: 'nope' }] });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toMatch(/No block with id "nope"/);
    expect(res.error).toContain('Nothing was changed.');
  });

  it('an unknown section', () => {
    const res = applyArtifactPatch(doc(), {
      ops: [{ op: 'replace_section', headingId: 'missing', blocks: [{ id: 'n', type: 'paragraph', text: 'x' }] }],
    });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toMatch(/No section/);
  });

  it('an empty patch', () => {
    const res = applyArtifactPatch(doc(), { ops: [] });
    expect(res.ok).toBe(false);
  });

  it('an invalid replacement block is refused as a whole', () => {
    const res = applyArtifactPatch(doc(), {
      ops: [{ op: 'replace_block', blockId: 'p1', block: { id: 'p1', type: 'heading', level: 9, text: '' } as any }],
    });
    expect(res.ok).toBe(false);
  });
});

describe('edit size is computed by the app, never claimed by the model', () => {
  it('a small explicit edit is not large', () => {
    const result = applyArtifactPatch(doc(), {
      ops: [{ op: 'update_checklist_item', blockId: 'c1', itemId: 'i1', checked: true }],
    });
    if (!result.ok) throw new Error('fixture');
    const size = assessEditSize(doc().blocks, { ops: [{ op: 'update_checklist_item', blockId: 'c1', itemId: 'i1', checked: true }] }, result);
    expect(size.large).toBe(false);
    expect(size.reason).toMatch(/targeted/);
  });

  it('touching more than half the document previews', () => {
    const ops = [
      { op: 'replace_block' as const, blockId: 'p1', block: { id: 'p1', type: 'paragraph' as const, text: 'new' } },
      { op: 'replace_block' as const, blockId: 'p2', block: { id: 'p2', type: 'paragraph' as const, text: 'new' } },
      { op: 'replace_block' as const, blockId: 'p3', block: { id: 'p3', type: 'paragraph' as const, text: 'new' } },
      { op: 'delete_block' as const, blockId: 'c1' },
    ];
    const result = applyArtifactPatch(doc(), { ops });
    if (!result.ok) throw new Error('fixture');
    const size = assessEditSize(doc().blocks, { ops }, result);
    expect(size.large).toBe(true);
    expect(size.counts.replaced + size.counts.deleted).toBe(4);
  });
});
