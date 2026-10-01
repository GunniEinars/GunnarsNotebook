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
import {
  BULLET_LINE,
  documentEchoBlockList,
  INLINE_ID_MARKER,
  NUMBERED_LINE,
  plainText,
  readModelBlocks,
  readModelOps,
  REAL_OPS,
  wholeDocumentEchoToOps,
  type DocumentEchoResult,
} from './modelInput';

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
  /**
   * The deterministic decision trail, populated only when the caller passes
   * `diagnostics: true` (the release harness's opt-in artifact-edit capture).
   * Content-free — it names which reader/route ran and why it refused, never the
   * document text. See `artifacts/editDiagnostic.ts`.
   */
  diagnostics?: StructureDiagnostics;
}

/** How the whole-document-echo converter saw the payload. */
export interface EchoDiagnostics {
  considered: boolean;
  result: 'not_echo' | 'accepted' | 'refused';
  reason?: string;
  representation?: string;
  blockCount?: number;
  carriedIds?: number;
  derivedOps?: number;
}

export interface StructureDiagnostics {
  echo?: EchoDiagnostics;
  read?: { ok: boolean; code?: string; message?: string; opCount?: number };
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
  'visual_evidence',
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

/**
 * Did the walk run out of budget on this structure?
 *
 * `walkJson` stops at `MAX_WALK_NODES` and skips below `MAX_WALK_DEPTH`, which
 * is right for a bounded diagnostic and wrong for a GUARD: a comparison that
 * silently stopped early would let a repair change anything past the bound. The
 * content-preservation check asks this first and refuses when it is true.
 */
export function walkExceedsBounds(value: unknown, maxDepth = MAX_WALK_DEPTH): boolean {
  type Job = { node: unknown; depth: number };
  const stack: Job[] = [{ node: value, depth: 0 }];
  let seen = 0;
  while (stack.length > 0) {
    if (seen >= MAX_WALK_NODES) return true;
    const { node, depth } = stack.pop() as Job;
    seen += 1;
    if (node === null || node === undefined) continue;
    if (depth > maxDepth) return true;
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push({ node: node[i], depth: depth + 1 });
      continue;
    }
    if (typeof node === 'object') {
      const values = Object.values(node as Record<string, unknown>);
      for (let i = values.length - 1; i >= 0; i--) stack.push({ node: values[i], depth: depth + 1 });
    }
  }
  return false;
}

/**
 * A key name is a FIELD name, not a sentence.
 *
 * Telemetry records key names because "this model writes structures under these
 * keys" is the compatibility signal, and a field name is model vocabulary rather
 * than project content. A model can also key an object BY its content, though —
 * `{"1. Undirbúningur": [...]}` is a plausible way to write a plan — and that
 * key is a document heading. Only identifier-shaped names are recorded, so a
 * heading, a sentence or a person's name cannot ride into the log as a "key".
 */
const IDENTIFIER_KEY = /^[A-Za-z_$][A-Za-z0-9_$.-]{0,39}$/;

/** Key NAMES only — never values, never text. Bounded, identifier-shaped. */
export function shapeKeysOf(value: unknown, cap = 24): string[] {
  const keys = new Set<string>();
  walkJson(value, (node) => {
    if (keys.size >= cap || !node || typeof node !== 'object' || Array.isArray(node)) return;
    for (const key of Object.keys(node as Record<string, unknown>)) {
      if (!IDENTIFIER_KEY.test(key)) continue;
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
    // A hole the model left in its own array survives as far as the strict
    // validator, which is what refuses it; counting it must not throw first.
    if (!block || typeof block !== 'object') continue;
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
  /**
   * Populate `NormalizationOutcome.diagnostics` with the deterministic decision
   * trail. Opt-in: the common path pays nothing (no extra echo-list read, no
   * shape classification). Used by the release harness's artifact-edit capture.
   */
  diagnostics?: boolean;
}

/** Coarse shape label for the payload the whole-document-echo converter saw. */
function echoRepresentation(raw: unknown, list: unknown[]): string {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return 'wrapper';
  if (list.length > 0 && list.every((i) => typeof i === 'string')) return 'display_strings';
  if (
    list.length > 0 &&
    list.every(
      (i) =>
        i &&
        typeof i === 'object' &&
        !Array.isArray(i) &&
        typeof (i as any).blockId === 'string' &&
        typeof (i as any).id !== 'string'
    )
  ) {
    return 'block_id_content';
  }
  return 'block_list';
}

/** How many items in the echo block list carried a recoverable id. */
function carriedIdCount(list: unknown[]): number {
  let n = 0;
  for (const item of list) {
    if (typeof item === 'string') {
      if (/^\s*\[[^\]]+\]/.test(item)) n += 1;
    } else if (item && typeof item === 'object' && !Array.isArray(item)) {
      const o = item as Record<string, unknown>;
      if (typeof o.id === 'string' || typeof o.blockId === 'string') n += 1;
    }
  }
  return n;
}

function echoDiagnosticsFor(
  raw: unknown,
  echo: DocumentEchoResult | null,
  existing: ArtifactBlock[]
): EchoDiagnostics {
  const out: EchoDiagnostics = {
    considered: existing.length > 0,
    result: echo === null ? 'not_echo' : echo.ok ? 'accepted' : 'refused',
  };
  if (echo && !echo.ok) out.reason = echo.reason;
  if (echo && echo.ok) {
    out.derivedOps = echo.ops.reduce(
      (n, op) => n + (Array.isArray((op as any).blocks) ? (op as any).blocks.length : 0),
      0
    );
  }
  const list = documentEchoBlockList(raw);
  if (list) {
    out.blockCount = list.length;
    out.representation = echoRepresentation(raw, list);
    out.carriedIds = carriedIdCount(list);
  }
  return out;
}

export function normalizeArtifactPatch(
  raw: unknown,
  options: PatchNormalizeOptions = {}
): NormalizationOutcome<ArtifactEditOp[]> {
  const wantDiag = options.diagnostics === true;
  // 3.79.6 follow-up — a WHOLE-DOCUMENT payload (the model answered an append by
  // repeating the document instead of patching it). This is converted
  // deterministically, and ONLY when the app can prove every existing block is
  // preserved exactly, in order, and the only change is inserted new blocks;
  // otherwise it is refused here and never sent to repair (a repair cannot see
  // the document). Any payload that is not that shape falls through unchanged.
  const echo = wholeDocumentEchoToOps(raw, options.documentBlocks ?? [], options.knownRows ?? new Map());
  const diag: StructureDiagnostics | undefined = wantDiag
    ? { echo: echoDiagnosticsFor(raw, echo, options.documentBlocks ?? []) }
    : undefined;
  if (echo) {
    if (echo.ok) {
      const inserted = echo.ops.reduce(
        (n, op) => n + (Array.isArray((op as any).blocks) ? (op as any).blocks.length : 0),
        0
      );
      return {
        ok: true,
        candidates: echo.ops,
        rawItems: [],
        repairInput: null,
        classification: 'known_variant_normalized',
        issues: [],
        stats: {
          rawItems: echo.ops.length,
          blocks: inserted,
          idsAssigned: 0,
          shapesRead: 1,
          linksLifted: 0,
          shapeKeys: shapeKeysOf(raw),
        },
        ...(diag ? { diagnostics: diag } : {}),
      };
    }
    return {
      ok: false,
      candidates: null,
      rawItems: [],
      repairInput: null,
      classification: 'schema_validation_error',
      issues: [echo.reason],
      stats: { ...EMPTY_STATS, shapeKeys: shapeKeysOf(raw) },
      message: echo.reason,
      ...(diag ? { diagnostics: diag } : {}),
    };
  }

  const read = readModelOps(raw, options.knownRows ?? new Map(), options.documentBlocks ?? []);
  if (diag) {
    diag.read = {
      ok: read.ok,
      ...(read.ok ? { opCount: read.ops.length } : { code: read.code, message: read.message }),
    };
  }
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
      ...(diag ? { diagnostics: diag } : {}),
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
      ...(diag ? { diagnostics: diag } : {}),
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
    ...(diag ? { diagnostics: diag } : {}),
  };
}
// ── Content-preservation fingerprint ────────────────────────────────────────
//
// The guard the repair step cannot bypass: "reorganise structural wrappers" is
// allowed, "change what the document says" is not. Deliberately strict — a
// refused legitimate repair costs one turn; an accepted content change corrupts
// a document (and the review's D-26 is exactly that class of harm).
//
// 3.70.1 — the fingerprint is a SEQUENCE, not a sorted multiset.
//
// 3.70.0 sorted the tokens, so every RELATIONSHIP in the document was invisible
// to the guard. Proved through the real executor: a repair that swapped two
// table rows' responsibilities, one that moved a checklist tick to a different
// item, one that reversed a numbered procedure and one that filed a paragraph
// under the wrong chapter were ALL accepted and stored — the leaf strings were
// the same, so the sorted multiset was identical. Those are not representation
// differences; they are the document saying something else.
//
// Order is meaning here: a table row binds a person to a responsibility by
// position, a checklist tick belongs to the item it follows, a numbered
// procedure is a sequence, and a paragraph belongs to the heading above it. So
// the tokens are compared IN DOCUMENT ORDER, and the tolerance for honest
// re-wrapping is bought by canonicalising each token instead of by sorting:
// markdown emphasis, a heading's hashes, a list marker and an inline `[id:…]`
// marker are all things the READER removes, so the baseline — which is often
// the raw structure — is put through the same reduction as the reading it is
// compared against.

/**
 * Keys whose values are STRUCTURE or IDENTITY, never content. A repair may add,
 * move or rename these; it may not touch anything else.
 *
 * `id`-suffixed keys are covered by the suffix rule, with ONE exception:
 * `entityId` / `sourceId` name a canonical ROW, and which row a document points
 * at IS content — the label is resolved live from the register, so a re-pointed
 * link silently displays a different record. They are emitted as reference
 * tokens below. `op`/`action` name the operation. `checked`/`done`/`completed`
 * are SEMANTIC booleans and are deliberately not here — a checkbox state is
 * what the document says.
 */
const STRUCTURAL_KEYS = new Set([
  'id',
  'type',
  'level',
  'tone',
  'ordered',
  'entityType',
  'sourceType',
  'op',
  'operation',
  'action',
  // Addressing, not content: a JSON-Patch `path` names a block the way an id
  // does, and a repair that re-addresses a patch changes no text. Which blocks a
  // patch TOUCHES is guarded separately, by id provenance in `repair.ts` — this
  // fingerprint is about what a document says, not about what an edit selects.
  'path',
  'targetPath',
]);

/** The three `*Id`/hash keys that are content: they name a canonical row —
 * `entityId`/`sourceId` — or the exact bytes a visual source pointed at
 * (`contentSha256`, 3.79.0). A repair that re-points a link or re-hashes an
 * image reference changes what the document SAYS, and is refused. */
const REFERENCE_ID_KEYS = new Set(['entityId', 'sourceId', 'contentSha256']);

/** Booleans that carry meaning — included as content tokens. */
const SEMANTIC_BOOLEAN_KEYS = new Set(['checked', 'done', 'completed', 'selected', 'required']);

export function isStructuralKey(key: string): boolean {
  if (REFERENCE_ID_KEYS.has(key)) return false;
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
 * One string leaf reduced to the content tokens a READING of it would produce.
 *
 * The baseline of a repair is often the RAW model structure while the result is
 * always a reading of one, and reading is itself a transformation: a body string
 * becomes list items, `**bold**` loses its asterisks, `# Kafli` loses its hashes,
 * an inline `[id:…]` marker is lifted out of the prose. Comparing raw text to
 * read text without that reduction reports a content change on every honest
 * conversion — which is the other half of the guard being useless.
 *
 * A marker's id is emitted as a REFERENCE token where the marker sat, so the
 * lifted link on the other side lands in the same position.
 */
function contentTokensOf(raw: string): string[] {
  const markers = new RegExp(INLINE_ID_MARKER.source, 'gu');
  const out: string[] = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const ids: string[] = [];
    const line = rawLine.replace(markers, (_m, marked?: string, typed?: string, rounded?: string) => {
      const id = marked ?? typed ?? rounded;
      if (id) ids.push(id);
      return ' ';
    });
    let text = line.trim();
    const heading = text.match(/^#{1,6}\s+(.*)$/);
    if (heading) text = heading[1];
    const item = text.match(BULLET_LINE) ?? text.match(NUMBERED_LINE);
    if (item) text = item[1];
    text = canonicalizeToken(plainText(text));
    if (text) out.push(text);
    for (const id of ids) out.push(`ref:${id}`);
  }
  return out;
}

/**
 * The sequence of content tokens in a JSON-ish structure, in document order.
 *
 * Tolerates what a repair legitimately does — re-wrapping, re-typing, assigning
 * ids and levels, splitting a body string into blocks — and refuses what it must
 * not: dropped text, added text, substituted words, changed numbers, a moved
 * checkbox, a transposed table, a reordered procedure, a re-pointed link, and
 * content filed under a different heading.
 *
 * A semantic boolean contributes a token only when it is TRUE: the reader writes
 * `checked: false` onto every list item it builds, plain bullets included, so
 * counting the false ones would report a content change on every honest reading
 * of a body string. A tick that appears, disappears or moves still changes the
 * sequence.
 */
export function contentFingerprint(value: unknown): string[] {
  const tokens: string[] = [];
  walkJson(value, (node, key) => {
    if (node === null || node === undefined) return;
    if (typeof node === 'string') {
      if (key !== null && isStructuralKey(key)) return;
      if (key !== null && REFERENCE_ID_KEYS.has(key)) {
        const id = canonicalizeToken(node);
        if (id) tokens.push(`ref:${id}`);
        return;
      }
      tokens.push(...contentTokensOf(node));
      return;
    }
    if (typeof node === 'number') {
      if (key !== null && isStructuralKey(key)) return;
      if (!Number.isFinite(node)) return;
      tokens.push(String(node));
      return;
    }
    if (typeof node === 'boolean') {
      if (key !== null && SEMANTIC_BOOLEAN_KEYS.has(key) && node) tokens.push('[x]');
    }
  });
  return tokens;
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
  /** How many tokens differ, either direction (or positions, on a pure reorder). */
  changed: number;
  /** The walk hit its bound on one side, so the comparison could not be complete. */
  truncated?: boolean;
}

export function checkContentPreserved(before: unknown, after: unknown): PreservationVerdict {
  const a = contentFingerprint(before);
  const b = contentFingerprint(after);
  // A bounded walk that ran out of budget has compared a PREFIX of the two
  // structures, so anything past the bound would be free to change. Reporting
  // that as "preserved" makes the guard silently partial on exactly the largest
  // documents, so an incomplete comparison is a refusal — the direction every
  // other decision here leans.
  if (walkExceedsBounds(before) || walkExceedsBounds(after)) {
    return { preserved: false, beforeCount: a.length, afterCount: b.length, changed: 0, truncated: true };
  }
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
  if (changed === 0) {
    // Same tokens, different order: a relationship moved. Count the positions
    // that disagree, so the telemetry says something true about how big it was.
    for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) changed += 1;
  }
  return { preserved: false, beforeCount: a.length, afterCount: b.length, changed };
}
