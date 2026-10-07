/**
 * The provider-facing JSON Schema for the artifact tools — DERIVED from the app's
 * own canonical grammar, never a second vocabulary.
 *
 * WHY THIS EXISTS
 * `create_artifact`/`edit_artifact` advertised `blocks.items = {type:"object"}`
 * and `ops.items = {type:"object"}`. That told a native-tool model nothing about
 * what a block or an operation IS: no type discriminator, no required fields, no
 * nested item/row schema, no enums. The model had to infer the whole contract
 * from a prose description while the internal reader/validator
 * (`readModelBlocks`, `normalizeArtifactDraft`, `validateBlocks`) understood a
 * rich, strict grammar — the provider boundary under-described the contract it
 * had to satisfy (forensic attribution, v3.79.23).
 *
 * WHAT THIS IS, AND IS NOT
 * This module is the ONE ownership point for the model-facing shape of the block
 * and operation families. It builds a JSON Schema a JSON-Schema-capable
 * OpenAI/OpenRouter-style native transport can send. It is GUIDANCE: the internal
 * reader stays tolerant and the internal validator stays the FINAL authority
 * (`validateBlocks`, `applyArtifactPatch`), so "provider-schema valid" is never
 * treated as "safe to persist".
 *
 * The vocabularies are IMPORTED from `blocks.ts` and `editOps.ts`'s operation
 * families — not retyped — so a new block type or operation updates one place.
 *
 * IDS ARE OPTIONAL AT THIS BOUNDARY. The application generates block ids, item
 * ids and row ids during normalization (`readModelBlocks` → `coerce`/`nextId`);
 * requiring the model to invent them is exactly the "require model-generated
 * internal data the app can construct" failure the design principle forbids.
 * Internally they remain mandatory after normalization.
 *
 * PREFER `oneOf`. Each block/operation variant carries a single-value `enum` as
 * its `type`/`op` discriminator plus its own `required` list. A superset object
 * (one schema, `type` as an enum of every value, everything optional) would be
 * provider-compatible but would describe almost nothing per family, so the
 * discriminated `oneOf` is the strongest representation the transports accept.
 */

import {
  ARTIFACT_BLOCK_TYPES,
  ARTIFACT_CALLOUT_TONES,
  ARTIFACT_ENTITY_TYPES,
  ARTIFACT_SOURCE_TYPES,
} from './blocks';

/** A JSON Schema fragment. Deliberately loose — it is serialized, never read by us. */
export type JsonSchema = Record<string, unknown>;

/** The discriminator a variant is selected by (`type` for a block, `op` for an operation). */
function enumOf(value: string): JsonSchema {
  return { type: 'string', enum: [value] };
}

/** The optional `{id}` every block/item/row MAY carry; the app assigns one when absent. */
const OPTIONAL_ID: JsonSchema = {
  type: 'string',
  description: 'Optional short unique id. The application generates one when omitted — never invent one.',
};

const TEXT_PROPERTY: JsonSchema = { type: 'string', description: 'Plain text. No HTML, no Markdown.' };

/** A list item as the model should write it: `text` required, `id` optional. */
const LIST_ITEM_SCHEMA: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: { id: OPTIONAL_ID, text: TEXT_PROPERTY },
  required: ['text'],
};

/** A checklist item; `checked`, `owner` and `dueDate` are supported, `text` is required. */
const CHECKLIST_ITEM_SCHEMA: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: OPTIONAL_ID,
    text: TEXT_PROPERTY,
    checked: { type: 'boolean', description: 'Whether the item is done. Defaults to false.' },
    owner: { type: 'string', description: 'Optional responsibility, free text — document content, not a task.' },
    dueDate: { type: 'string', description: 'Optional ISO date (YYYY-MM-DD).' },
  },
  required: ['text'],
};

/** A table row: `cells` required; the width invariant is enforced by the validator, not the provider. */
const TABLE_ROW_SCHEMA: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: OPTIONAL_ID,
    cells: { type: 'array', items: { type: 'string' } },
  },
  required: ['cells'],
};

function headingVariant(): JsonSchema {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      id: OPTIONAL_ID,
      type: enumOf('heading'),
      level: { type: 'integer', enum: [1, 2, 3], description: '1 = section, 2 = subsection, 3 = sub-subsection.' },
      text: { type: 'string', description: 'The heading text.' },
    },
    required: ['type', 'text', 'level'],
  };
}

function paragraphVariant(): JsonSchema {
  return {
    type: 'object',
    additionalProperties: false,
    properties: { id: OPTIONAL_ID, type: enumOf('paragraph'), text: TEXT_PROPERTY },
    required: ['type', 'text'],
  };
}

function listVariant(type: 'bullet_list' | 'numbered_list'): JsonSchema {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      id: OPTIONAL_ID,
      type: enumOf(type),
      items: { type: 'array', minItems: 1, items: LIST_ITEM_SCHEMA },
    },
    required: ['type', 'items'],
  };
}

function checklistVariant(): JsonSchema {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      id: OPTIONAL_ID,
      type: enumOf('checklist'),
      items: { type: 'array', minItems: 1, items: CHECKLIST_ITEM_SCHEMA },
    },
    required: ['type', 'items'],
  };
}

function tableVariant(): JsonSchema {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      id: OPTIONAL_ID,
      type: enumOf('table'),
      columns: { type: 'array', minItems: 1, items: { type: 'string' } },
      rows: { type: 'array', items: TABLE_ROW_SCHEMA, description: 'Every row must have exactly one cell per column.' },
    },
    required: ['type', 'columns', 'rows'],
  };
}

function calloutVariant(): JsonSchema {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      id: OPTIONAL_ID,
      type: enumOf('callout'),
      tone: { type: 'string', enum: [...ARTIFACT_CALLOUT_TONES] },
      text: TEXT_PROPERTY,
    },
    required: ['type', 'tone', 'text'],
  };
}

function dividerVariant(): JsonSchema {
  return {
    type: 'object',
    additionalProperties: false,
    properties: { id: OPTIONAL_ID, type: enumOf('divider') },
    required: ['type'],
  };
}

function entityReferenceVariant(): JsonSchema {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      id: OPTIONAL_ID,
      type: enumOf('entity_reference'),
      entityType: { type: 'string', enum: [...ARTIFACT_ENTITY_TYPES] },
      entityId: { type: 'string', description: 'The id of a real row of THIS project, as read from a list_* tool.' },
      label: { type: 'string', description: 'Optional display override; the live row label is used when absent.' },
      note: { type: 'string' },
    },
    required: ['type', 'entityType', 'entityId'],
  };
}

function sourceReferenceVariant(): JsonSchema {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      id: OPTIONAL_ID,
      type: enumOf('source_reference'),
      sourceType: { type: 'string', enum: [...ARTIFACT_SOURCE_TYPES] },
      sourceId: { type: 'string' },
      label: { type: 'string' },
      note: { type: 'string' },
    },
    required: ['type', 'sourceType', 'sourceId'],
  };
}

function visualEvidenceVariant(): JsonSchema {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      id: OPTIONAL_ID,
      type: enumOf('visual_evidence'),
      sourceType: { type: 'string', enum: ['source'], description: 'Only a Notebook image source is supported.' },
      sourceId: { type: 'string', description: 'A source id the context showed you as [image].' },
      caption: { type: 'string' },
      viewLabel: { type: 'string' },
    },
    required: ['type', 'sourceType', 'sourceId'],
    // No path, url or bytes: additionalProperties:false refuses a filesystem
    // path, an inline base64 blob or a URL, which the validator also refuses.
  };
}

/** Every canonical block family, one JSON-Schema variant each. */
export const ARTIFACT_BLOCK_VARIANTS: readonly JsonSchema[] = [
  headingVariant(),
  paragraphVariant(),
  listVariant('bullet_list'),
  listVariant('numbered_list'),
  checklistVariant(),
  tableVariant(),
  calloutVariant(),
  dividerVariant(),
  entityReferenceVariant(),
  sourceReferenceVariant(),
  visualEvidenceVariant(),
];

/** The `items` schema for the `blocks` array — a discriminated union of block families. */
export const ARTIFACT_BLOCK_ITEM_SCHEMA: JsonSchema = {
  oneOf: ARTIFACT_BLOCK_VARIANTS,
};

// ── Edit operations ──────────────────────────────────────────────────────────

/**
 * Every operation the app's patch vocabulary accepts (`editOps.ts` /
 * `REAL_OPS` in `modelInput.ts`). The parity test asserts these two agree so the
 * provider contract cannot drift from what `applyArtifactPatch` enforces.
 */
export const ARTIFACT_EDIT_OPS = [
  'set_title',
  'insert_blocks',
  'replace_block',
  'replace_section',
  'move_block',
  'delete_block',
  'update_table',
  'append_table_rows',
  'update_checklist_item',
  'update_list_item',
  'link_entity',
] as const;

/** A reusable `{blocks:[…]}` property, shared by insert/replace operations. */
const BLOCKS_PROPERTY: JsonSchema = {
  type: 'array',
  items: ARTIFACT_BLOCK_ITEM_SCHEMA,
};

/** `afterId`/`beforeId`/`sectionHeadingId` accept an id, an explicit null, or omission. */
const OPTIONAL_ANCHOR: JsonSchema = {
  type: ['string', 'null'],
  description: 'A real block id, or null/omitted.',
};

function opVariant(op: string, properties: Record<string, JsonSchema>, required: string[]): JsonSchema {
  return {
    type: 'object',
    additionalProperties: false,
    properties: { op: enumOf(op), ...properties },
    required: ['op', ...required],
  };
}

/**
 * The operation variants, in the canonical vocabulary order. `Object.keys` of the
 * record a caller builds from these is asserted against `REAL_OPS`.
 */
export const ARTIFACT_EDIT_OP_VARIANTS: readonly JsonSchema[] = [
  opVariant('set_title', { title: { type: 'string' } }, ['title']),
  opVariant(
    'insert_blocks',
    { afterId: OPTIONAL_ANCHOR, sectionHeadingId: { type: 'string' }, blocks: BLOCKS_PROPERTY },
    ['blocks'],
  ),
  opVariant('replace_block', { blockId: { type: 'string' }, block: { type: 'object' } }, ['blockId', 'block']),
  opVariant('replace_section', { headingId: { type: 'string' }, blocks: BLOCKS_PROPERTY }, ['headingId', 'blocks']),
  opVariant(
    'move_block',
    {
      blockId: { type: 'string' },
      beforeId: { type: 'string' },
      afterId: OPTIONAL_ANCHOR,
      sectionHeadingId: { type: 'string' },
    },
    ['blockId'],
  ),
  opVariant('delete_block', { blockId: { type: 'string' } }, ['blockId']),
  opVariant(
    'update_table',
    {
      blockId: { type: 'string' },
      columns: { type: 'array', items: { type: 'string' } },
      rows: { type: 'array', items: TABLE_ROW_SCHEMA },
    },
    ['blockId'],
  ),
  opVariant('append_table_rows', { blockId: { type: 'string' }, rows: { type: 'array', items: TABLE_ROW_SCHEMA } }, [
    'blockId',
    'rows',
  ]),
  opVariant(
    'update_checklist_item',
    {
      blockId: { type: 'string' },
      itemId: { type: 'string' },
      text: { type: 'string' },
      checked: { type: 'boolean' },
      owner: { type: 'string' },
      dueDate: { type: 'string' },
    },
    ['blockId', 'itemId'],
  ),
  opVariant(
    'update_list_item',
    { blockId: { type: 'string' }, itemId: { type: 'string' }, text: { type: 'string' } },
    ['blockId', 'itemId', 'text'],
  ),
  opVariant(
    'link_entity',
    {
      entityType: { type: 'string', enum: [...ARTIFACT_ENTITY_TYPES] },
      entityId: { type: 'string' },
      label: { type: 'string' },
      note: { type: 'string' },
      afterId: OPTIONAL_ANCHOR,
      sectionHeadingId: { type: 'string' },
    },
    ['entityType', 'entityId'],
  ),
];

/** The `items` schema for the `ops` array — a discriminated union of edit operations. */
export const ARTIFACT_OP_ITEM_SCHEMA: JsonSchema = {
  oneOf: ARTIFACT_EDIT_OP_VARIANTS,
};

/**
 * The `blocks` property object for `create_artifact`/`edit_artifact`. The
 * description is short because the schema now carries the contract; the block
 * NAMES are listed only so a model on a transport that ignores `oneOf` still sees
 * the vocabulary.
 */
export function artifactBlocksProperty(description: string): JsonSchema {
  return {
    type: 'array',
    description: `${description} Block types: ${ARTIFACT_BLOCK_TYPES.join(' | ')}.`,
    items: ARTIFACT_BLOCK_ITEM_SCHEMA,
  };
}

/** The `ops` property object for `edit_artifact`. */
export function artifactOpsProperty(description: string): JsonSchema {
  return {
    type: 'array',
    description: `${description} Operations: ${ARTIFACT_EDIT_OPS.join(' | ')}.`,
    items: ARTIFACT_OP_ITEM_SCHEMA,
  };
}

/** Serialized schema size — the cost/observability signal (Phase 13). */
export function artifactToolSchemaSizes(schemas: readonly { function: { name: string; parameters: unknown } }[]): {
  total: number;
  byTool: Record<string, number>;
} {
  const byTool: Record<string, number> = {};
  let total = 0;
  for (const s of schemas) {
    const size = JSON.stringify(s.function.parameters).length;
    byTool[s.function.name] = size;
    total += size;
  }
  return { total, byTool };
}
