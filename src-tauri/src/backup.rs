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

/// Outcome of a restore, per table.
#[derive(Debug, Default)]
pub struct RestoreSummary {
    pub inserted: u64,
    pub skipped: u64,
    pub tables: Vec<(String, u64, u64)>,
    pub missing_tables: Vec<String>,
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
            let cols: Vec<&String> = obj.keys().collect();
            let placeholders: Vec<String> =
                (1..=cols.len()).map(|i| format!("?{}", i)).collect();
            let sql = format!(
                "INSERT OR IGNORE INTO \"{}\" ({}) VALUES ({})",
                table,
                cols.iter()
                    .map(|c| format!("\"{}\"", c))
                    .collect::<Vec<_>>()
                    .join(","),
                placeholders.join(",")
            );
            let values: Vec<rusqlite::types::Value> =
                cols.iter().map(|c| json_to_sql(&obj[*c])).collect();
            let params: Vec<&dyn rusqlite::ToSql> =
                values.iter().map(|v| v as &dyn rusqlite::ToSql).collect();

            match conn.execute(&sql, params.as_slice()) {
                Ok(n) if n > 0 => ins += 1,
                Ok(_) => skp += 1,
                // One malformed row must not abandon the rest of the restore.
                Err(_) => skp += 1,
            }
        }
        sum.inserted += ins;
        sum.skipped += skp;
        sum.tables.push((table.clone(), ins, skp));
    }

    Ok(sum)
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

        assert_eq!(first.inserted, 0, "existing id must be skipped, not replaced");
        assert_eq!(second.inserted, 0, "second run must change nothing");

        let name: String = dst
            .query_row("SELECT name FROM projects WHERE id='p1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(name, "Live edit that must not be clobbered");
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
}
