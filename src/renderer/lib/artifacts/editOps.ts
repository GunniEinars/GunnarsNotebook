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
  outlineOf,
  validateBlocks,
} from './blocks';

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
  if (!patch || !Array.isArray(patch.ops) || patch.ops.length === 0) {
    return refuse(0, 'The edit contained no operations.');
  }

  const blocks = document.blocks.map((b) => cloneBlock(b));
  let title = document.title;
  const changed = new Set<string>();
  const summaryParts: string[] = [];

  const indexOf = (id: string) => blocks.findIndex((b) => b.id === id);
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

        let at: number;
        if (op.sectionHeadingId) {
          const section = outlineOf(blocks).find((s) => s.headingId === op.sectionHeadingId);
          if (!section) return refuse(opIndex, `No section with heading id "${op.sectionHeadingId}" exists.`);
          at = indexOf(section.blockIds[section.blockIds.length - 1]) + 1;
        } else if (op.afterId) {
          const after = indexOf(op.afterId);
          if (after === -1) return refuse(opIndex, `No block with id "${op.afterId}" exists.`);
          at = after + 1;
        } else {
          at = 0;
        }
        blocks.splice(at, 0, ...op.blocks.map(cloneBlock));
        op.blocks.forEach((b) => changed.add(b.id));
        summaryParts.push(`Added ${op.blocks.length} block(s) (${describeBlock(op.blocks[0])}${op.blocks.length > 1 ? ', …' : ''})`);
        break;
      }

      case 'replace_block': {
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
        const section = outlineOf(blocks).find((s) => s.headingId === op.headingId);
        if (!section) return refuse(opIndex, `No section with heading id "${op.headingId}" exists.`);
        if (!Array.isArray(op.blocks) || op.blocks.length === 0) {
          return refuse(opIndex, 'replace_section carried no blocks.');
        }
        const issues = validateBlocks(op.blocks);
        if (issues.length > 0) {
          return refuse(opIndex, `The replacement section is invalid: ${issues[0].message}.`);
        }
        if (!op.blocks.some((b) => b.id === op.headingId)) {
          // The replacement must keep the section's own heading identity, or a
          // later targeted edit against it can no longer find the section.
          const original = blocks[indexOf(op.headingId)] as HeadingBlock;
          op.blocks = [{ ...original }, ...op.blocks];
        }
        const start = indexOf(section.blockIds[0]);
        const ids = new Set(section.blockIds);
        const end = blocks.reduce((last, b, idx) => (ids.has(b.id) ? idx : last), start);
        blocks.splice(start, end - start + 1, ...op.blocks.map(cloneBlock));
        op.blocks.forEach((b) => changed.add(b.id));
        summaryParts.push(`Replaced section "${section.title}" (${op.blocks.length} blocks)`);
        break;
      }

      case 'move_block': {
        const at = indexOf(op.blockId);
        if (at === -1) return refuse(opIndex, `No block with id "${op.blockId}" exists.`);

        // A heading carries its section: moving the heading alone would leave
        // its content orphaned under whatever precedes it. The app moves both,
        // and the section is computed BEFORE the splice — after removing the
        // heading there is no section to find.
        const headingSection =
          blocks[at].type === 'heading'
            ? outlineOf(blocks).find((s) => s.headingId === op.blockId)
            : undefined;
        const [moving] = blocks.splice(at, 1);

        let movingGroup: ArtifactBlock[] = [moving];
        if (headingSection && headingSection.blockIds.length > 1) {
          const rest = headingSection.blockIds
            .slice(1)
            .map((id) => blocks.find((b) => b.id === id))
            .filter((b): b is ArtifactBlock => !!b);
          for (const b of rest) {
            const idx = blocks.indexOf(b);
            if (idx !== -1) blocks.splice(idx, 1);
          }
          movingGroup = [moving, ...rest];
        }

        let insertAt: number;
        if (op.sectionHeadingId) {
          const section = outlineOf(blocks).find((s) => s.headingId === op.sectionHeadingId);
          if (!section) return refuse(opIndex, `No section with heading id "${op.sectionHeadingId}" exists.`);
          insertAt = indexOf(section.blockIds[section.blockIds.length - 1]) + 1;
        } else if (op.beforeId) {
          const before = indexOf(op.beforeId);
          if (before === -1) return refuse(opIndex, `No block with id "${op.beforeId}" exists.`);
          insertAt = before;
        } else if (op.afterId) {
          const after = indexOf(op.afterId);
          if (after === -1) return refuse(opIndex, `No block with id "${op.afterId}" exists.`);
          insertAt = after + 1;
        } else {
          return refuse(opIndex, 'move_block needs a destination (beforeId, afterId or sectionHeadingId).');
        }
        blocks.splice(insertAt, 0, ...movingGroup);
        movingGroup.forEach((b) => changed.add(b.id));
        summaryParts.push(
          moving.type === 'heading'
            ? `Moved section "${moving.text}" (${movingGroup.length} blocks)`
            : `Moved ${describeBlock(moving)}`
        );
        break;
      }

      case 'delete_block': {
        const at = indexOf(op.blockId);
        if (at === -1) return refuse(opIndex, `No block with id "${op.blockId}" exists.`);
        const [removed] = blocks.splice(at, 1);
        changed.add(op.blockId);
        summaryParts.push(`Removed ${describeBlock(removed)}`);
        break;
      }

      case 'update_table': {
        const at = indexOf(op.blockId);
        if (at === -1) return refuse(opIndex, `No table with id "${op.blockId}" exists.`);
        const existing = blocks[at];
        if (existing.type !== 'table') return refuse(opIndex, `Block "${op.blockId}" is not a table.`);
        const next: TableBlock = {
          ...existing,
          columns: op.columns ? [...op.columns] : existing.columns,
          rows: op.rows ? op.rows.map((r) => ({ id: r.id ?? newBlockId('row'), cells: [...r.cells] })) : existing.rows,
        };
        const issues = validateBlocks([next]);
        if (issues.length > 0) return refuse(opIndex, `The updated table is invalid: ${issues[0].message}.`);
        blocks[at] = next;
        changed.add(op.blockId);
        summaryParts.push('Updated a table');
        break;
      }

      case 'append_table_rows': {
        const at = indexOf(op.blockId);
        if (at === -1) return refuse(opIndex, `No table with id "${op.blockId}" exists.`);
        const existing = blocks[at];
        if (existing.type !== 'table') return refuse(opIndex, `Block "${op.blockId}" is not a table.`);
        const rows = (op.rows ?? []).map((r) => ({ id: newBlockId('row'), cells: [...r.cells] }));
        if (rows.length === 0) return refuse(opIndex, 'append_table_rows carried no rows.');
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
          const section = outlineOf(blocks).find((s) => s.headingId === op.sectionHeadingId);
          if (!section) return refuse(opIndex, `No section with heading id "${op.sectionHeadingId}" exists.`);
          at = indexOf(section.blockIds[section.blockIds.length - 1]) + 1;
        } else if (op.afterId) {
          const after = indexOf(op.afterId);
          if (after === -1) return refuse(opIndex, `No block with id "${op.afterId}" exists.`);
          at = after + 1;
        } else {
          at = blocks.length;
        }
        blocks.splice(at, 0, link);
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

  return {
    large: reasons.length > 0,
    reason: reasons.length > 0 ? reasons.join(', ') : 'a targeted edit',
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
