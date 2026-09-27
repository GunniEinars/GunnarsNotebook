/**
 * Undo for an AI-created row (the audit store's per-item action).
 *
 * Lives in `lib/`, not in a component, because it is a data operation with a
 * contract — it was extracted from the removed bottom `AiAuditPanel` when the
 * two AI-action surfaces were consolidated into the ONE header Actions menu,
 * so the behaviour survived the UI change exactly.
 *
 * Undo only succeeds when a row actually disappeared.
 *
 * The five delete commands used to return `()`, discarding the rows-affected
 * count `database::execute` already produces — so a DELETE that matched no row
 * (the audit entry's id already gone, a stale entry, or the row created under a
 * MISLABELLED entity type) was indistinguishable from a real deletion: no error
 * thrown either way. The panel then marked the entry undone and told the user
 * their AI-created row was removed, when nothing had happened.
 *
 * Returns the real row count now that the five commands report it (matching
 * event_delete's pre-existing, correct shape).
 */

import { tauriAdapter } from './tauriAdapter';
import { emitDataChanged } from './toolExecutor';
import type { AiAuditEntry, AiAuditEntityType } from '../store/useAiAuditStore';

const DELETE_COMMANDS: Record<AiAuditEntityType, string> = {
  task: 'task:delete',
  event: 'event:delete',
  note: 'note:delete',
  project: 'project:delete',
  transmittal: 'transmittal:delete',
  contact: 'contact:delete',
};

export async function undoEntry(entry: AiAuditEntry): Promise<number> {
  const cmd = DELETE_COMMANDS[entry.entityType];
  const rowsDeleted = await tauriAdapter.invoke<number>(cmd, entry.entityId);
  if ((rowsDeleted ?? 0) > 0) {
    emitDataChanged({ type: entry.entityType as any, action: 'delete', id: entry.entityId });
  }
  return rowsDeleted ?? 0;
}

export { DELETE_COMMANDS };
