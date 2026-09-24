/**
 * The one predicate for "does this tool change anything?".
 *
 * Moved out of `toolExecutor.ts` into a leaf module (it imports nothing) so it
 * can be used by `atlasRuntime/turnPolicy.ts` without either importing the
 * other and creating a cycle. `toolExecutor` re-exports it, so every existing
 * caller — the sandbox gate, the autonomous execution layer, the tests — is
 * unchanged.
 *
 * Deliberately name-based rather than a hand-kept list: a new `update_*` is a
 * write the day it is added.
 *
 * Note this is NOT the same question as "is it project-scoped"
 * (`turnPolicy.isProjectScopedTool` combines the two) — `list_tasks` groups
 * with the task register, but reading a register is not writing to it.
 */
export function isWriteOperationName(name: string): boolean {
  const n = String(name ?? '').toLowerCase();
  return (
    n.startsWith('create_') ||
    n.startsWith('update_') ||
    n.startsWith('delete_') ||
    n.startsWith('rename_') ||
    n.startsWith('link_') ||
    n.startsWith('unlink_') ||
    n.startsWith('send_') || // e.g. send_telegram_message
    // `add_` / `log_` / `reschedule_` / `save_` were missing, so `add_bidder`,
    // `log_email` and `reschedule_project` read as non-writes. Every one of
    // them changes data: adding a bidder writes a register row, logging an
    // email files one, and a re-baseline moves every dependent task's dates.
    // Sandbox mode would have let all three through, which is the wrong answer
    // to its one question.
    n.startsWith('add_') ||
    n.startsWith('log_') ||
    n.startsWith('reschedule_') ||
    n.startsWith('save_') ||
    // `resolve_open_loop` (v3.67.0) closes, defers or reopens a persistent
    // assistant-memory row. A state-changing verb with no write prefix is
    // exactly the shape this predicate exists to catch: sandbox mode must
    // block it like any other write.
    n.startsWith('resolve_') ||
    // `sync_calendar` creates Dagatal events from Outlook — a write like any
    // other, and one sandbox mode must block with the rest.
    n.startsWith('sync_') ||
    n === 'folder_write_file' ||
    n === 'folder_create_directory' ||
    n === 'folder_delete'
  );
}
