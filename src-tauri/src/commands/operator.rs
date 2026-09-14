//! Deferred intents and entity links — schema v25.
//!
//! These are the two capabilities that separated "an assistant that reports on a
//! project" from "an operator that runs one":
//!
//!   * **Deferred, conditional action.** Nothing in the app could act in the
//!     future. The only future-facing mechanism was the renderer's snooze
//!     service, which is the inverse — it hides a task from the agent. So
//!     "remind me Friday if this is still open" had nowhere to live.
//!
//!   * **Edges between registers.** The only cross-register links in the schema
//!     were `change_orders.linked_rfi_id` and `transmittals.linked_rfi_id`.
//!     There was no RFI-to-task link, so the impact of an answer on downstream
//!     work could only be inferred from prose, never derived.
//!
//! A fired intent is never deleted — it is marked `fired` with a
//! `result_summary`, so what the agent did in your absence stays auditable.

use crate::database;
use serde::{Deserialize, Serialize};
use tauri::command;

// ── Scheduled intents ────────────────────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct ScheduledIntent {
    pub id: String,
    pub project_id: Option<String>,
    /// `reminder` | `followup` | `check`
    pub kind: String,
    pub title: String,
    pub detail: String,
    /// When to evaluate the condition.
    pub fire_at: i64,
    /// `always` | `task_open` | `rfi_unanswered` | `deliverable_not_issued` | `event_upcoming`
    pub condition_type: String,
    /// The row the condition is about. Empty for `always`.
    pub condition_target_id: String,
    /// `notify` | `escalate_task` | `create_task`
    pub action: String,
    pub action_payload: String,
    /// `pending` | `fired` | `cancelled` | `expired`
    pub status: String,
    pub fired_at: Option<i64>,
    pub result_summary: String,
    pub created_at: i64,
    pub updated_at: i64,
}

fn map_intent(row: &rusqlite::Row) -> rusqlite::Result<ScheduledIntent> {
    Ok(ScheduledIntent {
        id: row.get("id")?,
        project_id: row.get("project_id")?,
        kind: row.get("kind")?,
        title: row.get("title")?,
        detail: row.get("detail")?,
        fire_at: row.get("fire_at")?,
        condition_type: row.get("condition_type")?,
        condition_target_id: row.get("condition_target_id")?,
        action: row.get("action")?,
        action_payload: row.get("action_payload")?,
        status: row.get("status")?,
        fired_at: row.get("fired_at")?,
        result_summary: row.get("result_summary")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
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

#[command]
pub fn scheduled_intent_create(data: serde_json::Value) -> Result<ScheduledIntent, String> {
    let now = now_ms();
    let fire_at = data
        .get("fireAt")
        .and_then(|v| v.as_i64())
        .ok_or("fireAt (epoch ms) is required")?;

    let intent = ScheduledIntent {
        id: format!("si_{}_{}", now, uuid::Uuid::new_v4().simple()),
        project_id: data
            .get("projectId")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        kind: str_field(&data, "kind", "reminder"),
        title: str_field(&data, "title", ""),
        detail: str_field(&data, "detail", ""),
        fire_at,
        condition_type: str_field(&data, "conditionType", "always"),
        condition_target_id: str_field(&data, "conditionTargetId", ""),
        action: str_field(&data, "action", "notify"),
        action_payload: match data.get("actionPayload") {
            Some(v) if v.is_string() => v.as_str().unwrap_or("{}").to_string(),
            Some(v) => v.to_string(),
            None => "{}".to_string(),
        },
        status: "pending".to_string(),
        fired_at: None,
        result_summary: String::new(),
        created_at: now,
        updated_at: now,
    };

    database::execute(
        "INSERT INTO scheduled_intents (id, project_id, kind, title, detail, fire_at, condition_type, condition_target_id, action, action_payload, status, fired_at, result_summary, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
        &[
            &intent.id, &intent.project_id, &intent.kind, &intent.title, &intent.detail,
            &intent.fire_at, &intent.condition_type, &intent.condition_target_id,
            &intent.action, &intent.action_payload, &intent.status,
            &intent.fired_at, &intent.result_summary, &intent.created_at, &intent.updated_at,
        ],
    )
    .map_err(|e| e.to_string())?;

    Ok(intent)
}

/// All intents, or only those for one project.
#[command]
pub fn scheduled_intent_list(
    project_id: Option<String>,
    status: Option<String>,
) -> Result<Vec<ScheduledIntent>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut sql = String::from("SELECT * FROM scheduled_intents WHERE 1=1");
    let mut args: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();
    if let Some(pid) = project_id {
        sql.push_str(" AND project_id = ?");
        args.push(Box::new(pid));
    }
    if let Some(st) = status {
        sql.push_str(" AND status = ?");
        args.push(Box::new(st));
    }
    sql.push_str(" ORDER BY fire_at ASC");

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let refs: Vec<&dyn rusqlite::ToSql> = args.iter().map(|b| b.as_ref()).collect();
    let rows = stmt
        .query_map(refs.as_slice(), map_intent)
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

/// Intents whose time has come and which are still pending.
///
/// The caller evaluates the condition — it needs renderer-side knowledge of what
/// "still open" means for a task, and `taskStatus.ts` is the single source of
/// truth for that. SQL must not grow a second opinion about it.
#[command]
pub fn scheduled_intent_due(now: Option<i64>) -> Result<Vec<ScheduledIntent>, String> {
    let cutoff = now.unwrap_or_else(now_ms);
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let mut stmt = conn
        .prepare("SELECT * FROM scheduled_intents WHERE status = 'pending' AND fire_at <= ?1 ORDER BY fire_at ASC")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([cutoff], map_intent)
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

/// Mark an intent resolved. `status` is `fired`, `cancelled` or `expired`.
#[command]
pub fn scheduled_intent_resolve(
    id: String,
    status: String,
    result_summary: Option<String>,
) -> Result<ScheduledIntent, String> {
    let now = now_ms();
    let summary = result_summary.unwrap_or_default();
    database::execute(
        "UPDATE scheduled_intents SET status = ?1, fired_at = ?2, result_summary = ?3, updated_at = ?4 WHERE id = ?5",
        &[&status, &now, &summary, &now, &id],
    )
    .map_err(|e| e.to_string())?;

    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    conn.query_row(
        "SELECT * FROM scheduled_intents WHERE id = ?1",
        [&id],
        map_intent,
    )
    .map_err(|_| format!("Scheduled intent {} not found", id))
}

#[command]
pub fn scheduled_intent_delete(id: String) -> Result<bool, String> {
    database::execute("DELETE FROM scheduled_intents WHERE id = ?1", &[&id])
        .map_err(|e| e.to_string())?;
    Ok(true)
}

// ── Entity links ─────────────────────────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct EntityLink {
    pub id: String,
    pub project_id: Option<String>,
    pub from_type: String,
    pub from_id: String,
    pub to_type: String,
    pub to_id: String,
    /// `affects` | `blocks` | `arises_from` | `discusses` | `supersedes`
    pub relation: String,
    pub note: String,
    pub created_at: i64,
}

fn map_link(row: &rusqlite::Row) -> rusqlite::Result<EntityLink> {
    Ok(EntityLink {
        id: row.get("id")?,
        project_id: row.get("project_id")?,
        from_type: row.get("from_type")?,
        from_id: row.get("from_id")?,
        to_type: row.get("to_type")?,
        to_id: row.get("to_id")?,
        relation: row.get("relation")?,
        note: row.get("note")?,
        created_at: row.get("created_at")?,
    })
}

#[command]
pub fn entity_link_create(data: serde_json::Value) -> Result<EntityLink, String> {
    let now = now_ms();
    let link = EntityLink {
        id: format!("el_{}_{}", now, uuid::Uuid::new_v4().simple()),
        project_id: data
            .get("projectId")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        from_type: str_field(&data, "fromType", ""),
        from_id: str_field(&data, "fromId", ""),
        to_type: str_field(&data, "toType", ""),
        to_id: str_field(&data, "toId", ""),
        relation: str_field(&data, "relation", "affects"),
        note: str_field(&data, "note", ""),
        created_at: now,
    };

    if link.from_type.is_empty() || link.from_id.is_empty() || link.to_type.is_empty() || link.to_id.is_empty() {
        return Err("fromType, fromId, toType and toId are all required".to_string());
    }

    // A link that already exists is not an error — asserting the same edge twice
    // is idempotent, and refusing would make the caller handle a non-problem.
    database::execute(
        "INSERT OR IGNORE INTO entity_links (id, project_id, from_type, from_id, to_type, to_id, relation, note, created_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        &[
            &link.id, &link.project_id, &link.from_type, &link.from_id,
            &link.to_type, &link.to_id, &link.relation, &link.note, &link.created_at,
        ],
    )
    .map_err(|e| e.to_string())?;

    Ok(link)
}

/// Edges touching one row, in either direction.
///
/// Both directions matter: an RFI wants to know what it affects, and a task
/// wants to know what is holding it up. A caller should never have to ask twice.
#[command]
pub fn entity_link_list(
    entity_type: Option<String>,
    entity_id: Option<String>,
    project_id: Option<String>,
) -> Result<Vec<EntityLink>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let (sql, args): (String, Vec<Box<dyn rusqlite::ToSql>>) = match (entity_type, entity_id, project_id) {
        (Some(t), Some(i), _) => (
            "SELECT * FROM entity_links WHERE (from_type = ?1 AND from_id = ?2) OR (to_type = ?1 AND to_id = ?2) ORDER BY created_at DESC".to_string(),
            vec![Box::new(t), Box::new(i)],
        ),
        (_, _, Some(p)) => (
            "SELECT * FROM entity_links WHERE project_id = ?1 ORDER BY created_at DESC".to_string(),
            vec![Box::new(p)],
        ),
        _ => (
            "SELECT * FROM entity_links ORDER BY created_at DESC LIMIT 500".to_string(),
            vec![],
        ),
    };

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let refs: Vec<&dyn rusqlite::ToSql> = args.iter().map(|b| b.as_ref()).collect();
    let rows = stmt
        .query_map(refs.as_slice(), map_link)
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

#[command]
pub fn entity_link_delete(id: String) -> Result<bool, String> {
    database::execute("DELETE FROM entity_links WHERE id = ?1", &[&id])
        .map_err(|e| e.to_string())?;
    Ok(true)
}

// ── Site photos (schema v27) ─────────────────────────────────────────────────
//
// Photo RECORDS used to live in localStorage while the images sat on disk, so
// they were in no backup and invisible to everything outside the renderer. The
// service reads and writes the whole set at once (it always did, against
// localStorage), so `site_photo_sync` mirrors exactly that: upsert everything
// given, delete anything no longer present. Same semantics as the localStorage
// write it replaces, which is what makes the swap safe.

/// Replace the stored photo set with `photos`.
///
/// Deliberately whole-set rather than per-row: the caller has always had the
/// full array in hand, and a partial upsert would leave deletions to a second
/// call that could fail independently.
#[command]
pub fn site_photo_sync(photos: Vec<serde_json::Value>) -> Result<usize, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let now = chrono::Utc::now().timestamp_millis();

    let mut keep: Vec<String> = Vec::with_capacity(photos.len());
    for photo in &photos {
        let id = photo.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        if id.is_empty() {
            continue;
        }
        let str_of = |k: &str, d: &str| {
            photo.get(k).and_then(|v| v.as_str()).unwrap_or(d).to_string()
        };
        // capturedAt arrives as an ISO string from the renderer Date; keep it
        // sortable as epoch ms and fall back to now rather than dropping a photo
        // because its timestamp is unparseable.
        let captured = photo
            .get("capturedAt")
            .and_then(|v| v.as_str())
            .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
            .map(|d| d.timestamp_millis())
            .or_else(|| photo.get("capturedAt").and_then(|v| v.as_i64()))
            .unwrap_or(now);

        conn.execute(
            "INSERT INTO site_photos
               (id, project_id, task_id, file_name, file_path, category, status,
                captured_at, data, created_at, updated_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)
             ON CONFLICT(id) DO UPDATE SET
               project_id=excluded.project_id, task_id=excluded.task_id,
               file_name=excluded.file_name, file_path=excluded.file_path,
               category=excluded.category, status=excluded.status,
               captured_at=excluded.captured_at, data=excluded.data,
               updated_at=excluded.updated_at",
            rusqlite::params![
                id,
                str_of("projectId", ""),
                photo.get("taskId").and_then(|v| v.as_str()),
                str_of("fileName", ""),
                str_of("filePath", ""),
                str_of("category", "other"),
                str_of("status", "pending"),
                captured,
                serde_json::to_string(photo).unwrap_or_else(|_| "{}".to_string()),
                now,
                now,
            ],
        )
        .map_err(|e| e.to_string())?;
        keep.push(id);
    }

    // Delete anything the caller no longer has. Done last so a failure above
    // cannot remove a row whose replacement never landed.
    if keep.is_empty() {
        conn.execute("DELETE FROM site_photos", []).map_err(|e| e.to_string())?;
    } else {
        let placeholders = keep.iter().map(|_| "?").collect::<Vec<_>>().join(",");
        let sql = format!("DELETE FROM site_photos WHERE id NOT IN ({})", placeholders);
        let params: Vec<&dyn rusqlite::ToSql> =
            keep.iter().map(|k| k as &dyn rusqlite::ToSql).collect();
        conn.execute(&sql, params.as_slice()).map_err(|e| e.to_string())?;
    }

    Ok(keep.len())
}

/// Every stored photo record, newest first.
#[command]
pub fn site_photo_list() -> Result<Vec<serde_json::Value>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let mut stmt = conn
        .prepare("SELECT data FROM site_photos ORDER BY captured_at DESC")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?;

    let mut out = Vec::new();
    for r in rows {
        let raw = r.map_err(|e| e.to_string())?;
        // A single unparseable row must not hide every other photo.
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) {
            out.push(v);
        }
    }
    Ok(out)
}

// ── App state (schema v28) ───────────────────────────────────────────────────
//
// A generic key/value home for renderer records that had no table and were
// therefore in no backup. Deliberately dumb: the renderer owns the shape, this
// owns durability.

/// Store one key. An empty value deletes it rather than leaving a tombstone.
#[command]
pub fn app_state_set(key: String, value: String) -> Result<(), String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let now = chrono::Utc::now().timestamp_millis();

    if value.is_empty() {
        conn.execute("DELETE FROM app_state WHERE key = ?1", rusqlite::params![key])
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    conn.execute(
        "INSERT INTO app_state (key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        rusqlite::params![key, value, now],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Read one key. `None` when absent — the caller decides what a missing value
/// means, rather than being handed an empty string that could be a real value.
#[command]
pub fn app_state_get(key: String) -> Result<Option<String>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let mut stmt = conn
        .prepare("SELECT value FROM app_state WHERE key = ?1")
        .map_err(|e| e.to_string())?;
    let mut rows = stmt.query(rusqlite::params![key]).map_err(|e| e.to_string())?;
    match rows.next().map_err(|e| e.to_string())? {
        Some(r) => Ok(Some(r.get(0).map_err(|e| e.to_string())?)),
        None => Ok(None),
    }
}

// ── Automatic backup status (schema v28 keys) ────────────────────────────────

/// What the scheduler has done, for the Settings panel.
///
/// A backup system that fails quietly is worse than none — it converts "I have
/// no backups" into "I believe I have backups" — so the last error is surfaced
/// rather than only logged.
#[command]
pub fn backup_status() -> Result<serde_json::Value, String> {
    let get = |k: &str| app_state_get(k.to_string()).ok().flatten();
    // The two manual outcomes are stored as JSON blobs; parse failure yields
    // null rather than an error, because a corrupt record must not stop the
    // panel showing the other two.
    let parse = |k: &str| {
        get(k).and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
    };

    Ok(serde_json::json!({
        "lastRunAt": get(crate::scheduled_backup::KEY_LAST_RUN)
            .and_then(|s| s.parse::<i64>().ok()),
        "lastPath": get(crate::scheduled_backup::KEY_LAST_PATH),
        "lastError": get(crate::scheduled_backup::KEY_LAST_ERROR)
            .filter(|s| !s.is_empty()),
        "lastExport": parse("backup.lastExport"),
        "lastRestore": parse("backup.lastRestore"),
    }))
}

/// Write an automatic-style backup immediately, to the configured folder.
///
/// Separate from `export_backup`, which asks for a destination: this is the
/// "prove the schedule works" button, and it must exercise the same path the
/// scheduler does rather than a parallel one.
#[command]
pub fn backup_run_now(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let settings = crate::commands::settings_get()?;
    let dir = tauri::Manager::path(&app)
        .app_data_dir()
        .map_err(|e| format!("could not locate the app data directory: {}", e))?;
    // Honor GUNNARS_DB_PATH isolation the same way the scheduler does — see
    // scheduled_backup::resolve_data_dir. Without this, "Back up now" under an
    // isolated test database still writes into the real %APPDATA% backups
    // folder and copies real library/photos content into it.
    let dir = crate::scheduled_backup::resolve_data_dir(&dir);
    let path = crate::scheduled_backup::run_now(&dir, settings.backup_location.as_deref())?;
    Ok(serde_json::json!({ "success": true, "path": path }))
}
