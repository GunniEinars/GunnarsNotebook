#![allow(unused_imports)]
use super::*;
use crate::database;
use chrono::{Datelike, Timelike};
use rusqlite::types::Null;
use rusqlite::params;
use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::{command, Manager};
use uuid::Uuid;
use std::collections::VecDeque;

// ============================================================================
// PROJECT COMMANDS
// ============================================================================

/// Map one `SELECT * FROM projects` row onto the `Project` struct.
///
/// ONE mapper, because there were four copy-pasted blocks and every new column
/// had to be added to all four. Schema v38 added four at once (lifecycle and its
/// audit trio) — which is four chances to get a positional index wrong in a
/// function that returns `Result`, so a mistake would compile and then read the
/// wrong column at runtime. Indices stay positional because `SELECT *` is what
/// these queries use; the columns are appended by `ALTER TABLE`, so 14..17 are
/// the v38 block.
fn project_from_row(row: &rusqlite::Row) -> rusqlite::Result<Project> {
    Ok(Project {
        id: row.get(0)?,
        name: row.get(1)?,
        description: row.get(2)?,
        project_type: row.get(3)?,
        status: row.get(4)?,
        start_date: row.get(5)?,
        end_date: row.get(6)?,
        budget: row.get(7)?,
        color: row.get(8)?,
        icon: row.get(9)?,
        metadata: serde_json::from_str(&row.get::<_, String>(10)?).ok(),
        created_at: row.get(11)?,
        updated_at: row.get(12)?,
        project_nr: row.get::<_, String>(13).unwrap_or_default(),
        // Defensive like `project_nr`: a database that predates v38 (or a test
        // fixture built by hand) must still load, and an absent lifecycle is
        // Active — never "unmanageable".
        lifecycle: row.get::<_, String>(14).unwrap_or_else(|_| "active".to_string()),
        lifecycle_changed_at: row.get(15).unwrap_or(None),
        lifecycle_changed_by: row.get::<_, String>(16).unwrap_or_default(),
        lifecycle_note: row.get::<_, String>(17).unwrap_or_default(),
    })
}

#[command]
pub fn project_create(data: serde_json::Value) -> Result<Project, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let id = Uuid::new_v4().to_string();

    // N-01 — a lifecycle supplied by an external/tool/UI payload must be one of
    // the three canonical states. `project_create` used to store the raw string
    // verbatim, so a typo (e.g. "froze") entered the authority column and every
    // protected write then failed closed on an unexplained unknown state.
    //
    // Missing/empty uses the documented safe default (Active). An unrecognised
    // value is REJECTED, never silently coerced to Active — coercion would
    // grant management authority the caller never asked for.
    let lifecycle = match data.get("lifecycle") {
        None | Some(serde_json::Value::Null) => "active".to_string(),
        Some(value) => {
            let raw = value.as_str().ok_or_else(|| {
                "lifecycle must be one of: active, frozen, closed".to_string()
            })?;
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                "active".to_string()
            } else {
                let canonical = trimmed.to_lowercase();
                if !["active", "frozen", "closed"].contains(&canonical.as_str()) {
                    return Err(format!(
                        "'{}' is not a project lifecycle state. Valid states: active, frozen, closed.",
                        raw
                    ));
                }
                canonical
            }
        }
    };

    let project = Project {
        id: id.clone(),
        name: data
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("Untitled")
            .to_string(),
        description: data
            .get("description")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        project_type: data
            .get("type")
            .and_then(|v| v.as_str())
            .unwrap_or("general")
            .to_string(),
        status: data
            .get("status")
            .and_then(|v| v.as_str())
            .unwrap_or("planning")
            .to_string(),
        start_date: data.get("startDate").and_then(|v| v.as_i64()),
        end_date: data.get("endDate").and_then(|v| v.as_i64()),
        budget: data.get("budget").and_then(|v| v.as_f64()),
        color: data
            .get("color")
            .and_then(|v| v.as_str())
            .unwrap_or("#3b82f6")
            .to_string(),
        icon: data
            .get("icon")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        metadata: data.get("metadata").cloned(),
        created_at: now,
        updated_at: now,
        project_nr: data
            .get("projectNr")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        // A new project is Active unless the caller says otherwise. Atlas
        // management is ON by default — an unmanageable-by-default project would
        // mean every existing workflow silently stopped, which is the opposite
        // of the migration rule (existing projects become Active). The value has
        // already been validated/canonicalised above.
        lifecycle,
        lifecycle_changed_at: None,
        lifecycle_changed_by: String::new(),
        lifecycle_note: String::new(),
    };

    database::execute(
        "INSERT INTO projects (id, name, description, type, status, start_date, end_date, budget, color, icon, metadata, created_at, updated_at, project_nr, lifecycle, lifecycle_changed_at, lifecycle_changed_by, lifecycle_note) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)",
        &[&project.id, &project.name, &project.description, &project.project_type, &project.status, &project.start_date, &project.end_date, &project.budget, &project.color, &project.icon, &serde_json::to_string(&project.metadata).unwrap(), &project.created_at, &project.updated_at, &project.project_nr, &project.lifecycle, &project.lifecycle_changed_at, &project.lifecycle_changed_by, &project.lifecycle_note]
    ).map_err(|e| e.to_string())?;

    Ok(project)
}

#[command]
pub fn project_list() -> Result<Vec<Project>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut stmt = conn
        .prepare("SELECT * FROM projects ORDER BY updated_at DESC")
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], project_from_row)
        .map_err(|e| e.to_string())?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

/// Get project by name — exact match, case-insensitive and trimmed.
///
/// Was a substring `LIKE '%name%'` with `LIMIT 1` and no ambiguity check —
/// found during the Stage 2B API-surface audit tracing `api_server.rs`'s
/// direct-integration endpoints. A caller naming "M-hús" could silently
/// resolve to ANY project whose name merely contained that text, with no
/// signal that a different project than the one named was the one written
/// to. This function has no caller that wants a search/suggest behaviour —
/// every call site (`api_server.rs`'s four direct routes,
/// `settings.rs::execute_crud_action`'s three) wants "resolve this exact
/// reference, or fail," the same resolve-exactly-or-refuse contract
/// `targetResolution.ts` established for every other write-target lookup in
/// this codebase. Not registered as a Tauri command — nothing depends on
/// the old fuzzy behaviour for a search UI.
pub fn project_get_by_name(name: &str) -> Result<Option<Project>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut stmt = conn
        .prepare("SELECT * FROM projects WHERE LOWER(name) = LOWER(?1) LIMIT 1")
        .map_err(|e| e.to_string())?;

    let needle = name.trim();
    let result = stmt.query_row([&needle], project_from_row);

    match result {
        Ok(project) => Ok(Some(project)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[command]
pub fn project_get(id: String) -> Result<Option<Project>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut stmt = conn
        .prepare("SELECT * FROM projects WHERE id = ?1")
        .map_err(|e| e.to_string())?;

    let result = stmt.query_row([&id], project_from_row);

    match result {
        Ok(project) => Ok(Some(project)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[command]
pub fn project_update(id: String, data: serde_json::Value) -> Result<Project, String> {
    let now = chrono::Utc::now().timestamp_millis();

    let current = project_get(id.clone())?.ok_or("Project not found")?;

    let updated = Project {
        id: current.id,
        name: data
            .get("name")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or(current.name),
        description: data
            .get("description")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or(current.description),
        project_type: data
            .get("type")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or(current.project_type),
        status: data
            .get("status")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or(current.status),
        // Explicit null in payload clears the date; absent field keeps current value
        start_date: if data.get("startDate").is_some() {
            data.get("startDate").and_then(|v| v.as_i64())
        } else {
            current.start_date
        },
        end_date: if data.get("endDate").is_some() {
            data.get("endDate").and_then(|v| v.as_i64())
        } else {
            current.end_date
        },
        budget: data
            .get("budget")
            .and_then(|v| v.as_f64())
            .or(current.budget),
        color: data
            .get("color")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or(current.color),
        icon: data
            .get("icon")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .or(current.icon),
        created_at: current.created_at,
        updated_at: now,
        metadata: data.get("metadata").cloned().or(current.metadata),
        project_nr: data
            .get("projectNr")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or(current.project_nr),
        // The lifecycle and its audit trio are CARRIED, never edited, on this
        // path. A state change has to stamp who/when/why, and letting a generic
        // field-merge write `lifecycle` alone would move a project between
        // authority states with an empty audit trail — and would let any
        // caller that can reach `project_update` un-freeze a project by
        // accident. `project_lifecycle_set` is the one door.
        lifecycle: current.lifecycle,
        lifecycle_changed_at: current.lifecycle_changed_at,
        lifecycle_changed_by: current.lifecycle_changed_by,
        lifecycle_note: current.lifecycle_note,
    };

    database::execute(
        "UPDATE projects SET name=?1, description=?2, type=?3, status=?4, start_date=?5, end_date=?6, budget=?7, color=?8, icon=?9, metadata=?10, updated_at=?11, project_nr=?12 WHERE id=?13",
        &[&updated.name, &updated.description, &updated.project_type, &updated.status, &updated.start_date, &updated.end_date, &updated.budget, &updated.color, &updated.icon, &serde_json::to_string(&updated.metadata).unwrap(), &updated.updated_at, &updated.project_nr, &id]
    ).map_err(|e| e.to_string())?;

    Ok(updated)
}

/// Move a project between lifecycle states — the ONE writer of `lifecycle`.
///
/// `active` | `frozen` | `closed`, with `lifecycle_changed_at` /
/// `lifecycle_changed_by` / `lifecycle_note` stamped alongside. The state is
/// validated here rather than in the renderer because this command is the
/// boundary: a typo'd `'froze'` written straight to the column would be read by
/// the policy as an unknown value, and the whole point of a fail-safe policy is
/// that it must not have to guess. An unrecognised state is refused, not
/// coerced — the rule `resolveStatus` established for register vocabularies.
///
/// Idempotent: setting the state a project already holds is not an error and
/// does not rewrite the audit stamp, so a double-click cannot claim a project
/// was frozen at two different times.
#[command]
pub fn project_lifecycle_set(
    id: String,
    lifecycle: String,
    changed_by: Option<String>,
    note: Option<String>,
) -> Result<Project, String> {
    let next = lifecycle.trim().to_lowercase();
    let allowed = ["active", "frozen", "closed"];
    if !allowed.contains(&next.as_str()) {
        return Err(format!(
            "'{}' is not a project lifecycle state. Valid states: active, frozen, closed.",
            lifecycle
        ));
    }

    let current = project_get(id.clone())?.ok_or("Project not found")?;
    if current.lifecycle == next {
        return Ok(current);
    }

    let now = chrono::Utc::now().timestamp_millis();
    let by = changed_by.unwrap_or_default();
    let note_text = note.unwrap_or_default();

    let rows = database::execute(
        "UPDATE projects SET lifecycle=?1, lifecycle_changed_at=?2, lifecycle_changed_by=?3, lifecycle_note=?4, updated_at=?5 WHERE id=?6",
        &[&next, &now, &by, &note_text, &now, &id],
    )
    .map_err(|e| e.to_string())?;

    // Rows-affected, never assumed — the `project_delete` / `update_task`
    // lesson: a write that changed nothing must not be reported as a change.
    if rows == 0 {
        return Err("Project not found".to_string());
    }

    project_get(id)?.ok_or_else(|| "Project not found".to_string())
}

#[command]
pub fn project_delete(id: String) -> Result<usize, String> {
    // Rows affected — see task_delete's comment; same Undo-correctness fix.
    // Also the thing that made "delete a non-existent project reports
    // success" possible.
    //
    // Stage 2C (N10): most project-scoped tables already clean themselves
    // up via a declared `REFERENCES projects(id) ON DELETE CASCADE/SET
    // NULL` — SQLite enforces it, `PRAGMA foreign_keys = ON` is set on this
    // connection (see `init_database`). The 8 tables deleted explicitly
    // below are exactly the ones the Stage 2C schema probe found with NO
    // enforced FK to `projects` at all, each hand-classified as
    // project-owned data with no meaning once the project is gone —
    // matching the same register-cascade behaviour their siblings
    // (`rfis`, `change_orders`, `project_deliverables`) already get
    // declaratively. `procurement_bidders`, `discipline_monthly_plan` and
    // `discipline_monthly_actuals` also lack a *direct* FK to `projects`
    // but are already transitively cascaded via `package_id`/
    // `discipline_id`, verified by test, so they need no explicit line
    // here. `workflow_rules.project_id` is nullable and NULL already means
    // "applies to every project" — SET NULL would silently turn a
    // project-specific rule into a global one, so it is deleted outright,
    // not detached. `agent_action_log` and `agent_feedback` are
    // deliberately NOT touched: they are the audit trail and are meant to
    // outlive the project that produced them, the same intent the
    // FK-based SET NULL tables (`atlas_memory`, `email_intel`,
    // `meeting_minutes`) already express for other historical records.
    //
    // One transaction: a permanent delete must not leave the database
    // half-cleaned if any one statement fails.
    database::with_transaction(|conn| {
        conn.execute("DELETE FROM project_risks WHERE project_id = ?1", params![&id])
            .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM project_submittals WHERE project_id = ?1", params![&id])
            .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM project_health_history WHERE project_id = ?1", params![&id])
            .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM workflow_rules WHERE project_id = ?1", params![&id])
            .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM meeting_intelligence WHERE project_id = ?1", params![&id])
            .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM agent_approvals WHERE project_id = ?1", params![&id])
            .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM agent_questions WHERE project_id = ?1", params![&id])
            .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM site_photos WHERE project_id = ?1", params![&id])
            .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM projects WHERE id = ?1", params![&id])
            .map_err(|e| e.to_string())
    })
}

#[cfg(test)]
mod project_delete_integrity_tests {
    //! Stage 2C (N10) — proves database STATE, not just that `project_delete`
    //! returns `Ok`. Drives the real command against a real on-disk SQLite
    //! DB, exactly as `coordination_full_round_trip` does. Run serially
    //! (`--test-threads=1`, already the repo's mandated invocation) — shared
    //! global DB connection.
    use super::*;
    use crate::database;
    use rusqlite::Connection;

    const PROJECT_A: &str = "aaaaaaaa-1111-4111-8111-111111111111";
    const PROJECT_B: &str = "bbbbbbbb-2222-4222-8222-222222222222";

    /// Every table the Stage 2C schema probe found carrying a `project_id`
    /// column, EXCLUDING `agent_action_log` and `agent_feedback` — the two
    /// deliberately excluded from cleanup because they are the audit trail
    /// and are meant to survive. A row in any of the rest whose `project_id`
    /// is non-empty and does not match a real project is an orphan,
    /// regardless of whether it got there via FK CASCADE/SET NULL or this
    /// function's explicit cleanup — the reusable integrity assertion
    /// Stage 2C's brief asked for.
    const PROJECT_OWNED_TABLES: &[&str] = &[
        "tasks", "notes", "events", "rfis", "change_orders", "transmittals",
        "project_risks", "project_submittals", "project_deliverables",
        "project_finance_rows", "project_disciplines", "discipline_monthly_plan",
        "discipline_monthly_actuals", "project_health_history", "workflow_rules",
        "meeting_intelligence", "meeting_minutes", "agent_approvals",
        "agent_questions", "site_photos", "procurement_packages",
        "procurement_bidders", "coordination_milestones", "coordination_interfaces",
        "coordination_readiness", "scheduled_intents", "entity_links",
        "project_briefs", "project_knowledge_bases", "scaffold_sessions",
        "time_entries", "cost_analytics", "cost_estimates", "ai_contexts",
        "ai_conversations", "assets", "atlas_memory", "email_intel",
    ];

    fn assert_no_project_owned_orphans(conn: &Connection, label: &str) {
        let mut offenders = Vec::new();
        for table in PROJECT_OWNED_TABLES {
            let sql = format!(
                "SELECT COUNT(*) FROM {} WHERE project_id IS NOT NULL AND project_id != '' \
                 AND project_id NOT IN (SELECT id FROM projects)",
                table
            );
            let count: i64 = match conn.query_row(&sql, [], |r| r.get(0)) {
                Ok(c) => c,
                Err(e) => {
                    // A table that doesn't exist in this schema version, or
                    // has no project_id column, is not this check's concern.
                    if e.to_string().contains("no such") {
                        continue;
                    }
                    panic!("{}: integrity query failed on {}: {}", label, table, e);
                }
            };
            if count > 0 {
                offenders.push(format!("{} ({} orphaned row(s))", table, count));
            }
        }
        assert!(
            offenders.is_empty(),
            "{}: orphaned project-owned rows found: {}",
            label,
            offenders.join(", ")
        );
    }

    fn count_where(conn: &Connection, table: &str, project_id: &str) -> i64 {
        conn.query_row(
            &format!("SELECT COUNT(*) FROM {} WHERE project_id = ?1", table),
            params![project_id],
            |r| r.get(0),
        ).unwrap_or(-1)
    }

    /// Populates Project A across every category from Stage 2C's brief —
    /// direct FK-cascaded tables, transitively-cascaded tables (via a
    /// secondary FK), the 8 explicitly-cleaned tables, and the 2
    /// deliberately-retained audit tables — plus a control Project B.
    fn populate(conn: &Connection) {
        let now = 1_700_000_000_000i64;
        conn.execute(
            "INSERT INTO projects (id, name, status, created_at, updated_at) VALUES (?1,'Project A','active',?2,?2)",
            params![PROJECT_A, now],
        ).unwrap();
        conn.execute(
            "INSERT INTO projects (id, name, status, created_at, updated_at) VALUES (?1,'Project B','active',?2,?2)",
            params![PROJECT_B, now],
        ).unwrap();

        // Directly FK-CASCADEd tables (SQLite enforces these already).
        conn.execute(
            "INSERT INTO tasks (id, project_id, title, created_at, updated_at) VALUES ('t-a',?1,'Task A',0,0)",
            params![PROJECT_A],
        ).unwrap();
        conn.execute(
            "INSERT INTO notes (id, project_id, title, content, plain_text, created_at, updated_at) VALUES ('n-a',?1,'Note A','','',0,0)",
            params![PROJECT_A],
        ).unwrap();

        // The 8 tables this stage's fix cleans up explicitly (no FK at all).
        conn.execute(
            "INSERT INTO project_risks (id, project_id, title, created_at, updated_at) VALUES ('risk-a',?1,'Risk A',0,0)",
            params![PROJECT_A],
        ).unwrap();
        conn.execute(
            "INSERT INTO project_submittals (id, project_id, title, created_at, updated_at) VALUES ('sub-a',?1,'Submittal A',0,0)",
            params![PROJECT_A],
        ).unwrap();
        conn.execute(
            "INSERT INTO project_health_history (id, project_id, recorded_date, created_at) VALUES ('phh-a',?1,'2026-09-15',0)",
            params![PROJECT_A],
        ).unwrap();
        conn.execute(
            "INSERT INTO workflow_rules (id, name, project_id, condition_type, action_type, created_at) VALUES ('wr-a','Rule A',?1,'risk_score','notify',0)",
            params![PROJECT_A],
        ).unwrap();
        conn.execute(
            "INSERT INTO meeting_intelligence (id, project_id, notebook_id, analysis, updated_at) VALUES ('mi-a',?1,'kb-1','{}','2026-09-15')",
            params![PROJECT_A],
        ).unwrap();
        conn.execute(
            "INSERT INTO agent_approvals (id, project_id, tool_name, requested_at) VALUES ('appr-a',?1,'create_task',0)",
            params![PROJECT_A],
        ).unwrap();
        conn.execute(
            "INSERT INTO agent_questions (id, project_id, question, asked_at) VALUES ('q-a',?1,'Which vendor?',0)",
            params![PROJECT_A],
        ).unwrap();
        conn.execute(
            "INSERT INTO site_photos (id, project_id, file_name, file_path, created_at, updated_at) VALUES ('photo-a',?1,'p.jpg','/tmp/p.jpg',0,0)",
            params![PROJECT_A],
        ).unwrap();

        // Transitively-cascaded tables — no DIRECT FK to projects, but a
        // secondary FK (discipline_id / package_id) that itself cascades
        // from projects. Populated to prove the transitive chain actually
        // fires, not merely assumed from reading the schema.
        conn.execute(
            "INSERT INTO project_disciplines (id, project_id, name, created_at, updated_at) VALUES ('disc-a',?1,'Burður',0,0)",
            params![PROJECT_A],
        ).unwrap();
        conn.execute(
            "INSERT INTO discipline_monthly_plan (id, project_id, discipline_id, month, created_at, updated_at) VALUES ('dmp-a',?1,'disc-a','2026-09',0,0)",
            params![PROJECT_A],
        ).unwrap();
        conn.execute(
            "INSERT INTO discipline_monthly_actuals (id, project_id, discipline_id, month, created_at, updated_at) VALUES ('dma-a',?1,'disc-a','2026-09',0,0)",
            params![PROJECT_A],
        ).unwrap();
        conn.execute(
            "INSERT INTO procurement_packages (id, project_id, package_no, name, created_at, updated_at) VALUES ('pkg-a',?1,'PKG-1','Steypa',0,0)",
            params![PROJECT_A],
        ).unwrap();
        conn.execute(
            "INSERT INTO procurement_bidders (id, package_id, project_id, company_name, created_at, updated_at) VALUES ('bid-a','pkg-a',?1,'Verktaki ehf.',0,0)",
            params![PROJECT_A],
        ).unwrap();

        // scheduled_intents — declared FK CASCADE; populated to prove Atlas
        // autonomous state cannot keep firing for a deleted project.
        conn.execute(
            "INSERT INTO scheduled_intents (id, project_id, fire_at, created_at, updated_at) VALUES ('si-a',?1,999999999999,0,0)",
            params![PROJECT_A],
        ).unwrap();

        // Deliberately-retained audit tables.
        conn.execute(
            "INSERT INTO agent_action_log (id, timestamp, project_id, project_name, tool_name, result) VALUES ('log-a',0,?1,'Project A','create_task','success')",
            params![PROJECT_A],
        ).unwrap();
        conn.execute(
            "INSERT INTO agent_feedback (id, tool_name, decision, project_id, created_at) VALUES ('fb-a','create_task','approved',?1,0)",
            params![PROJECT_A],
        ).unwrap();

        // Control: Project B has its own task, untouched by anything done to A.
        conn.execute(
            "INSERT INTO tasks (id, project_id, title, created_at, updated_at) VALUES ('t-b',?1,'Task B',0,0)",
            params![PROJECT_B],
        ).unwrap();
    }

    /// A. Populated project deletion + B. control project survives +
    /// C. orphan prevention (via the reusable integrity sweep) + D.
    /// scheduled/background state, all in one drive against a real DB —
    /// this is the pre-fix reproduction AND the post-fix proof: the same
    /// fixture is asserted against both (git-stash-verified below).
    #[test]
    fn deleting_a_populated_project_leaves_no_orphan_and_does_not_touch_project_b() {
        let path_buf = std::env::temp_dir().join(format!("gn_proj_delete_{}.db", std::process::id()));
        let path = path_buf.to_str().unwrap();
        let _ = std::fs::remove_file(path);
        database::init_database(path).expect("init db");

        {
            let guard = database::get_connection();
            let conn = guard.as_ref().unwrap();
            populate(conn);
        }

        let deleted = project_delete(PROJECT_A.to_string()).expect("delete succeeds");
        assert_eq!(deleted, 1, "exactly the one project row is what this return value counts");

        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();

        // Every project-A-owned table is empty for A now — direct FK
        // CASCADE, transitive FK CASCADE, and this fix's explicit cleanup
        // all verified in the SAME assertion sweep.
        for table in [
            "tasks", "notes", "project_risks", "project_submittals",
            "project_health_history", "workflow_rules", "meeting_intelligence",
            "agent_approvals", "agent_questions", "site_photos",
            "project_disciplines", "discipline_monthly_plan", "discipline_monthly_actuals",
            "procurement_packages", "scheduled_intents",
        ] {
            assert_eq!(count_where(conn, table, PROJECT_A), 0, "{} must be empty for the deleted project", table);
        }
        // procurement_bidders has no direct project_id-based query used
        // elsewhere — checked via package_id since that's its real FK.
        let bidders: i64 = conn
            .query_row("SELECT COUNT(*) FROM procurement_bidders WHERE package_id = 'pkg-a'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(bidders, 0, "procurement_bidders must cascade transitively via package_id");

        // The audit trail survives, by design.
        assert_eq!(count_where(conn, "agent_action_log", PROJECT_A), 1, "the audit log must outlive the project");
        assert_eq!(count_where(conn, "agent_feedback", PROJECT_A), 1, "feedback history must outlive the project");

        // Project B and its data are completely untouched.
        let b_exists: i64 = conn.query_row("SELECT COUNT(*) FROM projects WHERE id = ?1", params![PROJECT_B], |r| r.get(0)).unwrap();
        assert_eq!(b_exists, 1, "Project B must still exist");
        assert_eq!(count_where(conn, "tasks", PROJECT_B), 1, "Project B's task must be untouched");

        assert_no_project_owned_orphans(conn, "after deleting a populated project");
    }

    /// F. Unknown/nonexistent project — must not report success.
    #[test]
    fn deleting_an_unknown_project_reports_zero_not_success() {
        let path_buf = std::env::temp_dir().join(format!("gn_proj_delete_unknown_{}.db", std::process::id()));
        let path = path_buf.to_str().unwrap();
        let _ = std::fs::remove_file(path);
        database::init_database(path).expect("init db");

        let deleted = project_delete("ffffffff-9999-4999-8999-999999999999".to_string()).expect("call succeeds");
        assert_eq!(deleted, 0, "nothing existed to delete — the count must say so honestly");
    }

    /// G. Repeated delete — deterministic and honest: the first call
    /// reports 1, the second (now a no-op) reports 0, never both 1.
    #[test]
    fn repeated_delete_is_deterministic_and_honest() {
        let path_buf = std::env::temp_dir().join(format!("gn_proj_delete_repeat_{}.db", std::process::id()));
        let path = path_buf.to_str().unwrap();
        let _ = std::fs::remove_file(path);
        database::init_database(path).expect("init db");
        {
            let guard = database::get_connection();
            let conn = guard.as_ref().unwrap();
            conn.execute(
                "INSERT INTO projects (id, name, status, created_at, updated_at) VALUES (?1,'Only','active',0,0)",
                params![PROJECT_A],
            ).unwrap();
        }

        let first = project_delete(PROJECT_A.to_string()).expect("first delete succeeds");
        assert_eq!(first, 1);
        let second = project_delete(PROJECT_A.to_string()).expect("second call does not error");
        assert_eq!(second, 0, "the project is already gone — repeating the delete must not claim it happened again");
    }
}

#[command]
pub fn project_summarize(id: String) -> Result<serde_json::Value, String> {
    let project = project_get(id.clone())?.ok_or("Project not found")?;
    let tasks = task_list(Some(id.clone()))?;
    let notes = note_list(Some(id.clone()))?;
    let events = event_list(Some(id), None, None)?;

    Ok(serde_json::json!({
        "project": project,
        "taskCount": tasks.len(),
        "tasks": tasks,
        "noteCount": notes.len(),
        "notes": notes,
        "eventCount": events.len(),
        "events": events
    }))
}

#[command]
pub fn project_link_knowledge_base(
    project_id: String,
    knowledge_base_id: String,
) -> Result<bool, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let id = Uuid::new_v4().to_string();

    database::execute(
        "INSERT OR IGNORE INTO project_knowledge_bases (id, project_id, knowledge_base_id, created_at) VALUES (?1, ?2, ?3, ?4)",
        &[&id, &project_id, &knowledge_base_id, &now]
    ).map_err(|e| e.to_string())?;

    Ok(true)
}

#[command]
pub fn project_unlink_knowledge_base(
    project_id: String,
    knowledge_base_id: String,
) -> Result<bool, String> {
    database::execute(
        "DELETE FROM project_knowledge_bases WHERE project_id = ?1 AND knowledge_base_id = ?2",
        &[&project_id, &knowledge_base_id],
    )
    .map_err(|e| e.to_string())?;

    Ok(true)
}

#[command]
pub fn project_get_linked_knowledge_bases(id: String) -> Result<Vec<KnowledgeBase>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    // The count is derived from `knowledge_base_documents` — exactly the same
    // authoritative source `knowledgebase_list` reads. There is no
    // `knowledge_bases.document_count` column, so a stored counter cannot be
    // trusted (and the previous hardcoded `0` was wrong for every populated
    // notebook). The project filter stays on the link table, so a notebook
    // linked only to another project is never counted here.
    let mut stmt = conn.prepare(
        "SELECT kb.id, kb.name, kb.description, kb.created_at, kb.updated_at, COUNT(kbd.id)
         FROM knowledge_bases kb
         JOIN project_knowledge_bases pkb ON kb.id = pkb.knowledge_base_id
         LEFT JOIN knowledge_base_documents kbd ON kb.id = kbd.knowledge_base_id
         WHERE pkb.project_id = ?1
         GROUP BY kb.id
         ORDER BY kb.updated_at DESC",
    )
    .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([&id], |row| {
            Ok(KnowledgeBase {
                id: row.get(0)?,
                name: row.get(1)?,
                description: row.get(2)?,
                created_at: row.get(3)?,
                updated_at: row.get(4)?,
                document_count: row.get(5)?,
            })
        })
        .map_err(|e| e.to_string())?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod project_linked_kb_document_count_tests {
    //! Project Knowledge must report the AUTHORITATIVE document count.
    //!
    //! `project_get_linked_knowledge_bases` returned `document_count: 0` for
    //! every linked notebook while the Notebook page showed its documents.
    //! `knowledgebase_list` already derives the count from
    //! `knowledge_base_documents`; this command must read the same source
    //! rather than a hardcoded zero.
    //!
    //! Real on-disk SQLite per test, serial (`--test-threads=1`) because
    //! `database` holds one global connection.
    use super::*;
    use crate::database;

    const PROJECT_A: &str = "kbc-project-a";
    const PROJECT_B: &str = "kbc-project-b";

    fn init_db(label: &str) -> String {
        let path_buf = std::env::temp_dir()
            .join(format!("gn_kb_count_{}_{}.db", label, std::process::id()));
        let path = path_buf.to_str().unwrap().to_string();
        let _ = std::fs::remove_file(&path);
        database::init_database(&path).expect("init db");
        path
    }

    fn insert_project(conn: &rusqlite::Connection, id: &str, name: &str) {
        conn.execute(
            "INSERT INTO projects (id, name, status, created_at, updated_at) VALUES (?1, ?2, 'active', 0, 0)",
            params![id, name],
        )
        .unwrap();
    }

    fn insert_kb(conn: &rusqlite::Connection, id: &str, name: &str) {
        conn.execute(
            "INSERT INTO knowledge_bases (id, name, description, created_at, updated_at) VALUES (?1, ?2, '', 0, 0)",
            params![id, name],
        )
        .unwrap();
    }

    fn insert_document(conn: &rusqlite::Connection, id: &str, kb_id: &str, name: &str) {
        conn.execute(
            "INSERT INTO knowledge_base_documents (id, knowledge_base_id, name, content, type, created_at, updated_at)
             VALUES (?1, ?2, ?3, 'body', 'text', 0, 0)",
            params![id, kb_id, name],
        )
        .unwrap();
    }

    fn link(conn: &rusqlite::Connection, id: &str, project_id: &str, kb_id: &str) {
        conn.execute(
            "INSERT INTO project_knowledge_bases (id, project_id, knowledge_base_id, created_at) VALUES (?1, ?2, ?3, 0)",
            params![id, project_id, kb_id],
        )
        .unwrap();
    }

    /// A holds two populated/empty notebooks plus a shared one. B holds its own
    /// populated notebook and the SAME shared notebook. One notebook is linked
    /// to no project at all.
    fn seed(conn: &rusqlite::Connection) {
        insert_project(conn, PROJECT_A, "Project A");
        insert_project(conn, PROJECT_B, "Project B");

        insert_kb(conn, "kb-a", "A populated");
        insert_document(conn, "doc-a1", "kb-a", "a1.pdf");
        insert_document(conn, "doc-a2", "kb-a", "a2.pdf");
        link(conn, "link-a", PROJECT_A, "kb-a");

        insert_kb(conn, "kb-empty", "A empty");
        link(conn, "link-empty", PROJECT_A, "kb-empty");

        insert_kb(conn, "kb-b", "B populated");
        insert_document(conn, "doc-b1", "kb-b", "b1.pdf");
        insert_document(conn, "doc-b2", "kb-b", "b2.pdf");
        insert_document(conn, "doc-b3", "kb-b", "b3.pdf");
        link(conn, "link-b", PROJECT_B, "kb-b");

        insert_kb(conn, "kb-shared", "Shared");
        insert_document(conn, "doc-s1", "kb-shared", "shared.pdf");
        link(conn, "link-sa", PROJECT_A, "kb-shared");
        link(conn, "link-sb", PROJECT_B, "kb-shared");

        insert_kb(conn, "kb-unlinked", "Nobody's");
        insert_document(conn, "doc-u1", "kb-unlinked", "orphan.pdf");
    }

    fn counts(project_id: &str) -> Vec<(String, i32)> {
        project_get_linked_knowledge_bases(project_id.to_string())
            .expect("linked knowledge bases")
            .into_iter()
            .map(|kb| (kb.id, kb.document_count))
            .collect()
    }

    #[test]
    fn populated_linked_notebook_reports_its_document_count() {
        let _path = init_db("populated");
        {
            let guard = database::get_connection();
            seed(guard.as_ref().unwrap());
        }

        let a = counts(PROJECT_A);
        assert!(
            a.contains(&("kb-a".to_string(), 2)),
            "a linked notebook with two documents must report 2, got {:?}",
            a
        );
    }

    #[test]
    fn empty_linked_notebook_reports_zero() {
        let _path = init_db("empty");
        {
            let guard = database::get_connection();
            seed(guard.as_ref().unwrap());
        }

        let a = counts(PROJECT_A);
        assert!(
            a.contains(&("kb-empty".to_string(), 0)),
            "a linked notebook with no documents must report 0, got {:?}",
            a
        );
    }

    #[test]
    fn unlinked_notebook_is_not_returned() {
        let _path = init_db("unlinked");
        {
            let guard = database::get_connection();
            seed(guard.as_ref().unwrap());
        }

        let a = counts(PROJECT_A);
        assert!(
            !a.iter().any(|(id, _)| id == "kb-unlinked"),
            "a notebook linked to no project must never appear in a project's knowledge tab: {:?}",
            a
        );
    }

    #[test]
    fn another_projects_notebook_and_documents_are_isolated() {
        let _path = init_db("isolation");
        {
            let guard = database::get_connection();
            seed(guard.as_ref().unwrap());
        }

        let a = counts(PROJECT_A);
        let b = counts(PROJECT_B);

        assert!(
            !a.iter().any(|(id, _)| id == "kb-b"),
            "Project A must not see Project B's notebook: {:?}",
            a
        );
        assert!(
            !b.iter().any(|(id, _)| id == "kb-a"),
            "Project B must not see Project A's notebook: {:?}",
            b
        );
        // B's own notebook count is its own, not the sum of every notebook.
        assert!(b.contains(&("kb-b".to_string(), 3)));
        assert!(a.contains(&("kb-a".to_string(), 2)));
    }

    #[test]
    fn a_shared_notebook_reports_the_same_canonical_count_to_both_projects() {
        let _path = init_db("shared");
        {
            let guard = database::get_connection();
            seed(guard.as_ref().unwrap());
        }

        let a = counts(PROJECT_A);
        let b = counts(PROJECT_B);
        assert_eq!(
            a.iter().find(|(id, _)| id == "kb-shared").map(|(_, n)| *n),
            Some(1),
            "shared notebook count for A: {:?}",
            a
        );
        assert_eq!(
            b.iter().find(|(id, _)| id == "kb-shared").map(|(_, n)| *n),
            Some(1),
            "the SAME notebook must report the same authoritative count for B: {:?}",
            b
        );
    }

    #[test]
    fn deleting_a_document_reduces_the_count() {
        let path = init_db("deleted");
        {
            let guard = database::get_connection();
            seed(guard.as_ref().unwrap());
            // This is what `knowledgebase_delete_document` removes (the row is
            // the document's identity — there is no soft-delete flag).
            guard
                .as_ref()
                .unwrap()
                .execute("DELETE FROM knowledge_base_documents WHERE id = 'doc-a1'", [])
                .unwrap();
        }

        let a = counts(PROJECT_A);
        assert!(
            a.contains(&("kb-a".to_string(), 1)),
            "a deleted document must not be counted, got {:?}",
            a
        );

        let _ = std::fs::remove_file(path);
    }
}


// ============================================================================
// TASK COMMANDS
// ============================================================================

/// Next `sort_order` for a project, read on the caller's connection.
/// A task dependency is a canonical cross-row reference, so it is validated at
/// the PERSISTENCE boundary: the predecessor must exist, be in the SAME project,
/// and not be the task itself. `task_create` used to discard dependencies
/// entirely; now that one is stored, an unvalidated model-supplied id would be a
/// writable cross-project link. Refuses the whole call rather than dropping it.
fn validate_dependency_targets(
    conn: &rusqlite::Connection,
    project_id: &str,
    dependencies: &[String],
    own_id: Option<&str>,
    label: &str,
) -> Result<(), String> {
    for dep_id in dependencies {
        if let Some(own) = own_id {
            if dep_id == own {
                return Err(format!("{label} cannot depend on itself"));
            }
        }
        let dep_project: Option<String> = conn
            .query_row(
                "SELECT project_id FROM tasks WHERE id = ?1",
                params![dep_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        match dep_project {
            None => {
                return Err(format!(
                    "{label} depends on a task that does not exist ({dep_id}); nothing was created"
                ))
            }
            Some(pid) if pid != project_id => {
                return Err(format!(
                    "{label} depends on a task in another project ({dep_id}); nothing was created"
                ))
            }
            Some(_) => {}
        }
    }
    Ok(())
}

fn next_task_sort_order(conn: &rusqlite::Connection, project_id: &str) -> i32 {
    let max_order: Option<i32> = conn
        .query_row(
            "SELECT MAX(sort_order) FROM tasks WHERE project_id = ?1",
            params![project_id],
            |row| row.get(0),
        )
        .ok();
    max_order.unwrap_or(0) + 1
}

/// Build the canonical Task from `task_create` input.
///
/// ONE builder for the ordinary chat path and the B3 proposal-bound transaction:
/// both must produce the same columns/defaults, or the frozen equality check in
/// the transaction would compare two different application behaviours.
fn task_from_data(
    data: &serde_json::Value,
    project_id: String,
    sort_order: i32,
) -> Result<Task, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let id = Uuid::new_v4().to_string();

    Ok(Task {
        id,
        project_id,
        title: data
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("Untitled")
            .to_string(),
        description: data
            .get("description")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        status: data
            .get("status")
            .and_then(|v| v.as_str())
            .unwrap_or("todo")
            .to_string(),
        priority: data
            .get("priority")
            .and_then(|v| v.as_str())
            .unwrap_or("medium")
            .to_string(),
        assignee: data
            .get("assignee")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        estimated_hours: data.get("estimatedHours").and_then(|v| v.as_f64()),
        actual_hours: None,
        dependencies: data
            .get("dependencies")
            .and_then(|v| v.as_array())
            .map(|arr| arr.iter().filter_map(|t| t.as_str().map(|s| s.to_string())).collect())
            .unwrap_or_default(),
        tags: data
            .get("tags")
            .and_then(|v| v.as_array())
            .map(|arr| arr.iter().filter_map(|t| t.as_str().map(|s| s.to_string())).collect())
            .unwrap_or_default(),
        // Handle both string (YYYY-MM-DD) and i64 (unix timestamp) for dates
        due_date: {
            if let Some(v) = data.get("dueDate") {
                if let Some(s) = v.as_str() {
                    if let Ok(date) = chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d") {
                        Some(
                            date.and_hms_opt(23, 59, 59)
                                .unwrap()
                                .and_utc()
                                .timestamp_millis(),
                        )
                    } else {
                        None
                    }
                } else {
                    v.as_i64()
                }
            } else {
                None
            }
        },
        start_date: {
            if let Some(v) = data.get("startDate") {
                if let Some(s) = v.as_str() {
                    if let Ok(date) = chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d") {
                        Some(
                            date.and_hms_opt(0, 0, 0)
                                .unwrap()
                                .and_utc()
                                .timestamp_millis(),
                        )
                    } else {
                        None
                    }
                } else {
                    v.as_i64()
                }
            } else {
                None
            }
        },
        kanban_column: {
            // Guarantee kanban_column always matches status so KanbanBoard grouping is consistent.
            let raw = data
                .get("kanbanColumn")
                .or(data.get("kanban_column"))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let status_val = data
                .get("status")
                .and_then(|v| v.as_str())
                .unwrap_or("todo");
            if raw.is_empty() {
                status_val.to_string()
            } else {
                raw.to_string()
            }
        },
        sort_order,
        completed_at: None,
        created_at: now,
        updated_at: now,
        metadata: data.get("metadata").cloned(),
    })
}

/// ONE task INSERT. The ordinary path writes `created_by_proposal_id=''`; the B3
/// proposal-bound transaction writes the proposal id, which the UNIQUE partial
/// index turns into the immutable exactly-once link.
fn insert_task_row(
    conn: &rusqlite::Connection,
    task: &Task,
    created_by_proposal_id: &str,
) -> Result<(), String> {
    let metadata_json = task.metadata.clone().unwrap_or(serde_json::json!({}));
    // The builder reads `dependencies`/`tags` from the input (task_create has
    // always accepted them), but this INSERT used to hard-code `"[]"` for both —
    // so a dependency supplied at creation was silently discarded while
    // `task_update` wrote one correctly. Part C (2026-11-07): persist what the
    // row actually carries.
    let dependencies_json =
        serde_json::to_string(&task.dependencies).unwrap_or_else(|_| "[]".to_string());
    let tags_json = serde_json::to_string(&task.tags).unwrap_or_else(|_| "[]".to_string());
    conn.execute(
        "INSERT INTO tasks (id, project_id, title, description, status, priority, assignee, estimated_hours, actual_hours, dependencies, tags, due_date, start_date, kanban_column, sort_order, completed_at, created_at, updated_at, metadata, created_by_proposal_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)",
        params![
            &task.id,
            &task.project_id,
            &task.title,
            &task.description,
            &task.status,
            &task.priority,
            &task.assignee,
            &task.estimated_hours,
            &task.actual_hours,
            &dependencies_json,
            &tags_json,
            &task.due_date,
            &task.start_date,
            &task.kanban_column,
            &task.sort_order,
            &task.completed_at,
            &task.created_at,
            &task.updated_at,
            metadata_json.to_string(),
            created_by_proposal_id
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn read_task_by_id(conn: &rusqlite::Connection, id: &str) -> Result<Option<Task>, String> {
    conn.query_row("SELECT * FROM tasks WHERE id = ?1", [id], map_task_row)
        .optional()
        .map_err(|e| format!("could not read the task: {}", e))
}

/// The transaction's verdict. A `Refused` outcome is COMMITTED (the proposal
/// was expired inside the transaction) and is mapped to the command's `Err` only
/// after `with_transaction` returns Ok — M-1.
enum ProposalTaskOutcome {
    Applied(Task),
    AlreadyApplied(Task),
    Refused { code: &'static str, reason: String },
}

fn same_text(a: Option<&str>, b: Option<&str>) -> bool {
    a.unwrap_or("") == b.unwrap_or("")
}

/// Revision 4 §2.1 — the ONE authoritative apply transaction.
///
/// Everything database-dependent is inside the transaction and uses the HELD
/// connection. It never calls `database::execute` (the same global mutex would
/// deadlock). Any `Err` rolls the whole thing back, including a task insert that
/// has not yet been receipted.
fn apply_proposal_task_in(
    conn: &rusqlite::Connection,
    data: &serde_json::Value,
    proposal_id: &str,
    claim_token: &str,
) -> Result<ProposalTaskOutcome, String> {
    database::b3_storage_readiness(conn)?;
    let now = chrono::Utc::now().timestamp_millis();
    let proposal = super::meeting_proposals::read_proposal(conn, proposal_id)?
        .ok_or_else(|| "the meeting proposal does not exist".to_string())?;

    // ── 1. PROPOSAL + IMMUTABLE LINK (checked BEFORE status/claim) ───────────
    if proposal.source_kind != "meeting"
        || proposal.tool_name != "create_task"
        || proposal.action_type != "create_task"
    {
        return Err(
            "this task path accepts only an approved meeting create_task proposal".to_string(),
        );
    }
    let proposal_project = proposal
        .project_id
        .clone()
        .unwrap_or_default()
        .trim()
        .to_string();
    if proposal_project.is_empty() || proposal.source_item_token.trim().is_empty() {
        return Err("the proposal is missing its project or saved item identity".to_string());
    }
    if let Some(link) = super::meeting_proposals::linked_task_for(conn, proposal_id)? {
        if link.project_id != proposal_project {
            return Err(format!(
                "conflict: the immutable task link points at project {}, not the proposal's project",
                link.project_id
            ));
        }
        return match proposal.status.as_str() {
            "applied" => match read_task_by_id(conn, &link.id)? {
                Some(task) => Ok(ProposalTaskOutcome::AlreadyApplied(task)),
                None => Err("the proposal's task link points at a missing row".to_string()),
            },
            "approved" => {
                if !super::meeting_proposals::receipt_applied_from_link_in(
                    conn,
                    proposal_id,
                    &link.id,
                    &link.title,
                    now,
                )? {
                    return Err(
                        "the proposal changed while its link was being reconciled".to_string(),
                    );
                }
                match read_task_by_id(conn, &link.id)? {
                    Some(task) => Ok(ProposalTaskOutcome::AlreadyApplied(task)),
                    None => Err("the proposal's task link points at a missing row".to_string()),
                }
            }
            other => Err(format!(
                "conflict: a task link exists while the proposal is {}",
                other
            )),
        };
    }
    if proposal.status != "approved" {
        return Err(format!("the proposal is {}; it cannot be applied", proposal.status));
    }
    if proposal.claim_token.is_empty() || proposal.claim_token != claim_token {
        return Err("the claim token does not own this proposal".to_string());
    }
    if proposal.claim_lease_until.map(|until| until < now).unwrap_or(true) {
        return Err("the claim lease expired before the transaction; no task was written".to_string());
    }
    // INV-C4: no write before a successful dispatch CAS. The TS apply always
    // dispatches first; this makes a direct IPC caller unable to skip it with a
    // stolen/observed claim token.
    if proposal.dispatch_started_at.is_none() {
        return Err("the proposal was not dispatched; no task was written".to_string());
    }

    // ── 2. PROJECT BINDING (§3 P1/P2/P3/P6) ─────────────────────────────────
    let incoming_project = data
        .get("projectId")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    if incoming_project != proposal_project {
        return Err(
            "project_mismatch: the executed action names a different project than the proposal"
                .to_string(),
        );
    }
    let frozen_value: serde_json::Value = serde_json::from_str(&proposal.tool_args)
        .map_err(|_| "the frozen action arguments are unreadable".to_string())?;
    let frozen = frozen_value
        .as_object()
        .ok_or_else(|| "the frozen action arguments are not an object".to_string())?;
    let frozen_project = frozen.get("projectId").and_then(|v| v.as_str()).unwrap_or("");
    if frozen_project != proposal_project {
        return Err(
            "project_mismatch: the frozen action is bound to a different project".to_string(),
        );
    }
    let meeting_id = proposal.source_meeting_id.trim().to_string();
    let source_context =
        super::meeting_proposals::MeetingSourceContext::load(conn, &meeting_id)?;

    // ── 3. MEETING + SOURCE FRESHNESS (the P-12 verdict, same helper) ───────
    // The verdict enforces §3 P2 itself: a missing meeting, an unbound meeting
    // and a meeting moved to another project all expire the proposal inside this
    // transaction (a committed refusal), rather than rolling back and leaving it
    // approved.
    match super::meeting_proposals::verify_meeting_proposal_source(conn, &source_context, &proposal)? {
        verdict
            if verdict.outcome == super::meeting_proposals::MeetingSourceOutcome::Expire =>
        {
            if !super::meeting_proposals::expire_for_claim_in(
                conn,
                proposal_id,
                claim_token,
                &verdict.reason,
                now,
            )? {
                return Err("conflict: the proposal changed while it was being verified".to_string());
            }
            return Ok(ProposalTaskOutcome::Refused {
                code: "stale",
                reason: verdict.reason,
            });
        }
        verdict
            if verdict.outcome == super::meeting_proposals::MeetingSourceOutcome::Promote =>
        {
            let promotion = verdict.promotion.ok_or_else(|| {
                "a promotion verdict carried no completed identity".to_string()
            })?;
            if super::meeting_proposals::promotion_collides(
                conn,
                proposal_id,
                &meeting_id,
                &promotion,
            )? {
                let reason = "the item number completed to a saved id that another proposal already holds";
                if !super::meeting_proposals::expire_for_claim_in(
                    conn,
                    proposal_id,
                    claim_token,
                    reason,
                    now,
                )? {
                    return Err(
                        "conflict: the proposal changed while its identity was completing"
                            .to_string(),
                    );
                }
                return Ok(ProposalTaskOutcome::Refused {
                    code: "stale",
                    reason: reason.to_string(),
                });
            }
            super::meeting_proposals::apply_promotion_for_claim(
                conn,
                proposal_id,
                claim_token,
                &promotion,
            )?;
        }
        _ => {}
    }

    // ── 4. CURRENT LIFECYCLE AGAINST THE DATABASE ───────────────────────────
    let expected_lifecycle = data
        .get("proposalExpectedLifecycle")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    let expected_status = data
        .get("proposalExpectedProjectStatus")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    let expected_changed_at = match data.get("proposalExpectedLifecycleChangedAt") {
        None | Some(serde_json::Value::Null) => None,
        Some(value) => value
            .as_i64()
            .ok_or_else(|| "the authorised lifecycle stamp is invalid".to_string())
            .map(Some)?,
    };
    let can_apply_mutation = data
        .get("proposalAuthorityCanApplyMutation")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    if !can_apply_mutation || expected_lifecycle.is_empty() || expected_status.is_empty() {
        return Err(
            "the proposal-bound task path requires the full authorised lifecycle snapshot"
                .to_string(),
        );
    }
    if let Some(reason) = super::meeting_proposals::project_snapshot_refusal(
        conn,
        &proposal_project,
        expected_lifecycle,
        expected_status,
        expected_changed_at,
    )? {
        if !super::meeting_proposals::expire_for_claim_in(
            conn,
            proposal_id,
            claim_token,
            &reason,
            now,
        )? {
            return Err("conflict: the proposal changed while the project was re-read".to_string());
        }
        return Ok(ProposalTaskOutcome::Refused {
            code: "lifecycle_refused",
            reason,
        });
    }

    // ── 5. EXECUTED ARGS MUST EQUAL THE FROZEN ARGS (no re-aim) ─────────────
    if !same_text(
        data.get("title").and_then(|v| v.as_str()).map(str::trim),
        frozen.get("title").and_then(|v| v.as_str()).map(str::trim),
    ) || !same_text(
        data.get("description").and_then(|v| v.as_str()),
        frozen.get("description").and_then(|v| v.as_str()),
    ) || !same_text(
        data.get("assignee").and_then(|v| v.as_str()),
        frozen.get("assignee").and_then(|v| v.as_str()),
    ) || !same_text(
        data.get("dueDate").and_then(|v| v.as_str()),
        frozen.get("dueDate").and_then(|v| v.as_str()),
    ) {
        return Err(
            "field_mismatch: the executed task fields differ from the approved action; nothing was written"
                .to_string(),
        );
    }

    // ── 6. INSERT + RECEIPT IN THE SAME TRANSACTION ─────────────────────────
    let mut task_data = serde_json::Map::new();
    task_data.insert(
        "projectId".to_string(),
        serde_json::Value::String(proposal_project.clone()),
    );
    for key in ["title", "description", "assignee", "dueDate"] {
        if let Some(value) = data.get(key) {
            task_data.insert(key.to_string(), value.clone());
        }
    }
    let sort_order = next_task_sort_order(conn, &proposal_project);
    let task = task_from_data(
        &serde_json::Value::Object(task_data),
        proposal_project,
        sort_order,
    )?;
    insert_task_row(conn, &task, proposal_id)?;
    if !super::meeting_proposals::receipt_applied_for_claim_in(
        conn,
        proposal_id,
        claim_token,
        &task.id,
        &task.title,
        now,
    )? {
        return Err(
            "conflict: the applied receipt could not be recorded; the task insert was rolled back"
                .to_string(),
        );
    }
    Ok(ProposalTaskOutcome::Applied(task))
}

fn create_task_from_proposal(
    data: &serde_json::Value,
    proposal_id: &str,
    claim_token: &str,
) -> Result<Task, String> {
    let outcome = database::with_transaction(|conn| {
        apply_proposal_task_in(conn, data, proposal_id, claim_token)
    })?;
    match outcome {
        ProposalTaskOutcome::Applied(task) | ProposalTaskOutcome::AlreadyApplied(task) => Ok(task),
        // M-1: a COMMITTED refusal is mapped to the command's Err only AFTER the
        // transaction wrapper has committed the expiry. The apply never trusts
        // this text; it reads the authoritative outcome.
        ProposalTaskOutcome::Refused { code, reason } => {
            Err(format!("b3_meeting_apply_refused:{}: {}", code, reason))
        }
    }
}

#[command]
pub fn task_create(data: serde_json::Value) -> Result<Task, String> {
    // The proposal branch is selected ONLY by trusted internal fields. A model
    // cannot mint an approved claim token, so guessing `proposalId` selects
    // nothing and reaches no task field.
    let proposal_id = data
        .get("proposalId")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if let Some(proposal_id) = proposal_id {
        let claim_token = data
            .get("proposalClaimToken")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .ok_or("the proposal-bound task path requires its claim token")?;
        return create_task_from_proposal(&data, proposal_id, claim_token);
    }

    let project_id = data
        .get("projectId")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .ok_or("projectId is required for task creation")?
        .to_string();

    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let sort_order = next_task_sort_order(conn, &project_id);
    let task = task_from_data(&data, project_id, sort_order)?;
    validate_dependency_targets(
        conn,
        &task.project_id,
        &task.dependencies,
        Some(task.id.as_str()),
        "the task",
    )?;
    insert_task_row(conn, &task, "")?;
    Ok(task)
}

/// Create a whole validated task batch in ONE transaction (2026-11-06).
///
/// The renderer has already resolved the project and validated every item
/// (title/owner/date/priority/duplicates) under the user's own authority. This
/// command is the PERSISTENCE boundary, so it re-checks the two things a
/// concurrent change could invalidate — the project exists and is Active — and
/// refuses rather than writing into a parked project.
///
/// Exactly-once: `batchId` is an application-minted, stable identity stored in
/// each row's metadata. A replay of the same batch (a retry, a resumed apply, a
/// restart) returns the rows it already created instead of inserting again. The
/// INSERTs and the idempotency check share one `BEGIN IMMEDIATE` transaction, so
/// a crash leaves either the whole batch or nothing.
///
/// `task_from_data` deliberately treats an unparseable date string as "no
/// date". The batch path is stricter: an impossible date is a REFUSAL here, not
/// a silently dropped field.
#[command]
pub fn task_create_batch(data: serde_json::Value) -> Result<serde_json::Value, String> {
    let project_id = data
        .get("projectId")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("projectId is required for a task batch")?
        .to_string();
    let batch_id = data
        .get("batchId")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("batchId is required for a task batch")?
        .to_string();
    if batch_id.len() > 160
        || !batch_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, ':' | '-' | '_'))
    {
        return Err("the batch id is not a valid application identity".to_string());
    }
    let items = data
        .get("tasks")
        .and_then(|v| v.as_array())
        .ok_or("tasks must be an array")?;
    if items.is_empty() {
        return Err("a task batch needs at least one task".to_string());
    }
    if items.len() > 25 {
        return Err("a task batch is limited to 25 tasks".to_string());
    }

    database::with_transaction(|conn| {
        // ── 1. The project must exist and be writable ────────────────────────
        let project: Option<(Option<String>, Option<String>)> = conn
            .query_row(
                "SELECT lifecycle, status FROM projects WHERE id = ?1",
                params![&project_id],
                |row| Ok((row.get(0).ok(), row.get(1).ok())),
            )
            .ok();
        let (lifecycle, status) = project.ok_or_else(|| {
            format!("no project {} exists, so the batch was not created", project_id)
        })?;
        let lifecycle = lifecycle
            .unwrap_or_else(|| "active".to_string())
            .trim()
            .to_lowercase();
        if lifecycle != "active" {
            return Err(format!(
                "the project is {}; a task batch is not applied to a parked or unknown-state project. Nothing was changed.",
                lifecycle
            ));
        }
        let status = status.unwrap_or_default().trim().to_lowercase();
        if matches!(status.as_str(), "completed" | "archived" | "cancelled") {
            return Err(format!(
                "the project status is {}; a task batch is not applied to a finished project. Nothing was changed.",
                status
            ));
        }

        // ── 2. Exactly-once: has this batch already been persisted? ──────────
        //
        // `_` is a LIKE wildcard and the identity legitimately allows it, so an
        // unescaped pattern would let `batch-a_b` match `batch-aXb` (the same
        // defect class as `atlas_proposal_list`'s prefix lookup). Escape the
        // identity and declare the escape character.
        let escaped = batch_id
            .replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_");
        let marker = format!("%\"batchId\":\"{}\"%", escaped);
        let mut existing: Vec<Task> = {
            let mut stmt = conn
                .prepare(
                    "SELECT * FROM tasks WHERE project_id = ?1 AND metadata LIKE ?2 ESCAPE '\\' ORDER BY sort_order ASC",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![&project_id, &marker], map_task_row)
                .map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?
        };
        // The renderer maps `existing[position]` back to the approved item at the
        // SAME position. A drag-reorder changes `sort_order`, so the replay must
        // order by the batch's own index, not the presentation order.
        existing.sort_by_key(|task| {
            task.metadata
                .as_ref()
                .and_then(|m| m.get("batchIndex"))
                .and_then(|v| v.as_i64())
                .unwrap_or(i64::from(task.sort_order))
        });
        if !existing.is_empty() {
            if existing.len() != items.len() {
                return Err(
                    "this batch has already been partially persisted; refusing to apply it again. Nothing was changed."
                        .to_string(),
                );
            }
            // An application identity is still caller-supplied input. A replay
            // may return ONLY the rows this batch created — never a different
            // task set that happened to present the same id. Titles are the
            // stable identity the renderer derives and validates against the
            // user's own words.
            let same_titles = items.iter().zip(existing.iter()).all(|(item, task)| {
                let requested = item
                    .get("title")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .unwrap_or("");
                requested == task.title.trim()
            });
            if !same_titles {
                return Err(
                    "this batch id is already used by a different task batch; refusing to reuse it. Nothing was changed."
                        .to_string(),
                );
            }
            return Ok(serde_json::json!({
                "batchId": batch_id,
                "created": [],
                "existing": serde_json::to_value(&existing).unwrap_or(serde_json::json!([])),
                "replayed": true,
            }));
        }

        // ── 3. Validate every row BEFORE the first INSERT ────────────────────
        let mut sort_order = next_task_sort_order(conn, &project_id);
        let mut built: Vec<Task> = Vec::with_capacity(items.len());
        for (index, item) in items.iter().enumerate() {
            let label = format!("task {}", index + 1);
            let object = item
                .as_object()
                .ok_or_else(|| format!("{} is not an object", label))?;
            let title = object
                .get("title")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .unwrap_or("");
            if title.is_empty() {
                return Err(format!("{} has no title", label));
            }
            if title.chars().count() > 200 {
                return Err(format!("{} has a title longer than 200 characters", label));
            }
            for (field, kind) in [("dueDate", "due"), ("startDate", "start")] {
                if let Some(value) = object.get(field) {
                    match value {
                        serde_json::Value::String(text) => {
                            if chrono::NaiveDate::parse_from_str(text.trim(), "%Y-%m-%d").is_err() {
                                return Err(format!(
                                    "{} has an invalid {} \"{}\"; nothing was created",
                                    label, kind, text
                                ));
                            }
                        }
                        serde_json::Value::Number(number) => {
                            if number.as_i64().is_none() {
                                return Err(format!("{} has an invalid {} value", label, kind));
                            }
                        }
                        serde_json::Value::Null => {}
                        _ => {
                            return Err(format!("{} has an invalid {} type", label, kind));
                        }
                    }
                }
            }
            for field in ["priority", "status"] {
                if let Some(value) = object.get(field) {
                    if !value.is_string() {
                        return Err(format!("{} has a non-text {}", label, field));
                    }
                }
            }

            // Part C (2026-11-07): `dependencies` are EXISTING task ids and are
            // validated at the persistence boundary by the ONE helper. A
            // dependency on a missing task, or on a task in ANOTHER project, is
            // refused before anything is written — the same "never guess the
            // row" rule the rest of the app follows. Batch-local predecessors
            // arrive separately as `dependencyIndexes` and are resolved below.
            if let Some(deps) = object.get("dependencies") {
                if !deps.is_null() {
                    let arr = deps
                        .as_array()
                        .ok_or_else(|| format!("{} has invalid dependencies", label))?;
                    let ids: Vec<String> = arr
                        .iter()
                        .map(|dep| {
                            dep.as_str()
                                .map(|s| s.to_string())
                                .ok_or_else(|| format!("{} has a non-text dependency", label))
                        })
                        .collect::<Result<_, _>>()?;
                    validate_dependency_targets(conn, &project_id, &ids, None, &label)?;
                }
            }

            // Provenance is the APP's, never the model's: overwrite any supplied
            // metadata with the stable batch identity.
            let mut row = item.clone();
            row["metadata"] = serde_json::json!({
                "batchId": batch_id,
                "batchIndex": index,
            });
            let task = task_from_data(&row, project_id.clone(), sort_order)?;
            sort_order += 1;
            built.push(task);
        }

        // ── 3b. Resolve batch-local predecessors (Part C, 2026-11-07) ────────
        //
        // The renderer resolves the user's "depends on item 3"/title tokens to
        // 0-based positions in THIS batch. Ids do not exist until the tasks are
        // built, so resolve them here and apply them inside the SAME
        // transaction: a dependency can never be written by a second pass that
        // might fail after the tasks already exist.
        let mut edges: Vec<Vec<usize>> = vec![Vec::new(); built.len()];
        for (index, item) in items.iter().enumerate() {
            let Some(raw) = item.get("dependencyIndexes") else {
                continue;
            };
            if raw.is_null() {
                continue;
            }
            let arr = raw.as_array().ok_or_else(|| {
                format!("task {} has invalid dependency indexes", index + 1)
            })?;
            let mut targets: Vec<usize> = Vec::new();
            for value in arr {
                let target = value.as_u64().ok_or_else(|| {
                    format!("task {} has a non-integer dependency reference", index + 1)
                })? as usize;
                if target >= built.len() {
                    return Err(format!(
                        "task {} depends on item {} which is not in this batch; nothing was created",
                        index + 1,
                        target + 1
                    ));
                }
                if target == index {
                    return Err(format!(
                        "task {} cannot depend on itself; nothing was created",
                        index + 1
                    ));
                }
                if !targets.contains(&target) {
                    targets.push(target);
                }
            }
            edges[index] = targets;
        }

        // A cycle is REFUSED, never broken to make the plan close.
        fn visit_dependency(
            node: usize,
            edges: &[Vec<usize>],
            state: &mut [u8],
        ) -> Result<(), String> {
            match state[node] {
                1 => {
                    return Err(
                        "the proposed tasks contain a dependency cycle; nothing was created"
                            .to_string(),
                    )
                }
                2 => return Ok(()),
                _ => {}
            }
            state[node] = 1;
            for &next in &edges[node] {
                visit_dependency(next, edges, state)?;
            }
            state[node] = 2;
            Ok(())
        }
        {
            let mut state = vec![0u8; built.len()];
            for node in 0..built.len() {
                visit_dependency(node, &edges, &mut state)?;
            }
        }
        for (index, targets) in edges.iter().enumerate() {
            for &target in targets {
                let id = built[target].id.clone();
                if !built[index].dependencies.contains(&id) {
                    built[index].dependencies.push(id);
                }
            }
        }

        // ── 4. Insert the whole batch ────────────────────────────────────────
        for task in &built {
            insert_task_row(conn, task, "")?;
        }
        Ok(serde_json::json!({
            "batchId": batch_id,
            "created": serde_json::to_value(&built).unwrap_or(serde_json::json!([])),
            "existing": [],
            "replayed": false,
        }))
    })
}

#[command]
pub fn task_list(project_id: Option<String>) -> Result<Vec<Task>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let (sql, params): (&str, Vec<String>) = match &project_id {
        Some(pid) => (
            "SELECT * FROM tasks WHERE project_id = ?1 ORDER BY sort_order ASC",
            vec![pid.clone()],
        ),
        None => ("SELECT * FROM tasks ORDER BY sort_order ASC", vec![]),
    };

    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;

    let rows = if project_id.is_some() {
        stmt.query_map([&params[0]], map_task_row)
    } else {
        stmt.query_map([], map_task_row)
    }
    .map_err(|e| e.to_string())?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

fn map_task_row(row: &rusqlite::Row) -> rusqlite::Result<Task> {
    Ok(Task {
        id: row.get(0)?,
        project_id: row.get(1)?,
        title: row.get(2)?,
        description: row.get(3)?,
        status: row.get(4)?,
        priority: row.get(5)?,
        assignee: row.get(6)?,
        estimated_hours: row.get(7)?,
        actual_hours: row.get(8)?,
        dependencies: serde_json::from_str(&row.get::<_, String>(9)?).unwrap_or_default(),
        tags: serde_json::from_str(&row.get::<_, String>(10)?).unwrap_or_default(),
        due_date: row.get(11)?,
        start_date: row.get(12)?,
        kanban_column: row.get(13)?,
        sort_order: row.get(14)?,
        completed_at: row.get(15)?,
        created_at: row.get(16)?,
        updated_at: row.get(17)?,
        metadata: serde_json::from_str(&row.get::<_, String>(18)?).ok(),
    })
}

#[command]
pub fn task_get(id: String) -> Result<Option<Task>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut stmt = conn
        .prepare("SELECT * FROM tasks WHERE id = ?1")
        .map_err(|e| e.to_string())?;

    let result = stmt.query_row([&id], |row| {
        Ok(Task {
            id: row.get(0)?,
            project_id: row.get(1)?,
            title: row.get(2)?,
            description: row.get(3)?,
            status: row.get(4)?,
            priority: row.get(5)?,
            assignee: row.get(6)?,
            estimated_hours: row.get(7)?,
            actual_hours: row.get(8)?,
            dependencies: serde_json::from_str(&row.get::<_, String>(9)?).unwrap_or_default(),
            tags: serde_json::from_str(&row.get::<_, String>(10)?).unwrap_or_default(),
            due_date: row.get(11)?,
            start_date: row.get(12)?,
            kanban_column: row.get(13)?,
            sort_order: row.get(14)?,
            completed_at: row.get(15)?,
            created_at: row.get(16)?,
            updated_at: row.get(17)?,
            metadata: serde_json::from_str(&row.get::<_, String>(18)?).ok(),
        })
    });

    match result {
        Ok(task) => Ok(Some(task)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// Read ONE date field out of an update payload, keeping three states apart:
///
///   key ABSENT  → keep what the row has (a partial update)
///   value NULL  → clear it (the user emptied the date picker)
///   value given → set it (epoch ms, or an ISO string)
///
/// The previous `.and_then(as_i64).or(current)` collapsed the first two, so
/// clearing a due date in the task editor silently did nothing; and because it
/// only accepted numbers, the Gantt's drag — which sends `YYYY-MM-DD` exactly
/// like `task_create` does — was dropped the same way and the bar sprang back
/// on the next reload with no error anywhere.
///
/// An unparseable value is an ERROR, not a silent keep: a write that refuses is
/// recoverable, a write that quietly discards the user's edit is not.
pub(crate) fn update_date_field(
    data: &serde_json::Value,
    key: &str,
    current: Option<i64>,
    end_of_day: bool,
) -> Result<Option<i64>, String> {
    match data.get(key) {
        None => Ok(current),
        Some(serde_json::Value::Null) => Ok(None),
        Some(serde_json::Value::Number(n)) => n
            .as_i64()
            .map(Some)
            .ok_or_else(|| format!("{} is not a valid timestamp", key)),
        Some(serde_json::Value::String(s)) => {
            let s = s.trim();
            if s.is_empty() {
                return Ok(None);
            }
            let ms = if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(s) {
                dt.timestamp_millis()
            } else if let Ok(dt) = chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S") {
                dt.and_utc().timestamp_millis()
            } else if let Ok(date) = chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d") {
                // The same convention as `task_create`: a due date is the end of
                // its day, a start date is the beginning of it.
                let (h, m, sec) = if end_of_day { (23, 59, 59) } else { (0, 0, 0) };
                date.and_hms_opt(h, m, sec).unwrap().and_utc().timestamp_millis()
            } else {
                return Err(format!("{} is not a valid date: {}", key, s));
            };
            Ok(Some(ms))
        }
        Some(_) => Err(format!("{} must be a date or a timestamp", key)),
    }
}

#[cfg(test)]
mod task_date_update_tests {
    //! The three states of a date field, and the Gantt's ISO write. Pure —
    //! no database, no global connection.
    use super::update_date_field;
    use serde_json::json;

    const JAN_15: i64 = 1_768_435_200_000; // whatever the row already holds

    #[test]
    fn an_absent_key_keeps_the_current_value() {
        let data = json!({ "title": "Steypuvinna" });
        assert_eq!(update_date_field(&data, "dueDate", Some(JAN_15), true).unwrap(), Some(JAN_15));
    }

    #[test]
    fn an_explicit_null_CLEARS_the_date() {
        // The task editor sends null when the picker is emptied. The old
        // `.or(current)` kept the old date, so clearing silently did nothing.
        let data = json!({ "dueDate": null });
        assert_eq!(update_date_field(&data, "dueDate", Some(JAN_15), true).unwrap(), None);
    }

    #[test]
    fn an_empty_string_clears_it_too() {
        let data = json!({ "dueDate": "   " });
        assert_eq!(update_date_field(&data, "dueDate", Some(JAN_15), true).unwrap(), None);
    }

    #[test]
    fn a_number_sets_it_verbatim() {
        let data = json!({ "dueDate": 1_700_000_000_000i64 });
        assert_eq!(update_date_field(&data, "dueDate", Some(JAN_15), true).unwrap(), Some(1_700_000_000_000));
    }

    #[test]
    fn the_gantt_iso_date_is_accepted_and_means_end_of_day_for_a_due_date() {
        // What GanttChart sends on drop: `toISOString().slice(0, 10)`.
        let data = json!({ "dueDate": "2026-09-25", "startDate": "2026-09-22" });
        let due = update_date_field(&data, "dueDate", None, true).unwrap().unwrap();
        let start = update_date_field(&data, "startDate", None, false).unwrap().unwrap();
        let due_dt = chrono::DateTime::from_timestamp_millis(due).unwrap();
        let start_dt = chrono::DateTime::from_timestamp_millis(start).unwrap();
        assert_eq!(due_dt.format("%Y-%m-%d %H:%M:%S").to_string(), "2026-09-25 23:59:59");
        assert_eq!(start_dt.format("%Y-%m-%d %H:%M:%S").to_string(), "2026-09-22 00:00:00");
    }

    #[test]
    fn an_rfc3339_timestamp_is_accepted() {
        let data = json!({ "dueDate": "2026-09-25T14:30:00+00:00" });
        let ms = update_date_field(&data, "dueDate", None, true).unwrap().unwrap();
        let dt = chrono::DateTime::from_timestamp_millis(ms).unwrap();
        assert_eq!(dt.format("%Y-%m-%d %H:%M:%S").to_string(), "2026-09-25 14:30:00");
    }

    #[test]
    fn an_unparseable_date_is_REFUSED_loudly_never_silently_kept() {
        // A silent keep is how the Gantt drag "worked" for months.
        let data = json!({ "dueDate": "next Friday" });
        let err = update_date_field(&data, "dueDate", Some(JAN_15), true).unwrap_err();
        assert!(err.contains("not a valid date"), "{}", err);
    }
}

#[command]
pub fn task_update(id: String, data: serde_json::Value) -> Result<Task, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let current = task_get(id.clone())?.ok_or("Task not found")?;

    let status = data
        .get("status")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or(current.status.clone());
    let completed_at = if status == "done" && current.status != "done" {
        Some(now)
    } else if status != "done" {
        None
    } else {
        current.completed_at
    };

    let updated = Task {
        id: current.id,
        project_id: current.project_id,
        title: data
            .get("title")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or(current.title),
        description: data
            .get("description")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or(current.description),
        status,
        priority: data
            .get("priority")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or(current.priority),
        assignee: data
            .get("assignee")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .or(current.assignee),
        estimated_hours: data
            .get("estimatedHours")
            .and_then(|v| v.as_f64())
            .or(current.estimated_hours),
        actual_hours: data
            .get("actualHours")
            .and_then(|v| v.as_f64())
            .or(current.actual_hours),
        // Writable. The column has existed since v1 and the row round-trips it,
        // but create hardcoded an empty list and update dropped any incoming
        // value — so no task in the database has ever had a predecessor, and
        // Atlas "re-sequencing the critical path" was inventing the sequence.
        dependencies: data
            .get("dependencies")
            .and_then(|v| v.as_array())
            .map(|arr| arr.iter().filter_map(|t| t.as_str().map(|s| s.to_string())).collect())
            .unwrap_or(current.dependencies),
        tags: data
            .get("tags")
            .and_then(|v| v.as_array())
            .map(|arr| arr.iter().filter_map(|t| t.as_str().map(|s| s.to_string())).collect())
            .unwrap_or(current.tags),
        due_date: update_date_field(&data, "dueDate", current.due_date, true)?,
        start_date: update_date_field(&data, "startDate", current.start_date, false)?,
        kanban_column: data
            .get("kanbanColumn")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or(current.kanban_column),
        sort_order: data
            .get("sortOrder")
            .and_then(|v| v.as_i64())
            .map(|n| n as i32)
            .unwrap_or(current.sort_order),
        completed_at,
        created_at: current.created_at,
        updated_at: now,
        metadata: data.get("metadata").cloned().or(current.metadata),
    };

    let metadata_json = updated.metadata.clone().unwrap_or(serde_json::json!({}));
    let metadata_str = metadata_json.to_string();

    // Use rusqlite::params! to properly handle Option<T> types
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    // A dependency supplied on an update is a canonical cross-row reference too:
    // validate it before writing, and persist BOTH columns. The builder above has
    // always read them, but this UPDATE used to omit `dependencies` and `tags`,
    // so the returned row claimed a link the database never stored — the
    // Gantt/`update_tasks` dependency editor silently lost every edit.
    //
    // Validate only when the caller SUPPLIES the relation. An absent key keeps
    // the stored value (see `updated.dependencies` above); re-validating that
    // preserved value would refuse an unrelated title/date edit merely because a
    // historical predecessor was deleted.
    if data.get("dependencies").is_some() {
        validate_dependency_targets(
            conn,
            &updated.project_id,
            &updated.dependencies,
            Some(updated.id.as_str()),
            "the task",
        )?;
    }
    let dependencies_str =
        serde_json::to_string(&updated.dependencies).unwrap_or_else(|_| "[]".to_string());
    let tags_str = serde_json::to_string(&updated.tags).unwrap_or_else(|_| "[]".to_string());

    let rows_affected = conn.execute(
        "UPDATE tasks SET title=?1, description=?2, status=?3, priority=?4, assignee=?5, estimated_hours=?6, actual_hours=?7, due_date=?8, start_date=?9, kanban_column=?10, sort_order=?11, completed_at=?12, updated_at=?13, metadata=?14, dependencies=?15, tags=?16 WHERE id=?17",
        rusqlite::params![
            updated.title,
            updated.description,
            updated.status,
            updated.priority,
            updated.assignee,
            updated.estimated_hours,
            updated.actual_hours,
            updated.due_date,
            updated.start_date,
            updated.kanban_column,
            updated.sort_order,
            updated.completed_at,
            updated.updated_at,
            metadata_str,
            dependencies_str,
            tags_str,
            id
        ]
    ).map_err(|e| e.to_string())?;

    if rows_affected == 0 {
        return Err("Task update failed: no rows affected".to_string());
    }

    Ok(updated)
}

#[command]
pub fn task_delete(id: String) -> Result<usize, String> {
    // Rows affected, not (). AiAuditPanel's Undo used to mark itself
    // successful the moment this call did not throw, but a DELETE for an id
    // that matches no row is not an error — it is a silent no-op, and Undo
    // reported it as a real deletion regardless. Same fix as event_delete.
    database::execute("DELETE FROM tasks WHERE id = ?1", &[&id]).map_err(|e| e.to_string())
}


// ============================================================================
// NOTE COMMANDS
// ============================================================================

/// Strip Markdown and HTML from content to produce plain text.
/// Used to auto-populate `plain_text` for note search and previews.
fn strip_markdown_html(content: &str) -> String {
    let mut text = content.to_string();

    // Strip HTML tags
    let mut result = String::with_capacity(text.len());
    let mut in_tag = false;
    for ch in text.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => result.push(ch),
            _ => {}
        }
    }
    text = result;

    // Strip Markdown formatting
    // Headers (# ## ### etc.)
    let lines: Vec<String> = text.lines().map(|l| {
        let l = l.trim();
        // Strip heading markers
        let stripped = l.trim_start_matches('#').trim_start();
        stripped.to_string()
    }).collect();

    // Process each line to remove markdown syntax
    let processed: Vec<String> = lines.iter().map(|line| {
        let mut l = line.clone();
        // Bold/italic markers
        l = l.replace("**", "").replace("__", "");
        l = l.replace("*", "").replace("_", "");
        // Strikethrough
        l = l.replace("~~", "");
        // Links: [text](url) → text
        while let Some(start) = l.find('[') {
            if let Some(mid) = l[start..].find("](") {
                let text_part = &l[start + 1..start + mid];
                let after_close = l[start + mid + 2..].find(')').map(|i| start + mid + 2 + i + 1).unwrap_or(l.len());
                l = format!("{}{}{}", &l[..start], text_part, &l[after_close..]);
            } else {
                break;
            }
        }
        // Images: ![alt](url) → (removed)
        while let Some(start) = l.find("![") {
            if let Some(end) = l[start..].find(')') {
                l = format!("{}{}", &l[..start], &l[start + end + 1..]);
            } else {
                break;
            }
        }
        // Code blocks (```)
        l = l.replace("```", "");
        // Inline code
        l = l.replace('`', "");
        // Horizontal rules
        if l.trim().starts_with("---") || l.trim().starts_with("***") || l.trim().starts_with("___") {
            l = String::new();
        }
        l
    }).collect();

    // Join and normalize whitespace
    let mut result = processed.join("\n");
    // Collapse multiple blank lines
    while result.contains("\n\n\n") {
        result = result.replace("\n\n\n", "\n\n");
    }
    result.trim().to_string()
}

#[command]
pub fn note_create(data: serde_json::Value) -> Result<Note, String> {
    let now = chrono::Utc::now().timestamp_millis();

    // Generate unique ID with retry to avoid collisions
    let mut id = Uuid::new_v4().to_string();
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    for _ in 0..10 {
        let exists: Result<i32, _> =
            conn.query_row("SELECT COUNT(*) FROM notes WHERE id = ?1", [&id], |row| {
                row.get(0)
            });
        if exists.map(|c| c == 0).unwrap_or(true) {
            break; // ID is unique
        }
        id = Uuid::new_v4().to_string();
    }

    // Handle projectId - convert to Option<String> properly
    // Frontend sends "none" when no project selected, or project UUID when selected
    let project_id: Option<String> = data
        .get("projectId")
        .and_then(|v| v.as_str())
        .map(|s| {
            let trimmed = s.trim();
            if trimmed.is_empty() || trimmed == "null" || trimmed == "none" {
                None
            } else {
                Some(trimmed.to_string())
            }
        })
        .unwrap_or(None);

    // Verify project exists if project_id is provided
    if let Some(ref pid) = project_id {
        let exists: Result<i32, _> = conn.query_row(
            "SELECT COUNT(*) FROM projects WHERE id = ?1",
            [pid],
            |row| row.get(0),
        );
        match exists {
            Ok(count) => {
                if count == 0 {
                    return Err(format!("Project {} does not exist", pid));
                }
            }
            Err(e) => {
                return Err(format!("Failed to verify project: {}", e));
            }
        }
    }

    let note = Note {
        id: id.clone(),
        project_id: project_id.clone(),
        title: data
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("Untitled")
            .to_string(),
        content: data
            .get("content")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        plain_text: {
            let provided = data
                .get("plainText")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if !provided.is_empty() {
                provided.to_string()
            } else {
                // Auto-extract plain text from content by stripping Markdown/HTML
                let content = data
                    .get("content")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                strip_markdown_html(content)
            }
        },
        tags: vec![],
        linked_entities: vec![],
        is_pinned: data
            .get("isPinned")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
        metadata: data.get("metadata").cloned(),
        created_at: now,
        updated_at: now,
    };

    let metadata_json = note.metadata
        .as_ref()
        .map(|m| m.to_string())
        .unwrap_or_else(|| "{}".to_string());

    // Convert project_id Option to a type that can be used as &dyn ToSql
    let project_id_param: Box<dyn rusqlite::ToSql> = match &note.project_id {
        Some(pid) => Box::new(pid.clone()),
        None => Box::new(Null),
    };

    // Use the SAME connection (conn) for everything to avoid deadlock
    // FK enforcement is ON - we validated project exists above

    let insert_result = conn.execute(
        "INSERT INTO notes (id, project_id, title, content, plain_text, tags, linked_entities, is_pinned, metadata, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        rusqlite::params![&note.id, project_id_param.as_ref(), &note.title, &note.content, &note.plain_text, &"[]", &"[]", note.is_pinned as i32, &metadata_json, note.created_at, note.updated_at]
    );

    insert_result.map_err(|e| e.to_string())?;

    Ok(note)
}

#[command]
pub fn note_list(project_id: Option<String>) -> Result<Vec<Note>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    // Explicit column list ensures correct positional indices regardless of ALTER TABLE column ordering
    let sql = match &project_id {
        Some(_) => "SELECT id, project_id, title, content, plain_text, tags, linked_entities, is_pinned, metadata, created_at, updated_at FROM notes WHERE project_id = ?1 ORDER BY updated_at DESC",
        None => "SELECT id, project_id, title, content, plain_text, tags, linked_entities, is_pinned, metadata, created_at, updated_at FROM notes ORDER BY updated_at DESC",
    };

    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;

    let map_row = |row: &rusqlite::Row| -> rusqlite::Result<Note> {
        Ok(Note {
            id: row.get(0)?,
            project_id: row.get(1)?,
            title: row.get(2)?,
            content: row.get(3)?,
            plain_text: row.get(4)?,
            tags: serde_json::from_str(&row.get::<_, String>(5)?).unwrap_or_default(),
            linked_entities: serde_json::from_str(&row.get::<_, String>(6)?).unwrap_or_default(),
            is_pinned: row.get::<_, i32>(7)? != 0,
            metadata: row.get::<_, Option<String>>(8)?
                .and_then(|s| serde_json::from_str(&s).ok()),
            created_at: row.get(9)?,
            updated_at: row.get(10)?,
        })
    };

    let rows = if let Some(pid) = project_id {
        stmt.query_map([pid], map_row)
    } else {
        stmt.query_map([], map_row)
    }
    .map_err(|e| e.to_string())?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

#[command]
pub fn note_get(id: String) -> Result<Option<Note>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut stmt = conn
        .prepare("SELECT id, project_id, title, content, plain_text, tags, linked_entities, is_pinned, metadata, created_at, updated_at FROM notes WHERE id = ?1")
        .map_err(|e| e.to_string())?;

    let result = stmt.query_row([&id], |row| {
        Ok(Note {
            id: row.get(0)?,
            project_id: row.get(1)?,
            title: row.get(2)?,
            content: row.get(3)?,
            plain_text: row.get(4)?,
            tags: serde_json::from_str(&row.get::<_, String>(5)?).unwrap_or_default(),
            linked_entities: serde_json::from_str(&row.get::<_, String>(6)?).unwrap_or_default(),
            is_pinned: row.get::<_, i32>(7)? != 0,
            metadata: row.get::<_, Option<String>>(8)?
                .and_then(|s| serde_json::from_str(&s).ok()),
            created_at: row.get(9)?,
            updated_at: row.get(10)?,
        })
    });

    match result {
        Ok(note) => Ok(Some(note)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[command]
pub fn note_update(id: String, data: serde_json::Value) -> Result<Note, String> {
    let now = chrono::Utc::now().timestamp_millis();

    // Acquire connection first to avoid deadlock pattern
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    // Fetch current note using the same connection
    let current = conn
        .query_row(
            "SELECT id, project_id, title, content, plain_text, tags, linked_entities, is_pinned, metadata, created_at, updated_at FROM notes WHERE id = ?1",
            [&id],
            |row| {
                Ok(Note {
                    id: row.get(0)?,
                    project_id: row.get(1)?,
                    title: row.get(2)?,
                    content: row.get(3)?,
                    plain_text: row.get(4)?,
                    tags: serde_json::from_str(&row.get::<_, String>(5)?).unwrap_or_default(),
                    linked_entities: serde_json::from_str(&row.get::<_, String>(6)?).unwrap_or_default(),
                    is_pinned: row.get::<_, i32>(7)? != 0,
                    metadata: row.get::<_, Option<String>>(8)?
                        .and_then(|s| serde_json::from_str(&s).ok()),
                    created_at: row.get(9)?,
                    updated_at: row.get(10)?,
                })
            },
        )
        .map_err(|e| match e {
            rusqlite::Error::QueryReturnedNoRows => "Note not found".to_string(),
            _ => format!("Failed to fetch note: {}", e),
        })?;

    let updated = Note {
        id: current.id,
        // Frontend sends "none" when no project selected, JSON null when cleared, or project UUID when selected
        // We need to distinguish between: explicit removal (None), new value (Some(id)), or no change (keep current)
        project_id: {
            let has_explicit_project_id = data.get("projectId").is_some();

            let new_project_id: Option<String> = {
                match data.get("projectId") {
                    // JSON null (null value) -> explicit removal
                    Some(v) if v.is_null() => None,
                    // String value
                    Some(v) => {
                        let s = v.as_str();
                        // If string is "none", "null", or empty -> remove project
                        // Otherwise -> use the id
                        if let Some(s) = s {
                            if s.is_empty() || s == "null" || s == "none" {
                                None
                            } else {
                                Some(s.to_string())
                            }
                        } else {
                            None
                        }
                    }
                    // No key at all -> None (will keep current below)
                    None => None,
                }
            };
            // If there was an explicit projectId in the data (even if null), use new value
            // Otherwise keep current
            if has_explicit_project_id {
                new_project_id
            } else {
                current.project_id.clone()
            }
        },
        title: data
            .get("title")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or(current.title),
        content: data
            .get("content")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or(current.content),
        plain_text: {
            let provided = data
                .get("plainText")
                .and_then(|v| v.as_str());
            match provided {
                Some(pt) if !pt.is_empty() => pt.to_string(),
                _ => {
                    // Auto-extract plain text from the (possibly updated) content
                    let new_content = data
                        .get("content")
                        .and_then(|v| v.as_str());
                    match new_content {
                        Some(c) => strip_markdown_html(c),
                        None => current.plain_text.clone(),
                    }
                }
            }
        },
        tags: current.tags,
        linked_entities: current.linked_entities,
        is_pinned: data
            .get("isPinned")
            .and_then(|v| v.as_bool())
            .unwrap_or(current.is_pinned),
        // If the update payload includes metadata, use it; otherwise keep current
        metadata: if data.get("metadata").is_some() {
            data.get("metadata").cloned()
        } else {
            current.metadata
        },
        created_at: current.created_at,
        updated_at: now,
    };

    let metadata_json = updated.metadata
        .as_ref()
        .map(|m| m.to_string())
        .unwrap_or_else(|| "{}".to_string());

    // Convert project_id Option to a type that can be used as &dyn ToSql
    let project_id_param: Box<dyn rusqlite::ToSql> = match &updated.project_id {
        Some(pid) => Box::new(pid.clone()),
        None => Box::new(Null),
    };

    // Validate project exists if project_id is provided (using same connection)
    if let Some(ref pid) = updated.project_id {
        let exists: Result<i32, _> = conn.query_row(
            "SELECT COUNT(*) FROM projects WHERE id = ?1",
            [pid],
            |row| row.get(0),
        );
        match exists {
            Ok(count) => {
                if count == 0 {
                    return Err(format!("Project {} does not exist", pid));
                }
            }
            Err(e) => {
                return Err(format!("Failed to verify project: {}", e));
            }
        }
    }

    let update_result = conn.execute(
        "UPDATE notes SET project_id=?1, title=?2, content=?3, plain_text=?4, is_pinned=?5, metadata=?6, updated_at=?7 WHERE id=?8",
        rusqlite::params![project_id_param.as_ref(), &updated.title, &updated.content, &updated.plain_text, updated.is_pinned as i32, &metadata_json, updated.updated_at, &id]
    );

    update_result.map_err(|e| e.to_string())?;

    Ok(updated)
}

#[command]
pub fn note_delete(id: String) -> Result<usize, String> {
    // Rows affected — see task_delete's comment; same Undo-correctness fix.
    database::execute("DELETE FROM notes WHERE id = ?1", &[&id]).map_err(|e| e.to_string())
}

#[command]
#[allow(dead_code)]
pub fn note_search(query: String, project_id: Option<String>) -> Result<Vec<Note>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let search = format!("%{}%", query);
    // The project filter is part of the QUERY, not a post-hoc filter in the
    // renderer. `list_notes`/`search_notes` are project-scoped reads, and a
    // project conversation must not be able to load another project's notes at
    // all. A `None` project is the portfolio conversation, which is the only
    // case where the wide read is intended.
    let normalized_project: Option<String> = project_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    let mut stmt = conn
        .prepare(
            "SELECT id, project_id, title, content, plain_text, tags, linked_entities, is_pinned, metadata, created_at, updated_at \
             FROM notes \
             WHERE (title LIKE ?1 OR content LIKE ?1 OR plain_text LIKE ?1) \
               AND (?2 IS NULL OR project_id = ?2) \
             ORDER BY updated_at DESC",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map(rusqlite::params![search, normalized_project], |row| {
            Ok(Note {
                id: row.get(0)?,
                project_id: row.get(1)?,
                title: row.get(2)?,
                content: row.get(3)?,
                plain_text: row.get(4)?,
                tags: serde_json::from_str(&row.get::<_, String>(5)?).unwrap_or_default(),
                linked_entities: serde_json::from_str(&row.get::<_, String>(6)?)
                    .unwrap_or_default(),
                is_pinned: row.get::<_, i32>(7)? != 0,
                metadata: row.get::<_, Option<String>>(8)?
                    .and_then(|s| serde_json::from_str(&s).ok()),
                created_at: row.get(9)?,
                updated_at: row.get(10)?,
            })
        })
        .map_err(|e| e.to_string())?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}


// ============================================================================
// EVENT COMMANDS
// ============================================================================

/// Attendee names as the model actually supplies them.
///
/// Accepts a JSON array (["Jon", "Anna"]), a single string ("Jon"), or a
/// comma/semicolon separated list ("Jon, Anna") — a 4B local model produces all
/// three, and dropping the ones it got "wrong" is how a meeting ends up with no
/// attendees at all.
fn parse_attendees(v: &serde_json::Value) -> Vec<String> {
    match v {
        serde_json::Value::Array(items) => items
            .iter()
            .filter_map(|i| i.as_str().map(|s| s.trim().to_string()))
            .filter(|s| !s.is_empty())
            .collect(),
        serde_json::Value::String(s) => s
            .split([',', ';'])
            .map(|p| p.trim().to_string())
            .filter(|p| !p.is_empty())
            .collect(),
        _ => Vec::new(),
    }
}

/// A provider identity is either a non-empty, trimmed string or absent.
///
/// Empty/whitespace is an ABSENT identity, never a value: the partial unique
/// index excludes `''`, and a whitespace "identity" would only defeat dedup while
/// looking like a real one.
fn trimmed_provider_id(value: Option<&serde_json::Value>) -> Option<String> {
    value
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// The ONE event insert path.
///
/// Takes a `&Connection` rather than the global `database::execute`, for two
/// reasons: the command already holds the global connection (calling `execute`
/// would deadlock on the non-reentrant mutex), and the concurrency tests must
/// drive this exact INSERT through independent connections to prove the unique
/// index, not a copy of the SQL.
///
/// `outlook_entry_id` is RAW provider provenance (the EntryID; for a recurring
/// occurrence it is the shared series id). `outlook_occurrence_key` is the
/// VERIFIED occurrence identity. They are separate columns on purpose: the raw
/// series id identifies a series, not an occurrence, so it must never be the
/// uniqueness key.
pub(crate) fn insert_event_row(
    conn: &rusqlite::Connection,
    data: &serde_json::Value,
) -> Result<CalendarEvent, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let id = Uuid::new_v4().to_string();

    let outlook_entry_id = trimmed_provider_id(data.get("outlookEntryId"));
    let outlook_occurrence_key = trimmed_provider_id(data.get("outlookOccurrenceKey"));
    // An occurrence key without its raw provenance is a half-identity. It cannot
    // be audited back to the provider item, so refuse it rather than store it.
    if outlook_occurrence_key.is_some() && outlook_entry_id.is_none() {
        return Err(
            "an Outlook occurrence identity requires the raw provider EntryID as provenance"
                .to_string(),
        );
    }

    let event = CalendarEvent {
        id: id.clone(),
        project_id: data
            .get("projectId")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        task_id: data
            .get("taskId")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        title: data
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("Untitled Event")
            .to_string(),
        description: data
            .get("description")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        event_type: data
            .get("type")
            .and_then(|v| v.as_str())
            .unwrap_or("meeting")
            .to_string(),
        // Parse date - handle both string (YYYY-MM-DD or YYYY-MM-DDTHH:MM:SS) and i64 (unix timestamp)
        start_date: {
            if let Some(v) = data.get("startDate") {
                if let Some(s) = v.as_str() {
                    // First try to parse ISO datetime string (with or without timezone)
                    // Try RFC3339 first (with timezone)
                    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(s) {
                        Some(dt.timestamp_millis())
                    } else if let Ok(dt) =
                        chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S")
                    {
                        // Parse naive datetime (no timezone) and assume UTC
                        Some(dt.and_utc().timestamp_millis())
                    } else if let Ok(date) = chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d") {
                        // Parse "YYYY-MM-DD" string to unix timestamp at midnight
                        Some(
                            date.and_hms_opt(0, 0, 0)
                                .unwrap()
                                .and_utc()
                                .timestamp_millis(),
                        )
                    } else {
                        None
                    }
                } else {
                    v.as_i64()
                }
            } else {
                None
            }
        }
        .unwrap_or(now),
        end_date: {
            if let Some(v) = data.get("endDate") {
                if let Some(s) = v.as_str() {
                    // First try to parse ISO datetime string (with or without timezone)
                    // Try RFC3339 first (with timezone)
                    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(s) {
                        Some(dt.timestamp_millis())
                    } else if let Ok(dt) =
                        chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S")
                    {
                        // Parse naive datetime (no timezone) and assume UTC
                        Some(dt.and_utc().timestamp_millis())
                    } else if let Ok(date) = chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d") {
                        // Parse "YYYY-MM-DD" string to unix timestamp at midnight
                        Some(
                            date.and_hms_opt(0, 0, 0)
                                .unwrap()
                                .and_utc()
                                .timestamp_millis(),
                        )
                    } else {
                        None
                    }
                } else {
                    v.as_i64()
                }
            } else {
                None
            }
        }
        .unwrap_or(now),
        // Handle both string ("14:00") and i64 (time in minutes) formats
        start_time: {
            let result = if let Some(v) = data.get("startTime") {
                if let Some(s) = v.as_str() {
                    // Parse "HH:MM" string to minutes since midnight
                    let parts: Vec<&str> = s.split(':').collect();
                    if parts.len() == 2 {
                        let hours: i64 = parts[0].parse().unwrap_or(9);
                        let mins: i64 = parts[1].parse().unwrap_or(0);
                        Some(hours * 60 + mins)
                    } else {
                        None
                    }
                } else {
                    v.as_i64()
                }
            } else {
                None
            };
            result.unwrap_or(540)
        },
        end_time: {
            if let Some(v) = data.get("endTime") {
                if let Some(s) = v.as_str() {
                    // Parse "HH:MM" string to minutes since midnight
                    let parts: Vec<&str> = s.split(':').collect();
                    if parts.len() == 2 {
                        let hours: i64 = parts[0].parse().unwrap_or(10);
                        let mins: i64 = parts[1].parse().unwrap_or(0);
                        Some(hours * 60 + mins)
                    } else {
                        None
                    }
                } else {
                    v.as_i64()
                }
            } else {
                None
            }
        }
        .unwrap_or(600), // Default to 10:00 (600 minutes), NOT midnight
        all_day: data
            .get("allDay")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
        recurrence: match data.get("recurrence") {
            Some(serde_json::Value::Null) | None => None,
            Some(v) => Some(v.clone()),
        },
        // The `attendees` column has existed since v1 and round-trips on read, but
        // this was hardcoded empty — so no event ever had an attendee and Atlas
        // could not book "a meeting with Jon". Same shape as the task `dependencies`
        // bug. Accepts ["Jon"] or a comma-separated string.
        attendees: data
            .get("attendees")
            .map(parse_attendees)
            .unwrap_or_default(),
        location: data
            .get("location")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        color: data
            .get("color")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        created_at: now,
        updated_at: now,
        // Set only by the Outlook Calendar sync, never by a normal chat-time
        // create — the tool path strips both identity arguments.
        outlook_entry_id,
        outlook_occurrence_key,
    };

    conn.execute(
        "INSERT INTO events (id, project_id, task_id, title, description, type, start_date, end_date, start_time, end_time, all_day, recurrence, attendees, location, color, created_at, updated_at, outlook_entry_id, outlook_occurrence_key) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)",
        params![&event.id, &event.project_id, &event.task_id, &event.title, &event.description, &event.event_type, &event.start_date, &event.end_date, &event.start_time, &event.end_time, &(event.all_day as i32), &serde_json::to_string(&event.recurrence).unwrap(), &serde_json::to_string(&event.attendees).unwrap(), &event.location, &event.color, &event.created_at, &event.updated_at, &event.outlook_entry_id, &event.outlook_occurrence_key]
    ).map_err(|e| e.to_string())?;

    Ok(event)
}

#[command]
pub fn event_create(data: serde_json::Value) -> Result<CalendarEvent, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    insert_event_row(conn, &data)
}

/// Map one `SELECT * FROM events` row.
///
/// ONE mapper because both reads used the same 19 positional fields; a second
/// copy is how a newly appended column silently reads the wrong index. The v30
/// and v44 columns are appended by ALTER TABLE, so 17/18 are the identity pair.
fn read_calendar_event(row: &rusqlite::Row) -> rusqlite::Result<CalendarEvent> {
    Ok(CalendarEvent {
        id: row.get(0)?,
        project_id: row.get(1)?,
        task_id: row.get(2)?,
        title: row.get(3)?,
        description: row.get(4)?,
        event_type: row.get(5)?,
        start_date: row.get(6)?,
        end_date: row.get(7)?,
        start_time: row.get(8)?,
        end_time: row.get(9)?,
        all_day: row.get::<_, i32>(10)? != 0,
        recurrence: serde_json::from_str(&row.get::<_, String>(11)?).ok(),
        attendees: serde_json::from_str(&row.get::<_, String>(12)?).unwrap_or_default(),
        location: row.get(13)?,
        color: row.get(14)?,
        created_at: row.get(15)?,
        updated_at: row.get(16)?,
        outlook_entry_id: row.get(17)?,
        outlook_occurrence_key: row.get(18)?,
    })
}

#[command]
pub fn event_list(
    project_id: Option<String>,
    start_date: Option<i64>,
    end_date: Option<i64>,
) -> Result<Vec<CalendarEvent>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let sql = match &project_id {
        Some(_) => "SELECT * FROM events WHERE project_id = ?1 ORDER BY start_date ASC",
        None => "SELECT * FROM events ORDER BY start_date ASC",
    };

    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;

    let rows = if let Some(pid) = project_id {
        stmt.query_map([pid], read_calendar_event)
    } else {
        stmt.query_map([], read_calendar_event)
    }
    .map_err(|e| e.to_string())?;

    let events = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    // If no date range provided, return raw events (backend view)
    if start_date.is_none() || end_date.is_none() {
        return Ok(events);
    }

    // Expand recurring events AND filter by range
    let start = start_date.unwrap();
    let end = end_date.unwrap();
    let mut expanded_events = Vec::new();

    for event in events {
        let instances = event.expands_to(start, end);
        expanded_events.extend(instances);
    }

    Ok(expanded_events)
}

#[command]
pub fn event_get(id: String) -> Result<Option<CalendarEvent>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut stmt = conn
        .prepare("SELECT * FROM events WHERE id = ?1")
        .map_err(|e| e.to_string())?;

    let result = stmt.query_row([&id], read_calendar_event);

    match result {
        Ok(event) => Ok(Some(event)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[command]
pub fn event_update(id: String, data: serde_json::Value) -> Result<CalendarEvent, String> {
    let now = chrono::Utc::now().timestamp_millis();
    // Virtual recurring-event IDs have format "{base_uuid}_{timestamp_ms}" — strip the suffix
    let real_id = if let Some(pos) = id.rfind('_') {
        let suffix = &id[pos + 1..];
        if suffix.chars().all(|c| c.is_ascii_digit()) {
            id[..pos].to_string()
        } else {
            id.clone()
        }
    } else {
        id.clone()
    };
    let current = event_get(real_id.clone())?.ok_or("Event not found")?;

    let updated = CalendarEvent {
        id: current.id,
        project_id: current.project_id,
        task_id: current.task_id,
        title: data
            .get("title")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or(current.title),
        description: data
            .get("description")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or(current.description),
        event_type: data
            .get("type")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or(current.event_type),
        start_date: data
            .get("startDate")
            .and_then(|v| v.as_i64())
            .unwrap_or(current.start_date),
        end_date: data
            .get("endDate")
            .and_then(|v| v.as_i64())
            .unwrap_or(current.end_date),
        start_time: data
            .get("startTime")
            .and_then(|v| v.as_i64())
            .unwrap_or(current.start_time),
        end_time: data
            .get("endTime")
            .and_then(|v| v.as_i64())
            .unwrap_or(current.end_time),
        all_day: data
            .get("allDay")
            .and_then(|v| v.as_bool())
            .unwrap_or(current.all_day),
        recurrence: if data.get("recurrence").is_some() {
            match data.get("recurrence").unwrap() {
                serde_json::Value::Null => None,
                v => Some(v.clone()),
            }
        } else {
            current.recurrence
        },
        // Incoming attendees were dropped here, so an event could never gain or
        // change one after creation.
        attendees: match data.get("attendees") {
            Some(v) => parse_attendees(v),
            None => current.attendees,
        },
        location: data
            .get("location")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .or(current.location),
        color: data
            .get("color")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .or(current.color),
        created_at: current.created_at,
        updated_at: now,
        // Never changed by update_event — set once at creation by whatever
        // synced the event in, if anything did. Identity is provenance and
        // occurrence, not an editable field.
        outlook_entry_id: current.outlook_entry_id,
        outlook_occurrence_key: current.outlook_occurrence_key,
    };

    database::execute(
        "UPDATE events SET title=?1, description=?2, type=?3, start_date=?4, end_date=?5, start_time=?6, end_time=?7, all_day=?8, location=?9, color=?10, updated_at=?11, project_id=?12, recurrence=?13, attendees=?14 WHERE id=?15",
        &[&updated.title, &updated.description, &updated.event_type, &updated.start_date, &updated.end_date, &updated.start_time, &updated.end_time, &(updated.all_day as i32), &updated.location, &updated.color, &updated.updated_at, &updated.project_id, &serde_json::to_string(&updated.recurrence).unwrap(), &serde_json::to_string(&updated.attendees).unwrap(), &real_id]
    ).map_err(|e| e.to_string())?;

    Ok(updated)
}

#[command]
pub fn event_delete(id: String) -> Result<usize, String> {
    // Try direct delete first (non-recurring events have plain UUIDs)
    let rows =
        database::execute("DELETE FROM events WHERE id = ?1", &[&id]).map_err(|e| e.to_string())?;
    if rows > 0 {
        return Ok(rows);
    }
    // Virtual recurring-event IDs have format "{base_uuid}_{timestamp_ms}"
    // Strip the suffix and delete the base recurring event (removes all instances)
    if let Some(pos) = id.rfind('_') {
        let suffix = &id[pos + 1..];
        if suffix.chars().all(|c| c.is_ascii_digit()) {
            let base_id = &id[..pos];
            return database::execute("DELETE FROM events WHERE id = ?1", &[&base_id])
                .map_err(|e| e.to_string());
        }
    }
    Ok(0)
}


// ============================================================================
// TASK ATTACHMENT COMMANDS
// ============================================================================

/// Copy source files into persistent storage under {APPDATA}/{app_id}/task_attachments/{task_id}/.
/// Returns a JSON array of { name, storedPath, type, size } objects.
#[command]
pub fn task_store_attachments(
    task_id: String,
    file_paths: Vec<String>,
) -> Result<serde_json::Value, String> {
    use std::path::PathBuf;

    let app_data = std::env::var("APPDATA").unwrap_or_else(|_| ".".to_string());
    let app_id = if cfg!(debug_assertions) {
        "com.gunnar.notebook-dev"
    } else {
        "com.gunnar.notebook"
    };
    let dest_dir = crate::paths::resolve_data_dir(&PathBuf::from(&app_data).join(app_id))
        .join("task_attachments")
        // The id is a path COMPONENT, so it must not be able to climb: a task
        // row restored from a hand-edited backup could carry `..\..\Startup`,
        // and `create_dir_all`/`copy` would then write the attachment outside
        // the app's data directory. Anything that is not a plain id is refused.
        .join(safe_path_component(&task_id)?);

    std::fs::create_dir_all(&dest_dir)
        .map_err(|e| format!("Failed to create attachment directory: {}", e))?;

    let mut stored = Vec::new();

    for src_path_str in &file_paths {
        let src = PathBuf::from(src_path_str);
        let name = src
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("file")
            .to_string();

        // Deduplicate: if name already taken, suffix with short UUID fragment
        let mut dest = dest_dir.join(&name);
        if dest.exists() {
            let stem = src.file_stem().and_then(|s| s.to_str()).unwrap_or("file");
            let ext = src.extension().and_then(|e| e.to_str()).unwrap_or("");
            let suffix = Uuid::new_v4().to_string();
            let short = suffix.split('-').next().unwrap_or("x");
            dest = if ext.is_empty() {
                dest_dir.join(format!("{}_{}", stem, short))
            } else {
                dest_dir.join(format!("{}_{}.{}", stem, short, ext))
            };
        }

        std::fs::copy(&src, &dest).map_err(|e| format!("Failed to copy '{}': {}", name, e))?;

        let size = dest.metadata().map(|m| m.len()).unwrap_or(0);
        let dest_str = dest.to_string_lossy().replace('\\', "/").to_string();

        let ext = src
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();
        let file_type = if ["png", "jpg", "jpeg", "gif", "svg", "webp"].contains(&ext.as_str()) {
            "image"
        } else if ["pdf", "doc", "docx", "txt", "md"].contains(&ext.as_str()) {
            "document"
        } else if ["mp3", "wav", "ogg", "flac"].contains(&ext.as_str()) {
            "audio"
        } else if ["mp4", "webm", "mov", "avi"].contains(&ext.as_str()) {
            "video"
        } else {
            "file"
        };

        stored.push(serde_json::json!({
            "name": name,
            "storedPath": dest_str,
            "type": file_type,
            "size": size,
        }));
    }

    Ok(serde_json::json!(stored))
}

/// A value used as ONE path component must be exactly that — no separators, no
/// `..`, no drive or root prefix, no NUL. Ids come from the database, and the
/// database can be filled from an imported backup file, so this is the boundary
/// where "an id" is proven to be an id before it is joined into a filesystem
/// path.
fn safe_path_component(value: &str) -> Result<String, String> {
    let bad = value.is_empty()
        || value.len() > 128
        || value.contains('/')
        || value.contains('\\')
        || value.contains('\0')
        || value == "."
        || value == ".."
        || value.contains(':');
    if bad {
        return Err(format!("Refused: '{}' is not a valid id", value));
    }
    Ok(value.to_string())
}

/// Delete a single stored attachment file.
///
/// Restricted to the app's own attachment directory: the stored path arrives
/// from a task row, which `import_backup` can fill from an untrusted file, and
/// the old version happily `remove_file`d whatever path it was handed.
#[command]
pub fn task_delete_attachment(stored_path: String) -> Result<(), String> {
    let path = std::path::Path::new(&stored_path);
    let root = attachments_root()?;
    let canonical_root = root.canonicalize().unwrap_or(root.clone());
    let canonical = match path.canonicalize() {
        Ok(c) => c,
        // Nothing to delete if it does not exist — same as before, and safer
        // than trying to reason about a path we cannot resolve.
        Err(_) => return Ok(()),
    };
    if !canonical.starts_with(&canonical_root) {
        return Err("Refused: the file is outside the app's attachment folder".to_string());
    }
    std::fs::remove_file(&canonical).map_err(|e| format!("Failed to delete attachment: {}", e))?;
    Ok(())
}

/// Open a stored attachment with the OS default application.
///
/// Must live in the app's attachment folder, and must not be something the OS
/// would EXECUTE: `open::that` is ShellExecute, so a `.exe`, `.bat`, `.ps1`,
/// `.lnk` or a UNC path (`\\host\share\x.exe`, which also leaks NTLM) handed in
/// by a task row would run code on one click. Documents and images — what the
/// feature is for — still open normally.
#[command]
pub fn task_open_attachment(stored_path: String) -> Result<(), String> {
    let path = std::path::Path::new(&stored_path);
    let root = attachments_root()?;
    let canonical_root = root.canonicalize().unwrap_or(root.clone());
    let canonical = path
        .canonicalize()
        .map_err(|e| format!("Attachment not found: {}", e))?;
    if !canonical.starts_with(&canonical_root) {
        return Err("Refused: the file is outside the app's attachment folder".to_string());
    }
    let ext = canonical
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    const EXECUTABLE_EXTS: &[&str] = &[
        "exe", "bat", "cmd", "com", "scr", "ps1", "psm1", "vbs", "vbe", "js", "jse", "wsf", "wsh",
        "msi", "msp", "lnk", "url", "reg", "hta", "cpl", "jar", "py", "sh",
    ];
    if EXECUTABLE_EXTS.contains(&ext.as_str()) {
        return Err(format!(
            "Refused: '.{}' files are not opened from here",
            ext
        ));
    }
    open::that(&canonical).map_err(|e| e.to_string())
}

/// `<appdata>/<app-id>/task_attachments`, the ONLY directory the two commands
/// above may touch.
fn attachments_root() -> Result<PathBuf, String> {
    let app_data = std::env::var("APPDATA").unwrap_or_else(|_| ".".to_string());
    let app_id = if cfg!(debug_assertions) {
        "com.gunnar.notebook-dev"
    } else {
        "com.gunnar.notebook"
    };
    Ok(crate::paths::resolve_data_dir(&PathBuf::from(&app_data).join(app_id)).join("task_attachments"))
}

#[command]
pub fn get_app_info() -> serde_json::Value {
    serde_json::json!({
        "name": "Gunnars Notebook",
        "version": "1.0.1",
        "platform": std::env::consts::OS
    })
}

/// Open an external URL in the OS browser.
///
/// Scheme-allowlisted. `open::that` is ShellExecute, which resolves a bare
/// string the same way the Run dialog does — so without a check this accepted
/// `file:///C:/…/x.exe`, a UNC path, or a shell association, and it is reachable
/// by any script running in the webview. Only the two schemes the feature exists
/// for are allowed; everything else is refused by name.
#[command]
pub fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    let lower = trimmed.to_ascii_lowercase();
    const ALLOWED: &[&str] = &["https://", "http://", "mailto:"];
    if !ALLOWED.iter().any(|p| lower.starts_with(p)) {
        return Err(format!(
            "Refused: only http, https and mailto links are opened (got \"{}\")",
            crate::text::truncate_ellipsis(trimmed, 60)
        ));
    }
    open::that(trimmed).map_err(|e| e.to_string())
}


// ============================================================================
// NOTE EMBEDDING UPDATE — Phase 6B: Incremental embedding updates on entity changes
// ============================================================================

/// Update the embedding for a note in the document_embeddings table.
/// Fetches note content, calls Ollama for embedding generation, and upserts.
/// This is called fire-and-forget after create_note / update_note to keep
/// semantic search results fresh without full re-indexing.
#[command]
pub async fn note_update_embedding(note_id: String) -> Result<bool, String> {
    // 1. Fetch note from SQLite (synchronous — no await, so Send is fine)
    let note_data: Option<(String, String, String, String, Option<String>)> = {
        let guard = database::get_connection();
        let conn = guard.as_ref().ok_or("Database not initialized")?;

        let mut stmt = conn
            .prepare("SELECT id, title, content, plain_text, project_id FROM notes WHERE id = ?1")
            .map_err(|e| e.to_string())?;

        stmt.query_row(rusqlite::params![note_id], |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                row.get(2)?,
                row.get(3)?,
                row.get(4)?,
            ))
        })
        .ok()
    };

    let (id, title, _content, plain_text, project_id) =
        note_data.ok_or_else(|| format!("Note {} not found", note_id))?;

    // Use plain_text for embedding (cleaner, no markdown/HTML noise)
    let text_for_embedding = crate::text::truncate_chars(&plain_text, 2000);

    if text_for_embedding.trim().is_empty() {
        println!("[NoteEmbedding] Note {} has empty content, skipping embedding", note_id);
        return Ok(false);
    }

    // 2. Generate embedding via Ollama (async — this is the only await)
    let router = crate::inference_backend::get_backend_router();
    let backend = router.get_embeddings_backend();
    let model = "nomic-embed-text:latest".to_string();
    let embeddings = backend
        .embeddings(vec![text_for_embedding.to_string()], &model)
        .await
        .map_err(|e| format!("Embedding generation failed: {}", e))?;

    if embeddings.is_empty() {
        return Err("No embeddings returned".to_string());
    }

    let embedding = &embeddings[0];

    // 3. Upsert into document_embeddings (synchronous — no await)
    let source = format!("note:{}", id);
    let content_preview = crate::text::truncate_chars(&plain_text, 300);
    let now = chrono::Utc::now().timestamp_millis();

    // Convert f32 embedding to bytes
    let embedding_bytes: Vec<u8> = embedding
        .iter()
        .flat_map(|f| f.to_le_bytes())
        .collect();

    {
        let guard = database::get_connection();
        let conn = guard.as_ref().ok_or("Database not initialized")?;

        conn.execute(
            "INSERT OR REPLACE INTO document_embeddings \
             (id, source, title, chunk_index, content_preview, embedding, page, line_start, line_end, created_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            rusqlite::params![
                format!("note_{}_0", id),
                source,
                title,
                0,
                content_preview,
                embedding_bytes,
                Option::<i64>::None,
                Option::<i64>::None,
                Option::<i64>::None,
                now
            ],
        )
        .map_err(|e| format!("Failed to upsert note embedding: {}", e))?;
    }

    println!(
        "[NoteEmbedding] Updated embedding for note {} ({} chars, project: {})",
        id,
        plain_text.len(),
        project_id.unwrap_or_else(|| "none".to_string())
    );

    Ok(true)
}


// ============================================================================
// DOC NOTES (NOTEBOOK MEMORY)
// ============================================================================

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct DocNotes {
    pub id: String,
    pub asset_id: String,
    pub conversation_id: Option<String>,
    pub notes_markdown: String,
    pub key_facts: Vec<String>,
    pub dates: Vec<String>,
    pub decisions: Vec<String>,
    pub obligations: Vec<String>,
    pub action_items: Vec<String>,
    pub notes_version_hash: String,
    pub token_estimate: i32,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Get doc notes for an asset (optionally scoped to conversation)
#[command]
pub fn doc_notes_get(
    asset_id: String,
    conversation_id: Option<String>,
) -> Result<Option<DocNotes>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let result = if let Some(ref cid) = conversation_id {
        conn.query_row(
            r#"SELECT id, asset_id, conversation_id, notes_markdown, key_facts, dates, decisions, 
               obligations, action_items, notes_version_hash, token_estimate, created_at, updated_at
               FROM doc_notes WHERE asset_id = ?1 AND conversation_id = ?2"#,
            rusqlite::params![asset_id, cid],
            |row| parse_doc_notes_row(row),
        )
    } else {
        conn.query_row(
            r#"SELECT id, asset_id, conversation_id, notes_markdown, key_facts, dates, decisions, 
               obligations, action_items, notes_version_hash, token_estimate, created_at, updated_at
               FROM doc_notes WHERE asset_id = ?1 AND conversation_id IS NULL"#,
            rusqlite::params![asset_id],
            |row| parse_doc_notes_row(row),
        )
    };

    match result {
        Ok(notes) => Ok(Some(notes)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

fn parse_doc_notes_row(row: &rusqlite::Row) -> rusqlite::Result<DocNotes> {
    let key_facts_str: String = row.get(4)?;
    let dates_str: String = row.get(5)?;
    let decisions_str: String = row.get(6)?;
    let obligations_str: String = row.get(7)?;
    let action_items_str: String = row.get(8)?;

    Ok(DocNotes {
        id: row.get(0)?,
        asset_id: row.get(1)?,
        conversation_id: row.get(2)?,
        notes_markdown: row.get(3)?,
        key_facts: serde_json::from_str(&key_facts_str).unwrap_or_default(),
        dates: serde_json::from_str(&dates_str).unwrap_or_default(),
        decisions: serde_json::from_str(&decisions_str).unwrap_or_default(),
        obligations: serde_json::from_str(&obligations_str).unwrap_or_default(),
        action_items: serde_json::from_str(&action_items_str).unwrap_or_default(),
        notes_version_hash: row.get(9)?,
        token_estimate: row.get(10)?,
        created_at: row.get(11)?,
        updated_at: row.get(12)?,
    })
}

/// Save/upsert doc notes
#[command]
pub fn doc_notes_save(data: serde_json::Value) -> Result<DocNotes, String> {
    let id = data
        .get("id")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let asset_id = data
        .get("assetId")
        .and_then(|v| v.as_str())
        .ok_or("Missing assetId")?;
    let conversation_id = data
        .get("conversationId")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let notes_markdown = data
        .get("notesMarkdown")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let notes_version_hash = data
        .get("notesVersionHash")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let token_estimate = data
        .get("tokenEstimate")
        .and_then(|v| v.as_i64())
        .unwrap_or(0) as i32;

    let key_facts = data
        .get("keyFacts")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();
    let dates = data
        .get("dates")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();
    let decisions = data
        .get("decisions")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();
    let obligations = data
        .get("obligations")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();
    let action_items = data
        .get("actionItems")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();

    let now = chrono::Utc::now().timestamp_millis();

    database::execute(
        r#"INSERT OR REPLACE INTO doc_notes 
           (id, asset_id, conversation_id, notes_markdown, key_facts, dates, decisions, 
            obligations, action_items, notes_version_hash, token_estimate, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 
                   COALESCE((SELECT created_at FROM doc_notes WHERE id = ?1), ?12), ?12)"#,
        &[
            &id,
            &asset_id,
            &conversation_id, // Option<String> → rusqlite stores None as SQL NULL
            &notes_markdown,
            &serde_json::to_string(&key_facts).unwrap_or_default(),
            &serde_json::to_string(&dates).unwrap_or_default(),
            &serde_json::to_string(&decisions).unwrap_or_default(),
            &serde_json::to_string(&obligations).unwrap_or_default(),
            &serde_json::to_string(&action_items).unwrap_or_default(),
            &notes_version_hash,
            &token_estimate,
            &now,
        ],
    )
    .map_err(|e| format!("Failed to save doc notes: {}", e))?;

    Ok(DocNotes {
        id,
        asset_id: asset_id.to_string(),
        conversation_id,
        notes_markdown: notes_markdown.to_string(),
        key_facts,
        dates,
        decisions,
        obligations,
        action_items,
        notes_version_hash: notes_version_hash.to_string(),
        token_estimate,
        created_at: now,
        updated_at: now,
    })
}

/// Delete doc notes
#[command]
pub fn doc_notes_delete(id: String) -> Result<bool, String> {
    database::execute("DELETE FROM doc_notes WHERE id = ?1", &[&id]).map_err(|e| e.to_string())?;
    Ok(true)
}

#[cfg(test)]
mod outlook_occurrence_tests {
    //! M2-B2: database-enforced occurrence uniqueness.
    //!
    //! These tests use REAL isolated on-disk SQLite (no mocks, no in-memory
    //! shortcut for the concurrency case) and prove:
    //!   • legacy `events.outlook_entry_id` values are never rewritten, merged or
    //!     deleted when verified occurrence keys are written;
    //!   • the partial UNIQUE index allows one verified occurrence per project,
    //!     distinct siblings, and the same occurrence in another project;
    //!   • NULL/empty/manual identities are outside the index;
    //!   • two independent connections racing one occurrence produce exactly one
    //!     winner and the loser never overwrites it;
    //!   • a restore/undo insert that conflicts is refused, not applied.
    use super::*;
    use rusqlite::{params, Connection};
    use serde_json::json;
    use std::sync::{Arc, Barrier};
    use std::thread;
    use uuid::Uuid;

    const PROJECT_A: &str = "occ-project-a";
    const PROJECT_B: &str = "occ-project-b";

    fn temp_path() -> String {
        std::env::temp_dir()
            .join(format!(
                "gn_m2b2_occurrence_{}_{}.db",
                std::process::id(),
                Uuid::new_v4()
            ))
            .to_str()
            .unwrap()
            .to_string()
    }

    fn cleanup(path: &str) {
        for suffix in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{}", path, suffix));
        }
    }

    fn migrated(path: &str) -> Connection {
        let conn = Connection::open(path).unwrap();
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA busy_timeout = 5000;
             PRAGMA foreign_keys = ON;",
        )
        .unwrap();
        database::run_migrations(&conn).expect("migrate");
        conn.execute(
            "INSERT INTO projects (id, name, status, created_at, updated_at) \
             VALUES (?1,'Project A','active',0,0), (?2,'Project B','active',0,0)",
            params![PROJECT_A, PROJECT_B],
        )
        .unwrap();
        conn
    }

    fn snapshot(
        conn: &Connection,
    ) -> Vec<(String, Option<String>, Option<String>, Option<String>, String, i64)> {
        let mut stmt = conn
            .prepare(
                "SELECT id, project_id, outlook_entry_id, outlook_occurrence_key, title, start_date \
                 FROM events ORDER BY id",
            )
            .unwrap();
        stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, i64>(5)?,
            ))
        })
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap()
    }

    fn index_shape(conn: &Connection) -> Option<(bool, bool, Vec<String>)> {
        let mut stmt = conn.prepare("PRAGMA index_list(events)").unwrap();
        let indexes = stmt
            .query_map([], |row| {
                Ok((row.get::<_, String>(1)?, row.get::<_, i64>(2)? != 0, row.get::<_, i64>(4)? != 0))
            })
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        let (unique, partial) = indexes
            .into_iter()
            .find(|(name, _, _)| name == "idx_events_project_occurrence")
            .map(|(_, unique, partial)| (unique, partial))?;
        let mut info = conn
            .prepare("PRAGMA index_info(idx_events_project_occurrence)")
            .unwrap();
        let columns = info
            .query_map([], |row| row.get::<_, String>(2))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        Some((unique, partial, columns))
    }

    fn insert_verified(
        conn: &Connection,
        project: &str,
        entry_id: &str,
        occurrence_key: &str,
        title: &str,
    ) -> Result<CalendarEvent, String> {
        insert_event_row(
            conn,
            &json!({
                "projectId": project,
                "title": title,
                "startDate": 12000,
                "endDate": 12001,
                "outlookEntryId": entry_id,
                "outlookOccurrenceKey": occurrence_key,
            }),
        )
    }

    #[test]
    fn legacy_rows_survive_and_verified_occurrences_are_unique() {
        let path = temp_path();
        let conn = migrated(&path);

        // Legacy rows: a single linked event, two occurrences of one series
        // sharing an EntryID, duplicate links, NULL/empty provider ids, a
        // manual event, a row in another project, and a row with no project.
        let rows: &[(&str, Option<&str>, Option<&str>, &str, i64)] = &[
            ("legacy-single", Some(PROJECT_A), Some("E-SINGLE"), "Single", 1000),
            ("legacy-series-1", Some(PROJECT_A), Some("E-SERIES"), "Series one", 2000),
            ("legacy-series-2", Some(PROJECT_A), Some("E-SERIES"), "Series two", 3000),
            ("legacy-dup-1", Some(PROJECT_A), Some("E-DUP"), "Duplicate one", 4000),
            ("legacy-dup-2", Some(PROJECT_A), Some("E-DUP"), "Duplicate two", 5000),
            ("legacy-null-provider", Some(PROJECT_A), None, "Null provider", 6000),
            ("legacy-empty-provider", Some(PROJECT_A), Some(""), "Empty provider", 7000),
            ("legacy-manual", Some(PROJECT_A), None, "Manual", 8000),
            ("legacy-project-b", Some(PROJECT_B), Some("E-SERIES"), "Project B series", 9000),
            ("legacy-orphan", None, Some("E-SERIES"), "No project", 10000),
        ];
        for (id, project, provider, title, start) in rows {
            conn.execute(
                "INSERT INTO events (id, project_id, title, start_date, end_date, start_time, end_time, created_at, updated_at, outlook_entry_id) \
                 VALUES (?1, ?2, ?3, ?4, ?4, 0, 0, 0, 0, ?5)",
                params![id, project, title, start, provider],
            )
            .unwrap();
        }

        let before = snapshot(&conn);
        assert_eq!(before.len(), 10);

        // Three occurrences of one recurring series receive DISTINCT composite
        // keys; a fourth (single) carries its raw EntryID as BOTH provenance and
        // occurrence identity. The legacy rows are never touched.
        for (entry, key, title) in [
            ("E-SERIES", "occ:v1:GLOBAL-SERIES:1000", "new-occ-1"),
            ("E-SERIES", "occ:v1:GLOBAL-SERIES:2000", "new-occ-2"),
            ("E-SERIES", "occ:v1:GLOBAL-SERIES:3000", "new-occ-3"),
            ("E-NEW-SINGLE", "E-NEW-SINGLE", "new-single"),
        ] {
            insert_verified(&conn, PROJECT_A, entry, key, title).expect("verified occurrence");
        }

        let after = snapshot(&conn);
        for row in &before {
            assert!(
                after.contains(row),
                "legacy row was modified or removed: {:?}",
                row
            );
        }
        assert_eq!(after.len(), before.len() + 4);

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap();
        assert_eq!(version, 45);
        let (unique, partial, columns) = index_shape(&conn).expect("occurrence index");
        assert!(unique, "the occurrence index must be UNIQUE");
        assert!(partial, "the occurrence index must be partial");
        assert_eq!(columns, vec!["project_id", "outlook_occurrence_key"]);

        // Duplicate legacy links remain two rows: never merged or retagged.
        let duplicates: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM events WHERE outlook_entry_id = 'E-DUP'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(duplicates, 2);

        // The database is the authority: the same verified occurrence in the
        // same project is refused...
        let duplicate = insert_verified(
            &conn,
            PROJECT_A,
            "E-SERIES",
            "occ:v1:GLOBAL-SERIES:1000",
            "duplicate attempt",
        );
        assert!(duplicate.is_err(), "a duplicate occurrence must be refused");
        assert!(
            duplicate.unwrap_err().to_lowercase().contains("unique constraint"),
            "the refusal must come from the unique index"
        );
        let winner: (String, String) = conn
            .query_row(
                "SELECT title, outlook_entry_id FROM events \
                 WHERE project_id = ?1 AND outlook_occurrence_key = ?2",
                params![PROJECT_A, "occ:v1:GLOBAL-SERIES:1000"],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(winner, ("new-occ-1".to_string(), "E-SERIES".to_string()));
        let count_for_key: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM events \
                 WHERE project_id = ?1 AND outlook_occurrence_key = ?2",
                params![PROJECT_A, "occ:v1:GLOBAL-SERIES:1000"],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count_for_key, 1, "the losing write must not add a row");

        // ...while the SAME occurrence in another project is legitimate.
        insert_verified(
            &conn,
            PROJECT_B,
            "E-SERIES",
            "occ:v1:GLOBAL-SERIES:1000",
            "project B occurrence",
        )
        .expect("per-project uniqueness");

        // Deleting a project leaves its event with a NULL project_id, not a
        // deleted row and not a rewritten identity.
        conn.execute("DELETE FROM projects WHERE id = ?1", params![PROJECT_B])
            .unwrap();
        let (project_id, provider_id, occurrence_key): (
            Option<String>,
            Option<String>,
            Option<String>,
        ) = conn
            .query_row(
                "SELECT project_id, outlook_entry_id, outlook_occurrence_key \
                 FROM events WHERE id = 'legacy-project-b'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert!(project_id.is_none(), "project deletion must leave project_id NULL");
        assert_eq!(provider_id.as_deref(), Some("E-SERIES"));
        assert!(occurrence_key.is_none());

        drop(conn);
        cleanup(&path);
    }

    #[test]
    fn two_independent_connections_racing_one_occurrence_have_exactly_one_winner() {
        let path = temp_path();
        {
            let setup = migrated(&path);
            setup.execute("DELETE FROM projects WHERE id = ?1", params![PROJECT_B]).unwrap();
        }

        let barrier = Arc::new(Barrier::new(2));
        let mut handles = Vec::new();
        for title in ["racer one", "racer two"] {
            let barrier = Arc::clone(&barrier);
            let path = path.clone();
            handles.push(thread::spawn(move || {
                let conn = Connection::open(&path).unwrap();
                conn.execute_batch("PRAGMA busy_timeout = 5000;").unwrap();
                barrier.wait();
                let result = insert_verified(
                    &conn,
                    PROJECT_A,
                    "E-RACE",
                    "occ:v1:RACE:5000",
                    title,
                );
                (title, result)
            }));
        }

        let results: Vec<(&str, Result<CalendarEvent, String>)> =
            handles.into_iter().map(|h| h.join().unwrap()).collect();
        let winners: Vec<&str> = results
            .iter()
            .filter(|(_, result)| result.is_ok())
            .map(|(title, _)| *title)
            .collect();
        let losers: Vec<&str> = results
            .iter()
            .filter(|(_, result)| result.is_err())
            .map(|(title, _)| *title)
            .collect();
        assert_eq!(winners.len(), 1, "exactly one insert must win");
        assert_eq!(losers.len(), 1, "exactly one insert must lose");
        assert!(
            results
                .iter()
                .filter_map(|(_, result)| result.as_ref().err())
                .all(|error| error.to_lowercase().contains("unique constraint")),
            "the losing write must fail on the unique index, not another error"
        );

        let verify = Connection::open(&path).unwrap();
        let rows: Vec<(String, String)> = verify
            .prepare(
                "SELECT title, outlook_entry_id FROM events \
                 WHERE project_id = ?1 AND outlook_occurrence_key = ?2",
            )
            .unwrap()
            .query_map(params![PROJECT_A, "occ:v1:RACE:5000"], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(
            rows[0].0,
            winners[0].to_string(),
            "the winner row was not overwritten"
        );
        assert_eq!(rows[0].1, "E-RACE");
        assert_ne!(
            rows[0].0,
            losers[0].to_string(),
            "the loser never replaced the winner"
        );

        drop(verify);
        cleanup(&path);
    }

    #[test]
    fn distinct_siblings_and_per_project_occurrences_are_allowed() {
        let path = temp_path();
        let conn = migrated(&path);

        for (offset, title) in [(1000, "sibling 1"), (2000, "sibling 2"), (3000, "sibling 3")] {
            insert_verified(
                &conn,
                PROJECT_A,
                "E-SERIES",
                &format!("occ:v1:GLOBAL-SERIES:{}", offset),
                title,
            )
            .expect("a distinct sibling");
        }
        insert_verified(
            &conn,
            PROJECT_B,
            "E-SERIES",
            "occ:v1:GLOBAL-SERIES:1000",
            "same occurrence, other project",
        )
        .expect("project-scoped uniqueness");

        let a: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM events WHERE project_id = ?1",
                params![PROJECT_A],
                |row| row.get(0),
            )
            .unwrap();
        let b: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM events WHERE project_id = ?1",
                params![PROJECT_B],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(a, 3, "all three siblings stay distinct");
        assert_eq!(b, 1, "the other project keeps its own occurrence");

        drop(conn);
        cleanup(&path);
    }

    #[test]
    fn null_empty_and_manual_identities_stay_outside_the_index() {
        let path = temp_path();
        let conn = migrated(&path);

        // Manual events and events with no/empty identity may repeat freely.
        let manual_rows: &[(&str, Option<&str>, Option<&str>)] = &[
            ("manual-1", None, None),
            ("manual-2", None, None),
            ("empty-entry", Some(""), None),
            ("blank-entry", Some("   "), None),
            ("legacy-only", Some("E-LEGACY"), None),
        ];
        for (id, provider, occurrence) in manual_rows {
            conn.execute(
                "INSERT INTO events (id, project_id, title, start_date, end_date, start_time, end_time, created_at, updated_at, outlook_entry_id, outlook_occurrence_key) \
                 VALUES (?1, ?2, ?1, 1, 1, 0, 0, 0, 0, ?3, ?4)",
                params![id, PROJECT_A, provider, occurrence],
            )
            .unwrap();
        }

        // A half-identity is refused: an occurrence key without raw provenance
        // cannot be audited back to the provider item.
        let half = insert_event_row(
            &conn,
            &json!({
                "projectId": PROJECT_A,
                "title": "half identity",
                "startDate": 1,
                "endDate": 1,
                "outlookOccurrenceKey": "occ:v1:G:1",
            }),
        );
        assert!(half.is_err(), "an occurrence key without EntryID must be refused");

        let half_with_blank_entry = insert_event_row(
            &conn,
            &json!({
                "projectId": PROJECT_A,
                "title": "half identity",
                "startDate": 1,
                "endDate": 1,
                "outlookEntryId": "   ",
                "outlookOccurrenceKey": "occ:v1:G:1",
            }),
        );
        assert!(
            half_with_blank_entry.is_err(),
            "a whitespace EntryID is an ABSENT identity"
        );

        // The same verified occurrence is still enforced.
        insert_verified(&conn, PROJECT_A, "E-ONE", "occ:v1:G:ONE", "one").unwrap();
        assert!(insert_verified(&conn, PROJECT_A, "E-ONE", "occ:v1:G:ONE", "two").is_err());

        drop(conn);
        cleanup(&path);
    }

    #[test]
    fn a_restore_insert_that_conflicts_with_a_newer_occurrence_is_refused() {
        let path = temp_path();
        let conn = migrated(&path);

        // The original synced row.
        let original = insert_verified(&conn, PROJECT_A, "E-RESTORE", "occ:v1:G:9000", "original")
            .expect("original row");
        // It is deleted, then a NEWER sync writes the same occurrence again.
        conn.execute("DELETE FROM events WHERE id = ?1", params![original.id])
            .unwrap();
        insert_verified(&conn, PROJECT_A, "E-RESTORE", "occ:v1:G:9000", "newer winner")
            .expect("newer winner");

        // An undo/restore replays the ORIGINAL snapshot. It must not overwrite
        // the newer row and must not create a second one.
        let restore = insert_event_row(
            &conn,
            &json!({
                "projectId": PROJECT_A,
                "title": "restored original",
                "startDate": 12000,
                "endDate": 12001,
                "outlookEntryId": "E-RESTORE",
                "outlookOccurrenceKey": "occ:v1:G:9000",
            }),
        );
        assert!(restore.is_err(), "a conflicting restore must be refused");
        let rows: Vec<String> = conn
            .prepare(
                "SELECT title FROM events \
                 WHERE project_id = ?1 AND outlook_occurrence_key = ?2",
            )
            .unwrap()
            .query_map(params![PROJECT_A, "occ:v1:G:9000"], |row| row.get(0))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        assert_eq!(rows, vec!["newer winner".to_string()]);

        drop(conn);
        cleanup(&path);
    }
}

// ── N-01 — project_create must not persist an unchecked lifecycle ───────────
//
// `project_create` used to store `data["lifecycle"]` verbatim, so a typo such
// as `froze` entered the authority column. Every protected write then failed
// closed on an "unrecognised project state" that nothing could explain. A
// supplied value is now validated before the INSERT; missing/empty uses the
// documented Active default, and nothing is silently coerced.
#[cfg(test)]
mod n01_project_create_lifecycle_tests {
    use super::*;
    use crate::database;
    use serde_json::json;

    fn init_test_db(name: &str) -> String {
        let path_buf = std::env::temp_dir().join(format!(
            "gn_n01_project_create_{}_{}.db",
            name,
            std::process::id()
        ));
        let path = path_buf.to_str().unwrap().to_string();
        let _ = std::fs::remove_file(&path);
        database::init_database(&path).expect("init db");
        path
    }

    fn project_count() -> i64 {
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.query_row("SELECT COUNT(*) FROM projects", [], |r| r.get(0))
            .unwrap()
    }

    fn cleanup(path: &str) {
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn rejects_an_unknown_lifecycle_before_any_row_is_written() {
        let path = init_test_db("reject_unknown");
        let before = project_count();

        let err = project_create(json!({ "name": "Typo project", "lifecycle": "froze" }))
            .expect_err("an unknown lifecycle must be refused");

        assert!(
            err.contains("not a project lifecycle state"),
            "the refusal must name the valid vocabulary: {err}"
        );
        assert_eq!(project_count(), before, "a refused create must write nothing");
        cleanup(&path);
    }

    #[test]
    fn canonical_values_are_accepted_and_case_normalised() {
        let path = init_test_db("canonical");
        for (raw, expected) in [("active", "active"), ("FROZEN", "frozen"), ("Closed", "closed")] {
            let created = project_create(json!({ "name": format!("P {raw}"), "lifecycle": raw }))
                .unwrap_or_else(|e| panic!("{raw} must be accepted: {e}"));
            assert_eq!(created.lifecycle, expected);
        }
        cleanup(&path);
    }

    #[test]
    fn missing_or_null_lifecycle_uses_the_documented_active_default() {
        let path = init_test_db("default_active");
        let missing = project_create(json!({ "name": "No lifecycle" })).unwrap();
        assert_eq!(missing.lifecycle, "active");
        let explicit_null = project_create(json!({ "name": "Null lifecycle", "lifecycle": null })).unwrap();
        assert_eq!(explicit_null.lifecycle, "active");
        let empty = project_create(json!({ "name": "Empty lifecycle", "lifecycle": "  " })).unwrap();
        assert_eq!(empty.lifecycle, "active");
        cleanup(&path);
    }

    #[test]
    fn a_non_string_lifecycle_is_refused_rather_than_coerced() {
        let path = init_test_db("non_string");
        let before = project_count();
        assert!(project_create(json!({ "name": "Number", "lifecycle": 7 })).is_err());
        assert_eq!(project_count(), before);
        cleanup(&path);
    }
}

mod task_create_batch_tests {
    //! The batch persistence boundary: one transaction, a stable batch identity
    //! and exactly-once replay. Run serially (the tests share the app's global
    //! connection), like every other on-disk SQLite test in this module.
    use super::*;
    use crate::database;
    use serde_json::json;

    fn init_test_db(name: &str) -> String {
        let path_buf = std::env::temp_dir().join(format!(
            "gn_task_batch_{}_{}.db",
            name,
            std::process::id()
        ));
        let path = path_buf.to_str().unwrap().to_string();
        let _ = std::fs::remove_file(&path);
        database::init_database(&path).expect("init db");
        path
    }

    fn task_count() -> i64 {
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.query_row("SELECT COUNT(*) FROM tasks", [], |r| r.get(0))
            .unwrap()
    }

    fn cleanup(path: &str) {
        // The global connection keeps the file open; truncating is enough for a
        // temp DB on Windows, and the name is unique per process.
        let _ = std::fs::remove_file(path);
    }

    fn two_tasks() -> serde_json::Value {
        json!([
            { "title": "Survey the north quay", "assignee": "Anna Jonsdottir", "dueDate": "2026-12-01", "priority": "high" },
            { "title": "Review the ground investigation", "assignee": "Jon Jonsson", "dueDate": "2026-12-08", "priority": "medium" }
        ])
    }

    #[test]
    fn creates_the_whole_batch_and_returns_the_rows() {
        let path = init_test_db("creates");
        let project = project_create(json!({ "name": "North Harbor" })).unwrap();
        let before = task_count();

        let result = task_create_batch(json!({
            "projectId": project.id,
            "batchId": "task-batch:abc123",
            "tasks": two_tasks(),
        }))
        .expect("the batch must be created");

        assert_eq!(task_count(), before + 2);
        assert_eq!(result["replayed"], json!(false));
        let created = result["created"].as_array().expect("created rows");
        assert_eq!(created.len(), 2);
        assert_eq!(created[0]["title"], json!("Survey the north quay"));
        assert_eq!(created[0]["priority"], json!("high"));
        assert!(created[0]["dueDate"].is_i64(), "an ISO date is stored as epoch ms");
        assert_eq!(created[1]["title"], json!("Review the ground investigation"));

        // The stable identity is persisted on every row.
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        let stamped: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM tasks WHERE metadata LIKE '%\"batchId\":\"task-batch:abc123\"%'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(stamped, 2);
        cleanup(&path);
    }

    #[test]
    fn a_replay_returns_the_existing_rows_and_creates_nothing() {
        let path = init_test_db("replay");
        let project = project_create(json!({ "name": "North Harbor Replay" })).unwrap();
        let first = task_create_batch(json!({
            "projectId": project.id,
            "batchId": "task-batch:replay1",
            "tasks": two_tasks(),
        }))
        .unwrap();
        let ids: Vec<String> = first["created"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["id"].as_str().unwrap().to_string())
            .collect();
        let after_first = task_count();

        let second = task_create_batch(json!({
            "projectId": project.id,
            "batchId": "task-batch:replay1",
            "tasks": two_tasks(),
        }))
        .unwrap();

        assert_eq!(second["replayed"], json!(true));
        assert_eq!(second["created"], json!([]));
        assert_eq!(task_count(), after_first, "a replay must not insert a row");
        let existing: Vec<String> = second["existing"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["id"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(existing, ids, "the replay returns the rows it created");
        cleanup(&path);
    }

    #[test]
    fn an_invalid_date_refuses_the_whole_batch_and_writes_nothing() {
        let path = init_test_db("bad_date");
        let project = project_create(json!({ "name": "Bad Date" })).unwrap();
        let before = task_count();

        let err = task_create_batch(json!({
            "projectId": project.id,
            "batchId": "task-batch:bad-date",
            "tasks": [
                { "title": "Valid first task" },
                { "title": "Impossible date", "dueDate": "2026-02-31" }
            ],
        }))
        .expect_err("an impossible date must refuse the batch");

        assert!(err.contains("invalid due"), "{err}");
        assert_eq!(task_count(), before, "a refused batch writes NOTHING (atomic)");
        cleanup(&path);
    }

    #[test]
    fn a_frozen_project_refuses_the_batch() {
        let path = init_test_db("frozen");
        let project =
            project_create(json!({ "name": "Parked", "lifecycle": "frozen" })).unwrap();
        let before = task_count();

        let err = task_create_batch(json!({
            "projectId": project.id,
            "batchId": "task-batch:frozen",
            "tasks": two_tasks(),
        }))
        .expect_err("a frozen project must refuse a batch");

        assert!(err.contains("frozen"), "{err}");
        assert_eq!(task_count(), before);
        cleanup(&path);
    }

    #[test]
    fn an_unknown_project_is_refused() {
        let path = init_test_db("unknown_project");
        let err = task_create_batch(json!({
            "projectId": "11111111-1111-4111-8111-111111111111",
            "batchId": "task-batch:none",
            "tasks": two_tasks(),
        }))
        .expect_err("an unknown project must be refused");
        assert!(err.contains("no project"), "{err}");
        cleanup(&path);
    }

    #[test]
    fn an_oversized_or_unsafe_batch_is_refused_before_any_write() {
        let path = init_test_db("oversized");
        let project = project_create(json!({ "name": "Too Many" })).unwrap();
        let before = task_count();
        let tasks: Vec<serde_json::Value> = (0..26)
            .map(|i| json!({ "title": format!("Task {i}") }))
            .collect();
        let err = task_create_batch(json!({
            "projectId": project.id,
            "batchId": "task-batch:oversized",
            "tasks": tasks,
        }))
        .expect_err("more than 25 tasks must be refused");
        assert!(err.contains("25"), "{err}");
        assert_eq!(task_count(), before);

        // A batch id is an application identity, never a LIKE pattern.
        let err = task_create_batch(json!({
            "projectId": project.id,
            "batchId": "task-batch:%",
            "tasks": two_tasks(),
        }))
        .expect_err("an unsafe batch id must be refused");
        assert!(err.contains("not a valid application identity"), "{err}");
        assert_eq!(task_count(), before);
        cleanup(&path);
    }

    #[test]
    fn a_replay_cannot_return_a_different_task_set() {
        let path = init_test_db("replay_mismatch");
        let project = project_create(json!({ "name": "Replay Mismatch" })).unwrap();
        task_create_batch(json!({
            "projectId": project.id,
            "batchId": "task-batch:mismatch",
            "tasks": two_tasks(),
        }))
        .unwrap();
        let before = task_count();

        let err = task_create_batch(json!({
            "projectId": project.id,
            "batchId": "task-batch:mismatch",
            "tasks": [
                { "title": "A different first task" },
                { "title": "A different second task" }
            ],
        }))
        .expect_err("a reused id must not return another batch's rows");

        assert!(err.contains("different task batch"), "{err}");
        assert_eq!(task_count(), before);
        cleanup(&path);
    }

    #[test]
    fn an_underscore_in_a_batch_id_is_not_a_like_wildcard() {
        let path = init_test_db("underscore");
        let project = project_create(json!({ "name": "Underscore" })).unwrap();
        task_create_batch(json!({
            "projectId": project.id,
            "batchId": "task-batch:a_b",
            "tasks": two_tasks(),
        }))
        .unwrap();
        let before = task_count();

        let second = task_create_batch(json!({
            "projectId": project.id,
            "batchId": "task-batch:aXb",
            "tasks": two_tasks(),
        }))
        .expect("a different id must be a different batch");

        assert_eq!(second["replayed"], json!(false));
        assert_eq!(task_count(), before + 2);
        cleanup(&path);
    }

    #[test]
    fn a_replay_returns_rows_in_batch_index_order_after_a_reorder() {
        let path = init_test_db("replay_order");
        let project = project_create(json!({ "name": "Replay Order" })).unwrap();
        task_create_batch(json!({
            "projectId": project.id,
            "batchId": "task-batch:order",
            "tasks": two_tasks(),
        }))
        .unwrap();
        {
            let guard = database::get_connection();
            let conn = guard.as_ref().unwrap();
            // A drag-reorder changes the PRESENTATION order; the replay must
            // still map each row back to the item the user approved.
            conn.execute("UPDATE tasks SET sort_order = -sort_order", [])
                .unwrap();
        }

        let replay = task_create_batch(json!({
            "projectId": project.id,
            "batchId": "task-batch:order",
            "tasks": two_tasks(),
        }))
        .unwrap();

        let titles: Vec<String> = replay["existing"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["title"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(titles[0], "Survey the north quay");
        assert_eq!(titles[1], "Review the ground investigation");
        cleanup(&path);
    }

    #[test]
    fn concurrent_identical_batches_create_exactly_one_set() {
        let path = init_test_db("concurrent_identical");
        let project = project_create(json!({ "name": "Concurrent Identical" })).unwrap();
        let before = task_count();
        let payload = json!({
            "projectId": project.id,
            "batchId": "task-batch:concurrent",
            "tasks": two_tasks(),
        });
        let barrier = std::sync::Arc::new(std::sync::Barrier::new(2));
        let mut handles = Vec::new();
        for _ in 0..2 {
            let args = payload.clone();
            let gate = barrier.clone();
            handles.push(std::thread::spawn(move || {
                gate.wait();
                task_create_batch(args)
            }));
        }
        let outcomes: Vec<Result<serde_json::Value, String>> =
            handles.into_iter().map(|h| h.join().unwrap()).collect();

        assert_eq!(task_count(), before + 2);
        let created = outcomes
            .iter()
            .filter(|r| matches!(r, Ok(v) if v["replayed"] == json!(false)))
            .count();
        let replayed = outcomes
            .iter()
            .filter(|r| matches!(r, Ok(v) if v["replayed"] == json!(true)))
            .count();
        assert_eq!(created, 1);
        assert_eq!(replayed, 1);
        cleanup(&path);
    }

    #[test]
    fn concurrent_distinct_batches_both_persist() {
        let path = init_test_db("concurrent_distinct");
        let project = project_create(json!({ "name": "Concurrent Distinct" })).unwrap();
        let before = task_count();
        let barrier = std::sync::Arc::new(std::sync::Barrier::new(2));
        let payloads = vec![
            json!({
                "projectId": project.id,
                "batchId": "task-batch:dist-a",
                "tasks": [{ "title": "Alpha task" }, { "title": "Alpha task two" }],
            }),
            json!({
                "projectId": project.id,
                "batchId": "task-batch:dist-b",
                "tasks": [{ "title": "Beta task" }, { "title": "Beta task two" }],
            }),
        ];
        let mut handles = Vec::new();
        for args in payloads {
            let gate = barrier.clone();
            handles.push(std::thread::spawn(move || {
                gate.wait();
                task_create_batch(args)
            }));
        }
        for handle in handles {
            handle.join().unwrap().expect("each distinct batch must persist");
        }
        assert_eq!(task_count(), before + 4);
        cleanup(&path);
    }

    #[test]
    fn the_same_task_set_in_two_projects_creates_in_both() {
        let path = init_test_db("project_scope");
        let a = project_create(json!({ "name": "Batch Project A" })).unwrap();
        let b = project_create(json!({ "name": "Batch Project B" })).unwrap();
        let before = task_count();

        for project in [&a, &b] {
            let result = task_create_batch(json!({
                "projectId": project.id,
                "batchId": "task-batch:shared-id",
                "tasks": two_tasks(),
            }))
            .unwrap();
            assert_eq!(result["replayed"], json!(false));
        }

        assert_eq!(task_count(), before + 4);
        cleanup(&path);
    }

    // ── Part C (2026-11-07): structured task dependencies ──────────────────

    #[test]
    fn task_create_persists_dependencies_and_tags() {
        let path = init_test_db("create_dep");
        let project = project_create(json!({ "name": "Dependency Project" })).unwrap();
        let base = task_create(json!({ "projectId": project.id, "title": "Base task" })).unwrap();
        let dependent = task_create(json!({
            "projectId": project.id,
            "title": "Dependent task",
            "dependencies": [base.id.clone()],
            "tags": ["alpha", "beta"],
        }))
        .expect("task_create must persist dependencies");

        assert_eq!(dependent.dependencies, vec![base.id.clone()]);
        assert_eq!(dependent.tags, vec!["alpha".to_string(), "beta".to_string()]);

        // ...and the row read back agrees (not just the returned struct).
        let rows = task_list(Some(project.id.clone())).unwrap();
        let stored = rows
            .iter()
            .find(|t| t.title == "Dependent task")
            .expect("the dependent task exists");
        assert_eq!(stored.dependencies, vec![base.id]);
        cleanup(&path);
    }

    #[test]
    fn a_batch_local_dependency_resolves_to_the_created_id() {
        let path = init_test_db("dep_local");
        let project = project_create(json!({ "name": "Batch Dep Local" })).unwrap();
        let result = task_create_batch(json!({
            "projectId": project.id,
            "batchId": "task-batch:dep-local",
            "tasks": [
                { "title": "Survey" },
                { "title": "Design", "dependencyIndexes": [0] },
            ],
        }))
        .expect("a batch-local dependency must resolve");

        let created = result["created"].as_array().unwrap();
        let first_id = created[0]["id"].as_str().unwrap().to_string();
        let deps = created[1]["dependencies"].as_array().unwrap();
        assert_eq!(deps.len(), 1, "the second task carries its predecessor");
        assert_eq!(deps[0].as_str().unwrap(), first_id);
        cleanup(&path);
    }

    #[test]
    fn multiple_predecessors_are_stored_once_each() {
        let path = init_test_db("dep_multi");
        let project = project_create(json!({ "name": "Batch Dep Multi" })).unwrap();
        let result = task_create_batch(json!({
            "projectId": project.id,
            "batchId": "task-batch:dep-multi",
            "tasks": [
                { "title": "One" },
                { "title": "Two" },
                { "title": "Three", "dependencyIndexes": [0, 1, 1] },
            ],
        }))
        .unwrap();
        let created = result["created"].as_array().unwrap();
        let one = created[0]["id"].as_str().unwrap();
        let two = created[1]["id"].as_str().unwrap();
        let deps: Vec<&str> = created[2]["dependencies"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap())
            .collect();
        assert_eq!(deps, vec![one, two], "a repeated predecessor is stored once");
        cleanup(&path);
    }

    #[test]
    fn a_dependency_on_an_existing_task_is_stored() {
        let path = init_test_db("dep_existing");
        let project = project_create(json!({ "name": "Batch Dep Existing" })).unwrap();
        let existing = task_create(json!({ "projectId": project.id, "title": "Existing" })).unwrap();
        let result = task_create_batch(json!({
            "projectId": project.id,
            "batchId": "task-batch:dep-existing",
            "tasks": [{ "title": "Next", "dependencies": [existing.id.clone()] }],
        }))
        .unwrap();
        let created = result["created"].as_array().unwrap();
        assert_eq!(created[0]["dependencies"][0], json!(existing.id));
        cleanup(&path);
    }

    #[test]
    fn a_missing_predecessor_refuses_the_whole_batch() {
        let path = init_test_db("dep_missing");
        let project = project_create(json!({ "name": "Batch Dep Missing" })).unwrap();
        let before = task_count();
        let err = task_create_batch(json!({
            "projectId": project.id,
            "batchId": "task-batch:dep-missing",
            "tasks": [{ "title": "Next", "dependencies": ["00000000-0000-0000-0000-000000000000"] }],
        }))
        .expect_err("a missing predecessor must refuse the batch");
        assert!(err.contains("does not exist"), "the refusal names the cause: {err}");
        assert_eq!(task_count(), before, "a refused batch writes nothing");
        cleanup(&path);
    }

    #[test]
    fn a_cross_project_dependency_is_refused() {
        let path = init_test_db("dep_cross");
        let a = project_create(json!({ "name": "Dep Project A" })).unwrap();
        let b = project_create(json!({ "name": "Dep Project B" })).unwrap();
        let foreign = task_create(json!({ "projectId": b.id, "title": "Foreign task" })).unwrap();
        let before = task_count();
        let err = task_create_batch(json!({
            "projectId": a.id,
            "batchId": "task-batch:dep-cross",
            "tasks": [{ "title": "Depends on another project", "dependencies": [foreign.id] }],
        }))
        .expect_err("a cross-project dependency must be refused");
        assert!(err.contains("another project"), "the refusal names the cause: {err}");
        assert_eq!(task_count(), before);
        cleanup(&path);
    }

    #[test]
    fn a_dependency_cycle_is_refused() {
        let path = init_test_db("dep_cycle");
        let project = project_create(json!({ "name": "Batch Dep Cycle" })).unwrap();
        let before = task_count();
        let err = task_create_batch(json!({
            "projectId": project.id,
            "batchId": "task-batch:dep-cycle",
            "tasks": [
                { "title": "A", "dependencyIndexes": [1] },
                { "title": "B", "dependencyIndexes": [0] },
            ],
        }))
        .expect_err("a dependency cycle must be refused");
        assert!(err.contains("cycle"), "the refusal names the cause: {err}");
        assert_eq!(task_count(), before, "a refused cycle writes nothing");
        cleanup(&path);
    }

    #[test]
    fn a_self_dependency_is_refused() {
        let path = init_test_db("dep_self");
        let project = project_create(json!({ "name": "Batch Dep Self" })).unwrap();
        let err = task_create_batch(json!({
            "projectId": project.id,
            "batchId": "task-batch:dep-self",
            "tasks": [{ "title": "Self", "dependencyIndexes": [0] }],
        }))
        .expect_err("a self dependency must be refused");
        assert!(err.contains("itself"), "the refusal names the cause: {err}");
        cleanup(&path);
    }

    #[test]
    fn task_update_persists_dependencies_and_tags() {
        let path = init_test_db("update_dep");
        let project = project_create(json!({ "name": "Update Dependency Project" })).unwrap();
        let base = task_create(json!({ "projectId": project.id, "title": "Base" })).unwrap();
        let next = task_create(json!({ "projectId": project.id, "title": "Next" })).unwrap();

        let updated = task_update(
            next.id.clone(),
            json!({ "dependencies": [base.id.clone()], "tags": ["structural", "qa"] }),
        )
        .expect("task_update must accept a valid dependency");

        assert_eq!(updated.dependencies, vec![base.id.clone()]);
        assert_eq!(updated.tags, vec!["structural".to_string(), "qa".to_string()]);
        // The RETURNED struct is not proof: read the row back from the database.
        let stored = task_get(next.id).unwrap().expect("the task still exists");
        assert_eq!(stored.dependencies, vec![base.id]);
        assert_eq!(stored.tags, vec!["structural".to_string(), "qa".to_string()]);
        cleanup(&path);
    }

    #[test]
    fn task_create_refuses_a_missing_or_cross_project_dependency() {
        let path = init_test_db("create_dep_invalid");
        let a = project_create(json!({ "name": "Dep Create A" })).unwrap();
        let b = project_create(json!({ "name": "Dep Create B" })).unwrap();
        let foreign = task_create(json!({ "projectId": b.id, "title": "Foreign" })).unwrap();
        let before = task_count();

        let missing = task_create(json!({
            "projectId": a.id,
            "title": "Depends on nothing",
            "dependencies": ["00000000-0000-0000-0000-000000000000"],
        }))
        .expect_err("a missing predecessor must refuse the create");
        assert!(missing.contains("does not exist"), "the refusal names the cause: {missing}");

        let cross = task_create(json!({
            "projectId": a.id,
            "title": "Depends on another project",
            "dependencies": [foreign.id.clone()],
        }))
        .expect_err("a cross-project predecessor must refuse the create");
        assert!(cross.contains("another project"), "the refusal names the cause: {cross}");
        assert_eq!(task_count(), before, "a refused create writes nothing");
        cleanup(&path);
    }

    #[test]
    fn task_update_refuses_an_invalid_dependency_without_losing_the_row() {
        let path = init_test_db("update_dep_invalid");
        let project = project_create(json!({ "name": "Update Dep Invalid" })).unwrap();
        let task = task_create(json!({ "projectId": project.id, "title": "Stable" })).unwrap();
        let before = task_get(task.id.clone()).unwrap().unwrap();

        let err = task_update(
            task.id.clone(),
            json!({ "title": "Changed", "dependencies": ["00000000-0000-0000-0000-000000000000"] }),
        )
        .expect_err("an invalid dependency must refuse the whole update");
        assert!(err.contains("does not exist"), "the refusal names the cause: {err}");

        let after = task_get(task.id).unwrap().unwrap();
        assert_eq!(after.title, before.title, "a refused update changes nothing");
        assert!(after.dependencies.is_empty());
        cleanup(&path);
    }
}

/// A note SEARCH is project-scoped in the QUERY, not only in the renderer.
///
/// The renderer's second row-level lock is proven in
/// `atlasDecisionCapability.test.ts`; this test proves the first lock, so a
/// project conversation cannot load another project's notes at all.
#[cfg(test)]
mod note_search_project_filter_tests {
    use super::*;
    use crate::database;
    use serde_json::json;

    fn init_test_db(name: &str) -> String {
        let path_buf = std::env::temp_dir().join(format!(
            "gn_note_search_{}_{}.db",
            name,
            std::process::id()
        ));
        let path = path_buf.to_str().unwrap().to_string();
        let _ = std::fs::remove_file(&path);
        database::init_database(&path).expect("init db");
        path
    }

    fn cleanup(path: &str) {
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn filters_by_project_and_keeps_the_portfolio_read_when_no_project_is_named() {
        let path = init_test_db("filter");
        let a = project_create(json!({ "name": "Note Project A" })).unwrap();
        let b = project_create(json!({ "name": "Note Project B" })).unwrap();

        note_create(json!({
            "projectId": a.id,
            "title": "Ákvörðun: BREEAM Excellent",
            "content": "Notast verður við BREEAM Excellent.",
        }))
        .unwrap();
        note_create(json!({
            "projectId": b.id,
            "title": "Ákvörðun: DECOY",
            "content": "Notast verður við BREEAM Excellent.",
        }))
        .unwrap();

        let in_a = note_search("BREEAM".to_string(), Some(a.id.clone())).unwrap();
        assert_eq!(in_a.len(), 1, "only project A's note may be returned");
        assert_eq!(in_a[0].project_id.as_deref(), Some(a.id.as_str()));

        let portfolio = note_search("BREEAM".to_string(), None).unwrap();
        assert_eq!(portfolio.len(), 2, "a portfolio read keeps both projects' notes");

        cleanup(&path);
    }
}
