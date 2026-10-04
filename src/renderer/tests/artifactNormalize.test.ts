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

  it('a HOLE in the model’s own array is refused, not a crash (3.70.1)', () => {
    // `[{…}, null]` is what a dangling comma or a filtered list comes out as.
    // 3.69.1/3.70.0 dereferenced it in `liftInlineIdMarkers` and threw
    // `Cannot read properties of null`, so an unreadable shape took the turn
    // down instead of being refused with its reason and classified.
    const result = normalizeArtifactDraft([null, { type: 'paragraph', text: 'x' }]);
    expect(result.ok).toBe(false);
    expect(result.classification).toBe('schema_validation_error');
    expect(String(result.message)).toMatch(/not an object/i);
    expect(() => normalizeArtifactDraft([{ heading: 'H', blocks: [null, { text: 'x' }] }])).not.toThrow();
    expect(() => normalizeArtifactPatch([null], { documentBlocks: [] })).not.toThrow();
  });

  it('a string that is not JSON is parse_error and NOT repairable', () => {
    const result = normalizeArtifactDraft('hér er bara texti, engin JSON');
    expect(result.ok).toBe(false);
    expect(result.classification).toBe('parse_error');
    expect(result.repairInput).toBeNull();
  });

  it('JSON the readers could not name is a repairable schema error', () => {
    // An UNKNOWN wrapper key stays unreadable on purpose: it is exactly what the
    // one bounded repair exists for, and normalizing it here would make the
    // repair — and its content-preservation guard — unreachable (AR-002).
    const wrapped = { mystery: { payload: { sections: [{ heading: 'X' }] } } };
    const result = normalizeArtifactDraft(wrapped);
    expect(result.ok).toBe(false);
    expect(result.classification).toBe('schema_validation_error');
    expect(result.repairInput).toBe(wrapped);
  });

  it('a document wrapped in ONE unambiguous container is read, not sent to repair (AR-002)', () => {
    // A model commonly answers with the document as an object. One container is
    // a representation; the repair path is for shapes the app cannot name.
    for (const wrapped of [
      { sections: [{ heading: 'Undirbúningur', content: '- a\n- b' }] },
      { document: { blocks: [{ type: 'heading', level: 1, text: 'Undirbúningur' }] } },
      { plan: [{ heading: 'Undirbúningur' }, { text: 'x' }] },
    ]) {
      const result = normalizeArtifactDraft(wrapped);
      expect(result.ok, JSON.stringify(wrapped)).toBe(true);
      expect(result.classification, JSON.stringify(wrapped)).toBe('known_variant_normalized');
    }
  });

  it('TWO containers are ambiguous and are never guessed (AR-002)', () => {
    const result = normalizeArtifactDraft({ sections: [{ text: 'a' }], document: [{ text: 'b' }] });
    expect(result.ok).toBe(false);
    expect(result.classification).toBe('schema_validation_error');
    expect(result.repairInput).toBeTruthy();
  });

  it('unwrapping never drops a sibling that is content, only recognized metadata', () => {
    // `summary` is text beside the container — dropping it would lose content,
    // so the reader refuses and leaves it to repair.
    const withSummary = normalizeArtifactDraft({ summary: 'Samantekt sem má ekki glatast.', sections: [{ text: 'x' }] });
    expect(withSummary.ok).toBe(false);
    // `title`/`artifactType` are recognized metadata and may sit beside it.
    const withMeta = normalizeArtifactDraft({
      title: 'Framkvæmdaáætlun',
      artifactType: 'execution_plan',
      sections: [{ heading: 'Undirbúningur', content: '- a' }],
    });
    expect(withMeta.ok).toBe(true);
  });

  it('a section body as an ARRAY under `content`/`body` is kept, never dropped (AR-002)', () => {
    // The pre-fix reader kept `content` STRINGS and `blocks`/`children` arrays
    // but silently discarded the array form under `content` — the heading then
    // arrived empty, the validator refused it, and the repair was handed a
    // candidate whose body was already gone. Nothing is dropped now.
    const raw = [
      { heading: '1. Undirbúningur', content: [{ type: 'paragraph', text: 'Mæla gólfhalla.' }] },
      { type: 'section', title: '2. Niðurrif', content: [{ type: 'bullet_list', items: ['Rífa vegg'] }] },
    ];
    const result = normalizeArtifactDraft(raw);
    expect(result.ok).toBe(true);
    const types = (result.candidates ?? []).map((b) => b.type);
    expect(types).toEqual(['heading', 'paragraph', 'heading', 'bullet_list']);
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

/**
 * 3.70.1 — RELATIONSHIPS are content.
 *
 * 3.70.0 sorted the tokens, so which person owned which responsibility, which
 * item carried the tick, which order the steps ran in and which heading a
 * paragraph sat under were all invisible. Every case below passed 3.70.0's
 * guard; they are the unit half of `artifactContentPreservation.test.ts`, which
 * replays the same failures through the real executor.
 */
describe('content fingerprint — relationships, not just words', () => {
  it('the fingerprint is a SEQUENCE: the same words in another order are not the same document', () => {
    expect(contentFingerprint([{ text: 'a' }, { text: 'b' }])).toEqual(['a', 'b']);
    expect(fingerprintsEqual(contentFingerprint([{ text: 'a' }, { text: 'b' }]), contentFingerprint([{ text: 'b' }, { text: 'a' }]))).toBe(false);
  });

  it('a table whose responsibilities are swapped is a different table', () => {
    const rows = (a: string, b: string) => [
      { id: 't', type: 'table', columns: ['Aðili', 'Ábyrgð'], rows: [
        { id: 'r1', cells: ['Gunnar', a] },
        { id: 'r2', cells: ['Jón', b] },
      ] },
    ];
    expect(checkContentPreserved(rows('Burðarvirki', 'Rafmagn'), rows('Burðarvirki', 'Rafmagn')).preserved).toBe(true);
    const swapped = checkContentPreserved(rows('Burðarvirki', 'Rafmagn'), rows('Rafmagn', 'Burðarvirki'));
    expect(swapped.preserved).toBe(false);
    expect(swapped.changed).toBeGreaterThan(0);
  });

  it('two cells transposed inside one row is a different table', () => {
    const before = [{ type: 'table', columns: ['A', 'B'], rows: [{ id: 'r', cells: ['x', 'y'] }] }];
    const after = [{ type: 'table', columns: ['A', 'B'], rows: [{ id: 'r', cells: ['y', 'x'] }] }];
    expect(checkContentPreserved(before, after).preserved).toBe(false);
  });

  it('a checklist tick that moved to another item is caught', () => {
    const list = (first: boolean, second: boolean) => [
      { type: 'checklist', items: [
        { id: 'i1', text: 'Rafmagnsrof', checked: first },
        { id: 'i2', text: 'Einangrun', checked: second },
      ] },
    ];
    expect(checkContentPreserved(list(true, false), list(false, true)).preserved).toBe(false);
    expect(checkContentPreserved(list(true, false), list(true, false)).preserved).toBe(true);
  });

  it('an UNCHECKED box is not a token — the reader writes `checked:false` onto plain bullets', () => {
    // Otherwise every honest reading of "- a\n- b" reports a content change.
    expect(contentFingerprint([{ items: [{ text: 'a', checked: false }] }])).toEqual(['a']);
    expect(contentFingerprint([{ items: [{ text: 'a', checked: true }] }])).toEqual(['a', '[x]']);
  });

  it('a reordered numbered procedure is caught', () => {
    const steps = (order: string[]) => [{ type: 'numbered_list', items: order.map((t, i) => ({ id: `i${i}`, text: t })) }];
    expect(checkContentPreserved(steps(['Rjúfa rafmagn', 'Hefja niðurrif']), steps(['Hefja niðurrif', 'Rjúfa rafmagn'])).preserved).toBe(false);
  });

  it('content moved under a different heading is caught', () => {
    const doc = (a: string, b: string) => [
      { type: 'heading', level: 1, text: 'Niðurrif' },
      { type: 'paragraph', text: a },
      { type: 'heading', level: 1, text: 'Rafmagn' },
      { type: 'paragraph', text: b },
    ];
    expect(checkContentPreserved(doc('Asbest', 'Aðaltafla'), doc('Aðaltafla', 'Asbest')).preserved).toBe(false);
  });

  it('a link re-pointed at a different record is caught — the id IS the content', () => {
    // The label renders live from the register, so a swapped id silently prints
    // a different record in a formal document.
    expect(isStructuralKey('entityId')).toBe(false);
    expect(isStructuralKey('sourceId')).toBe(false);
    expect(isStructuralKey('blockId')).toBe(true);
    const link = (id: string) => [{ type: 'entity_reference', entityType: 'rfi', entityId: id }];
    expect(checkContentPreserved(link('rfi-aaa'), link('rfi-bbb')).preserved).toBe(false);
    expect(checkContentPreserved(link('rfi-aaa'), link('rfi-aaa')).preserved).toBe(true);
  });

  it('a link that appears out of nowhere is caught, even with no label to read', () => {
    const before = [{ type: 'paragraph', text: 'Sjá nánar.' }];
    const after = [{ type: 'paragraph', text: 'Sjá nánar.' }, { type: 'entity_reference', entityType: 'rfi', entityId: 'rfi-9999' }];
    expect(checkContentPreserved(before, after).preserved).toBe(false);
  });

  it('reading a body string is representation, not a content change', () => {
    // The baseline of a repair is often the RAW structure while the result is a
    // reading of one — markdown, list markers, heading hashes and inline id
    // markers are all things the reader removes, so both sides are reduced the
    // same way. Without this the guard refused every honest conversion.
    const raw = [{ heading: '1. Undirbúningur', content: '- **Rafmagnsrof**\n- Einangrun lagna' }];
    const read = [
      { id: 'h1', type: 'heading', level: 1, text: '1. Undirbúningur' },
      { id: 'l1', type: 'bullet_list', items: [
        { id: 'a', text: 'Rafmagnsrof', checked: false },
        { id: 'b', text: 'Einangrun lagna', checked: false },
      ] },
    ];
    expect(checkContentPreserved(raw, read).preserved).toBe(true);
  });

  it('an inline id marker lands where the lifted link lands', () => {
    const raw = [{ text: 'Sjá [id:rfi-7] nánar' }];
    const read = [
      { id: 'p1', type: 'paragraph', text: 'Sjá nánar' },
      { id: 'l1', type: 'entity_reference', entityType: 'rfi', entityId: 'rfi-7' },
    ];
    expect(checkContentPreserved(raw, read).preserved).toBe(true);
  });

  it('a comparison that could not be completed is a REFUSAL, never a pass', () => {
    // The walk is bounded; a structure past the bound would otherwise be free to
    // change anything past it and still report "preserved".
    const huge = Array.from({ length: 30_000 }, (_, i) => ({ text: `lína ${i}` }));
    const verdict = checkContentPreserved(huge, huge);
    expect(verdict.preserved).toBe(false);
    expect(verdict.truncated).toBe(true);
    let deep: any = { text: 'botn' };
    for (let i = 0; i < 40; i++) deep = { child: deep };
    expect(checkContentPreserved(deep, deep).truncated).toBe(true);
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

  it('a key that is document TEXT is not recorded (3.70.1)', () => {
    // A model can key an object by its content — `{"1. Undirbúningur": [...]}`
    // is a plausible way to write a plan — and that key is a heading. Only
    // identifier-shaped names are model vocabulary.
    const keys = shapeKeysOf({ sections: { '1. Undirbúningur á vinnusvæði': { text: 'x' }, 'Jón Jónsson': 1 } });
    expect(keys).toContain('sections');
    expect(keys).toContain('text');
    expect(keys.join('|')).not.toContain('Undirbúningur');
    expect(keys.join('|')).not.toContain('Jón');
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

describe('a table written with `headers` is the same table (3.79.2)', () => {
  // Live, Gemini 3.1 Flash-Lite on the real survey: the inventory arrived as
  // {"type":"table","headers":[…],"rows":[[…]]}. The reader only knew
  // `columns`, so the strict validator refused the WHOLE document ("has no
  // columns") and the one bounded repair could not restore what the reader had
  // dropped — the repair model is handed the reader's best reading, not the raw
  // JSON — so the user lost the turn. A field rename is representation.
  it('reads headers as columns and keeps every cell, through the real draft path', () => {
    const raw = [
      { id: 'sec_1', type: 'heading', text: 'Existing Conditions Inventory' },
      {
        id: 'table_inv',
        type: 'table',
        headers: ['ID', 'Location', 'Observation', 'Discipline', 'Disposition', 'Verification Required', 'Source'],
        rows: [
          ['1', 'East wall, upper zone', 'Metallic linear service', 'Unidentified', 'UNKNOWN — VERIFY ON SITE', 'Identify service', 'Photo east'],
          ['2', 'East wall, lower zone', 'Conduit with junction box', 'Electrical (apparent)', 'UNKNOWN', 'Trace the circuit', 'Photo east'],
        ],
      },
    ];
    const result = normalizeArtifactDraft(raw);
    expect(result.ok).toBe(true);
    const table = (result.candidates ?? []).find((b) => b.type === 'table') as any;
    expect(table).toBeTruthy();
    expect(table.columns).toEqual([
      'ID',
      'Location',
      'Observation',
      'Discipline',
      'Disposition',
      'Verification Required',
      'Source',
    ]);
    expect(table.rows).toHaveLength(2);
    expect(table.rows[0].cells).toEqual([
      '1',
      'East wall, upper zone',
      'Metallic linear service',
      'Unidentified',
      'UNKNOWN — VERIFY ON SITE',
      'Identify service',
      'Photo east',
    ]);
    // And the normalized result is idempotent — feeding it back changes nothing.
    const again = normalizeArtifactDraft(result.candidates);
    expect(again.ok).toBe(true);
    expect(again.classification).toBe('canonical_success');
  });

  it('`columns` still wins when both are present', () => {
    const result = normalizeArtifactDraft([
      { type: 'table', columns: ['A'], headers: ['B'], rows: [['1']] },
    ]);
    expect(result.ok).toBe(true);
    expect((result.candidates?.[0] as any).columns).toEqual(['A']);
  });

  it('a nested {"table":{"headers":…}} is read the same way', () => {
    const result = normalizeArtifactDraft([
      { type: 'table', table: { headers: ['A', 'B'], rows: [['1', '2']] } },
    ]);
    expect(result.ok).toBe(true);
    expect((result.candidates?.[0] as any).columns).toEqual(['A', 'B']);
  });
});

describe('a section title written as {"level":1,"text":…} is a heading (3.79.2)', () => {
  // Live acceptance run 3 (Gemini 3.1 Flash-Lite): every section title arrived
  // as `{"level":1,"text":"Purpose and Scope"}` — no `type`, no shorthand key.
  // The reader demoted the whole section structure to paragraphs: the document
  // stored, the outline and the DOCX headings gone. Structure is meaning.
  it('reads level+text as a heading at that level', () => {
    const result = normalizeArtifactDraft([
      { level: 1, text: 'Purpose and Scope' },
      { text: 'This survey documents the existing conditions.' },
      { level: 2, text: 'Visual Evidence' },
      { level: 1, text: 'Existing Conditions Inventory' },
    ]);
    expect(result.ok).toBe(true);
    const types = (result.candidates ?? []).map((b) => b.type);
    expect(types).toEqual(['heading', 'paragraph', 'heading', 'heading']);
    expect((result.candidates?.[0] as any).level).toBe(1);
    expect((result.candidates?.[2] as any).level).toBe(2);
    expect((result.candidates?.[0] as any).text).toBe('Purpose and Scope');
  });

  it('a level outside the heading range is not promoted', () => {
    const result = normalizeArtifactDraft([
      { level: 9, text: 'Not a section title' },
      { type: 'paragraph', text: 'ok' },
    ]);
    expect(result.ok).toBe(true);
    const headingCount = (result.candidates ?? []).filter((b) => b.type === 'heading').length;
    expect(headingCount).toBe(0);
  });
});
