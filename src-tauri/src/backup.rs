//! Whole-database backup and restore.
//!
//! The previous implementation hand-listed what to save: projects, tasks, notes,
//! events, settings, time entries, knowledge bases, and document *metadata*. It
//! was labelled "Export a full backup of your data" and it omitted **every
//! register the app exists to keep** — RFIs, change orders, transmittals, risks,
//! submittals, procurement, coordination, email intel, meeting minutes,
//! contacts, deliverables, disciplines and monthly hours, finance rows, Atlas
//! memory, scheduled intents, entity links, cost estimates, health history and
//! workflow rules. The import was narrower still, restoring five collections, so
//! it was not even the inverse of the export.
//!
//! This is the `handoverService` lesson — *an absent section is
//! indistinguishable from an empty one* — on the one artefact where the
//! consequence is not a poor document but permanent loss of the contractual
//! record.
//!
//! So this module does not hand-list anything. It asks **`sqlite_master`** what
//! tables exist and dumps all of them generically, column names and all. A table
//! added in v26 is in the backup the day it is created, with no edit here. The
//! only names written down are the ones deliberately *excluded*, and each one
//! carries a reason that travels inside the file — `coverage_is_derived_from_the_schema`
//! fails if a table is neither dumped nor explicitly excused.

use rusqlite::types::ValueRef;
use rusqlite::Connection;
use serde_json::{Map, Value};

/// Format version of the backup envelope. v1.1 was the old hand-listed shape;
/// `restore` still reads it so an existing backup file is not stranded.
pub const BACKUP_FORMAT: &str = "2.0";

/// Tables deliberately left out, each with the reason that ships in the file.
///
/// The bar for adding to this list is high: derived data that can be rebuilt
/// from something already in the backup, or a transient cache. Anything a user
/// typed, or that an agent wrote on their behalf, is project data and goes in
/// however large it is.
pub const EXCLUDED_TABLES: &[(&str, &str)] = &[
    (
        "sqlite_sequence",
        "SQLite internal AUTOINCREMENT bookkeeping, managed by the engine",
    ),
    (
        "document_embeddings",
        "derived vectors — rebuilt by re-indexing the documents in this backup",
    ),
    (
        "chunk_embeddings",
        "derived vectors — rebuilt by re-indexing the documents in this backup",
    ),
    (
        "question_embeddings",
        "derived vectors — rebuilt by re-indexing the documents in this backup",
    ),
    (
        "model_health_cache",
        "transient probe results, refreshed on next launch",
    ),
    (
        "available_models",
        "transient provider catalogue, refetched on next launch",
    ),
];

/// Tables whose rows a restore must REPLACE rather than skip.
///
/// `restore` is additive by design — `INSERT OR IGNORE`, so importing into a
/// live database never overwrites work in progress. For `settings` that rule
/// produces exactly the wrong outcome, because **`run_migrations` seeds a
/// default settings row** (`INSERT OR IGNORE INTO settings (id, updated_at)
/// VALUES (1, ...)`). On a fresh install the placeholder is therefore always
/// present, the backup's real row collides with it, and the import is ignored:
/// theme, language, AI provider, every model choice, the encrypted API keys and
/// the backup preferences all silently stay at defaults while the restore
/// reports success.
///
/// A restore that quietly keeps the wrong configuration is the same failure as
/// a backup that quietly omits a register. So configuration is replaced, and
/// the UI says so. The trade is deliberate: restoring an older backup onto a
/// configured app reverts its settings — but that is a visible consequence of
/// an explicit action, where the alternative was a silent one.
///
/// `app_state` is here for the SAME reason, found by the independent review of
/// the model-capability work and proved against a real restore: it is a
/// key→whole-document store (`durableState.ts`), one row per key, so
/// `INSERT OR IGNORE` means "first writer wins" and a restore onto a machine
/// that has ever written that key discards the backup's document and counts it
/// as *skipped*, i.e. already present. Measured: a backup holding a capability
/// record restored onto a machine that had run its own verification kept the
/// LOCAL record and reported success, while the card went on advertising a
/// "Last checked" date for evidence that was not the backup's.
///
/// Every key in there is a document whose backup copy is the one a restore is
/// for: the capability records, the decision/action tracker, the project state
/// manager, the photo metadata. The two cursor-like keys are safe by their own
/// design — a replaced communication sync cursor costs a wider re-read and
/// duplicates nothing (exactly-once lives on `(provider, external_id)`), and a
/// replaced briefing watermark re-shows some news once.
///
/// Only singleton CONFIG rows and whole-document key/value state belong here.
/// Never a register: replacing user records on restore is how you lose the newer
/// of two edits.
pub const REPLACE_ON_RESTORE: &[&str] = &["settings", "app_state"];

fn replaces_on_restore(table: &str) -> bool {
    REPLACE_ON_RESTORE.contains(&table)
}

fn is_excluded(name: &str) -> Option<&'static str> {
    EXCLUDED_TABLES
        .iter()
        .find(|(t, _)| *t == name)
        .map(|(_, why)| *why)
}

/// Every real table in the database, in a stable order.
///
/// Views are skipped (`rfis_v` is one) because they carry no rows of their own,
/// and `sqlite_*` internals are skipped as a class.
pub fn all_table_names(conn: &Connection) -> Result<Vec<String>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT name FROM sqlite_master
             WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
             ORDER BY name",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

/// The tables a backup actually carries.
pub fn backed_up_table_names(conn: &Connection) -> Result<Vec<String>, String> {
    Ok(all_table_names(conn)?
        .into_iter()
        .filter(|t| is_excluded(t).is_none())
        .collect())
}

fn value_ref_to_json(v: ValueRef<'_>) -> Value {
    match v {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(i) => Value::from(i),
        ValueRef::Real(f) => serde_json::Number::from_f64(f)
            .map(Value::Number)
            .unwrap_or(Value::Null),
        ValueRef::Text(t) => Value::String(String::from_utf8_lossy(t).into_owned()),
        // Base64 so a BLOB round-trips through JSON without corruption.
        ValueRef::Blob(b) => Value::String(format!(
            "base64:{}",
            base64::Engine::encode(&base64::engine::general_purpose::STANDARD, b)
        )),
    }
}

fn json_to_sql(v: &Value) -> rusqlite::types::Value {
    use rusqlite::types::Value as S;
    match v {
        Value::Null => S::Null,
        Value::Bool(b) => S::Integer(if *b { 1 } else { 0 }),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                S::Integer(i)
            } else {
                n.as_f64().map(S::Real).unwrap_or(S::Null)
            }
        }
        Value::String(s) => match s.strip_prefix("base64:") {
            Some(b64) => {
                match base64::Engine::decode(&base64::engine::general_purpose::STANDARD, b64) {
                    Ok(bytes) => S::Blob(bytes),
                    Err(_) => S::Text(s.clone()),
                }
            }
            None => S::Text(s.clone()),
        },
        // Nested JSON is stored as text — several columns hold JSON documents.
        other => S::Text(other.to_string()),
    }
}

/// Dump one table as an array of `{column: value}` objects.
fn dump_table(conn: &Connection, table: &str) -> Result<Vec<Value>, String> {
    // `table` comes from sqlite_master, so it is a real identifier; quoted anyway.
    let sql = format!("SELECT * FROM \"{}\"", table);
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("{}: {}", table, e))?;
    let cols: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();

    let mut rows = stmt.query([]).map_err(|e| format!("{}: {}", table, e))?;
    let mut out = Vec::new();
    while let Some(row) = rows.next().map_err(|e| format!("{}: {}", table, e))? {
        let mut obj = Map::new();
        for (i, col) in cols.iter().enumerate() {
            let v = row
                .get_ref(i)
                .map_err(|e| format!("{}.{}: {}", table, col, e))?;
            obj.insert(col.clone(), value_ref_to_json(v));
        }
        out.push(Value::Object(obj));
    }
    Ok(out)
}

/// Build the complete backup envelope.
pub fn collect(conn: &Connection) -> Result<Value, String> {
    let schema_version: i64 = conn
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .unwrap_or(0);

    let mut tables = Map::new();
    let mut counts = Map::new();
    let mut total_rows: u64 = 0;

    for t in backed_up_table_names(conn)? {
        let rows = dump_table(conn, &t)?;
        total_rows += rows.len() as u64;
        counts.insert(t.clone(), Value::from(rows.len()));
        tables.insert(t, Value::Array(rows));
    }

    // What was left out, and why — stated in the file so a restore can never be
    // quietly lossy in a way the reader cannot see.
    let mut excluded = Map::new();
    for (t, why) in EXCLUDED_TABLES {
        excluded.insert((*t).to_string(), Value::from(*why));
    }

    Ok(serde_json::json!({
        "format": BACKUP_FORMAT,
        "app": "gunnars-notebook",
        "exportedAt": chrono::Utc::now().to_rfc3339(),
        "schemaVersion": schema_version,
        "tableCount": tables.len(),
        "rowCount": total_rows,
        "rowCounts": counts,
        "excluded": excluded,
        "note": "Attachments and generated documents live on disk under the app \
                 data library/ folder and are not inside this file.",
        "tables": Value::Object(tables),
    }))
}

// ── Files on disk ────────────────────────────────────────────────────────────
//
// Four folders under the app data directory hold real user content that no
// amount of SQL will recover:
//
//   photos/<projectId>/            site photographs
//   library/<kbId>/                uploaded and generated documents
//   source_assets/<assetId>/       canonical bytes of uploaded Notebook sources
//   task_attachments/<taskId>/     files attached to a task OR a meeting
//
// They are deliberately NOT embedded in the JSON. Base64 inside a single file
// means the whole backup has to be held in memory to read or write it, and
// photos are the part most likely to reach hundreds of megabytes. Instead the
// export writes a sibling folder next to the chosen file — `<name>-files/` —
// and the import looks for it. One user action, two artefacts, neither of them
// unbounded in memory.
//
// If that folder is missing on import the restore still succeeds and SAYS the
// files were not found, because a silent partial recovery is the failure this
// module exists to prevent.

/// The folders carried alongside a backup.
///
/// `source_assets` joined in 3.79.0: the canonical bytes of uploaded Notebook
/// image sources are real user content that no amount of SQL recovers, exactly
/// like photos and generated documents.
///
/// `task_attachments` joined in 3.79.24: the meeting-minutes service
/// (`meetingMinutesService.storeMeetingFile`) copies a meeting's PDF minutes
/// into `<app-data>/task_attachments/meeting_<recordId>/` through the SAME
/// `task:storeAttachments` command the task dialogs use, and records the
/// resulting absolute path in `meeting_minutes.data.files[].storedPath`. Without
/// this entry the whole of a project's signed minutes — and every file attached
/// to a task — was referenced by the database but absent from the backup, so a
/// "full backup" restored records that pointed at bytes a fresh install no
/// longer held. A file the user attached IS their data; it travels like a photo.
pub const BACKUP_FILE_DIRS: &[&str] = &["photos", "library", "source_assets", "task_attachments"];

#[derive(Debug, Default)]
pub struct FileCopySummary {
    pub files: u64,
    pub bytes: u64,
    pub errors: Vec<String>,
}

/// Recursively copy `from` into `to`, counting what lands.
fn copy_tree(from: &std::path::Path, to: &std::path::Path, sum: &mut FileCopySummary) {
    if !from.exists() {
        return;
    }
    if let Err(e) = std::fs::create_dir_all(to) {
        sum.errors.push(format!("{}: {}", to.display(), e));
        return;
    }
    let entries = match std::fs::read_dir(from) {
        Ok(e) => e,
        Err(e) => {
            sum.errors.push(format!("{}: {}", from.display(), e));
            return;
        }
    };
    for entry in entries.flatten() {
        // A FILE TYPE read with no symlink follow. A backup's companion folder
        // is chosen by the user and its contents are DATA, so a crafted symlink
        // (`task_attachments/x -> C:\Windows\…`) must never cause the app to
        // read an arbitrary file out of the machine and copy it into the app
        // data directory on restore. The destination is always `to.join(name)`
        // with a single `file_name` component, so no crafted name can escape
        // the approved directory either; skipping symlinks closes the other half.
        let file_type = match entry.file_type() {
            Ok(t) => t,
            Err(e) => {
                sum.errors.push(format!("{}: {}", entry.path().display(), e));
                continue;
            }
        };
        if file_type.is_symlink() {
            continue;
        }
        let src = entry.path();
        let dst = to.join(entry.file_name());
        if file_type.is_dir() {
            copy_tree(&src, &dst, sum);
        } else {
            match std::fs::copy(&src, &dst) {
                Ok(n) => {
                    sum.files += 1;
                    sum.bytes += n;
                }
                // One unreadable file must not abandon the rest of the copy,
                // but it must be reported.
                Err(e) => sum.errors.push(format!("{}: {}", src.display(), e)),
            }
        }
    }
}

/// The sibling folder that carries a backup's files.
///
/// `gunnars-backup-20260828.json` -> `gunnars-backup-20260828-files/`
pub fn companion_dir(backup_path: &str) -> std::path::PathBuf {
    let p = std::path::Path::new(backup_path);
    let stem = p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    let parent = p.parent().unwrap_or_else(|| std::path::Path::new("."));
    parent.join(format!("{}-files", stem))
}

/// Write an envelope to disk through the ONE production writer.
///
/// Extracted from `export_backup` so the file the user actually gets is the
/// file the drill tests: a drill that re-implemented the write ("serialize it
/// pretty, drop a `.part` file, rename") would keep passing while the shipped
/// path wrote something else. The two properties it exists for:
///
///   • atomic-ish: written to `<path>.part` and renamed, so an interrupted
///     write cannot leave a truncated file where a good backup used to be;
///   • flushed to disk (`sync_all`) before the rename, so the rename cannot
///     publish a file whose contents are still in the page cache.
pub fn write_backup_file(path: &str, data: &Value) -> Result<(), String> {
    use std::io::Write;

    let json_string =
        serde_json::to_string_pretty(data).map_err(|e| format!("Failed to serialize backup: {}", e))?;
    let tmp_path = format!("{}.part", path);
    {
        let mut file =
            std::fs::File::create(&tmp_path).map_err(|e| format!("Failed to create backup file: {}", e))?;
        file.write_all(json_string.as_bytes())
            .map_err(|e| format!("Failed to write backup: {}", e))?;
        file.sync_all()
            .map_err(|e| format!("Failed to flush backup to disk: {}", e))?;
    }
    std::fs::rename(&tmp_path, path).map_err(|e| format!("Failed to finalise backup file: {}", e))?;
    Ok(())
}

/// Copy `photos/` and `library/` out of the app data dir, next to the backup.
pub fn export_files(app_data: &std::path::Path, backup_path: &str) -> FileCopySummary {
    let dest_root = companion_dir(backup_path);
    let mut sum = FileCopySummary::default();
    for dir in BACKUP_FILE_DIRS {
        copy_tree(&app_data.join(dir), &dest_root.join(dir), &mut sum);
    }
    sum
}

/// Copy them back in. Existing files are overwritten by the backup's copy —
/// unlike table rows, a file of the same name at the same path IS the same
/// artefact, and half-restoring a document is worse than replacing it.
pub fn import_files(app_data: &std::path::Path, backup_path: &str) -> FileCopySummary {
    let src_root = companion_dir(backup_path);
    let mut sum = FileCopySummary::default();
    if !src_root.exists() {
        sum.errors.push(format!(
            "no companion folder at {} — documents and site photos were not restored",
            src_root.display()
        ));
        return sum;
    }
    for dir in BACKUP_FILE_DIRS {
        copy_tree(&src_root.join(dir), &app_data.join(dir), &mut sum);
    }
    sum
}

/// Outcome of a restore, per table.
///
/// `skipped` and `failed` are deliberately separate. The first version folded
/// them together, and a drill against a real database then reported "1445
/// already present" for rows that had in fact been REJECTED. A restore that
/// quietly loses rows while reporting a friendly number is the same failure as
/// the backup that omitted every register — it just moves to the other end of
/// the round trip.
#[derive(Debug, Default)]
pub struct RestoreSummary {
    /// Rows written.
    pub inserted: u64,
    /// Rows whose id was already present — the additive, idempotent case.
    pub skipped: u64,
    /// Rows SQLite refused. Never silent: the caller must surface these.
    pub failed: u64,
    /// Per table: (name, inserted, skipped, failed).
    pub tables: Vec<(String, u64, u64, u64)>,
    /// Tables in the backup that this build has no schema for.
    pub missing_tables: Vec<String>,
    /// One example error per table that had failures, for the log.
    pub failures: Vec<String>,
    /// `table.column` entries the restore file carried that this build's schema
    /// does not have. Skipped, never executed, and reported — a column name in a
    /// restore file is data, not code (see `insert_row`).
    pub ignored_columns: Vec<String>,
    /// Stage 2E (F6) — camelCase field names (`geminiApiKey`, …) of
    /// machine-bound credentials that landed but do not decrypt under
    /// THIS machine's derivation context — a portable restore succeeding
    /// does not mean every secret came with it. Checked here, not
    /// inferred from the backup file, because decryptability can only be
    /// known after the row has actually landed in this database.
    pub credentials_need_reentry: Vec<String>,
}

/// Insert every row in the envelope, skipping rows whose id already exists.
///
/// `INSERT OR IGNORE` makes a restore additive and repeatable: running it twice
/// changes nothing the second time, and restoring into a populated database
/// preserves what is already there rather than overwriting a live project.
///
/// Foreign keys are suspended for the duration because a generic dump has no
/// dependency order — a task would otherwise be rejected for arriving before its
/// project. The caller re-enables them and runs `foreign_key_check`.
pub fn restore(conn: &Connection, data: &Value) -> Result<RestoreSummary, String> {
    let tables = data
        .get("tables")
        .and_then(|v| v.as_object())
        .ok_or("Backup file has no 'tables' section")?;

    let existing = all_table_names(conn)?;
    let mut sum = RestoreSummary::default();

    // Rows that could not go in on the first pass, kept for a retry.
    let mut deferred: Vec<(String, &Map<String, Value>)> = Vec::new();

    // The schema's own column list per table, read once. This is the whitelist
    // the restore file is measured against — see `insert_row`.
    let mut columns_of: std::collections::HashMap<String, Vec<String>> = std::collections::HashMap::new();

    for (table, rows) in tables {
        let rows = match rows.as_array() {
            Some(r) => r,
            None => continue,
        };
        if !existing.iter().any(|t| t == table) {
            // A backup from a newer schema than this build knows about.
            sum.missing_tables.push(table.clone());
            continue;
        }
        let columns = match columns_of.get(table) {
            Some(c) => c.clone(),
            None => {
                let c = table_columns(conn, table)?;
                columns_of.insert(table.clone(), c.clone());
                c
            }
        };

        let mut ins = 0u64;
        let mut skp = 0u64;
        for row in rows {
            let obj = match row.as_object() {
                Some(o) => o,
                None => continue,
            };
            if obj.is_empty() {
                continue;
            }
            match insert_row(conn, table, &columns, obj, &mut sum.ignored_columns) {
                Ok(true) => ins += 1,
                Ok(false) => skp += 1,
                Err(_) => deferred.push((table.clone(), obj)),
            }
        }
        sum.inserted += ins;
        sum.skipped += skp;
        sum.tables.push((table.clone(), ins, skp, 0));
    }

    // ── Second pass ────────────────────────────────────────────────────────
    //
    // A generic dump has no dependency order — tables come out of
    // `sqlite_master` alphabetically, so `ai_conversations` is inserted long
    // before `projects`. With foreign keys enforced, every child row therefore
    // fails on the first pass. A drill against a real database rejected **1,444
    // rows** that way: 12 change orders, 41 notes, 51 documents, 18 email-intel
    // rows — real work, silently gone.
    //
    // The command that calls this disables foreign keys for the duration, which
    // hides the problem there. Relying on that is exactly the kind of caller
    // obligation that gets forgotten by the next caller, so `restore` fixes it
    // itself: retry the deferred rows once, by which time every parent has been
    // inserted. Anything that still fails is a genuine problem and is reported.
    //
    // ONE retry is not enough for a chain deeper than two. 3.69.1's drill, on a
    // copy holding a real artifact, rejected every revision and publication:
    // `artifact_publications` < `artifact_revisions` < `artifacts` < `projects`
    // alphabetically, so on the single retry the revisions were tried before
    // their artifact had landed. Retry until a pass makes no progress — each
    // pass inserts at least one row or ends, so this terminates.
    if !deferred.is_empty() {
        let mut still_failing: Vec<(String, String)> = Vec::new();
        let mut pending = deferred;
        loop {
            let before = pending.len();
            let mut next: Vec<(String, &Map<String, Value>)> = Vec::new();
            let mut errors: Vec<(String, String)> = Vec::new();
            for (table, obj) in pending {
                let columns = columns_of.get(&table).cloned().unwrap_or_default();
                match insert_row(conn, &table, &columns, obj, &mut sum.ignored_columns) {
                    Ok(true) => {
                        sum.inserted += 1;
                        if let Some(e) = sum.tables.iter_mut().find(|(t, _, _, _)| *t == table) {
                            e.1 += 1;
                        }
                    }
                    Ok(false) => {
                        sum.skipped += 1;
                        if let Some(e) = sum.tables.iter_mut().find(|(t, _, _, _)| *t == table) {
                            e.2 += 1;
                        }
                    }
                    Err(e) => {
                        errors.push((table.clone(), e));
                        next.push((table, obj));
                    }
                }
            }
            if next.is_empty() || next.len() == before {
                for (table, _) in &next {
                    sum.failed += 1;
                    if let Some(entry) = sum.tables.iter_mut().find(|(t, _, _, _)| t == table) {
                        entry.3 += 1;
                    }
                }
                still_failing = errors;
                break;
            }
            pending = next;
        }
        // One example per table, so the log names the cause without repeating
        // the same message a thousand times.
        let mut seen: Vec<String> = Vec::new();
        for (table, err) in still_failing {
            if seen.contains(&table) {
                continue;
            }
            let n = sum
                .tables
                .iter()
                .find(|(t, _, _, _)| *t == table)
                .map(|e| e.3)
                .unwrap_or(0);
            sum.failures.push(format!("{} ({} row(s)): {}", table, n, err));
            seen.push(table);
        }
    }

    // Stage 2E (F6) — truthful restore status: a portable restore can
    // succeed completely (every row landed, `sum.failed == 0`) while a
    // machine-bound credential is now unreadable, because the encryption
    // salt lives outside the app's own data directory and is never part
    // of any backup (see `encryption::get_salt_file_path`). Checked only
    // if `settings` actually exists in this database — degrades to "no
    // credentials need re-entry" correctly if the backup predates the
    // settings table or didn't include it, since the row already present
    // was created on this machine.
    if existing.iter().any(|t| t == "settings") {
        const SECRET_COLUMNS: &[(&str, &str)] = &[
            ("gemini_api_key", "geminiApiKey"),
            ("open_router_api_key", "openRouterApiKey"),
            ("anthropic_api_key", "anthropicApiKey"),
            ("openai_api_key", "openaiApiKey"),
        ];
        for (column, label) in SECRET_COLUMNS {
            let value: Option<String> = conn
                .query_row(&format!("SELECT {} FROM settings WHERE id = 1", column), [], |r| r.get(0))
                .ok()
                .flatten();
            if let Some(v) = value {
                if !v.is_empty() && crate::encryption::is_encryption_sentinel(&crate::encryption::decrypt_field(&v)) {
                    sum.credentials_need_reentry.push(label.to_string());
                }
            }
        }
    }

    Ok(sum)
}

/// Quote a SQLite identifier: an embedded `"` becomes `""`.
///
/// Every identifier this module interpolates comes from `sqlite_master` (ours)
/// or from a restore file (NOT ours). A crafted column key containing a quote
/// could otherwise close the quoted identifier and change the INSERT statement.
fn quote_ident(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

/// The real columns of `table`, from the schema itself.
///
/// The restore path used the backup file's JSON keys as column names verbatim.
/// The TABLE name was already validated against `sqlite_master`, but the column
/// names were not, so a hostile or hand-edited backup could name a column
/// `id") VALUES ('x'); --` and land it inside the generated statement. Reading
/// the allowed set from `PRAGMA table_info` makes the whitelist the schema, not
/// the file, and `quote_ident` covers the quoting on top of it.
fn table_columns(conn: &Connection, table: &str) -> Result<Vec<String>, String> {
    let mut stmt = conn
        .prepare(&format!("PRAGMA table_info({})", quote_ident(table)))
        .map_err(|e| format!("{}: {}", table, e))?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(1))
        .map_err(|e| format!("{}: {}", table, e))?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| format!("{}: {}", table, e))?);
    }
    Ok(out)
}

/// Insert one row. `Ok(true)` wrote it, `Ok(false)` means the id was already
/// present and this table is additive, `Err` is a real rejection.
///
/// Columns the target table does not have are SKIPPED and reported through
/// `ignored` (as `table.column`) rather than executed — a backup written by a
/// newer schema must still restore everything this build can hold, and must say
/// what it could not.
///
/// Config singletons (see `REPLACE_ON_RESTORE`) use `INSERT OR REPLACE`, because
/// migrations seed a placeholder for them and `OR IGNORE` would silently discard
/// the backup's real values.
fn insert_row(
    conn: &Connection,
    table: &str,
    columns: &[String],
    obj: &Map<String, Value>,
    ignored: &mut Vec<String>,
) -> Result<bool, String> {
    let mut cols: Vec<&String> = Vec::new();
    for key in obj.keys() {
        if columns.iter().any(|c| c == key) {
            cols.push(key);
        } else {
            let note = format!("{}.{}", table, key);
            if !ignored.contains(&note) {
                ignored.push(note);
            }
        }
    }
    if cols.is_empty() {
        return Err(format!("{}: no column this build knows about", table));
    }

    let placeholders: Vec<String> = (1..=cols.len()).map(|i| format!("?{}", i)).collect();
    let verb = if replaces_on_restore(table) { "REPLACE" } else { "IGNORE" };
    let sql = format!(
        "INSERT OR {} INTO {} ({}) VALUES ({})",
        verb,
        quote_ident(table),
        cols.iter()
            .map(|c| quote_ident(c))
            .collect::<Vec<_>>()
            .join(","),
        placeholders.join(",")
    );
    let values: Vec<rusqlite::types::Value> = cols.iter().map(|c| json_to_sql(&obj[*c])).collect();
    let params: Vec<&dyn rusqlite::ToSql> = values.iter().map(|v| v as &dyn rusqlite::ToSql).collect();

    conn.execute(&sql, params.as_slice())
        .map(|n| n > 0)
        .map_err(|e| e.to_string())
}

/// Is this envelope the generic v2 shape, or the legacy hand-listed one?
pub fn is_v2(data: &Value) -> bool {
    data.get("tables").and_then(|v| v.as_object()).is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Build a database with the real migrations applied, in memory.
    fn migrated_db() -> Connection {
        let conn = Connection::open_in_memory().expect("open");
        crate::database::run_migrations(&conn).expect("migrate");
        conn
    }

    /// A restore file can name a column the schema does not have — and a
    /// hand-edited one can name it `id") VALUES (…)`.
    ///
    /// The table name was always validated against `sqlite_master`; the COLUMN
    /// names were interpolated straight into `INSERT … ({cols})`. The columns
    /// are now filtered against the real schema and quote-escaped, and anything
    /// dropped is reported rather than executed. This test drives the real
    /// `restore()` with a hostile column and asserts the row still lands with
    /// the columns that exist, that nothing extra was written, and that the
    /// skipped column is named in the summary.
    #[test]
    fn restore_refuses_columns_the_schema_does_not_have() {
        let conn = migrated_db();
        conn.execute(
            "INSERT OR IGNORE INTO projects (id, name, status, created_at, updated_at) VALUES ('p1','Real','active',0,0)",
            [],
        )
        .unwrap();

        let hostile_column = "name\") VALUES ('p1','evil'); --";
        let envelope = serde_json::json!({
            "version": 2,
            "tables": {
                "projects": [
                    {
                        "id": "p2",
                        "name": "Restored name",
                        "status": "active",
                        "created_at": 0,
                        "updated_at": 0,
                        hostile_column: "whatever",
                    }
                ]
            }
        });

        let sum = restore(&conn, &envelope).expect("restore runs");

        // The row was written with the real columns and the real value.
        let name: String = conn
            .query_row("SELECT name FROM projects WHERE id = 'p2'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(name, "Restored name");
        // Exactly the two intended projects exist — the hostile column did not
        // add a row, and no other table was touched.
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM projects", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 2, "a crafted column name must not change what is written");
        // And it is visible in the summary, not silently dropped.
        assert!(
            sum.ignored_columns.iter().any(|c| c.starts_with("projects.name")),
            "the skipped column must be reported: {:?}",
            sum.ignored_columns
        );
        assert_eq!(sum.failed, 0);
    }

    /// The quoting helper is the second layer: even a column the schema HAS can
    /// carry a quote, and it must come back a literal `""` rather than closing
    /// the identifier.
    #[test]
    fn identifiers_are_quote_escaped() {
        assert_eq!(quote_ident("plain"), "\"plain\"");
        assert_eq!(quote_ident("we\"ird"), "\"we\"\"ird\"");
    }

    /// The guard that makes F1 unrepeatable.
    ///
    /// Coverage is derived from `sqlite_master`, so a table added in a future
    /// migration is backed up automatically. This asserts the derivation is
    /// actually wired up — every real table is either dumped or carries a
    /// written reason for being left out. Adding a table and forgetting the
    /// backup is no longer possible; deliberately excluding one still requires
    /// saying why, in the file.
    #[test]
    fn coverage_is_derived_from_the_schema() {
        let conn = migrated_db();
        let all = all_table_names(&conn).unwrap();
        assert!(
            all.len() > 40,
            "expected the full schema, found {} tables",
            all.len()
        );

        let backed = backed_up_table_names(&conn).unwrap();
        for t in &all {
            let dumped = backed.contains(t);
            let excused = is_excluded(t).is_some();
            assert!(
                dumped ^ excused,
                "table '{}' is neither backed up nor explicitly excluded",
                t
            );
        }
    }

    /// Every register that was silently missing from the old export.
    #[test]
    fn the_registers_that_were_omitted_are_present() {
        let conn = migrated_db();
        let backed = backed_up_table_names(&conn).unwrap();
        for t in [
            "rfis",
            "change_orders",
            "transmittals",
            "project_risks",
            "project_submittals",
            "procurement_packages",
            "procurement_bidders",
            "coordination_milestones",
            "coordination_interfaces",
            "coordination_readiness",
            "email_intel",
            "meeting_minutes",
            "project_contacts",
            "project_deliverables",
            "project_disciplines",
            "project_finance_rows",
            "atlas_memory",
            "scheduled_intents",
            "entity_links",
            "cost_estimates",
            "project_health_history",
            "workflow_rules",
            // Photo records lived in localStorage until v27, so no backup held them.
            "site_photos",
        ] {
            assert!(
                backed.contains(&t.to_string()),
                "'{}' is missing from the backup — this is exactly the bug F1 described",
                t
            );
        }
    }

    /// Export, wipe, import, and confirm the rows come back — including the
    /// Icelandic text and the money, which is what the registers are for.
    #[test]
    fn round_trips_a_populated_database() {
        let src = migrated_db();
        src.execute(
            "INSERT INTO projects (id,name,description,type,status,budget,color,created_at,updated_at)
             VALUES ('p1','Menningarhúsið í Skagafirði','Þakvinna','general','active',486500000.0,'#3b82f6',1,1)",
            [],
        )
        .unwrap();
        src.execute(
            "INSERT INTO rfis (id,project_id,rfi_number,subject,status,priority,created_at,updated_at)
             VALUES ('r1','p1','RFI-004','Loftræsing í varðveisluhúsi','under_review','high',1,1)",
            [],
        )
        .unwrap();
        src.execute(
            "INSERT INTO project_risks (id,project_id,title,likelihood,impact,risk_score,status,created_at,updated_at)
             VALUES ('k1','p1','Mikil vexti á fjárfærslum',5,5,25,'mitigating',1,1)",
            [],
        )
        .unwrap();

        let envelope = collect(&src).unwrap();
        assert_eq!(envelope["format"], BACKUP_FORMAT);
        assert!(is_v2(&envelope));

        let dst = migrated_db();
        let sum = restore(&dst, &envelope).unwrap();
        assert!(sum.inserted >= 3, "inserted {}", sum.inserted);
        assert!(
            sum.missing_tables.is_empty(),
            "unknown tables: {:?}",
            sum.missing_tables
        );

        let name: String = dst
            .query_row("SELECT name FROM projects WHERE id='p1'", [], |r| r.get(0))
            .expect("project restored");
        assert_eq!(name, "Menningarhúsið í Skagafirði");

        let budget: f64 = dst
            .query_row("SELECT budget FROM projects WHERE id='p1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(budget, 486_500_000.0, "money must survive the round trip");

        let subject: String = dst
            .query_row("SELECT subject FROM rfis WHERE id='r1'", [], |r| r.get(0))
            .expect("RFI restored — the old export dropped this register entirely");
        assert_eq!(subject, "Loftræsing í varðveisluhúsi");

        // `mitigating` is an OPEN risk. It must survive verbatim; normalising it
        // on the way through is how the register came to read "0 open".
        let status: String = dst
            .query_row("SELECT status FROM project_risks WHERE id='k1'", [], |r| {
                r.get(0)
            })
            .expect("risk restored");
        assert_eq!(status, "mitigating");
    }

    /// A restore must be repeatable and must never overwrite live rows.
    #[test]
    fn restore_is_idempotent_and_non_destructive() {
        let src = migrated_db();
        src.execute(
            "INSERT INTO projects (id,name,type,status,created_at,updated_at)
             VALUES ('p1','Original','general','active',1,1)",
            [],
        )
        .unwrap();
        let envelope = collect(&src).unwrap();

        let dst = migrated_db();
        dst.execute(
            "INSERT INTO projects (id,name,type,status,created_at,updated_at)
             VALUES ('p1','Live edit that must not be clobbered','general','active',1,1)",
            [],
        )
        .unwrap();

        let first = restore(&dst, &envelope).unwrap();
        let second = restore(&dst, &envelope).unwrap();

        // `settings` is replaced by design (see REPLACE_ON_RESTORE), so the
        // global count is 1. What this test is about is the PROJECT: a live row
        // must never be overwritten by a restore.
        let projects_inserted = |s: &RestoreSummary| {
            s.tables
                .iter()
                .find(|(t, _, _, _)| t == "projects")
                .map(|(_, i, _, _)| *i)
                .unwrap_or(0)
        };
        assert_eq!(projects_inserted(&first), 0, "existing id must be skipped, not replaced");
        assert_eq!(projects_inserted(&second), 0, "second run must change nothing");

        let name: String = dst
            .query_row("SELECT name FROM projects WHERE id='p1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(name, "Live edit that must not be clobbered");
    }

    /// Tables come out of `sqlite_master` alphabetically, so a child is
    /// inserted long before its parent — `ai_conversations` before `projects`.
    /// With foreign keys enforced, every child row fails on the first pass.
    ///
    /// A drill against a real database rejected **1,444 rows** that way: 12
    /// change orders, 41 notes, 51 documents, 18 email-intel rows. Real work,
    /// silently gone, while the summary reported them as "already present".
    ///
    /// The import command disables foreign keys for the duration, which hid it
    /// there. `restore` must not depend on the caller remembering that, so it
    /// retries deferred rows itself. This asserts the retry works with foreign
    /// keys fully ON — a stronger condition than the real path.
    /// Found by the 3.69.1 drill on a copy holding a real artifact: a chain
    /// three deep, every child sorting BEFORE its parent, lost every revision
    /// and publication on a single retry.
    #[test]
    fn a_three_level_chain_restores_whole() {
        let src = migrated_db();
        src.execute_batch(
            "INSERT INTO projects (id,name,type,status,created_at,updated_at)
               VALUES ('p1','Framleiðslugólf','general','active',1,1);
             INSERT INTO artifacts (id,project_id,title,current_revision_id,created_at,updated_at)
               VALUES ('a1','p1','Framkvæmdaáætlun','r2',1,1);
             INSERT INTO artifact_revisions (id,artifact_id,revision_number,blocks_json,created_at)
               VALUES ('r1','a1',1,'[]',1), ('r2','a1',2,'[]',2);
             INSERT INTO artifact_publications (id,artifact_id,revision_id,revision_number,document_revision,format,created_at)
               VALUES ('pub1','a1','r1',1,'01','docx',1);",
        )
        .unwrap();
        let envelope = collect(&src).unwrap();
        let keys: Vec<&String> = envelope["tables"].as_object().unwrap().keys().collect();
        let pos = |name: &str| keys.iter().position(|k| *k == name).unwrap();
        assert!(
            pos("artifact_publications") < pos("artifact_revisions")
                && pos("artifact_revisions") < pos("artifacts")
                && pos("artifacts") < pos("projects"),
            "fixture is pointless unless every child comes before its parent"
        );

        let dst = migrated_db();
        dst.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        let sum = restore(&dst, &envelope).unwrap();
        assert_eq!(sum.failed, 0, "rejected rows: {:?}", sum.failures);
        let count = |sql: &str| dst.query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap();
        assert_eq!(count("SELECT COUNT(*) FROM artifact_revisions"), 2);
        assert_eq!(count("SELECT COUNT(*) FROM artifact_publications"), 1);
        assert_eq!(count("SELECT COUNT(*) FROM artifacts"), 1);
    }

    #[test]
    fn a_child_row_restored_before_its_parent_still_lands() {
        let src = migrated_db();
        src.execute(
            "INSERT INTO projects (id,name,type,status,created_at,updated_at)
             VALUES ('p1','Menningarhúsið','general','active',1,1)",
            [],
        )
        .unwrap();
        // `change_orders` sorts BEFORE `projects`, so it is inserted first.
        src.execute(
            "INSERT INTO change_orders (id,project_id,co_number,title,status,created_at,updated_at)
             VALUES ('c1','p1','CO-009','Aukaverk í kjallara','submitted',1,1)",
            [],
        )
        .unwrap();

        let envelope = collect(&src).unwrap();
        let keys: Vec<&String> = envelope["tables"].as_object().unwrap().keys().collect();
        let co = keys.iter().position(|k| *k == "change_orders").unwrap();
        let pr = keys.iter().position(|k| *k == "projects").unwrap();
        assert!(co < pr, "fixture is pointless unless the child comes first");

        let dst = migrated_db();
        dst.execute_batch("PRAGMA foreign_keys = ON;").unwrap();

        let sum = restore(&dst, &envelope).unwrap();
        assert_eq!(
            sum.failed, 0,
            "rows were rejected: {:?}",
            sum.failures
        );

        let title: String = dst
            .query_row("SELECT title FROM change_orders WHERE id='c1'", [], |r| r.get(0))
            .expect("the change order was lost — it was inserted before its project");
        assert_eq!(title, "Aukaverk í kjallara");
    }

    /// A row whose parent genuinely does not exist anywhere must be REPORTED,
    /// not absorbed. Reporting a friendly number while losing data is the same
    /// failure as the backup that omitted every register, at the other end of
    /// the round trip.
    #[test]
    fn a_genuinely_orphaned_row_is_reported_not_swallowed() {
        let dst = migrated_db();
        dst.execute_batch("PRAGMA foreign_keys = ON;").unwrap();

        let envelope = serde_json::json!({
            "format": BACKUP_FORMAT,
            "tables": {
                "change_orders": [{
                    "id": "c9", "project_id": "does-not-exist", "co_number": "CO-001",
                    "title": "Munaðarlaus", "status": "draft",
                    "created_at": 1, "updated_at": 1
                }]
            }
        });

        let sum = restore(&dst, &envelope).unwrap();
        assert_eq!(sum.inserted, 0);
        assert_eq!(sum.failed, 1, "an orphan must count as failed, never as skipped");
        assert_eq!(sum.skipped, 0, "a rejection is not 'already present'");
        assert!(
            sum.failures.iter().any(|f| f.contains("change_orders")),
            "the failure must name its table: {:?}",
            sum.failures
        );
    }
    /// Restoring must bring back the user's CONFIGURATION, not silently keep
    /// the placeholder a fresh install seeds.
    ///
    /// Found by running the drill against a real exported backup: 4,164 of 4,165
    /// rows restored, and the one that did not was `settings`. `run_migrations`
    /// seeds a default row (`INSERT OR IGNORE INTO settings (id, updated_at)
    /// VALUES (1, ...)`), so on every fresh install the placeholder is already
    /// there, the backup's real row collides with it, and `INSERT OR IGNORE`
    /// discards it — theme, language, AI provider, every model choice, the
    /// encrypted API keys and the backup preferences all stay at defaults while
    /// the restore reports success. The app looks recovered and is configured as
    /// a fresh install.
    #[test]
    fn a_restore_brings_back_configuration_not_the_placeholder() {
        let src = migrated_db();
        src.execute(
            "UPDATE settings SET theme='dark', language='is', ai_provider='openrouter',
             open_router_api_key='enc:xxxx', open_router_model='google/gemini-3.1-flash-lite'
             WHERE id=1",
            [],
        )
        .unwrap();
        let envelope = collect(&src).unwrap();

        // A FRESH install: migrations have already seeded the placeholder row.
        let dst = migrated_db();
        let seeded: i64 = dst
            .query_row("SELECT COUNT(*) FROM settings", [], |r| r.get(0))
            .unwrap();
        assert_eq!(
            seeded, 1,
            "the fixture is pointless unless migrations seed a settings row"
        );
        let before: String = dst
            .query_row("SELECT theme FROM settings WHERE id=1", [], |r| r.get(0))
            .unwrap();
        assert_ne!(before, "dark", "the placeholder already matches — nothing to prove");

        let sum = restore(&dst, &envelope).unwrap();
        assert_eq!(sum.failed, 0, "{:?}", sum.failures);

        let (theme, lang, provider, key, model): (String, String, String, Option<String>, Option<String>) =
            dst.query_row(
                "SELECT theme, language, ai_provider, open_router_api_key, open_router_model
                 FROM settings WHERE id=1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .unwrap();

        assert_eq!(theme, "dark", "theme was not restored");
        assert_eq!(lang, "is", "language was not restored");
        assert_eq!(provider, "openrouter", "AI provider was not restored");
        assert_eq!(key.as_deref(), Some("enc:xxxx"), "the API key was not restored");
        assert_eq!(
            model.as_deref(),
            Some("google/gemini-3.1-flash-lite"),
            "the model choice was not restored"
        );

        // Still exactly one settings row — REPLACE must not duplicate it.
        let n: i64 = dst
            .query_row("SELECT COUNT(*) FROM settings", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 1);
    }

    /// The replace rule is for singleton CONFIG and whole-document key/value
    /// state only. Applying it to a register would silently overwrite the newer
    /// of two edits on a live database.
    #[test]
    fn only_config_singletons_are_replaced() {
        assert_eq!(REPLACE_ON_RESTORE, &["settings", "app_state"]);
        for t in [
            "projects",
            "tasks",
            "rfis",
            "change_orders",
            "notes",
            "project_risks",
            "artifacts",
            "artifact_revisions",
            "artifact_publications",
            "communications",
        ] {
            assert!(
                !REPLACE_ON_RESTORE.contains(&t),
                "{} is user data — a restore must never overwrite it",
                t
            );
        }
    }

    /// A whole-document `app_state` key must SURVIVE a restore onto a machine
    /// that has already written that key.
    ///
    /// Found by the independent review of 3.71.0. `app_state` holds one row per
    /// key and the whole document in `value`, so under `INSERT OR IGNORE` the
    /// local row won and the backup's was counted as *skipped* — "already
    /// present". The capability card then advertised a "Last checked" date for a
    /// record the restore had discarded. Non-vacuous by construction: revert
    /// `app_state` out of `REPLACE_ON_RESTORE` and the last assertion fails.
    #[test]
    fn an_app_state_document_is_restored_over_the_local_one() {
        let src = migrated_db();
        let from_backup = r#"{"records":[{"targetKey":"openrouter|google/gemini-3.5-flash|","verifiedAt":111}]}"#;
        src.execute(
            "INSERT OR REPLACE INTO app_state (key, value, updated_at) VALUES ('gunnars_notebook_capability_results', ?1, 1)",
            rusqlite::params![from_backup],
        )
        .unwrap();
        // A second key, to prove the whole table is covered and not one row.
        src.execute(
            "INSERT OR REPLACE INTO app_state (key, value, updated_at) VALUES ('gunnars_notebook_projects', '{\"a\":1}', 1)",
            [],
        )
        .unwrap();
        let envelope = collect(&src).unwrap();

        let dst = migrated_db();
        dst.execute(
            "INSERT OR REPLACE INTO app_state (key, value, updated_at) VALUES ('gunnars_notebook_capability_results', '{\"records\":[{\"targetKey\":\"openrouter|other|\",\"verifiedAt\":999}]}', 2)",
            [],
        )
        .unwrap();
        let summary = restore(&dst, &envelope).unwrap();
        assert_eq!(summary.failed, 0, "a replaced document must never be reported as failed");

        let restored: String = dst
            .query_row(
                "SELECT value FROM app_state WHERE key = 'gunnars_notebook_capability_results'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        // Exactly one row per key — REPLACE must not duplicate.
        let n: i64 = dst
            .query_row(
                "SELECT COUNT(*) FROM app_state WHERE key = 'gunnars_notebook_capability_results'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(n, 1);
        assert_eq!(restored, from_backup, "the restore kept the LOCAL document and discarded the backup's");
    }

    /// Site photos and documents are the part of a project that SQL cannot
    /// recover. They ride beside the JSON rather than inside it, so this checks
    /// the whole round trip — out of the app data dir, and back into a different
    /// one, with the tree intact.
    #[test]
    fn files_travel_with_the_backup_and_come_home() {
        let root = std::env::temp_dir().join(format!("gn_files_{}", std::process::id()));
        let app_data = root.join("appdata");
        let restored_to = root.join("appdata_restored");
        let backup_json = root.join("gunnars-backup-test.json");
        let _ = std::fs::remove_dir_all(&root);

        // A photo nested under a project, and a generated document.
        let photo_dir = app_data.join("photos").join("proj-1");
        std::fs::create_dir_all(&photo_dir).unwrap();
        std::fs::write(photo_dir.join("þakvinna.jpg"), b"\xFF\xD8\xFFnot-really-a-jpeg").unwrap();
        let lib_dir = app_data.join("library").join("kb-1");
        std::fs::create_dir_all(&lib_dir).unwrap();
        std::fs::write(lib_dir.join("Áfangaskýrsla.md"), "# Skýrsla").unwrap();

        let out = export_files(&app_data, backup_json.to_str().unwrap());
        assert_eq!(out.files, 2, "errors: {:?}", out.errors);
        assert!(out.errors.is_empty(), "{:?}", out.errors);
        assert!(out.bytes > 0);

        // The companion folder is named from the backup, beside it.
        let companion = companion_dir(backup_json.to_str().unwrap());
        assert_eq!(companion.file_name().unwrap(), "gunnars-backup-test-files");
        assert_eq!(companion.parent().unwrap(), root.as_path());

        // Restore into a DIFFERENT app data dir, as a new machine would.
        let back = import_files(&restored_to, backup_json.to_str().unwrap());
        assert_eq!(back.files, 2, "errors: {:?}", back.errors);
        assert!(back.errors.is_empty(), "{:?}", back.errors);

        // The tree, not just the count — a photo restored to the wrong project
        // folder is lost as surely as one not restored at all. Icelandic names
        // must survive too.
        assert!(restored_to.join("photos/proj-1/þakvinna.jpg").exists());
        assert_eq!(
            std::fs::read_to_string(restored_to.join("library/kb-1/Áfangaskýrsla.md")).unwrap(),
            "# Skýrsla"
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    /// 3.79.0 — the canonical bytes of uploaded Notebook image sources are user
    /// content no SQL recovers. They ride beside the JSON exactly like photos
    /// and generated documents, because a restored database that names an
    /// image it no longer holds is the failure this module exists to prevent.
    #[test]
    fn canonical_source_bytes_travel_with_the_backup() {
        let root = std::env::temp_dir().join(format!("gn_srca_{}", std::process::id()));
        let app_data = root.join("appdata");
        let restored_to = root.join("appdata_restored");
        let backup_json = root.join("gunnars-backup-src.json");
        let _ = std::fs::remove_dir_all(&root);

        let sha = "ab".repeat(32);
        let dir = app_data.join("source_assets").join("asset-1");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(format!("{}.png", sha)), b"\x89PNG\r\n\x1a\nfake-bytes").unwrap();

        let out = export_files(&app_data, backup_json.to_str().unwrap());
        assert_eq!(out.files, 1, "errors: {:?}", out.errors);
        assert!(out.errors.is_empty(), "{:?}", out.errors);

        let back = import_files(&restored_to, backup_json.to_str().unwrap());
        assert_eq!(back.files, 1, "errors: {:?}", back.errors);
        assert!(back.errors.is_empty(), "{:?}", back.errors);
        assert_eq!(
            std::fs::read(restored_to.join("source_assets").join("asset-1").join(format!("{}.png", sha))).unwrap(),
            b"\x89PNG\r\n\x1a\nfake-bytes"
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    /// 3.79.24 — the meeting-minutes service copies a meeting's PDF minutes into
    /// `task_attachments/meeting_<recordId>/` through the SAME `task:storeAttachments`
    /// command the task dialogs use, and records the absolute path in
    /// `meeting_minutes.data.files[].storedPath`. Before `task_attachments` was in
    /// `BACKUP_FILE_DIRS`, a "full backup" carried the records and none of the
    /// bytes — a restore produced rows pointing at files a fresh install no
    /// longer held. This is the round trip: the meeting's attachment folder must
    /// travel beside the JSON and come home, tree intact.
    #[test]
    fn meeting_minute_attachments_travel_with_the_backup() {
        let root = std::env::temp_dir().join(format!("gn_attach_{}", std::process::id()));
        let app_data = root.join("appdata");
        let restored_to = root.join("appdata_restored");
        let backup_json = root.join("gunnars-backup-attach.json");
        let _ = std::fs::remove_dir_all(&root);

        // The exact shape `storeMeetingFile` produces: a meeting-scoped folder
        // under task_attachments, holding the signed PDF.
        let meeting_dir = app_data.join("task_attachments").join("meeting_mm-1");
        std::fs::create_dir_all(&meeting_dir).unwrap();
        std::fs::write(meeting_dir.join("fundargerð.pdf"), b"%PDF-1.7 signed minutes").unwrap();
        // A task attachment in a sibling folder must ride along too.
        let task_dir = app_data.join("task_attachments").join("task-42");
        std::fs::create_dir_all(&task_dir).unwrap();
        std::fs::write(task_dir.join("teikning.dwg"), b"DWG-bytes").unwrap();

        assert!(
            BACKUP_FILE_DIRS.contains(&"task_attachments"),
            "task_attachments must be carried; without it the meeting-minutes bytes are lost"
        );

        let out = export_files(&app_data, backup_json.to_str().unwrap());
        assert_eq!(out.files, 2, "errors: {:?}", out.errors);
        assert!(out.errors.is_empty(), "{:?}", out.errors);

        let back = import_files(&restored_to, backup_json.to_str().unwrap());
        assert_eq!(back.files, 2, "errors: {:?}", back.errors);
        assert!(back.errors.is_empty(), "{:?}", back.errors);

        // Bytes AND tree — an Icelandic filename, and the meeting folder name
        // that the record's storedPath refers to.
        assert_eq!(
            std::fs::read(restored_to.join("task_attachments/meeting_mm-1/fundargerð.pdf")).unwrap(),
            b"%PDF-1.7 signed minutes"
        );
        assert_eq!(
            std::fs::read(restored_to.join("task_attachments/task-42/teikning.dwg")).unwrap(),
            b"DWG-bytes"
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    /// Requirement 6 — a restored minutes record's file reference must resolve to
    /// the restored bytes. The reference is an absolute `storedPath` under the
    /// app data directory; a restore onto the SAME install restores the bytes to
    /// that same path, so `Path::new(storedPath).exists()` must hold after the
    /// round trip. (A restore onto a different machine keeps the recorded
    /// absolute path and is the pre-existing task-attachment limitation, recorded
    /// in the module header, not a property this test claims.)
    #[test]
    fn restored_meeting_minute_reference_resolves_to_its_bytes() {
        let root = std::env::temp_dir().join(format!("gn_attach_ref_{}", std::process::id()));
        let app_data = root.join("appdata");
        let backup_json = root.join("gunnars-backup-ref.json");
        let _ = std::fs::remove_dir_all(&root);

        let meeting_dir = app_data.join("task_attachments").join("meeting_mm-7");
        std::fs::create_dir_all(&meeting_dir).unwrap();
        let stored_path = meeting_dir.join("samþykkt.pdf");
        std::fs::write(&stored_path, b"%PDF restored").unwrap();
        let stored_path_str = stored_path.to_string_lossy().replace('\\', "/");

        // The record the service writes: the association in SQL + the bytes on disk.
        let conn = migrated_db();
        conn.execute(
            "INSERT OR IGNORE INTO projects (id, name, status, created_at, updated_at) VALUES ('p1','M-hús','active',0,0)",
            [],
        )
        .unwrap();
        let data = serde_json::json!({
            "subtype": "meeting_minutes",
            "date": "2026-10-01",
            "files": [{ "id": "f-1", "name": "samþykkt.pdf", "storedPath": stored_path_str, "type": "document" }]
        });
        conn.execute(
            "INSERT OR IGNORE INTO meeting_minutes (id, project_id, title, summary, data, created_at, updated_at) \
             VALUES ('mm-7','p1','Fundur','', ?1, 0, 0)",
            [data.to_string()],
        )
        .unwrap();
        let envelope = collect(&conn).unwrap();

        // Export the bytes, then restore BOTH halves into a fresh database and the
        // same root (the app's own restore target).
        export_files(&app_data, backup_json.to_str().unwrap());
        let dst = migrated_db();
        dst.execute(
            "INSERT OR IGNORE INTO projects (id, name, status, created_at, updated_at) VALUES ('p1','M-hús','active',0,0)",
            [],
        )
        .unwrap();
        restore(&dst, &envelope).unwrap();
        import_files(&app_data, backup_json.to_str().unwrap());

        let restored_data: String = dst
            .query_row("SELECT data FROM meeting_minutes WHERE id = 'mm-7'", [], |r| r.get(0))
            .unwrap();
        let parsed: serde_json::Value = serde_json::from_str(&restored_data).unwrap();
        let path = parsed["files"][0]["storedPath"].as_str().expect("storedPath survives");
        assert!(
            std::path::Path::new(path).exists(),
            "the restored reference must resolve to restored bytes: {}",
            path
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    /// Requirement 5 — an OLDER backup has no `task_attachments` companion folder.
    /// Restoring it must succeed (that folder is simply absent — `copy_tree`
    /// returns early), copy what IS there, and report no error.
    #[test]
    fn an_older_backup_without_task_attachments_still_restores() {
        let root = std::env::temp_dir().join(format!("gn_oldbak_{}", std::process::id()));
        let companion = root.join("old-backup-files");
        let restored_to = root.join("appdata_restored");
        let _ = std::fs::remove_dir_all(&root);

        // A pre-3.79.24 companion: photos only, no task_attachments.
        std::fs::create_dir_all(companion.join("photos/proj-1")).unwrap();
        std::fs::write(companion.join("photos/proj-1/a.jpg"), b"jpeg").unwrap();

        let back = import_files(&restored_to, root.join("old-backup.json").to_str().unwrap());
        assert_eq!(back.files, 1, "errors: {:?}", back.errors);
        assert!(back.errors.is_empty(), "a missing optional folder is not an error: {:?}", back.errors);
        assert!(restored_to.join("photos/proj-1/a.jpg").exists());
        // The folder simply does not exist — no empty dir is invented.
        assert!(!restored_to.join("task_attachments").exists());

        let _ = std::fs::remove_dir_all(&root);
    }

    /// Requirement 4 — a crafted symlink in the companion folder must never be
    /// followed, so a restore cannot read an arbitrary file off the machine.
    /// Skipped (not failed) where the OS refuses to create a symlink, which is
    /// the ordinary case for a non-elevated Windows process.
    #[test]
    fn a_symlink_in_the_companion_folder_is_not_followed() {
        let root = std::env::temp_dir().join(format!("gn_symlink_{}", std::process::id()));
        let companion = root.join("evil-backup-files");
        let restored_to = root.join("appdata_restored");
        let outside = root.join("outside-secret.txt");
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(companion.join("task_attachments")).unwrap();
        std::fs::write(&outside, b"SECRET").unwrap();

        #[cfg(windows)]
        let linked = std::os::windows::fs::symlink_file(&outside, companion.join("task_attachments/leak.txt"));
        #[cfg(unix)]
        let linked = std::os::unix::fs::symlink(&outside, companion.join("task_attachments/leak.txt"));

        if linked.is_err() {
            eprintln!("symlink creation unavailable here — skipping the follow check");
            let _ = std::fs::remove_dir_all(&root);
            return;
        }

        let back = import_files(&restored_to, root.join("evil-backup.json").to_str().unwrap());
        assert!(back.errors.is_empty(), "{:?}", back.errors);
        assert!(
            !restored_to.join("task_attachments/leak.txt").exists(),
            "a symlink must not be copied out of the machine"
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    /// A missing companion folder must be REPORTED, never passed over. A restore
    /// that silently recovers the database and none of the documents is the
    /// failure this module exists to prevent, one layer up.
    #[test]
    fn a_missing_companion_folder_is_reported() {
        let root = std::env::temp_dir().join(format!("gn_nofiles_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let backup_json = root.join("lonely-backup.json");

        let back = import_files(&root.join("appdata"), backup_json.to_str().unwrap());
        assert_eq!(back.files, 0);
        assert_eq!(back.errors.len(), 1, "the absence must be stated");
        assert!(
            back.errors[0].contains("were not restored"),
            "the message must say what the user did not get: {}",
            back.errors[0]
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    /// Exporting from an app data dir that has neither folder is not an error —
    /// a project with no photos and no documents is perfectly ordinary.
    #[test]
    fn nothing_to_carry_is_not_a_failure() {
        let root = std::env::temp_dir().join(format!("gn_empty_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();

        let out = export_files(&root.join("appdata"), root.join("b.json").to_str().unwrap());
        assert_eq!(out.files, 0);
        assert!(out.errors.is_empty(), "{:?}", out.errors);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn blobs_survive_as_base64() {
        assert_eq!(
            value_ref_to_json(ValueRef::Blob(&[0xDE, 0xAD, 0xBE, 0xEF])),
            Value::String("base64:3q2+7w==".to_string())
        );
        match json_to_sql(&Value::String("base64:3q2+7w==".to_string())) {
            rusqlite::types::Value::Blob(b) => assert_eq!(b, vec![0xDE, 0xAD, 0xBE, 0xEF]),
            other => panic!("expected a blob, got {:?}", other),
        }
    }

    /// Stage 2E (F6) — a portable restore can succeed completely (every
    /// row lands, `failed == 0`) while a machine-bound credential is now
    /// unreadable. `restore()` must say so.
    #[test]
    fn restore_reports_which_credentials_need_reentry() {
        use crate::encryption::{encrypt_field, set_key_for_test};
        let salt = b"backup-test-fixed-salt-32-bytes";

        set_key_for_test("SRC-PC", "src-user", r"C:\Users\src-user", salt);
        let src = migrated_db();
        src.execute(
            "UPDATE settings SET gemini_api_key = ?1 WHERE id = 1",
            [encrypt_field("sk-real-gemini-secret")],
        ).unwrap();
        let envelope = collect(&src).unwrap();

        // Cross-context restore: the target has never seen this context.
        set_key_for_test("DIFFERENT-PC", "other-user", r"C:\Users\other-user", salt);
        let dst = migrated_db();
        let summary = restore(&dst, &envelope).unwrap();
        assert_eq!(
            summary.credentials_need_reentry,
            vec!["geminiApiKey".to_string()],
            "the credential landed but cannot decrypt under this context — must be reported"
        );

        // Same-context restore: nothing needs re-entry.
        set_key_for_test("SRC-PC", "src-user", r"C:\Users\src-user", salt);
        let dst2 = migrated_db();
        let summary2 = restore(&dst2, &envelope).unwrap();
        assert!(
            summary2.credentials_need_reentry.is_empty(),
            "same context must decrypt cleanly: {:?}",
            summary2.credentials_need_reentry
        );
    }

    /// Phase 4: attachment provenance rides inside an artifact revision's
    /// `source_manifest` JSON — there is no new table to forget. That makes it
    /// automatic for a derived dump, but "automatic" is a claim about the
    /// mechanism, not the result: this seeds a revision whose manifest carries
    /// a real attachment locator, asserts the fixture is NON-VACUOUS before the
    /// round trip, and compares the manifest afterwards — deep-equal, locator
    /// included.
    #[test]
    fn attachment_provenance_survives_backup_and_restore() {
        let conn = migrated_db();
        conn.execute(
            "INSERT OR IGNORE INTO projects (id, name, status, created_at, updated_at) VALUES ('p1','M-hús','active',0,0)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT OR IGNORE INTO artifacts (id, project_id, title, artifact_type, status, template_key, current_revision_id, current_revision_number, published_document_id, created_by, created_at, updated_at) \
             VALUES ('a1','p1','Framkvæmdaáætlun','execution_plan','draft','','r1',1,'','tester',1,1)",
            [],
        )
        .unwrap();
        let manifest = serde_json::json!([
            {
                "sourceType": "communication",
                "sourceId": "comm-1",
                "label": "Structural-note.pdf",
                "at": 1_700_000_000_000i64,
                "note": "attachment read in this conversation",
                "attachment": {
                    "attachmentIndex": 0,
                    "fileName": "Structural-note.pdf",
                    "format": "pdf",
                    "sizeBytes": 20480,
                    "contentSha256": "a".repeat(64),
                    "pages": 2
                }
            }
        ]);
        conn.execute(
            "INSERT OR IGNORE INTO artifact_revisions (id, artifact_id, revision_number, title, blocks_json, change_summary, source_manifest, created_by, created_at) \
             VALUES ('r1','a1',1,'Framkvæmdaáætlun','[]','',?1,'tester',1)",
            rusqlite::params![manifest.to_string()],
        )
        .unwrap();

        // Non-vacuity BEFORE the round trip — the mistake this repo has made
        // is comparing an empty fixture and calling it preserved.
        let before_raw: String = conn
            .query_row(
                "SELECT source_manifest FROM artifact_revisions WHERE id = 'r1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(
            before_raw.contains("Structural-note.pdf") && before_raw.contains("contentSha256"),
            "the fixture itself must carry attachment provenance: {}",
            before_raw
        );
        let before: serde_json::Value = serde_json::from_str(&before_raw).unwrap();

        let envelope = collect(&conn).expect("collect");
        let dumped = envelope["tables"]["artifact_revisions"]
            .as_array()
            .expect("artifact_revisions must be in the derived envelope");
        assert_eq!(dumped.len(), 1, "the seeded revision must be in the envelope");

        let target = migrated_db();
        let sum = restore(&target, &envelope).expect("restore runs");
        assert_eq!(sum.failed, 0, "restore must not reject the revision chain");

        let after_raw: String = target
            .query_row(
                "SELECT source_manifest FROM artifact_revisions WHERE id = 'r1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let after: serde_json::Value = serde_json::from_str(&after_raw).unwrap();
        assert_eq!(before, after, "the manifest — locator included — must survive");
        assert_eq!(after[0]["sourceType"], "communication");
        assert_eq!(after[0]["attachment"]["attachmentIndex"], 0);
        assert_eq!(after[0]["attachment"]["contentSha256"], "a".repeat(64));
        assert_eq!(after[0]["attachment"]["pages"], 2);
    }
}

/// The restore drill — the acceptance test for this module, run against a COPY
/// of a real database rather than synthetic rows.
///
/// Round-tripping fixtures proves the mechanism. It does not prove the thing
/// that actually matters: that a real database, with a real project's registers,
/// real Icelandic text, real money and whatever historical oddities have
/// accumulated in it, survives intact. The OLD backup passed every test it had
/// and still omitted every register.
///
/// Ignored by default and gated on `GNN_DRILL_DB`, because a test that depends on
/// one machine's file has no business failing CI. Point it at a COPY:
///
/// ```text
/// cp "$APPDATA/com.gunnar.notebook/database/gunnars.db" /tmp/copy.db
/// GNN_DRILL_DB=/tmp/copy.db cargo test restore_drill -- --ignored --nocapture
/// ```
#[cfg(test)]
mod restore_drill {
    /// The restore drill — the acceptance test for the backup rewrite.
    ///
    /// Round-tripping synthetic rows in a unit test proves the mechanism. It does
    /// not prove the thing that actually matters: that a **real** database, with a
    /// real project's registers, real Icelandic text, real money and whatever
    /// historical oddities have accumulated in it, survives export and import
    /// intact. The old backup passed every test it had, and still omitted every
    /// register.
    ///
    /// So this drill runs against a copy of a live database. It is `#[ignore]`d by
    /// default and reads its path from `GNN_DRILL_DB`, because a test that depends
    /// on one machine's file has no business failing CI:
    ///
    /// ```text
    /// # ALWAYS point it at a COPY. It opens read-only, but never risk the original.
    /// cp "$APPDATA/com.gunnar.notebook/database/gunnars.db" /tmp/copy.db
    /// GNN_DRILL_DB=/tmp/copy.db cargo test --test restore_drill -- --ignored --nocapture
    /// ```
    ///
    /// What it asserts, in the order a real recovery would fail:
    ///   1. every table in the source is carried;
    ///   2. every row count matches after a restore into an empty database;
    ///   3. the values themselves survive — Icelandic text, money, and the
    ///      statuses whose vocabularies this work spent so long reconciling;
    ///   4. re-running the restore changes nothing.

        use rusqlite::Connection;

    /// Open the drill database read-only so the drill can never write to it, even
    /// if pointed at the original by mistake.
    fn open_source() -> Option<Connection> {
        let path = std::env::var("GNN_DRILL_DB").ok()?;
        let uri = format!("file:{}?mode=ro", path.replace('\\', "/"));
        match Connection::open_with_flags(
            &uri,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_URI,
        ) {
            Ok(c) => Some(c),
            Err(e) => panic!("GNN_DRILL_DB is set but could not be opened read-only: {}", e),
        }
    }

    fn table_names(conn: &Connection) -> Vec<String> {
        let mut stmt = conn
            .prepare(
                "SELECT name FROM sqlite_master
                 WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
            )
            .unwrap();
        let rows = stmt.query_map([], |r| r.get::<_, String>(0)).unwrap();
        rows.map(|r| r.unwrap()).collect()
    }

    fn count(conn: &Connection, table: &str) -> i64 {
        conn.query_row(&format!("SELECT COUNT(*) FROM \"{}\"", table), [], |r| r.get(0))
            .unwrap_or(-1)
    }

    #[test]
    #[ignore = "needs GNN_DRILL_DB pointing at a COPY of a real database"]
    fn a_real_database_survives_export_and_restore() {
        let Some(src) = open_source() else {
            eprintln!("GNN_DRILL_DB not set — skipping");
            return;
        };

        let src_tables = table_names(&src);
        println!("[drill] source has {} tables", src_tables.len());
        assert!(
            src_tables.len() > 40,
            "this does not look like a real Gunnars Notebook database ({} tables)",
            src_tables.len()
        );

        // ── 1. Export ──────────────────────────────────────────────────────────
        let envelope = super::collect(&src).expect("collect");
        let carried: Vec<String> = envelope["tables"]
            .as_object()
            .expect("tables")
            .keys()
            .cloned()
            .collect();

        let excluded: Vec<String> = envelope["excluded"]
            .as_object()
            .expect("excluded")
            .keys()
            .cloned()
            .collect();

        let missing: Vec<&String> = src_tables
            .iter()
            .filter(|t| !carried.contains(t) && !excluded.contains(t))
            .collect();
        assert!(
            missing.is_empty(),
            "tables in the database but neither backed up nor excused: {:?}",
            missing
        );

        let rows = envelope["rowCount"].as_u64().unwrap_or(0);
        println!("[drill] exported {} tables / {} rows", carried.len(), rows);
        assert!(rows > 0, "a real database exported zero rows");

        // ── 2. Restore into an empty database ──────────────────────────────────
        let dst = Connection::open_in_memory().expect("dst");
        crate::database::run_migrations(&dst).expect("migrate dst");
        let summary = super::restore(&dst, &envelope).expect("restore");
        println!(
            "[drill] restored {} rows ({} already present, {} REJECTED)",
            summary.inserted, summary.skipped, summary.failed
        );
        for f in &summary.failures {
            println!("[drill]   rejected: {}", f);
        }
        assert_eq!(
            summary.failed, 0,
            "the restore REJECTED rows — a recovery would silently lose them:
  {}",
            summary.failures.join("
  ")
        );
        assert!(
            summary.missing_tables.is_empty(),
            "the backup carries tables this build cannot hold: {:?}",
            summary.missing_tables
        );

        // ── 3. Every row count matches ─────────────────────────────────────────
        let mut mismatches = Vec::new();
        for t in &carried {
            let before = count(&src, t);
            let after = count(&dst, t);
            if before != after {
                mismatches.push(format!("{}: {} → {}", t, before, after));
            }
        }
        assert!(
            mismatches.is_empty(),
            "row counts changed across the round trip:\n  {}",
            mismatches.join("\n  ")
        );

        // ── 3b. Tables added by a migration the user has just upgraded through ──
        for t in ["site_photos", "app_state", "meeting_intelligence"] {
            if src_tables.iter().any(|s| s == t) {
                println!("[drill]   {:<26} {} rows  (post-upgrade table)", t, count(&src, t));
            } else {
                println!("[drill]   {:<26} MISSING — the migration did not run", t);
            }
        }

        // ── 4. The registers specifically — the ones the old backup dropped ────
        for t in [
            "rfis", "change_orders", "transmittals", "project_risks",
            "project_submittals", "procurement_packages", "coordination_interfaces",
            "email_intel", "meeting_minutes", "project_contacts",
            "project_deliverables", "project_finance_rows",
        ] {
            if !src_tables.iter().any(|s| s == t) {
                continue;
            }
            let n = count(&src, t);
            assert_eq!(count(&dst, t), n, "{} lost rows in the round trip", t);
            if n > 0 {
                println!("[drill]   {:<26} {} rows", t, n);
            }
        }

        // ── 4b. The ARTIFACT chain ─────────────────────────────────────────────
        // Phase 1's obligation: an artifact with revisions, sources, an entity
        // link and a publication must survive with every RELATION intact. Row
        // counts alone would pass while the content of every revision was lost,
        // so this compares the blocks, the manifest, the change summary, the
        // current pointer, the derived document labels and the hashes.
        if src_tables.iter().any(|s| s == "artifacts") && count(&src, "artifacts") == 0 {
            println!("[drill] artifact chain NOT PROVEN — this database holds no artifacts");
        }
        if src_tables.iter().any(|s| s == "artifacts") && count(&src, "artifacts") > 0 {
            let mut checked = 0usize;
            let mut stmt = src
                .prepare(
                    "SELECT id, title, artifact_type, status, current_revision_id, current_revision_number, published_document_id FROM artifacts",
                )
                .expect("prepare artifacts");
            let rows = stmt
                .query_map([], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                        r.get::<_, i64>(5)?,
                        r.get::<_, String>(6)?,
                    ))
                })
                .expect("query artifacts")
                .collect::<Result<Vec<_>, _>>()
                .expect("artifact rows");
            for (id, title, artifact_type, status, rev_id, rev_no, doc_id) in rows {
                let (t2, ty2, st2, rv2, rn2, d2): (String, String, String, String, i64, String) = dst
                    .query_row(
                        "SELECT title, artifact_type, status, current_revision_id, current_revision_number, published_document_id FROM artifacts WHERE id=?1",
                        [&id],
                        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
                    )
                    .unwrap_or_else(|e| panic!("artifact {id} missing after restore: {e}"));
                assert_eq!(
                    (&title, &artifact_type, &status, &rev_id, rev_no, &doc_id),
                    (&t2, &ty2, &st2, &rv2, rn2, &d2),
                    "artifact {id} changed across the round trip"
                );
                let mut revs = src
                    .prepare("SELECT revision_number, blocks_json, source_manifest, change_summary FROM artifact_revisions WHERE artifact_id=?1 ORDER BY revision_number")
                    .expect("prepare revisions");
                let rev_rows = revs
                    .query_map([&id], |r| {
                        Ok((
                            r.get::<_, i64>(0)?,
                            r.get::<_, String>(1)?,
                            r.get::<_, String>(2)?,
                            r.get::<_, String>(3)?,
                        ))
                    })
                    .expect("query revisions")
                    .collect::<Result<Vec<_>, _>>()
                    .expect("revision rows");
                assert!(!rev_rows.is_empty(), "artifact {id} has no revisions in the source");
                for (n, blocks, manifest, summary) in &rev_rows {
                    let (b2, m2, s2): (String, String, String) = dst
                        .query_row(
                            "SELECT blocks_json, source_manifest, change_summary FROM artifact_revisions WHERE artifact_id=?1 AND revision_number=?2",
                            rusqlite::params![&id, n],
                            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                        )
                        .unwrap_or_else(|e| panic!("artifact {id} revision {n} missing after restore: {e}"));
                    assert_eq!(blocks, &b2, "artifact {id} revision {n} CONTENT changed");
                    assert_eq!(manifest, &m2, "artifact {id} revision {n} source manifest changed");
                    assert_eq!(summary, &s2, "artifact {id} revision {n} change summary changed");
                }
                let mut pubs = src
                    .prepare("SELECT document_revision, revision_number, format, content_sha256, bytes, library_path FROM artifact_publications WHERE artifact_id=?1")
                    .expect("prepare publications");
                let pub_rows = pubs
                    .query_map([&id], |r| {
                        Ok((
                            r.get::<_, String>(0)?,
                            r.get::<_, i64>(1)?,
                            r.get::<_, String>(2)?,
                            r.get::<_, String>(3)?,
                            r.get::<_, i64>(4)?,
                            r.get::<_, String>(5)?,
                        ))
                    })
                    .expect("query publications")
                    .collect::<Result<Vec<_>, _>>()
                    .expect("publication rows");
                for (label, num, fmt, sha, bytes, path) in &pub_rows {
                    let (n2, f2, s2, b2, p2): (i64, String, String, i64, String) = dst
                        .query_row(
                            "SELECT revision_number, format, content_sha256, bytes, library_path FROM artifact_publications WHERE artifact_id=?1 AND document_revision=?2",
                            rusqlite::params![&id, label],
                            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
                        )
                        .unwrap_or_else(|e| panic!("artifact {id} publication {label} missing after restore: {e}"));
                    assert_eq!(
                        (num, fmt, sha, bytes, path),
                        (&n2, &f2, &s2, &b2, &p2),
                        "artifact {id} publication {label} changed"
                    );
                }
                checked += 1;
                println!(
                    "[drill]   artifact \"{}\": {} revision(s), {} publication(s) — content, pointer, manifest, labels and hashes identical",
                    title,
                    rev_rows.len(),
                    pub_rows.len()
                );
            }
            assert!(checked > 0, "the drill found artifacts but checked none");
        }

        // ── 5. Values, not just counts ─────────────────────────────────────────
        // A count can match while every field is null. Compare the actual content
        // of the largest project row, which is where Icelandic text and money live.
        if count(&src, "projects") > 0 {
            let (id, name, budget): (String, String, Option<f64>) = src
                .query_row(
                    "SELECT id, name, budget FROM projects ORDER BY COALESCE(budget,0) DESC LIMIT 1",
                    [],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .expect("read source project");
            let (name2, budget2): (String, Option<f64>) = dst
                .query_row("SELECT name, budget FROM projects WHERE id=?1", [&id], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })
                .expect("restored project not found");
            assert_eq!(name, name2, "project name did not survive");
            assert_eq!(budget, budget2, "project budget did not survive");
            println!("[drill] verified project \"{}\" budget={:?}", name2, budget2);
        }

        // Status values must survive VERBATIM. Normalising one on the way through
        // is how a register comes to read "0 open" on a project with live rows.
        for (table, col) in [("project_risks", "status"), ("rfis", "status")] {
            if !src_tables.iter().any(|s| s == table) || count(&src, table) == 0 {
                continue;
            }
            let mut stmt = src
                .prepare(&format!(
                    "SELECT \"{}\", COUNT(*) FROM \"{}\" GROUP BY 1 ORDER BY 1",
                    col, table
                ))
                .unwrap();
            let before: Vec<(String, i64)> = stmt
                .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))
                .unwrap()
                .map(|r| r.unwrap())
                .collect();

            let mut stmt2 = dst
                .prepare(&format!(
                    "SELECT \"{}\", COUNT(*) FROM \"{}\" GROUP BY 1 ORDER BY 1",
                    col, table
                ))
                .unwrap();
            let after: Vec<(String, i64)> = stmt2
                .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))
                .unwrap()
                .map(|r| r.unwrap())
                .collect();

            assert_eq!(before, after, "{}.{} distribution changed", table, col);
            println!("[drill] {}.{} distribution preserved: {:?}", table, col, after);
        }

        // ── 6. Restoring twice changes nothing ─────────────────────────────────
        //
        // Except the config singletons, which are REPLACE by design (see
        // REPLACE_ON_RESTORE) and are re-written every time. The JSON drill was
        // corrected for this when settings restore was fixed; this one was not,
        // so it failed on a database that was otherwise perfectly healthy.
        let again = super::restore(&dst, &envelope).expect("second restore");
        let replaced: u64 = again
            .tables
            .iter()
            .filter(|(t, _, _, _)| super::REPLACE_ON_RESTORE.contains(&t.as_str()))
            .map(|(_, i, _, _)| *i)
            .sum();
        assert_eq!(
            again.inserted - replaced,
            0,
            "a second restore inserted {} non-config rows — it is not idempotent",
            again.inserted - replaced
        );

        println!("[drill] PASS — {} tables, {} rows, round trip clean", carried.len(), rows);
    }

    /// The other half of a recovery: a database that is BEHIND the backup's schema
    /// must still be migrated up and take the data, rather than silently dropping
    /// the tables it does not yet know.
    /// Restore a backup file the USER actually exported, not one this test made.
    ///
    /// The drill above proves collect+restore round-trips a live database. This
    /// proves the artefact that leaves the app — the JSON on their Desktop, written
    /// through the real save path — restores completely. They are different claims:
    /// the envelope could serialise correctly in memory and still be written wrong.
    ///
    /// ```text
    /// GNN_DRILL_JSON=/path/to/gunnars-backup-YYYYMMDD-HHMMSS.json \
    ///   cargo test restore_drill -- --ignored --nocapture
    /// ```
    #[test]
    #[ignore = "needs GNN_DRILL_JSON pointing at an exported backup file"]
    fn an_exported_backup_file_restores_completely() {
        let Ok(path) = std::env::var("GNN_DRILL_JSON") else {
            eprintln!("GNN_DRILL_JSON not set — skipping");
            return;
        };
        let raw = std::fs::read_to_string(&path).expect("read the backup file");
        let envelope: serde_json::Value = serde_json::from_str(&raw).expect("parse the backup file");

        assert!(super::is_v2(&envelope), "not a v2 envelope — the legacy importer handles those");
        let claimed_tables = envelope["tableCount"].as_u64().unwrap_or(0);
        let claimed_rows = envelope["rowCount"].as_u64().unwrap_or(0);
        println!(
            "[drill] file claims {} tables / {} rows, schema v{}",
            claimed_tables,
            claimed_rows,
            envelope["schemaVersion"].as_u64().unwrap_or(0)
        );

        // The header must agree with the body. A count written from a different
        // variable than the data is exactly how a backup reassures you while
        // holding less than it says.
        let tables = envelope["tables"].as_object().expect("tables");
        let actual_rows: u64 = tables
            .values()
            .map(|v| v.as_array().map(|a| a.len() as u64).unwrap_or(0))
            .sum();
        assert_eq!(
            actual_rows, claimed_rows,
            "the header says {} rows but the file contains {}",
            claimed_rows, actual_rows
        );
        assert_eq!(tables.len() as u64, claimed_tables, "tableCount disagrees with the body");

        // Restore into a fresh, fully migrated database.
        let dst = Connection::open_in_memory().expect("dst");
        crate::database::run_migrations(&dst).expect("migrate");
        dst.execute_batch("PRAGMA foreign_keys = ON;").unwrap();

        let summary = super::restore(&dst, &envelope).expect("restore");
        println!(
            "[drill] restored {} rows ({} already present, {} REJECTED)",
            summary.inserted, summary.skipped, summary.failed
        );
        for f in &summary.failures {
            println!("[drill]   rejected: {}", f);
        }
        assert_eq!(
            summary.failed, 0,
            "the restore REJECTED rows — a real recovery would lose them:\n  {}",
            summary.failures.join("\n  ")
        );
        assert!(
            summary.missing_tables.is_empty(),
            "this build has no schema for: {:?}",
            summary.missing_tables
        );
        // Per-table parity FIRST: a shortfall names its table, a wrong total
        // only says a number is off.
        let mut mismatches = Vec::new();
        for (table, rows) in tables {
            let want = rows.as_array().map(|a| a.len() as i64).unwrap_or(0);
            let got: i64 = dst
                .query_row(&format!("SELECT COUNT(*) FROM \"{}\"", table), [], |r| r.get(0))
                .unwrap_or(-1);
            if want != got {
                mismatches.push(format!("{}: file has {}, restored {}", table, want, got));
            } else if want > 0 {
                println!("[drill]   {:<30} {} rows", table, got);
            }
        }
        assert!(mismatches.is_empty(), "per-table shortfall:\n  {}", mismatches.join("\n  "));

        assert_eq!(
            summary.inserted, claimed_rows,
            "restored {} of {} rows",
            summary.inserted, claimed_rows
        );

        // Restoring the same file twice must change nothing — except the config
        // singletons, which are REPLACE by design and are re-written each time.
        let again = super::restore(&dst, &envelope).expect("second restore");
        let replaced: u64 = again
            .tables
            .iter()
            .filter(|(t, _, _, _)| super::REPLACE_ON_RESTORE.contains(&t.as_str()))
            .map(|(_, i, _, _)| *i)
            .sum();
        assert_eq!(
            again.inserted - replaced,
            0,
            "a second restore inserted {} non-config rows",
            again.inserted - replaced
        );

        println!("[drill] PASS — the exported file restores completely and is idempotent");
    }

    /// THE FULL ROUND TRIP, THROUGH THE FILES THE APP ACTUALLY WRITES.
    ///
    /// The two drills above cover the in-memory round trip and a user-supplied
    /// backup file. Neither produces one: 3.66.0's release notes recorded the
    /// practical gap — "the exported-backup half was skipped because the
    /// required input was not available" — so the artifact that leaves the app
    /// was never proved to restore. This closes it end to end and automatically:
    ///
    ///   copy of a real DB → `collect` → `write_backup_file` (the SAME function
    ///   `export_backup` calls) → the JSON **read back off disk** → `restore`
    ///   into a fresh migrated database.
    ///
    /// It also asserts what a recovery must not lose: the lifecycle column v38
    /// added, the register status distributions, communications and proposals
    /// when the source has them, idempotency, zero rejections — and, last, that
    /// the SOURCE file is byte-identical afterwards, because a drill that
    /// mutates the copy it was pointed at teaches the wrong lesson.
    ///
    /// ```text
    /// GNN_DRILL_DB=/path/to/copy.db cargo test backup::restore_drill -- --ignored --nocapture
    /// ```
    #[test]
    #[ignore = "needs GNN_DRILL_DB pointing at a COPY of a real database"]
    fn the_apps_own_export_writes_a_file_that_restores_completely() {
        let Some(src) = open_source() else {
            eprintln!("GNN_DRILL_DB not set — skipping");
            return;
        };
        let source_path = std::env::var("GNN_DRILL_DB").unwrap();
        let hash_before = std::fs::read(&source_path)
            .map(|b| (b.len(), b.iter().fold(0u64, |acc, x| acc.wrapping_mul(31).wrapping_add(*x as u64))))
            .expect("read the source copy");

        let src_tables = table_names(&src);
        let envelope = super::collect(&src).expect("collect");
        let carried: Vec<String> = envelope["tables"].as_object().expect("tables").keys().cloned().collect();
        let rows = envelope["rowCount"].as_u64().unwrap_or(0);
        assert!(rows > 0, "a real database exported zero rows");
        println!("[drill] exported {} tables / {} rows", carried.len(), rows);

        // ── Write it exactly the way the app does, then read the FILE back ────
        let dir = std::env::temp_dir().join(format!("gn-backup-drill-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("create drill dir");
        let backup_path = dir.join("gunnars-backup-drill.json");
        let backup_str = backup_path.to_string_lossy().to_string();
        super::write_backup_file(&backup_str, &envelope).expect("write through the production writer");

        let raw = std::fs::read_to_string(&backup_path).expect("read the written file back");
        assert!(
            !std::path::Path::new(&format!("{}.part", backup_str)).exists(),
            "the .part file was left behind — the rename did not happen"
        );
        let on_disk: serde_json::Value = serde_json::from_str(&raw).expect("parse the written file");
        assert!(super::is_v2(&on_disk), "the writer did not produce a v2 envelope");

        // The header must agree with the body OF THE FILE, not of the value that
        // produced it — that is the whole point of reading it back.
        let file_tables = on_disk["tables"].as_object().expect("tables");
        let file_rows: u64 = file_tables
            .values()
            .map(|v| v.as_array().map(|a| a.len() as u64).unwrap_or(0))
            .sum();
        assert_eq!(
            file_rows,
            on_disk["rowCount"].as_u64().unwrap_or(0),
            "the file's own header disagrees with its own body"
        );
        assert_eq!(file_tables.len() as u64, on_disk["tableCount"].as_u64().unwrap_or(0));
        println!("[drill] the file on disk agrees with itself: {} tables / {} rows", file_tables.len(), file_rows);

        // ── Restore it into a fresh, fully migrated database FILE ─────────────
        let dst_path = dir.join("restored.db");
        let _ = std::fs::remove_file(&dst_path);
        let dst = Connection::open(&dst_path).expect("open a destination database");
        crate::database::run_migrations(&dst).expect("migrate the destination");
        dst.execute_batch("PRAGMA foreign_keys = ON;").unwrap();

        let summary = super::restore(&dst, &on_disk).expect("restore");
        println!(
            "[drill] restored {} rows ({} already present, {} REJECTED)",
            summary.inserted, summary.skipped, summary.failed
        );
        for f in &summary.failures {
            println!("[drill]   rejected: {}", f);
        }
        assert_eq!(
            summary.failed, 0,
            "the restore REJECTED rows — a real recovery would lose them:\n  {}",
            summary.failures.join("\n  ")
        );
        assert!(
            summary.missing_tables.is_empty(),
            "this build has no schema for: {:?}",
            summary.missing_tables
        );

        // Per-table parity between the SOURCE COPY and the restored database.
        let mut mismatches = Vec::new();
        for t in &carried {
            let before = count(&src, t);
            let after = count(&dst, t);
            if before != after {
                mismatches.push(format!("{}: {} → {}", t, before, after));
            } else if before > 0 {
                println!("[drill]   {:<30} {} rows", t, before);
            }
        }
        assert!(mismatches.is_empty(), "row counts changed across the round trip:\n  {}", mismatches.join("\n  "));

        // ── The columns the release added must be carried, not defaulted ──────
        if src_tables.iter().any(|t| t == "projects") {
            let mut stmt = src
                .prepare("SELECT COALESCE(lifecycle, '(null)'), COUNT(*) FROM projects GROUP BY 1 ORDER BY 1")
                .expect("read source lifecycles");
            let before: Vec<(String, i64)> = stmt
                .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))
                .unwrap()
                .map(|r| r.unwrap())
                .collect();
            let mut stmt2 = dst
                .prepare("SELECT COALESCE(lifecycle, '(null)'), COUNT(*) FROM projects GROUP BY 1 ORDER BY 1")
                .expect("read restored lifecycles");
            let after: Vec<(String, i64)> = stmt2
                .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))
                .unwrap()
                .map(|r| r.unwrap())
                .collect();
            assert_eq!(before, after, "projects.lifecycle distribution changed across the round trip");
            println!("[drill] projects.lifecycle preserved: {:?}", after);
        }

        // Register status distributions — verbatim, whatever vocabulary the live
        // database happens to hold. Normalising one on the way through is how a
        // register reads "0 open" on a project with live rows.
        for (table, col) in [
            ("rfis", "status"),
            ("project_risks", "status"),
            ("change_orders", "status"),
            ("project_deliverables", "status"),
            ("tasks", "status"),
        ] {
            if !carried.iter().any(|t| t == table) || count(&src, table) == 0 {
                continue;
            }
            let mut stmt = src
                .prepare(&format!("SELECT \"{}\", COUNT(*) FROM \"{}\" GROUP BY 1 ORDER BY 1", col, table))
                .unwrap();
            let before: Vec<(String, i64)> = stmt
                .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))
                .unwrap()
                .map(|r| r.unwrap())
                .collect();
            let mut stmt2 = dst
                .prepare(&format!("SELECT \"{}\", COUNT(*) FROM \"{}\" GROUP BY 1 ORDER BY 1", col, table))
                .unwrap();
            let after: Vec<(String, i64)> = stmt2
                .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))
                .unwrap()
                .map(|r| r.unwrap())
                .collect();
            assert_eq!(before, after, "{}.{} distribution changed", table, col);
            println!("[drill] {}.{} preserved: {:?}", table, col, after);
        }

        // Communications and proposals, when the source has them: the ledger's
        // exactly-once identity lives in a UNIQUE index that a restore must not
        // fight, and a proposal's dedupe key is what stops a re-analysis from
        // raising the same decision twice.
        for table in ["communications", "atlas_action_proposals", "entity_links", "atlas_activity"] {
            if !carried.iter().any(|t| t == table) {
                continue;
            }
            let n = count(&src, table);
            assert_eq!(count(&dst, table), n, "{} lost rows in the round trip", table);
            println!("[drill]   {:<30} {} rows", table, n);
        }

        // Artifacts (schema v40): a work product is only recoverable if its
        // revision pointer, its revisions' content and its publications all
        // survive — a restored `artifacts` row whose current revision did not
        // come back opens as an empty document.
        if carried.iter().any(|t| t == "artifacts") && count(&src, "artifacts") == 0 {
            // A drill that asserts over an empty table proves nothing, and the
            // one thing it must never do is SAY it proved something. Seed an
            // artifact with revisions and a publication into the copy and run
            // again if this line appears.
            println!("[drill] artifact chain NOT PROVEN — this database holds no artifacts");
        }
        if carried.iter().any(|t| t == "artifacts") && count(&src, "artifacts") > 0 {
            for table in ["artifacts", "artifact_revisions", "artifact_publications"] {
                let n = count(&src, table);
                assert_eq!(count(&dst, table), n, "{} lost rows in the round trip", table);
                println!("[drill]   {:<30} {} rows", table, n);
            }
            let dangling: i64 = dst
                .query_row(
                    "SELECT COUNT(*) FROM artifacts a WHERE NOT EXISTS \
                     (SELECT 1 FROM artifact_revisions r WHERE r.id = a.current_revision_id AND r.artifact_id = a.id)",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(dangling, 0, "{} restored artifact(s) point at a revision that did not come back", dangling);
            let orphan_pubs: i64 = dst
                .query_row(
                    "SELECT COUNT(*) FROM artifact_publications p WHERE NOT EXISTS \
                     (SELECT 1 FROM artifact_revisions r WHERE r.id = p.revision_id)",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(orphan_pubs, 0, "{} restored publication(s) lost the revision they rendered", orphan_pubs);
            let content = |c: &Connection| -> Vec<(String, String, String)> {
                let mut stmt = c
                    .prepare("SELECT id, blocks_json, source_manifest FROM artifact_revisions ORDER BY id")
                    .unwrap();
                let rows = stmt
                    .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                    .unwrap()
                    .map(|r| r.unwrap())
                    .collect();
                rows
            };
            assert!(content(&src) == content(&dst), "artifact revision content or manifests changed in the round trip");
            println!("[drill] artifact revisions, pointers and publications preserved byte-for-byte");
        }

        // Durable user assertions (schema v41): a recovered assertion must keep
        // its four semantic axes, its origin provenance AND its `replaces_id`
        // lineage. Row-count parity alone would report success while a
        // correction chain came back flat (every row active with no replacement).
        if carried.iter().any(|t| t == "project_memory_assertions") {
            let fingerprint = |c: &Connection| -> Vec<String> {
                let mut stmt = c
                    .prepare(
                        "SELECT id, scope, COALESCE(project_id,''), content, origin, source_class,
                                evidence_basis, epistemic, currentness, COALESCE(replaces_id,''),
                                dedupe_key, COALESCE(origin_source_type,''), COALESCE(origin_source_id,''),
                                COALESCE(origin_source_revision,''), COALESCE(origin_excerpt,'')
                         FROM project_memory_assertions ORDER BY id",
                    )
                    .unwrap();
                let rows = stmt
                    .query_map([], |r| {
                        let parts: Vec<String> = (0..15).map(|i| r.get::<_, String>(i).unwrap_or_default()).collect();
                        Ok(parts.join("\u{1f}"))
                    })
                    .unwrap()
                    .map(|r| r.unwrap())
                    .collect();
                rows
            };
            let before = fingerprint(&src);
            let after = fingerprint(&dst);
            assert_eq!(before, after, "assertion fields or lineage changed across the round trip");
            if before.is_empty() {
                println!("[drill] assertion chain NOT PROVEN — this database holds no assertions");
            } else {
                let chain = after.iter().filter(|row| row.split('\u{1f}').nth(9).map(|s| !s.is_empty()).unwrap_or(false)).count();
                println!(
                    "[drill]   {:<30} {} rows ({} correcting another)",
                    "project_memory_assertions",
                    before.len(),
                    chain
                );
            }
        }

        // ── Restoring again changes nothing (except config singletons) ────────
        let again = super::restore(&dst, &on_disk).expect("second restore");
        let replaced: u64 = again
            .tables
            .iter()
            .filter(|(t, _, _, _)| super::REPLACE_ON_RESTORE.contains(&t.as_str()))
            .map(|(_, i, _, _)| *i)
            .sum();
        assert_eq!(
            again.inserted - replaced,
            0,
            "a second restore inserted {} non-config rows — it is not idempotent",
            again.inserted - replaced
        );

        // ── The source copy is untouched ──────────────────────────────────────
        let hash_after = std::fs::read(&source_path)
            .map(|b| (b.len(), b.iter().fold(0u64, |acc, x| acc.wrapping_mul(31).wrapping_add(*x as u64))))
            .expect("re-read the source copy");
        assert_eq!(hash_before, hash_after, "the drill modified the database it was pointed at");

        // Clean up the scratch material this test created.
        let _ = std::fs::remove_file(&backup_path);
        let _ = std::fs::remove_file(&dst_path);
        let _ = std::fs::remove_dir_all(&dir);

        println!(
            "[drill] PASS — the app's own export restores completely, idempotently, with 0 rejected rows"
        );
    }

    #[test]
    #[ignore = "needs GNN_DRILL_DB pointing at a COPY of a real database"]
    fn a_restore_into_an_older_schema_migrates_first() {
        let Some(src) = open_source() else { return };
        let envelope = super::collect(&src).expect("collect");

        // A fresh database that has NOT been migrated at all.
        let dst = Connection::open_in_memory().expect("dst");
        let before = super::restore(&dst, &envelope).expect("restore");
        assert_eq!(
            before.inserted, 0,
            "an unmigrated database should accept nothing, not partially fill"
        );
        assert!(
            !before.missing_tables.is_empty(),
            "every table should be reported as unknown on an unmigrated database"
        );

        // Migrate, then restore: now it must take everything.
        crate::database::run_migrations(&dst).expect("migrate");
        let after = super::restore(&dst, &envelope).expect("restore");
        assert!(after.inserted > 0, "nothing restored after migrating");
        assert!(
            after.missing_tables.is_empty(),
            "still unknown after migrating: {:?}",
            after.missing_tables
        );
        println!("[drill] migrate-then-restore PASS — {} rows", after.inserted);
    }

}
