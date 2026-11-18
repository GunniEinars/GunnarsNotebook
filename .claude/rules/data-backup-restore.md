---
paths:
  - "src-tauri/src/backup.rs"
  - "src-tauri/src/scheduled_backup.rs"
  - "src-tauri/src/database.rs"
  - "src-tauri/src/text.rs"
  - "src/renderer/lib/durableState.ts"
  - "src/renderer/tests/durableState.test.ts"
  - ".e2e-tauri/backup-restore-recovery.mjs"
  - "docs/BACKUP_RESTORE_RECOVERY.md"
---
# Data, backup, restore and migrations

Path-scoped rules. Claude Code loads this automatically for matching files; other agents: AGENTS.md lists this file, read it before changing this area. The incident history behind each rule is in docs/history/agent-instructions-2026-11-17/ (search the section title in the origin tag).

The full recovery contract is `docs/BACKUP_RESTORE_RECOVERY.md`. Migration mechanics (`advance_or_retry()`, `IF NOT EXISTS`, version history, the v26 lazy-table lesson) are in `src-tauri/CLAUDE.md`; not restated here.

## Key files

| File | Purpose |
|---|---|
| `src-tauri/src/backup.rs` | Whole-database backup/restore; coverage derived from `sqlite_master`, never hand-list tables |
| `src-tauri/src/scheduled_backup.rs` | Automatic backups; a missed window runs at the next opportunity; failures are shown, not logged |
| `src-tauri/src/database.rs` | Schema migrations (source of truth; row "v1-v24" in the old table is stale) |
| `src-tauri/src/text.rs` | Character-safe truncation. Never cut Icelandic text at a byte offset |
| `src/renderer/lib/durableState.ts` | Records go in the database, preferences stay in the browser |
| `src/renderer/tests/durableState.test.ts` | Fails on any localStorage key that is neither a known preference nor a known cache |

## Rules

### Backup coverage and files
- Never hand-list tables. `backup.rs` reads `sqlite_master` and dumps all of it; only EXCLUSIONS (`EXCLUDED_TABLES`: derived vectors, transient caches) are named, each with a reason that ships inside the file. Guard: `coverage_is_derived_from_the_schema`. (§ The backup must contain the thing you are backing up)
- A table created outside `run_migrations`, or records kept only in browser storage, do not exist for backup, restore or a fresh install. (§ The restore drill)
- Write through `backup::write_backup_file`, the ONE production writer (`.part`, `sync_all`, rename); build the envelope before the save dialog opens. Keep the legacy v1.1 importer, dispatched by shape. (§ The backup must contain...; § The backup drill now exports a real file)
- Photos and documents travel in `<name>-files/`, never base64 in the JSON. A missing companion folder on import is REPORTED. (§ A backup carries the files)
- `export_files` writes `files-manifest.json` (`FILES_MANIFEST`: relative path, bytes, SHA-256, whether the copy was complete); `import_files` verifies it against the SOURCE before copying, so a corrupt companion cannot overwrite a good live file. A missing or altered file is reported; a backup without a manifest restores as "not verified". Guard: `a_missing_or_changed_managed_file_is_reported`. (§ Recovery is a contract)

### Restore semantics
- Insert a record only after its primary key is proven absent (`insert_row`). Never `INSERT OR IGNORE` for records: it swallows NOT NULL, CHECK and UNIQUE violations, so a rejection looks "already present". A rejection is a reported failure. Guard: `a_constraint_rejected_row_is_reported_not_counted_as_already_present`. (§ The restore drill; § Recovery is a contract)
- Records stay additive. Only singleton config and whole-document key/value state are replaced, via `REPLACE_ON_RESTORE` (now `settings` and `app_state`, `INSERT OR REPLACE`). Never add a register. Guards: `only_config_singletons_are_replaced`, `a_restore_brings_back_configuration_not_the_placeholder`. (§ A backup carries the files)
- Ordering is `restore`'s problem, not the caller's: tables arrive alphabetically (child before parent), so failed rows are deferred and retried until a pass makes no progress; what still fails is reported. `RestoreSummary` keeps `failed` apart from skipped, with one example error per table. Guard: `a_three_level_chain_restores_whole`. (§ The restore drill)
- Foreign keys are restored on EVERY exit path. `restore_with_foreign_keys` sets `PRAGMA foreign_keys = OFF` BEFORE `BEGIN IMMEDIATE` (a no-op inside a transaction), holds a Drop guard that ROLLBACKs first, reads the value back, refuses a connection already in a transaction, and runs `foreign_key_check`. Never re-enable it caller-side after COMMIT. Guards: `a_restore_that_cannot_begin_still_restores_foreign_keys`, `the_old_caller_side_sequence_leaves_foreign_keys_off`. (§ Recovery is a contract)
- `success` is not `complete`: the result carries `partial`, rejected rows, unknown tables, ignored columns, schema mismatch, dangling references, file errors, manifest verification and `credentialsNeedReentry`; the UI shows the most severe first. (§ Recovery is a contract)
- The encryption salt is machine-bound. Every provider key column in `SECRET_COLUMNS` (DeepSeek included) must be named in `credentialsNeedReentry`; add a new provider key there. Guard: `restore_reports_which_credentials_need_reentry`. (§ Recovery is a contract)
- A keyword fallback is never called semantic: backups exclude derived vectors, so `SemanticSearchResult.matchType` and `knowledgebase_query.info` must say what actually ran. Restore is retention, not erasure: an older backup may bring a deleted document back, without its vectors. (§ Recovery is a contract)

### Scheduled backups
- `scheduled_backup.rs` reads `backup_enabled`, `backup_frequency`, `backup_location`. Due means "newest backup older than the interval", not a clock alarm. An unknown frequency falls back to weekly, never to "never". (§ A backup carries the files)
- Retention `KEEP` = 5; prune only files the scheduler wrote, with their companion folders; never a manual backup. Guard: `pruning_keeps_the_newest_and_never_touches_a_manual_backup`. (§ A backup carries the files)
- Record a failure (`KEY_LAST_ERROR` in `app_state`) and show it in Settings; a quiet failure turns "no backups" into "I believe I have backups". (§ A backup carries the files)

### Migrations that retry
- A failed migration must not stamp `PRAGMA user_version`; `advance_or_retry()` stops the run so a later migration cannot build on a missing table. Guard: `a_real_failure_does_not_advance_the_version`. (§ A failed migration must not mark itself as applied)
- Running every migration twice is load-bearing: `running_every_migration_twice_is_a_no_op`.
- Do not wrap migrations in one outer transaction: several carry their own `BEGIN/COMMIT` and SQLite has no nested transactions.

### Records in the database, preferences in the browser
- Never add a localStorage key for user data. Mirror it through `durableState.ts` into `app_state` (or a real table via migration); localStorage stays the synchronous cache. The database wins on read; if it is empty and the cache is not, push the cache down; hydrate at boot before anything reads the cache. (§ Records go in the database; preferences may stay in the browser)
- Collapsed groups, view modes and dismissed hints stay in localStorage. `durableState.test.ts` must keep failing on any key that is neither a known preference nor a known cache; a new key justifies itself there.

### Character-safe Rust text
- Never cut text at a byte offset (`&text[..N]`): `á é í ó ú ý þ æ ö ð` are two bytes and the slice panics. Use `truncate_chars`, `truncate_ellipsis`, `capitalize_first` from `text.rs`; cutting at a `find()` or `char_indices()` offset is already safe. Never capitalise via `get_mut(0..1)` (`None` for a multi-byte letter). (§ Icelandic text must never be cut at a byte offset)
- A panic holding a `std::sync::Mutex` guard poisons it and every later `.lock().unwrap()` panics, so one bad slice is not one failed request.
- Tests assert the OLD byte slice really panics (`the_old_byte_slice_really_did_panic`) and use Icelandic fixtures; ASCII hides the class.

### Drills
- Synthetic round-trips prove only the mechanism. Prove recovery on real data: a COPY and a disposable root, never the live root or original. Drills are `#[ignore]`d and env-gated. (§ The restore drill; § The drill is the test)
- Real-database drill (`collect`, `write_backup_file`, read the file back, restore into a fresh migrated database) asserts per-table parity, lifecycle and register status distributions, an idempotent second restore, ZERO rejected rows, and the source copy byte-identical. The JSON drill also asserts the envelope header agrees with its body. (§ The backup drill now exports a real file)

```bash
GNN_DRILL_DB=/path/to/copy.db cargo test backup::restore_drill -- --ignored --nocapture --test-threads=1
GNN_DRILL_JSON=/path/to/backup.json cargo test backup::restore_drill -- --ignored --nocapture --test-threads=1
GNN_RECOVERY_ROOT=<disposable> GNN_RECOVERY_SOURCE_DB=<consistent copy> \
GNN_RECOVERY_SOURCE_DATA=<production data root, read-only> \
  cargo test backup::tests::recovery_drill_from_env -- --ignored --nocapture --test-threads=1
node .e2e-tauri/backup-restore-recovery.mjs
node .e2e-tauri/restore-deletion-semantics.mjs
```

`GNN_RECOVERY_BACKUP=<backup.json>` restores a historical backup instead. (§ Recovery is a contract)

## Known limitations

Listed in `docs/BACKUP_RESTORE_RECOVERY.md` section 7; do not fix silently. Headlines: external original files are not carried; provider keys must be re-entered on another machine; no automatic vector rebuild; absolute app-owned paths are not rewritten on a cross-root restore; a pre-2.0 (v1.1) backup uses the old hand-listed importer; a scheduled backup whose file copy fails waits a full interval ("Back up now" retries).
