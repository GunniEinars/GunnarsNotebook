#![allow(unused_imports)]
use super::*;
use crate::database;
use chrono::{Datelike, Timelike};
use rusqlite::types::Null;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex};
use tauri::{command, Manager};
use uuid::Uuid;
use std::collections::VecDeque;

// ============================================================================
// RISK REGISTER COMMANDS
// ============================================================================

#[derive(Debug, serde::Serialize, serde::Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct ProjectRisk {
    pub id: String,
    #[serde(rename = "projectId")]
    pub project_id: String,
    pub title: String,
    pub description: String,
    pub category: String,
    pub likelihood: i32,
    pub impact: i32,
    #[serde(rename = "riskScore")]
    pub risk_score: i32,
    pub status: String,
    pub mitigation: String,
    pub owner: String,
    #[serde(rename = "dueDate")]
    pub due_date: Option<i64>,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}

fn map_risk_row(row: &rusqlite::Row) -> rusqlite::Result<ProjectRisk> {
    Ok(ProjectRisk {
        id: row.get(0)?,
        project_id: row.get(1)?,
        title: row.get(2)?,
        description: row.get(3)?,
        category: row.get(4)?,
        likelihood: row.get(5)?,
        impact: row.get(6)?,
        risk_score: row.get(7)?,
        status: row.get(8)?,
        mitigation: row.get(9)?,
        owner: row.get(10)?,
        due_date: row.get(11)?,
        created_at: row.get(12)?,
        updated_at: row.get(13)?,
    })
}

#[command]
pub fn risk_create(data: serde_json::Value) -> Result<ProjectRisk, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let now = chrono::Utc::now().timestamp_millis();
    let id = uuid::Uuid::new_v4().to_string();
    let likelihood = data.get("likelihood").and_then(|v| v.as_i64()).unwrap_or(2) as i32;
    let impact = data.get("impact").and_then(|v| v.as_i64()).unwrap_or(2) as i32;
    let risk_score = likelihood * impact;
    conn.execute(
        "INSERT INTO project_risks (id, project_id, title, description, category, likelihood, impact, risk_score, status, mitigation, owner, due_date, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
        rusqlite::params![
            id,
            data.get("projectId").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("title").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("description").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("category").and_then(|v| v.as_str()).unwrap_or("general"),
            likelihood, impact, risk_score,
            data.get("status").and_then(|v| v.as_str()).unwrap_or("open"),
            data.get("mitigation").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("owner").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("dueDate").and_then(|v| v.as_i64()),
            now, now
        ],
    ).map_err(|e| e.to_string())?;
    conn.query_row(
        "SELECT id, project_id, title, description, category, likelihood, impact, risk_score, status, mitigation, owner, due_date, created_at, updated_at FROM project_risks WHERE id = ?1",
        rusqlite::params![id], map_risk_row,
    ).map_err(|e| e.to_string())
}

#[command]
pub fn risk_list(project_id: Option<String>) -> Result<Vec<ProjectRisk>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let sql = if project_id.is_some() {
        "SELECT id, project_id, title, description, category, likelihood, impact, risk_score, status, mitigation, owner, due_date, created_at, updated_at FROM project_risks WHERE project_id = ?1 ORDER BY risk_score DESC, created_at DESC"
    } else {
        "SELECT id, project_id, title, description, category, likelihood, impact, risk_score, status, mitigation, owner, due_date, created_at, updated_at FROM project_risks ORDER BY risk_score DESC, created_at DESC"
    };
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let pid = project_id.unwrap_or_default();
    let risks: Vec<ProjectRisk> = if pid.is_empty() {
        stmt.query_map([], map_risk_row).map_err(|e| e.to_string())?
            .filter_map(|r| r.ok()).collect()
    } else {
        stmt.query_map(rusqlite::params![pid], map_risk_row).map_err(|e| e.to_string())?
            .filter_map(|r| r.ok()).collect()
    };
    Ok(risks)
}

#[command]
pub fn risk_update(id: String, data: serde_json::Value) -> Result<ProjectRisk, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let now = chrono::Utc::now().timestamp_millis();
    let current = conn.query_row(
        "SELECT id, project_id, title, description, category, likelihood, impact, risk_score, status, mitigation, owner, due_date, created_at, updated_at FROM project_risks WHERE id = ?1",
        rusqlite::params![id], map_risk_row,
    ).map_err(|e| format!("Risk not found: {}", e))?;
    let likelihood = data.get("likelihood").and_then(|v| v.as_i64()).unwrap_or(current.likelihood as i64) as i32;
    let impact = data.get("impact").and_then(|v| v.as_i64()).unwrap_or(current.impact as i64) as i32;
    let risk_score = likelihood * impact;
    conn.execute(
        "UPDATE project_risks SET title=?1, description=?2, category=?3, likelihood=?4, impact=?5, risk_score=?6, status=?7, mitigation=?8, owner=?9, due_date=?10, updated_at=?11 WHERE id=?12",
        rusqlite::params![
            data.get("title").and_then(|v| v.as_str()).unwrap_or(&current.title),
            data.get("description").and_then(|v| v.as_str()).unwrap_or(&current.description),
            data.get("category").and_then(|v| v.as_str()).unwrap_or(&current.category),
            likelihood, impact, risk_score,
            data.get("status").and_then(|v| v.as_str()).unwrap_or(&current.status),
            data.get("mitigation").and_then(|v| v.as_str()).unwrap_or(&current.mitigation),
            data.get("owner").and_then(|v| v.as_str()).unwrap_or(&current.owner),
            data.get("dueDate").and_then(|v| v.as_i64()).or(current.due_date),
            now, id
        ],
    ).map_err(|e| e.to_string())?;
    conn.query_row(
        "SELECT id, project_id, title, description, category, likelihood, impact, risk_score, status, mitigation, owner, due_date, created_at, updated_at FROM project_risks WHERE id = ?1",
        rusqlite::params![id], map_risk_row,
    ).map_err(|e| e.to_string())
}

#[command]
pub fn risk_delete(id: String) -> Result<usize, String> {
    // Rows affected, not an unconditional Ok(()): deleting an id that does not
    // exist must not read as success (0 rows affected != success). `id` is the
    // primary key, so the only expected counts are 0 and 1.
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    conn.execute("DELETE FROM project_risks WHERE id = ?1", rusqlite::params![id])
        .map_err(|e| e.to_string())
}


// ============================================================================
// SUBMITTAL REGISTER COMMANDS
// ============================================================================

#[derive(Debug, serde::Serialize, serde::Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct ProjectSubmittal {
    pub id: String,
    #[serde(rename = "projectId")]
    pub project_id: String,
    #[serde(rename = "submittalNumber")]
    pub submittal_number: String,
    pub title: String,
    pub description: String,
    #[serde(rename = "submittalType")]
    pub submittal_type: String,
    pub status: String,
    pub revision: String,
    #[serde(rename = "submittedBy")]
    pub submitted_by: String,
    #[serde(rename = "submittedTo")]
    pub submitted_to: String,
    #[serde(rename = "submittedDate")]
    pub submitted_date: Option<i64>,
    #[serde(rename = "dueDate")]
    pub due_date: Option<i64>,
    #[serde(rename = "returnedDate")]
    pub returned_date: Option<i64>,
    #[serde(rename = "reviewComments")]
    pub review_comments: String,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}

fn map_submittal_row(row: &rusqlite::Row) -> rusqlite::Result<ProjectSubmittal> {
    Ok(ProjectSubmittal {
        id: row.get(0)?,
        project_id: row.get(1)?,
        submittal_number: row.get(2)?,
        title: row.get(3)?,
        description: row.get(4)?,
        submittal_type: row.get(5)?,
        status: row.get(6)?,
        revision: row.get(7)?,
        submitted_by: row.get(8)?,
        submitted_to: row.get(9)?,
        submitted_date: row.get(10)?,
        due_date: row.get(11)?,
        returned_date: row.get(12)?,
        review_comments: row.get(13)?,
        created_at: row.get(14)?,
        updated_at: row.get(15)?,
    })
}

const SUBMITTAL_SELECT: &str = "SELECT id, project_id, submittal_number, title, description, submittal_type, status, revision, submitted_by, submitted_to, submitted_date, due_date, returned_date, review_comments, created_at, updated_at FROM project_submittals";

#[command]
pub fn submittal_create(data: serde_json::Value) -> Result<ProjectSubmittal, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let now = chrono::Utc::now().timestamp_millis();
    let id = uuid::Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO project_submittals (id, project_id, submittal_number, title, description, submittal_type, status, revision, submitted_by, submitted_to, submitted_date, due_date, returned_date, review_comments, created_at, updated_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16)",
        rusqlite::params![
            id,
            data.get("projectId").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("submittalNumber").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("title").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("description").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("submittalType").and_then(|v| v.as_str()).unwrap_or("shop_drawing"),
            data.get("status").and_then(|v| v.as_str()).unwrap_or("draft"),
            data.get("revision").and_then(|v| v.as_str()).unwrap_or("A"),
            data.get("submittedBy").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("submittedTo").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("submittedDate").and_then(|v| v.as_i64()),
            data.get("dueDate").and_then(|v| v.as_i64()),
            data.get("returnedDate").and_then(|v| v.as_i64()),
            data.get("reviewComments").and_then(|v| v.as_str()).unwrap_or(""),
            now, now
        ],
    ).map_err(|e| e.to_string())?;
    conn.query_row(&format!("{} WHERE id = ?1", SUBMITTAL_SELECT), rusqlite::params![id], map_submittal_row)
        .map_err(|e| e.to_string())
}

#[command]
pub fn submittal_list(project_id: Option<String>) -> Result<Vec<ProjectSubmittal>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let pid = project_id.unwrap_or_default();
    let sql = if pid.is_empty() {
        format!("{} ORDER BY created_at DESC", SUBMITTAL_SELECT)
    } else {
        format!("{} WHERE project_id = ?1 ORDER BY created_at DESC", SUBMITTAL_SELECT)
    };
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let submittals: Vec<ProjectSubmittal> = if pid.is_empty() {
        stmt.query_map([], map_submittal_row).map_err(|e| e.to_string())?
            .filter_map(|r| r.ok()).collect()
    } else {
        stmt.query_map(rusqlite::params![pid], map_submittal_row).map_err(|e| e.to_string())?
            .filter_map(|r| r.ok()).collect()
    };
    Ok(submittals)
}

#[command]
pub fn submittal_update(id: String, data: serde_json::Value) -> Result<ProjectSubmittal, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let now = chrono::Utc::now().timestamp_millis();
    let current = conn.query_row(&format!("{} WHERE id = ?1", SUBMITTAL_SELECT), rusqlite::params![id], map_submittal_row)
        .map_err(|e| format!("Submittal not found: {}", e))?;
    conn.execute(
        "UPDATE project_submittals SET submittal_number=?1, title=?2, description=?3, submittal_type=?4, status=?5, revision=?6, submitted_by=?7, submitted_to=?8, submitted_date=?9, due_date=?10, returned_date=?11, review_comments=?12, updated_at=?13 WHERE id=?14",
        rusqlite::params![
            data.get("submittalNumber").and_then(|v| v.as_str()).unwrap_or(&current.submittal_number),
            data.get("title").and_then(|v| v.as_str()).unwrap_or(&current.title),
            data.get("description").and_then(|v| v.as_str()).unwrap_or(&current.description),
            data.get("submittalType").and_then(|v| v.as_str()).unwrap_or(&current.submittal_type),
            data.get("status").and_then(|v| v.as_str()).unwrap_or(&current.status),
            data.get("revision").and_then(|v| v.as_str()).unwrap_or(&current.revision),
            data.get("submittedBy").and_then(|v| v.as_str()).unwrap_or(&current.submitted_by),
            data.get("submittedTo").and_then(|v| v.as_str()).unwrap_or(&current.submitted_to),
            data.get("submittedDate").and_then(|v| v.as_i64()).or(current.submitted_date),
            data.get("dueDate").and_then(|v| v.as_i64()).or(current.due_date),
            data.get("returnedDate").and_then(|v| v.as_i64()).or(current.returned_date),
            data.get("reviewComments").and_then(|v| v.as_str()).unwrap_or(&current.review_comments),
            now, id
        ],
    ).map_err(|e| e.to_string())?;
    conn.query_row(&format!("{} WHERE id = ?1", SUBMITTAL_SELECT), rusqlite::params![id], map_submittal_row)
        .map_err(|e| e.to_string())
}

#[command]
pub fn submittal_delete(id: String) -> Result<usize, String> {
    // Rows affected (see risk_delete): 0 rows affected != success.
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    conn.execute("DELETE FROM project_submittals WHERE id = ?1", rusqlite::params![id])
        .map_err(|e| e.to_string())
}


// ============================================================================
// CONTACT REGISTRY COMMANDS (schema v17)
// ============================================================================

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct ProjectContact {
    pub id: String,
    pub name: String,
    pub company: String,
    pub email: String,
    pub phone: String,
    pub role: String,
    pub notes: String,
    pub projects: String, // JSON array of project IDs/names
    pub source: String,   // "manual" | "rfi" | "co" | "submittal" | "email"
    #[serde(rename = "isInternal")]
    pub is_internal: bool, // Verkís staff (shown on the Team page) vs external client/contractor
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}

const CONTACT_COLUMNS: &str = "id,name,company,email,phone,role,notes,projects,source,is_internal,created_at,updated_at";

fn row_to_contact(row: &rusqlite::Row) -> rusqlite::Result<ProjectContact> {
    Ok(ProjectContact {
        id: row.get(0)?,
        name: row.get(1)?,
        company: row.get(2)?,
        email: row.get(3)?,
        phone: row.get(4)?,
        role: row.get(5)?,
        notes: row.get(6)?,
        projects: row.get(7)?,
        source: row.get(8)?,
        is_internal: row.get::<_, i64>(9)? != 0,
        created_at: row.get(10)?,
        updated_at: row.get(11)?,
    })
}

#[command]
pub fn contact_create(data: serde_json::Value) -> Result<ProjectContact, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let now = chrono::Utc::now().timestamp_millis();
    let id = uuid::Uuid::new_v4().to_string();

    let name = data.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let company = data.get("company").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let email = data.get("email").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let phone = data.get("phone").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let role = data.get("role").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let notes = data.get("notes").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let projects = data.get("projects").map(|v| v.to_string()).unwrap_or_else(|| "[]".to_string());
    let source = data.get("source").and_then(|v| v.as_str()).unwrap_or("manual").to_string();
    let is_internal = data.get("isInternal").and_then(|v| v.as_bool()).unwrap_or(false);

    conn.execute(
        "INSERT INTO project_contacts (id,name,company,email,phone,role,notes,projects,source,is_internal,created_at,updated_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
        rusqlite::params![id, name, company, email, phone, role, notes, projects, source, is_internal, now, now],
    ).map_err(|e| e.to_string())?;

    conn.query_row(
        &format!("SELECT {} FROM project_contacts WHERE id=?1", CONTACT_COLUMNS),
        rusqlite::params![id],
        row_to_contact,
    ).map_err(|e| e.to_string())
}

#[command]
pub fn contact_list() -> Result<Vec<ProjectContact>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let mut stmt = conn.prepare(
        &format!("SELECT {} FROM project_contacts ORDER BY company ASC, name ASC", CONTACT_COLUMNS)
    ).map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], row_to_contact).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[command]
pub fn contact_get(id: String) -> Result<ProjectContact, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    conn.query_row(
        &format!("SELECT {} FROM project_contacts WHERE id=?1", CONTACT_COLUMNS),
        rusqlite::params![id],
        row_to_contact,
    ).map_err(|e| e.to_string())
}

#[command]
pub fn contact_update(id: String, data: serde_json::Value) -> Result<ProjectContact, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let now = chrono::Utc::now().timestamp_millis();

    let current = conn.query_row(
        &format!("SELECT {} FROM project_contacts WHERE id=?1", CONTACT_COLUMNS),
        rusqlite::params![id],
        row_to_contact,
    ).map_err(|e| e.to_string())?;

    let name = data.get("name").and_then(|v| v.as_str()).unwrap_or(&current.name).to_string();
    let company = data.get("company").and_then(|v| v.as_str()).unwrap_or(&current.company).to_string();
    let email = data.get("email").and_then(|v| v.as_str()).unwrap_or(&current.email).to_string();
    let phone = data.get("phone").and_then(|v| v.as_str()).unwrap_or(&current.phone).to_string();
    let role = data.get("role").and_then(|v| v.as_str()).unwrap_or(&current.role).to_string();
    let notes = data.get("notes").and_then(|v| v.as_str()).unwrap_or(&current.notes).to_string();
    let projects = data.get("projects").map(|v| v.to_string()).unwrap_or(current.projects.clone());
    let is_internal = data.get("isInternal").and_then(|v| v.as_bool()).unwrap_or(current.is_internal);

    conn.execute(
        "UPDATE project_contacts SET name=?2,company=?3,email=?4,phone=?5,role=?6,notes=?7,projects=?8,is_internal=?9,updated_at=?10 WHERE id=?1",
        rusqlite::params![id, name, company, email, phone, role, notes, projects, is_internal, now],
    ).map_err(|e| e.to_string())?;

    conn.query_row(
        &format!("SELECT {} FROM project_contacts WHERE id=?1", CONTACT_COLUMNS),
        rusqlite::params![id],
        row_to_contact,
    ).map_err(|e| e.to_string())
}

#[command]
pub fn contact_delete(id: String) -> Result<usize, String> {
    // Rows affected — see entities.rs::task_delete's comment; same
    // Undo-correctness fix.
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    conn.execute("DELETE FROM project_contacts WHERE id=?1", rusqlite::params![id])
        .map_err(|e| e.to_string())
}

/// Auto-extract unique contacts from all RFI sent_to / raised_by, CO submitted_to,
/// and submittal submitted_to fields. Inserts new records, skips duplicates by name.
///
/// Takes a `&Connection` directly (rather than going through `database::get_connection()`)
/// so it can also run from the v29 migration's backfill pass, before the `DB` static is
/// populated. The extraction used to select only the name column and hardcode
/// `projects='[]'` on insert, so every extracted contact was orphaned — belonging to no
/// project even though the source RFI/CO/submittal row it came from had one. Re-running
/// this (now project-aware) version re-derives the correct links from current register
/// data for existing contacts too, which is what backfills the old orphaned rows.
pub fn extract_and_link_contacts_impl(conn: &rusqlite::Connection) -> Result<usize, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let mut inserted = 0usize;

    // (name, source, project_id)
    let mut candidates: Vec<(String, String, Option<String>)> = Vec::new();

    let collect_column = |table: &str, col: &str, source: &str, rows: &mut Vec<(String, String, Option<String>)>| {
        let sql = format!(
            "SELECT project_id, {} FROM {} WHERE {} IS NOT NULL AND {} != ''",
            col, table, col, col
        );
        let _ = conn.prepare(&sql).and_then(|mut stmt| {
            stmt.query_map([], |row| {
                let project_id: Option<String> = row.get(0)?;
                let val: String = row.get(1)?;
                Ok((project_id, val))
            }).map(|it| {
                for (project_id, val) in it.flatten() {
                    for name in val.split([',', ';', '/', '\n']) {
                        let trimmed = name.trim().to_string();
                        if !trimmed.is_empty() && trimmed.len() < 100 {
                            rows.push((trimmed, source.to_string(), project_id.clone()));
                        }
                    }
                }
            })
        });
    };

    collect_column("rfis", "sent_to", "rfi", &mut candidates);
    collect_column("rfis", "raised_by", "rfi", &mut candidates);
    collect_column("rfis", "assigned_to", "rfi", &mut candidates);
    collect_column("change_orders", "submitted_to", "co", &mut candidates);
    collect_column("change_orders", "raised_by", "co", &mut candidates);
    collect_column("project_submittals", "submitted_to", "submittal", &mut candidates);
    collect_column("project_submittals", "submitted_by", "submittal", &mut candidates);

    for (raw_name, source, project_id) in candidates {
        // Look up an existing contact by name (case-insensitive)
        let existing: Option<(String, String)> = conn.query_row(
            "SELECT id, projects FROM project_contacts WHERE LOWER(name)=LOWER(?1)",
            rusqlite::params![raw_name],
            |row| Ok((row.get(0)?, row.get(1)?)),
        ).ok();

        match existing {
            Some((id, projects_json)) => {
                // Backfill: attach this project if the row doesn't already carry it.
                if let Some(pid) = &project_id {
                    let mut ids: Vec<String> = serde_json::from_str(&projects_json).unwrap_or_default();
                    if !ids.iter().any(|x| x == pid) {
                        ids.push(pid.clone());
                        let updated = serde_json::to_string(&ids).unwrap_or_else(|_| "[]".to_string());
                        let _ = conn.execute(
                            "UPDATE project_contacts SET projects=?2, updated_at=?3 WHERE id=?1",
                            rusqlite::params![id, updated, now],
                        );
                    }
                }
            }
            None => {
                let id = uuid::Uuid::new_v4().to_string();
                let projects_json = match &project_id {
                    Some(pid) => serde_json::to_string(&vec![pid.clone()]).unwrap_or_else(|_| "[]".to_string()),
                    None => "[]".to_string(),
                };
                let _ = conn.execute(
                    "INSERT INTO project_contacts (id,name,company,email,phone,role,notes,projects,source,created_at,updated_at)
                     VALUES (?1,?2,'','','','','',?3,?4,?5,?5)",
                    rusqlite::params![id, raw_name, projects_json, source, now],
                );
                inserted += 1;
            }
        }
    }

    Ok(inserted)
}

#[command]
pub fn contact_extract_from_registers() -> Result<usize, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    extract_and_link_contacts_impl(conn)
}

#[cfg(test)]
mod rfi_create_tests {
    //! A response carried INTO creation must survive.
    //!
    //! The register's own form offers "response" at create time (and the CSV
    //! import maps an answer column), while `rfi_create` hardcoded an empty
    //! answer — the text vanished and the write reported success. The INSERT
    //! also carries 21 placeholders against a 21-column list, which is the
    //! second half of the bug this test pins: the first fix shipped with 22
    //! parameters and only the native working-day harness caught it.
    use super::*;
    use serde_json::json;

    #[test]
    fn a_response_given_at_creation_is_stored_and_timestamps_the_answer() {
        let path_buf = std::env::temp_dir().join(format!("gn_rfi_create_{}.db", std::process::id()));
        let path = path_buf.to_str().unwrap();
        let _ = std::fs::remove_file(path);
        database::init_database(path).unwrap_or_else(|e| panic!("init db: {}", e));
        {
            // rfis.project_id is a real FK — the row has to exist.
            let guard = database::get_connection();
            let conn = guard.as_ref().unwrap();
            conn.execute(
                "INSERT OR IGNORE INTO projects (id, name, status, created_at, updated_at) VALUES ('p1','Menningarhús','active',0,0)",
                [],
            )
            .unwrap();
        }

        let created = rfi_create(json!({
            "projectId": "p1",
            "rfiNo": "RFI-031",
            "subject": "Ítrekun: Breytingar á samningi",
            "status": "answered",
            "response": "Samningurinn er endurskoðaður."
        }))
        .expect("rfi_create succeeds");

        assert_eq!(created.response, "Samningurinn er endurskoðaður.");
        assert!(created.answered_at.is_some(), "an answered RFI records when it was answered");

        let read_back = rfi_get(created.id.clone()).expect("read back").expect("row exists");
        assert_eq!(read_back.response, created.response);
        assert_eq!(read_back.answered_at, created.answered_at);
    }

    #[test]
    fn an_rfi_created_without_a_response_has_no_answer_timestamp() {
        let path_buf = std::env::temp_dir().join(format!("gn_rfi_create_none_{}.db", std::process::id()));
        let path = path_buf.to_str().unwrap();
        let _ = std::fs::remove_file(path);
        database::init_database(path).unwrap_or_else(|e| panic!("init db: {}", e));
        {
            let guard = database::get_connection();
            let conn = guard.as_ref().unwrap();
            conn.execute(
                "INSERT OR IGNORE INTO projects (id, name, status, created_at, updated_at) VALUES ('p1','Menningarhús','active',0,0)",
                [],
            )
            .unwrap();
        }

        let created = rfi_create(json!({ "projectId": "p1", "rfiNo": "RFI-004", "subject": "Opinn" }))
            .expect("rfi_create succeeds");
        assert_eq!(created.response, "");
        assert!(created.answered_at.is_none());
    }
}

#[cfg(test)]
mod delete_rows_affected_tests {
    //! A delete must report how many rows it changed.
    //!
    //! `rfi_delete` / `risk_delete` / `submittal_delete` / `co_delete` returned
    //! `Ok(())` unconditionally, so deleting a fabricated or already-gone id
    //! reported success — and the chat rendered a VERIFIED "Successfully deleted
    //! RFI (ID: …)" for a row that never existed (P1-1). Rows affected is now
    //! returned: 0 means nothing was deleted and the caller must refuse.
    //!
    //! Run serially (shared global connection):
    //!   cargo test delete_rows_affected_tests -- --test-threads=1
    use super::*;
    use crate::database;
    use serde_json::json;

    fn boot(tag: &str) -> std::path::PathBuf {
        // A per-invocation nonce: pid alone collides with a stale temp file left
        // by a recycled pid, which surfaced as a one-off cross-run failure.
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let path_buf = std::env::temp_dir().join(format!(
            "gn_del_rows_{}_{}_{}.db",
            tag,
            std::process::id(),
            nonce
        ));
        let _ = std::fs::remove_file(&path_buf);
        database::init_database(path_buf.to_str().unwrap()).expect("init db");
        {
            let guard = database::get_connection();
            let conn = guard.as_ref().unwrap();
            conn.execute(
                "INSERT OR IGNORE INTO projects (id, name, status, created_at, updated_at) VALUES ('p1','Menningarhús','active',0,0)",
                [],
            )
            .unwrap();
        }
        path_buf
    }

    #[test]
    fn an_existing_row_deletes_one_and_a_missing_row_deletes_none() {
        let path = boot("rfi_risk_sub");
        let _ = &path;

        // RFI
        let rfi = rfi_create(json!({ "projectId": "p1", "rfiNo": "RFI-001", "subject": "Próf" }))
            .expect("rfi_create");
        assert_eq!(rfi_delete(rfi.id.clone()).unwrap(), 1, "existing RFI deletes one row");
        assert_eq!(
            rfi_delete(rfi.id.clone()).unwrap(),
            0,
            "a fabricated or already-deleted id deletes nothing"
        );

        // Risk
        let risk = risk_create(json!({ "projectId": "p1", "title": "Próf", "likelihood": 2, "impact": 2 }))
            .expect("risk_create");
        assert_eq!(risk_delete(risk.id.clone()).unwrap(), 1, "existing risk deletes one row");
        assert_eq!(risk_delete("00000000-0000-4000-8000-000000000000".to_string()).unwrap(), 0);

        // Submittal
        let sub = submittal_create(json!({ "projectId": "p1", "title": "Próf" })).expect("submittal_create");
        assert_eq!(submittal_delete(sub.id.clone()).unwrap(), 1, "existing submittal deletes one row");
        assert_eq!(submittal_delete(sub.id.clone()).unwrap(), 0, "already-deleted submittal deletes none");
    }

    #[test]
    fn deleting_a_missing_change_order_reports_zero() {
        let _path = boot("co");
        assert_eq!(
            co_delete("00000000-0000-4000-8000-000000000000".to_string()).unwrap(),
            0,
            "a nonexistent change order must not report a successful delete"
        );
    }

    /// The UI-only canonical deletes. These are called from the register pages
    /// (Email, Meeting minutes, Procurement, Coordination, Contacts) with no chat
    /// executor in front, so the rows-affected contract is the ONLY thing stopping
    /// a delete of an already-gone row from reading as a completed removal.
    #[test]
    fn every_ui_only_canonical_delete_reports_rows_affected() {
        let _path = boot("ui_only");

        // Email intelligence (v19) — the Email register's bulk delete.
        let em = email_intel_create(json!({ "projectId": "p1", "subject": "Próf" })).unwrap();
        assert_eq!(email_intel_delete(em.id.clone()).unwrap(), 1, "existing email deletes one row");
        assert_eq!(email_intel_delete(em.id.clone()).unwrap(), 0, "already-deleted email deletes none");

        // Meeting minutes (v21).
        let mm = meeting_minutes_create(json!({ "projectId": "p1", "title": "Fundur" })).unwrap();
        assert_eq!(meeting_minutes_delete(mm.id.clone()).unwrap(), 1);
        assert_eq!(meeting_minutes_delete(mm.id.clone()).unwrap(), 0);

        // Atlas memory (v20).
        let mem = atlas_memory_create(json!({ "title": "Minni" })).unwrap();
        assert_eq!(atlas_memory_delete(mem.id.clone()).unwrap(), 1);
        assert_eq!(atlas_memory_delete(mem.id.clone()).unwrap(), 0);

        // Procurement package + bidder (v22). The bidder is deleted before the
        // package so the FK does not cascade it away first.
        let pkg = procurement_package_create(
            json!({ "projectId": "p1", "packageNo": "P-1", "name": "Pakki" }),
        )
        .unwrap();
        let bid = procurement_bidder_create(
            json!({ "packageId": pkg.id, "projectId": "p1", "companyName": "Ehf" }),
        )
        .unwrap();
        assert_eq!(procurement_bidder_delete(bid.id.clone()).unwrap(), 1);
        assert_eq!(procurement_bidder_delete(bid.id.clone()).unwrap(), 0);
        assert_eq!(procurement_package_delete(pkg.id.clone()).unwrap(), 1);
        assert_eq!(procurement_package_delete(pkg.id.clone()).unwrap(), 0);

        // Coordination milestone + interface (v23).
        let gate = coordination_milestone_create(
            json!({ "projectId": "p1", "name": "Hlið", "sequence": 1 }),
        )
        .unwrap();
        let iface = coordination_interface_create(json!({ "projectId": "p1", "title": "Tenging" })).unwrap();
        assert_eq!(coordination_interface_delete(iface.id.clone()).unwrap(), 1);
        assert_eq!(coordination_interface_delete(iface.id.clone()).unwrap(), 0);
        assert_eq!(coordination_milestone_delete(gate.id.clone()).unwrap(), 1);
        assert_eq!(coordination_milestone_delete(gate.id.clone()).unwrap(), 0);

        // Contact (v17/v29).
        let c = contact_create(json!({ "name": "Próf" })).unwrap();
        assert_eq!(contact_delete(c.id.clone()).unwrap(), 1);
        assert_eq!(contact_delete(c.id.clone()).unwrap(), 0);
    }
}

#[cfg(test)]
mod rfi_numbering_tests {
    //! Application-owned, per-project, collision-safe RFI numbering (P2-4/D3).
    //!
    //! New RFIs used to be created with whatever number the model supplied —
    //! usually none, so a new row had no usable reference. `rfi_create` now
    //! assigns the next free per-project number when none is supplied, and
    //! `rfi_backfill_numbers` repairs historic blanks without renumbering a
    //! single existing value. Run serially (shared global connection):
    //!   cargo test rfi_numbering_tests -- --test-threads=1
    use super::*;
    use crate::database;
    use serde_json::json;

    fn boot(tag: &str) -> std::path::PathBuf {
        // A per-invocation nonce: pid alone collides with a stale temp file left
        // by a recycled pid, which surfaced as a one-off cross-run failure.
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let path_buf = std::env::temp_dir().join(format!(
            "gn_rfi_num_{}_{}_{}.db",
            tag,
            std::process::id(),
            nonce
        ));
        let _ = std::fs::remove_file(&path_buf);
        database::init_database(path_buf.to_str().unwrap()).expect("init db");
        {
            let guard = database::get_connection();
            let conn = guard.as_ref().unwrap();
            conn.execute(
                "INSERT OR IGNORE INTO projects (id, name, status, created_at, updated_at) VALUES ('p1','Menningarhús','active',0,0)",
                [],
            ).unwrap();
            conn.execute(
                "INSERT OR IGNORE INTO projects (id, name, status, created_at, updated_at) VALUES ('p2','Ölgerðin','active',0,0)",
                [],
            ).unwrap();
        }
        path_buf
    }

    #[test]
    fn new_rfis_get_application_owned_sequential_numbers() {
        let _path = boot("seq");
        let a = rfi_create(json!({ "projectId": "p1", "subject": "A" })).unwrap();
        let b = rfi_create(json!({ "projectId": "p1", "subject": "B" })).unwrap();
        assert_eq!(a.rfi_number, "RFI-001");
        assert_eq!(b.rfi_number, "RFI-002");
    }

    #[test]
    fn numbering_continues_from_the_highest_existing_and_never_renumbers() {
        let _path = boot("cont");
        let a = rfi_create(json!({ "projectId": "p1", "subject": "A" })).unwrap();
        // A real register number that was imported/entered out of band.
        database::execute(
            "UPDATE rfis SET rfi_number = 'RFI-007' WHERE id = ?1",
            &[&a.id],
        )
        .unwrap();

        let c = rfi_create(json!({ "projectId": "p1", "subject": "C" })).unwrap();
        assert_eq!(c.rfi_number, "RFI-008", "continues past the highest existing number");

        let list = rfi_list(Some("p1".to_string())).unwrap();
        assert!(list.iter().any(|r| r.rfi_number == "RFI-007"), "the existing number is untouched");
    }

    #[test]
    fn a_supplied_number_is_preserved() {
        let _path = boot("supplied");
        let r = rfi_create(json!({ "projectId": "p1", "rfiNo": "RFI-XYZ", "subject": "X" })).unwrap();
        assert_eq!(r.rfi_number, "RFI-XYZ");
    }

    #[test]
    fn projects_number_independently() {
        let _path = boot("proj");
        let a = rfi_create(json!({ "projectId": "p1", "subject": "A" })).unwrap();
        let b = rfi_create(json!({ "projectId": "p2", "subject": "B" })).unwrap();
        assert_eq!(a.rfi_number, "RFI-001");
        assert_eq!(b.rfi_number, "RFI-001");
    }

    #[test]
    fn backfill_previews_then_applies_without_renumbering() {
        let _path = boot("backfill");
        let a = rfi_create(json!({ "projectId": "p1", "subject": "A" })).unwrap();
        let b = rfi_create(json!({ "projectId": "p1", "subject": "B" })).unwrap();
        let c = rfi_create(json!({ "projectId": "p1", "subject": "C" })).unwrap();
        // One real number, two historic blanks.
        database::execute("UPDATE rfis SET rfi_number = 'RFI-005' WHERE id = ?1", &[&a.id]).unwrap();
        database::execute("UPDATE rfis SET rfi_number = '' WHERE id = ?1", &[&b.id]).unwrap();
        database::execute("UPDATE rfis SET rfi_number = '' WHERE id = ?1", &[&c.id]).unwrap();

        let preview = rfi_backfill_numbers("p1".to_string(), false).unwrap();
        assert_eq!(preview.len(), 2, "two blanks to number");
        assert_eq!(
            rfi_get(b.id.clone()).unwrap().unwrap().rfi_number,
            "",
            "preview writes nothing"
        );

        let applied = rfi_backfill_numbers("p1".to_string(), true).unwrap();
        assert_eq!(applied.len(), 2);
        // The two blanks are numbered in (created_at, id) order. The three creates
        // above can share a millisecond, so the tie-break is the row id and the
        // assignment of 006 vs 007 to b vs c is not fixed — assert the deterministic
        // INVARIANT: the set continues from the existing maximum, one each, and an
        // existing number is never touched.
        let numbers: std::collections::BTreeSet<String> = [b.id.clone(), c.id.clone()]
            .iter()
            .map(|id| rfi_get(id.clone()).unwrap().unwrap().rfi_number)
            .collect();
        let expected: std::collections::BTreeSet<String> =
            ["RFI-006".to_string(), "RFI-007".to_string()].into_iter().collect();
        assert_eq!(numbers, expected, "blanks continue from the existing maximum");
        assert!(numbers.iter().all(|n| n != "RFI-005"));
        assert_eq!(
            rfi_get(a.id.clone()).unwrap().unwrap().rfi_number,
            "RFI-005",
            "an existing number is never renumbered"
        );

        assert_eq!(
            rfi_backfill_numbers("p1".to_string(), true).unwrap().len(),
            0,
            "idempotent: nothing left to number"
        );
    }
}

#[cfg(test)]
mod contact_extraction_tests {
    use super::*;
    use crate::database;

    /// Replays the actual bug: extraction used to select only the name column
    /// and hardcode `projects='[]'` on every insert, so a contact pulled from
    /// an RFI's `sent_to` field was never linked to the project that RFI
    /// belonged to. Also proves the fix self-heals contacts that were already
    /// orphaned by the old code, and that re-running it is idempotent.
    #[test]
    fn extraction_links_new_and_backfills_orphaned_contacts() {
        let path_buf = std::env::temp_dir().join(format!("gn_contact_extract_{}.db", std::process::id()));
        let path = path_buf.to_str().unwrap();
        let _ = std::fs::remove_file(path);
        database::init_database(path).expect("init db");

        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();

        conn.execute(
            "INSERT OR IGNORE INTO projects (id, name, status, created_at, updated_at) VALUES ('proj-1','Menningarhúsið','active',0,0)",
            [],
        ).unwrap();

        // A contact already extracted by the pre-fix code: orphaned, projects='[]'.
        conn.execute(
            "INSERT INTO project_contacts (id,name,company,email,phone,role,notes,projects,source,is_internal,created_at,updated_at)
             VALUES ('c-orphan','Jón Sigurðsson','','','','','','[]','rfi',0,0,0)",
            [],
        ).unwrap();

        // An RFI on that project naming both the pre-existing orphan and a brand-new person.
        conn.execute(
            "INSERT INTO rfis (id, project_id, subject, sent_to, raised_by, status, priority, created_at, updated_at)
             VALUES ('rfi-1','proj-1','Steypustyrkur','Jón Sigurðsson, Ný Manneskja','','draft','medium',0,0)",
            [],
        ).unwrap();

        let inserted = extract_and_link_contacts_impl(conn).expect("extraction succeeds");
        assert_eq!(inserted, 1, "only the genuinely new name is inserted");

        let orphan_projects: String = conn.query_row(
            "SELECT projects FROM project_contacts WHERE id='c-orphan'",
            [],
            |r| r.get(0),
        ).unwrap();
        assert_eq!(orphan_projects, "[\"proj-1\"]", "the orphaned contact is backfilled to the RFI's project");

        let new_contact_projects: String = conn.query_row(
            "SELECT projects FROM project_contacts WHERE name='Ný Manneskja'",
            [],
            |r| r.get(0),
        ).unwrap();
        assert_eq!(new_contact_projects, "[\"proj-1\"]", "a newly extracted contact is linked on creation, not left at '[]'");

        // Re-running must not duplicate the contact or the project link.
        let inserted_again = extract_and_link_contacts_impl(conn).expect("second run succeeds");
        assert_eq!(inserted_again, 0, "re-extraction inserts nothing new");
        let count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM project_contacts WHERE name='Ný Manneskja'",
            [],
            |r| r.get(0),
        ).unwrap();
        assert_eq!(count, 1, "no duplicate contact row");
        let orphan_projects_again: String = conn.query_row(
            "SELECT projects FROM project_contacts WHERE id='c-orphan'",
            [],
            |r| r.get(0),
        ).unwrap();
        assert_eq!(orphan_projects_again, "[\"proj-1\"]", "re-running does not duplicate the project id in the array");

        drop(guard);
        let _ = std::fs::remove_file(path);
    }
}

// ============================================================================
// RFI (Request for Information) COMMANDS
// ============================================================================

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct Rfi {
    pub id: String,
    #[serde(rename = "projectId")]
    pub project_id: Option<String>,
    #[serde(rename = "rfiNo")]
    pub rfi_number: String,
    pub subject: String,
    pub question: String,       // stored in DB as `description`
    pub response: String,       // stored in DB as `answer`
    #[serde(rename = "specRef")]
    pub spec_ref: String,
    pub category: String,
    pub status: String,
    pub priority: String,
    #[serde(rename = "raisedBy")]
    pub raised_by: String,
    #[serde(rename = "sentTo")]
    pub sent_to: String,
    #[serde(rename = "assignedTo")]
    pub assigned_to: Option<String>,
    #[serde(rename = "dateRaised")]
    pub date_raised: Option<i64>,
    #[serde(rename = "responseDue")]
    pub due_date: Option<i64>,
    #[serde(rename = "answeredAt")]
    pub answered_at: Option<i64>,
    #[serde(rename = "costImpact")]
    pub cost_impact: bool,
    #[serde(rename = "costNote")]
    pub cost_note: String,
    pub tags: Vec<String>,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}

fn map_rfi_row(row: &rusqlite::Row) -> rusqlite::Result<Rfi> {
    Ok(Rfi {
        id: row.get("id")?,
        project_id: row.get("project_id")?,
        rfi_number: row.get::<_, String>("rfi_number").unwrap_or_default(),
        subject: row.get("subject")?,
        question: row.get::<_, String>("description").unwrap_or_default(),
        response: row.get::<_, String>("answer").unwrap_or_default(),
        spec_ref: row.get::<_, String>("spec_ref").unwrap_or_default(),
        category: row.get::<_, String>("category").unwrap_or_else(|_| "other".to_string()),
        status: row.get::<_, String>("status").unwrap_or_else(|_| "draft".to_string()),
        priority: row.get::<_, String>("priority").unwrap_or_else(|_| "medium".to_string()),
        raised_by: row.get::<_, String>("raised_by")
            .or_else(|_| row.get::<_, String>("requested_by"))
            .unwrap_or_default(),
        sent_to: row.get::<_, String>("sent_to").unwrap_or_default(),
        assigned_to: row.get::<_, Option<String>>("assigned_to").unwrap_or(None),
        date_raised: row.get::<_, Option<i64>>("date_raised").unwrap_or(None),
        due_date: row.get::<_, Option<i64>>("due_date").unwrap_or(None),
        answered_at: row.get::<_, Option<i64>>("answered_at").unwrap_or(None),
        cost_impact: row.get::<_, i64>("cost_impact").unwrap_or(0) != 0,
        cost_note: row.get::<_, String>("cost_note").unwrap_or_default(),
        tags: serde_json::from_str(
            &row.get::<_, String>("tags").unwrap_or_else(|_| "[]".to_string())
        ).unwrap_or_default(),
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

/// The next application-owned per-project RFI number ("RFI-001", "RFI-002", …).
///
/// Numbering is the APPLICATION's, never the model's: a new RFI with no number
/// supplied gets the next free one for its project, so a new row can never be
/// created without a usable reference. Existing numbers are read, never
/// renumbered — the highest trailing integer wins, so a project holding
/// "RFI-004" and "RFI-007" continues at "RFI-008". Reads and the insert that
/// follows share one connection guard (the app's single global mutex), so the
/// computation cannot race another create.
fn next_rfi_number(conn: &rusqlite::Connection, project_id: &str) -> Result<String, String> {
    Ok(format!("RFI-{:03}", max_rfi_number(conn, project_id)? + 1))
}

/// The highest trailing integer among a project's existing RFI numbers (0 when
/// none). "RFI-004" and "4" both count; a number with no trailing digits
/// ("A-1a") contributes nothing rather than guessing.
fn max_rfi_number(conn: &rusqlite::Connection, project_id: &str) -> Result<i64, String> {
    let mut stmt = conn
        .prepare(
            "SELECT rfi_number FROM rfis WHERE project_id = ?1 AND rfi_number IS NOT NULL AND rfi_number <> ''",
        )
        .map_err(|e| e.to_string())?;
    let mut max = 0i64;
    let rows = stmt
        .query_map([project_id], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?;
    for row in rows {
        let s = row.map_err(|e| e.to_string())?;
        let digits: String = s.chars().rev().take_while(|c| c.is_ascii_digit()).collect();
        if !digits.is_empty() {
            let n: i64 = digits.chars().rev().collect::<String>().parse().unwrap_or(0);
            if n > max {
                max = n;
            }
        }
    }
    Ok(max)
}

#[command]
pub fn rfi_create(data: serde_json::Value) -> Result<Rfi, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let id = Uuid::new_v4().to_string();

    // A response typed at creation is the ordinary case when an answered RFI is
    // being recorded (or imported from CSV): the form offers the field, the
    // spreadsheet has the column, and this command used to hardcode an empty
    // answer — the text disappeared while the write reported success. The
    // timestamp is stamped under the same rule `rfi_update` uses.
    let response = data.get("response").and_then(|v| v.as_str()).unwrap_or("").to_string();

    let mut rfi = Rfi {
        id: id.clone(),
        project_id: data.get("projectId").and_then(|v| v.as_str()).map(|s| s.to_string()),
        rfi_number: data.get("rfiNo").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        subject: data.get("subject").and_then(|v| v.as_str()).unwrap_or("Untitled RFI").to_string(),
        question: data.get("question").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        response: response.clone(),
        spec_ref: data.get("specRef").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        category: data.get("category").and_then(|v| v.as_str()).unwrap_or("other").to_string(),
        status: data.get("status").and_then(|v| v.as_str()).unwrap_or("draft").to_string(),
        priority: data.get("priority").and_then(|v| v.as_str()).unwrap_or("medium").to_string(),
        raised_by: data.get("raisedBy").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        sent_to: data.get("sentTo").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        assigned_to: data.get("assignedTo").and_then(|v| v.as_str()).map(|s| s.to_string()),
        date_raised: data.get("dateRaised").and_then(|v| v.as_i64()),
        due_date: data.get("responseDue").and_then(|v| v.as_i64()),
        answered_at: if response.trim().is_empty() { None } else { Some(now) },
        cost_impact: data.get("costImpact").and_then(|v| v.as_bool()).unwrap_or(false),
        cost_note: data.get("costNote").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        tags: vec![],
        created_at: now,
        updated_at: now,
    };

    let cost_impact_int: i64 = if rfi.cost_impact { 1 } else { 0 };

    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    // Application-owned numbering: a blank number is filled with the next free
    // per-project number. A supplied number (a CSV import, a real register
    // reference) is preserved verbatim.
    if rfi.rfi_number.trim().is_empty() {
        if let Some(pid) = rfi.project_id.as_deref().map(str::trim).filter(|p| !p.is_empty()) {
            rfi.rfi_number = next_rfi_number(conn, pid)?;
        }
    }

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO rfis (id, project_id, rfi_number, subject, description, spec_ref, category, status, priority, raised_by, sent_to, assigned_to, date_raised, due_date, answered_at, answer, cost_impact, cost_note, tags, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21)",
        rusqlite::params![
            rfi.id,
            rfi.project_id,
            rfi.rfi_number,
            rfi.subject,
            rfi.question,
            rfi.spec_ref,
            rfi.category,
            rfi.status,
            rfi.priority,
            rfi.raised_by,
            rfi.sent_to,
            rfi.assigned_to,
            rfi.date_raised,
            rfi.due_date,
            rfi.answered_at,
            response,
            cost_impact_int,
            rfi.cost_note,
            "[]",
            rfi.created_at,
            rfi.updated_at,
        ],
    ).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;

    Ok(rfi)
}

#[command]
pub fn rfi_list(project_id: Option<String>) -> Result<Vec<Rfi>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let sql = match &project_id {
        Some(_) => "SELECT * FROM rfis WHERE project_id = ?1 ORDER BY updated_at DESC",
        None => "SELECT * FROM rfis ORDER BY updated_at DESC",
    };

    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;

    let rows = if let Some(pid) = project_id {
        stmt.query_map([pid], map_rfi_row)
    } else {
        stmt.query_map([], map_rfi_row)
    }
    .map_err(|e| e.to_string())?;

    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[command]
pub fn get_rfi_list(project_id: Option<String>) -> Result<Vec<Rfi>, String> {
    rfi_list(project_id)
}

#[command]
pub fn rfi_get(id: String) -> Result<Option<Rfi>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut stmt = conn
        .prepare("SELECT * FROM rfis WHERE id = ?1")
        .map_err(|e| e.to_string())?;

    let result = stmt.query_row([&id], map_rfi_row);

    match result {
        Ok(rfi) => Ok(Some(rfi)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[command]
pub fn rfi_update(id: String, data: serde_json::Value) -> Result<Rfi, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let current = rfi_get(id.clone())?.ok_or("RFI not found")?;

    let response = data.get("response").and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or(current.response.clone());

    let answered_at = if !response.is_empty() && current.response.is_empty() {
        Some(now)
    } else {
        current.answered_at
    };

    let cost_impact = data.get("costImpact").and_then(|v| v.as_bool())
        .unwrap_or(current.cost_impact);
    let cost_impact_int: i64 = if cost_impact { 1 } else { 0 };

    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let rows_affected = conn.execute(
        "UPDATE rfis SET rfi_number=?1, subject=?2, description=?3, spec_ref=?4, category=?5, status=?6, priority=?7, raised_by=?8, sent_to=?9, assigned_to=?10, date_raised=?11, due_date=?12, answered_at=?13, answer=?14, cost_impact=?15, cost_note=?16, updated_at=?17 WHERE id=?18",
        rusqlite::params![
            data.get("rfiNo").and_then(|v| v.as_str()).unwrap_or(&current.rfi_number),
            data.get("subject").and_then(|v| v.as_str()).unwrap_or(&current.subject),
            data.get("question").and_then(|v| v.as_str()).unwrap_or(&current.question),
            data.get("specRef").and_then(|v| v.as_str()).unwrap_or(&current.spec_ref),
            data.get("category").and_then(|v| v.as_str()).unwrap_or(&current.category),
            data.get("status").and_then(|v| v.as_str()).unwrap_or(&current.status),
            data.get("priority").and_then(|v| v.as_str()).unwrap_or(&current.priority),
            data.get("raisedBy").and_then(|v| v.as_str()).unwrap_or(&current.raised_by),
            data.get("sentTo").and_then(|v| v.as_str()).unwrap_or(&current.sent_to),
            data.get("assignedTo").and_then(|v| v.as_str()).map(|s| s.to_string()).or(current.assigned_to),
            // Same three-state rule as task dates (`update_date_field`): absent
            // keeps, explicit null/empty clears, a number or ISO date sets. The
            // old `.or(current)` meant emptying the response-date picker in the
            // RFI form silently kept the old deadline.
            super::entities::update_date_field(&data, "dateRaised", current.date_raised, false)?,
            super::entities::update_date_field(&data, "responseDue", current.due_date, true)?,
            answered_at,
            response,
            cost_impact_int,
            data.get("costNote").and_then(|v| v.as_str()).unwrap_or(&current.cost_note),
            now,
            id
        ]
    ).map_err(|e| e.to_string())?;

    if rows_affected == 0 {
        return Err("RFI update failed: no rows affected".to_string());
    }

    drop(guard); // release mutex before re-acquiring in rfi_get
    rfi_get(id)?.ok_or("RFI not found after update".to_string())
}

#[command]
pub fn rfi_delete(id: String) -> Result<usize, String> {
    // Rows affected, never an unconditional Ok(()): `delete_rfi` with an id
    // that does not exist used to return success and the chat rendered
    // "Successfully deleted RFI (ID: …)". 0 rows affected != success.
    database::execute("DELETE FROM rfis WHERE id = ?1", &[&id]).map_err(|e| e.to_string())
}

/// Preview or apply application-owned numbers to a project's UNNUMBERED RFIs.
///
/// New RFIs are numbered at creation (`rfi_create`); this is the explicit,
/// idempotent repair for rows that were created before that, or imported blank.
/// Blanks are numbered in deterministic order (created_at, then id), continuing
/// from the project's highest existing number. A non-blank number is NEVER
/// renumbered. `apply = false` returns the proposed changes and writes nothing.
///
/// Returns `[{ id, subject, rfiNo }]` — the proposed/applied number per row.
#[command]
pub fn rfi_backfill_numbers(
    project_id: String,
    apply: bool,
) -> Result<Vec<serde_json::Value>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let blanks: Vec<(String, String)> = {
        let mut stmt = conn
            .prepare(
                "SELECT id, subject FROM rfis WHERE project_id = ?1 AND (rfi_number IS NULL OR rfi_number = '') ORDER BY created_at, id",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([&project_id], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })
            .map_err(|e| e.to_string())?;
        let collected = rows
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        collected
    };

    let mut next = max_rfi_number(conn, &project_id)? + 1;
    let now = chrono::Utc::now().timestamp_millis();
    let mut changes: Vec<serde_json::Value> = Vec::new();

    if apply {
        let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
        for (id, subject) in blanks {
            let number = format!("RFI-{:03}", next);
            tx.execute(
                "UPDATE rfis SET rfi_number = ?1, updated_at = ?2 WHERE id = ?3",
                rusqlite::params![number, now, id],
            )
            .map_err(|e| e.to_string())?;
            changes.push(serde_json::json!({ "id": id, "subject": subject, "rfiNo": number }));
            next += 1;
        }
        tx.commit().map_err(|e| e.to_string())?;
    } else {
        for (id, subject) in blanks {
            let number = format!("RFI-{:03}", next);
            changes.push(serde_json::json!({ "id": id, "subject": subject, "rfiNo": number }));
            next += 1;
        }
    }

    Ok(changes)
}


// ============================================================================
// CHANGE ORDER COMMANDS
// ============================================================================

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct ChangeOrder {
    pub id: String,
    #[serde(rename = "projectId")]
    pub project_id: Option<String>,
    #[serde(rename = "coNumber")]
    pub co_number: String,
    pub title: String,
    pub description: String,
    #[serde(rename = "coType")]
    pub co_type: String,
    pub status: String,
    #[serde(rename = "raisedBy")]
    pub raised_by: String,
    #[serde(rename = "submittedTo")]
    pub submitted_to: String,
    #[serde(rename = "dateRaised")]
    pub date_raised: Option<i64>,
    #[serde(rename = "dateRequired")]
    pub date_required: Option<i64>,
    #[serde(rename = "dateApproved")]
    pub date_approved: Option<i64>,
    #[serde(rename = "costImpact")]
    pub cost_impact: f64,
    #[serde(rename = "scheduleImpactDays")]
    pub schedule_impact_days: i64,
    #[serde(rename = "contractRef")]
    pub contract_ref: String,
    #[serde(rename = "linkedRfiId")]
    pub linked_rfi_id: String,
    #[serde(rename = "linkedTransmittalId")]
    pub linked_transmittal_id: String,
    pub notes: String,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}

fn map_co_row(row: &rusqlite::Row) -> rusqlite::Result<ChangeOrder> {
    Ok(ChangeOrder {
        id: row.get("id")?,
        project_id: row.get("project_id").ok(),
        co_number: row.get::<_, String>("co_number").unwrap_or_default(),
        title: row.get::<_, String>("title").unwrap_or_default(),
        description: row.get::<_, String>("description").unwrap_or_default(),
        co_type: row.get::<_, String>("co_type").unwrap_or_else(|_| "addition".to_string()),
        status: row.get::<_, String>("status").unwrap_or_else(|_| "draft".to_string()),
        raised_by: row.get::<_, String>("raised_by").unwrap_or_default(),
        submitted_to: row.get::<_, String>("submitted_to").unwrap_or_default(),
        date_raised: row.get("date_raised").ok(),
        date_required: row.get("date_required").ok(),
        date_approved: row.get("date_approved").ok(),
        cost_impact: row.get::<_, f64>("cost_impact").unwrap_or(0.0),
        schedule_impact_days: row.get::<_, i64>("schedule_impact_days").unwrap_or(0),
        contract_ref: row.get::<_, String>("contract_ref").unwrap_or_default(),
        linked_rfi_id: row.get::<_, String>("linked_rfi_id").unwrap_or_default(),
        linked_transmittal_id: row.get::<_, String>("linked_transmittal_id").unwrap_or_default(),
        notes: row.get::<_, String>("notes").unwrap_or_default(),
        created_at: row.get::<_, i64>("created_at").unwrap_or(0),
        updated_at: row.get::<_, i64>("updated_at").unwrap_or(0),
    })
}


// ============================================================================
// TRANSMITTAL COMMANDS (schema v18 — proper table, migrated from notes)
// ============================================================================

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct Transmittal {
    pub id: String,
    #[serde(rename = "projectId")]
    pub project_id: Option<String>,
    pub title: String,
    #[serde(rename = "refNo")]
    pub ref_no: String,
    pub revision: String,
    #[serde(rename = "type")]
    pub transmittal_type: String,
    #[serde(rename = "sentTo")]
    pub sent_to: String,
    #[serde(rename = "sentDate")]
    pub sent_date: Option<i64>,
    pub status: String,
    pub description: String,
    pub drawings: String, // JSON array string
    #[serde(rename = "linkedRfiId")]
    pub linked_rfi_id: Option<String>,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}

fn row_to_transmittal(row: &rusqlite::Row) -> rusqlite::Result<Transmittal> {
    Ok(Transmittal {
        id: row.get("id")?,
        project_id: row.get("project_id")?,
        title: row.get("title")?,
        ref_no: row.get::<_, String>("ref_no").unwrap_or_default(),
        revision: row.get::<_, String>("revision").unwrap_or_else(|_| "Rev A".to_string()),
        transmittal_type: row.get::<_, String>("type").unwrap_or_else(|_| "other".to_string()),
        sent_to: row.get::<_, String>("sent_to").unwrap_or_default(),
        sent_date: row.get("sent_date")?,
        status: row.get::<_, String>("status").unwrap_or_else(|_| "draft".to_string()),
        description: row.get::<_, String>("description").unwrap_or_default(),
        drawings: row.get::<_, String>("drawings").unwrap_or_else(|_| "[]".to_string()),
        linked_rfi_id: row.get("linked_rfi_id")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

#[command]
pub fn transmittal_create(data: serde_json::Value) -> Result<Transmittal, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let now = chrono::Utc::now().timestamp_millis();
    let id = uuid::Uuid::new_v4().to_string();

    let title = data.get("title").and_then(|v| v.as_str()).unwrap_or("Untitled").to_string();
    let project_id = data.get("projectId").or_else(|| data.get("project_id")).and_then(|v| v.as_str()).map(|s| s.to_string());
    let ref_no = data.get("refNo").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let revision = data.get("revision").and_then(|v| v.as_str()).unwrap_or("Rev A").to_string();
    let tx_type = data.get("type").or_else(|| data.get("transmittalType")).and_then(|v| v.as_str()).unwrap_or("other").to_string();
    let sent_to = data.get("sentTo").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let sent_date = data.get("sentDate").and_then(|v| v.as_i64());
    let status = data.get("status").and_then(|v| v.as_str()).unwrap_or("draft").to_string();
    let description = data.get("description").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let drawings = data.get("drawings").map(|v| v.to_string()).unwrap_or_else(|| "[]".to_string());
    let linked_rfi_id = data.get("linkedRfiId").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(|s| s.to_string());

    conn.execute(
        "INSERT INTO transmittals (id,project_id,title,ref_no,revision,type,sent_to,sent_date,status,description,drawings,linked_rfi_id,created_at,updated_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?13)",
        rusqlite::params![id, project_id, title, ref_no, revision, tx_type, sent_to, sent_date, status, description, drawings, linked_rfi_id, now],
    ).map_err(|e| e.to_string())?;

    conn.query_row(
        "SELECT id,project_id,title,ref_no,revision,type,sent_to,sent_date,status,description,drawings,linked_rfi_id,created_at,updated_at FROM transmittals WHERE id=?1",
        rusqlite::params![id],
        row_to_transmittal,
    ).map_err(|e| e.to_string())
}

#[command]
pub fn transmittal_list(project_id: Option<String>) -> Result<Vec<Transmittal>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let sql = if project_id.is_some() {
        "SELECT id,project_id,title,ref_no,revision,type,sent_to,sent_date,status,description,drawings,linked_rfi_id,created_at,updated_at FROM transmittals WHERE project_id=?1 ORDER BY created_at DESC"
    } else {
        "SELECT id,project_id,title,ref_no,revision,type,sent_to,sent_date,status,description,drawings,linked_rfi_id,created_at,updated_at FROM transmittals ORDER BY created_at DESC"
    };
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let rows = if let Some(pid) = project_id {
        stmt.query_map(rusqlite::params![pid], row_to_transmittal)
    } else {
        stmt.query_map([], row_to_transmittal)
    }.map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[command]
pub fn transmittal_get(id: String) -> Result<Transmittal, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    conn.query_row(
        "SELECT id,project_id,title,ref_no,revision,type,sent_to,sent_date,status,description,drawings,linked_rfi_id,created_at,updated_at FROM transmittals WHERE id=?1",
        rusqlite::params![id],
        row_to_transmittal,
    ).map_err(|e| e.to_string())
}

#[command]
pub fn transmittal_update(id: String, data: serde_json::Value) -> Result<Transmittal, String> {
    let current = transmittal_get(id.clone())?;
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let now = chrono::Utc::now().timestamp_millis();

    let title = data.get("title").and_then(|v| v.as_str()).unwrap_or(&current.title).to_string();
    let ref_no = data.get("refNo").and_then(|v| v.as_str()).unwrap_or(&current.ref_no).to_string();
    let revision = data.get("revision").and_then(|v| v.as_str()).unwrap_or(&current.revision).to_string();
    let tx_type = data.get("type").and_then(|v| v.as_str()).unwrap_or(&current.transmittal_type).to_string();
    let sent_to = data.get("sentTo").and_then(|v| v.as_str()).unwrap_or(&current.sent_to).to_string();
    let sent_date = if data.get("sentDate").is_some() { data.get("sentDate").and_then(|v| v.as_i64()) } else { current.sent_date };
    let status = data.get("status").and_then(|v| v.as_str()).unwrap_or(&current.status).to_string();
    let description = data.get("description").and_then(|v| v.as_str()).unwrap_or(&current.description).to_string();
    let drawings = data.get("drawings").map(|v| v.to_string()).unwrap_or(current.drawings.clone());
    let linked_rfi_id = if data.get("linkedRfiId").is_some() {
        data.get("linkedRfiId").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(|s| s.to_string())
    } else { current.linked_rfi_id };

    conn.execute(
        "UPDATE transmittals SET title=?2,ref_no=?3,revision=?4,type=?5,sent_to=?6,sent_date=?7,status=?8,description=?9,drawings=?10,linked_rfi_id=?11,updated_at=?12 WHERE id=?1",
        rusqlite::params![id, title, ref_no, revision, tx_type, sent_to, sent_date, status, description, drawings, linked_rfi_id, now],
    ).map_err(|e| e.to_string())?;

    conn.query_row(
        "SELECT id,project_id,title,ref_no,revision,type,sent_to,sent_date,status,description,drawings,linked_rfi_id,created_at,updated_at FROM transmittals WHERE id=?1",
        rusqlite::params![id],
        row_to_transmittal,
    ).map_err(|e| e.to_string())
}

#[command]
pub fn transmittal_delete(id: String) -> Result<usize, String> {
    // Rows affected — see entities.rs::task_delete's comment; same
    // Undo-correctness fix.
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    conn.execute("DELETE FROM transmittals WHERE id=?1", rusqlite::params![id])
        .map_err(|e| e.to_string())
}

#[command]
pub fn co_list(project_id: Option<String>) -> Result<Vec<ChangeOrder>, String> {
    let conn = database::get_connection();
    let conn = conn.as_ref().ok_or("DB not initialized")?;
    let sql = if project_id.is_some() {
        "SELECT * FROM change_orders WHERE project_id = ?1 ORDER BY created_at DESC"
    } else {
        "SELECT * FROM change_orders ORDER BY created_at DESC"
    };
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let rows = if let Some(pid) = project_id {
        stmt.query_map([pid], map_co_row)
    } else {
        stmt.query_map([], map_co_row)
    }.map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>().map_err(|e| e.to_string())
}

#[command]
pub fn co_get(id: String) -> Result<ChangeOrder, String> {
    let conn = database::get_connection();
    let conn = conn.as_ref().ok_or("DB not initialized")?;
    let mut stmt = conn.prepare("SELECT * FROM change_orders WHERE id = ?1").map_err(|e| e.to_string())?;
    stmt.query_row([&id], map_co_row).map_err(|e| e.to_string())
}

#[derive(Debug, Deserialize)]
pub struct ChangeOrderCreate {
    #[serde(rename = "projectId")]
    pub project_id: Option<String>,
    #[serde(rename = "coNumber")]
    pub co_number: Option<String>,
    pub title: String,
    pub description: Option<String>,
    #[serde(rename = "coType")]
    pub co_type: Option<String>,
    pub status: Option<String>,
    #[serde(rename = "raisedBy")]
    pub raised_by: Option<String>,
    #[serde(rename = "submittedTo")]
    pub submitted_to: Option<String>,
    #[serde(rename = "dateRaised")]
    pub date_raised: Option<i64>,
    #[serde(rename = "dateRequired")]
    pub date_required: Option<i64>,
    #[serde(rename = "costImpact")]
    pub cost_impact: Option<f64>,
    #[serde(rename = "scheduleImpactDays")]
    pub schedule_impact_days: Option<i64>,
    #[serde(rename = "contractRef")]
    pub contract_ref: Option<String>,
    #[serde(rename = "linkedRfiId")]
    pub linked_rfi_id: Option<String>,
    #[serde(rename = "linkedTransmittalId")]
    pub linked_transmittal_id: Option<String>,
    pub notes: Option<String>,
}

#[command]
pub fn co_create(data: ChangeOrderCreate) -> Result<ChangeOrder, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let id = Uuid::new_v4().to_string();
    database::execute(
        "INSERT INTO change_orders (id, project_id, co_number, title, description, co_type, status, raised_by, submitted_to, date_raised, date_required, cost_impact, schedule_impact_days, contract_ref, linked_rfi_id, linked_transmittal_id, notes, created_at, updated_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19)",
        &[
            &id, &data.project_id, &data.co_number.unwrap_or_default(),
            &data.title, &data.description.unwrap_or_default(),
            &data.co_type.unwrap_or_else(|| "addition".to_string()),
            &data.status.unwrap_or_else(|| "draft".to_string()),
            &data.raised_by.unwrap_or_default(), &data.submitted_to.unwrap_or_default(),
            &data.date_raised, &data.date_required,
            &data.cost_impact.unwrap_or(0.0), &data.schedule_impact_days.unwrap_or(0),
            &data.contract_ref.unwrap_or_default(),
            &data.linked_rfi_id.unwrap_or_default(),
            &data.linked_transmittal_id.unwrap_or_default(),
            &data.notes.unwrap_or_default(), &now, &now,
        ],
    ).map_err(|e| e.to_string())?;
    co_get(id)
}

#[derive(Debug, Deserialize)]
pub struct ChangeOrderUpdate {
    #[serde(rename = "coNumber")]
    pub co_number: Option<String>,
    pub title: Option<String>,
    pub description: Option<String>,
    #[serde(rename = "coType")]
    pub co_type: Option<String>,
    pub status: Option<String>,
    #[serde(rename = "raisedBy")]
    pub raised_by: Option<String>,
    #[serde(rename = "submittedTo")]
    pub submitted_to: Option<String>,
    #[serde(rename = "dateRaised")]
    pub date_raised: Option<i64>,
    #[serde(rename = "dateRequired")]
    pub date_required: Option<i64>,
    #[serde(rename = "dateApproved")]
    pub date_approved: Option<i64>,
    #[serde(rename = "costImpact")]
    pub cost_impact: Option<f64>,
    #[serde(rename = "scheduleImpactDays")]
    pub schedule_impact_days: Option<i64>,
    #[serde(rename = "contractRef")]
    pub contract_ref: Option<String>,
    #[serde(rename = "linkedRfiId")]
    pub linked_rfi_id: Option<String>,
    #[serde(rename = "linkedTransmittalId")]
    pub linked_transmittal_id: Option<String>,
    pub notes: Option<String>,
}

#[command]
pub fn co_update(id: String, data: ChangeOrderUpdate) -> Result<ChangeOrder, String> {
    let now = chrono::Utc::now().timestamp_millis();
    // Fetch current record first (guard released when this block ends)
    let current = co_get(id.clone())?;
    let co_number = data.co_number.unwrap_or(current.co_number);
    let title = data.title.unwrap_or(current.title);
    let description = data.description.unwrap_or(current.description);
    let co_type = data.co_type.unwrap_or(current.co_type);
    let status = data.status.unwrap_or(current.status);
    let raised_by = data.raised_by.unwrap_or(current.raised_by);
    let submitted_to = data.submitted_to.unwrap_or(current.submitted_to);
    let date_raised = data.date_raised.or(current.date_raised);
    let date_required = data.date_required.or(current.date_required);
    let date_approved = data.date_approved.or(current.date_approved);
    let cost_impact = data.cost_impact.unwrap_or(current.cost_impact);
    let schedule_impact_days = data.schedule_impact_days.unwrap_or(current.schedule_impact_days);
    let contract_ref = data.contract_ref.unwrap_or(current.contract_ref);
    let linked_rfi_id = data.linked_rfi_id.unwrap_or(current.linked_rfi_id);
    let linked_transmittal_id = data.linked_transmittal_id.unwrap_or(current.linked_transmittal_id);
    let notes = data.notes.unwrap_or(current.notes);
    // Acquire a fresh connection for the UPDATE (no lock held at this point)
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("DB not initialized")?;
    conn.execute(
        "UPDATE change_orders SET co_number=?1,title=?2,description=?3,co_type=?4,status=?5,raised_by=?6,submitted_to=?7,date_raised=?8,date_required=?9,date_approved=?10,cost_impact=?11,schedule_impact_days=?12,contract_ref=?13,linked_rfi_id=?14,linked_transmittal_id=?15,notes=?16,updated_at=?17 WHERE id=?18",
        rusqlite::params![co_number,title,description,co_type,status,raised_by,submitted_to,date_raised,date_required,date_approved,cost_impact,schedule_impact_days,contract_ref,linked_rfi_id,linked_transmittal_id,notes,now,id],
    ).map_err(|e| e.to_string())?;
    // Read the updated record using same connection (guard still held)
    let mut stmt = conn.prepare("SELECT * FROM change_orders WHERE id = ?1").map_err(|e| e.to_string())?;
    stmt.query_row([&id], map_co_row).map_err(|e| e.to_string())
}

#[command]
pub fn co_delete(id: String) -> Result<usize, String> {
    // Rows affected (see rfi_delete): 0 rows affected != success.
    database::execute("DELETE FROM change_orders WHERE id = ?1", &[&id]).map_err(|e| e.to_string())
}

// ============================================================================
// EMAIL INTELLIGENCE COMMANDS (schema v19 — proper table, migrated from notes)
// ============================================================================

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct EmailIntel {
    pub id: String,
    #[serde(rename = "projectId")]
    pub project_id: Option<String>,
    #[serde(rename = "senderName")]
    pub sender_name: String,
    #[serde(rename = "senderEmail")]
    pub sender_email: String,
    #[serde(rename = "senderCompany")]
    pub sender_company: String,
    pub subject: String,
    #[serde(rename = "emailDate")]
    pub email_date: Option<i64>,
    #[serde(rename = "rawText")]
    pub raw_text: String,
    pub summary: String,
    pub urgency: String,
    pub status: String,
    /// Parsed array of suggested actions (stored as JSON TEXT in the DB).
    #[serde(rename = "suggestedActions")]
    pub suggested_actions: Vec<serde_json::Value>,
    /// Parsed array of linked items (stored as JSON TEXT in the DB).
    #[serde(rename = "linkedItems")]
    pub linked_items: Vec<serde_json::Value>,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}

fn map_email_intel_row(row: &rusqlite::Row) -> rusqlite::Result<EmailIntel> {
    Ok(EmailIntel {
        id: row.get("id")?,
        project_id: row.get::<_, Option<String>>("project_id").unwrap_or(None),
        sender_name: row.get::<_, String>("sender_name").unwrap_or_default(),
        sender_email: row.get::<_, String>("sender_email").unwrap_or_default(),
        sender_company: row.get::<_, String>("sender_company").unwrap_or_default(),
        subject: row.get::<_, String>("subject").unwrap_or_default(),
        email_date: row.get::<_, Option<i64>>("email_date").unwrap_or(None),
        raw_text: row.get::<_, String>("raw_text").unwrap_or_default(),
        summary: row.get::<_, String>("summary").unwrap_or_default(),
        urgency: row.get::<_, String>("urgency").unwrap_or_else(|_| "routine".to_string()),
        status: row.get::<_, String>("status").unwrap_or_else(|_| "new".to_string()),
        suggested_actions: serde_json::from_str(
            &row.get::<_, String>("suggested_actions").unwrap_or_else(|_| "[]".to_string())
        ).unwrap_or_default(),
        linked_items: serde_json::from_str(
            &row.get::<_, String>("linked_items").unwrap_or_else(|_| "[]".to_string())
        ).unwrap_or_default(),
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

#[command]
pub fn email_intel_create(data: serde_json::Value) -> Result<EmailIntel, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let id = data.get("id").and_then(|v| v.as_str()).map(|s| s.to_string())
        .unwrap_or_else(|| Uuid::new_v4().to_string());

    let project_id = data.get("projectId").and_then(|v| v.as_str()).map(|s| s.to_string());
    let sender_name = data.get("senderName").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let sender_email = data.get("senderEmail").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let sender_company = data.get("senderCompany").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let subject = data.get("subject").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let email_date = data.get("emailDate").and_then(|v| v.as_i64());
    let raw_text = data.get("rawText").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let summary = data.get("summary").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let urgency = data.get("urgency").and_then(|v| v.as_str()).unwrap_or("routine").to_string();
    let status = data.get("status").and_then(|v| v.as_str()).unwrap_or("new").to_string();
    let suggested_str = serde_json::to_string(
        &data.get("suggestedActions").cloned().unwrap_or_else(|| serde_json::json!([]))
    ).unwrap_or_else(|_| "[]".to_string());
    let linked_str = serde_json::to_string(
        &data.get("linkedItems").cloned().unwrap_or_else(|| serde_json::json!([]))
    ).unwrap_or_else(|_| "[]".to_string());

    database::execute(
        "INSERT INTO email_intel (id, project_id, sender_name, sender_email, sender_company, subject, email_date, raw_text, summary, urgency, status, suggested_actions, linked_items, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
        &[
            &id, &project_id, &sender_name, &sender_email, &sender_company, &subject,
            &email_date, &raw_text, &summary, &urgency, &status, &suggested_str, &linked_str,
            &now, &now,
        ]
    ).map_err(|e| e.to_string())?;

    email_intel_get(id)?.ok_or("Email intel not found after create".to_string())
}

#[command]
pub fn email_intel_list(project_id: Option<String>) -> Result<Vec<EmailIntel>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let sql = match &project_id {
        Some(_) => "SELECT * FROM email_intel WHERE project_id = ?1 ORDER BY updated_at DESC",
        None => "SELECT * FROM email_intel ORDER BY updated_at DESC",
    };
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let rows = if let Some(pid) = project_id {
        stmt.query_map([pid], map_email_intel_row)
    } else {
        stmt.query_map([], map_email_intel_row)
    }.map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[command]
pub fn email_intel_get(id: String) -> Result<Option<EmailIntel>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let mut stmt = conn.prepare("SELECT * FROM email_intel WHERE id = ?1").map_err(|e| e.to_string())?;
    match stmt.query_row([&id], map_email_intel_row) {
        Ok(e) => Ok(Some(e)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[command]
pub fn email_intel_update(id: String, data: serde_json::Value) -> Result<EmailIntel, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let current = email_intel_get(id.clone())?.ok_or("Email intel not found")?;

    // project_id: explicit key (incl. null) updates; absent keeps current
    let project_id = if data.get("projectId").is_some() {
        data.get("projectId").and_then(|v| v.as_str()).map(|s| s.to_string())
    } else {
        current.project_id.clone()
    };
    let sender_name = data.get("senderName").and_then(|v| v.as_str()).unwrap_or(&current.sender_name).to_string();
    let sender_email = data.get("senderEmail").and_then(|v| v.as_str()).unwrap_or(&current.sender_email).to_string();
    let sender_company = data.get("senderCompany").and_then(|v| v.as_str()).unwrap_or(&current.sender_company).to_string();
    let subject = data.get("subject").and_then(|v| v.as_str()).unwrap_or(&current.subject).to_string();
    let email_date = data.get("emailDate").and_then(|v| v.as_i64()).or(current.email_date);
    let raw_text = data.get("rawText").and_then(|v| v.as_str()).unwrap_or(&current.raw_text).to_string();
    let summary = data.get("summary").and_then(|v| v.as_str()).unwrap_or(&current.summary).to_string();
    let urgency = data.get("urgency").and_then(|v| v.as_str()).unwrap_or(&current.urgency).to_string();
    let status = data.get("status").and_then(|v| v.as_str()).unwrap_or(&current.status).to_string();
    let suggested_str = serde_json::to_string(
        &data.get("suggestedActions").cloned().unwrap_or_else(|| serde_json::json!(current.suggested_actions))
    ).unwrap_or_else(|_| "[]".to_string());
    let linked_str = serde_json::to_string(
        &data.get("linkedItems").cloned().unwrap_or_else(|| serde_json::json!(current.linked_items))
    ).unwrap_or_else(|_| "[]".to_string());

    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let rows = conn.execute(
        "UPDATE email_intel SET project_id=?1, sender_name=?2, sender_email=?3, sender_company=?4, subject=?5, email_date=?6, raw_text=?7, summary=?8, urgency=?9, status=?10, suggested_actions=?11, linked_items=?12, updated_at=?13 WHERE id=?14",
        rusqlite::params![
            project_id, sender_name, sender_email, sender_company, subject, email_date,
            raw_text, summary, urgency, status, suggested_str, linked_str, now, id
        ]
    ).map_err(|e| e.to_string())?;
    if rows == 0 {
        return Err("Email intel update failed: no rows affected".to_string());
    }
    drop(guard); // release mutex before re-acquiring in email_intel_get
    email_intel_get(id)?.ok_or("Email intel not found after update".to_string())
}

#[command]
pub fn email_intel_delete(id: String) -> Result<usize, String> {
    // Rows affected (see rfi_delete): a delete of an id that does not exist is
    // 0 rows, not a success. The UI delete path reads this and refuses.
    database::execute("DELETE FROM email_intel WHERE id = ?1", &[&id]).map_err(|e| e.to_string())
}

// ============================================================================
//// ATLAS MEMORY COMMANDS (schema v20 — proper table, migrated from notes)
// ============================================================================

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct AtlasMemoryMeta {
    #[serde(rename = "type")]
    pub kind: String,
    pub source: String,
    pub category: String,
    pub confidence: f64,
    #[serde(rename = "projectId", skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    #[serde(rename = "lastAccessed")]
    pub last_accessed: i64,
    #[serde(rename = "accessCount")]
    pub access_count: i64,
    pub tags: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct AtlasMemory {
    pub id: String,
    pub title: String,
    pub content: String,
    pub metadata: AtlasMemoryMeta,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}

fn map_atlas_memory_row(row: &rusqlite::Row) -> rusqlite::Result<AtlasMemory> {
    Ok(AtlasMemory {
        id: row.get("id")?,
        title: row.get::<_, String>("title").unwrap_or_default(),
        content: row.get::<_, String>("content").unwrap_or_default(),
        metadata: AtlasMemoryMeta {
            kind: "atlas_memory".to_string(),
            source: row.get::<_, String>("source").unwrap_or_else(|_| "atlas".to_string()),
            category: row.get::<_, String>("category").unwrap_or_else(|_| "insight".to_string()),
            confidence: row.get::<_, f64>("confidence").unwrap_or(0.7),
            project_id: row.get::<_, Option<String>>("project_id").unwrap_or(None),
            last_accessed: row.get::<_, i64>("last_accessed").unwrap_or(0),
            access_count: row.get::<_, i64>("access_count").unwrap_or(0),
            tags: serde_json::from_str(
                &row.get::<_, String>("tags").unwrap_or_else(|_| "[]".to_string())
            ).unwrap_or_default(),
        },
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

#[command]
pub fn atlas_memory_create(data: serde_json::Value) -> Result<AtlasMemory, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let id = data.get("id").and_then(|v| v.as_str()).map(|s| s.to_string())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let title = data.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let content = data.get("content").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let m = data.get("metadata").cloned().unwrap_or_else(|| serde_json::json!({}));
    let project_id = m.get("projectId").and_then(|v| v.as_str()).map(|s| s.to_string());
    let source = m.get("source").and_then(|v| v.as_str()).unwrap_or("atlas").to_string();
    let category = m.get("category").and_then(|v| v.as_str()).unwrap_or("insight").to_string();
    let confidence = m.get("confidence").and_then(|v| v.as_f64()).unwrap_or(0.7);
    let last_accessed = m.get("lastAccessed").and_then(|v| v.as_i64()).unwrap_or(now);
    let access_count = m.get("accessCount").and_then(|v| v.as_i64()).unwrap_or(0);
        let tags_str = serde_json::to_string(
        &m.get("tags").cloned().unwrap_or_else(|| serde_json::json!([]))
    ).unwrap_or_else(|_| "[]".to_string());
    database::execute(
        "INSERT INTO atlas_memory (id, project_id, title, content, source, category, confidence, last_accessed, access_count, tags, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
        &[
            &id, &project_id, &title, &content, &source, &category,
            &confidence, &last_accessed, &access_count, &tags_str, &now, &now,
        ],
    ).map_err(|e| e.to_string())?;
    atlas_memory_get(id)?.ok_or("Atlas memory not found after create".to_string())
}

#[command]
pub fn atlas_memory_list(_project_id: Option<String>) -> Result<Vec<AtlasMemory>, String> {
    // Atlas memories are global + project-scoped; the frontend ranks. Return all.
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let mut stmt = conn
        .prepare("SELECT * FROM atlas_memory ORDER BY updated_at DESC")
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], map_atlas_memory_row).map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[command]
pub fn atlas_memory_get(id: String) -> Result<Option<AtlasMemory>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
        let mut stmt = conn.prepare("SELECT * FROM atlas_memory WHERE id = ?1").map_err(|e| e.to_string())?;
    match stmt.query_row([&id], map_atlas_memory_row) {
        Ok(m) => Ok(Some(m)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[command]
pub fn atlas_memory_update(id: String, data: serde_json::Value) -> Result<AtlasMemory, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let current = atlas_memory_get(id.clone())?.ok_or("Atlas memory not found")?;
    let cur = current.metadata;    let m = data.get("metadata").cloned().unwrap_or_else(|| serde_json::json!({}));
    let mget = |key: &str| m.get(key);
    let title = data.get("title").and_then(|v| v.as_str()).unwrap_or(&current.title).to_string();
    let content = data.get("content").and_then(|v| v.as_str()).unwrap_or(&current.content).to_string();
    let source = mget("source").and_then(|v| v.as_str()).unwrap_or(&cur.source).to_string();
    let category = mget("category").and_then(|v| v.as_str()).unwrap_or(&cur.category).to_string();
    let confidence = mget("confidence").and_then(|v| v.as_f64()).unwrap_or(cur.confidence);
    let project_id = if mget("projectId").is_some() {
        mget("projectId").and_then(|v| v.as_str()).map(|s| s.to_string())
    } else {
        cur.project_id.clone()
    };
    let last_accessed = mget("lastAccessed").and_then(|v| v.as_i64()).unwrap_or(cur.last_accessed);
    let access_count = mget("accessCount").and_then(|v| v.as_i64()).unwrap_or(cur.access_count);
    let tags_str = serde_json::to_string(
        &mget("tags").cloned().unwrap_or_else(|| serde_json::json!(cur.tags))
    ).unwrap_or_else(|_| "[]".to_string());
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let rows = conn.execute(
        "UPDATE atlas_memory SET title=?1, content=?2, source=?3, category=?4, confidence=?5, project_id=?6, last_accessed=?7, access_count=?8, tags=?9, updated_at=?10 WHERE id=?11",
        rusqlite::params![title, content, source, category, confidence, project_id, last_accessed, access_count, tags_str, now, id]
    ).map_err(|e| e.to_string())?;
    if rows == 0 {
        return Err("Atlas memory update failed: no rows affected".to_string());
    }
    drop(guard);
    atlas_memory_get(id)?.ok_or("Atlas memory not found after update".to_string())
}

#[command]
pub fn atlas_memory_delete(id: String) -> Result<usize, String> {
    // Rows affected (see rfi_delete): 0 rows != success.
    database::execute("DELETE FROM atlas_memory WHERE id = ?1", &[&id]).map_err(|e| e.to_string())
}

// ============================================================================
// MEETING MINUTES COMMANDS (schema v21 — proper table, migrated from notes)
// ============================================================================
// The full Verkís FS-013-05 MeetingMinutesData object (nested attendees[]/items[])
// lives verbatim in the `data` JSON field; a few scalar fields are flattened out
// for queryability. The frontend coerces `data` back into MeetingMinutesData.

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct MeetingMinutes {
    pub id: String,
    #[serde(rename = "projectId")]
    pub project_id: Option<String>,
    pub title: String,
    pub summary: String,
    /// Full MeetingMinutesData object (stored as JSON TEXT in the DB).
    pub data: serde_json::Value,
    #[serde(rename = "meetingTitle")]
    pub meeting_title: String,
    #[serde(rename = "meetingNo")]
    pub meeting_no: String,
    #[serde(rename = "meetingDate")]
    pub meeting_date: String,
    pub language: String,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}

fn map_meeting_minutes_row(row: &rusqlite::Row) -> rusqlite::Result<MeetingMinutes> {
    Ok(MeetingMinutes {
        id: row.get("id")?,
        project_id: row.get::<_, Option<String>>("project_id").unwrap_or(None),
        title: row.get::<_, String>("title").unwrap_or_default(),
        summary: row.get::<_, String>("summary").unwrap_or_default(),
        data: serde_json::from_str(
            &row.get::<_, String>("data").unwrap_or_else(|_| "{}".to_string())
        ).unwrap_or_else(|_| serde_json::json!({})),
        meeting_title: row.get::<_, String>("meeting_title").unwrap_or_default(),
        meeting_no: row.get::<_, String>("meeting_no").unwrap_or_default(),
        meeting_date: row.get::<_, String>("meeting_date").unwrap_or_default(),
        language: row.get::<_, String>("language").unwrap_or_else(|_| "en".to_string()),
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

/// Pull the flattened scalar columns out of the full MeetingMinutesData blob.
fn meeting_flat_fields(mm: &serde_json::Value) -> (String, String, String, String) {
    let g = |k: &str, d: &str| mm.get(k).and_then(|v| v.as_str()).unwrap_or(d).to_string();
    (g("meetingTitle", ""), g("meetingNo", ""), g("date", ""), g("language", "en"))
}

#[command]
pub fn meeting_minutes_create(data: serde_json::Value) -> Result<MeetingMinutes, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let id = data.get("id").and_then(|v| v.as_str()).map(|s| s.to_string())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let project_id = data.get("projectId").and_then(|v| v.as_str()).map(|s| s.to_string());
    let title = data.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let summary = data.get("summary").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let mm = data.get("data").cloned().unwrap_or_else(|| serde_json::json!({}));
    let data_str = serde_json::to_string(&mm).unwrap_or_else(|_| "{}".to_string());
    let (meeting_title, meeting_no, meeting_date, language) = meeting_flat_fields(&mm);

    database::execute(
        "INSERT INTO meeting_minutes (id, project_id, title, summary, data, meeting_title, meeting_no, meeting_date, language, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        &[
            &id, &project_id, &title, &summary, &data_str,
            &meeting_title, &meeting_no, &meeting_date, &language, &now, &now,
        ]
    ).map_err(|e| e.to_string())?;

    meeting_minutes_get(id)?.ok_or("Meeting minutes not found after create".to_string())
}

#[command]
pub fn meeting_minutes_list(project_id: Option<String>) -> Result<Vec<MeetingMinutes>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let sql = match &project_id {
        Some(_) => "SELECT * FROM meeting_minutes WHERE project_id = ?1 ORDER BY created_at DESC",
        None => "SELECT * FROM meeting_minutes ORDER BY created_at DESC",
    };
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let rows = if let Some(pid) = project_id {
        stmt.query_map([pid], map_meeting_minutes_row)
    } else {
        stmt.query_map([], map_meeting_minutes_row)
    }.map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[command]
pub fn meeting_minutes_get(id: String) -> Result<Option<MeetingMinutes>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let mut stmt = conn.prepare("SELECT * FROM meeting_minutes WHERE id = ?1").map_err(|e| e.to_string())?;
    match stmt.query_row([&id], map_meeting_minutes_row) {
        Ok(m) => Ok(Some(m)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[command]
pub fn meeting_minutes_update(id: String, data: serde_json::Value) -> Result<MeetingMinutes, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let current = meeting_minutes_get(id.clone())?.ok_or("Meeting minutes not found")?;

    // project_id: explicit key (incl. null) updates; absent keeps current
    let project_id = if data.get("projectId").is_some() {
        data.get("projectId").and_then(|v| v.as_str()).map(|s| s.to_string())
    } else {
        current.project_id.clone()
    };
    let title = data.get("title").and_then(|v| v.as_str()).unwrap_or(&current.title).to_string();
    let summary = data.get("summary").and_then(|v| v.as_str()).unwrap_or(&current.summary).to_string();
    let mm = data.get("data").cloned().unwrap_or_else(|| current.data.clone());
    let data_str = serde_json::to_string(&mm).unwrap_or_else(|_| "{}".to_string());
    let (meeting_title, meeting_no, meeting_date, language) = meeting_flat_fields(&mm);

    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let rows = conn.execute(
        "UPDATE meeting_minutes SET project_id=?1, title=?2, summary=?3, data=?4, meeting_title=?5, meeting_no=?6, meeting_date=?7, language=?8, updated_at=?9 WHERE id=?10",
        rusqlite::params![
            project_id, title, summary, data_str, meeting_title, meeting_no, meeting_date, language, now, id
        ]
    ).map_err(|e| e.to_string())?;
    if rows == 0 {
        return Err("Meeting minutes update failed: no rows affected".to_string());
    }
    drop(guard); // release mutex before re-acquiring in meeting_minutes_get
    meeting_minutes_get(id)?.ok_or("Meeting minutes not found after update".to_string())
}

#[command]
pub fn meeting_minutes_delete(id: String) -> Result<usize, String> {
    // Rows affected (see rfi_delete): 0 rows != success.
    database::execute("DELETE FROM meeting_minutes WHERE id = ?1", &[&id]).map_err(|e| e.to_string())
}

// ============================================================================
//// CEO + LIBRARIAN + FIELD WORKERS ARCHITECTURE
// ============================================================================
// CEO + LIBRARIAN + FIELD WORKERS ARCHITECTURE
// Upload-time preprocessing pipeline commands
// ============================================================================

// ============================================================================
// PROCUREMENT (TENDERING) REGISTER COMMANDS  — schema v22
// ----------------------------------------------------------------------------
// Tender lifecycle: procurement_packages (the work package, linked to a GN project)
// + procurement_bidders (companies invited to bid). Scalar columns hold everything
// queryable / traffic-light-relevant; the `data` JSON column holds nested detail
// (milestone sub-dates, queries[], clarifications[], addenda[]). Traffic-light status
// is computed in the frontend at read time — never stored.
// ============================================================================

#[derive(Debug, serde::Serialize, serde::Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct ProcurementPackage {
    pub id: String,
    #[serde(rename = "projectId")]
    pub project_id: String,
    #[serde(rename = "packageNo")]
    pub package_no: String,
    pub name: String,
    pub category: String,
    #[serde(rename = "respLead")]
    pub resp_lead: String,
    pub status: String,
    #[serde(rename = "estimatedValue")]
    pub estimated_value: Option<f64>,
    pub currency: String,
    pub description: String,
    #[serde(rename = "bidInvitationDate")]
    pub bid_invitation_date: Option<i64>,
    #[serde(rename = "bidCloseDate")]
    pub bid_close_date: Option<i64>,
    #[serde(rename = "extensionDate")]
    pub extension_date: Option<i64>,
    #[serde(rename = "standstillDate")]
    pub standstill_date: Option<i64>,
    #[serde(rename = "awardDate")]
    pub award_date: Option<i64>,
    pub data: serde_json::Value,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}

fn json_data(row: &rusqlite::Row, idx: &str) -> serde_json::Value {
    serde_json::from_str(&row.get::<_, String>(idx).unwrap_or_else(|_| "{}".to_string()))
        .unwrap_or_else(|_| serde_json::json!({}))
}

fn map_proc_package_row(row: &rusqlite::Row) -> rusqlite::Result<ProcurementPackage> {
    Ok(ProcurementPackage {
        id: row.get("id")?,
        project_id: row.get::<_, Option<String>>("project_id").unwrap_or(None).unwrap_or_default(),
        package_no: row.get::<_, String>("package_no").unwrap_or_default(),
        name: row.get::<_, String>("name").unwrap_or_default(),
        category: row.get::<_, String>("category").unwrap_or_else(|_| "general".to_string()),
        resp_lead: row.get::<_, String>("resp_lead").unwrap_or_default(),
        status: row.get::<_, String>("status").unwrap_or_else(|_| "Planning".to_string()),
        estimated_value: row.get::<_, Option<f64>>("estimated_value").unwrap_or(None),
        currency: row.get::<_, String>("currency").unwrap_or_else(|_| "ISK".to_string()),
        description: row.get::<_, String>("description").unwrap_or_default(),
        bid_invitation_date: row.get::<_, Option<i64>>("bid_invitation_date").unwrap_or(None),
        bid_close_date: row.get::<_, Option<i64>>("bid_close_date").unwrap_or(None),
        extension_date: row.get::<_, Option<i64>>("extension_date").unwrap_or(None),
        standstill_date: row.get::<_, Option<i64>>("standstill_date").unwrap_or(None),
        award_date: row.get::<_, Option<i64>>("award_date").unwrap_or(None),
        data: json_data(row, "data"),
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

/// Read an i64 ms-timestamp from a json field. Returns Some(None) when the key is
/// present-but-null (explicit clear), Some(Some(v)) for a value, None when absent.
fn opt_i64_field(data: &serde_json::Value, key: &str) -> Option<Option<i64>> {
    data.get(key).map(|v| v.as_i64())
}
fn opt_f64_field(data: &serde_json::Value, key: &str) -> Option<Option<f64>> {
    data.get(key).map(|v| v.as_f64())
}

#[command]
pub fn procurement_package_create(data: serde_json::Value) -> Result<ProcurementPackage, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let id = data.get("id").and_then(|v| v.as_str()).map(|s| s.to_string())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let blob = data.get("data").cloned().unwrap_or_else(|| serde_json::json!({}));
    let blob_str = serde_json::to_string(&blob).unwrap_or_else(|_| "{}".to_string());
    database::execute(
        "INSERT INTO procurement_packages (id, project_id, package_no, name, category, resp_lead, status, estimated_value, currency, description, bid_invitation_date, bid_close_date, extension_date, standstill_date, award_date, data, created_at, updated_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18)",
        rusqlite::params![
            id,
            data.get("projectId").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("packageNo").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("name").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("category").and_then(|v| v.as_str()).unwrap_or("general"),
            data.get("respLead").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("status").and_then(|v| v.as_str()).unwrap_or("Planning"),
            data.get("estimatedValue").and_then(|v| v.as_f64()),
            data.get("currency").and_then(|v| v.as_str()).unwrap_or("ISK"),
            data.get("description").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("bidInvitationDate").and_then(|v| v.as_i64()),
            data.get("bidCloseDate").and_then(|v| v.as_i64()),
            data.get("extensionDate").and_then(|v| v.as_i64()),
            data.get("standstillDate").and_then(|v| v.as_i64()),
            data.get("awardDate").and_then(|v| v.as_i64()),
            blob_str, now, now
        ],
    ).map_err(|e| e.to_string())?;
    procurement_package_get(id)?.ok_or("Package not found after create".to_string())
}

#[command]
pub fn procurement_package_list(project_id: Option<String>) -> Result<Vec<ProcurementPackage>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let sql = match &project_id {
        Some(_) => "SELECT * FROM procurement_packages WHERE project_id = ?1 ORDER BY package_no, created_at DESC",
        None => "SELECT * FROM procurement_packages ORDER BY created_at DESC",
    };
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let rows = if let Some(pid) = project_id {
        stmt.query_map([pid], map_proc_package_row)
    } else {
        stmt.query_map([], map_proc_package_row)
    }.map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[command]
pub fn procurement_package_get(id: String) -> Result<Option<ProcurementPackage>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let mut stmt = conn.prepare("SELECT * FROM procurement_packages WHERE id = ?1").map_err(|e| e.to_string())?;
    match stmt.query_row([&id], map_proc_package_row) {
        Ok(p) => Ok(Some(p)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[command]
pub fn procurement_package_update(id: String, data: serde_json::Value) -> Result<ProcurementPackage, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let current = procurement_package_get(id.clone())?.ok_or("Package not found")?;
    let blob = data.get("data").cloned().unwrap_or_else(|| current.data.clone());
    let blob_str = serde_json::to_string(&blob).unwrap_or_else(|_| "{}".to_string());

    // Nullable fields: present-but-null clears, absent keeps current (proper clear pattern).
    let estimated_value = opt_f64_field(&data, "estimatedValue").unwrap_or(current.estimated_value);
    let bid_invitation_date = opt_i64_field(&data, "bidInvitationDate").unwrap_or(current.bid_invitation_date);
    let bid_close_date = opt_i64_field(&data, "bidCloseDate").unwrap_or(current.bid_close_date);
    let extension_date = opt_i64_field(&data, "extensionDate").unwrap_or(current.extension_date);
    let standstill_date = opt_i64_field(&data, "standstillDate").unwrap_or(current.standstill_date);
    let award_date = opt_i64_field(&data, "awardDate").unwrap_or(current.award_date);

    let rows = database::execute(
        "UPDATE procurement_packages SET package_no=?1, name=?2, category=?3, resp_lead=?4, status=?5, estimated_value=?6, currency=?7, description=?8, bid_invitation_date=?9, bid_close_date=?10, extension_date=?11, standstill_date=?12, award_date=?13, data=?14, updated_at=?15 WHERE id=?16",
        rusqlite::params![
            data.get("packageNo").and_then(|v| v.as_str()).unwrap_or(&current.package_no),
            data.get("name").and_then(|v| v.as_str()).unwrap_or(&current.name),
            data.get("category").and_then(|v| v.as_str()).unwrap_or(&current.category),
            data.get("respLead").and_then(|v| v.as_str()).unwrap_or(&current.resp_lead),
            data.get("status").and_then(|v| v.as_str()).unwrap_or(&current.status),
            estimated_value,
            data.get("currency").and_then(|v| v.as_str()).unwrap_or(&current.currency),
            data.get("description").and_then(|v| v.as_str()).unwrap_or(&current.description),
            bid_invitation_date, bid_close_date, extension_date, standstill_date, award_date,
            blob_str, now, id
        ],
    ).map_err(|e| e.to_string())?;
    if rows == 0 { return Err("Package update failed: no rows affected".to_string()); }
    procurement_package_get(id)?.ok_or("Package not found after update".to_string())
}

#[command]
pub fn procurement_package_delete(id: String) -> Result<usize, String> {
    // ON DELETE CASCADE removes the package's bidders too. Rows affected is the
    // PACKAGE count (see rfi_delete): 0 rows != success.
    database::execute("DELETE FROM procurement_packages WHERE id = ?1", &[&id]).map_err(|e| e.to_string())
}

// -- Bidders -------------------------------------------------------------------

#[derive(Debug, serde::Serialize, serde::Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct ProcurementBidder {
    pub id: String,
    #[serde(rename = "packageId")]
    pub package_id: String,
    #[serde(rename = "projectId")]
    pub project_id: String,
    #[serde(rename = "companyName")]
    pub company_name: String,
    #[serde(rename = "contactId")]
    pub contact_id: Option<String>,
    #[serde(rename = "contactPerson")]
    pub contact_person: String,
    pub email: String,
    pub phone: String,
    pub status: String,
    #[serde(rename = "bidAmount")]
    pub bid_amount: Option<f64>,
    pub currency: String,
    #[serde(rename = "bidSubmittedDate")]
    pub bid_submitted_date: Option<i64>,
    #[serde(rename = "originalBidValidity")]
    pub original_bid_validity: Option<i64>,
    pub notes: String,
    pub data: serde_json::Value,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}

fn map_proc_bidder_row(row: &rusqlite::Row) -> rusqlite::Result<ProcurementBidder> {
    Ok(ProcurementBidder {
        id: row.get("id")?,
        package_id: row.get::<_, Option<String>>("package_id").unwrap_or(None).unwrap_or_default(),
        project_id: row.get::<_, Option<String>>("project_id").unwrap_or(None).unwrap_or_default(),
        company_name: row.get::<_, String>("company_name").unwrap_or_default(),
        contact_id: row.get::<_, Option<String>>("contact_id").unwrap_or(None),
        contact_person: row.get::<_, String>("contact_person").unwrap_or_default(),
        email: row.get::<_, String>("email").unwrap_or_default(),
        phone: row.get::<_, String>("phone").unwrap_or_default(),
        status: row.get::<_, String>("status").unwrap_or_else(|_| "Invited".to_string()),
        bid_amount: row.get::<_, Option<f64>>("bid_amount").unwrap_or(None),
        currency: row.get::<_, String>("currency").unwrap_or_else(|_| "ISK".to_string()),
        bid_submitted_date: row.get::<_, Option<i64>>("bid_submitted_date").unwrap_or(None),
        original_bid_validity: row.get::<_, Option<i64>>("original_bid_validity").unwrap_or(None),
        notes: row.get::<_, String>("notes").unwrap_or_default(),
        data: json_data(row, "data"),
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

#[command]
pub fn procurement_bidder_create(data: serde_json::Value) -> Result<ProcurementBidder, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let id = data.get("id").and_then(|v| v.as_str()).map(|s| s.to_string())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let blob = data.get("data").cloned().unwrap_or_else(|| serde_json::json!({}));
    let blob_str = serde_json::to_string(&blob).unwrap_or_else(|_| "{}".to_string());
    database::execute(
        "INSERT INTO procurement_bidders (id, package_id, project_id, company_name, contact_id, contact_person, email, phone, status, bid_amount, currency, bid_submitted_date, original_bid_validity, notes, data, created_at, updated_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17)",
        rusqlite::params![
            id,
            data.get("packageId").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("projectId").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("companyName").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("contactId").and_then(|v| v.as_str()),
            data.get("contactPerson").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("email").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("phone").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("status").and_then(|v| v.as_str()).unwrap_or("Invited"),
            data.get("bidAmount").and_then(|v| v.as_f64()),
            data.get("currency").and_then(|v| v.as_str()).unwrap_or("ISK"),
            data.get("bidSubmittedDate").and_then(|v| v.as_i64()),
            data.get("originalBidValidity").and_then(|v| v.as_i64()),
            data.get("notes").and_then(|v| v.as_str()).unwrap_or(""),
            blob_str, now, now
        ],
    ).map_err(|e| e.to_string())?;
    procurement_bidder_get(id)?.ok_or("Bidder not found after create".to_string())
}

#[command]
pub fn procurement_bidder_list(package_id: Option<String>, project_id: Option<String>) -> Result<Vec<ProcurementBidder>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    if let Some(pkg) = package_id {
        let mut stmt = conn.prepare("SELECT * FROM procurement_bidders WHERE package_id = ?1 ORDER BY created_at").map_err(|e| e.to_string())?;
        let rows = stmt.query_map([pkg], map_proc_bidder_row).map_err(|e| e.to_string())?;
        return rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string());
    }
    if let Some(pid) = project_id {
        let mut stmt = conn.prepare("SELECT * FROM procurement_bidders WHERE project_id = ?1 ORDER BY created_at").map_err(|e| e.to_string())?;
        let rows = stmt.query_map([pid], map_proc_bidder_row).map_err(|e| e.to_string())?;
        return rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string());
    }
    let mut stmt = conn.prepare("SELECT * FROM procurement_bidders ORDER BY created_at").map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], map_proc_bidder_row).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[command]
pub fn procurement_bidder_get(id: String) -> Result<Option<ProcurementBidder>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let mut stmt = conn.prepare("SELECT * FROM procurement_bidders WHERE id = ?1").map_err(|e| e.to_string())?;
    match stmt.query_row([&id], map_proc_bidder_row) {
        Ok(b) => Ok(Some(b)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[command]
pub fn procurement_bidder_update(id: String, data: serde_json::Value) -> Result<ProcurementBidder, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let current = procurement_bidder_get(id.clone())?.ok_or("Bidder not found")?;
    let blob = data.get("data").cloned().unwrap_or_else(|| current.data.clone());
    let blob_str = serde_json::to_string(&blob).unwrap_or_else(|_| "{}".to_string());

    // contactId: present-but-null clears, absent keeps current.
    let contact_id = if data.get("contactId").is_some() {
        data.get("contactId").and_then(|v| v.as_str()).map(|s| s.to_string())
    } else { current.contact_id.clone() };
    let bid_amount = opt_f64_field(&data, "bidAmount").unwrap_or(current.bid_amount);
    let bid_submitted_date = opt_i64_field(&data, "bidSubmittedDate").unwrap_or(current.bid_submitted_date);
    let original_bid_validity = opt_i64_field(&data, "originalBidValidity").unwrap_or(current.original_bid_validity);

    let rows = database::execute(
        "UPDATE procurement_bidders SET company_name=?1, contact_id=?2, contact_person=?3, email=?4, phone=?5, status=?6, bid_amount=?7, currency=?8, bid_submitted_date=?9, original_bid_validity=?10, notes=?11, data=?12, updated_at=?13 WHERE id=?14",
        rusqlite::params![
            data.get("companyName").and_then(|v| v.as_str()).unwrap_or(&current.company_name),
            contact_id,
            data.get("contactPerson").and_then(|v| v.as_str()).unwrap_or(&current.contact_person),
            data.get("email").and_then(|v| v.as_str()).unwrap_or(&current.email),
            data.get("phone").and_then(|v| v.as_str()).unwrap_or(&current.phone),
            data.get("status").and_then(|v| v.as_str()).unwrap_or(&current.status),
            bid_amount,
            data.get("currency").and_then(|v| v.as_str()).unwrap_or(&current.currency),
            bid_submitted_date, original_bid_validity,
            data.get("notes").and_then(|v| v.as_str()).unwrap_or(&current.notes),
            blob_str, now, id
        ],
    ).map_err(|e| e.to_string())?;
    if rows == 0 { return Err("Bidder update failed: no rows affected".to_string()); }
    procurement_bidder_get(id)?.ok_or("Bidder not found after update".to_string())
}

#[command]
pub fn procurement_bidder_delete(id: String) -> Result<usize, String> {
    // Rows affected (see rfi_delete): 0 rows != success.
    database::execute("DELETE FROM procurement_bidders WHERE id = ?1", &[&id]).map_err(|e| e.to_string())
}

// ============================================================================
// DESIGN COORDINATION (SAMRÆMING) REGISTER COMMANDS  — schema v23
// ----------------------------------------------------------------------------
// Multi-discipline design coordination: coordination_milestones (phase gates) +
// coordination_interfaces (cross-discipline handoffs). Discipline links are SOFT
// ids into project_disciplines PLUS a denormalized label. Traffic-light (RAG) is
// computed in the frontend at read time — never stored (same as procurement v22).
// ============================================================================

/// Read an Option<String> from a json field. Some(None) = present-but-null (clear),
/// Some(Some(v)) = value, None = absent (keep current). Mirrors opt_i64_field.
fn opt_str_field(data: &serde_json::Value, key: &str) -> Option<Option<String>> {
    data.get(key).map(|v| v.as_str().map(|s| s.to_string()))
}

// -- Milestones (gates) --------------------------------------------------------

#[derive(Debug, serde::Serialize, serde::Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct CoordinationMilestone {
    pub id: String,
    #[serde(rename = "projectId")]
    pub project_id: String,
    pub name: String,
    pub sequence: i64,
    #[serde(rename = "targetDate")]
    pub target_date: Option<i64>,
    pub status: String,
    pub description: String,
    pub data: serde_json::Value,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}

fn map_coord_milestone_row(row: &rusqlite::Row) -> rusqlite::Result<CoordinationMilestone> {
    Ok(CoordinationMilestone {
        id: row.get("id")?,
        project_id: row.get::<_, Option<String>>("project_id").unwrap_or(None).unwrap_or_default(),
        name: row.get::<_, String>("name").unwrap_or_default(),
        sequence: row.get::<_, i64>("sequence").unwrap_or(0),
        target_date: row.get::<_, Option<i64>>("target_date").unwrap_or(None),
        status: row.get::<_, String>("status").unwrap_or_else(|_| "upcoming".to_string()),
        description: row.get::<_, String>("description").unwrap_or_default(),
        data: json_data(row, "data"),
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

#[command]
pub fn coordination_milestone_create(data: serde_json::Value) -> Result<CoordinationMilestone, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let id = data.get("id").and_then(|v| v.as_str()).map(|s| s.to_string())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let blob = data.get("data").cloned().unwrap_or_else(|| serde_json::json!({}));
    let blob_str = serde_json::to_string(&blob).unwrap_or_else(|_| "{}".to_string());
    database::execute(
        "INSERT INTO coordination_milestones (id, project_id, name, sequence, target_date, status, description, data, created_at, updated_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
        rusqlite::params![
            id,
            data.get("projectId").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("name").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("sequence").and_then(|v| v.as_i64()).unwrap_or(0),
            data.get("targetDate").and_then(|v| v.as_i64()),
            data.get("status").and_then(|v| v.as_str()).unwrap_or("upcoming"),
            data.get("description").and_then(|v| v.as_str()).unwrap_or(""),
            blob_str, now, now
        ],
    ).map_err(|e| e.to_string())?;
    coordination_milestone_get(id)?.ok_or("Milestone not found after create".to_string())
}

#[command]
pub fn coordination_milestone_list(project_id: Option<String>) -> Result<Vec<CoordinationMilestone>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let sql = match &project_id {
        Some(_) => "SELECT * FROM coordination_milestones WHERE project_id = ?1 ORDER BY sequence, target_date, created_at",
        None => "SELECT * FROM coordination_milestones ORDER BY sequence, created_at",
    };
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let rows = if let Some(pid) = project_id {
        stmt.query_map([pid], map_coord_milestone_row)
    } else {
        stmt.query_map([], map_coord_milestone_row)
    }.map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[command]
pub fn coordination_milestone_get(id: String) -> Result<Option<CoordinationMilestone>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let mut stmt = conn.prepare("SELECT * FROM coordination_milestones WHERE id = ?1").map_err(|e| e.to_string())?;
    match stmt.query_row([&id], map_coord_milestone_row) {
        Ok(m) => Ok(Some(m)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[command]
pub fn coordination_milestone_update(id: String, data: serde_json::Value) -> Result<CoordinationMilestone, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let current = coordination_milestone_get(id.clone())?.ok_or("Milestone not found")?;
    let blob = data.get("data").cloned().unwrap_or_else(|| current.data.clone());
    let blob_str = serde_json::to_string(&blob).unwrap_or_else(|_| "{}".to_string());
    let target_date = opt_i64_field(&data, "targetDate").unwrap_or(current.target_date);

    let rows = database::execute(
        "UPDATE coordination_milestones SET name=?1, sequence=?2, target_date=?3, status=?4, description=?5, data=?6, updated_at=?7 WHERE id=?8",
        rusqlite::params![
            data.get("name").and_then(|v| v.as_str()).unwrap_or(&current.name),
            data.get("sequence").and_then(|v| v.as_i64()).unwrap_or(current.sequence),
            target_date,
            data.get("status").and_then(|v| v.as_str()).unwrap_or(&current.status),
            data.get("description").and_then(|v| v.as_str()).unwrap_or(&current.description),
            blob_str, now, id
        ],
    ).map_err(|e| e.to_string())?;
    if rows == 0 { return Err("Milestone update failed: no rows affected".to_string()); }
    coordination_milestone_get(id)?.ok_or("Milestone not found after update".to_string())
}

#[command]
pub fn coordination_milestone_delete(id: String) -> Result<usize, String> {
    // ON DELETE SET NULL detaches interfaces (they survive as unassigned handoffs).
    // Rows affected is the milestone count (see rfi_delete): 0 rows != success.
    database::execute("DELETE FROM coordination_milestones WHERE id = ?1", &[&id]).map_err(|e| e.to_string())
}

// -- Interfaces (cross-discipline handoffs) ------------------------------------

#[derive(Debug, serde::Serialize, serde::Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct CoordinationInterface {
    pub id: String,
    #[serde(rename = "projectId")]
    pub project_id: String,
    #[serde(rename = "milestoneId")]
    pub milestone_id: Option<String>,
    #[serde(rename = "providerDisciplineId")]
    pub provider_discipline_id: Option<String>,
    #[serde(rename = "consumerDisciplineId")]
    pub consumer_discipline_id: Option<String>,
    #[serde(rename = "providerLabel")]
    pub provider_label: String,
    #[serde(rename = "consumerLabel")]
    pub consumer_label: String,
    pub title: String,
    pub status: String,
    pub criticality: i64,
    #[serde(rename = "neededBy")]
    pub needed_by: Option<i64>,
    pub owner: String,
    pub notes: String,
    pub data: serde_json::Value,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}

fn map_coord_interface_row(row: &rusqlite::Row) -> rusqlite::Result<CoordinationInterface> {
    Ok(CoordinationInterface {
        id: row.get("id")?,
        project_id: row.get::<_, Option<String>>("project_id").unwrap_or(None).unwrap_or_default(),
        milestone_id: row.get::<_, Option<String>>("milestone_id").unwrap_or(None),
        provider_discipline_id: row.get::<_, Option<String>>("provider_discipline_id").unwrap_or(None),
        consumer_discipline_id: row.get::<_, Option<String>>("consumer_discipline_id").unwrap_or(None),
        provider_label: row.get::<_, String>("provider_label").unwrap_or_default(),
        consumer_label: row.get::<_, String>("consumer_label").unwrap_or_default(),
        title: row.get::<_, String>("title").unwrap_or_default(),
        status: row.get::<_, String>("status").unwrap_or_else(|_| "not_started".to_string()),
        criticality: row.get::<_, i64>("criticality").unwrap_or(3),
        needed_by: row.get::<_, Option<i64>>("needed_by").unwrap_or(None),
        owner: row.get::<_, String>("owner").unwrap_or_default(),
        notes: row.get::<_, String>("notes").unwrap_or_default(),
        data: json_data(row, "data"),
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

#[command]
pub fn coordination_interface_create(data: serde_json::Value) -> Result<CoordinationInterface, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let id = data.get("id").and_then(|v| v.as_str()).map(|s| s.to_string())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let blob = data.get("data").cloned().unwrap_or_else(|| serde_json::json!({}));
    let blob_str = serde_json::to_string(&blob).unwrap_or_else(|_| "{}".to_string());
    database::execute(
        "INSERT INTO coordination_interfaces (id, project_id, milestone_id, provider_discipline_id, consumer_discipline_id, provider_label, consumer_label, title, status, criticality, needed_by, owner, notes, data, created_at, updated_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16)",
        rusqlite::params![
            id,
            data.get("projectId").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("milestoneId").and_then(|v| v.as_str()),
            data.get("providerDisciplineId").and_then(|v| v.as_str()),
            data.get("consumerDisciplineId").and_then(|v| v.as_str()),
            data.get("providerLabel").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("consumerLabel").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("title").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("status").and_then(|v| v.as_str()).unwrap_or("not_started"),
            data.get("criticality").and_then(|v| v.as_i64()).unwrap_or(3),
            data.get("neededBy").and_then(|v| v.as_i64()),
            data.get("owner").and_then(|v| v.as_str()).unwrap_or(""),
            data.get("notes").and_then(|v| v.as_str()).unwrap_or(""),
            blob_str, now, now
        ],
    ).map_err(|e| e.to_string())?;
    coordination_interface_get(id)?.ok_or("Interface not found after create".to_string())
}

#[command]
pub fn coordination_interface_list(project_id: Option<String>, milestone_id: Option<String>) -> Result<Vec<CoordinationInterface>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    const ORDER: &str = " ORDER BY criticality DESC, needed_by IS NULL, needed_by ASC, created_at DESC";
    match (project_id, milestone_id) {
        (Some(pid), Some(mid)) => {
            let mut stmt = conn.prepare(&format!("SELECT * FROM coordination_interfaces WHERE project_id=?1 AND milestone_id=?2{}", ORDER)).map_err(|e| e.to_string())?;
            let rows = stmt.query_map(params![pid, mid], map_coord_interface_row).map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
        }
        (Some(pid), None) => {
            let mut stmt = conn.prepare(&format!("SELECT * FROM coordination_interfaces WHERE project_id=?1{}", ORDER)).map_err(|e| e.to_string())?;
            let rows = stmt.query_map([pid], map_coord_interface_row).map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
        }
        (None, Some(mid)) => {
            let mut stmt = conn.prepare(&format!("SELECT * FROM coordination_interfaces WHERE milestone_id=?1{}", ORDER)).map_err(|e| e.to_string())?;
            let rows = stmt.query_map([mid], map_coord_interface_row).map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
        }
        (None, None) => {
            let mut stmt = conn.prepare(&format!("SELECT * FROM coordination_interfaces{}", ORDER)).map_err(|e| e.to_string())?;
            let rows = stmt.query_map([], map_coord_interface_row).map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
        }
    }
}

#[command]
pub fn coordination_interface_get(id: String) -> Result<Option<CoordinationInterface>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let mut stmt = conn.prepare("SELECT * FROM coordination_interfaces WHERE id = ?1").map_err(|e| e.to_string())?;
    match stmt.query_row([&id], map_coord_interface_row) {
        Ok(i) => Ok(Some(i)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[command]
pub fn coordination_interface_update(id: String, data: serde_json::Value) -> Result<CoordinationInterface, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let current = coordination_interface_get(id.clone())?.ok_or("Interface not found")?;
    let blob = data.get("data").cloned().unwrap_or_else(|| current.data.clone());
    let blob_str = serde_json::to_string(&blob).unwrap_or_else(|_| "{}".to_string());

    // Nullable fields: present-but-null clears, absent keeps current.
    let milestone_id = opt_str_field(&data, "milestoneId").unwrap_or(current.milestone_id.clone());
    let provider_discipline_id = opt_str_field(&data, "providerDisciplineId").unwrap_or(current.provider_discipline_id.clone());
    let consumer_discipline_id = opt_str_field(&data, "consumerDisciplineId").unwrap_or(current.consumer_discipline_id.clone());
    let needed_by = opt_i64_field(&data, "neededBy").unwrap_or(current.needed_by);

    let rows = database::execute(
        "UPDATE coordination_interfaces SET milestone_id=?1, provider_discipline_id=?2, consumer_discipline_id=?3, provider_label=?4, consumer_label=?5, title=?6, status=?7, criticality=?8, needed_by=?9, owner=?10, notes=?11, data=?12, updated_at=?13 WHERE id=?14",
        rusqlite::params![
            milestone_id, provider_discipline_id, consumer_discipline_id,
            data.get("providerLabel").and_then(|v| v.as_str()).unwrap_or(&current.provider_label),
            data.get("consumerLabel").and_then(|v| v.as_str()).unwrap_or(&current.consumer_label),
            data.get("title").and_then(|v| v.as_str()).unwrap_or(&current.title),
            data.get("status").and_then(|v| v.as_str()).unwrap_or(&current.status),
            data.get("criticality").and_then(|v| v.as_i64()).unwrap_or(current.criticality),
            needed_by,
            data.get("owner").and_then(|v| v.as_str()).unwrap_or(&current.owner),
            data.get("notes").and_then(|v| v.as_str()).unwrap_or(&current.notes),
            blob_str, now, id
        ],
    ).map_err(|e| e.to_string())?;
    if rows == 0 { return Err("Interface update failed: no rows affected".to_string()); }
    coordination_interface_get(id)?.ok_or("Interface not found after update".to_string())
}

#[command]
pub fn coordination_interface_delete(id: String) -> Result<usize, String> {
    // Rows affected (see rfi_delete): 0 rows != success.
    database::execute("DELETE FROM coordination_interfaces WHERE id = ?1", &[&id]).map_err(|e| e.to_string())
}

// -- Readiness (per-discipline per-gate self-report, schema v24) ----------------

#[derive(Debug, serde::Serialize, serde::Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct CoordinationReadiness {
    pub id: String,
    #[serde(rename = "projectId")]
    pub project_id: String,
    #[serde(rename = "disciplineLabel")]
    pub discipline_label: String,
    #[serde(rename = "milestoneId")]
    pub milestone_id: String,
    pub percent: f64,
    pub status: String,
    pub blockers: String,
    #[serde(rename = "recordedDate")]
    pub recorded_date: String,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}

fn map_coord_readiness_row(row: &rusqlite::Row) -> rusqlite::Result<CoordinationReadiness> {
    Ok(CoordinationReadiness {
        id: row.get("id")?,
        project_id: row.get::<_, Option<String>>("project_id").unwrap_or(None).unwrap_or_default(),
        discipline_label: row.get::<_, String>("discipline_label").unwrap_or_default(),
        milestone_id: row.get::<_, Option<String>>("milestone_id").unwrap_or(None).unwrap_or_default(),
        percent: row.get::<_, f64>("percent").unwrap_or(0.0),
        status: row.get::<_, String>("status").unwrap_or_else(|_| "on_track".to_string()),
        blockers: row.get::<_, String>("blockers").unwrap_or_default(),
        recorded_date: row.get::<_, String>("recorded_date").unwrap_or_default(),
        updated_at: row.get("updated_at")?,
    })
}

/// Upsert one discipline's readiness for a gate on a given day. Idempotent within a
/// day (UNIQUE key), one row per day for the trend. Defaults recordedDate to today.
#[command]
pub fn coordination_readiness_upsert(data: serde_json::Value) -> Result<CoordinationReadiness, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let recorded_date = data.get("recordedDate").and_then(|v| v.as_str()).map(|s| s.to_string())
        .unwrap_or_else(|| chrono::Utc::now().format("%Y-%m-%d").to_string());
    let project_id = data.get("projectId").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let discipline_label = data.get("disciplineLabel").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let milestone_id = data.get("milestoneId").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if project_id.is_empty() || discipline_label.is_empty() || milestone_id.is_empty() {
        return Err("projectId, disciplineLabel and milestoneId are required".to_string());
    }
    let id = data.get("id").and_then(|v| v.as_str()).map(|s| s.to_string())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    database::execute(
        "INSERT INTO coordination_readiness (id, project_id, discipline_label, milestone_id, percent, status, blockers, recorded_date, updated_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)
         ON CONFLICT(project_id, discipline_label, milestone_id, recorded_date)
         DO UPDATE SET percent=excluded.percent, status=excluded.status, blockers=excluded.blockers, updated_at=excluded.updated_at",
        rusqlite::params![
            id, project_id, discipline_label, milestone_id,
            data.get("percent").and_then(|v| v.as_f64()).unwrap_or(0.0),
            data.get("status").and_then(|v| v.as_str()).unwrap_or("on_track"),
            data.get("blockers").and_then(|v| v.as_str()).unwrap_or(""),
            recorded_date, now
        ],
    ).map_err(|e| e.to_string())?;
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let mut stmt = conn.prepare(
        "SELECT * FROM coordination_readiness WHERE project_id=?1 AND discipline_label=?2 AND milestone_id=?3 AND recorded_date=?4"
    ).map_err(|e| e.to_string())?;
    stmt.query_row(rusqlite::params![project_id, discipline_label, milestone_id, recorded_date], map_coord_readiness_row)
        .map_err(|e| e.to_string())
}

#[command]
pub fn coordination_readiness_list(project_id: Option<String>) -> Result<Vec<CoordinationReadiness>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let sql = match &project_id {
        Some(_) => "SELECT * FROM coordination_readiness WHERE project_id = ?1 ORDER BY recorded_date DESC, discipline_label",
        None => "SELECT * FROM coordination_readiness ORDER BY recorded_date DESC, discipline_label",
    };
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let rows = if let Some(pid) = project_id {
        stmt.query_map([pid], map_coord_readiness_row)
    } else {
        stmt.query_map([], map_coord_readiness_row)
    }.map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[cfg(test)]
mod coordination_command_e2e {
    use super::*;
    use crate::database;

    /// Drives the REAL coordination command functions (the same fns the IPC layer calls)
    /// against an on-disk SQLite booted via `init_database` — end-to-end proof of the
    /// production command layer, not just the migration SQL. Run serially:
    ///   cargo test coordination_full_round_trip -- --test-threads=1
    #[test]
    fn coordination_full_round_trip() {
        let path_buf = std::env::temp_dir().join(format!("gn_coord_e2e_{}.db", std::process::id()));
        let path = path_buf.to_str().unwrap();
        let _ = std::fs::remove_file(path);
        database::init_database(path).expect("init db");

        // FK target: a project row.
        {
            let guard = database::get_connection();
            let conn = guard.as_ref().unwrap();
            conn.execute(
                "INSERT OR IGNORE INTO projects (id, name, status, created_at, updated_at) VALUES ('p1','Test','active',0,0)",
                [],
            ).ok();
        }

        // Gate → interface (blocked) → list by project+gate → update → accepted.
        let gate = coordination_milestone_create(serde_json::json!({
            "projectId":"p1","name":"Verkhönnun","sequence":3,"status":"active"
        })).expect("create gate");
        let iface = coordination_interface_create(serde_json::json!({
            "projectId":"p1","milestoneId":gate.id,"providerLabel":"Burður","consumerLabel":"Lagnir",
            "title":"Göt í plötum","status":"blocked","criticality":5
        })).expect("create iface");
        assert_eq!(iface.provider_label, "Burður");
        assert_eq!(iface.milestone_id.as_deref(), Some(gate.id.as_str()));

        let by_ms = coordination_interface_list(Some("p1".into()), Some(gate.id.clone())).unwrap();
        assert_eq!(by_ms.len(), 1, "interface list filters by project+milestone");

        let upd = coordination_interface_update(iface.id.clone(), serde_json::json!({"status":"accepted"})).unwrap();
        assert_eq!(upd.status, "accepted", "update advances the handoff");

        // Readiness upsert is idempotent within a day (same row, overwritten percent).
        let r1 = coordination_readiness_upsert(serde_json::json!({
            "projectId":"p1","disciplineLabel":"Burður","milestoneId":gate.id,"percent":40,"recordedDate":"2026-07-07"
        })).unwrap();
        let r2 = coordination_readiness_upsert(serde_json::json!({
            "projectId":"p1","disciplineLabel":"Burður","milestoneId":gate.id,"percent":75,"recordedDate":"2026-07-07"
        })).unwrap();
        assert_eq!(r1.id, r2.id, "same discipline/gate/day upserts the same row");
        assert_eq!(r2.percent, 75.0, "upsert overwrites the percent");
        assert_eq!(coordination_readiness_list(Some("p1".into())).unwrap().len(), 1);

        // Deleting the gate detaches (SET NULL) the interface but keeps it.
        coordination_milestone_delete(gate.id.clone()).unwrap();
        let after = coordination_interface_get(iface.id.clone()).unwrap().expect("iface survives gate delete");
        assert_eq!(after.milestone_id, None, "gate delete detaches, not deletes, the handoff");

        let _ = std::fs::remove_file(path);
    }
}
