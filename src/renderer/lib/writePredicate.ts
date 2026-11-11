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
/**
 * Writes whose NAME carries no write prefix. Named, because each one was found
 * reading as a read to every gate — sandbox, turn policy, lifecycle and the
 * fabricated-claim check — while it changed data:
 *
 *   • `analyze_and_create_tasks` creates up to N task rows (via `task:create`);
 *   • `watch_for_event` persists an event-triggered commitment;
 *   • `undo_last` / `undo_operation` revert a previous write — itself a write;
 *   • `autonomous_add_goal` / `autonomous_complete_goal` / `autonomous_enable`
 *     change what the autonomous loop does;
 *   • `scaffold_project_comprehensive` / `refine_scaffold` create project rows
 *     from documents.
 *   • 2b-3B0 — `export_project_document`, `generate_document` and
 *     `generate_stakeholder_report` WRITE A FILE OUTSIDE THE APPLICATION
 *     (Downloads, or a path chosen in a native Save dialog). None carries a
 *     write prefix, so every gate read the external effect as a read: sandbox
 *     mode let them through, the review-turn veto ignored them, the lifecycle
 *     gate never ran, and — the reason this classification exists — the
 *     `authorizeMutation` boundary was never reached, so a model-origin call
 *     created or overwrote a real user file with NO trusted authority. The file
 *     they write IS the change, so they are effectful writes like any register
 *     row. `create_document` is different in kind: it files a document into the
 *     app's own notebook library (prefix-classified `create_`), not the user's
 *     filesystem.
 *
 * `sandboxEnforcement.test.ts` enumerates EVERY implemented tool and fails on
 * one that is neither a write here nor a known read there, so the next
 * prefixless mutator has to be classified the day it is added.
 */
const PREFIXLESS_WRITES: ReadonlySet<string> = new Set([
  'analyze_and_create_tasks',
  'watch_for_event',
  'undo_last',
  'undo_operation',
  'autonomous_add_goal',
  'autonomous_complete_goal',
  'autonomous_enable',
  'scaffold_project_comprehensive',
  'refine_scaffold',
  // Stage 3 — `apply_workflow_proposals` mints canonical register rows from a
  // proposal set. The name carries no write prefix, so without this every gate
  // (sandbox, review-turn veto, lifecycle, claim check) would read it as a read
  // while it created RFIs/tasks. The proposal SET itself
  // (`propose_canonical_records`) changes no project data and stays a read.
  'apply_workflow_proposals',
  // Stage 6 — durable user memory is durable state. `promote_memory` inserts an
  // assertion row and `retract_memory` changes its state, and neither carries a
  // write prefix, so every gate would read them as reads. `list_memories` is a
  // genuine read and is deliberately absent.
  'promote_memory',
  'retract_memory',
  // 2b-3B0 — external filesystem writers. Classified as writes so the central
  // `authorizeMutation` gate, sandbox mode, the review-turn veto and the claim
  // check all see them; see the note above. A model-origin call now fails closed
  // without a trusted authority, and the ONE user-clicked export
  // (ResultPanel "Save as file") carries its own tightly bounded authority.
  'export_project_document',
  'generate_document',
  'generate_stakeholder_report',
]);

export function isWriteOperationName(name: string): boolean {
  const n = String(name ?? '').toLowerCase();
  if (PREFIXLESS_WRITES.has(n)) return true;
  return (
    n.startsWith('create_') ||
    n.startsWith('update_') ||
    // `upsert_coordination_readiness` (3.79.30) creates-or-updates ONE dated
    // readiness row. It carries no `create_`/`update_` prefix, so every gate
    // read it as a read — the exact shape this predicate exists to catch.
    n.startsWith('upsert_') ||
    n.startsWith('delete_') ||
    n.startsWith('rename_') ||
    // `edit_artifact` (3.69.0) appends an artifact revision. `edit_` is a write
    // prefix for the same reason every other one is: the artifact is a durable
    // row and its revision history is the record.
    n.startsWith('edit_') ||
    // `publish_artifact` renders a formal document and files it. Two writes in
    // one call, and neither may be missed by the sandbox, the review-turn veto
    // or the lifecycle gate.
    n.startsWith('publish_') ||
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
    // `attach_meeting_minutes` files a document against a meeting — a durable
    // association the backup carries. Read as a non-write by every gate before
    // this line, so the sandbox, the review-turn veto, the lifecycle gate and
    // the mutation-authority boundary all let it through.
    n.startsWith('attach_') ||
    // 2026-11-10 — `annotate_pdf` creates a NEW annotated document in the
    // project library. It writes a real file and a document row, so it is a
    // write like `create_document`; every gate must see it as one.
    n.startsWith('annotate_') ||
    // 2026-11-10 — `merge_pdfs`, `split_pdf` and `rotate_pdf` each produce a
    // NEW document; `export_docx_pdf` writes one. A state-changing verb with no
    // recognised prefix must never read as a read.
    n.startsWith('merge_') ||
    n.startsWith('split_') ||
    n.startsWith('rotate_') ||
    n.startsWith('export_') ||
    n.startsWith('log_') ||
    n.startsWith('reschedule_') ||
    n.startsWith('save_') ||
    // `resolve_open_loop` (v3.67.0) closes, defers or reopens a persistent
    // assistant-memory row. A state-changing verb with no write prefix is
    // exactly the shape this predicate exists to catch: sandbox mode must
    // block it like any other write.
    n.startsWith('resolve_') ||
    // `schedule_reminder` persists a reminder or a recurring Routine. The
    // claim-check's own copy of this predicate listed `schedule_` and this one
    // did not — two predicates for one question, drifted (found in the 3.67.1
    // review). There is now one: `claimCheck.isWriteTool` delegates here.
    n.startsWith('schedule_') ||
    // `sync_calendar` creates Dagatal events from Outlook — a write like any
    // other, and one sandbox mode must block with the rest.
    n.startsWith('sync_') ||
    // `reanalyze_image` (v3.79.21) queues a background job that WILL rewrite
    // `asset_vision` for the asset — a write the sandbox, review-turn veto and
    // lifecycle gate must all see as one.
    n.startsWith('reanalyze_') ||
    n === 'folder_write_file' ||
    n === 'folder_create_directory' ||
    n === 'folder_delete'
  );
}
