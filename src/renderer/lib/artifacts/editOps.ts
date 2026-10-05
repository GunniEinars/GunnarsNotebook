/**
 * Structured, app-owned edits to an artifact.
 *
 * The failure mode this module exists to prevent: a model asked to "add a
 * responsibility column" regenerates the whole eight-page document, and a bad
 * regeneration is unrecoverable prose. Here the model speaks a bounded patch
 * vocabulary — insert, replace, move, delete, link — every operation names
 * blocks by their stable ids, and the APPLICATION applies, validates and reads
 * back the result.
 *
 * Three rules are enforced here rather than trusted to the caller:
 *
 *   • **Reject, never repair.** A missing id, a stale revision, a malformed
 *     table, a duplicate id — refused with a reason, because a silently
 *     "repaired" patch is a document nobody asked for. Same contract as
 *     `targetResolution`: change nothing and say so.
 *   • **One operation, one intent.** `replace_section` replaces exactly the
 *     heading's own section (heading + its blocks). `move_block` is bounded to
 *     content blocks, so a heading is moved WITH its section by the app rather
 *     than leaving orphaned content behind.
 *   • **The patch is data.** No operation carries raw HTML or a whole-document
 *     string; a replacement is a block list that `validateBlocks` vets.
 *
 * Pure: no IPC, no store, no model.
 */

import {
  type ArtifactBlock,
  type ArtifactDocument,
  type ChecklistBlock,
  type EntityType,
  type HeadingBlock,
  type TableBlock,
  isEntityType,
  newBlockId,
  sectionSpan,
  validateBlocks,
} from './blocks';

/** A model-supplied row as cells, or null when it is not a row at all. */
function rowCells(row: unknown): string[] | null {
  if (Array.isArray(row)) return row.map((c) => String(c ?? ''));
  const cells = (row as any)?.cells;
  if (!Array.isArray(cells)) return null;
  return cells.map((c: unknown) => String(c ?? ''));
}

export type ArtifactEditOp =
  | { op: 'set_title'; title: string }
  | { op: 'insert_blocks'; afterId?: string | null; sectionHeadingId?: string; blocks: ArtifactBlock[] }
  | { op: 'replace_block'; blockId: string; block: ArtifactBlock }
  | { op: 'replace_section'; headingId: string; blocks: ArtifactBlock[] }
  | { op: 'move_block'; blockId: string; afterId?: string | null; beforeId?: string; sectionHeadingId?: string }
  | { op: 'delete_block'; blockId: string }
  | { op: 'update_table'; blockId: string; columns?: string[]; rows?: TableBlock['rows'] }
  | { op: 'append_table_rows'; blockId: string; rows: Array<{ cells: string[] }> }
  | { op: 'update_checklist_item'; blockId: string; itemId: string; text?: string; checked?: boolean; owner?: string; dueDate?: string }
  | { op: 'update_list_item'; blockId: string; itemId: string; text: string }
  | { op: 'link_entity'; entityType: EntityType; entityId: string; label?: string; note?: string; afterId?: string | null; sectionHeadingId?: string };

export interface ArtifactPatch {
  ops: ArtifactEditOp[];
  /** What the model says it did — stored as the revision's change summary. */
  summary?: string;
}

export interface ApplySuccess {
  ok: true;
  blocks: ArtifactBlock[];
  title: string;
  /** Block ids the patch touched, in document order. */
  changedBlockIds: string[];
  /** A deterministic, human-readable summary ("Added 1 table to Demolition"). */
  changeSummary: string;
}

export interface ApplyFailure {
  ok: false;
  /** Which op refused, 1-based. */
  opIndex: number;
  /** The application's own sentence. Ends with the wasApplied() contract. */
  error: string;
}

export type ApplyResult = ApplySuccess | ApplyFailure;

const NOTHING_CHANGED = 'Nothing was changed.';

function refuse(opIndex: number, reason: string): ApplyFailure {
  return {
    ok: false,
    opIndex,
    error: `${reason} ${NOTHING_CHANGED}`,
  };
}

/**
 * Apply a patch to a block list.
 *
 * Refuses the WHOLE patch on any invalid operation — a partially applied patch
 * is a document in a state nobody designed, which is worse than no change. The
 * caller (executor) can retry with a corrected patch.
 */
export function applyArtifactPatch(
  document: ArtifactDocument,
  patch: ArtifactPatch
): ApplyResult {
  // Model output is data of unknown shape. Whatever it does, the result is a
  // whole-patch refusal — never an exception escaping half-way through.
  try {
    return applyArtifactPatchUnchecked(document, patch);
  } catch (error) {
    return refuse(0, `The edit could not be applied (${error instanceof Error ? error.message : String(error)}).`);
  }
}

function applyArtifactPatchUnchecked(document: ArtifactDocument, patch: ArtifactPatch): ApplyResult {
  if (!patch || !Array.isArray(patch.ops) || patch.ops.length === 0) {
    return refuse(0, 'The edit contained no operations.');
  }

  const blocks = document.blocks.map((b) => cloneBlock(b));
  let title = document.title;
  const changed = new Set<string>();
  const summaryParts: string[] = [];

  const indexOf = (id: string) => blocks.findIndex((b) => b.id === id);

  // The deterministic boundary never receives an undefined/null/empty id. The
  // readers resolve names to ids before this point; this is the last guard, so a
  // malformed patch is refused about the REQUEST (`did not name a block`), never
  // with `No block with id "undefined" exists.`
  const named = (id: unknown): id is string =>
    typeof id === 'string' && id.trim().length > 0 && id !== 'undefined' && id !== 'null';

  // ── Insertion anchors CHAIN within one patch ────────────────────────────────
  //
  // A multi-section append arrives as several `insert_blocks` ops that all name
  // the SAME `afterId` (the model anchors every new section to the last existing
  // block). Applied against one snapshot, each "insert immediately after the
  // anchor" lands directly after that same block, so the stored order is the
  // REVERSE of the proposed order (the append-order defect). The application owns
  // order: a second insert on an anchor lands after the first insert's LAST block,
  // so proposal order is preserved exactly. `start` handles an explicit
  // `afterId: null`; a `sectionHeadingId` insert needs no cursor because its span
  // is recomputed against the live list, which already moves with each insert.
  const anchorTail = new Map<string, string>();
  /** The index AFTER the last block inserted at this anchor, `-1` when the
   *  anchor went stale, or `null` when the anchor has not been used yet. */
  const chainAt = (key: string | null): number | null => {
    if (!key) return null;
    const tail = anchorTail.get(key);
    if (!tail) return null;
    const at = indexOf(tail);
    return at === -1 ? -1 : at + 1;
  };
  const recordAnchor = (key: string | null, inserted: ArtifactBlock[]) => {
    if (key && inserted.length > 0) anchorTail.set(key, inserted[inserted.length - 1].id);
  };
  const describeBlock = (block: ArtifactBlock): string => {
    switch (block.type) {
      case 'heading': return `heading "${block.text}"`;
      case 'table': return `table (${block.columns.length} columns)`;
      case 'checklist': return `checklist (${block.items.length} items)`;
      case 'bullet_list':
      case 'numbered_list': return `list (${block.items.length} items)`;
      case 'paragraph': return 'paragraph';
      case 'callout': return 'callout';
      case 'divider': return 'divider';
      case 'entity_reference': return `link to ${block.entityType}`;
      case 'source_reference': return 'source reference';
      case 'visual_evidence': return 'visual evidence (image)';
    }
  };

  for (let i = 0; i < patch.ops.length; i++) {
    const opIndex = i + 1;
    const op = patch.ops[i];

    switch (op.op) {
      case 'set_title': {
        const next = String(op.title ?? '').trim();
        if (!next) return refuse(opIndex, 'The new title was empty.');
        title = next;
        summaryParts.push(`Retitled to "${next}"`);
        break;
      }

      case 'insert_blocks': {
        if (!Array.isArray(op.blocks) || op.blocks.length === 0) {
          return refuse(opIndex, 'insert_blocks carried no blocks.');
        }
        const issues = validateBlocks(op.blocks);
        if (issues.length > 0) {
          return refuse(opIndex, `The inserted blocks are invalid: ${issues[0].message}.`);
        }
        if (op.blocks.some((b) => indexOf(b.id) !== -1)) {
          return refuse(opIndex, 'An inserted block reuses an id that already exists.');
        }

        const anchorKey = op.sectionHeadingId
          ? null
          : op.afterId
            ? `after:${op.afterId}`
            : 'start';
        let at: number;
        if (op.sectionHeadingId) {
          // The END of the section as the reader sees it — after its
          // subsections, not before the first one.
          const span = sectionSpan(blocks, op.sectionHeadingId);
          if (!span) return refuse(opIndex, `No section with heading id "${op.sectionHeadingId}" exists.`);
          at = span[1];
        } else if (op.afterId) {
          const chained = chainAt(anchorKey);
          if (chained === -1) return refuse(opIndex, `No block with id "${op.afterId}" exists.`);
          if (chained !== null) at = chained;
          else {
            const after = indexOf(op.afterId);
            if (after === -1) return refuse(opIndex, `No block with id "${op.afterId}" exists.`);
            at = after + 1;
          }
        } else {
          const chained = chainAt('start');
          at = chained === null || chained === -1 ? 0 : chained;
        }
        const inserted = op.blocks.map(cloneBlock);
        blocks.splice(at, 0, ...inserted);
        op.blocks.forEach((b) => changed.add(b.id));
        recordAnchor(anchorKey, inserted);
        summaryParts.push(`Added ${op.blocks.length} block(s) (${describeBlock(op.blocks[0])}${op.blocks.length > 1 ? ', …' : ''})`);
        break;
      }

      case 'replace_block': {
        if (!named(op.blockId)) return refuse(opIndex, 'replace_block did not name a block to replace.');
        if (!op.block || op.block.id !== op.blockId) {
          return refuse(opIndex, 'replace_block must carry the block with the same id it replaces.');
        }
        const at = indexOf(op.blockId);
        if (at === -1) return refuse(opIndex, `No block with id "${op.blockId}" exists.`);
        const issues = validateBlocks([op.block]);
        if (issues.length > 0) {
          return refuse(opIndex, `The replacement block is invalid: ${issues[0].message}.`);
        }
        blocks[at] = cloneBlock(op.block);
        changed.add(op.blockId);
        summaryParts.push(`Replaced ${describeBlock(op.block)}`);
        break;
      }

      case 'replace_section': {
        if (!named(op.headingId)) return refuse(opIndex, 'replace_section did not name a section heading.');
        const span = sectionSpan(blocks, op.headingId);
        if (!span) return refuse(opIndex, `No section with heading id "${op.headingId}" exists.`);
        if (!Array.isArray(op.blocks) || op.blocks.length === 0) {
          return refuse(opIndex, 'replace_section carried no blocks.');
        }
        const issues = validateBlocks(op.blocks);
        if (issues.length > 0) {
          return refuse(opIndex, `The replacement section is invalid: ${issues[0].message}.`);
        }
        const original = blocks[span[0]] as HeadingBlock;
        // The replacement must keep the section's own heading identity, or a
        // later targeted edit against it can no longer find the section. Built
        // as a NEW list — the caller's patch is data, and mutating it changed
        // what a stored preview would re-apply.
        const replacement = op.blocks.some((b) => b.id === op.headingId)
          ? op.blocks
          : [{ ...original }, ...op.blocks];
        blocks.splice(span[0], span[1] - span[0], ...replacement.map(cloneBlock));
        replacement.forEach((b) => changed.add(b.id));
        summaryParts.push(`Replaced section "${original.text}" (${replacement.length} blocks)`);
        break;
      }

      case 'move_block': {
        if (!named(op.blockId)) return refuse(opIndex, 'move_block did not name a block to move.');
        const at = indexOf(op.blockId);
        if (at === -1) return refuse(opIndex, `No block with id "${op.blockId}" exists.`);

        // A heading carries its WHOLE section — subsections included. Moving
        // the heading alone (or only its flat span) left content orphaned under
        // whatever preceded it. The span is computed BEFORE the splice.
        const span: [number, number] =
          blocks[at].type === 'heading' ? (sectionSpan(blocks, op.blockId) ?? [at, at + 1]) : [at, at + 1];
        const movingGroup = blocks.slice(span[0], span[1]);
        const movingIds = new Set(movingGroup.map((b) => b.id));
        const destinationId = op.sectionHeadingId ?? op.beforeId ?? op.afterId ?? null;
        if (destinationId && movingIds.has(destinationId)) {
          return refuse(opIndex, 'A section cannot be moved inside itself.');
        }
        blocks.splice(span[0], span[1] - span[0]);

        let insertAt: number;
        if (op.sectionHeadingId) {
          const target = sectionSpan(blocks, op.sectionHeadingId);
          if (!target) return refuse(opIndex, `No section with heading id "${op.sectionHeadingId}" exists.`);
          insertAt = target[1];
        } else if (op.beforeId) {
          const before = indexOf(op.beforeId);
          if (before === -1) return refuse(opIndex, `No block with id "${op.beforeId}" exists.`);
          insertAt = before;
        } else if (op.afterId) {
          // Repeated moves to the same anchor chain for the same reason an
          // append does: two moves "after X" would otherwise stack in reverse.
          const chained = chainAt(`move:${op.afterId}`);
          if (chained === -1) return refuse(opIndex, `No block with id "${op.afterId}" exists.`);
          if (chained !== null) insertAt = chained;
          else {
            const after = indexOf(op.afterId);
            if (after === -1) return refuse(opIndex, `No block with id "${op.afterId}" exists.`);
            // Immediately after that block: `afterId: <heading>` is how "first in
            // that section" is said. The end of a section is `sectionHeadingId`.
            insertAt = after + 1;
          }
        } else {
          return refuse(opIndex, 'move_block needs a destination (beforeId, afterId or sectionHeadingId).');
        }
        blocks.splice(insertAt, 0, ...movingGroup);
        if (op.afterId) recordAnchor(`move:${op.afterId}`, movingGroup);
        movingGroup.forEach((b) => changed.add(b.id));
        const moving = movingGroup[0];
        summaryParts.push(
          moving.type === 'heading'
            ? `Moved section "${moving.text}" (${movingGroup.length} blocks)`
            : `Moved ${describeBlock(moving)}`
        );
        break;
      }

      case 'delete_block': {
        if (!named(op.blockId)) return refuse(opIndex, 'delete_block did not name a block to remove.');
        const at = indexOf(op.blockId);
        if (at === -1) return refuse(opIndex, `No block with id "${op.blockId}" exists.`);
        const [removed] = blocks.splice(at, 1);
        changed.add(op.blockId);
        summaryParts.push(`Removed ${describeBlock(removed)}`);
        break;
      }

      case 'update_table': {
        if (!named(op.blockId)) return refuse(opIndex, 'update_table did not name a table.');
        const at = indexOf(op.blockId);
        if (at === -1) return refuse(opIndex, `No table with id "${op.blockId}" exists.`);
        const existing = blocks[at];
        if (existing.type !== 'table') return refuse(opIndex, `Block "${op.blockId}" is not a table.`);
        if (op.columns !== undefined && !Array.isArray(op.columns)) {
          return refuse(opIndex, 'update_table columns must be a list of column names.');
        }
        let nextRows = existing.rows;
        if (op.rows !== undefined) {
          if (!Array.isArray(op.rows)) return refuse(opIndex, 'update_table rows must be a list of rows.');
          const parsed = op.rows.map((r: any) => ({ id: typeof r?.id === 'string' && r.id ? r.id : newBlockId('row'), cells: rowCells(r) }));
          if (parsed.some((r) => r.cells === null)) {
            return refuse(opIndex, 'Every row in update_table must be a list of cells or {cells: [...]}.');
          }
          nextRows = parsed.map((r) => ({ id: r.id, cells: r.cells as string[] }));
        }
        const next: TableBlock = {
          ...existing,
          columns: op.columns ? op.columns.map((c) => String(c ?? '')) : existing.columns,
          rows: nextRows,
        };
        const issues = validateBlocks([next]);
        if (issues.length > 0) return refuse(opIndex, `The updated table is invalid: ${issues[0].message}.`);
        blocks[at] = next;
        changed.add(op.blockId);
        summaryParts.push('Updated a table');
        break;
      }

      case 'append_table_rows': {
        if (!named(op.blockId)) return refuse(opIndex, 'append_table_rows did not name a table.');
        const at = indexOf(op.blockId);
        if (at === -1) return refuse(opIndex, `No table with id "${op.blockId}" exists.`);
        const existing = blocks[at];
        if (existing.type !== 'table') return refuse(opIndex, `Block "${op.blockId}" is not a table.`);
        if (!Array.isArray(op.rows) || op.rows.length === 0) {
          return refuse(opIndex, 'append_table_rows carried no rows.');
        }
        const parsedRows = op.rows.map((r: unknown) => rowCells(r));
        if (parsedRows.some((cells) => cells === null)) {
          // 3.69.0 spread `r.cells` unguarded, so a row sent as a bare array (the
          // commonest model shape) threw a TypeError out of the whole edit.
          return refuse(opIndex, 'Every appended row must be a list of cells or {cells: [...]}.');
        }
        const rows = parsedRows.map((cells) => ({ id: newBlockId('row'), cells: cells as string[] }));
        const widened = rows.some((r) => r.cells.length !== existing.columns.length);
        if (widened) {
          return refuse(
            opIndex,
            `Each appended row must have ${existing.columns.length} cells to match the table's columns.`
          );
        }
        blocks[at] = { ...existing, rows: [...existing.rows, ...rows] };
        changed.add(op.blockId);
        summaryParts.push(`Added ${rows.length} row(s) to a table`);
        break;
      }

      case 'update_checklist_item': {
        if (!named(op.blockId)) return refuse(opIndex, 'update_checklist_item did not name a checklist.');
        if (!named(op.itemId)) return refuse(opIndex, 'update_checklist_item did not name an item.');
        const at = indexOf(op.blockId);
        if (at === -1) return refuse(opIndex, `No checklist with id "${op.blockId}" exists.`);
        const existing = blocks[at];
        if (existing.type !== 'checklist') return refuse(opIndex, `Block "${op.blockId}" is not a checklist.`);
        const itemIndex = existing.items.findIndex((item) => item.id === op.itemId);
        if (itemIndex === -1) {
          return refuse(opIndex, `No checklist item with id "${op.itemId}" exists in "${op.blockId}".`);
        }
        const nextItems = existing.items.map((item, idx) =>
          idx === itemIndex
            ? {
                ...item,
                ...(typeof op.text === 'string' ? { text: op.text } : {}),
                ...(typeof op.checked === 'boolean' ? { checked: op.checked } : {}),
                ...(typeof op.owner === 'string' ? { owner: op.owner } : {}),
                ...(typeof op.dueDate === 'string' ? { dueDate: op.dueDate } : {}),
              }
            : item
        );
        if (!String(nextItems[itemIndex].text ?? '').trim()) {
          return refuse(opIndex, 'A checklist item cannot be emptied — delete the item instead.');
        }
        blocks[at] = { ...(existing as ChecklistBlock), items: nextItems };
        changed.add(op.blockId);
        summaryParts.push('Updated a checklist item');
        break;
      }

      case 'update_list_item': {
        // R-2 (Stage 6 Phase 8) — the small edit of ONE item inside a
        // bullet_list / numbered_list. Before this, the only way to change one
        // bullet was `replace_block`, which forced the model to reproduce the
        // entire list AND every other item's id; a live B-edit failed 3/3 that
        // way (a fabricated block id and a placeholder `itm_new_1`). This op
        // names the existing list and item exactly, and nothing else.
        //
        // List item fields are `{id, text}` ONLY (`blocks.ts` `ListItem`):
        // `owner`/`dueDate` belong to checklist items and are deliberately not
        // accepted — a checklist block fails the type check below and is told to
        // use `update_checklist_item`.
        if (!named(op.blockId)) return refuse(opIndex, 'update_list_item did not name a list.');
        if (!named(op.itemId)) return refuse(opIndex, 'update_list_item did not name an item.');
        const at = indexOf(op.blockId);
        if (at === -1) return refuse(opIndex, `No list with id "${op.blockId}" exists.`);
        const existing = blocks[at];
        if (existing.type !== 'bullet_list' && existing.type !== 'numbered_list') {
          return refuse(
            opIndex,
            `Block "${op.blockId}" is a ${existing.type}, not a bullet or numbered list — use the operation for that block type.`
          );
        }
        const itemIndex = existing.items.findIndex((item) => item.id === op.itemId);
        if (itemIndex === -1) {
          return refuse(opIndex, `No list item with id "${op.itemId}" exists in "${op.blockId}".`);
        }
        if (typeof op.text !== 'string') {
          return refuse(opIndex, 'update_list_item carried no text for the item.');
        }
        if (!op.text.trim()) {
          return refuse(opIndex, 'A list item cannot be emptied.');
        }
        const nextItems = existing.items.map((item, idx) => (idx === itemIndex ? { ...item, text: op.text } : item));
        blocks[at] = { ...existing, items: nextItems };
        changed.add(op.blockId);
        summaryParts.push('Updated a list item');
        break;
      }

      case 'link_entity': {
        if (!isEntityType(op.entityType)) return refuse(opIndex, `"${op.entityType}" is not a linkable entity type.`);
        if (!String(op.entityId ?? '').trim()) return refuse(opIndex, 'link_entity carried no entity id.');
        const link: ArtifactBlock = {
          id: newBlockId('ref'),
          type: 'entity_reference',
          entityType: op.entityType,
          entityId: op.entityId,
          ...(op.label ? { label: op.label } : {}),
          ...(op.note ? { note: op.note } : {}),
        };
        let at: number;
        if (op.sectionHeadingId) {
          const span = sectionSpan(blocks, op.sectionHeadingId);
          if (!span) return refuse(opIndex, `No section with heading id "${op.sectionHeadingId}" exists.`);
          at = span[1];
        } else if (op.afterId) {
          const chained = chainAt(`link:${op.afterId}`);
          if (chained === -1) return refuse(opIndex, `No block with id "${op.afterId}" exists.`);
          if (chained !== null) at = chained;
          else {
            const after = indexOf(op.afterId);
            if (after === -1) return refuse(opIndex, `No block with id "${op.afterId}" exists.`);
            at = after + 1;
          }
        } else {
          const chained = chainAt('link:end');
          at = chained === null || chained === -1 ? blocks.length : chained;
        }
        blocks.splice(at, 0, link);
        recordAnchor(op.afterId ? `link:${op.afterId}` : 'link:end', [link]);
        changed.add(link.id);
        summaryParts.push(`Linked ${op.entityType}`);
        break;
      }

      default:
        return refuse(opIndex, `Unknown operation "${(op as any).op}".`);
    }
  }

  const issues = validateBlocks(blocks);
  if (issues.length > 0) {
    return refuse(patch.ops.length, `The result would be invalid: ${issues[0].message}.`);
  }

  return {
    ok: true,
    blocks,
    title,
    changedBlockIds: blocks.filter((b) => changed.has(b.id)).map((b) => b.id),
    changeSummary: summaryParts.join('; ') || 'Updated the document',
  };
}

function cloneBlock(block: ArtifactBlock): ArtifactBlock {
  return JSON.parse(JSON.stringify(block)) as ArtifactBlock;
}

/**
 * Is this patch LARGE — i.e. should the user see a preview before it applies?
 *
 * The model must never decide this: "add a responsibility column" and "rewrite
 * the whole plan" both come out of a model's mouth with the same confidence. The
 * application computes it from the patch and the document it lands on.
 *
 * Thresholds are deliberately conservative. An explicit, small edit applies
 * directly — the user asked for it, one keystroke of confirmation is friction.
 * Anything structural or broad previews, because a preview costs a click and a
 * bad regeneration costs the document.
 */
export interface EditSizeDecision {
  large: boolean;
  reason: string;
  /** Titles of sections (headings) the edit would remove entirely. */
  removedSections: string[];
  /** Deterministic numbers the preview shows. */
  counts: {
    inserted: number;
    replaced: number;
    deleted: number;
    moved: number;
    linked: number;
    totalBlocksAfter: number;
  };
}

export function assessEditSize(
  before: ArtifactBlock[],
  patch: ArtifactPatch,
  result: ApplySuccess
): EditSizeDecision {
  const counts = { inserted: 0, replaced: 0, deleted: 0, moved: 0, linked: 0, totalBlocksAfter: result.blocks.length };
  for (const op of patch.ops) {
    switch (op.op) {
      case 'insert_blocks':
        counts.inserted += op.blocks.length;
        break;
      case 'replace_block':
        counts.replaced += 1;
        break;
      case 'replace_section':
        counts.replaced += op.blocks.length;
        break;
      case 'delete_block':
        counts.deleted += 1;
        break;
      case 'move_block':
        counts.moved += 1;
        break;
      case 'link_entity':
        counts.linked += 1;
        break;
    }
  }

  const reasons: string[] = [];
  if (counts.replaced >= 6) reasons.push(`replaces ${counts.replaced} blocks`);
  if (counts.deleted >= 4) reasons.push(`removes ${counts.deleted} blocks`);
  if (counts.inserted >= 12) reasons.push(`adds ${counts.inserted} blocks`);
  if (counts.moved >= 3) reasons.push(`moves ${counts.moved} blocks`);
  if (before.length > 0 && counts.replaced + counts.deleted >= Math.ceil(before.length / 2)) {
    reasons.push('touches more than half the document');
  }
  if (counts.linked >= 6) reasons.push(`adds ${counts.linked} entity links`);
  // A chapter that disappears is a structural decision, however few blocks it
  // took. Live, "move these two items into preparation" emptied chapter 3 and
  // the model deleted the whole chapter — a phase the user had asked for — in
  // an edit small enough to apply silently. Moving or retitling a heading keeps
  // its id and is not counted.
  const remaining = new Set(result.blocks.map((b) => b.id));
  const removedHeadings = before.filter((b) => b.type === 'heading' && !remaining.has(b.id));
  const removedSections = removedHeadings.map((h) => (h as { text?: string }).text ?? '');
  if (removedHeadings.length > 0) {
    const names = removedSections.map((t) => `"${t}"`).join(', ');
    reasons.push(removedHeadings.length === 1 ? `removes the section ${names}` : `removes the sections ${names}`);
  }

  return {
    large: reasons.length > 0,
    reason: reasons.length > 0 ? reasons.join(', ') : 'a targeted edit',
    removedSections,
    counts,
  };
}

/**
 * The preview text the user reads — deterministic, from the patch and the
 * result, never from the model's summary of its own work.
 */
export function renderEditPreview(result: ApplySuccess): string {
  const lines = [`Atlas proposes:`, `• ${result.changeSummary}`];
  return lines.join('\n');
}
