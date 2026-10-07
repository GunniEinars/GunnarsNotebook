/**
 * v3.79.23 — the STRICT provider-facing artifact tool contract.
 *
 * The forensic attribution found the native `create_artifact`/`edit_artifact`
 * schemas advertised `blocks.items = {type:"object"}` and `ops.items =
 * {type:"object"}` — no discriminator, no required fields, no nested item/row
 * schema, no enums — while the internal reader/validator understood a rich
 * grammar. These tests pin the STRICT, DERIVED schema and prove it still matches
 * the app's own accepted grammar, that the tolerant normalizer is untouched, and
 * that the internal validator remains the final authority.
 */

import { describe, expect, it } from 'vitest';
import { getChatTools } from '../lib/toolSchemas';
import {
  ARTIFACT_BLOCK_TYPES,
  ARTIFACT_CALLOUT_TONES,
  ARTIFACT_ENTITY_TYPES,
  ARTIFACT_SOURCE_TYPES,
} from '../lib/artifacts/blocks';
import {
  ARTIFACT_BLOCK_VARIANTS,
  ARTIFACT_EDIT_OP_VARIANTS,
  ARTIFACT_EDIT_OPS,
  artifactToolSchemaSizes,
} from '../lib/artifacts/toolSchema';
import { REAL_OPS } from '../lib/artifacts/modelInput';
import { normalizeArtifactDraft } from '../lib/artifacts/normalize';
import { selectDocumentTools } from '../lib/atlasRuntime/toolSelection';

const tool = (name: string) => getChatTools().find((t) => t.function.name === name)!;

type Variant = Record<string, any>;

const blockVariants = ARTIFACT_BLOCK_VARIANTS as unknown as Variant[];
const opVariants = ARTIFACT_EDIT_OP_VARIANTS as unknown as Variant[];

/** The single-value discriminator a variant carries in `key`. */
function discriminator(variant: Variant, key: string): string {
  return variant.properties[key].enum[0];
}

/** Collect the discriminator values of a variant list. */
function discriminators(variants: Variant[], key: string): string[] {
  return variants.map((v) => discriminator(v, key));
}

/** The `blocks`/`ops` property of a tool's parameters. */
function arrayProperty(toolName: string, prop: string): Variant {
  return (tool(toolName).function.parameters.properties as any)[prop];
}

/**
 * The OLD loose acceptance rule: `{type:"object"}` accepted ANY object whatever
 * its shape. Kept here so the non-vacuity proof can show the loose schema really
 * accepted a meaningless object.
 */
function looseObjectAccepts(value: unknown): boolean {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Whether ONE strict variant describes `value` exactly: discriminator matches,
 * every `required` key is present, and (where `additionalProperties:false`) no
 * unexpected key is present. Mirrors what a provider that enforces the schema
 * would do — enough to prove the contract is meaningful, not a full validator.
 */
function variantMatches(variant: Variant, value: Record<string, unknown>): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const disc = Object.keys(variant.properties).find((k) => Array.isArray(variant.properties[k].enum));
  if (!disc) return false;
  if (value[disc] !== variant.properties[disc].enum[0]) return false;
  for (const key of variant.required as string[]) {
    if (!(key in value)) return false;
  }
  if (variant.additionalProperties === false) {
    const allowed = new Set(Object.keys(variant.properties));
    for (const key of Object.keys(value)) {
      if (!allowed.has(key)) return false;
    }
  }
  return true;
}

function anyVariantMatches(variants: Variant[], value: Record<string, unknown>): boolean {
  return variants.some((v) => variantMatches(v, value));
}

// ── CREATE SCHEMA ────────────────────────────────────────────────────────────

describe('create_artifact — strict block schema', () => {
  it('1. blocks.items is a discriminated union, not an unconstrained object', () => {
    const blocks = arrayProperty('create_artifact', 'blocks');
    expect(blocks.items.oneOf.length).toBeGreaterThan(1);
    // The old shape is gone: no `{type:"object"}` with no discriminator.
    expect(blocks.items.type).toBeUndefined();
  });

  it('2. every supported canonical block type is represented', () => {
    expect(discriminators(blockVariants, 'type').slice().sort()).toEqual([...ARTIFACT_BLOCK_TYPES].sort());
  });

  it('3+4. heading requires text and level, with a 1|2|3 enum', () => {
    const heading = blockVariants.find((v) => discriminator(v, 'type') === 'heading')!;
    expect(heading.required).toEqual(expect.arrayContaining(['type', 'text', 'level']));
    expect(heading.properties.level.enum).toEqual([1, 2, 3]);
  });

  it('5. paragraph requires text', () => {
    const p = blockVariants.find((v) => discriminator(v, 'type') === 'paragraph')!;
    expect(p.required).toEqual(expect.arrayContaining(['type', 'text']));
  });

  it('6. list items require text and allow an optional id', () => {
    for (const t of ['bullet_list', 'numbered_list']) {
      const v = blockVariants.find((x) => discriminator(x, 'type') === t)!;
      expect(v.required).toContain('items');
      expect(v.properties.items.items.required).toEqual(['text']);
      expect(v.properties.items.items.required).not.toContain('id');
    }
  });

  it('7. checklist represents text (required) plus optional checked/owner/dueDate', () => {
    const v = blockVariants.find((x) => discriminator(x, 'type') === 'checklist')!;
    const item = v.properties.items.items;
    expect(item.required).toEqual(['text']);
    expect(Object.keys(item.properties)).toEqual(expect.arrayContaining(['text', 'checked', 'owner', 'dueDate']));
    expect(item.properties.checked.type).toBe('boolean');
  });

  it('8. table requires columns and rows of cells', () => {
    const v = blockVariants.find((x) => discriminator(x, 'type') === 'table')!;
    expect(v.required).toEqual(expect.arrayContaining(['type', 'columns', 'rows']));
    expect(v.properties.rows.items.required).toEqual(['cells']);
    expect(v.properties.rows.items.properties.cells.type).toBe('array');
  });

  it('9. callout represents the tone enum', () => {
    const v = blockVariants.find((x) => discriminator(x, 'type') === 'callout')!;
    expect(v.properties.tone.enum).toEqual([...ARTIFACT_CALLOUT_TONES]);
    expect(v.required).toContain('tone');
  });

  it('10. entity_reference requires entityType (enum) and entityId', () => {
    const v = blockVariants.find((x) => discriminator(x, 'type') === 'entity_reference')!;
    expect(v.required).toEqual(expect.arrayContaining(['type', 'entityType', 'entityId']));
    expect(v.properties.entityType.enum).toEqual([...ARTIFACT_ENTITY_TYPES]);
  });

  it('11. source_reference requires sourceType (enum) and sourceId', () => {
    const v = blockVariants.find((x) => discriminator(x, 'type') === 'source_reference')!;
    expect(v.required).toEqual(expect.arrayContaining(['type', 'sourceType', 'sourceId']));
    expect(v.properties.sourceType.enum).toEqual([...ARTIFACT_SOURCE_TYPES]);
  });

  it('12. visual_evidence requires a Notebook source and forbids other shapes', () => {
    const v = blockVariants.find((x) => discriminator(x, 'type') === 'visual_evidence')!;
    expect(v.required).toEqual(expect.arrayContaining(['type', 'sourceType', 'sourceId']));
    expect(v.properties.sourceType.enum).toEqual(['source']);
    // No path/url/bytes key is described; additionalProperties:false refuses them.
    expect(v.additionalProperties).toBe(false);
  });

  it('13. block and row ids are OPTIONAL at the model boundary', () => {
    for (const v of blockVariants) {
      expect(v.required).not.toContain('id');
    }
    const table = blockVariants.find((x) => discriminator(x, 'type') === 'table')!;
    expect(table.properties.rows.items.required).not.toContain('id');
  });

  it('14. additionalProperties is deliberately false on every block variant', () => {
    for (const v of blockVariants) expect(v.additionalProperties).toBe(false);
  });

  it('15. an unsupported block type is not represented', () => {
    expect(discriminators(blockVariants, 'type')).not.toContain('markdown');
    expect(anyVariantMatches(blockVariants, { type: 'markdown', text: 'x' })).toBe(false);
  });
});

// ── EDIT SCHEMA ──────────────────────────────────────────────────────────────

describe('edit_artifact — strict operation schema', () => {
  it('16. ops.items is a discriminated union, not an unconstrained object', () => {
    const ops = arrayProperty('edit_artifact', 'ops');
    expect(ops.items.oneOf.length).toBeGreaterThan(1);
    expect(ops.items.type).toBeUndefined();
  });

  it('17. every operation the app accepts is represented', () => {
    expect(discriminators(opVariants, 'op').slice().sort()).toEqual([...REAL_OPS].sort());
    expect([...ARTIFACT_EDIT_OPS].slice().sort()).toEqual([...REAL_OPS].sort());
  });

  it('18. required target fields are stated (replace_block, delete_block, replace_section)', () => {
    const by = (op: string) => opVariants.find((v) => discriminator(v, 'op') === op)!;
    expect(by('replace_block').required).toEqual(expect.arrayContaining(['blockId', 'block']));
    expect(by('delete_block').required).toEqual(expect.arrayContaining(['blockId']));
    expect(by('replace_section').required).toEqual(expect.arrayContaining(['headingId', 'blocks']));
    expect(by('move_block').required).toEqual(expect.arrayContaining(['blockId']));
  });

  it('19. payload fields are represented (checklist item text/checked/owner/dueDate)', () => {
    const v = opVariants.find((x) => discriminator(x, 'op') === 'update_checklist_item')!;
    expect(v.required).toEqual(expect.arrayContaining(['blockId', 'itemId']));
    expect(Object.keys(v.properties)).toEqual(
      expect.arrayContaining(['text', 'checked', 'owner', 'dueDate'])
    );
  });

  it('20. an unknown operation is not represented', () => {
    expect(discriminators(opVariants, 'op')).not.toContain('frobnicate');
    expect(anyVariantMatches(opVariants, { op: 'frobnicate', blockId: 'b1' })).toBe(false);
  });
});

// ── NORMALIZATION (tolerance preserved) ──────────────────────────────────────

describe('the tolerant normalizer is untouched by the strict provider schema', () => {
  it('21. block ids are still generated when the model omits them', () => {
    const out = normalizeArtifactDraft([{ type: 'paragraph', text: 'Halló' }]);
    expect(out.ok).toBe(true);
    expect(out.candidates?.[0].id).toBeTruthy();
  });

  it('22. list item ids are still generated', () => {
    const out = normalizeArtifactDraft([{ type: 'bullet_list', items: [{ text: 'einn' }] }]);
    expect(out.ok).toBe(true);
    const items = (out.candidates?.[0] as any).items;
    expect(items[0].id).toBeTruthy();
  });

  it('23. table row ids are still generated', () => {
    const out = normalizeArtifactDraft([
      { type: 'table', columns: ['A'], rows: [{ cells: ['1'] }] },
    ]);
    expect(out.ok).toBe(true);
    expect((out.candidates?.[0] as any).rows[0].id).toBeTruthy();
  });

  it('24. tolerant aliases remain accepted (title→heading, markdown body, headers→columns)', () => {
    const heading = normalizeArtifactDraft([{ type: 'title', text: 'Kafli' }]);
    expect(heading.candidates?.[0].type).toBe('heading');
    const md = normalizeArtifactDraft([{ type: 'markdown', value: '# Fyrirsögn\n\nMálsgrein.' }]);
    expect(md.ok).toBe(true);
    expect(md.candidates?.some((b) => b.type === 'heading')).toBe(true);
    const table = normalizeArtifactDraft([
      { type: 'table', headers: ['X'], rows: [{ cells: ['y'] }] },
    ]);
    expect(table.ok).toBe(true);
  });

  it('25. legacy/fallback artifact forms remain accepted (wrapped document, wrapped block)', () => {
    const wrapped = normalizeArtifactDraft({
      title: 'Skjal',
      blocks: [{ type: 'paragraph', text: 'texti' }],
    });
    expect(wrapped.ok).toBe(true);
    const keyedBlock = normalizeArtifactDraft([{ heading: { level: 1, text: 'Inngangur' } }]);
    expect(keyedBlock.ok).toBe(true);
    expect(keyedBlock.candidates?.[0].type).toBe('heading');
  });
});

// ── NON-VACUITY & PROVIDER COMPATIBILITY ─────────────────────────────────────

describe('non-vacuity — the old loose schema described nothing', () => {
  it('43. the loose schema accepted a meaningless object; the strict schema does not', () => {
    const meaningless = { frobnicate: 1, junk: 'x' };
    // The old `blocks.items = {type:"object"}` accepted it.
    expect(looseObjectAccepts(meaningless)).toBe(true);
    // No strict block variant describes it.
    expect(anyVariantMatches(blockVariants, meaningless)).toBe(false);
    // …and no strict op variant describes it either.
    expect(anyVariantMatches(opVariants, meaningless)).toBe(false);
  });

  it('44. a canonical create fixture satisfies the strict schema, block by block', () => {
    const fixture: Array<{ block: Record<string, unknown>; type: string }> = [
      { type: 'heading', block: { type: 'heading', level: 2, text: 'Kafli' } },
      { type: 'paragraph', block: { type: 'paragraph', text: 'Texti.' } },
      { type: 'bullet_list', block: { type: 'bullet_list', items: [{ text: 'a' }] } },
      { type: 'numbered_list', block: { type: 'numbered_list', items: [{ text: '1' }] } },
      { type: 'checklist', block: { type: 'checklist', items: [{ text: 'g', checked: true }] } },
      { type: 'table', block: { type: 'table', columns: ['A'], rows: [{ cells: ['1'] }] } },
      { type: 'callout', block: { type: 'callout', tone: 'warning', text: 'Varúð' } },
      { type: 'divider', block: { type: 'divider' } },
      {
        type: 'entity_reference',
        block: { type: 'entity_reference', entityType: 'rfi', entityId: 'rfi-1' },
      },
      {
        type: 'source_reference',
        block: { type: 'source_reference', sourceType: 'source', sourceId: 'src-1' },
      },
      {
        type: 'visual_evidence',
        block: { type: 'visual_evidence', sourceType: 'source', sourceId: 'src-1' },
      },
    ];
    for (const { block, type } of fixture) {
      const matches = blockVariants.filter((v) => variantMatches(v, block));
      expect(matches, `exactly one variant for ${type}`).toHaveLength(1);
      expect(discriminator(matches[0], 'type')).toBe(type);
    }
  });

  it('every canonical edit op fixture satisfies exactly one strict variant', () => {
    const fixtures: Record<string, Record<string, unknown>> = {
      set_title: { op: 'set_title', title: 'Nýtt' },
      insert_blocks: { op: 'insert_blocks', blocks: [{ type: 'paragraph', text: 'x' }] },
      replace_block: { op: 'replace_block', blockId: 'b1', block: { type: 'paragraph', text: 'x' } },
      replace_section: { op: 'replace_section', headingId: 'h1', blocks: [] },
      move_block: { op: 'move_block', blockId: 'b1', afterId: null },
      delete_block: { op: 'delete_block', blockId: 'b1' },
      update_table: { op: 'update_table', blockId: 't1', columns: ['A'] },
      append_table_rows: { op: 'append_table_rows', blockId: 't1', rows: [{ cells: ['1'] }] },
      update_checklist_item: { op: 'update_checklist_item', blockId: 'c1', itemId: 'i1', checked: true },
      update_list_item: { op: 'update_list_item', blockId: 'l1', itemId: 'i1', text: 'x' },
      link_entity: { op: 'link_entity', entityType: 'task', entityId: 't1' },
    };
    for (const [op, fixture] of Object.entries(fixtures)) {
      const matches = opVariants.filter((v) => variantMatches(v, fixture));
      expect(matches.map((v) => discriminator(v, 'op'))).toEqual([op]);
    }
  });
});

// ── COMPATIBILITY / SIZE ─────────────────────────────────────────────────────

describe('provider compatibility and cost observability', () => {
  it('39+40. both strict schemas serialize as native tool parameters', () => {
    for (const name of ['create_artifact', 'edit_artifact']) {
      const params = tool(name).function.parameters;
      const json = JSON.stringify(params);
      expect(json.length).toBeGreaterThan(0);
      const round = JSON.parse(json);
      expect(round.type).toBe('object');
    }
  });

  it('41. the targeted document tool set still selects both artifact writes', () => {
    const kept = selectDocumentTools(getChatTools()).map((t) => t.function.name);
    expect(kept).toContain('create_artifact');
    expect(kept).toContain('edit_artifact');
  });

  it('42. no model-specific logic exists in the contract modules', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const lib = join(__dirname, '..', 'lib');
    for (const file of ['artifacts/toolSchema.ts', 'artifacts/repair.ts', 'artifacts/createDiagnostic.ts']) {
      const src = readFileSync(join(lib, file), 'utf8').toLowerCase();
      expect(src).not.toContain('luna');
      expect(src).not.toContain('gpt-6');
      expect(src).not.toContain('gemini-');
    }
  });

  it('reports serialized schema sizes for the artifact tools', () => {
    const documentTools = getChatTools().filter((t) =>
      ['create_artifact', 'edit_artifact'].includes(t.function.name)
    );
    const sizes = artifactToolSchemaSizes(documentTools);
    // Evidence, not a threshold: sizes are positive and reported per tool.
    expect(sizes.byTool.create_artifact).toBeGreaterThan(0);
    expect(sizes.byTool.edit_artifact).toBeGreaterThan(0);
    expect(sizes.total).toBeGreaterThan(0);
    // eslint-disable-next-line no-console
    console.log('[artifact-tool-schema-sizes]', JSON.stringify(sizes));
  });
});
