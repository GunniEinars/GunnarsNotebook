/**
 * Phase 1 — the deterministic normalization layer.
 *
 * The properties that make the layer trustworthy, each one pinned by a test
 * that can fail: purity, determinism, IDEMPOTENCE, structure-only reading, and
 * a content fingerprint strict enough to guard a repair.
 *
 * Idempotence is the load-bearing one: a reader that changes its own output
 * would make every "known_variant_normalized" classification a lie — the second
 * pass would keep finding a variant that is not there — and it would make the
 * repair path's "normalize the repaired structure" step non-convergent.
 */

import { describe, it, expect } from 'vitest';
import {
  normalizeArtifactDraft,
  normalizeArtifactPatch,
  contentFingerprint,
  checkContentPreserved,
  fingerprintsEqual,
  shapeKeysOf,
  isStructuralKey,
  canonicalizeToken,
} from '../lib/artifacts/normalize';
import type { ArtifactBlock } from '../lib/artifacts/blocks';

const canonicalDoc: ArtifactBlock[] = [
  { id: 'h1', type: 'heading', level: 1, text: 'Undirbúningur' },
  { id: 'p1', type: 'paragraph', text: 'Kanna aðstæður fyrir niðurrif.' },
  {
    id: 'c1',
    type: 'checklist',
    items: [
      { id: 'i1', text: 'Rafmagnsrof', checked: true },
      { id: 'i2', text: 'Einangrun lagna', checked: false, owner: 'Rafverktaki' },
    ],
  },
  { id: 't1', type: 'table', columns: ['Verkþáttur', 'Ábyrgð'], rows: [{ id: 'r1', cells: ['Niðurrif', 'Verkstjóri'] }] },
  { id: 'd1', type: 'divider' },
  { id: 'e1', type: 'entity_reference', entityType: 'rfi', entityId: 'rfi-1' },
];

describe('classification', () => {
  it('a canonical document is canonical_success — no normalization claimed', () => {
    const result = normalizeArtifactDraft(canonicalDoc);
    expect(result.ok).toBe(true);
    expect(result.classification).toBe('canonical_success');
    expect(result.stats.idsAssigned).toBe(0);
    expect(result.stats.shapesRead).toBe(0);
  });

  it('a live variant shape is known_variant_normalized', () => {
    // The shape Gemini 3.1 Flash-Lite actually wrote (review D-21): no type,
    // no ids, the body under `content`.
    const result = normalizeArtifactDraft([
      { heading: 'Undirbúningur', content: '- Rafmagnsrof\n- Einangrun lagna' },
      { text: 'Kanna aðstæður.' },
    ]);
    expect(result.ok).toBe(true);
    expect(result.classification).toBe('known_variant_normalized');
    expect(result.stats.idsAssigned).toBeGreaterThan(0);
    expect(result.stats.shapesRead).toBeGreaterThan(0);
    const types = (result.candidates ?? []).map((b) => b.type);
    expect(types).toContain('heading');
    expect(types).toContain('bullet_list');
    expect(types).toContain('paragraph');
  });

  it('a string that is not JSON is parse_error and NOT repairable', () => {
    const result = normalizeArtifactDraft('hér er bara texti, engin JSON');
    expect(result.ok).toBe(false);
    expect(result.classification).toBe('parse_error');
    expect(result.repairInput).toBeNull();
  });

  it('JSON the readers could not name is a repairable schema error', () => {
    const wrapped = { document: { sections: [{ heading: 'X' }] } };
    const result = normalizeArtifactDraft(wrapped);
    expect(result.ok).toBe(false);
    expect(result.classification).toBe('schema_validation_error');
    expect(result.repairInput).toBe(wrapped);
  });

  it('an unknown block type keeps its candidates and is repairable', () => {
    const result = normalizeArtifactDraft([{ id: 'x', type: 'unicorn', text: 'halló' }]);
    expect(result.ok).toBe(false);
    expect(result.classification).toBe('schema_validation_error');
    expect(result.candidates?.[0]).toMatchObject({ type: 'unicorn' });
    expect(result.issues.length).toBeGreaterThan(0);
  });

  it('stats count the shape keys (names only)', () => {
    const result = normalizeArtifactDraft([{ heading: 'X', content: 'y' }]);
    expect(result.stats.shapeKeys).toContain('heading');
    expect(result.stats.shapeKeys).toContain('content');
    // Names, never values — the telemetry contract.
    expect(JSON.stringify(result.stats.shapeKeys)).not.toContain('X');
  });
});

describe('idempotence — normalize(normalize(x)) == normalize(x)', () => {
  it('holds for an already canonical document', () => {
    const first = normalizeArtifactDraft(canonicalDoc);
    const second = normalizeArtifactDraft(first.candidates);
    expect(second.ok).toBe(true);
    expect(second.classification).toBe('canonical_success');
    expect(second.candidates).toEqual(first.candidates);
  });

  it('holds for a variant: the second pass is canonical and byte-identical', () => {
    const shapes: unknown[] = [
      [{ heading: 'Undirbúningur', content: '- a\n- b' }, { text: 'prose' }],
      [{ type: 'h2', content: 'Kafli' }, { type: 'task_list', items: ['eitt', 'tvö'] }],
      [{ title: 'Titill', bullets: ['x', 'y'] }],
      [{ type: 'list', ordered: true, items: ['1', '2'] }],
      [{ type: 'markdown', value: '# Fyrirsögn\n\n- liður\n\nmálsgrein' }],
      [{ columns: ['A', 'B'], rows: [['1', '2']] }],
      ['bullets: (item i1) eitt | (item i2) tvö'],
    ];
    for (const shape of shapes) {
      const first = normalizeArtifactDraft(shape);
      expect(first.ok, JSON.stringify(shape)).toBe(true);
      const second = normalizeArtifactDraft(first.candidates);
      expect(second.ok, JSON.stringify(shape)).toBe(true);
      expect(second.classification, JSON.stringify(shape)).toBe('canonical_success');
      expect(second.candidates, JSON.stringify(shape)).toEqual(first.candidates);
    }
  });

  it('holds for patches, including alias ops', () => {
    const doc = canonicalDoc;
    const rawOps = [
      { op: 'add', content: '- nýr liður' },
      { op: 'replace', blockId: 'p1', content: 'endurskrifuð málsgrein' },
    ];
    const first = normalizeArtifactPatch(rawOps, { documentBlocks: doc });
    expect(first.ok).toBe(true);
    const second = normalizeArtifactPatch(first.candidates, { documentBlocks: doc });
    expect(second.ok).toBe(true);
    expect(second.classification).toBe('canonical_success');
    expect(second.candidates).toEqual(first.candidates);
  });

  it('an unknown operation name is a repairable structural failure, not a silent pass', () => {
    const result = normalizeArtifactPatch([{ op: 'add_note', text: 'x', blockId: 'p1' }], {
      documentBlocks: canonicalDoc,
    });
    expect(result.ok).toBe(false);
    expect(result.classification).toBe('schema_validation_error');
    expect(result.issues.join(' ')).toMatch(/unknown operation/i);
    expect(result.repairInput).toBeTruthy();
  });
});

describe('content fingerprint — what a repair may not touch', () => {
  it('structural keys and ids are not content', () => {
    expect(isStructuralKey('id')).toBe(true);
    expect(isStructuralKey('blockId')).toBe(true);
    expect(isStructuralKey('headingId')).toBe(true);
    expect(isStructuralKey('level')).toBe(true);
    expect(isStructuralKey('type')).toBe(true);
    expect(isStructuralKey('checked')).toBe(false);
    expect(isStructuralKey('text')).toBe(false);
    expect(isStructuralKey('cells')).toBe(false);
  });

  it('whitespace is representation; case is content', () => {
    expect(canonicalizeToken('  a\n\n  b  ')).toBe('a b');
    expect(fingerprintsEqual(contentFingerprint([{ text: 'Halló   heimur' }]), contentFingerprint([{ text: 'Halló heimur' }]))).toBe(true);
    expect(fingerprintsEqual(contentFingerprint([{ text: 'Halló' }]), contentFingerprint([{ text: 'halló' }]))).toBe(false);
  });

  it('a structural rewrap of the same content is preserved', () => {
    const before = { blocks: [{ heading: 'X', content: 'y' }] };
    const after = [
      { id: 'h1', type: 'heading', level: 1, text: 'X' },
      { id: 'p1', type: 'paragraph', text: 'y' },
    ];
    expect(checkContentPreserved(before, after).preserved).toBe(true);
  });

  it('dropping a word is caught', () => {
    const verdict = checkContentPreserved([{ text: 'panta steypu fyrir þakkant' }], [{ text: 'panta steypu' }]);
    expect(verdict.preserved).toBe(false);
    expect(verdict.changed).toBeGreaterThan(0);
  });

  it('adding a word is caught', () => {
    expect(checkContentPreserved([{ text: 'panta steypu' }], [{ text: 'panta steypu strax' }]).preserved).toBe(false);
  });

  it('substituting a word is caught (same count, different token)', () => {
    expect(checkContentPreserved([{ text: 'panta steypu' }], [{ text: 'panta málningu' }]).preserved).toBe(false);
  });

  it('changing a number is caught', () => {
    expect(checkContentPreserved([{ cells: ['15 kN/m²'] }], [{ cells: ['12 kN/m²'] }]).preserved).toBe(false);
  });

  it('flipping a checkbox state is caught', () => {
    const before = [{ type: 'checklist', items: [{ id: 'i1', text: 'Rafmagnsrof', checked: false }] }];
    const after = [{ type: 'checklist', items: [{ id: 'i1', text: 'Rafmagnsrof', checked: true }] }];
    expect(checkContentPreserved(before, after).preserved).toBe(false);
  });

  it('duplicating content (counts matter) is caught', () => {
    expect(checkContentPreserved([{ text: 'ein lína' }], [{ text: 'ein lína' }, { text: 'ein lína' }]).preserved).toBe(false);
  });

  it('a date moved from one field to another is still the same content', () => {
    // Representation, not meaning: the repair may relocate a value.
    expect(checkContentPreserved([{ dueDate: '2026-10-05' }], [{ text: '2026-10-05' }]).preserved).toBe(true);
  });
});

describe('a JSON-Patch-addressed edit is read deterministically', () => {
  // Captured LIVE in the 3.70.0 compatibility run: Gemini answered "Notaðu
  // þessar nýju vettvangsnótur til að uppfæra áætlunina" with
  // {"op":"replace","path":"/blocks/3/text","value":"…"} — shapeKeys
  // [op, path, value]. The whole patch was unreadable and the one repair
  // attempt was spent (and refused, for content). A path addresses by index,
  // which the app can resolve because it holds the document.
  const doc: ArtifactBlock[] = [
    { id: 'h1', type: 'heading', level: 1, text: 'Undirbúningur' },
    { id: 'p1', type: 'paragraph', text: 'Gamall texti.' },
    { id: 'p2', type: 'paragraph', text: 'Annar texti.' },
  ];

  it('replaces the TEXT of the block at the path index, keeping its id', () => {
    const result = normalizeArtifactPatch([{ op: 'replace', path: '/blocks/1/text', value: 'Nýr texti.' }], {
      documentBlocks: doc,
    });
    expect(result.ok).toBe(true);
    const op = result.candidates?.[0] as any;
    expect(op.op).toBe('replace_block');
    expect(op.blockId).toBe('p1');
    expect(op.block).toMatchObject({ id: 'p1', type: 'paragraph', text: 'Nýr texti.' });
  });

  it('reads an insert addressed by index as an anchored insertion', () => {
    const result = normalizeArtifactPatch([{ op: 'add', path: '/blocks/2', value: { type: 'paragraph', text: 'Ný málsgrein.' } }], {
      documentBlocks: doc,
    });
    expect(result.ok).toBe(true);
    const op = result.candidates?.[0] as any;
    expect(op.op).toBe('insert_blocks');
    expect(op.afterId).toBe('p1');
  });

  it('reads a removal addressed by index', () => {
    const result = normalizeArtifactPatch([{ op: 'remove', path: '/blocks/2' }], { documentBlocks: doc });
    expect(result.ok).toBe(true);
    expect((result.candidates?.[0] as any).op).toBe('delete_block');
    expect((result.candidates?.[0] as any).blockId).toBe('p2');
  });

  it('an index outside the document stays unread — the repair path or an honest refusal', () => {
    const result = normalizeArtifactPatch([{ op: 'replace', path: '/blocks/99/text', value: 'x' }], { documentBlocks: doc });
    expect(result.ok).toBe(false);
    expect(result.repairInput).toBeTruthy();
  });

  it('a path with no index (a field path) is not guessed at', () => {
    const result = normalizeArtifactPatch([{ op: 'replace', path: '/title', value: 'Nýr titill' }], { documentBlocks: doc });
    expect(result.ok).toBe(false);
  });

  it('the addressing is structural: it does not enter the content fingerprint', () => {
    expect(isStructuralKey('path')).toBe(true);
    expect(contentFingerprint([{ op: 'replace', path: '/blocks/1/text', value: 'Nýr texti.' }])).toEqual(['Nýr texti.']);
  });
});

describe('shape telemetry is bounded and content-free', () => {
  it('collects key names only, capped', () => {
    const keys = shapeKeysOf({ alpha: { beta: 'secret value' }, gamma: [1, 2, 3] });
    expect(keys).toContain('alpha');
    expect(keys).toContain('beta');
    expect(keys).toContain('gamma');
    expect(keys.join(',')).not.toContain('secret');
  });

  it('an oversized or deep structure cannot hang the walk', () => {
    let deep: any = { text: 'bottom' };
    for (let i = 0; i < 200; i++) deep = { child: deep };
    const big = Array.from({ length: 30_000 }, (_, i) => ({ text: `lína ${i}` }));
    // Both complete, bounded by the walker's caps.
    expect(Array.isArray(shapeKeysOf(deep))).toBe(true);
    expect(Array.isArray(contentFingerprint(big))).toBe(true);
  });
});
