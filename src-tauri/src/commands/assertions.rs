//! Stage 6 — durable user assertions (`project_memory_assertions`, schema v41).
//!
//! WHY THIS MODULE EXISTS, AND WHAT IT IS NOT
//!
//! A user "remember this" had no first-class home: it either became model-owned
//! Minni prose or a manual MemoryVault entry with no provenance and no promotion
//! path. This table is the ONE explicit home for a durable user claim — either
//! deliberately PROMOTED from a real source, or typed directly.
//!
//! It is NOT a second project truth, NOT a generic memory table, NOT conversation
//! persistence and NOT RAG. It stores only what a person chose to keep. The
//! canonical registers/projects/tasks stay truth, and this module adds no write
//! authority anywhere.
//!
//! THE RULES THIS MODULE ENFORCES (architecture §7–§12)
//!
//!   • Only two origins: `user_promoted` and `user_manual`. There is NO `system`
//!     and NO `model` origin, so no autonomous loop, proposal apply or digest can
//!     write here.
//!   • Promotion PRESERVES semantics and never upgrades them: the four Stage-5
//!     axes are copied from the source candidate, and a missing/untrusted axis
//!     becomes `unknown` — never `confirmed`, `current` or `observed`.
//!   • A manual entry fails closed: arbitrary text is `unknown` /
//!     `reported_information` / `unknown` / `unknown`, never `observed` merely
//!     because a person typed it.
//!   • Promotion provenance is mandatory at the schema level and refused earlier
//!     with a human reason: `user_promoted` carries `origin_source_type`,
//!     `origin_source_id` and `origin_excerpt`.
//!   • Scope is PROJECT + GLOBAL only. No conversation scope. A project assertion
//!     belongs to exactly one project (CASCADE) and a global one has no project.
//!   • `replaces_id` is the structural correction lineage: compatible scope, same
//!     project, no self-replace and no cycle. A correction APPENDS a new row; the
//!     prior row's currentness becomes `superseded` and nothing is deleted.
//!   • Retraction is a STATE on the SAME row: `status = 'retracted'`,
//!     `currentness = 'unknown'`. History and provenance survive.
//!
//! The `dedupe_key` formula is owned by the TypeScript repository
//! (`lib/assertions/dedupe.ts`), exactly as `openLoopDedupeKey` is for open
//! loops; the DB's UNIQUE constraint is the final guard. It provides
//! idempotency only — it never decides semantic equivalence.

use crate::database;
use serde::{Deserialize, Serialize};
use tauri::command;

pub const ASSERTION_SCOPES: &[&str] = &["project", "global"];
pub const ASSERTION_ORIGINS: &[&str] = &["user_promoted", "user_manual"];
pub const ASSERTION_STATUSES: &[&str] = &["active", "retracted"];

/// The frozen Stage-5 vocabularies (must match `evidence/types.ts`). Kept here so
/// the command validates against a real member set rather than a free string.
pub const SOURCE_CLASSES: &[&str] = &[
    "application_state",
    "project_evidence",
    "reference_material",
    "work_product",
    "conversation",
    "model_narrative",
    "unknown",
];

pub const EVIDENCE_BASES: &[&str] = &[
    "canonical_application_state",
    "direct_visual_record",
    "direct_site_observation",
    "design_intent",
    "regulatory_requirement",
    "technical_reference",
    "reported_information",
    "user_confirmation",
    "authored_work_product",
    "model_interpretation",
    "historical_precedent",
    "unknown",
];

pub const EVIDENCE_EPISTEMIC: &[&str] = &["confirmed", "observed", "inferred", "tentative", "unknown"];

pub const CURRENTNESS_STATES: &[&str] = &["current", "superseded", "unknown"];

/// The fail-closed default for a manually entered assertion (architecture §11.2).
pub const MANUAL_DEFAULT_SOURCE_CLASS: &str = "unknown";
pub const MANUAL_DEFAULT_EVIDENCE_BASIS: &str = "reported_information";
pub const MANUAL_DEFAULT_EPISTEMIC: &str = "unknown";
pub const MANUAL_DEFAULT_CURRENTNESS: &str = "unknown";

/// The safety bound for lineage traversal. A chain longer than this is either
/// corrupt or cyclic; either way it is refused rather than followed for ever.
const MAX_LINEAGE_DEPTH: usize = 1000;

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn uuid_simple() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

fn str_field(data: &serde_json::Value, key: &str, default: &str) -> String {
    data.get(key)
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| default.to_string())
}

fn opt_str(data: &serde_json::Value, key: &str) -> Option<String> {
    data.get(key)
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// A semantic axis: keep a real vocabulary member, otherwise fail closed to
/// `unknown`. Never coerces an unknown word to a guess.
fn axis_or_unknown(data: &serde_json::Value, key: &str, vocab: &[&str]) -> String {
    let value = data.get(key).and_then(|v| v.as_str()).unwrap_or("").trim();
    if vocab.contains(&value) {
        value.to_string()
    } else {
        "unknown".to_string()
    }
}

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct ProjectMemoryAssertion {
    pub id: String,
    /// `project` | `global`.
    pub scope: String,
    /// Required when `scope = 'project'`; `NULL` for a global assertion.
    pub project_id: Option<String>,
    pub content: String,
    /// `user_promoted` | `user_manual`.
    pub origin: String,
    pub source_class: String,
    pub evidence_basis: String,
    pub epistemic: String,
    pub currentness: String,
    /// `active` | `retracted`.
    pub status: String,
    /// The exact prior assertion this row corrects, if any.
    pub replaces_id: Option<String>,
    /// Deterministic identity (UNIQUE) — idempotency, never equivalence.
    pub dedupe_key: String,
    /// Provenance of a promotion, kept SEPARATE from the semantics above.
    pub origin_source_type: Option<String>,
    pub origin_source_id: Option<String>,
    pub origin_source_revision: Option<String>,
    pub origin_excerpt: Option<String>,
    pub promoted_at: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

fn map_assertion(row: &rusqlite::Row) -> rusqlite::Result<ProjectMemoryAssertion> {
    Ok(ProjectMemoryAssertion {
        id: row.get("id")?,
        scope: row.get("scope")?,
        project_id: row.get("project_id")?,
        content: row.get("content")?,
        origin: row.get("origin")?,
        source_class: row.get("source_class")?,
        evidence_basis: row.get("evidence_basis")?,
        epistemic: row.get("epistemic")?,
        currentness: row.get("currentness")?,
        status: row.get("status")?,
        replaces_id: row.get("replaces_id")?,
        dedupe_key: row.get("dedupe_key")?,
        origin_source_type: row.get("origin_source_type")?,
        origin_source_id: row.get("origin_source_id")?,
        origin_source_revision: row.get("origin_source_revision")?,
        origin_excerpt: row.get("origin_excerpt")?,
        promoted_at: row.get("promoted_at")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

fn read_assertion(
    conn: &rusqlite::Connection,
    id: &str,
) -> Result<Option<ProjectMemoryAssertion>, String> {
    Ok(conn
        .query_row(
            "SELECT * FROM project_memory_assertions WHERE id = ?1",
            [id],
            map_assertion,
        )
        .ok())
}

/// Walk the `replaces_id` chain from `start` and refuse a cycle, a missing link
/// or an over-deep chain. SQLite foreign keys alone cannot express this.
fn assert_lineage_terminates(conn: &rusqlite::Connection, start: &str) -> Result<(), String> {
    let mut seen = std::collections::HashSet::new();
    let mut cursor = Some(start.to_string());
    let mut steps = 0usize;
    while let Some(id) = cursor {
        if !seen.insert(id.clone()) {
            return Err("replacement lineage contains a cycle — refused".to_string());
        }
        steps += 1;
        if steps > MAX_LINEAGE_DEPTH {
            return Err("replacement lineage is too deep — refused".to_string());
        }
        cursor = conn
            .query_row(
                "SELECT replaces_id FROM project_memory_assertions WHERE id = ?1",
                [&id],
                |r| r.get::<_, Option<String>>(0),
            )
            .map_err(|_| "the assertion to replace does not exist".to_string())?;
    }
    Ok(())
}

/// Validate a proposed correction against the frozen lineage rules (§7.1):
/// compatible scope, same project, no self-replace and no cycle.
fn validate_replacement(
    conn: &rusqlite::Connection,
    prior: &ProjectMemoryAssertion,
    scope: &str,
    project_id: Option<&str>,
) -> Result<(), String> {
    if prior.scope != scope {
        return Err(format!(
            "a {} assertion may not replace a {} assertion",
            scope, prior.scope
        ));
    }
    if prior.scope == "project" {
        let prior_project = prior.project_id.as_deref().unwrap_or("");
        let own_project = project_id.unwrap_or("");
        if prior_project != own_project {
            return Err("a replacement must stay within the same project".to_string());
        }
    }
    assert_lineage_terminates(conn, &prior.id)
}

/// Create one assertion. Idempotent by `dedupe_key`.
///
/// `origin` decides the contract:
///   • `user_manual`  → the axes are FORCED to the fail-closed defaults; the
///     caller cannot upgrade arbitrary text to `observed`/`current`.
///   • `user_promoted` → the axes are copied; a missing/untrusted axis becomes
///     `unknown`; `origin_source_type` / `origin_source_id` / `origin_excerpt`
///     are mandatory.
///
/// When `replacesId` is present the corrected row is APPENDED, the prior row's
/// `currentness` becomes `superseded`, and the lineage is validated first.
#[command]
pub fn assertion_create(data: serde_json::Value) -> Result<ProjectMemoryAssertion, String> {
    let content = str_field(&data, "content", "");
    if content.is_empty() {
        return Err("content is required".to_string());
    }
    let scope = str_field(&data, "scope", "project");
    if !ASSERTION_SCOPES.contains(&scope.as_str()) {
        return Err(format!("scope must be one of {}", ASSERTION_SCOPES.join(", ")));
    }
    let origin = str_field(&data, "origin", "");
    if !ASSERTION_ORIGINS.contains(&origin.as_str()) {
        return Err(format!(
            "origin must be one of {}",
            ASSERTION_ORIGINS.join(", ")
        ));
    }

    let raw_project = opt_str(&data, "projectId");
    let project_id = match scope.as_str() {
        "project" => match raw_project {
            Some(p) => Some(p),
            None => return Err("a project assertion requires a projectId".to_string()),
        },
        // `global` must NOT carry a project lineage — refuse rather than drop it
        // silently, so a caller cannot think it scoped the assertion.
        _ => {
            if raw_project.is_some() {
                return Err("a global assertion must not carry a projectId".to_string());
            }
            None
        }
    };

    let dedupe_key = str_field(&data, "dedupeKey", "");
    if dedupe_key.is_empty() {
        return Err("dedupeKey is required — an assertion without an identity cannot be deduplicated".to_string());
    }

    // Manual entries fail closed; promoted entries preserve (never upgrade).
    let (source_class, evidence_basis, epistemic, currentness) = if origin == "user_manual" {
        (
            MANUAL_DEFAULT_SOURCE_CLASS.to_string(),
            MANUAL_DEFAULT_EVIDENCE_BASIS.to_string(),
            MANUAL_DEFAULT_EPISTEMIC.to_string(),
            MANUAL_DEFAULT_CURRENTNESS.to_string(),
        )
    } else {
        (
            axis_or_unknown(&data, "sourceClass", SOURCE_CLASSES),
            axis_or_unknown(&data, "evidenceBasis", EVIDENCE_BASES),
            axis_or_unknown(&data, "epistemic", EVIDENCE_EPISTEMIC),
            axis_or_unknown(&data, "currentness", CURRENTNESS_STATES),
        )
    };

    // Promoted provenance is mandatory. The schema also enforces it; refusing
    // here gives the caller a human reason instead of a constraint error.
    let origin_source_type = opt_str(&data, "originSourceType");
    let origin_source_id = opt_str(&data, "originSourceId");
    let origin_excerpt = opt_str(&data, "originExcerpt");
    if origin == "user_promoted"
        && (origin_source_type.is_none() || origin_source_id.is_none() || origin_excerpt.is_none())
    {
        return Err(
            "a promoted assertion requires originSourceType, originSourceId and originExcerpt".to_string(),
        );
    }

    let status = str_field(&data, "status", "active");
    if !ASSERTION_STATUSES.contains(&status.as_str()) {
        return Err(format!(
            "status must be one of {}",
            ASSERTION_STATUSES.join(", ")
        ));
    }
    if status == "retracted" && currentness == "current" {
        return Err("a retracted assertion cannot be current".to_string());
    }
    // A manual entry's currentness is forced to `unknown`, so the final check
    // above cannot see a caller trying `retracted` + `current`. Refuse the RAW
    // request too: the combination is invalid whatever origin forces it to.
    let requested_currentness = data
        .get("currentness")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    if status == "retracted" && requested_currentness == "current" {
        return Err("a retracted assertion cannot be current".to_string());
    }

    let now = now_ms();
    let row_id = format!("asm_{}_{}", now, uuid_simple());

    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    // F1 — ONE transaction for the whole write. A correction supersedes the
    // prior row AND inserts the new one; those two statements are a single unit.
    // Without a transaction a failure between them left the prior row
    // `superseded` with no replacement, so the memory vanished from the default
    // active/current view. `BEGIN IMMEDIATE` takes the write lock up front, so
    // the idempotency pre-check below cannot race a concurrent insert either.
    conn.execute_batch("BEGIN IMMEDIATE")
        .map_err(|e| format!("could not start the assertion transaction: {e}"))?;

    let outcome: Result<ProjectMemoryAssertion, String> = (|| {
        // Idempotency: the same identity is ONE row. Return the existing row
        // without disturbing lineage — a re-promotion is not a new correction.
        if let Some(existing) = conn
            .query_row(
                "SELECT * FROM project_memory_assertions WHERE dedupe_key = ?1",
                [&dedupe_key],
                map_assertion,
            )
            .ok()
        {
            return Ok(existing);
        }

        let replaces_id = opt_str(&data, "replacesId");
        let prior = match replaces_id.as_deref() {
            Some(prior_id) => {
                let prior = read_assertion(conn, prior_id)?
                    .ok_or_else(|| "the assertion to replace does not exist".to_string())?;
                if prior.id == row_id {
                    return Err("an assertion cannot replace itself".to_string());
                }
                validate_replacement(conn, &prior, &scope, project_id.as_deref())?;
                Some(prior)
            }
            None => None,
        };

        // The prior row's currentness becomes `superseded` BECAUSE the explicit
        // lineage establishes it deterministically. This is the one place a
        // stored currentness is written by lineage rather than copied from a
        // source, and it is exactly what architecture §9.3 describes.
        if let Some(prior) = &prior {
            conn.execute(
                "UPDATE project_memory_assertions SET currentness = 'superseded', updated_at = ?1 WHERE id = ?2",
                rusqlite::params![now, prior.id],
            )
            .map_err(|e| e.to_string())?;
        }

        // Test-only failpoint: proves the transaction rolls the supersede back
        // when the insert cannot complete. Compiled out of production.
        maybe_fail_after_supersede()?;

        let row = ProjectMemoryAssertion {
            id: row_id,
            scope,
            project_id,
            content,
            origin,
            source_class,
            evidence_basis,
            epistemic,
            currentness,
            status,
            replaces_id,
            dedupe_key,
            origin_source_type,
            origin_source_id,
            origin_source_revision: opt_str(&data, "originSourceRevision"),
            origin_excerpt,
            promoted_at: now,
            created_at: now,
            updated_at: now,
        };

        conn.execute(
            "INSERT INTO project_memory_assertions (
                id, scope, project_id, content, origin, source_class, evidence_basis, epistemic,
                currentness, status, replaces_id, dedupe_key, origin_source_type, origin_source_id,
                origin_source_revision, origin_excerpt, promoted_at, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)",
            rusqlite::params![
                row.id,
                row.scope,
                row.project_id,
                row.content,
                row.origin,
                row.source_class,
                row.evidence_basis,
                row.epistemic,
                row.currentness,
                row.status,
                row.replaces_id,
                row.dedupe_key,
                row.origin_source_type,
                row.origin_source_id,
                row.origin_source_revision,
                row.origin_excerpt,
                row.promoted_at,
                row.created_at,
                row.updated_at,
            ],
        )
        .map_err(|e| e.to_string())?;

        Ok(row)
    })();

    match outcome {
        Ok(row) => {
            conn.execute_batch("COMMIT")
                .map_err(|e| format!("could not commit the assertion: {e}"))?;
            Ok(row)
        }
        Err(e) => {
            // ANY failure — a lineage refusal, the injected test failure, a
            // UNIQUE conflict that somehow slipped past the pre-check — rolls
            // the whole thing back. The prior row is exactly as it was and no
            // partial correction is left behind.
            let _ = conn.execute_batch("ROLLBACK");
            Err(e)
        }
    }
}

// Test-only failpoint placed BETWEEN the supersede UPDATE and the INSERT, so a
// rollback test can prove the two are one atomic unit. Compiled out of
// production (`#[cfg(not(test))]` returns `Ok(())`).
#[cfg(test)]
thread_local! {
    static FAIL_AFTER_SUPERSEDE: std::cell::Cell<bool> = std::cell::Cell::new(false);
}

#[cfg(test)]
fn maybe_fail_after_supersede() -> Result<(), String> {
    if FAIL_AFTER_SUPERSEDE.with(|f| f.get()) {
        return Err("injected failure after supersede (test)".to_string());
    }
    Ok(())
}

#[cfg(not(test))]
#[inline]
fn maybe_fail_after_supersede() -> Result<(), String> {
    Ok(())
}

#[cfg(test)]
fn set_fail_after_supersede(on: bool) {
    FAIL_AFTER_SUPERSEDE.with(|f| f.set(on));
}

#[command]
pub fn assertion_get(id: String) -> Result<Option<ProjectMemoryAssertion>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    read_assertion(conn, &id)
}

/// Read back the ONE row for a deterministic identity, if it exists. This is
/// what makes "already promoted" a fact rather than a timestamp guess.
#[command]
pub fn assertion_get_by_dedupe(dedupe_key: String) -> Result<Option<ProjectMemoryAssertion>, String> {
    if dedupe_key.trim().is_empty() {
        return Ok(None);
    }
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    Ok(conn
        .query_row(
            "SELECT * FROM project_memory_assertions WHERE dedupe_key = ?1",
            [&dedupe_key],
            map_assertion,
        )
        .ok())
}

/// Bounded, project-safe listing.
///
///   • `scope = 'global'` → global rows only.
///   • `scope = 'project'` + `projectId` → that project's rows (plus globals only
///     when `includeGlobal`).
///   • A project query with NO project id returns NOTHING — never a fallback to
///     every project's assertions.
///   • Default excludes retracted and superseded rows; both are opt-in.
#[command]
pub fn assertion_list(
    scope: Option<String>,
    project_id: Option<String>,
    include_global: Option<bool>,
    include_retracted: Option<bool>,
    include_superseded: Option<bool>,
    limit: Option<i64>,
) -> Result<Vec<ProjectMemoryAssertion>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let scope_norm = scope
        .as_deref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let project_norm = project_id
        .as_deref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let mut sql = String::from("SELECT * FROM project_memory_assertions WHERE 1 = 1");
    let mut params: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();

    match (scope_norm.as_deref(), project_norm.as_deref()) {
        (Some("global"), _) => {
            sql.push_str(" AND scope = 'global'");
        }
        (_, Some(project)) => {
            if include_global == Some(true) {
                params.push(Box::new(project.to_string()));
                let n = params.len();
                sql.push_str(&format!(" AND (project_id = ?{n} OR scope = 'global')"));
            } else {
                params.push(Box::new(project.to_string()));
                let n = params.len();
                sql.push_str(&format!(" AND project_id = ?{n}"));
            }
        }
        // No project and no explicit scope: return NOTHING. A memory listing must
        // never silently become a portfolio-wide read.
        _ => return Ok(Vec::new()),
    }

    if include_retracted != Some(true) {
        sql.push_str(" AND status = 'active'");
    }
    if include_superseded != Some(true) {
        sql.push_str(" AND currentness <> 'superseded'");
    }
    sql.push_str(" ORDER BY promoted_at DESC, created_at DESC LIMIT ?");
    params.push(Box::new(limit.unwrap_or(50).clamp(1, 200)));

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|b| b.as_ref()).collect();
    let rows = stmt
        .query_map(refs.as_slice(), map_assertion)
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

/// Retract an assertion. The SAME row is kept: `status = 'retracted'`,
/// `currentness = 'unknown'`. Nothing is deleted, no fake replacement is made,
/// and the origin provenance is untouched.
#[command]
pub fn assertion_retract(id: String) -> Result<ProjectMemoryAssertion, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let existing = read_assertion(conn, &id)?
        .ok_or_else(|| "no assertion with that id".to_string())?;

    let now = now_ms();
    conn.execute(
        "UPDATE project_memory_assertions SET status = 'retracted', currentness = 'unknown', updated_at = ?1 WHERE id = ?2",
        rusqlite::params![now, existing.id],
    )
    .map_err(|e| e.to_string())?;

    read_assertion(conn, &id)?.ok_or_else(|| "the assertion disappeared during retraction".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database;

    /// A real on-disk SQLite, migrated, with the global connection the commands
    /// use. Like the register e2e tests this rides `database::init_database`, so
    /// `cargo test` must run with `--test-threads=1` (the repo's standing gate).
    fn with_db<T>(name: &str, f: impl FnOnce() -> T) -> T {
        let path = std::env::temp_dir().join(format!("gn_assertions_{}_{}.db", name, std::process::id()));
        let _ = std::fs::remove_file(&path);
        crate::database::init_database(path.to_str().unwrap()).expect("init");
        let result = f();
        let _ = std::fs::remove_file(&path);
        result
    }

    fn seed_project(id: &str) {
        database::execute(
            "INSERT OR IGNORE INTO projects (id, name, description, type, status, color, created_at, updated_at, project_nr)
             VALUES (?1, 'Menningarhús í Skagafirði', '', 'construction', 'active', '#000', 1, 1, '25150001')",
            &[&id],
        )
        .unwrap();
    }

    fn base_create(project_id: &str, content: &str, key: &str) -> serde_json::Value {
        serde_json::json!({
            "scope": "project",
            "projectId": project_id,
            "origin": "user_manual",
            "content": content,
            "dedupeKey": key,
        })
    }

    /// v41 exists, is idempotent, and the table carries its indexes.
    #[test]
    fn migration_v41_is_idempotent_and_creates_the_table() {
        let path = std::env::temp_dir().join(format!("gn_assertions_mig_{}.db", std::process::id()));
        let _ = std::fs::remove_file(&path);
        crate::database::init_database(path.to_str().unwrap()).expect("first init");
        crate::database::init_database(path.to_str().unwrap()).expect("second init must be safe");
        {
            let guard = database::get_connection();
            let conn = guard.as_ref().unwrap();
            let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
            assert!(version >= 41, "schema must be at least v41, got {version}");
            let n: i64 = conn
                .query_row("SELECT COUNT(*) FROM project_memory_assertions", [], |r| r.get(0))
                .expect("project_memory_assertions must exist");
            assert_eq!(n, 0);
        }
        let _ = std::fs::remove_file(&path);
    }

    // ── STEP 29 schema tests (1..13): the DB's own guards ─────────────────────

    #[test]
    fn schema_accepts_a_valid_project_row_and_a_valid_global_row() {
        with_db("schema-valid", || {
            seed_project("p1");
            let project = assertion_create(base_create("p1", "Project claim", "k-project")).unwrap();
            assert_eq!(project.scope, "project");
            assert_eq!(project.project_id.as_deref(), Some("p1"));
            assert_eq!(project.status, "active");

            let global = assertion_create(serde_json::json!({
                "scope": "global",
                "origin": "user_manual",
                "content": "Global claim",
                "dedupeKey": "k-global",
            }))
            .unwrap();
            assert_eq!(global.scope, "global");
            assert!(global.project_id.is_none());
        });
    }

    #[test]
    fn schema_refuses_project_without_project_id_and_global_with_project_id() {
        with_db("schema-scope", || {
            seed_project("p1");
            let no_project = assertion_create(serde_json::json!({
                "scope": "project", "origin": "user_manual", "content": "x", "dedupeKey": "k1"
            }));
            assert!(no_project.is_err(), "project scope without a projectId must be refused");

            let global_with_project = assertion_create(serde_json::json!({
                "scope": "global", "projectId": "p1", "origin": "user_manual",
                "content": "x", "dedupeKey": "k2"
            }));
            assert!(global_with_project.is_err(), "global scope with a projectId must be refused");
        });
    }

    #[test]
    fn schema_refuses_invalid_origin_and_invalid_status() {
        with_db("schema-enums", || {
            seed_project("p1");
            let bad_origin = assertion_create(serde_json::json!({
                "scope": "project", "projectId": "p1", "origin": "system",
                "content": "x", "dedupeKey": "k1"
            }));
            assert!(bad_origin.is_err(), "a system origin must be refused");

            let bad_status = assertion_create(serde_json::json!({
                "scope": "project", "projectId": "p1", "origin": "user_manual",
                "content": "x", "dedupeKey": "k2", "status": "archived"
            }));
            assert!(bad_status.is_err(), "an unknown status must be refused");
        });
    }

    #[test]
    fn schema_refuses_retracted_with_current_and_self_replacement() {
        with_db("schema-combo", || {
            seed_project("p1");
            let combo = assertion_create(serde_json::json!({
                "scope": "project", "projectId": "p1", "origin": "user_manual",
                "content": "x", "dedupeKey": "k1", "status": "retracted", "currentness": "current"
            }));
            assert!(combo.is_err(), "retracted + current must be refused");

            // A raw self-replacement with no id conflict is impossible through
            // `assertion_create` (a fresh id is minted), so prove the schema
            // CHECK itself by writing a row whose replaces_id = its own id.
            let guard = database::get_connection();
            let conn = guard.as_ref().unwrap();
            let raw = conn.execute(
                "INSERT INTO project_memory_assertions
                 (id, scope, project_id, content, origin, source_class, evidence_basis, epistemic,
                  currentness, status, replaces_id, dedupe_key, promoted_at, created_at, updated_at)
                 VALUES ('self','project','p1','x','user_manual','unknown','reported_information',
                         'unknown','unknown','active','self','k-self',1,1,1)",
                [],
            );
            assert!(raw.is_err(), "the schema must refuse replaces_id = id");
        });
    }

    #[test]
    fn schema_enforces_unique_dedupe_key() {
        with_db("schema-dedupe", || {
            seed_project("p1");
            assertion_create(base_create("p1", "First wording", "same-key")).unwrap();
            // Same identity, different wording: idempotent, ONE row.
            let second = assertion_create(base_create("p1", "Totally other wording", "same-key")).unwrap();
            let guard = database::get_connection();
            let conn = guard.as_ref().unwrap();
            let n: i64 = conn
                .query_row("SELECT COUNT(*) FROM project_memory_assertions", [], |r| r.get(0))
                .unwrap();
            assert_eq!(n, 1, "the UNIQUE dedupe_key must keep one row");
            assert_eq!(second.content, "First wording");
        });
    }

    #[test]
    fn deleting_a_project_cascades_and_replaces_id_becomes_null() {
        with_db("schema-fk", || {
            seed_project("p1");
            let prior = assertion_create(base_create("p1", "Old claim", "k-old")).unwrap();
            let mut correction = base_create("p1", "New claim", "k-new");
            correction["replacesId"] = serde_json::json!(prior.id.clone());
            let child = assertion_create(correction).unwrap();
            assert_eq!(child.replaces_id.as_deref(), Some(prior.id.as_str()));

            // ON DELETE SET NULL: deleting the corrected (parent) row nulls the child.
            {
                let guard = database::get_connection();
                let conn = guard.as_ref().unwrap();
                conn.execute("DELETE FROM project_memory_assertions WHERE id = ?1", [&prior.id])
                    .unwrap();
            }
            let child_after = assertion_get(child.id.clone()).unwrap().unwrap();
            assert!(child_after.replaces_id.is_none(), "replaces_id must SET NULL");

            // ON DELETE CASCADE: deleting the project removes its assertions.
            {
                let guard = database::get_connection();
                let conn = guard.as_ref().unwrap();
                conn.execute("DELETE FROM projects WHERE id = 'p1'", []).unwrap();
            }
            let survivor = assertion_get(child.id.clone()).unwrap();
            assert!(survivor.is_none(), "project assertions must cascade with the project");
        });
    }

    // ── STEP 30/12: lineage, promotion semantics, listing ─────────────────────

    #[test]
    fn manual_defaults_fail_closed() {
        with_db("manual-defaults", || {
            seed_project("p1");
            let row = assertion_create(base_create("p1", "Gunnar thinks the slab is 150mm", "k-manual")).unwrap();
            assert_eq!(row.source_class, "unknown");
            assert_eq!(row.evidence_basis, "reported_information");
            assert_eq!(row.epistemic, "unknown");
            assert_eq!(row.currentness, "unknown");
        });
    }

    #[test]
    fn promotion_copies_axes_and_never_upgrades() {
        with_db("promotion", || {
            seed_project("p1");
            let promoted = assertion_create(serde_json::json!({
                "scope": "project",
                "projectId": "p1",
                "origin": "user_promoted",
                "content": "All four V02 openings are new.",
                "sourceClass": "conversation",
                "evidenceBasis": "user_confirmation",
                "epistemic": "confirmed",
                "currentness": "unknown",
                "originSourceType": "conversation",
                "originSourceId": "conv-1",
                "originSourceRevision": "3",
                "originExcerpt": "All four V02 openings are new.",
                "dedupeKey": "k-promoted",
            }))
            .unwrap();
            assert_eq!(promoted.source_class, "conversation");
            assert_eq!(promoted.evidence_basis, "user_confirmation");
            assert_eq!(promoted.epistemic, "confirmed");
            assert_eq!(promoted.currentness, "unknown");
        });
    }

    #[test]
    fn a_missing_or_untrusted_axis_becomes_unknown() {
        with_db("promotion-unknown", || {
            seed_project("p1");
            let promoted = assertion_create(serde_json::json!({
                "scope": "project",
                "projectId": "p1",
                "origin": "user_promoted",
                "content": "Something reported",
                "sourceClass": "made_up_class",
                "evidenceBasis": "reported_information",
                "originSourceType": "communication",
                "originSourceId": "c-1",
                "originExcerpt": "Something reported",
                "dedupeKey": "k-promoted-unknown",
            }))
            .unwrap();
            assert_eq!(promoted.source_class, "unknown", "an untrusted class must not be coerced");
            assert_eq!(promoted.epistemic, "unknown", "a missing epistemic must be unknown");
            assert_eq!(promoted.currentness, "unknown");
        });
    }

    #[test]
    fn promotion_requires_provenance() {
        with_db("promotion-provenance", || {
            seed_project("p1");
            let missing = assertion_create(serde_json::json!({
                "scope": "project", "projectId": "p1", "origin": "user_promoted",
                "content": "x", "dedupeKey": "k1"
            }));
            assert!(missing.is_err(), "a promoted assertion without provenance must be refused");
        });
    }

    #[test]
    fn replacement_refuses_cross_project_cross_scope_and_cycles() {
        with_db("lineage", || {
            seed_project("p1");
            seed_project("p2");
            let p1_row = assertion_create(base_create("p1", "P1 claim", "k-p1")).unwrap();
            let p2_row = assertion_create(base_create("p2", "P2 claim", "k-p2")).unwrap();
            let global_row = assertion_create(serde_json::json!({
                "scope": "global", "origin": "user_manual", "content": "G", "dedupeKey": "k-g"
            }))
            .unwrap();

            // Cross-project.
            let mut cross_project = base_create("p2", "Corrected", "k-xp");
            cross_project["replacesId"] = serde_json::json!(p1_row.id.clone());
            assert!(assertion_create(cross_project).is_err(), "cross-project replacement must be refused");

            // Project replacing global, and global replacing project.
            let mut project_replaces_global = base_create("p1", "Corrected", "k-pg");
            project_replaces_global["replacesId"] = serde_json::json!(global_row.id.clone());
            assert!(assertion_create(project_replaces_global).is_err(), "project<-global must be refused");

            let mut global_replaces_project = serde_json::json!({
                "scope": "global", "origin": "user_manual", "content": "Corrected", "dedupeKey": "k-gp"
            });
            global_replaces_project["replacesId"] = serde_json::json!(p2_row.id.clone());
            assert!(assertion_create(global_replaces_project).is_err(), "global<-project must be refused");

            // A pre-existing cycle (injected raw) is detected by the defensive
            // walk. Formed by UPDATEs on existing rows so the FK holds at every
            // statement (a self-referential INSERT would violate it).
            {
                let guard = database::get_connection();
                let conn = guard.as_ref().unwrap();
                conn.execute(
                    "UPDATE project_memory_assertions SET replaces_id = ?1 WHERE id = ?2",
                    rusqlite::params![p2_row.id, p1_row.id],
                )
                .unwrap();
                conn.execute(
                    "UPDATE project_memory_assertions SET replaces_id = ?1 WHERE id = ?2",
                    rusqlite::params![p1_row.id, p2_row.id],
                )
                .unwrap();
            }
            let mut into_cycle = base_create("p1", "Into cycle", "k-into-cycle");
            into_cycle["replacesId"] = serde_json::json!(p1_row.id.clone());
            assert!(assertion_create(into_cycle).is_err(), "a lineage cycle must be refused");
        });
    }

    #[test]
    fn correction_appends_and_supersedes_the_prior() {
        with_db("correction", || {
            seed_project("p1");
            let prior = assertion_create(base_create("p1", "Opening 4 is new", "k-old")).unwrap();
            assert_eq!(prior.currentness, "unknown");

            let mut correction = base_create("p1", "Opening 4 already existed", "k-new");
            correction["replacesId"] = serde_json::json!(prior.id.clone());
            let new_row = assertion_create(correction).unwrap();
            assert_eq!(new_row.replaces_id.as_deref(), Some(prior.id.as_str()));
            // The new row's own currentness is whatever its source supported —
            // replacement does NOT make it `current`.
            assert_eq!(new_row.currentness, "unknown");

            let prior_after = assertion_get(prior.id.clone()).unwrap().unwrap();
            assert_eq!(prior_after.currentness, "superseded");
            assert_eq!(prior_after.status, "active", "superseded is not deleted and not retracted");
        });
    }

    /// F1 — a failure BETWEEN the supersede and the insert must roll the whole
    /// correction back. Without the transaction the prior row stayed
    /// `superseded` with no replacement, and the memory vanished from the
    /// default active/current view.
    #[test]
    fn correction_failure_between_supersede_and_insert_rolls_back() {
        with_db("correction-rollback", || {
            seed_project("p1");
            let prior = assertion_create(base_create("p1", "Opening 4 is new", "k-old")).unwrap();
            assert_eq!(prior.currentness, "unknown");

            let count_before = {
                let guard = database::get_connection();
                let conn = guard.as_ref().unwrap();
                conn.query_row("SELECT COUNT(*) FROM project_memory_assertions", [], |r| {
                    r.get::<_, i64>(0)
                })
                .unwrap()
            };

            let mut correction = base_create("p1", "Opening 4 already existed", "k-new");
            correction["replacesId"] = serde_json::json!(prior.id.clone());

            set_fail_after_supersede(true);
            let failed = assertion_create(correction);
            set_fail_after_supersede(false);

            assert!(failed.is_err(), "the injected failure must surface as an error");
            // The prior row is byte-for-byte unchanged — no partial correction.
            let prior_after = assertion_get(prior.id.clone()).unwrap().unwrap();
            assert_eq!(
                prior_after.currentness, "unknown",
                "the supersede must roll back with the failed insert"
            );
            // No new row was left behind.
            let count_after = {
                let guard = database::get_connection();
                let conn = guard.as_ref().unwrap();
                conn.query_row("SELECT COUNT(*) FROM project_memory_assertions", [], |r| {
                    r.get::<_, i64>(0)
                })
                .unwrap()
            };
            assert_eq!(count_before, count_after, "no orphaned insert may survive");
            // And the default listing is unchanged: the memory did NOT vanish.
            let active =
                assertion_list(Some("project".into()), Some("p1".into()), None, None, None, None).unwrap();
            assert_eq!(active.len(), 1, "the memory must remain active and visible");
            assert_eq!(active[0].id, prior.id);
        });
    }

    /// F1 — an idempotent re-promotion (a UNIQUE conflict the transaction would
    /// otherwise have to survive) returns the stored row and leaves the prior
    /// row untouched: it must never supersede and then discover the duplicate.
    #[test]
    fn correction_that_resolves_to_a_stored_identity_leaves_the_prior_untouched() {
        with_db("correction-duplicate", || {
            seed_project("p1");
            let prior = assertion_create(base_create("p1", "Old claim", "k-old")).unwrap();
            let existing = assertion_create(base_create("p1", "Already stored", "k-existing")).unwrap();

            // Correcting `prior` with an identity that already exists.
            let mut correction = base_create("p1", "Already stored", "k-existing");
            correction["replacesId"] = serde_json::json!(prior.id.clone());
            let returned = assertion_create(correction).unwrap();

            assert_eq!(returned.id, existing.id, "an existing identity returns its own row");
            let prior_after = assertion_get(prior.id.clone()).unwrap().unwrap();
            assert_eq!(
                prior_after.currentness, "unknown",
                "an idempotent re-promotion must not supersede the prior"
            );
        });
    }

    #[test]
    fn retraction_keeps_the_row_and_listing_excludes_it_by_default() {
        with_db("retract", || {
            seed_project("p1");
            let row = assertion_create(base_create("p1", "A claim", "k-retract")).unwrap();
            let retracted = assertion_retract(row.id.clone()).unwrap();
            assert_eq!(retracted.id, row.id, "retraction must keep the same row id");
            assert_eq!(retracted.status, "retracted");
            assert_eq!(retracted.currentness, "unknown");

            let active = assertion_list(Some("project".into()), Some("p1".into()), None, None, None, None).unwrap();
            assert!(active.is_empty(), "a retracted assertion is excluded by default");

            let all = assertion_list(Some("project".into()), Some("p1".into()), None, Some(true), None, None).unwrap();
            assert_eq!(all.len(), 1);

            assert!(assertion_retract("nope".to_string()).is_err(), "an unknown id must be refused");
        });
    }

    #[test]
    fn listing_never_leaks_across_projects_or_falls_back_to_all() {
        with_db("isolation", || {
            seed_project("p1");
            seed_project("p2");
            assertion_create(base_create("p1", "A1", "k-a1")).unwrap();
            assertion_create(base_create("p2", "B1", "k-b1")).unwrap();
            assertion_create(serde_json::json!({
                "scope": "global", "origin": "user_manual", "content": "G", "dedupeKey": "k-g"
            }))
            .unwrap();

            let a = assertion_list(Some("project".into()), Some("p1".into()), None, None, None, None).unwrap();
            assert!(a.iter().all(|r| r.project_id.as_deref() == Some("p1")));
            assert_eq!(a.len(), 1, "Project A must never see Project B");

            // No project id → NOTHING (never every project).
            let none = assertion_list(Some("project".into()), None, None, None, None, None).unwrap();
            assert!(none.is_empty(), "a project listing without a project must be empty");

            // Project + globals when asked.
            let with_global = assertion_list(Some("project".into()), Some("p1".into()), Some(true), None, None, None).unwrap();
            assert_eq!(with_global.len(), 2);

            // Explicit global scope.
            let globals = assertion_list(Some("global".into()), None, None, None, None, None).unwrap();
            assert_eq!(globals.len(), 1);
            assert_eq!(globals[0].scope, "global");
        });
    }

    /// v40→v41 on a COPY of a REAL database: existing rows preserved, the new
    /// table created empty, and the cascade + `SET NULL` behaviours intact.
    ///
    /// ```bash
    /// GNN_DRILL_DB=/path/to/copy.db cargo test migration_drill_v41 -- --ignored --nocapture --test-threads=1
    /// ```
    ///
    /// ALWAYS a copy. Never point this at the original file.
    #[test]
    #[ignore]
    fn migration_drill_v41_real_database() {
        let path = match std::env::var("GNN_DRILL_DB") {
            Ok(p) => p,
            Err(_) => {
                println!("[v41-drill] GNN_DRILL_DB not set — skipping");
                return;
            }
        };
        assert!(
            path.contains("copy") || path.contains("drill"),
            "refusing to migrate a file whose name does not say it is a copy: {path}"
        );

        // 1. Read the copy WITHOUT migrating: its own version and existing counts.
        let (version_before, counts_before) = {
            let conn = rusqlite::Connection::open(&path).expect("the copy must open");
            let v: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
            let counts: Vec<(String, i64)> = ["projects", "tasks", "rfis", "communications", "artifacts"]
                .iter()
                .map(|t| {
                    // A table that predates the copy's version counts 0; that is
                    // honest and keeps the drill runnable on a v39 copy too.
                    let n: i64 = conn
                        .query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get(0))
                        .unwrap_or(0);
                    (t.to_string(), n)
                })
                .collect();
            (v, counts)
        };
        println!("[v41-drill] copy opens at v{version_before}");
        assert!(version_before <= 40, "the drill expects a pre-v41 copy, got v{version_before}");

        // 2. Migrate in place.
        crate::database::init_database(&path).expect("the copy must migrate");

        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        let version_after: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert!(version_after >= 41, "migrated copy must be at v41+, got {version_after}");

        // 3. Existing rows preserved.
        for (table, before) in &counts_before {
            let after: i64 = conn
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
                .unwrap();
            assert_eq!(before, &after, "{table} must survive the migration untouched");
            println!("[v41-drill] {table}: {before} rows, unchanged");
        }

        // 4. The new table exists and is empty (no backfill).
        let n: i64 = conn
            .query_row("SELECT COUNT(*) FROM project_memory_assertions", [], |r| r.get(0))
            .expect("project_memory_assertions must exist after migration");
        assert_eq!(n, 0, "no legacy row is auto-promoted");
        drop(guard);

        // 5. The behaviours hold ON THE MIGRATED COPY: a write, a correction
        //    (supersede), a retraction, cascade and SET NULL.
        let drill_project = "v41-drill-project";
        {
            let conn = database::get_connection();
            let c = conn.as_ref().unwrap();
            c.execute(
                "INSERT OR IGNORE INTO projects (id, name, description, type, status, color, created_at, updated_at, project_nr)
                 VALUES (?1, 'v41 drill', '', 'construction', 'active', '#000', 1, 1, 'V41')",
                [drill_project],
            )
            .unwrap();
        }
        let prior = assertion_create(base_create(drill_project, "drill old", "k-drill-old")).unwrap();
        let mut correction = base_create(drill_project, "drill new", "k-drill-new");
        correction["replacesId"] = serde_json::json!(prior.id.clone());
        let child = assertion_create(correction).unwrap();
        assert_eq!(child.replaces_id.as_deref(), Some(prior.id.as_str()));
        let retracted = assertion_retract(prior.id.clone()).unwrap();
        assert_eq!(retracted.status, "retracted");
        {
            let guard = database::get_connection();
            let conn = guard.as_ref().unwrap();
            conn.execute("DELETE FROM projects WHERE id = ?1", [drill_project]).unwrap();
        }
        assert!(
            assertion_get(child.id).unwrap().is_none(),
            "deleting the project must cascade its assertions"
        );
        // A global assertion has no project lineage, so it SURVIVES the project
        // deletion — leaving a real row for the backup/restore drill to carry.
        let global = assertion_create(serde_json::json!({
            "scope": "global",
            "origin": "user_manual",
            "content": "drill global memory",
            "dedupeKey": "k-drill-global",
        }))
        .unwrap();
        assert_eq!(global.scope, "global");
        assert!(global.project_id.is_none());
        // Leave a CORRECTION CHAIN (a global replacement), so the backup/restore
        // drill on the same copy can prove lineage survived the round trip — a
        // single row proves field parity but not that `replaces_id` came back.
        let mut global_correction = serde_json::json!({
            "scope": "global",
            "origin": "user_manual",
            "content": "drill global memory (corrected)",
            "dedupeKey": "k-drill-global-corrected",
        });
        global_correction["replacesId"] = serde_json::json!(global.id.clone());
        let corrected = assertion_create(global_correction).unwrap();
        assert_eq!(corrected.replaces_id.as_deref(), Some(global.id.as_str()));
        let global_after = assertion_get(global.id.clone()).unwrap().unwrap();
        assert_eq!(global_after.currentness, "superseded");
        println!("[v41-drill] PASS — real database migrated in place, rows preserved, table live");
    }
}
