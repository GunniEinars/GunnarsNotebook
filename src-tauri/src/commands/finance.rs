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
// TIME TRACKING COMMANDS (Phase 1.2)
// ============================================================================


/// Time entry type for serialization
#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct TimeEntry {
    pub id: String,
    #[serde(rename = "projectId")]
    pub project_id: Option<String>,
    #[serde(rename = "taskId")]
    pub task_id: Option<String>,
    #[serde(rename = "userName")]
    pub user_name: String,
    pub description: String,
    #[serde(rename = "startTime")]
    pub start_time: i64,
    #[serde(rename = "endTime")]
    pub end_time: Option<i64>,
    #[serde(rename = "durationMinutes")]
    pub duration_minutes: i32,
    pub billable: bool,
    #[serde(rename = "hourlyRate")]
    pub hourly_rate: Option<f64>,
    pub cost: f64,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}

/// Create a new time entry
#[command]
pub fn time_entry_create(data: serde_json::Value) -> Result<TimeEntry, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let id = uuid::Uuid::new_v4().to_string();

    let project_id = data
        .get("projectId")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let task_id = data
        .get("taskId")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let user_name = data
        .get("userName")
        .and_then(|v| v.as_str())
        .unwrap_or("Unknown")
        .to_string();
    let description = data
        .get("description")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let start_time = data
        .get("startTime")
        .and_then(|v| v.as_i64())
        .unwrap_or(now);
    let end_time = data.get("endTime").and_then(|v| v.as_i64());
    let duration_minutes = data
        .get("durationMinutes")
        .and_then(|v| v.as_i64())
        .unwrap_or(0) as i32;
    let billable = data
        .get("billable")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let hourly_rate = data.get("hourlyRate").and_then(|v| v.as_f64());

    // Calculate cost: (duration_minutes / 60) * hourly_rate
    let cost = if billable {
        if let Some(rate) = hourly_rate {
            (duration_minutes as f64 / 60.0) * rate
        } else {
            0.0
        }
    } else {
        0.0
    };

    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    conn.execute(
        "INSERT INTO time_entries (id, project_id, task_id, user_name, description, start_time, end_time, duration_minutes, billable, hourly_rate, cost, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
        params![
            id,
            project_id,
            task_id,
            user_name,
            description,
            start_time,
            end_time,
            duration_minutes,
            billable as i32,
            hourly_rate,
            cost,
            now,
            now
        ]
    ).map_err(|e| e.to_string())?;

    Ok(TimeEntry {
        id,
        project_id,
        task_id,
        user_name,
        description,
        start_time,
        end_time,
        duration_minutes,
        billable,
        hourly_rate,
        cost,
        created_at: now,
        updated_at: now,
    })
}

/// List time entries with optional filters
#[command]
pub fn time_entry_list(
    project_id: Option<String>,
    task_id: Option<String>,
    user_name: Option<String>,
    start_date: Option<i64>,
    end_date: Option<i64>,
) -> Result<Vec<TimeEntry>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut query = "SELECT id, project_id, task_id, user_name, description, start_time, end_time, duration_minutes, billable, hourly_rate, cost, created_at, updated_at FROM time_entries WHERE 1=1".to_string();
    let mut params: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();

    if let Some(pid) = project_id {
        query.push_str(" AND project_id = ?");
        params.push(Box::new(pid));
    }
    if let Some(tid) = task_id {
        query.push_str(" AND task_id = ?");
        params.push(Box::new(tid));
    }
    if let Some(user) = user_name {
        query.push_str(" AND user_name = ?");
        params.push(Box::new(user));
    }
    if let Some(start) = start_date {
        query.push_str(" AND start_time >= ?");
        params.push(Box::new(start));
    }
    if let Some(end) = end_date {
        query.push_str(" AND start_time <= ?");
        params.push(Box::new(end));
    }

    query.push_str(" ORDER BY start_time DESC");

    let params_refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|p| p.as_ref()).collect();

    let mut stmt = conn.prepare(&query).map_err(|e| e.to_string())?;
    let entries = stmt
        .query_map(&params_refs[..], |row| {
            Ok(TimeEntry {
                id: row.get(0)?,
                project_id: row.get(1)?,
                task_id: row.get(2)?,
                user_name: row.get(3)?,
                description: row.get(4)?,
                start_time: row.get(5)?,
                end_time: row.get(6)?,
                duration_minutes: row.get(7)?,
                billable: row.get::<_, i32>(8)? != 0,
                hourly_rate: row.get(9)?,
                cost: row.get(10)?,
                created_at: row.get(11)?,
                updated_at: row.get(12)?,
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    Ok(entries)
}

/// Update a time entry
#[command]
pub fn time_entry_update(id: String, data: serde_json::Value) -> Result<TimeEntry, String> {
    let now = chrono::Utc::now().timestamp_millis();

    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    // Get existing entry
    let mut entry: TimeEntry = conn.query_row(
        "SELECT id, project_id, task_id, user_name, description, start_time, end_time, duration_minutes, billable, hourly_rate, cost, created_at, updated_at FROM time_entries WHERE id = ?1",
        params![id],
        |row| {
            Ok(TimeEntry {
                id: row.get(0)?,
                project_id: row.get(1)?,
                task_id: row.get(2)?,
                user_name: row.get(3)?,
                description: row.get(4)?,
                start_time: row.get(5)?,
                end_time: row.get(6)?,
                duration_minutes: row.get(7)?,
                billable: row.get::<_, i32>(8)? != 0,
                hourly_rate: row.get(9)?,
                cost: row.get(10)?,
                created_at: row.get(11)?,
                updated_at: row.get(12)?,
            })
        }
    ).map_err(|e| format!("Time entry not found: {}", e))?;

    // Update fields
    if let Some(desc) = data.get("description").and_then(|v| v.as_str()) {
        entry.description = desc.to_string();
    }
    if let Some(end) = data.get("endTime").and_then(|v| v.as_i64()) {
        entry.end_time = Some(end);
    }
    if let Some(duration) = data.get("durationMinutes").and_then(|v| v.as_i64()) {
        entry.duration_minutes = duration as i32;
    }
    if let Some(bill) = data.get("billable").and_then(|v| v.as_bool()) {
        entry.billable = bill;
    }
    if let Some(rate) = data.get("hourlyRate").and_then(|v| v.as_f64()) {
        entry.hourly_rate = Some(rate);
    }

    // Recalculate cost
    entry.cost = if entry.billable {
        if let Some(rate) = entry.hourly_rate {
            (entry.duration_minutes as f64 / 60.0) * rate
        } else {
            0.0
        }
    } else {
        0.0
    };
    entry.updated_at = now;

    conn.execute(
        "UPDATE time_entries SET description = ?1, end_time = ?2, duration_minutes = ?3, billable = ?4, hourly_rate = ?5, cost = ?6, updated_at = ?7 WHERE id = ?8",
        params![
            entry.description,
            entry.end_time,
            entry.duration_minutes,
            entry.billable as i32,
            entry.hourly_rate,
            entry.cost,
            entry.updated_at,
            entry.id
        ]
    ).map_err(|e| e.to_string())?;

    Ok(entry)
}

/// Delete a time entry. Returns the rows affected — 0 != success.
#[command]
pub fn time_entry_delete(id: String) -> Result<usize, String> {
    database::execute("DELETE FROM time_entries WHERE id = ?1", &[&id])
        .map_err(|e| e.to_string())
}

/// Get time summary for a project
#[command]
pub fn time_summary(
    project_id: String,
    start_date: Option<i64>,
    end_date: Option<i64>,
) -> Result<serde_json::Value, String> {
    let entries = time_entry_list(Some(project_id.clone()), None, None, start_date, end_date)?;

    let mut total_minutes = 0i32;
    let mut total_cost = 0.0;
    let mut billable_minutes = 0i32;
    let mut non_billable_minutes = 0i32;
    let mut by_user: std::collections::HashMap<String, serde_json::Value> =
        std::collections::HashMap::new();
    let mut by_task: std::collections::HashMap<String, serde_json::Value> =
        std::collections::HashMap::new();

    for entry in &entries {
        total_minutes += entry.duration_minutes;
        total_cost += entry.cost;

        if entry.billable {
            billable_minutes += entry.duration_minutes;
        } else {
            non_billable_minutes += entry.duration_minutes;
        }

        // Aggregate by user
        let user_key = entry.user_name.clone();
        if let Some(existing) = by_user.get(&user_key) {
            let minutes = existing
                .get("minutes")
                .and_then(|v| v.as_i64())
                .unwrap_or(0) as i32;
            let cost = existing.get("cost").and_then(|v| v.as_f64()).unwrap_or(0.0);
            by_user.insert(
                user_key,
                serde_json::json!({
                    "minutes": minutes + entry.duration_minutes,
                    "cost": cost + entry.cost
                }),
            );
        } else {
            by_user.insert(
                user_key,
                serde_json::json!({
                    "minutes": entry.duration_minutes,
                    "cost": entry.cost
                }),
            );
        }

        // Aggregate by task
        if let Some(task_id) = &entry.task_id {
            let task_key = task_id.clone();
            if let Some(existing) = by_task.get(&task_key) {
                let minutes = existing
                    .get("minutes")
                    .and_then(|v| v.as_i64())
                    .unwrap_or(0) as i32;
                let cost = existing.get("cost").and_then(|v| v.as_f64()).unwrap_or(0.0);
                by_task.insert(
                    task_key,
                    serde_json::json!({
                        "minutes": minutes + entry.duration_minutes,
                        "cost": cost + entry.cost
                    }),
                );
            } else {
                by_task.insert(
                    task_key,
                    serde_json::json!({
                        "minutes": entry.duration_minutes,
                        "cost": entry.cost
                    }),
                );
            }
        }
    }

    Ok(serde_json::json!({
        "projectId": project_id,
        "totalMinutes": total_minutes,
        "totalCost": total_cost,
        "billableMinutes": billable_minutes,
        "nonBillableMinutes": non_billable_minutes,
        "entries": entries,
        "byUser": by_user,
        "byTask": by_task
    }))
}


// ============================================================================
// FINANCE ROW COMMANDS (Project Control)
// ============================================================================

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct FinanceRow {
    pub id: String,
    #[serde(rename = "projectId")]
    pub project_id: String,
    pub code: Option<String>,
    pub name: String,
    pub division: Option<String>,
    pub phase: Option<String>,
    #[serde(rename = "sortOrder")]
    pub sort_order: i32,
    #[serde(rename = "budgetHours")]
    pub budget_hours: f64,
    #[serde(rename = "actualHours")]
    pub actual_hours: f64,
    #[serde(rename = "progressPercent")]
    pub progress_percent: f64,
    #[serde(rename = "ownerUserId")]
    pub owner_user_id: Option<String>,
    #[serde(rename = "targetDate")]
    pub target_date: Option<i64>,
    pub notes: Option<String>,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct FinanceRowSummary {
    #[serde(rename = "totalBudgetHours")]
    pub total_budget_hours: f64,
    #[serde(rename = "totalActualHours")]
    pub total_actual_hours: f64,
    #[serde(rename = "budgetRatioPercent")]
    pub budget_ratio_percent: f64,
    #[serde(rename = "weightedProgress")]
    pub weighted_progress: f64,
    #[serde(rename = "weightedCpi")]
    pub weighted_cpi: f64,
    #[serde(rename = "totalEacHours")]
    pub total_eac_hours: f64,
    #[serde(rename = "totalVarianceHours")]
    pub total_variance_hours: f64,
    #[serde(rename = "riskRowCount")]
    pub risk_row_count: i32,
    #[serde(rename = "healthyCount")]
    pub healthy_count: i32,
    #[serde(rename = "warningCount")]
    pub warning_count: i32,
    #[serde(rename = "criticalCount")]
    pub critical_count: i32,
}

// Safe division helper
fn safe_div(a: f64, b: f64) -> f64 {
    if b == 0.0 || !a.is_finite() || !b.is_finite() {
        return 0.0;
    }
    a / b
}

// Calculate CPI with safe math
fn calculate_cpi(earned_hours: f64, actual_hours: f64) -> f64 {
    if actual_hours == 0.0 {
        return 0.0; // No spend = undefined CPI
    }
    safe_div(earned_hours, actual_hours)
}

// Calculate EAC with safe math
fn calculate_eac(budget_hours: f64, cpi: f64) -> f64 {
    if cpi <= 0.0 {
        return budget_hours * 1.5; // Conservative estimate
    }
    safe_div(budget_hours, cpi)
}

// Get risk status based on CPI, variance, and fallback mode
// When progress=0 (fallback mode), we assess based on actual spending vs budget
fn get_risk_status(
    cpi: f64,
    variance_percent: f64,
    progress_percent: f64,
    actual_hours: f64,
    budget_hours: f64,
) -> String {
    // In fallback mode (no progress data), assess based on actual spending vs budget
    if progress_percent <= 0.0 {
        if budget_hours > 0.0 {
            let spent_ratio = (actual_hours / budget_hours) * 100.0;
            // If already over budget with no progress, that's concerning
            if spent_ratio > 100.0 {
                return "critical".to_string();
            }
            if spent_ratio > 80.0 {
                return "warning".to_string();
            }
            // Under budget or on track with no progress = needs-input, not critical
            return "needs-input".to_string();
        }
        return "needs-input".to_string();
    }

    // Normal mode - use CPI and variance for real performance assessment
    if cpi < 0.7 || variance_percent > 20.0 {
        return "critical".to_string();
    }
    if cpi < 0.9 || variance_percent > 10.0 {
        return "warning".to_string();
    }
    "healthy".to_string()
}

#[command]
pub fn finance_row_create(data: serde_json::Value) -> Result<FinanceRow, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let id = Uuid::new_v4().to_string();

    let project_id = data
        .get("projectId")
        .and_then(|v| v.as_str())
        .ok_or("projectId is required")?
        .to_string();

    println!("[Finance] Create row for project: {}", project_id);

    let name = data
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("Untitled Row")
        .to_string();

    let row = FinanceRow {
        id: id.clone(),
        project_id,
        code: data
            .get("code")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        name,
        division: data
            .get("division")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        phase: data
            .get("phase")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        sort_order: data.get("sortOrder").and_then(|v| v.as_i64()).unwrap_or(0) as i32,
        budget_hours: data
            .get("budgetHours")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0),
        actual_hours: data
            .get("actualHours")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0),
        progress_percent: data
            .get("progressPercent")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0),
        owner_user_id: data
            .get("ownerUserId")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        target_date: data.get("targetDate").and_then(|v| v.as_i64()),
        notes: data
            .get("notes")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        created_at: now,
        updated_at: now,
    };

    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    conn.execute(
        "INSERT INTO project_finance_rows 
         (id, project_id, code, name, division, phase, sort_order, budget_hours, actual_hours, 
          progress_percent, owner_user_id, target_date, notes, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
        params![
            row.id,
            row.project_id,
            row.code,
            row.name,
            row.division,
            row.phase,
            row.sort_order,
            row.budget_hours,
            row.actual_hours,
            row.progress_percent,
            row.owner_user_id,
            row.target_date,
            row.notes,
            row.created_at,
            row.updated_at
        ],
    )
    .map_err(|e| e.to_string())?;

    Ok(row)
}

#[command]
pub fn finance_row_list(project_id: String) -> Result<Vec<FinanceRow>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut stmt = conn
        .prepare(
            "SELECT id, project_id, code, name, division, phase, sort_order, 
                  budget_hours, actual_hours, progress_percent, owner_user_id, 
                  target_date, notes, created_at, updated_at
                  FROM project_finance_rows WHERE project_id = ?1 ORDER BY code, name",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map(params![project_id], |row| {
            let progress = row.get::<_, f64>(9)?;
            println!(
                "[Finance] Row {} has progress_percent: {}",
                row.get::<_, String>(0)?,
                progress
            );
            Ok(FinanceRow {
                id: row.get(0)?,
                project_id: row.get(1)?,
                code: row.get(2)?,
                name: row.get(3)?,
                division: row.get(4)?,
                phase: row.get(5)?,
                sort_order: row.get(6)?,
                budget_hours: row.get(7)?,
                actual_hours: row.get(8)?,
                progress_percent: progress,
                owner_user_id: row.get(10)?,
                target_date: row.get(11)?,
                notes: row.get(12)?,
                created_at: row.get(13)?,
                updated_at: row.get(14)?,
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    Ok(rows)
}

#[command]
pub fn finance_row_get(id: String) -> Result<FinanceRow, String> {
    println!("[Finance] GET START - id: {}", id);
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    println!("[Finance] GET got connection");

    let row = conn
        .query_row(
            "SELECT id, project_id, code, name, division, phase, sort_order,
                    budget_hours, actual_hours, progress_percent, owner_user_id,
                    target_date, notes, created_at, updated_at
             FROM project_finance_rows WHERE id = ?1",
            params![id],
            |row| {
                Ok(FinanceRow {
                    id: row.get(0)?,
                    project_id: row.get(1)?,
                    code: row.get(2)?,
                    name: row.get(3)?,
                    division: row.get(4)?,
                    phase: row.get(5)?,
                    sort_order: row.get(6)?,
                    budget_hours: row.get(7)?,
                    actual_hours: row.get(8)?,
                    progress_percent: row.get(9)?,
                    owner_user_id: row.get(10)?,
                    target_date: row.get(11)?,
                    notes: row.get(12)?,
                    created_at: row.get(13)?,
                    updated_at: row.get(14)?,
                })
            },
        )
        .map_err(|e| e.to_string())?;
    println!("[Finance] GET query executed, returning row");

    Ok(row)
}

#[command]
pub fn finance_row_update(id: String, data: serde_json::Value) -> Result<FinanceRow, String> {
    println!("[Finance] UPDATE START - id: {}, data: {:?}", id, data);
    let now = chrono::Utc::now().timestamp_millis();

    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    // Build dynamic update query with proper parameter binding
    let mut set_clauses: Vec<String> = vec!["updated_at = ?1".to_string()];
    let mut params: Vec<Box<dyn rusqlite::ToSql>> = vec![Box::new(now)];

    // Add optional string fields
    if let Some(v) = data.get("code").and_then(|v| v.as_str()) {
        set_clauses.push(format!("code = ?{}", set_clauses.len() + 1));
        params.push(Box::new(v.to_string()));
    }
    if let Some(v) = data.get("name").and_then(|v| v.as_str()) {
        set_clauses.push(format!("name = ?{}", set_clauses.len() + 1));
        params.push(Box::new(v.to_string()));
    }
    if let Some(v) = data.get("division").and_then(|v| v.as_str()) {
        set_clauses.push(format!("division = ?{}", set_clauses.len() + 1));
        params.push(Box::new(v.to_string()));
    }
    if let Some(v) = data.get("phase").and_then(|v| v.as_str()) {
        set_clauses.push(format!("phase = ?{}", set_clauses.len() + 1));
        params.push(Box::new(v.to_string()));
    }
    if let Some(v) = data.get("sortOrder").and_then(|v| v.as_i64()) {
        set_clauses.push(format!("sort_order = ?{}", set_clauses.len() + 1));
        params.push(Box::new(v));
    }

    // Add optional f64 fields (finance numbers)
    if let Some(v) = data.get("budgetHours").and_then(|v| v.as_f64()) {
        println!("[Finance] budgetHours = {}", v);
        set_clauses.push(format!("budget_hours = ?{}", set_clauses.len() + 1));
        params.push(Box::new(v));
    }
    if let Some(v) = data.get("actualHours").and_then(|v| v.as_f64()) {
        println!("[Finance] actualHours = {}", v);
        set_clauses.push(format!("actual_hours = ?{}", set_clauses.len() + 1));
        params.push(Box::new(v));
    }
    if let Some(v) = data.get("progressPercent").and_then(|v| v.as_f64()) {
        println!("[Finance] progressPercent = {}", v);
        set_clauses.push(format!("progress_percent = ?{}", set_clauses.len() + 1));
        params.push(Box::new(v));
    }

    // Add optional string/date fields
    if let Some(v) = data.get("ownerUserId").and_then(|v| v.as_str()) {
        set_clauses.push(format!("owner_user_id = ?{}", set_clauses.len() + 1));
        params.push(Box::new(v.to_string()));
    }
    if let Some(v) = data.get("targetDate").and_then(|v| v.as_i64()) {
        set_clauses.push(format!("target_date = ?{}", set_clauses.len() + 1));
        params.push(Box::new(v));
    }
    if let Some(v) = data.get("notes").and_then(|v| v.as_str()) {
        set_clauses.push(format!("notes = ?{}", set_clauses.len() + 1));
        params.push(Box::new(v.to_string()));
    }

    // Add ID at the end
    params.push(Box::new(id.clone()));

    let query = format!(
        "UPDATE project_finance_rows SET {} WHERE id = ?{}",
        set_clauses.join(", "),
        params.len()
    );
    println!(
        "[Finance] UPDATE QUERY: {}, params count: {}",
        query,
        params.len()
    );

    let params_refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|p| p.as_ref()).collect();
    let affected = conn
        .execute(&query, params_refs.as_slice())
        .map_err(|e| e.to_string())?;

    // 0 rows affected != success — the same rule every delete and `task_update`
    // already enforce. A fabricated/nonexistent id used to leave the row
    // untouched while the executor still reported "Finance row updated."
    if affected == 0 {
        return Err(format!("Finance row {} not found", id));
    }

    // Read the STORED row back with the SAME connection: `finance_row_get` would
    // deadlock on the non-reentrant connection guard, and returning the request
    // payload (as this used to) fabricated a row for a write that may not have
    // matched. The caller is handed what is actually on disk.
    conn.query_row(
        "SELECT id, project_id, code, name, division, phase, sort_order,
                budget_hours, actual_hours, progress_percent, owner_user_id,
                target_date, notes, created_at, updated_at
         FROM project_finance_rows WHERE id = ?1",
        params![id],
        |row| {
            Ok(FinanceRow {
                id: row.get(0)?,
                project_id: row.get(1)?,
                code: row.get(2)?,
                name: row.get(3)?,
                division: row.get(4)?,
                phase: row.get(5)?,
                sort_order: row.get(6)?,
                budget_hours: row.get(7)?,
                actual_hours: row.get(8)?,
                progress_percent: row.get(9)?,
                owner_user_id: row.get(10)?,
                target_date: row.get(11)?,
                notes: row.get(12)?,
                created_at: row.get(13)?,
                updated_at: row.get(14)?,
            })
        },
    )
    .map_err(|e| e.to_string())
}

#[command]
pub fn finance_row_delete(id: String) -> Result<usize, String> {
    // Rows affected — 0 rows affected != success.
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    conn.execute(
        "DELETE FROM project_finance_rows WHERE id = ?1",
        params![id],
    )
    .map_err(|e| e.to_string())
}

#[command]
pub fn finance_row_get_summary(project_id: String) -> Result<FinanceRowSummary, String> {
    println!("[Finance] Get summary for project: {}", project_id);
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut stmt = conn
        .prepare(
            "SELECT budget_hours, actual_hours, progress_percent 
                  FROM project_finance_rows WHERE project_id = ?1",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map(params![project_id], |row| {
            Ok((
                row.get::<_, f64>(0)?,
                row.get::<_, f64>(1)?,
                row.get::<_, f64>(2)?,
            ))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    let mut total_budget = 0.0;
    let mut total_actual = 0.0;
    let mut total_earned = 0.0;
    let mut weighted_progress_numerator = 0.0;
    let mut healthy = 0;
    let mut warning = 0;
    let mut critical = 0;

    for (budget, actual, progress) in rows {
        total_budget += budget;
        total_actual += actual;

        let earned = budget * (progress / 100.0);
        total_earned += earned;

        let cpi = calculate_cpi(earned, actual);
        let eac = calculate_eac(budget, cpi);
        let variance = eac - budget;
        let variance_pct = if budget > 0.0 {
            (variance / budget) * 100.0
        } else {
            0.0
        };

        // Weighted progress calculation (this is correct)
        if total_budget > 0.0 {
            weighted_progress_numerator += progress * budget;
        }

        // Risk status
        let risk = get_risk_status(cpi, variance_pct, progress, actual, budget);
        match risk.as_str() {
            "critical" => critical += 1,
            "warning" => warning += 1,
            _ => healthy += 1,
        }
    }

    let budget_ratio = safe_div(total_actual, total_budget) * 100.0;
    let weighted_progress = safe_div(weighted_progress_numerator, total_budget);

    // Portfolio-style aggregate CPI: Total EV / Total AC
    // This is the correct formula: sum(earned_hours) / sum(actual_hours)
    let summary_cpi = safe_div(total_earned, total_actual);

    // EAC = Total Budget / CPI (when CPI > 0)
    let total_eac = calculate_eac(total_budget, summary_cpi);
    let total_variance = total_eac - total_budget;

    Ok(FinanceRowSummary {
        total_budget_hours: total_budget,
        total_actual_hours: total_actual,
        budget_ratio_percent: budget_ratio,
        weighted_progress,
        weighted_cpi: summary_cpi,
        total_eac_hours: total_eac,
        total_variance_hours: total_variance,
        risk_row_count: critical + warning,
        healthy_count: healthy,
        warning_count: warning,
        critical_count: critical,
    })
}


// ============================================================================
// DELIVERABLE COMMANDS (Afurðir Production)
// ============================================================================

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct Deliverable {
    pub id: String,
    #[serde(rename = "projectId")]
    pub project_id: String,
    #[serde(rename = "financeRowId")]
    pub finance_row_id: Option<String>,
    pub code: Option<String>,
    pub title: String,
    pub description: Option<String>,
    pub r#type: String,
    pub division: Option<String>,
    pub phase: Option<String>,
    pub status: String,
    pub priority: String,
    #[serde(rename = "plannedStart")]
    pub planned_start: Option<i64>,
    #[serde(rename = "plannedDue")]
    pub planned_due: Option<i64>,
    #[serde(rename = "actualCompletedAt")]
    pub actual_completed_at: Option<i64>,
    #[serde(rename = "ownerUserId")]
    pub owner_user_id: Option<String>,
    #[serde(rename = "plannedHours")]
    pub planned_hours: f64,
    #[serde(rename = "actualHours")]
    pub actual_hours: f64,
    #[serde(rename = "revisionCount")]
    pub revision_count: i32,
    #[serde(rename = "approvalStatus")]
    pub approval_status: String,
    pub notes: Option<String>,
    #[serde(rename = "metadataJson")]
    pub metadata_json: Option<String>,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct DeliverableSummary {
    pub total: i32,
    pub planned: i32,
    pub in_progress: i32,
    pub internal_review: i32,
    pub external_review: i32,
    pub revision_required: i32,
    pub approved: i32,
    pub delivered: i32,
    pub cancelled: i32,
    pub overdue: i32,
    pub over_hours: i32,
    pub revisions_pending: i32,
}

#[command]
pub fn deliverable_create(data: serde_json::Value) -> Result<Deliverable, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let id = Uuid::new_v4().to_string();

    let project_id = data
        .get("projectId")
        .and_then(|v| v.as_str())
        .ok_or("projectId is required")?
        .to_string();

    let title = data
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("Untitled Deliverable")
        .to_string();

    println!(
        "[Deliverables] Create '{}' for project: {}",
        title, project_id
    );

    let deliverable_type = data
        .get("type")
        .and_then(|v| v.as_str())
        .unwrap_or("other")
        .to_string();

    let deliverable = Deliverable {
        id: id.clone(),
        project_id,
        finance_row_id: data
            .get("financeRowId")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        code: data
            .get("code")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        title,
        description: data
            .get("description")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        r#type: deliverable_type,
        division: data
            .get("division")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        phase: data
            .get("phase")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        status: data
            .get("status")
            .and_then(|v| v.as_str())
            .unwrap_or("planned")
            .to_string(),
        priority: data
            .get("priority")
            .and_then(|v| v.as_str())
            .unwrap_or("medium")
            .to_string(),
        planned_start: data.get("plannedStart").and_then(|v| v.as_i64()),
        planned_due: data.get("plannedDue").and_then(|v| v.as_i64()),
        actual_completed_at: data.get("actualCompletedAt").and_then(|v| v.as_i64()),
        owner_user_id: data
            .get("ownerUserId")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        planned_hours: data
            .get("plannedHours")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0),
        actual_hours: data
            .get("actualHours")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0),
        revision_count: data
            .get("revisionCount")
            .and_then(|v| v.as_i64())
            .unwrap_or(0) as i32,
        approval_status: data
            .get("approvalStatus")
            .and_then(|v| v.as_str())
            .unwrap_or("pending")
            .to_string(),
        notes: data
            .get("notes")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        metadata_json: data
            .get("metadataJson")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        created_at: now,
        updated_at: now,
    };

    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    conn.execute(
        "INSERT INTO project_deliverables 
         (id, project_id, finance_row_id, code, title, description, type, division, phase, 
          status, priority, planned_start, planned_due, actual_completed_at, owner_user_id,
          planned_hours, actual_hours, revision_count, approval_status, notes, metadata_json,
          created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, 
                 ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23)",
        params![
            deliverable.id,
            deliverable.project_id,
            deliverable.finance_row_id,
            deliverable.code,
            deliverable.title,
            deliverable.description,
            deliverable.r#type,
            deliverable.division,
            deliverable.phase,
            deliverable.status,
            deliverable.priority,
            deliverable.planned_start,
            deliverable.planned_due,
            deliverable.actual_completed_at,
            deliverable.owner_user_id,
            deliverable.planned_hours,
            deliverable.actual_hours,
            deliverable.revision_count,
            deliverable.approval_status,
            deliverable.notes,
            deliverable.metadata_json,
            deliverable.created_at,
            deliverable.updated_at
        ],
    )
    .map_err(|e| e.to_string())?;

    Ok(deliverable)
}

#[command]
pub fn deliverable_list(project_id: String) -> Result<Vec<Deliverable>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut stmt = conn
        .prepare("SELECT id, project_id, finance_row_id, code, title, description, type,
                         division, phase, status, priority, planned_start, planned_due,
                         actual_completed_at, owner_user_id, planned_hours, actual_hours,
                         revision_count, approval_status, notes, metadata_json, created_at, updated_at
                  FROM project_deliverables WHERE project_id = ?1 ORDER BY planned_due, title")
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map(params![project_id], |row| {
            Ok(Deliverable {
                id: row.get(0)?,
                project_id: row.get(1)?,
                finance_row_id: row.get(2)?,
                code: row.get(3)?,
                title: row.get(4)?,
                description: row.get(5)?,
                r#type: row.get(6)?,
                division: row.get(7)?,
                phase: row.get(8)?,
                status: row.get(9)?,
                priority: row.get(10)?,
                planned_start: row.get(11)?,
                planned_due: row.get(12)?,
                actual_completed_at: row.get(13)?,
                owner_user_id: row.get(14)?,
                planned_hours: row.get(15)?,
                actual_hours: row.get(16)?,
                revision_count: row.get(17)?,
                approval_status: row.get(18)?,
                notes: row.get(19)?,
                metadata_json: row.get(20)?,
                created_at: row.get(21)?,
                updated_at: row.get(22)?,
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    Ok(rows)
}

#[command]
pub fn deliverable_get(id: String) -> Result<Deliverable, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let row = conn
        .query_row(
            "SELECT id, project_id, finance_row_id, code, title, description, type,
                    division, phase, status, priority, planned_start, planned_due,
                    actual_completed_at, owner_user_id, planned_hours, actual_hours,
                    revision_count, approval_status, notes, metadata_json, created_at, updated_at
             FROM project_deliverables WHERE id = ?1",
            params![id],
            |row| {
                Ok(Deliverable {
                    id: row.get(0)?,
                    project_id: row.get(1)?,
                    finance_row_id: row.get(2)?,
                    code: row.get(3)?,
                    title: row.get(4)?,
                    description: row.get(5)?,
                    r#type: row.get(6)?,
                    division: row.get(7)?,
                    phase: row.get(8)?,
                    status: row.get(9)?,
                    priority: row.get(10)?,
                    planned_start: row.get(11)?,
                    planned_due: row.get(12)?,
                    actual_completed_at: row.get(13)?,
                    owner_user_id: row.get(14)?,
                    planned_hours: row.get(15)?,
                    actual_hours: row.get(16)?,
                    revision_count: row.get(17)?,
                    approval_status: row.get(18)?,
                    notes: row.get(19)?,
                    metadata_json: row.get(20)?,
                    created_at: row.get(21)?,
                    updated_at: row.get(22)?,
                })
            },
        )
        .map_err(|e| e.to_string())?;

    Ok(row)
}

#[command]
pub fn deliverable_update(id: String, data: serde_json::Value) -> Result<Deliverable, String> {
    println!("[Deliverables] UPDATE START - id: {}, data: {:?}", id, data);
    let now = chrono::Utc::now().timestamp_millis();

    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    // Build dynamic update query
    let mut set_clauses: Vec<String> = vec!["updated_at = ?1".to_string()];
    let mut params: Vec<Box<dyn rusqlite::ToSql>> = vec![Box::new(now)];

    // Add optional string fields (inline expansion to avoid macro issues)
    if let Some(v) = data.get("title").and_then(|v| v.as_str()) {
        set_clauses.push(format!("title = ?{}", set_clauses.len() + 1));
        params.push(Box::new(v.to_string()));
    }
    if let Some(v) = data.get("code").and_then(|v| v.as_str()) {
        set_clauses.push(format!("code = ?{}", set_clauses.len() + 1));
        params.push(Box::new(v.to_string()));
    }
    if let Some(v) = data.get("description").and_then(|v| v.as_str()) {
        set_clauses.push(format!("description = ?{}", set_clauses.len() + 1));
        params.push(Box::new(v.to_string()));
    }
    if let Some(v) = data.get("type").and_then(|v| v.as_str()) {
        set_clauses.push(format!("type = ?{}", set_clauses.len() + 1));
        params.push(Box::new(v.to_string()));
    }
    if let Some(v) = data.get("division").and_then(|v| v.as_str()) {
        set_clauses.push(format!("division = ?{}", set_clauses.len() + 1));
        params.push(Box::new(v.to_string()));
    }
    if let Some(v) = data.get("phase").and_then(|v| v.as_str()) {
        set_clauses.push(format!("phase = ?{}", set_clauses.len() + 1));
        params.push(Box::new(v.to_string()));
    }
    if let Some(v) = data.get("status").and_then(|v| v.as_str()) {
        set_clauses.push(format!("status = ?{}", set_clauses.len() + 1));
        params.push(Box::new(v.to_string()));
    }
    if let Some(v) = data.get("priority").and_then(|v| v.as_str()) {
        set_clauses.push(format!("priority = ?{}", set_clauses.len() + 1));
        params.push(Box::new(v.to_string()));
    }
    if let Some(v) = data.get("ownerUserId").and_then(|v| v.as_str()) {
        set_clauses.push(format!("owner_user_id = ?{}", set_clauses.len() + 1));
        params.push(Box::new(v.to_string()));
    }
    if let Some(v) = data.get("financeRowId").and_then(|v| v.as_str()) {
        set_clauses.push(format!("finance_row_id = ?{}", set_clauses.len() + 1));
        params.push(Box::new(v.to_string()));
    }

    // Add optional i64 fields (dates)
    if let Some(v) = data.get("plannedStart").and_then(|v| v.as_i64()) {
        set_clauses.push(format!("planned_start = ?{}", set_clauses.len() + 1));
        params.push(Box::new(v));
    }
    if let Some(v) = data.get("plannedDue").and_then(|v| v.as_i64()) {
        set_clauses.push(format!("planned_due = ?{}", set_clauses.len() + 1));
        params.push(Box::new(v));
    }
    if let Some(v) = data.get("actualCompletedAt").and_then(|v| v.as_i64()) {
        set_clauses.push(format!("actual_completed_at = ?{}", set_clauses.len() + 1));
        params.push(Box::new(v));
    }

    // Add optional f64 fields (hours)
    if let Some(v) = data.get("plannedHours").and_then(|v| v.as_f64()) {
        set_clauses.push(format!("planned_hours = ?{}", set_clauses.len() + 1));
        params.push(Box::new(v));
    }
    if let Some(v) = data.get("actualHours").and_then(|v| v.as_f64()) {
        set_clauses.push(format!("actual_hours = ?{}", set_clauses.len() + 1));
        params.push(Box::new(v));
    }

    // Add ID at the end
    params.push(Box::new(id.clone()));

    let query = format!(
        "UPDATE project_deliverables SET {} WHERE id = ?{}",
        set_clauses.join(", "),
        params.len()
    );

    let params_refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|p| p.as_ref()).collect();
    conn.execute(&query, params_refs.as_slice())
        .map_err(|e| e.to_string())?;

    // Fetch the updated deliverable directly instead of calling deliverable_get (avoids deadlock)
    let row = conn
        .query_row(
            "SELECT id, project_id, finance_row_id, code, title, description, type,
                    division, phase, status, priority, planned_start, planned_due,
                    actual_completed_at, owner_user_id, planned_hours, actual_hours,
                    revision_count, approval_status, notes, metadata_json, created_at, updated_at
             FROM project_deliverables WHERE id = ?1",
            params![id],
            |row| {
                Ok(Deliverable {
                    id: row.get(0)?,
                    project_id: row.get(1)?,
                    finance_row_id: row.get(2)?,
                    code: row.get(3)?,
                    title: row.get(4)?,
                    description: row.get(5)?,
                    r#type: row.get(6)?,
                    division: row.get(7)?,
                    phase: row.get(8)?,
                    status: row.get(9)?,
                    priority: row.get(10)?,
                    planned_start: row.get(11)?,
                    planned_due: row.get(12)?,
                    actual_completed_at: row.get(13)?,
                    owner_user_id: row.get(14)?,
                    planned_hours: row.get(15)?,
                    actual_hours: row.get(16)?,
                    revision_count: row.get(17)?,
                    approval_status: row.get(18)?,
                    notes: row.get(19)?,
                    metadata_json: row.get(20)?,
                    created_at: row.get(21)?,
                    updated_at: row.get(22)?,
                })
            },
        )
        .map_err(|e| e.to_string())?;

    Ok(row)
}

#[command]
pub fn deliverable_delete(id: String) -> Result<usize, String> {
    // Rows affected — 0 rows affected != success.
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    conn.execute(
        "DELETE FROM project_deliverables WHERE id = ?1",
        params![id],
    )
    .map_err(|e| e.to_string())
}

#[command]
pub fn deliverable_get_summary(project_id: String) -> Result<DeliverableSummary, String> {
    println!("[Deliverables] Get summary for project: {}", project_id);
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let now = chrono::Utc::now().timestamp_millis();

    let mut stmt = conn
        .prepare("SELECT status, planned_due, planned_hours, actual_hours, revision_count, approval_status
                  FROM project_deliverables WHERE project_id = ?1")
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map(params![project_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<i64>>(1)?,
                row.get::<_, f64>(2)?,
                row.get::<_, f64>(3)?,
                row.get::<_, i32>(4)?,
                row.get::<_, String>(5)?,
            ))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    let mut summary = DeliverableSummary {
        total: 0,
        planned: 0,
        in_progress: 0,
        internal_review: 0,
        external_review: 0,
        revision_required: 0,
        approved: 0,
        delivered: 0,
        cancelled: 0,
        overdue: 0,
        over_hours: 0,
        revisions_pending: 0,
    };

    for (status, planned_due, planned_hrs, actual_hrs, revisions, approval) in rows {
        summary.total += 1;

        match status.as_str() {
            "planned" => summary.planned += 1,
            "in_progress" => summary.in_progress += 1,
            "internal_review" => summary.internal_review += 1,
            "external_review" => summary.external_review += 1,
            "revision_required" => summary.revision_required += 1,
            "approved" => summary.approved += 1,
            "delivered" => summary.delivered += 1,
            "cancelled" => summary.cancelled += 1,
            _ => {}
        }

        // Overdue check.
        //
        // The terminal set is `registerStatus.ts`'s — delivered | approved |
        // cancelled — which is the ONE definition the loop's urgency score, the
        // hand-over PDF, `isOverdueDeliverable` and the reminder condition all
        // read. This summary left `approved` out, so the dashboard counted
        // approved-and-past-due work as overdue on the same page that the
        // register's own badge called finished. Compared lowercased because the
        // column is free text (`Approved` is a value a model can write).
        if let Some(due) = planned_due {
            let terminal = matches!(status.to_lowercase().as_str(), "delivered" | "approved" | "cancelled");
            if due < now && !terminal {
                summary.overdue += 1;
            }
        }

        // Over hours check
        if actual_hrs > planned_hrs && planned_hrs > 0.0 {
            summary.over_hours += 1;
        }

        // Pending approval with revisions
        if approval == "pending" && revisions > 0 {
            summary.revisions_pending += 1;
        }
    }

    Ok(summary)
}


// ============================================================================
// COST ESTIMATE COMMANDS
// ============================================================================

#[command]
pub fn cost_estimate_create(data: serde_json::Value) -> Result<CostEstimate, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let id = Uuid::new_v4().to_string();
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let project_id: Option<String> = data
        .get("projectId")
        .and_then(|v| v.as_str())
        .and_then(|s| {
            let t = s.trim();
            if t.is_empty() || t == "null" || t == "none" {
                None
            } else {
                Some(t.to_string())
            }
        });

    let title = data
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("Untitled Estimate")
        .to_string();
    let version = data.get("version").and_then(|v| v.as_i64()).unwrap_or(1) as i32;
    let status = data
        .get("status")
        .and_then(|v| v.as_str())
        .unwrap_or("imported")
        .to_string();
    let currency = data
        .get("currency")
        .and_then(|v| v.as_str())
        .unwrap_or("ISK")
        .to_string();
    let grand_total = data
        .get("grandTotal")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0);
    let sheet_count = data.get("sheetCount").and_then(|v| v.as_i64()).unwrap_or(0) as i32;
    let row_count = data.get("rowCount").and_then(|v| v.as_i64()).unwrap_or(0) as i32;
    let item_count = data.get("itemCount").and_then(|v| v.as_i64()).unwrap_or(0) as i32;
    let data_json = data
        .get("dataJson")
        .map(|v| {
            if v.is_string() {
                v.as_str().unwrap().to_string()
            } else {
                v.to_string()
            }
        })
        .unwrap_or_else(|| "{}".to_string());
    let notes = data
        .get("notes")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    conn.execute(
        "INSERT INTO cost_estimates (id, project_id, title, version, status, currency, grand_total, sheet_count, row_count, item_count, data_json, notes, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
        rusqlite::params![
            &id, &project_id, &title, version, &status, &currency, grand_total,
            sheet_count, row_count, item_count, &data_json, &notes, now, now
        ],
    ).map_err(|e| e.to_string())?;

    Ok(CostEstimate {
        id,
        project_id,
        title,
        version,
        status,
        currency,
        grand_total,
        sheet_count,
        row_count,
        item_count,
        data_json,
        notes,
        created_at: now,
        updated_at: now,
    })
}

#[command]
pub fn cost_estimate_list(project_id: Option<String>) -> Result<Vec<CostEstimate>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let query = if project_id.is_some() {
        "SELECT id, project_id, title, version, status, currency, grand_total, sheet_count, row_count, item_count, data_json, notes, created_at, updated_at
         FROM cost_estimates WHERE project_id = ?1 ORDER BY updated_at DESC"
    } else {
        "SELECT id, project_id, title, version, status, currency, grand_total, sheet_count, row_count, item_count, data_json, notes, created_at, updated_at
         FROM cost_estimates ORDER BY updated_at DESC"
    };

    let mut stmt = conn.prepare(query).map_err(|e| e.to_string())?;

    let map_row = |row: &rusqlite::Row| -> rusqlite::Result<CostEstimate> {
        Ok(CostEstimate {
            id: row.get(0)?,
            project_id: row.get(1)?,
            title: row.get(2)?,
            version: row.get(3)?,
            status: row.get(4)?,
            currency: row.get(5)?,
            grand_total: row.get(6)?,
            sheet_count: row.get(7)?,
            row_count: row.get(8)?,
            item_count: row.get(9)?,
            data_json: row.get(10)?,
            notes: row.get(11)?,
            created_at: row.get(12)?,
            updated_at: row.get(13)?,
        })
    };

    let results = if let Some(ref pid) = project_id {
        stmt.query_map([pid], map_row)
    } else {
        stmt.query_map([], map_row)
    }
    .map_err(|e| e.to_string())?;

    results
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

#[command]
pub fn cost_estimate_get(id: String) -> Result<Option<CostEstimate>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let result = conn.query_row(
        "SELECT id, project_id, title, version, status, currency, grand_total, sheet_count, row_count, item_count, data_json, notes, created_at, updated_at
         FROM cost_estimates WHERE id = ?1",
        rusqlite::params![&id],
        |row| Ok(CostEstimate {
            id: row.get(0)?,
            project_id: row.get(1)?,
            title: row.get(2)?,
            version: row.get(3)?,
            status: row.get(4)?,
            currency: row.get(5)?,
            grand_total: row.get(6)?,
            sheet_count: row.get(7)?,
            row_count: row.get(8)?,
            item_count: row.get(9)?,
            data_json: row.get(10)?,
            notes: row.get(11)?,
            created_at: row.get(12)?,
            updated_at: row.get(13)?,
        }),
    );

    match result {
        Ok(est) => Ok(Some(est)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[command]
pub fn cost_estimate_update(id: String, data: serde_json::Value) -> Result<CostEstimate, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    // Update provided fields
    if let Some(title) = data.get("title").and_then(|v| v.as_str()) {
        conn.execute(
            "UPDATE cost_estimates SET title = ?1, updated_at = ?2 WHERE id = ?3",
            rusqlite::params![title, now, &id],
        )
        .map_err(|e| e.to_string())?;
    }
    if let Some(status) = data.get("status").and_then(|v| v.as_str()) {
        conn.execute(
            "UPDATE cost_estimates SET status = ?1, updated_at = ?2 WHERE id = ?3",
            rusqlite::params![status, now, &id],
        )
        .map_err(|e| e.to_string())?;
    }
    if let Some(grand_total) = data.get("grandTotal").and_then(|v| v.as_f64()) {
        conn.execute(
            "UPDATE cost_estimates SET grand_total = ?1, updated_at = ?2 WHERE id = ?3",
            rusqlite::params![grand_total, now, &id],
        )
        .map_err(|e| e.to_string())?;
    }
    if let Some(notes) = data.get("notes").and_then(|v| v.as_str()) {
        conn.execute(
            "UPDATE cost_estimates SET notes = ?1, updated_at = ?2 WHERE id = ?3",
            rusqlite::params![notes, now, &id],
        )
        .map_err(|e| e.to_string())?;
    }
    if let Some(dj) = data.get("dataJson") {
        let dj_str = if dj.is_string() {
            dj.as_str().unwrap().to_string()
        } else {
            dj.to_string()
        };
        conn.execute(
            "UPDATE cost_estimates SET data_json = ?1, updated_at = ?2 WHERE id = ?3",
            rusqlite::params![&dj_str, now, &id],
        )
        .map_err(|e| e.to_string())?;
    }
    if let Some(v) = data.get("version").and_then(|v| v.as_i64()) {
        conn.execute(
            "UPDATE cost_estimates SET version = ?1, updated_at = ?2 WHERE id = ?3",
            rusqlite::params![v as i32, now, &id],
        )
        .map_err(|e| e.to_string())?;
    }
    // Update counts if provided
    if let Some(sc) = data.get("sheetCount").and_then(|v| v.as_i64()) {
        conn.execute(
            "UPDATE cost_estimates SET sheet_count = ?1 WHERE id = ?2",
            rusqlite::params![sc as i32, &id],
        )
        .map_err(|e| e.to_string())?;
    }
    if let Some(rc) = data.get("rowCount").and_then(|v| v.as_i64()) {
        conn.execute(
            "UPDATE cost_estimates SET row_count = ?1 WHERE id = ?2",
            rusqlite::params![rc as i32, &id],
        )
        .map_err(|e| e.to_string())?;
    }
    if let Some(ic) = data.get("itemCount").and_then(|v| v.as_i64()) {
        conn.execute(
            "UPDATE cost_estimates SET item_count = ?1 WHERE id = ?2",
            rusqlite::params![ic as i32, &id],
        )
        .map_err(|e| e.to_string())?;
    }

    cost_estimate_get(id)?.ok_or_else(|| "Estimate not found after update".to_string())
}

#[command]
pub fn cost_estimate_delete(id: String) -> Result<usize, String> {
    // Rows affected — 0 rows affected != success.
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    conn.execute(
        "DELETE FROM cost_estimates WHERE id = ?1",
        rusqlite::params![&id],
    )
    .map_err(|e| e.to_string())
}


// ============================================================================
// ANALYTICS COMMANDS
// ============================================================================

#[command]
pub fn analytics_create(data: serde_json::Value) -> Result<CostAnalytics, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let id = Uuid::new_v4().to_string();

    let analytics = CostAnalytics {
        id: id.clone(),
        project_id: data
            .get("projectId")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        estimate_id: data
            .get("estimateId")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        period_start: data
            .get("periodStart")
            .and_then(|v| v.as_i64())
            .unwrap_or(now),
        period_end: data
            .get("periodEnd")
            .and_then(|v| v.as_i64())
            .unwrap_or(now),
        budget_amount: data
            .get("budgetAmount")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0),
        actual_amount: data
            .get("actualAmount")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0),
        variance_amount: data
            .get("varianceAmount")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0),
        variance_percentage: data
            .get("variancePercentage")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0),
        category: data
            .get("category")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        created_at: now,
        updated_at: now,
    };

    database::execute(
        "INSERT INTO cost_analytics (id, project_id, estimate_id, period_start, period_end, budget_amount, actual_amount, variance_amount, variance_percentage, category, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
        &[&analytics.id, &analytics.project_id, &analytics.estimate_id, &analytics.period_start, &analytics.period_end, &analytics.budget_amount, &analytics.actual_amount, &analytics.variance_amount, &analytics.variance_percentage, &analytics.category, &analytics.created_at, &analytics.updated_at]
    ).map_err(|e| e.to_string())?;

    Ok(analytics)
}

#[command]
pub fn analytics_list(project_id: Option<String>) -> Result<Vec<CostAnalytics>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let query = if project_id.is_some() {
        "SELECT id, project_id, estimate_id, period_start, period_end, budget_amount, actual_amount, variance_amount, variance_percentage, category, created_at, updated_at
         FROM cost_analytics WHERE project_id = ?1 ORDER BY period_end DESC"
    } else {
        "SELECT id, project_id, estimate_id, period_start, period_end, budget_amount, actual_amount, variance_amount, variance_percentage, category, created_at, updated_at
         FROM cost_analytics ORDER BY period_end DESC"
    };

    let mut stmt = conn.prepare(query).map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], |row| {
            Ok(CostAnalytics {
                id: row.get(0)?,
                project_id: row.get(1)?,
                estimate_id: row.get(2)?,
                period_start: row.get(3)?,
                period_end: row.get(4)?,
                budget_amount: row.get(5)?,
                actual_amount: row.get(6)?,
                variance_amount: row.get(7)?,
                variance_percentage: row.get(8)?,
                category: row.get(9)?,
                created_at: row.get(10)?,
                updated_at: row.get(11)?,
            })
        })
        .map_err(|e| e.to_string())?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

#[command]
pub fn analytics_get(id: String) -> Result<Option<CostAnalytics>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut stmt = conn.prepare(
        "SELECT id, project_id, estimate_id, period_start, period_end, budget_amount, actual_amount, variance_amount, variance_percentage, category, created_at, updated_at
         FROM cost_analytics WHERE id = ?1"
    ).map_err(|e| e.to_string())?;

    let result = stmt.query_row([&id], |row| {
        Ok(CostAnalytics {
            id: row.get(0)?,
            project_id: row.get(1)?,
            estimate_id: row.get(2)?,
            period_start: row.get(3)?,
            period_end: row.get(4)?,
            budget_amount: row.get(5)?,
            actual_amount: row.get(6)?,
            variance_amount: row.get(7)?,
            variance_percentage: row.get(8)?,
            category: row.get(9)?,
            created_at: row.get(10)?,
            updated_at: row.get(11)?,
        })
    });

    match result {
        Ok(analytics) => Ok(Some(analytics)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[command]
pub fn analytics_calculate_variance(project_id: String) -> Result<Vec<CostAnalytics>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    // Get all estimates for the project
    let estimates: Vec<CostEstimate> = {
        let mut stmt = conn.prepare(
            "SELECT id, project_id, title, version, status, currency, grand_total, sheet_count, row_count, item_count, data_json, notes, created_at, updated_at
             FROM cost_estimates WHERE project_id = ?1 AND status = 'approved' ORDER BY version DESC"
        ).map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map([&project_id], |row| {
                Ok(CostEstimate {
                    id: row.get(0)?,
                    project_id: row.get(1)?,
                    title: row.get(2)?,
                    version: row.get(3)?,
                    status: row.get(4)?,
                    currency: row.get(5)?,
                    grand_total: row.get(6)?,
                    sheet_count: row.get(7)?,
                    row_count: row.get(8)?,
                    item_count: row.get(9)?,
                    data_json: row.get(10)?,
                    notes: row.get(11)?,
                    created_at: row.get(12)?,
                    updated_at: row.get(13)?,
                })
            })
            .map_err(|e| e.to_string())?;

        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?
    };

    let mut analytics = Vec::new();
    let now = chrono::Utc::now().timestamp_millis();

    for estimate in estimates {
        // Calculate variance (simplified: budget vs estimate total)
        // In a real implementation, this would compare against actual project expenses
        let budget_amount = estimate.grand_total;
        let actual_amount = 0.0; // Placeholder - would come from expense tracking
        let variance_amount = actual_amount - budget_amount;
        let variance_percentage = if budget_amount != 0.0 {
            (variance_amount / budget_amount) * 100.0
        } else {
            0.0
        };

        let analytic = CostAnalytics {
            id: Uuid::new_v4().to_string(),
            project_id: Some(project_id.clone()),
            estimate_id: Some(estimate.id),
            period_start: estimate.created_at,
            period_end: now,
            budget_amount,
            actual_amount,
            variance_amount,
            variance_percentage,
            category: Some("estimate_vs_actual".to_string()),
            created_at: now,
            updated_at: now,
        };

        // Insert into database
        database::execute(
            "INSERT INTO cost_analytics (id, project_id, estimate_id, period_start, period_end, budget_amount, actual_amount, variance_amount, variance_percentage, category, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            &[&analytic.id, &analytic.project_id, &analytic.estimate_id, &analytic.period_start, &analytic.period_end, &analytic.budget_amount, &analytic.actual_amount, &analytic.variance_amount, &analytic.variance_percentage, &analytic.category, &analytic.created_at, &analytic.updated_at]
        ).map_err(|e| e.to_string())?;

        analytics.push(analytic);
    }

    Ok(analytics)
}


// ============================================================================
// PERFORMANCE METRICS — AI response time tracking and health monitoring
// ============================================================================

#[command]
pub fn performance_metric_create(data: serde_json::Value) -> Result<PerformanceMetric, String> {
    let guard = database::get_connection();
    let _conn = guard.as_ref().ok_or("Database not initialized")?;

    let now = chrono::Utc::now().timestamp_millis();

    let metric = PerformanceMetric {
        id: Uuid::new_v4().to_string(),
        timestamp: data
            .get("timestamp")
            .and_then(|v| v.as_i64())
            .unwrap_or(now),
        metric_type: data
            .get("metricType")
            .or_else(|| data.get("metric_type"))
            .and_then(|v| v.as_str())
            .ok_or("metricType is required")?
            .to_string(),
        value: data
            .get("value")
            .and_then(|v| v.as_f64())
            .ok_or("value is required")?,
        metadata_json: Some(
            data.get("metadata")
                .map(|v| v.to_string())
                .unwrap_or_else(|| "{}".to_string()),
        ),
        session_id: data
            .get("sessionId")
            .or_else(|| data.get("session_id"))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
    };

    // Insert into database
    database::execute(
        "INSERT INTO performance_metrics (id, timestamp, metric_type, value, metadata_json, session_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        &[&metric.id, &metric.timestamp, &metric.metric_type, &metric.value, &metric.metadata_json, &metric.session_id]
    ).map_err(|e| e.to_string())?;

    Ok(metric)
}

#[command]
pub fn performance_metric_list(
    metric_type: Option<String>,
    limit: Option<i32>,
    since_timestamp: Option<i64>,
) -> Result<Vec<PerformanceMetric>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut query = "SELECT id, timestamp, metric_type, value, metadata_json, session_id FROM performance_metrics".to_string();
    let mut conditions = Vec::new();
    let mut params: Vec<&dyn rusqlite::ToSql> = Vec::new();

    if let Some(mt) = &metric_type {
        conditions.push("metric_type = ?".to_string());
        params.push(mt);
    }

    let ts_string;
    if let Some(ts) = since_timestamp {
        conditions.push("timestamp >= ?".to_string());
        ts_string = ts.to_string();
        params.push(&ts_string);
    }

    if !conditions.is_empty() {
        query.push_str(&format!(" WHERE {}", conditions.join(" AND ")));
    }

    query.push_str(" ORDER BY timestamp DESC");

    if let Some(l) = limit {
        query.push_str(&format!(" LIMIT {}", l));
    }

    let mut stmt = conn.prepare(&query).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(&params[..], |row| {
            Ok(PerformanceMetric {
                id: row.get(0)?,
                timestamp: row.get(1)?,
                metric_type: row.get(2)?,
                value: row.get(3)?,
                metadata_json: row.get(4)?,
                session_id: row.get(5)?,
            })
        })
        .map_err(|e| e.to_string())?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

#[command]
pub fn performance_metric_analytics(
    metric_type: String,
    hours_back: Option<i32>,
) -> Result<serde_json::Value, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let hours = hours_back.unwrap_or(24);
    let cutoff_timestamp = chrono::Utc::now().timestamp_millis() - (hours as i64 * 60 * 60 * 1000);

    // Get metrics for the specified type and time range
    let metrics: Vec<PerformanceMetric> = {
        let mut stmt = conn
            .prepare(
                "SELECT id, timestamp, metric_type, value, metadata_json, session_id
             FROM performance_metrics
             WHERE metric_type = ?1 AND timestamp >= ?2
             ORDER BY timestamp ASC",
            )
            .map_err(|e| e.to_string())?;

        let cutoff_str = cutoff_timestamp.to_string();
        let rows = stmt
            .query_map([&metric_type, &cutoff_str], |row| {
                Ok(PerformanceMetric {
                    id: row.get(0)?,
                    timestamp: row.get(1)?,
                    metric_type: row.get(2)?,
                    value: row.get(3)?,
                    metadata_json: row.get(4)?,
                    session_id: row.get(5)?,
                })
            })
            .map_err(|e| e.to_string())?;

        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?
    };

    if metrics.is_empty() {
        return Ok(serde_json::json!({
            "count": 0,
            "average": 0.0,
            "min": 0.0,
            "max": 0.0,
            "p95": 0.0,
            "trend": "insufficient_data"
        }));
    }

    let values: Vec<f64> = metrics.iter().map(|m| m.value).collect();
    let count = values.len() as f64;
    let sum: f64 = values.iter().sum();
    let average = sum / count;

    let min = values.iter().fold(f64::INFINITY, |a, &b| a.min(b));
    let max = values.iter().fold(f64::NEG_INFINITY, |a, &b| a.max(b));

    // Calculate P95 (95th percentile)
    let mut sorted_values = values.clone();
    sorted_values.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let p95_index = ((sorted_values.len() - 1) as f64 * 0.95) as usize;
    let p95 = sorted_values[p95_index];

    // Calculate trend (comparing first half vs second half)
    let midpoint = values.len() / 2;
    let first_half_avg: f64 = values[..midpoint].iter().sum::<f64>() / midpoint as f64;
    let second_half_avg: f64 =
        values[midpoint..].iter().sum::<f64>() / (values.len() - midpoint) as f64;
    let trend = if second_half_avg > first_half_avg * 1.1 {
        "increasing"
    } else if second_half_avg < first_half_avg * 0.9 {
        "decreasing"
    } else {
        "stable"
    };

    Ok(serde_json::json!({
        "count": values.len(),
        "average": average,
        "min": min,
        "max": max,
        "p95": p95,
        "trend": trend,
        "timeRangeHours": hours
    }))
}

#[command]
pub fn performance_metric_health_check() -> Result<serde_json::Value, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let one_hour_ago = chrono::Utc::now().timestamp_millis() - (60 * 60 * 1000);

    // Check response times
    let response_time_stats: Option<serde_json::Value> = {
        let result: Result<Option<serde_json::Value>, _> = conn.query_row(
            "SELECT json_object(
                'count', COUNT(*),
                'avg', AVG(value),
                'p95', (
                    SELECT value FROM performance_metrics
                    WHERE metric_type = 'ai_response_time' AND timestamp >= ?1
                    ORDER BY value ASC
                    LIMIT 1 OFFSET CAST(COUNT(*) * 0.95 AS INTEGER)
                )
            ) FROM performance_metrics
            WHERE metric_type = 'ai_response_time' AND timestamp >= ?1",
            [one_hour_ago.to_string()],
            |row| {
                let stats_str: String = row.get(0)?;
                Ok(serde_json::from_str::<serde_json::Value>(&stats_str).ok())
            },
        );

        match result {
            Ok(stats) => stats,
            Err(_) => None,
        }
    };

    // Check error rates
    let error_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM performance_metrics
         WHERE metric_type = 'ai_error' AND timestamp >= ?1",
            [one_hour_ago],
            |row| row.get(0),
        )
        .unwrap_or(0);

    let total_requests: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM performance_metrics
         WHERE metric_type IN ('ai_response_time', 'ai_error') AND timestamp >= ?1",
            [one_hour_ago],
            |row| row.get(0),
        )
        .unwrap_or(0);

    let error_rate = if total_requests > 0 {
        (error_count as f64) / (total_requests as f64) * 100.0
    } else {
        0.0
    };

    // Determine health status
    let health_status = if error_rate > 10.0 {
        "critical"
    } else if error_rate > 5.0 {
        "warning"
    } else {
        "healthy"
    };

    Ok(serde_json::json!({
        "status": health_status,
        "responseTimeStats": response_time_stats,
        "errorRate": error_rate,
        "totalRequests": total_requests,
        "errorCount": error_count,
        "timestamp": chrono::Utc::now().timestamp_millis()
    }))
}

#[cfg(test)]
mod finance_row_update_tests {
    //! v3.79.20 MEDIUM-1 — `finance_row_update` used to discard its affected-row
    //! count and fabricate a `FinanceRow` from the REQUEST payload, so a
    //! nonexistent/fabricated id reported success while nothing was written.
    //! These drive the real command against a real on-disk SQLite.
    use super::*;
    use crate::database;

    fn init_test_db(name: &str) -> String {
        let path_buf =
            std::env::temp_dir().join(format!("gn_finance_update_{}_{}.db", name, std::process::id()));
        let path = path_buf.to_str().unwrap().to_string();
        let _ = std::fs::remove_file(&path);
        database::init_database(&path).expect("init db");
        // `project_finance_rows.project_id` is a real foreign key.
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.execute(
            "INSERT OR IGNORE INTO projects (id, name, status, created_at, updated_at) VALUES ('proj-1','Test','active',0,0)",
            [],
        )
        .unwrap();
        drop(guard);
        path
    }

    #[test]
    fn update_affects_a_real_row_and_reads_it_back() {
        let _path = init_test_db("real");
        let created = finance_row_create(serde_json::json!({
            "projectId": "proj-1",
            "name": "Honnun",
            "budgetHours": 100.0,
            "actualHours": 10.0
        }))
        .expect("create");

        let updated = finance_row_update(
            created.id.clone(),
            serde_json::json!({ "name": "Honnun 2", "budgetHours": 42.0 }),
        )
        .expect("update");

        assert_eq!(updated.id, created.id);
        assert_eq!(updated.project_id, "proj-1");
        assert_eq!(updated.name, "Honnun 2");
        assert_eq!(updated.budget_hours, 42.0);
        // The STORED row comes back, not the request payload: `actualHours` was
        // not in the update and must survive.
        assert_eq!(updated.actual_hours, 10.0);
    }

    #[test]
    fn update_of_a_fabricated_id_is_an_error_not_a_success() {
        let _path = init_test_db("ghost");
        let result = finance_row_update(
            "00000000-0000-4000-8000-000000000000".to_string(),
            serde_json::json!({ "name": "Ghost" }),
        );
        assert!(
            result.is_err(),
            "0 rows affected must be an error, not a fabricated success"
        );
        assert!(result.unwrap_err().contains("not found"));
    }
}

