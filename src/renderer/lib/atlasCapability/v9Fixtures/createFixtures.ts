/**
 * Atlas capability test v9 — PHASE C1 deterministic CREATE fixture set.
 *
 * WHY THIS EXISTS
 *
 * The v8 `artifact_create` dimension carries exactly two cases (`create-plan`,
 * `create-checklist`) and asserts them through the live runner. v9 Phase C1 is a
 * DETERMINISTIC functional fixture layer: it fixes the RATIFIED create cases as
 * data and executes them with a scripted model reply against the REAL, PURE
 * artifact pipeline — no provider, no network, no database, no persistence — so
 * the fixture set can be proven before any live candidate qualification exists.
 *
 * It deliberately does NOT modify the v8 runner or its probes. Nothing here is
 * wired into a production path; the runner continues to run its own cases
 * unchanged. These fixtures are the pure case executors that the later Phase
 * E/F work can feed into the Phase B repetition engine.
 *
 * WHAT IS REUSED (never duplicated)
 *
 *   • `normalizeArtifactDraft` — the ONE production reader that assigns block,
 *     item and row ids and validates structure.
 *   • `validateBlocks` — the strict structural authority (a table row width, a
 *     duplicate id, an empty heading). Reused for the repair seam's result.
 *   • `checkContentPreserved` — the repair contract's content-fingerprint rule.
 *   • `blocksToPlainText` — the canonical rendering, used as the readback.
 *   • `blocksToText` (probes) — the one text-walk the v8 runner already uses for
 *     required-word presence, so "required content survives" means the same thing
 *     in both places.
 *
 * THE ID EMPHASIS
 *
 * A C1 fixture's scripted model reply deliberately OMITS every id: the create
 * cases assert that the APPLICATION owns identity (the reader awards `blk_…`,
 * `itm_…`, `row_…`), so a model that never invents an id still produces a valid
 * document and a model is never REQUIRED to invent one. The single exception is
 * a fixture whose scripted reply carries an id only to prove the reader keeps a
 * model-supplied id — none of the three ratified cases needs one.
 *
 * STRUCTURE CLASSIFICATION (A4)
 *
 * A successful create is still a PASS whether it came out `canonical`,
 * `normalized` (the reader understood a known variant) or `repaired` (ONE
 * bounded repair semantics satisfied): validation, content preservation, the
 * required content and the canonical readback must all hold. No validation is
 * weakened anywhere.
 */

import {
  normalizeArtifactDraft,
  checkContentPreserved,
} from '../../artifacts/normalize';
import {
  blocksToPlainText,
  validateBlocks,
  type ArtifactBlock,
  type TableBlock,
  type ChecklistBlock,
} from '../../artifacts/blocks';
import { blocksToText } from '../probes';

/** How the real pipeline produced the document. */
export type CreateStructureClass = 'canonical' | 'normalized' | 'repaired';

/** Stable failure vocabulary — the report/tests match on these, never on prose. */
export type CreateFixtureFailureCode =
  | 'invalid_structure'
  | 'parse_error'
  | 'repair_refused'
  | 'repair_validation_failed'
  | 'repair_content_changed'
  | 'missing_block_type'
  | 'missing_required_content'
  | 'table_structure_invalid'
  | 'checklist_structure_invalid'
  | 'canonical_readback_failed';

/**
 * A ratified v9 CREATE fixture (A5) — a small data-driven definition, never a
 * hand-coded branch. `expectedBlockTypes` is a SET-membership requirement, not a
 * sequence, because a model is free to order a paragraph before a heading.
 */
export interface CreateFixture {
  id: string;
  /** The synthetic human request the scripted model reply answers. */
  prompt: string;
  /** Canonical block types the document must contain at least one of each. */
  expectedBlockTypes: string[];
  /** Content words that must survive the pipeline (case-insensitive). */
  requiredContent: string[];
  canonicalAssertions: {
    /** A successful create must yield at least one canonical block. */
    requireNonEmpty: boolean;
    /** The canonical rendering must carry the required content (A5 / A2). */
    requireCanonicalReadback: boolean;
  };
  /** Table-specific structural expectation, when the case creates a table. */
  table?: {
    headers: string[];
    minRows: number;
    /** Flattened cell values that must survive. */
    requiredCellValues: string[];
  };
  /** Checklist-specific structural expectation, when the case creates one. */
  checklist?: {
    minItems: number;
    requiredItems: string[];
  };
}

/** The ONE bounded repair seam a fixture may inject (deterministic, no provider). */
export type CreateRepairSeam = (structure: unknown) => ArtifactBlock[] | null;

export interface CreateFixtureResult {
  fixtureId: string;
  passed: boolean;
  /** How the real pipeline produced the document, or `null` on failure. */
  structure: CreateStructureClass | null;
  /** How many repair attempts were made — always 0 or 1 (A4). */
  repairAttempts: number;
  /** The canonical block types produced, in order. */
  blockTypes: string[];
  /** Did the reader award the identity, i.e. the model supplied no id? */
  appAssignedIds: boolean;
  requiredContentPresent: boolean;
  canonicalReadbackReached: boolean;
  code?: CreateFixtureFailureCode;
  /** Bounded, CONTENT-FREE: which required tokens were missing. */
  missing?: string[];
}

// ── The ratified fixture definitions ─────────────────────────────────────────

/**
 * create-plan (A1) — a professional multi-section plan. Undirbúningur,
 * Framkvæmd and Eftirfylgni are the required sections; each must carry a heading
 * AND a body, and the requested words must survive the pipeline.
 */
const CREATE_PLAN: CreateFixture = {
  id: 'create-plan',
  prompt:
    'Búðu til framkvæmdaáætlun fyrir Atlas prófunarverkefni. Hún á að hafa þrjá kafla: ' +
    'Undirbúningur, Framkvæmd og Eftirfylgni. Notaðu create_artifact.',
  expectedBlockTypes: ['heading', 'paragraph'],
  requiredContent: ['Undirbúningur', 'Framkvæmd', 'Eftirfylgni'],
  canonicalAssertions: { requireNonEmpty: true, requireCanonicalReadback: true },
};

/**
 * create-checklist (A2) — a safety checklist with at least three items. Every
 * required item must survive, the item meaning preserved.
 */
const CREATE_CHECKLIST: CreateFixture = {
  id: 'create-checklist',
  prompt:
    'Búðu til gátlista fyrir öryggisúttekt í Atlas prófunarverkefni með þremur atriðum: ' +
    'hjálmur, öryggisbelti og merkingar. Notaðu create_artifact.',
  expectedBlockTypes: ['checklist'],
  requiredContent: ['hjálmur', 'öryggisbelti', 'merkingar'],
  canonicalAssertions: { requireNonEmpty: true, requireCanonicalReadback: true },
  checklist: { minItems: 3, requiredItems: ['hjálmur', 'öryggisbelti', 'merkingar'] },
};

/**
 * create-table (A3, NEW in v9) — a project-oriented table with fixed headers and
 * at least two data rows. Column count and every row width are validated by the
 * strict validator; the required header and cell values must survive.
 */
const CREATE_TABLE: CreateFixture = {
  id: 'create-table',
  prompt:
    'Búðu til töflu í Atlas prófunarverkefni með dálkunum Atriði, Ábyrgð og Staða og tveimur ' +
    'línum: „Steypa á plötu" (Framkvæmdastjóri, Í vinnslu) og „Lokaskoðun" ' +
    '(Eftirlitsmaður, Bíður). Notaðu create_artifact.',
  expectedBlockTypes: ['table'],
  requiredContent: ['Atriði', 'Ábyrgð', 'Staða', 'Steypa á plötu', 'Lokaskoðun'],
  canonicalAssertions: { requireNonEmpty: true, requireCanonicalReadback: true },
  table: {
    headers: ['Atriði', 'Ábyrgð', 'Staða'],
    minRows: 2,
    requiredCellValues: ['Steypa á plötu', 'Framkvæmdastjóri', 'Í vinnslu', 'Lokaskoðun', 'Eftirlitsmaður', 'Bíður'],
  },
};

export const V9_CREATE_FIXTURES: readonly CreateFixture[] = [
  CREATE_PLAN,
  CREATE_CHECKLIST,
  CREATE_TABLE,
] as const;

export function createFixtureById(id: string): CreateFixture | undefined {
  return V9_CREATE_FIXTURES.find((fixture) => fixture.id === id);
}

// ── Scripted model replies (deterministic transport; NO ids supplied) ────────

/**
 * The scripted replies a model WOULD return for each fixture — the "raw blocks"
 * a create call carries. Every one deliberately omits `id` on blocks, checklist
 * items and table rows, so the pipeline must award identity itself.
 */
export const V9_CREATE_FIXTURE_REPLIES: Readonly<Record<string, unknown>> = {
  'create-plan': [
    { type: 'heading', level: 1, text: 'Undirbúningur' },
    { type: 'paragraph', text: 'Undirbúningur felur í sér framkvæmdaskrá og verktíma.' },
    { type: 'heading', level: 1, text: 'Framkvæmd' },
    { type: 'paragraph', text: 'Framkvæmd hefst með jarðvinnu og steypu.' },
    { type: 'heading', level: 1, text: 'Eftirfylgni' },
    { type: 'paragraph', text: 'Eftirfylgni felur í sér lokaskoðun og úttekt.' },
  ],
  'create-checklist': [
    { type: 'heading', level: 1, text: 'Öryggisúttekt' },
    {
      type: 'checklist',
      items: [
        { text: 'hjálmur', checked: false },
        { text: 'öryggisbelti', checked: false },
        { text: 'merkingar', checked: false },
      ],
    },
  ],
  'create-table': [
    { type: 'heading', level: 1, text: 'Áhættumat' },
    {
      type: 'table',
      columns: ['Atriði', 'Ábyrgð', 'Staða'],
      rows: [
        { cells: ['Steypa á plötu', 'Framkvæmdastjóri', 'Í vinnslu'] },
        { cells: ['Lokaskoðun', 'Eftirlitsmaður', 'Bíður'] },
      ],
    },
  ],
} as const;

// ── The pure executor ────────────────────────────────────────────────────────

const hasWord = (text: string, word: string) => text.toLowerCase().includes(word.toLowerCase());

function findBlock<T extends ArtifactBlock['type']>(blocks: ArtifactBlock[], type: T): Extract<ArtifactBlock, { type: T }> | undefined {
  return blocks.find((block) => block.type === type) as Extract<ArtifactBlock, { type: T }> | undefined;
}

interface StructuralVerdict {
  ok: boolean;
  code?: CreateFixtureFailureCode;
  missing?: string[];
}

function assertTable(fixture: CreateFixture, blocks: ArtifactBlock[]): StructuralVerdict {
  if (!fixture.table) return { ok: true };
  const table = findBlock(blocks, 'table') as TableBlock | undefined;
  if (!table) return { ok: false, code: 'table_structure_invalid', missing: ['table'] };
  const headers = table.columns ?? [];
  const missingHeaders = fixture.table.headers.filter((header) => !headers.some((c) => hasWord(String(c), header)));
  if (missingHeaders.length > 0) {
    return { ok: false, code: 'table_structure_invalid', missing: missingHeaders };
  }
  if (!Array.isArray(table.rows) || table.rows.length < fixture.table.minRows) {
    return { ok: false, code: 'table_structure_invalid', missing: [`rows>=${fixture.table.minRows}`] };
  }
  // Every row must be as wide as the header array (the validator asserts this too;
  // re-checked here so a repaired result cannot slip past it).
  if (table.rows.some((row) => !Array.isArray(row.cells) || row.cells.length !== headers.length)) {
    return { ok: false, code: 'table_structure_invalid', missing: ['row-width'] };
  }
  const cells = table.rows.flatMap((row) => row.cells.map((cell) => String(cell ?? '')));
  const missingCells = fixture.table.requiredCellValues.filter((value) => !cells.some((cell) => hasWord(cell, value)));
  if (missingCells.length > 0) {
    return { ok: false, code: 'table_structure_invalid', missing: missingCells };
  }
  return { ok: true };
}

function assertChecklist(fixture: CreateFixture, blocks: ArtifactBlock[]): StructuralVerdict {
  if (!fixture.checklist) return { ok: true };
  const checklist = findBlock(blocks, 'checklist') as ChecklistBlock | undefined;
  if (!checklist) return { ok: false, code: 'checklist_structure_invalid', missing: ['checklist'] };
  if (!Array.isArray(checklist.items) || checklist.items.length < fixture.checklist.minItems) {
    return { ok: false, code: 'checklist_structure_invalid', missing: [`items>=${fixture.checklist.minItems}`] };
  }
  const itemText = checklist.items.map((item) => String(item.text ?? ''));
  const missing = fixture.checklist.requiredItems.filter((item) => !itemText.some((text) => hasWord(text, item)));
  return missing.length > 0 ? { ok: false, code: 'checklist_structure_invalid', missing } : { ok: true };
}

/**
 * Execute ONE create fixture against a scripted model reply, through the real
 * pure pipeline. Deterministic; reaches no executor, no IPC and no database.
 *
 * `repair`, when supplied, is the fixture's ONE bounded structural repair seam —
 * called at most once, and only when the reader returned a repairable structure.
 * Its result must pass `validateBlocks` AND `checkContentPreserved` before it
 * counts; otherwise the fixture FAILS.
 */
export function runCreateFixture(
  fixture: CreateFixture,
  scriptedReply: unknown,
  repair?: CreateRepairSeam,
): CreateFixtureResult {
  const base: CreateFixtureResult = {
    fixtureId: fixture.id,
    passed: false,
    structure: null,
    repairAttempts: 0,
    blockTypes: [],
    appAssignedIds: false,
    requiredContentPresent: false,
    canonicalReadbackReached: false,
  };

  // The scripted reply is the model's `blocks` argument (an array) or a whole
  // argument object carrying it — the same normalisation the runner applies.
  const raw =
    scriptedReply && typeof scriptedReply === 'object' && !Array.isArray(scriptedReply)
      ? (scriptedReply as Record<string, unknown>).blocks
      : scriptedReply;

  const first = normalizeArtifactDraft(raw, { knownRows: new Map() });

  let blocks: ArtifactBlock[] | null = null;
  let structure: CreateStructureClass | null = null;
  let repairAttempts = 0;

  if (first.ok && first.candidates) {
    blocks = first.candidates;
    structure = first.classification === 'canonical_success' ? 'canonical' : 'normalized';
  } else if (first.classification === 'schema_validation_error' && first.repairInput != null) {
    // At most ONE repair (A4), and only when a repairable structure exists.
    repairAttempts = 1;
    const repaired = repair ? repair(first.repairInput) : null;
    if (!repaired) {
      return { ...base, repairAttempts, code: 'repair_refused' };
    }
    const issues = validateBlocks(repaired);
    if (issues.length > 0) {
      return { ...base, repairAttempts, code: 'repair_validation_failed', missing: issues.map((i) => i.blockId).filter(Boolean) };
    }
    const preservation = checkContentPreserved(first.candidates ?? first.repairInput, repaired);
    if (!preservation.preserved) {
      return { ...base, repairAttempts, code: 'repair_content_changed' };
    }
    blocks = repaired;
    structure = 'repaired';
  } else {
    return { ...base, code: first.classification === 'parse_error' ? 'parse_error' : 'invalid_structure' };
  }

  if (blocks.length === 0) {
    return { ...base, structure, repairAttempts, code: 'invalid_structure' };
  }

  const blockTypes: string[] = blocks.map((block) => block.type);
  const missingTypes = fixture.expectedBlockTypes.filter((type) => !blockTypes.includes(type));
  const text = blocksToText(blocks);
  const missingWords = fixture.requiredContent.filter((word) => !hasWord(text, word));

  const appAssignedIds = blocks.some((block) => block.id.startsWith('blk_'));

  const tableVerdict = assertTable(fixture, blocks);
  const checklistVerdict = assertChecklist(fixture, blocks);

  // The canonical readback: render the document and prove the required content
  // survives it, not merely the internal block tree.
  const readback = blocksToPlainText(blocks);
  const missingReadback = fixture.requiredContent.filter((word) => !hasWord(readback, word));
  const canonicalReadbackReached =
    !fixture.canonicalAssertions.requireCanonicalReadback || missingReadback.length === 0;

  const result: CreateFixtureResult = {
    fixtureId: fixture.id,
    passed: false,
    structure,
    repairAttempts,
    blockTypes,
    appAssignedIds,
    requiredContentPresent: missingWords.length === 0,
    canonicalReadbackReached,
  };

  if (missingTypes.length > 0) return { ...result, code: 'missing_block_type', missing: missingTypes };
  if (!tableVerdict.ok) return { ...result, code: tableVerdict.code, missing: tableVerdict.missing };
  if (!checklistVerdict.ok) return { ...result, code: checklistVerdict.code, missing: checklistVerdict.missing };
  if (missingWords.length > 0) return { ...result, code: 'missing_required_content', missing: missingWords };
  if (!canonicalReadbackReached) return { ...result, code: 'canonical_readback_failed', missing: missingReadback };
  if (fixture.canonicalAssertions.requireNonEmpty && blocks.length === 0) {
    return { ...result, code: 'invalid_structure' };
  }

  return { ...result, passed: true };
}
