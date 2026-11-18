# A1 — SQLite, persistence and data integrity (read-only source audit)

**Agent:** A1 · **Method:** source inspection at frozen HEAD `37112cb` / tree `ee3db8c`.
No write, build, migration or DB drill was executed by this agent. Bash was
unavailable to the subagent; findings are source-proven and marked accordingly.
**Lead-Architect spot-check:** A1-F3 (import_backup FK restore) re-read and
confirmed in `commands/system.rs:848-880`. A1-F1/F2/F4/F5/F6/F7 are source-read
and await fault-injection execution.

## Schema

- **Current schema is v44.** Highest gate `if schema_version < 44` stamps
  `PRAGMA user_version = 44` (`src-tauri/src/database.rs:3296-3310`); a test asserts
  `version == 44` (`database.rs:4560`). There is no named schema constant.
- `run_migrations` begins at `database.rs:872`; `init_database` calls it at `:616`.
- Fail-closed helper `advance_or_retry` (`database.rs:661-671`) advances only for
  "already exists"/"duplicate column"; otherwise leaves the version and stops.
  v43/v44 use `apply_migration_statements` (`:3272`, `:3297`).
- Connection pragmas: WAL, `synchronous=NORMAL`, `busy_timeout=5000`,
  `foreign_keys=ON` (`database.rs:605-613`, reconnect `:3335-3346`).

## Confirmed controls

| Control | Evidence |
|---|---|
| Backup coverage derived from `sqlite_master` with named exclusions | `backup.rs:121-145`, `:39-64`, guard `:804-823` |
| Restore additive/idempotent (`INSERT OR IGNORE`; REPLACE only `settings`/`app_state`) | `backup.rs:670-710`, `:926-966` |
| Restore retries FK-dependent rows until stable | `backup.rs:538-577`, three-level artifact test `:984-1015` |
| Manual backup `.part` → `sync_all` → rename | `backup.rs:370-385`, `commands/system.rs:753` |
| Artifact publication one transaction + file compensation | `commands/artifacts.rs:1174-1405` |
| Project delete one transaction over child tables | `commands/entities.rs:354-373` |
| Scheduled backups bounded, prune only own files, record error | `scheduled_backup.rs:103-129`, `:216-224` |
| Conversation save atomic | `commands/knowledge.rs:1763-1767` |
| Automatic destructive retention sweep disabled | `conversationRetentionSweep.ts:150-167` |
| Operation log refuses non-applied writes | `toolExecutor.ts:14547-14558`; 1000-row cap except JARVIS attestations `knowledge.rs:3953-3960` |

## Findings

| ID | Severity | Status | Summary | Key evidence |
|---|---|---|---|---|
| A1-F1 | P3 | VERIFIED (source) | Early migrations (v2–v6, v8–v10) log "non-fatal" and continue after a genuine failure, so later gates can build on a missing object (the documented stop-the-run contract is not fully honoured). Version is not stamped, so retry happens. | `database.rs:1656-1861` |
| A1-F2 | P2 | SUSPECTED | A failed v2–v5/v8–v9 `BEGIN…COMMIT` batch has no `ROLLBACK` and execution continues, potentially leaving an open transaction on the global connection. Needs fault injection (rusqlite auto-rollback semantics unverified). | `database.rs:1657-1690`, `:1701`, `:1739`, `:1769`, `:1839`, `:1864` |
| A1-F3 | P2 | **VERIFIED (source, Lead spot-check)** | `import_backup` returns early via `?` on `BEGIN IMMEDIATE`/`COMMIT` failure **before** `PRAGMA foreign_keys = ON`, so FK enforcement can remain OFF for the session. | `commands/system.rs:852-867` |
| A1-F4 | P2 | VERIFIED (code) / SUSPECTED (reach) | `with_transaction` has no panic guard; a panic leaves `BEGIN IMMEDIATE` open on the static connection despite its doc promising rollback on panic. | `database.rs:3475-3494` |
| A1-F5 | P2 | VERIFIED (source) | Scheduled backup uses `std::fs::write`+rename without `sync_all`, and file-copy failures are only `eprintln!` (not recorded), so a backup missing photos/documents can record success. | `scheduled_backup.rs:150-162` |
| A1-F6 | P2 | VERIFIED (source) | `foreign_key_check` dangling count is logged only, never returned/surfaced; a restore with dangling references still reports success. | `commands/system.rs:873-882`, response `:942-957` |
| A1-F7 | P2 | VERIFIED (source) | `create_project_from_documents` has no compensation: project row persists if a later scaffold step throws ("Failed…" returned, `notApplied`), leaving partial durable state. | `toolExecutor.ts:14200-14302` |
| A1-F8 | P3 | VERIFIED (source) | `history_summary` column is dead: never written or read; rolling summary is re-derived each turn. | `database.rs:1268`, `knowledge.rs:1745-1799` |
| A1-F9 | P3 | VERIFIED (source) | `ai_operations_log` has no retention bound (unlike `agent_action_log`'s 1000-row cap). | `commands/ai.rs:1579-1608` |
| A1-F10 | P3 | SUSPECTED | RFI number is allocated before `unchecked_transaction()`; no per-project UNIQUE on `rfi_number`. Single-instance lock makes practical risk low. | `commands/registers.rs:1116-1122` |

## Could not verify (needs execution)

Installed DB `PRAGMA user_version`/integrity (read-only snapshot only), fault
injection for A1-F2/F4, `restore_drill`, native harness claims, power-loss
behaviour of the scheduled writer, whether any UI shows the dangling-FK count.

## Capability classification

| Area | Classification |
|---|---|
| Schema/migrations v44 | IMPLEMENTED + INTEGRATED (source); not re-executed |
| WAL/busy_timeout/FK | IMPLEMENTED + INTEGRATED |
| Conversation persistence | IMPLEMENTED + INTEGRATED |
| Rolling summary | PARTIAL (dead column) |
| Manual backup/restore | IMPLEMENTED; drill NOT RE-RUN |
| Scheduled backup | PARTIAL (failure visibility) |
| Artifact publish chain | IMPLEMENTED, transactional |
| Restore FK reporting | PARTIAL |
