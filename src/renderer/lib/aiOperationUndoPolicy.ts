/**
 * Which rows of the AI operations log the Actions panel may offer to Undo.
 *
 * The log is DURABLE HISTORY, not a work queue: an unsupported row is still
 * listed, still inspectable, and never deleted. Undo is withheld only where the
 * stored data cannot restore the original entity, because offering it would
 * perform a DIFFERENT change and then report success.
 *
 *  1. `rfi` — RFIs live in the `rfis` table, but every undo command map routes
 *     `rfi` to `note:*` ("RFI is stored as a note with metadata", which is not
 *     how this app stores them). Undo would target another table, or nothing.
 *  2. `delete` — undoing a delete re-creates the row through `*_create`, and
 *     every create command mints a NEW uuid. The original identity — and every
 *     task dependency, entity link and entity id already recorded elsewhere —
 *     cannot be restored, so the outcome is a duplicate row, not a reversal.
 *
 * The one reversal this app can prove is an UPDATE: the stored
 * `undoData.previousState` is written back to the SAME id.
 */

export type UndoUnsupportedReason = 'rfi_not_a_note' | 'deleted_identity_not_restorable';

export interface UndoPolicyRow {
  entityType?: string | null;
  action?: string | null;
  undone?: number | null;
  undoData?: string | null;
}

/** `null` means Undo is supported; a reason means it must not be offered. */
export function undoUnsupportedReason(row: UndoPolicyRow): UndoUnsupportedReason | null {
  if (row.undone === 1) return null; // Already reversed; nothing is offered anyway.
  if ((row.entityType || '').toLowerCase() === 'rfi') return 'rfi_not_a_note';
  if (row.action === 'delete') return 'deleted_identity_not_restorable';
  return null;
}

/** The executor's half of the same decision — the panel and the write agree. */
export function isUndoSupported(row: UndoPolicyRow): boolean {
  return undoUnsupportedReason(row) === null;
}
