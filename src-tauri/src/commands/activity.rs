/**
 * Atlas Activity — ATLAS_EVOLUTION_PLAN.md Delivery 7.
 *
 * A durable, structured ledger of what Atlas actually DID or OBSERVED in the
 * background. It is not assistant prose and not debug tracing: every row is
 * written from a verified structural outcome (a Mission transition that
 * committed, a validated Skill result that a delivery decision called material,
 * an execution that failed and needs a person).
 *
 * Why a new table instead of an existing log:
 *   - `reportingLayer`'s action log is in-memory, capped at 1000 rows, loop-
 *     scoped, and cleared on restart — it answers "what did this cycle do", not
 *     "what has Atlas done recently".
 *   - `useAiAuditStore` exists for "what rows did Atlas create", with per-item
 *     undo. Its shape is creation-only.
 *   - `useLogStore` is technical diagnostics (`appError`), not a user ledger.
 *   - `scheduled_intents.result_summary` holds the LAST outcome of one
 *     commitment; it is neither append-oriented nor queryable as a timeline.
 * None of them carries an attention lifecycle or durable project scope, and
 * forcing Activity into one would mean a log whose semantics are wrong.
 *
 * Append-oriented by design: the EVENT is never rewritten. Only user state
 * (`seen_at` / `acknowledged_at`) and deterministic auto-resolution
 * (`resolved_at`) change afterwards, and those are separate columns.
 */

use crate::database;
use serde::{Deserialize, Serialize};
use tauri::command;

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct AtlasActivity {
    pub id: String,
    pub project_id: Option<String>,
    /// `mission` | `routine` | `watch` | `system`
    pub category: String,
    /// The canonical event type, e.g. `mission.needs_attention`.
    pub event_type: String,
    /// `info` | `attention` | `warning` | `error`
    pub severity: String,
    pub requires_attention: bool,
    pub title: String,
    pub summary: String,
    pub source_type: String,
    pub source_id: String,
    pub entity_type: String,
    pub entity_id: String,
    pub occurrence_id: String,
    pub correlation_id: String,
    /// Structural idempotency: `eventType|sourceId|occurrenceId`. UNIQUE.
    pub dedupe_key: String,
    /// Optional category-specific detail ONLY. Never core semantics.
    pub metadata: String,
    pub created_at: i64,
    pub seen_at: Option<i64>,
    pub acknowledged_at: Option<i64>,
    /// Set by deterministic auto-resolution (the issue provably cleared) —
    /// deliberately NOT the same thing as acknowledgement.
    pub resolved_at: Option<i64>,
    /// `''` | `delivered` | `delivery_failed`. Activity outlives delivery.
    pub delivery_state: String,
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn str_field(data: &serde_json::Value, key: &str, default: &str) -> String {
    data.get(key)
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| default.to_string())
}

fn map_activity(row: &rusqlite::Row) -> rusqlite::Result<AtlasActivity> {
    Ok(AtlasActivity {
        id: row.get("id")?,
        project_id: row.get("project_id")?,
        category: row.get("category")?,
        event_type: row.get("event_type")?,
        severity: row.get("severity")?,
        requires_attention: row.get::<_, i64>("requires_attention")? != 0,
        title: row.get("title")?,
        summary: row.get("summary")?,
        source_type: row.get("source_type")?,
        source_id: row.get("source_id")?,
        entity_type: row.get("entity_type")?,
        entity_id: row.get("entity_id")?,
        occurrence_id: row.get("occurrence_id")?,
        correlation_id: row.get("correlation_id")?,
        dedupe_key: row.get("dedupe_key")?,
        metadata: row.get("metadata")?,
        created_at: row.get("created_at")?,
        seen_at: row.get("seen_at")?,
        acknowledged_at: row.get("acknowledged_at")?,
        resolved_at: row.get("resolved_at")?,
        delivery_state: row.get("delivery_state")?,
    })
}

/// Record one Activity item.
///
/// Idempotent by `dedupe_key` — a structural key, never a fingerprint of
/// generated text. A duplicate delivery, a retried occurrence, a doubled event
/// or a UI refresh all collapse onto the same row, which is returned either way
/// so the caller can see exactly what happened.
#[command]
pub fn atlas_activity_create(data: serde_json::Value) -> Result<AtlasActivity, String> {
    let event_type = str_field(&data, "eventType", "");
    if event_type.is_empty() {
        return Err("eventType is required".to_string());
    }
    // Computed here if the caller did not, so the UNIQUE guarantee cannot be
    // side-stepped by an omitted field.
    let dedupe_key = {
        let supplied = str_field(&data, "dedupeKey", "");
        if !supplied.is_empty() {
            supplied
        } else {
            let source_id = str_field(&data, "sourceId", "");
            let occurrence_id = str_field(&data, "occurrenceId", "");
            format!("{}|{}|{}", event_type, source_id, occurrence_id)
        }
    };

    let now = now_ms();
    let activity = AtlasActivity {
        id: format!("act_{}_{}", now, uuid::Uuid::new_v4().simple()),
        project_id: data
            .get("projectId")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        category: str_field(&data, "category", "system"),
        event_type,
        severity: str_field(&data, "severity", "info"),
        requires_attention: data
            .get("requiresAttention")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
        title: str_field(&data, "title", ""),
        summary: str_field(&data, "summary", ""),
        source_type: str_field(&data, "sourceType", ""),
        source_id: str_field(&data, "sourceId", ""),
        entity_type: str_field(&data, "entityType", ""),
        entity_id: str_field(&data, "entityId", ""),
        occurrence_id: str_field(&data, "occurrenceId", ""),
        correlation_id: str_field(&data, "correlationId", ""),
        dedupe_key,
        metadata: match data.get("metadata") {
            Some(v) if v.is_string() => v.as_str().unwrap_or("{}").to_string(),
            Some(v) => v.to_string(),
            None => "{}".to_string(),
        },
        created_at: now,
        seen_at: None,
        acknowledged_at: None,
        resolved_at: None,
        delivery_state: str_field(&data, "deliveryState", ""),
    };

    database::execute(
        "INSERT OR IGNORE INTO atlas_activity (id, project_id, category, event_type, severity, requires_attention, title, summary, source_type, source_id, entity_type, entity_id, occurrence_id, correlation_id, dedupe_key, metadata, created_at, seen_at, acknowledged_at, resolved_at, delivery_state) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21)",
        &[
            &activity.id, &activity.project_id, &activity.category, &activity.event_type,
            &activity.severity, &activity.requires_attention, &activity.title, &activity.summary,
            &activity.source_type, &activity.source_id, &activity.entity_type, &activity.entity_id,
            &activity.occurrence_id, &activity.correlation_id, &activity.dedupe_key,
            &activity.metadata, &activity.created_at, &activity.seen_at,
            &activity.acknowledged_at, &activity.resolved_at, &activity.delivery_state,
        ],
    )
    .map_err(|e| e.to_string())?;

    // Return the row that is actually in the table — the new one, or the earlier
    // one this insert collapsed onto.
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    conn.query_row(
        "SELECT * FROM atlas_activity WHERE dedupe_key = ?1",
        [&activity.dedupe_key],
        map_activity,
    )
    .map_err(|e| e.to_string())
}

/// Activity for one project, or the whole workspace when `project_id` is absent.
/// `only_attention` returns the Inbox projection: unresolved items that require
/// attention — never a copied table, always this query.
#[command]
pub fn atlas_activity_list(
    project_id: Option<String>,
    only_attention: Option<bool>,
    include_resolved: Option<bool>,
    limit: Option<i64>,
) -> Result<Vec<AtlasActivity>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut sql = String::from("SELECT * FROM atlas_activity WHERE 1 = 1");
    if project_id.is_some() {
        sql.push_str(" AND project_id = ?1");
    }
    if only_attention.unwrap_or(false) {
        sql.push_str(" AND requires_attention = 1");
    }
    if !include_resolved.unwrap_or(true) {
        sql.push_str(" AND resolved_at IS NULL");
    }
    sql.push_str(" ORDER BY created_at DESC LIMIT ?2");

    let effective_limit = limit.unwrap_or(100).clamp(1, 500);
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let project = project_id.unwrap_or_default();
    let rows = stmt
        .query_map(rusqlite::params![project, effective_limit], map_activity)
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

/// Count unresolved attention items — cheap enough for a badge.
#[command]
pub fn atlas_activity_attention_count(project_id: Option<String>) -> Result<i64, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let count: i64 = match project_id {
        Some(pid) => conn.query_row(
            "SELECT COUNT(*) FROM atlas_activity WHERE requires_attention = 1 AND resolved_at IS NULL AND project_id = ?1",
            [pid],
            |r| r.get(0),
        ),
        None => conn.query_row(
            "SELECT COUNT(*) FROM atlas_activity WHERE requires_attention = 1 AND resolved_at IS NULL",
            [],
            |r| r.get(0),
        ),
    }
    .map_err(|e| e.to_string())?;
    Ok(count)
}

/// Mark everything currently visible as seen. Separate from acknowledgement:
/// "the user has looked at this list" is NOT "this still needs action".
#[command]
pub fn atlas_activity_mark_seen() -> Result<usize, String> {
    let now = now_ms();
    database::execute(
        "UPDATE atlas_activity SET seen_at = ?1 WHERE seen_at IS NULL",
        &[&now],
    )
    .map_err(|e| e.to_string())
}

/// The user has taken responsibility for this item. It changes NOTHING about the
/// underlying project state — it does not resolve an RFI, complete a Mission or
/// close a task.
#[command]
pub fn atlas_activity_acknowledge(id: String) -> Result<bool, String> {
    let now = now_ms();
    let rows = database::execute(
        "UPDATE atlas_activity SET acknowledged_at = ?1, seen_at = COALESCE(seen_at, ?1) WHERE id = ?2 AND acknowledged_at IS NULL",
        &[&now, &id],
    )
    .map_err(|e| e.to_string())?;
    Ok(rows > 0)
}

/// Deterministic auto-resolution: the issue provably cleared, so its attention
/// item leaves the Inbox. The historical row is untouched and stays visible.
/// Restricted to items produced by one source so it can never clear unrelated
/// attention by accident.
#[command]
pub fn atlas_activity_resolve_by_source(
    source_id: String,
    event_type: Option<String>,
) -> Result<usize, String> {
    if source_id.trim().is_empty() {
        return Err("sourceId is required".to_string());
    }
    let now = now_ms();
    match event_type {
        Some(et) => database::execute(
            "UPDATE atlas_activity SET resolved_at = ?1 WHERE source_id = ?2 AND event_type = ?3 AND requires_attention = 1 AND resolved_at IS NULL",
            &[&now, &source_id, &et],
        ),
        None => database::execute(
            "UPDATE atlas_activity SET resolved_at = ?1 WHERE source_id = ?2 AND requires_attention = 1 AND resolved_at IS NULL",
            &[&now, &source_id],
        ),
    }
    .map_err(|e| e.to_string())
}
