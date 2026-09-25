/**
 * Phase 1 — canonical structure normalization.
 *
 * The review's limitation 11: every model writes structure its own way, and an
 * unread shape costs the user a turn. This module is the deterministic half of
 * the answer:
 *
 *   MODEL OUTPUT
 *     → tolerant READ (`modelInput.ts` — the 3.69.1 rules, moved verbatim)
 *     → normalizeArtifactDraft / normalizeArtifactPatch   ← this file
 *     → strict `validateBlocks` (still the final authority)
 *     → ONE optional structural repair (`repair.ts`) when the failure is
 *       structural, guarded by the content fingerprint below
 *     → apply.
 *
 * What this file guarantees, each with a test:
 *
 *   • **Pure** — no IPC, no store, no model, no clock-dependent content.
 *   • **Deterministic** — same input, same output.
 *   • **Idempotent** — feeding a successful output back in yields the same
 *     blocks and classifies as `canonical_success` (a reader that changed its
 *     own output would make every classification a lie).
 *   • **Structure-only** — the content fingerprint of input and output is equal
 *     on every successful outcome.
 *
 * It does NOT validate, persist, or decide authority. A shape the readers
 * cannot name comes back with `issues` for the strict validator, and the caller
 * decides whether one bounded repair is worth attempting.
 */

import { type ArtifactBlock, validateBlocks, type BlockValidationIssue } from './blocks';
import type { ArtifactEditOp } from './editOps';
import { readModelBlocks, readModelOps, REAL_OPS } from './modelInput';

/** Stable codes — telemetry and tests match on these, never on prose. */
export type StructureClassification =
  | 'parse_error'
  | 'known_variant_normalized'
  | 'canonical_success'
  | 'schema_validation_error';

export interface NormalizationOutcome<T> {
  ok: boolean;
  /** The best canonical reading the app could make, even when invalid. */
  candidates: T | null;
  /** What the reading came from — the fingerprint baseline. */
  rawItems: unknown[];
  /**
   * What a structural repair should be asked to convert, when there IS a
   * repairable structure. Set on a `schema_validation_error` whose payload is
   * valid JSON the readers could not fully name (an unexpected wrapper, an
   * unknown op) and which a converter can therefore reassemble. Deliberately
   * NOT set for a payload that is not JSON at all: prose is not a structure,
   * and the fingerprint could not prove a prose→blocks rewrite preserved it.
   */
  repairInput: unknown | null;
  classification: StructureClassification;
  issues: BlockValidationIssue[] | string[];
  /** Bounded, content-free counters — compatibility telemetry. */
  stats: NormalizationStats;
  message?: string;
}

export interface NormalizationStats {
  rawItems: number;
  blocks: number;
  /** Blocks that arrived without an id (the app assigned one). */
  idsAssigned: number;
  /** Blocks whose raw `type` was not already a canonical block type name. */
  shapesRead: number;
  /** Inline id markers lifted into links, or (0 when none). */
  linksLifted: number;
  /** Structural key NAMES seen on the raw items (bounded, no values). */
  shapeKeys: string[];
}

const EMPTY_STATS: NormalizationStats = {
  rawItems: 0,
  blocks: 0,
  idsAssigned: 0,
  shapesRead: 0,
  linksLifted: 0,
  shapeKeys: [],
};

const CANONICAL_BLOCK_TYPES = new Set([
  'heading',
  'paragraph',
  'bullet_list',
  'numbered_list',
  'checklist',
  'table',
  'callout',
  'divider',
  'entity_reference',
  'source_reference',
]);

/**
 * One bounded, ITERATIVE walk over an untrusted JSON structure.
 *
 * Iterative on purpose. `noSelfRecursiveHelpers` exists because a recursive
 * helper that lost its base case took a page down, and its allowlist is a
 * deliberate short list of graph traversals that earn recursion. A walker over
 * MODEL OUTPUT — the least trusted JSON in the app — has no business being on
 * that list: an explicit stack cannot blow the call stack, and the depth and
 * node caps make an oversized payload a no-op rather than a hang.
 *
 * Visits every node (values and containers), in document order.
 */
const MAX_WALK_DEPTH = 14;
const MAX_WALK_NODES = 20_000;

export function walkJson(
  value: unknown,
  visit: (node: unknown, key: string | null, depth: number) => void,
  maxDepth = MAX_WALK_DEPTH
): void {
  type Job = { node: unknown; key: string | null; depth: number };
  const stack: Job[] = [{ node: value, key: null, depth: 0 }];
  let seen = 0;
  while (stack.length > 0 && seen < MAX_WALK_NODES) {
    const job = stack.pop() as Job;
    seen += 1;
    const { node, key, depth } = job;
    if (node === null || node === undefined || depth > maxDepth) continue;
    visit(node, key, depth);
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push({ node: node[i], key, depth: depth + 1 });
      continue;
    }
    if (typeof node === 'object') {
      const entries = Object.entries(node as Record<string, unknown>);
      for (let i = entries.length - 1; i >= 0; i--) {
        stack.push({ node: entries[i][1], key: entries[i][0], depth: depth + 1 });
      }
    }
  }
}

/** Key NAMES only — never values, never text. Bounded. */
export function shapeKeysOf(value: unknown, cap = 24): string[] {
  const keys = new Set<string>();
  walkJson(value, (node) => {
    if (keys.size >= cap || !node || typeof node !== 'object' || Array.isArray(node)) return;
    for (const key of Object.keys(node as Record<string, unknown>)) {
      keys.add(key);
      if (keys.size >= cap) return;
    }
  });
  return [...keys].sort();
}

function collectRawIds(value: unknown, out: Set<string>): void {
  walkJson(value, (node, key) => {
    if (key === 'id' && typeof node === 'string') out.add(node);
  });
}

function countInlineMarkers(value: unknown): number {
  let count = 0;
  walkJson(value, (node) => {
    if (typeof node !== 'string') return;
    const m = node.match(/(?:\[(?:id|[a-z_]{2,24}):\s*[^\]\s]+\]|\((?:id|ID|[a-z_]{2,24}):\s*[0-9a-f]{8}-[0-9a-f-]{4,}\))/g);
    if (m) count += m.length;
  });
  return count;
}

function statsFor(rawItems: unknown[], candidates: ArtifactBlock[], linksLifted: number): NormalizationStats {
  const rawIds = new Set<string>();
  collectRawIds(rawItems, rawIds);
  let idsAssigned = 0;
  for (const block of candidates) {
    if (!rawIds.has(block.id)) idsAssigned += 1;
  }
  let shapesRead = 0;
  for (const item of rawItems) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      shapesRead += 1;
      continue;
    }
    const rawType = typeof (item as any).type === 'string' ? String((item as any).type).trim().toLowerCase() : '';
    if (!CANONICAL_BLOCK_TYPES.has(rawType)) shapesRead += 1;
  }
  return {
    rawItems: rawItems.length,
    blocks: candidates.length,
    idsAssigned,
    shapesRead,
    linksLifted,
    shapeKeys: shapeKeysOf(rawItems),
  };
}

/**
 * Did deterministic normalization actually do anything?
 *
 * `canonical_success` means the model wrote the canonical schema; anything else
 * that read successfully is a known variant. The distinction is diagnostic, not
 * behavioural — both are applied — but it is what makes compatibility telemetry
 * ("this model writes ids / untyped blocks / markers") possible without storing
 * a single character of content.
 */
function classifyReadSuccess(stats: NormalizationStats): StructureClassification {
  return stats.idsAssigned === 0 && stats.shapesRead === 0 ? 'canonical_success' : 'known_variant_normalized';
}

export interface DraftNormalizeOptions {
  /** Rows the turn showed the model: what an inline `[id:…]` may become. */
  knownRows?: Map<string, string>;
}

/** Read + classify a model-written document. Validation is the caller's next step. */
export function normalizeArtifactDraft(
  raw: unknown,
  options: DraftNormalizeOptions = {}
): NormalizationOutcome<ArtifactBlock[]> {
  const read = readModelBlocks(raw, options.knownRows ?? new Map());
  if (!read.ok) {
    // A payload that is valid JSON but not a blocks array is a STRUCTURE the
    // app could not name — repairable. A payload that is not JSON at all is not.
    const repairable = read.code === 'not_array';
    return {
      ok: false,
      candidates: null,
      rawItems: [],
      repairInput: repairable ? (raw as unknown) : null,
      classification: repairable ? 'schema_validation_error' : 'parse_error',
      issues: [read.message],
      stats: { ...EMPTY_STATS, shapeKeys: shapeKeysOf(raw) },
      message: read.message,
    };
  }
  const linksLifted = countInlineMarkers(read.rawItems);
  const stats = statsFor(read.rawItems, read.candidates, linksLifted);
  const issues = validateBlocks(read.candidates);
  if (issues.length > 0) {
    return {
      ok: false,
      candidates: read.candidates,
      rawItems: read.rawItems,
      repairInput: read.candidates,
      classification: 'schema_validation_error',
      issues,
      stats,
      message: `${issues[0].message}${issues.length > 1 ? ` (and ${issues.length - 1} more)` : ''}.`,
    };
  }
  return {
    ok: true,
    candidates: read.candidates,
    rawItems: read.rawItems,
    repairInput: null,
    classification: classifyReadSuccess(stats),
    issues: [],
    stats,
  };
}

/**
 * Patch stats: the units are OPERATIONS, and "was this a variant?" is decided by
 * whether the op names were already canonical — an op object has no `type`, so
 * the draft's shape heuristic would call every patch a variant.
 */
function patchStatsFor(rawItems: unknown[], opCount: number, linksLifted: number): NormalizationStats {
  let shapesRead = 0;
  for (const item of rawItems) {
    const name = item && typeof item === 'object' ? String((item as any).op ?? '') : '';
    if (!REAL_OPS.has(name)) shapesRead += 1;
  }
  return {
    rawItems: rawItems.length,
    blocks: opCount,
    idsAssigned: 0,
    shapesRead,
    linksLifted,
    shapeKeys: shapeKeysOf(rawItems),
  };
}

export interface PatchNormalizeOptions {
  knownRows?: Map<string, string>;
  /** The document the patch lands on — anchors and replacement types need it. */
  documentBlocks?: ArtifactBlock[];
}

export function normalizeArtifactPatch(
  raw: unknown,
  options: PatchNormalizeOptions = {}
): NormalizationOutcome<ArtifactEditOp[]> {
  const read = readModelOps(raw, options.knownRows ?? new Map(), options.documentBlocks ?? []);
  if (!read.ok) {
    // A malformed OPERATION is a structural failure the repair path can convert
    // (the raw ops are the repair's input and the fingerprint's baseline). A
    // payload that is not JSON, or carries no operations at all, is not.
    const repairable = read.code === 'malformed_op';
    return {
      ok: false,
      candidates: null,
      rawItems: [],
      repairInput: repairable ? (raw as unknown) : null,
      classification: repairable ? 'schema_validation_error' : 'parse_error',
      issues: [read.message],
      stats: { ...EMPTY_STATS, shapeKeys: shapeKeysOf(raw) },
      message: read.message,
    };
  }
  // An op patch has no schema of its own beyond what `applyArtifactPatch`
  // enforces at apply time (ids, anchors, table widths), and that stays the
  // final authority. What normalization checks is what it can know: that the
  // reading produced operations, and that every operation names a real one —
  // an op name nothing recognises is a REPRESENTATION of another op, which is
  // exactly what one bounded conversion may fix (`applyArtifactPatch` would
  // refuse it with "Unknown operation", which cost the live turns D-29 and
  // D-35).
  const stats = patchStatsFor(read.rawItems, read.ops.length, 0);
  const issues: string[] = [];
  if (read.ops.length === 0) issues.push('The edit carried no usable operations.');
  const unknownOp = read.ops.find((op) => !REAL_OPS.has(String((op as any)?.op ?? '')));
  if (unknownOp) issues.push(`Unknown operation "${String((unknownOp as any)?.op)}".`);
  if (issues.length > 0) {
    return {
      ok: false,
      candidates: read.ops,
      rawItems: read.rawItems,
      repairInput: read.rawItems,
      classification: 'schema_validation_error',
      issues,
      stats,
      message: `${issues[0]} Nothing was changed.`,
    };
  }
  return {
    ok: true,
    candidates: read.ops,
    rawItems: read.rawItems,
    repairInput: null,
    classification: classifyReadSuccess(stats),
    issues: [],
    stats,
  };
}

// ── Content-preservation fingerprint ────────────────────────────────────────
//
// The guard the repair step cannot bypass: "reorganise structural wrappers" is
// allowed, "change what the document says" is not. Deliberately strict — a
// refused legitimate repair costs one turn; an accepted content change corrupts
// a document (and the review's D-26 is exactly that class of harm).

/**
 * Keys whose values are STRUCTURE or IDENTITY, never content. A repair may add,
 * move or rename these; it may not touch anything else.
 *
 * `id`-suffixed keys are covered by the suffix rule. `op`/`action` name the
 * operation. `checked`/`done`/`completed` are SEMANTIC booleans and are
 * deliberately NOT here — flipping a checkbox changes what the document says.
 */
const STRUCTURAL_KEYS = new Set([
  'id',
  'type',
  'level',
  'tone',
  'ordered',
  'entityType',
  'entityId',
  'sourceType',
  'sourceId',
  'op',
  'operation',
  'action',
  // Addressing, not content: a JSON-Patch `path` names a block the way an id
  // does, and a repair that re-addresses a patch changes no text.
  'path',
  'targetPath',
]);

/** Booleans that carry meaning — included as content tokens. */
const SEMANTIC_BOOLEAN_KEYS = new Set(['checked', 'done', 'completed', 'selected', 'required']);

export function isStructuralKey(key: string): boolean {
  if (STRUCTURAL_KEYS.has(key)) return true;
  // columnId / itemId / blockId / targetId / headingId … — identity by its own name.
  if (/Id$/.test(key) && key.length > 2) return true;
  return false;
}

/** trim + collapse whitespace runs (including newlines) to one space. */
export function canonicalizeToken(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/**
 * The multiset of content tokens in any JSON-ish structure, sorted.
 *
 * Tolerates what a repair legitimately does — re-wrapping, re-segmenting when
 * the token set is unchanged, adding ids/levels/types — and refuses what it must
 * not: dropped text, added text, substituted words, changed numbers, flipped
 * booleans. Multiset equality means counts matter.
 */
export function contentFingerprint(value: unknown): string[] {
  const tokens: string[] = [];
  walkJson(value, (node, key) => {
    if (node === null || node === undefined) return;
    if (typeof node === 'string') {
      if (key !== null && isStructuralKey(key)) return;
      const token = canonicalizeToken(node);
      if (token) tokens.push(token);
      return;
    }
    if (typeof node === 'number') {
      if (key !== null && isStructuralKey(key)) return;
      if (!Number.isFinite(node)) return;
      tokens.push(String(node));
      return;
    }
    if (typeof node === 'boolean') {
      if (key !== null && SEMANTIC_BOOLEAN_KEYS.has(key)) tokens.push(node ? 'true' : 'false');
    }
  });
  return tokens.sort();
}

export function fingerprintsEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * The repair contract, in one call: was the repaired structure content-equal to
 * the structure it was asked to convert? Returns the diff size for telemetry
 * (counts only — never the tokens themselves, which are document text).
 */
export interface PreservationVerdict {
  preserved: boolean;
  beforeCount: number;
  afterCount: number;
  /** How many tokens differ, either direction. */
  changed: number;
}

export function checkContentPreserved(before: unknown, after: unknown): PreservationVerdict {
  const a = contentFingerprint(before);
  const b = contentFingerprint(after);
  if (fingerprintsEqual(a, b)) {
    return { preserved: true, beforeCount: a.length, afterCount: b.length, changed: 0 };
  }
  // Multiset difference (bounded to counts — the tokens stay out of telemetry).
  const counts = new Map<string, number>();
  for (const token of a) counts.set(token, (counts.get(token) ?? 0) + 1);
  let changed = 0;
  for (const token of b) {
    const n = counts.get(token) ?? 0;
    if (n > 0) counts.set(token, n - 1);
    else changed += 1;
  }
  for (const n of counts.values()) changed += n;
  return { preserved: false, beforeCount: a.length, afterCount: b.length, changed };
}
