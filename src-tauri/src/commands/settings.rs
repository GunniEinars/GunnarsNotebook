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
// SETTINGS COMMANDS
// ============================================================================

/// Read the settings row exactly as stored — encrypted fields stay
/// ciphertext, never passed through `decrypt_field`.
///
/// Stage 2E (F6): the ONE thing `settings_update` must fall back to when a
/// caller doesn't explicitly change an API key field. Using the decrypting
/// `settings_get()` for that fallback was the root cause of the
/// cross-machine ciphertext-destruction defect (see
/// `encryption::is_encryption_sentinel`'s doc comment) — a decrypted value
/// (or a `__DECRYPTION_FAILED__:` sentinel on a context mismatch) would get
/// re-encrypted and permanently overwrite the original ciphertext. The raw
/// row never carries a sentinel, because it never decrypts anything.
fn settings_get_raw() -> Result<AppSettings, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut stmt = conn
        .prepare(
            r#"SELECT theme, ai_provider, cloud_provider, open_router_api_key, open_router_model,
            anthropic_api_key, gemini_api_key, gemini_model, ollama_cloud_model, foreground_model, openai_api_key, deepseek_api_key, deepseek_model, llama_server_binary,
            gguf_model_folder, auto_save, auto_save_interval, default_project_type, date_format,
            time_format, language, strict_local_mode, backup_enabled, backup_frequency,
            backup_location, updated_at FROM settings WHERE id = 1"#,
        )
        .map_err(|e| e.to_string())?;

    stmt.query_row([], |row| {
        Ok(AppSettings {
            theme: row.get(0)?,
            ai_provider: row.get(1)?,
            cloud_provider: row.get(2)?,
            open_router_api_key: row.get(3)?,
            open_router_model: row.get(4)?,
            anthropic_api_key: row.get(5)?,
            gemini_api_key: row.get(6)?,
            gemini_model: row.get(7)?,
            ollama_cloud_model: row.get(8)?,
            foreground_model: row.get(9)?,
            openai_api_key: row.get(10)?,
            deepseek_api_key: row.get(11)?,
            deepseek_model: row.get(12)?,
            llama_server_binary: row.get(13)?,
            gguf_model_folder: row.get(14)?,
            auto_save: row.get::<_, i32>(15)? != 0,
            auto_save_interval: row.get(16)?,
            default_project_type: row.get(17)?,
            date_format: row.get(18)?,
            time_format: row.get(19)?,
            language: row.get(20)?,
            strict_local_mode: row.get::<_, i32>(21)? != 0,
            backup_enabled: row.get::<_, i32>(22)? != 0,
            backup_frequency: row.get(23)?,
            backup_location: row.get(24)?,
        })
    })
    .map_err(|e| e.to_string())
}

fn default_settings() -> AppSettings {
    AppSettings {
        theme: "system".into(),
        ai_provider: "ollama".into(),
        cloud_provider: "openrouter".into(),
        open_router_api_key: None,
        open_router_model: None,
        anthropic_api_key: None,
        gemini_api_key: None,
        gemini_model: None,
        ollama_cloud_model: None,
        foreground_model: None,
        openai_api_key: None,
        deepseek_api_key: None,
        deepseek_model: None,
        llama_server_binary: None,
        gguf_model_folder: None,
        auto_save: true,
        auto_save_interval: 5,
        default_project_type: "general".into(),
        date_format: "MMM dd, yyyy".into(),
        time_format: "24h".into(),
        language: "en".into(),
        strict_local_mode: false,
        backup_enabled: true,
        backup_frequency: "weekly".into(),
        backup_location: None,
    }
}

#[command]
pub fn settings_get() -> Result<AppSettings, String> {
    use crate::encryption::decrypt_field;

    match settings_get_raw() {
        Ok(mut settings) => {
            // Decrypt sensitive API keys before returning to frontend
            settings.open_router_api_key = settings.open_router_api_key.map(|k| decrypt_field(&k));
            settings.anthropic_api_key = settings.anthropic_api_key.map(|k| decrypt_field(&k));
            settings.gemini_api_key = settings.gemini_api_key.map(|k| decrypt_field(&k));
            settings.openai_api_key = settings.openai_api_key.map(|k| decrypt_field(&k));
            settings.deepseek_api_key = settings.deepseek_api_key.map(|k| decrypt_field(&k));

            println!(
                "[Settings] Loaded: theme={}, ai_provider={}, cloud_provider={}",
                settings.theme, settings.ai_provider, settings.cloud_provider
            );
            Ok(settings)
        }
        Err(e) => {
            eprintln!("[Settings] Load failed, returning defaults: {}", e);
            Ok(default_settings())
        }
    }
}

#[command]
pub fn settings_update(data: serde_json::Value) -> Result<AppSettings, String> {
    use crate::encryption::{encrypt_field, is_encryption_sentinel};

    let now = chrono::Utc::now().timestamp_millis();
    // Stage 2E (F6): the RAW row, not the decrypting settings_get() — see
    // settings_get_raw()'s doc comment for why. `current`'s 4 secret
    // fields below are ciphertext (or None), never a decrypted value or a
    // decryption-failure sentinel.
    let current = settings_get_raw().unwrap_or_else(|_| default_settings());

    // A caller-supplied value that LOOKS like our own decrypt/encrypt
    // failure sentinel is not a real new secret — almost certainly the
    // frontend echoing back whatever settings_get() last returned it (it
    // always resends the full draft, sentinel included, on every save).
    // Treated the same as "field not provided": falls through to
    // preserving the raw ciphertext below rather than encrypting the
    // sentinel text itself.
    let encrypt_new_secret = |raw: Option<&str>| -> Option<String> {
        raw.filter(|s| !is_encryption_sentinel(s)).map(encrypt_field)
    };

    // Extract all settings from the JSON data
    let theme = data
        .get("theme")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or(current.theme);
    let ai_provider = data
        .get("aiProvider")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or(current.ai_provider);
    let cloud_provider = data
        .get("cloudProvider")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or(current.cloud_provider);

    // Encrypt API keys before storing in database. The fallback is the RAW
    // ciphertext from `current` (§ above) — already encrypted, so it is
    // preserved as-is, never re-encrypted (and never a sentinel).
    let open_router_api_key = encrypt_new_secret(data.get("openRouterApiKey").and_then(|v| v.as_str()))
        .or_else(|| current.open_router_api_key.clone());
    let open_router_model = data
        .get("openRouterModel")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .or(current.open_router_model);
    let anthropic_api_key = encrypt_new_secret(data.get("anthropicApiKey").and_then(|v| v.as_str()))
        .or_else(|| current.anthropic_api_key.clone());
    let gemini_api_key = encrypt_new_secret(data.get("geminiApiKey").and_then(|v| v.as_str()))
        .or_else(|| current.gemini_api_key.clone());
    let gemini_model = data
        .get("geminiModel")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .or(current.gemini_model);
    let ollama_cloud_model = data
        .get("ollamaCloudModel")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .or(current.ollama_cloud_model);
    let foreground_model = data
        .get("foregroundModel")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .or(current.foreground_model);
    let key_present = gemini_api_key
        .as_ref()
        .map(|s| !s.is_empty())
        .unwrap_or(false);
    println!(
        "[Settings] Received: gemini_api_key_present={}, gemini_model={:?}",
        key_present, gemini_model
    );
    let openai_api_key = encrypt_new_secret(data.get("openaiApiKey").and_then(|v| v.as_str()))
        .or_else(|| current.openai_api_key.clone());
    // DeepSeek Direct (schema v37). Same encrypt-on-write path as every other
    // provider key: a value that looks like our own decrypt sentinel is treated
    // as "unchanged" and the stored ciphertext is preserved byte-for-byte.
    let deepseek_api_key = encrypt_new_secret(data.get("deepseekApiKey").and_then(|v| v.as_str()))
        .or_else(|| current.deepseek_api_key.clone());
    let deepseek_model = data
        .get("deepseekModel")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .or(current.deepseek_model);
    let auto_save = data
        .get("autoSave")
        .and_then(|v| v.as_bool())
        .unwrap_or(current.auto_save);
    let auto_save_interval = data
        .get("autoSaveInterval")
        .and_then(|v| v.as_i64())
        .map(|v| v as i32)
        .unwrap_or(current.auto_save_interval);
    let default_project_type = data
        .get("defaultProjectType")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or(current.default_project_type);
    let date_format = data
        .get("dateFormat")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or(current.date_format);
    let time_format = data
        .get("timeFormat")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or(current.time_format);
    let language = data
        .get("language")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or(current.language);
    let backup_enabled = data
        .get("backupEnabled")
        .and_then(|v| v.as_bool())
        .unwrap_or(current.backup_enabled);
    let backup_frequency = data
        .get("backupFrequency")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or(current.backup_frequency);
    let backup_location = data
        .get("backupLocation")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .or(current.backup_location);

    // Update all settings in the database
    database::execute(
        "UPDATE settings SET theme=?1, ai_provider=?2, cloud_provider=?3, open_router_api_key=?4, open_router_model=?5, anthropic_api_key=?6, gemini_api_key=?7, gemini_model=?8, ollama_cloud_model=?9, foreground_model=?10, openai_api_key=?11, deepseek_api_key=?12, deepseek_model=?13, auto_save=?14, auto_save_interval=?15, default_project_type=?16, date_format=?17, time_format=?18, language=?19, backup_enabled=?20, backup_frequency=?21, backup_location=?22, updated_at=?23 WHERE id=1",
        &[&theme, &ai_provider, &cloud_provider, &open_router_api_key.unwrap_or_default(), &open_router_model.unwrap_or_default(), &anthropic_api_key.unwrap_or_default(), &gemini_api_key.unwrap_or_default(), &gemini_model.unwrap_or_default(), &ollama_cloud_model.unwrap_or_default(), &foreground_model.unwrap_or_default(), &openai_api_key.unwrap_or_default(), &deepseek_api_key.unwrap_or_default(), &deepseek_model.unwrap_or_default(), &(if auto_save { 1 } else { 0 }).to_string(), &auto_save_interval.to_string(), &default_project_type, &date_format, &time_format, &language, &(if backup_enabled { 1 } else { 0 }).to_string(), &backup_frequency, &backup_location.unwrap_or_default(), &now.to_string()]
    ).map_err(|e| e.to_string())?;

    // Invalidate settings cache so next read gets fresh data
    crate::cache::invalidate_settings();

    println!(
        "[Settings] Persisted to database: theme={}, ai_provider={}, cloud_provider={}",
        theme, ai_provider, cloud_provider
    );

    settings_get()
}

#[command]
#[allow(dead_code)]
pub fn search_global(query: String) -> Result<Vec<serde_json::Value>, String> {
    let mut results = vec![];
    let search = format!("%{}%", query);

    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    // Search projects
    let mut stmt = conn
        .prepare("SELECT id, name, description, 'project' as type FROM projects WHERE name LIKE ?1 OR description LIKE ?1 LIMIT 10")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([&search], |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, String>(0)?,
                "name": row.get::<_, String>(1)?,
                "description": row.get::<_, Option<String>>(2)?.unwrap_or_default(),
                "type": "project"
            }))
        })
        .map_err(|e| e.to_string())?;
    results.extend(rows.flatten());

    // Search tasks
    let mut stmt = conn
        .prepare("SELECT id, title, status, priority, 'task' as type FROM tasks WHERE title LIKE ?1 OR description LIKE ?1 LIMIT 10")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([&search], |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, String>(0)?,
                "name": row.get::<_, String>(1)?,
                "status": row.get::<_, Option<String>>(2)?.unwrap_or_default(),
                "priority": row.get::<_, Option<String>>(3)?.unwrap_or_default(),
                "type": "task"
            }))
        })
        .map_err(|e| e.to_string())?;
    results.extend(rows.flatten());

    // Search notes
    let mut stmt = conn
        .prepare("SELECT id, title, 'note' as type FROM notes WHERE title LIKE ?1 OR plain_text LIKE ?1 LIMIT 10")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([&search], |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, String>(0)?,
                "name": row.get::<_, String>(1)?,
                "type": "note"
            }))
        })
        .map_err(|e| e.to_string())?;
    results.extend(rows.flatten());

    // Search calendar events
    let mut stmt = conn
        .prepare("SELECT id, title, 'event' as type FROM events WHERE title LIKE ?1 OR description LIKE ?1 LIMIT 5")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([&search], |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, String>(0)?,
                "name": row.get::<_, String>(1)?,
                "type": "event"
            }))
        })
        .map_err(|e| e.to_string())?;
    results.extend(rows.flatten());

    Ok(results)
}


// ============================================================================
// USER PREFERENCES
// ============================================================================

/// Load user preferences from the key-value store in SQLite.
/// Returns null if no preferences have been saved yet.
#[command]
pub fn user_preferences_get() -> Result<Option<serde_json::Value>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    // Ensure the table exists (first run)
    conn.execute(
        "CREATE TABLE IF NOT EXISTS user_preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
        [],
    )
    .map_err(|e| e.to_string())?;

    let result: rusqlite::Result<String> = conn.query_row(
        "SELECT value FROM user_preferences WHERE key = 'main'",
        [],
        |row| row.get(0),
    );

    match result {
        Ok(json_str) => {
            let parsed: serde_json::Value = serde_json::from_str(&json_str)
                .map_err(|e| format!("Failed to parse preferences: {}", e))?;
            Ok(Some(parsed))
        }
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// Save user preferences to the key-value store in SQLite.
#[command]
pub fn user_preferences_save(preferences: serde_json::Value) -> Result<bool, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    // Ensure the table exists
    conn.execute(
        "CREATE TABLE IF NOT EXISTS user_preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
        [],
    )
    .map_err(|e| e.to_string())?;

    let json_str = serde_json::to_string(&preferences)
        .map_err(|e| format!("Failed to serialize preferences: {}", e))?;

    conn.execute(
        "INSERT OR REPLACE INTO user_preferences (key, value) VALUES ('main', ?1)",
        rusqlite::params![json_str],
    )
    .map_err(|e| e.to_string())?;

    Ok(true)
}

// ============================================================================
// MEETING INTELLIGENCE
// Persist meeting analysis so it survives navigation
// ============================================================================

#[command]
pub fn meeting_intelligence_save(
    project_id: String,
    notebook_id: String,
    analysis: serde_json::Value,
) -> Result<bool, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    // Ensure the table exists (first run)
    conn.execute(
        "CREATE TABLE IF NOT EXISTS meeting_intelligence (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, notebook_id TEXT NOT NULL, analysis TEXT NOT NULL, updated_at TEXT NOT NULL)",
        [],
    )
    .map_err(|e| e.to_string())?;

    let key = format!("{}:{}", project_id, notebook_id);
    let json_str = serde_json::to_string(&analysis).map_err(|e| e.to_string())?;
    let updated_at = chrono::Utc::now().to_rfc3339();

    conn.execute(
        "INSERT OR REPLACE INTO meeting_intelligence (id, project_id, notebook_id, analysis, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
        rusqlite::params![key, project_id, notebook_id, json_str, updated_at],
    )
    .map_err(|e| e.to_string())?;

    Ok(true)
}

#[command]
pub fn meeting_intelligence_load(
    project_id: String,
    notebook_id: String,
) -> Result<Option<serde_json::Value>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    conn.execute(
        "CREATE TABLE IF NOT EXISTS meeting_intelligence (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, notebook_id TEXT NOT NULL, analysis TEXT NOT NULL, updated_at TEXT NOT NULL)",
        [],
    )
    .map_err(|e| e.to_string())?;

    let key = format!("{}:{}", project_id, notebook_id);
    let result: rusqlite::Result<String> = conn.query_row(
        "SELECT analysis FROM meeting_intelligence WHERE id = ?1",
        [&key],
        |row: &rusqlite::Row| row.get(0),
    );

    match result {
        Ok(json_str) => {
            let analysis: serde_json::Value =
                serde_json::from_str(&json_str).map_err(|e| format!("Failed to parse: {}", e))?;
            Ok(Some(analysis))
        }
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

// ============================================================================
// REF TREE CACHE
// Persist parsed document ref trees so the app doesn't re-parse on every restart.
// ============================================================================

/// Save (upsert) a ref tree for a knowledge base document.
#[command]
pub fn ref_tree_save(
    doc_id: String,
    title: String,
    tree_json: String,
    content_hash: String,
) -> Result<bool, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let now = chrono::Utc::now().timestamp_millis();

    conn.execute(
        "INSERT OR REPLACE INTO ref_trees (doc_id, title, tree_json, content_hash, parsed_at) \
         VALUES (?1, ?2, ?3, ?4, ?5)",
        rusqlite::params![doc_id, title, tree_json, content_hash, now],
    )
    .map_err(|e| e.to_string())?;

    Ok(true)
}

/// Load a ref tree by document ID. Returns null if not found.
#[command]
pub fn ref_tree_load(doc_id: String) -> Result<Option<serde_json::Value>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let result: rusqlite::Result<(String, String, String, i64)> = conn.query_row(
        "SELECT doc_id, title, tree_json, parsed_at FROM ref_trees WHERE doc_id = ?1",
        rusqlite::params![doc_id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
    );

    match result {
        Ok((_id, _title, tree_json, _parsed_at)) => {
            Ok(Some(serde_json::json!({ "tree_json": tree_json })))
        }
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// Delete a ref tree (called when the document is removed from a knowledge base).
#[command]
pub fn ref_tree_delete(doc_id: String) -> Result<bool, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    conn.execute(
        "DELETE FROM ref_trees WHERE doc_id = ?1",
        rusqlite::params![doc_id],
    )
    .map_err(|e| e.to_string())?;

    Ok(true)
}

/// Get full document content for ref tree building.
/// Returns combined chunks if asset pipeline is available, otherwise returns legacy document content.
/// Accepts both `docId` and `doc_id` for compatibility.
#[command]
pub fn knowledgebase_get_document_content(doc_id: String) -> Result<serde_json::Value, String> {
    // Use doc_id directly from top-level arg
    println!(
        "[knowledgebase_get_document_content] Using doc_id from top-level arg: {}",
        doc_id
    );

    // Get document from database
    let (name, legacy_content, asset_id) = {
        let guard = database::get_connection();
        let conn = guard.as_ref().ok_or("Database not initialized")?;

        let doc_result: rusqlite::Result<(String, String, String)> = conn.query_row(
            "SELECT name, content, metadata FROM knowledge_base_documents WHERE id = ?1",
            rusqlite::params![doc_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        );

        let (name, content, metadata_json) = match doc_result {
            Ok((n, c, m)) => (n, c, m),
            Err(rusqlite::Error::QueryReturnedNoRows) => {
                return Err("Document not found".to_string());
            }
            Err(e) => return Err(e.to_string()),
        };

        // Parse metadata to extract asset_id
        let metadata: serde_json::Value = serde_json::from_str(&metadata_json).unwrap_or_default();
        let asset_id = metadata
            .get("assetId")
            .and_then(|v| v.as_str())
            .map(String::from);

        println!("[knowledgebase_get_document_content] Parsed metadata");
        (name, content, asset_id)
    }; // Lock is released here when guard goes out of scope

    // Try to get chunked content - now lock is available
    let (content, source, chunk_count, fallback_reason) = if let Some(ref asset_id) = asset_id {
        println!(
            "[knowledgebase_get_document_content] Attempting chunk_search for asset: {}",
            asset_id
        );
        let chunks = chunk_search(asset_id.clone())?;
        if !chunks.is_empty() {
            // Join chunk texts into full content
            let combined: String = chunks
                .iter()
                .map(|c| c.text.as_str())
                .collect::<Vec<_>>()
                .join("\n");
            println!(
                "[knowledgebase_get_document_content] content_source=chunks chunks={} chars={}",
                chunks.len(),
                combined.len()
            );
            (combined, "chunks", chunks.len(), None)
        } else {
            println!(
                "[knowledgebase_get_document_content] content_source=legacy_fallback reason=no_chunks"
            );
            (
                legacy_content.clone(),
                "legacy_fallback",
                0,
                Some("no_chunks"),
            )
        }
    } else {
        println!(
            "[knowledgebase_get_document_content] content_source=legacy_fallback reason=no_asset"
        );
        (
            legacy_content.clone(),
            "legacy_fallback",
            0,
            Some("no_asset"),
        )
    };

    Ok(serde_json::json!({
        "content": content,
        "source": source,
        "chunkCount": chunk_count,
        "fallbackReason": fallback_reason,
        "assetId": asset_id,
        "name": name,
    }))
}

// ============================================================================
// AI TELEMETRY (Phase 6)
// Per-request latency tracking: TTF, total duration, timeout events, fallbacks.
// ============================================================================

#[derive(Debug, Serialize, Deserialize, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct TelemetryStats {
    #[serde(rename = "totalRequests")]
    pub total_requests: i64,
    #[serde(rename = "avgTtfMs")]
    pub avg_ttf_ms: Option<f64>,
    #[serde(rename = "avgTotalMs")]
    pub avg_total_ms: Option<f64>,
    #[serde(rename = "timeoutCount")]
    pub timeout_count: i64,
    #[serde(rename = "fallbackCount")]
    pub fallback_count: i64,
}

/// Append one telemetry record (called from frontend after each LLM response).
#[command]
pub fn ai_telemetry_append(data: serde_json::Value) -> Result<bool, String> {
    let ts = chrono::Utc::now().timestamp_millis();
    let model = data
        .get("model")
        .and_then(|v| v.as_str())
        .unwrap_or("unknown");
    let provider = data
        .get("provider")
        .and_then(|v| v.as_str())
        .unwrap_or("ollama");
    let ttf_ms = data.get("ttfMs").and_then(|v| v.as_i64());
    let total_ms = data.get("totalMs").and_then(|v| v.as_i64()).unwrap_or(0);
    let timed_out = data
        .get("timedOut")
        .and_then(|v| v.as_bool())
        .unwrap_or(false) as i64;
    let fallback_used = data
        .get("fallbackUsed")
        .and_then(|v| v.as_bool())
        .unwrap_or(false) as i64;

    let conn_guard = database::get_connection();
    let conn = conn_guard.as_ref().ok_or("Database not initialized")?;
    conn.execute(
        "INSERT INTO ai_telemetry (ts, model, provider, ttf_ms, total_ms, timed_out, fallback_used) VALUES (?1,?2,?3,?4,?5,?6,?7)",
        rusqlite::params![ts, model, provider, ttf_ms, total_ms, timed_out, fallback_used],
    ).map_err(|e| e.to_string())?;
    Ok(true)
}

/// Return aggregate stats for the last 7 days.
#[command]
pub fn ai_telemetry_stats() -> Result<TelemetryStats, String> {
    let cutoff = chrono::Utc::now().timestamp_millis() - 7 * 24 * 3600 * 1000;
    let conn_guard = database::get_connection();
    let conn = conn_guard.as_ref().ok_or("Database not initialized")?;

    // COALESCE handles empty table — SUM/AVG return NULL when no rows match
    let (total, avg_ttf, avg_total, timeouts, fallbacks) = conn.query_row(
        "SELECT COUNT(*), AVG(ttf_ms), AVG(total_ms), COALESCE(SUM(timed_out),0), COALESCE(SUM(fallback_used),0) FROM ai_telemetry WHERE ts >= ?1",
        [cutoff],
        |row| Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, Option<f64>>(1)?,
            row.get::<_, Option<f64>>(2)?,
            row.get::<_, i64>(3)?,
            row.get::<_, i64>(4)?,
        )),
    ).map_err(|e| e.to_string())?;

    Ok(TelemetryStats {
        total_requests: total,
        avg_ttf_ms: avg_ttf,
        avg_total_ms: avg_total,
        timeout_count: timeouts,
        fallback_count: fallbacks,
    })
}

// ============================================================================
// BACKGROUND JOB SYSTEM
// Long-running AI extractions that survive frontend navigation.
// Architecture: job_create() stores the work + spawns tokio task → task calls
// Ollama /api/chat, parses action blocks, executes CRUD directly in SQLite,
// then emits "job:complete" / "job:failed" Tauri events to the window.
// ============================================================================

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct BackgroundJob {
    pub id: String,
    pub job_type: String,
    pub status: String, // 'pending' | 'running' | 'complete' | 'failed'
    pub input_json: String,
    pub output_json: Option<String>,
    pub error: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct JobSummary {
    pub id: String,
    pub job_type: String,
    pub status: String,
    pub summary: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct JobCompleteEvent {
    id: String,
    job_type: String,
    summary: String,
    actions_executed: usize,
}

/// Create a background job and spawn a tokio task to process it.
/// Returns the job ID immediately — the caller should poll or listen for job:complete.
#[command]
pub async fn job_create(app: tauri::AppHandle, data: serde_json::Value) -> Result<String, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let job_id = Uuid::new_v4().to_string();

    let job_type = data
        .get("jobType")
        .and_then(|v| v.as_str())
        .unwrap_or("extract_catchup")
        .to_string();
    let input_json = data.to_string();

    // Insert job record
    database::execute(
        "INSERT INTO jobs (id, job_type, status, input_json, created_at, updated_at) VALUES (?1, ?2, 'pending', ?3, ?4, ?5)",
        &[&job_id, &job_type, &input_json, &now, &now],
    ).map_err(|e| e.to_string())?;

    // Spawn background task (survives frontend navigation)
    let job_id_clone = job_id.clone();
    tokio::spawn(async move {
        process_job_background(app, job_id_clone, input_json).await;
    });

    Ok(job_id)
}

/// Get a single job by ID.
#[command]
pub fn job_get(id: String) -> Result<Option<BackgroundJob>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let mut stmt = conn
        .prepare("SELECT id, job_type, status, input_json, output_json, error, created_at, updated_at FROM jobs WHERE id = ?1")
        .map_err(|e| e.to_string())?;
    let result = stmt.query_row([&id], |row| {
        Ok(BackgroundJob {
            id: row.get(0)?,
            job_type: row.get(1)?,
            status: row.get(2)?,
            input_json: row.get(3)?,
            output_json: row.get(4)?,
            error: row.get(5)?,
            created_at: row.get(6)?,
            updated_at: row.get(7)?,
        })
    });
    match result {
        Ok(j) => Ok(Some(j)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// List recent jobs (last 20, newest first).
#[command]
pub fn job_list() -> Result<Vec<JobSummary>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let mut stmt = conn
        .prepare("SELECT id, job_type, status, output_json, created_at FROM jobs ORDER BY created_at DESC LIMIT 20")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            let output: Option<String> = row.get(3)?;
            let summary = output.as_deref().and_then(|s| {
                serde_json::from_str::<serde_json::Value>(s)
                    .ok()
                    .and_then(|v| v["summary"].as_str().map(|s| s.to_string()))
            });
            Ok(JobSummary {
                id: row.get(0)?,
                job_type: row.get(1)?,
                status: row.get(2)?,
                summary,
                created_at: row.get(4)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

/// Internal: run job in background. Called from tokio::spawn.
async fn process_job_background(app: tauri::AppHandle, job_id: String, input_json: String) {
    use tauri::Emitter;
    let now = chrono::Utc::now().timestamp_millis();

    // Mark as running
    let _ = database::execute(
        "UPDATE jobs SET status = 'running', updated_at = ?1 WHERE id = ?2",
        &[&now, &job_id],
    );

    // Parse input
    let input: serde_json::Value = match serde_json::from_str(&input_json) {
        Ok(v) => v,
        Err(e) => {
            let _ = set_job_failed(&job_id, &format!("Invalid job input: {}", e));
            return;
        }
    };

    let messages = input
        .get("messages")
        .and_then(|m| m.as_array())
        .cloned()
        .unwrap_or_default();
    // Unified model: qwen3.5:4b (see constants::default_foreground_model)
    let model = input
        .get("model")
        .and_then(|v| v.as_str())
        .unwrap_or(&crate::constants::default_foreground_model())
        .to_string();
    let project_id: Option<String> = input
        .get("projectId")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    if messages.is_empty() {
        let _ = set_job_failed(&job_id, "No messages in job input");
        return;
    }

    // Call Ollama /api/chat (non-streaming, collect full response)
    let ollama_result = call_ai_chat_blocking(&messages, &model).await;

    let response_text = match ollama_result {
        Ok(text) => text,
        Err(e) => {
            let _ = set_job_failed(&job_id, &format!("Ollama error: {}", e));
            return;
        }
    };

    // Parse action blocks and execute CRUD
    let action_blocks = parse_action_blocks_rust(&response_text);
    let mut items_created: Vec<serde_json::Value> = Vec::new();
    let mut errors: Vec<String> = Vec::new();

    for block in &action_blocks {
        // assistant.md format uses "tool" key; handle both "tool" and "name" for robustness
        let tool_name = block
            .get("tool")
            .or(block.get("name"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let args = block.get("args").cloned().unwrap_or(serde_json::json!({}));

        match execute_crud_action(tool_name, args, &project_id) {
            Ok(item) => items_created.push(item),
            Err(e) => {
                eprintln!("[JobProcessor] Action {} failed: {}", tool_name, e);
                errors.push(format!("{}: {}", tool_name, e));
            }
        }
    }

    // Build summary
    let task_count = items_created.iter().filter(|i| i["type"] == "task").count();
    let event_count = items_created
        .iter()
        .filter(|i| i["type"] == "event")
        .count();
    let note_count = items_created.iter().filter(|i| i["type"] == "note").count();

    let mut parts: Vec<String> = Vec::new();
    if task_count > 0 {
        parts.push(format!(
            "{} task{}",
            task_count,
            if task_count == 1 { "" } else { "s" }
        ));
    }
    if event_count > 0 {
        parts.push(format!(
            "{} event{}",
            event_count,
            if event_count == 1 { "" } else { "s" }
        ));
    }
    if note_count > 0 {
        parts.push(format!(
            "{} note{}",
            note_count,
            if note_count == 1 { "" } else { "s" }
        ));
    }
    let summary = if parts.is_empty() {
        "No items extracted".to_string()
    } else {
        format!("Created {}", parts.join(", "))
    };

    let output = serde_json::json!({
        "summary": summary,
        "actionsExecuted": items_created.len(),
        "items": items_created,
        "errors": errors,
    });

    let now = chrono::Utc::now().timestamp_millis();
    let _ = database::execute(
        "UPDATE jobs SET status = 'complete', output_json = ?1, updated_at = ?2 WHERE id = ?3",
        &[&output.to_string(), &now, &job_id],
    );

    // Emit completion event to frontend
    let _ = app.emit(
        "job:complete",
        JobCompleteEvent {
            id: job_id.clone(),
            job_type: input
                .get("jobType")
                .and_then(|v| v.as_str())
                .unwrap_or("extract_catchup")
                .to_string(),
            summary,
            actions_executed: items_created.len(),
        },
    );

    println!(
        "[JobProcessor] Job {} complete: {} actions executed",
        job_id,
        items_created.len()
    );
}

fn set_job_failed(job_id: &str, error: &str) -> Result<(), String> {
    let now = chrono::Utc::now().timestamp_millis();
    database::execute(
        "UPDATE jobs SET status = 'failed', error = ?1, updated_at = ?2 WHERE id = ?3",
        &[&error.to_string(), &now, &job_id.to_string()],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

/// Call the configured AI backend for non-streaming chat completion.
/// Routes through BackendRouter — respects AI_BACKEND constant.
/// Unified model configuration: fixed num_ctx=8192, keep_alive=-1
pub(crate) async fn call_ai_chat_blocking(
    messages: &[serde_json::Value],
    model: &str,
) -> Result<String, String> {
    // Use BackendRouter for abstraction
    let router = crate::inference_backend::get_backend_router();
    let backend = router.get_backend(crate::constants::AI_BACKEND);

    // Use trait method for non-streaming
    return backend
        .chat_completion(
            messages.to_vec(),
            model,
            Some(2000), // default max_tokens
            Some(0.7),  // default temperature
        )
        .await;
}

/// Backend-aware non-streaming TEXT chat for the frontend (ollamaService.executeChatRequest).
///
/// CRITICAL: This routes text inference through the SAME backend as streaming chat
/// (AI_BACKEND = llamacpp → llama-server :8080), NOT directly to Ollama :11434.
/// Previously executeChatRequest hit Ollama directly via ai_ollama_request, which
/// meant non-streaming text (autonomous agent, catch-up, doc analysis, meeting
/// intelligence) required qwen3:4b ALSO loaded in Ollama — a silent split-brain.
///
/// Returns an Ollama-shaped JSON object so the frontend parser (`data.message.content`)
/// works unchanged. Falls back to Ollama if the configured backend is unreachable, so
/// users who run their text model on Ollama are not broken.
#[tauri::command]
pub async fn ai_text_chat_blocking(
    messages: Vec<serde_json::Value>,
    model: Option<String>,
    max_tokens: Option<i32>,
    temperature: Option<f32>,
) -> Result<serde_json::Value, String> {
    let model = model.unwrap_or_else(|| crate::constants::default_foreground_model());

    let router = crate::inference_backend::get_backend_router();
    let backend = router.get_backend(crate::constants::AI_BACKEND);

    let content = match backend
        .chat_completion(messages.clone(), &model, max_tokens, temperature)
        .await
    {
        Ok(c) => c,
        Err(primary_err) => {
            // Resilience: if the configured backend (llama-server) is down but Ollama
            // happens to have the text model, fall back rather than hard-failing.
            println!(
                "[ai_text_chat_blocking] Primary backend '{}' failed: {} — trying Ollama fallback",
                crate::constants::AI_BACKEND, primary_err
            );
            let ollama = router.get_backend("ollama");
            ollama
                .chat_completion(messages, &model, max_tokens, temperature)
                .await
                .map_err(|fallback_err| {
                    format!("Both backends failed. Primary: {}. Ollama: {}", primary_err, fallback_err)
                })?
        }
    };

    // Ollama-compatible response shape — keeps frontend parsing unchanged.
    Ok(serde_json::json!({
        "message": { "role": "assistant", "content": content },
        "done": true,
        "model": model,
    }))
}

/// Call Gemini API directly (non-streaming)
pub(crate) async fn call_gemini_chat(
    messages: &[serde_json::Value],
    api_key: &str,
    model: &str,
) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .map_err(|e| e.to_string())?;

    // Convert OpenAI-format messages → Gemini format
    let mut system_text: Option<String> = None;
    let mut contents: Vec<serde_json::Value> = Vec::new();
    for msg in messages {
        let role = msg["role"].as_str().unwrap_or("user");
        let content = msg["content"].as_str().unwrap_or("");
        match role {
            "system" => system_text = Some(content.to_string()),
            "user" => contents.push(serde_json::json!({
                "role": "user", "parts": [{"text": content}]
            })),
            "assistant" | "model" => contents.push(serde_json::json!({
                "role": "model", "parts": [{"text": content}]
            })),
            _ => {}
        }
    }

    let mut body = serde_json::json!({
        "contents": contents,
        "generationConfig": { "temperature": 0.7, "top_p": 0.95, "maxOutputTokens": 1500 }
    });
    if let Some(sys) = system_text {
        body["system_instruction"] = serde_json::json!({ "parts": [{"text": sys}] });
    }

    let url = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent?key={}",
        model, api_key
    );
    let resp = client
        .post(&url)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Gemini request failed: {}", e))?;
    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Gemini response parse error: {}", e))?;

    Ok(json["candidates"][0]["content"]["parts"][0]["text"]
        .as_str()
        .unwrap_or("")
        .to_string())
}

/// Call OpenRouter API (OpenAI-compatible, non-streaming)
pub(crate) async fn call_openrouter_chat(
    messages: &[serde_json::Value],
    api_key: &str,
    model: &str,
) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .map_err(|e| e.to_string())?;

    let body = serde_json::json!({
        "model": model,
        "messages": messages,
        "temperature": 0.7,  // Balanced for instruction-following across cloud providers
        "top_p": 0.95,
        "max_tokens": 1500,
        "stream": false
    });

    let resp = client
        .post("https://openrouter.ai/api/v1/chat/completions")
        .header("Authorization", format!("Bearer {}", api_key))
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("OpenRouter request failed: {}", e))?;
    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("OpenRouter response parse error: {}", e))?;

    Ok(json["choices"][0]["message"]["content"]
        .as_str()
        .unwrap_or("")
        .to_string())
}

/// The fence NAME ends at `at`: "```toolkit" is a code fence named `toolkit`,
/// not a tool block. The renderer's recogniser (`atlasRuntime/actionFence.ts`)
/// applies the same rule, so the two readers agree about which fences are blocks.
pub(crate) fn fence_name_ended(content: &str, at: usize) -> bool {
    content[at..]
        .chars()
        .next()
        .map(|c| !(c.is_alphanumeric() || c == '_' || c == '-'))
        .unwrap_or(true)
}

/// The recognised action-fence name written at `at` (the ``` position), or
/// `None`. Longest-first, with the name boundary — exactly the renderer's
/// `actionFenceNameAt`. A fence whose info string is ` json` (leading
/// whitespace) or `toolé` is NOT an action fence; it is a named fence, which is
/// content (3.79.5 — the routed reader used to treat ` json` as recognised for
/// masking but executable via the bare-line tolerance).
fn action_fence_name_at(content: &str, at: usize) -> Option<&'static str> {
    let after = content.get(at..)?;
    if !after.starts_with("```") {
        return None;
    }
    for name in ["artifact", "action", "json", "tool", "ac"] {
        let rest = &after[3..];
        if rest.starts_with(name) && fence_name_ended(content, at + 3 + name.len()) {
            return Some(name);
        }
    }
    None
}

/// Parse all ```action ... ``` blocks from a response string.
/// Also handles plain "action" format without code fences.
/// Validates each block before returning.
pub(crate) fn parse_action_blocks_rust(content: &str) -> Vec<serde_json::Value> {
    let mut blocks = Vec::new();

    // Helper: parse a fenced block starting with `open_marker` anywhere in content.
    // Supports ```action, ```json, ```tool, ```ac, ```artifact, and ``` (plain fence).
    fn parse_fenced(content: &str, open_marker: &str, blocks: &mut Vec<serde_json::Value>) {
        let close_marker = "```";
        let mut search_from = 0;
        while let Some(start_offset) = content[search_from..].find(open_marker) {
            let abs_open = search_from + start_offset + open_marker.len();
            // The name must END at the marker: "```actionable" is not ```action.
            if !fence_name_ended(content, abs_open) {
                search_from = abs_open;
                continue;
            }
            // Skip to next newline (end of opening fence line)
            let json_start = if let Some(nl) = content[abs_open..].find('\n') {
                abs_open + nl + 1
            } else {
                break;
            };
            // Find closing fence
            if let Some(close_offset) = content[json_start..].find(close_marker) {
                let json_str = content[json_start..json_start + close_offset].trim();
                if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(json_str) {
                    if let Some(validated) = validate_action_block(&parsed) {
                        if !blocks.iter().any(|b| b == &validated) {
                            blocks.push(validated);
                        }
                    }
                }
                search_from = json_start + close_offset + close_marker.len();
            } else {
                break;
            }
        }
    }

    // Parse all fenced formats. The fence NAME varies by provider — the family
    // is the renderer's (`atlasRuntime/actionFence.ts`), and the 3.79.4 release
    // verification failed because Gemini Direct wrapped a valid Artifact action
    // in ````artifact```` while both readers knew only json|tool|action.
    parse_fenced(content, "```action", &mut blocks);
    parse_fenced(content, "```json", &mut blocks);
    parse_fenced(content, "```tool", &mut blocks);
    parse_fenced(content, "```ac", &mut blocks);
    parse_fenced(content, "```artifact", &mut blocks);
    // Plain ``` fences only if they contain {"tool" to avoid false positives
    {
        let close_marker = "```";
        let mut search_from = 0;
        while let Some(start_offset) = content[search_from..].find("```\n") {
            let abs_open = search_from + start_offset + 4; // skip "```\n"
            if let Some(close_offset) = content[abs_open..].find(close_marker) {
                let json_str = content[abs_open..abs_open + close_offset].trim();
                if json_str.contains("\"tool\"") {
                    if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(json_str) {
                        if let Some(validated) = validate_action_block(&parsed) {
                            if !blocks.iter().any(|b| b == &validated) {
                                blocks.push(validated);
                            }
                        }
                    }
                }
                search_from = abs_open + close_offset + close_marker.len();
            } else {
                break;
            }
        }
    }

    // Also catch single-line bare JSON: {"tool": "...", "args": {...}}
    //
    // The tolerance is for a model that writes its action as bare JSON with no
    // fence (the local 4B does). A line INSIDE a code fence is that fence's
    // content: a JSON example in ```` ```sql ```` is documentation, and a model
    // must not gain execution by renaming its fence (3.79.4). A BARE fence keeps
    // the tolerance, exactly as the renderer's reader does.
    let unfenced = blank_foreign_named_fences(content);
    for line in unfenced.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("{") && trimmed.contains("\"tool\"") {
            if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(trimmed) {
                if let Some(validated) = validate_action_block(&parsed) {
                    if !blocks.iter().any(|b| b == &validated) {
                        blocks.push(validated);
                    }
                }
            }
        }
    }

    blocks
}

/// The content with every TERMINATED code fence whose name is not a recognised
/// action name blanked out.
///
/// Used only for the bare-line JSON tolerance: a fenced JSON example is that
/// fence's content, while an unfenced line (or one inside a BARE fence) is still
/// the model dispatching without a language name. A fence with no closing fence
/// is not a fence, so its content counts as unfenced — the same rule the fence
/// readers apply.
pub(crate) fn blank_foreign_named_fences(content: &str) -> String {
    let mut out = String::new();
    let mut from = 0usize;
    let mut cursor = 0usize;
    while cursor < content.len() {
        let Some(rel) = content[cursor..].find("```") else { break };
        let at = cursor + rel;
        let name_start = at + 3;
        let line_end = content[name_start..].find('\n').map(|n| name_start + n).unwrap_or(content.len());
        let written = content[name_start..line_end].trim();
        let close = content[name_start..].find("```").map(|c| name_start + c);
        // The fence family is decided by the SAME rule the fence parser uses
        // (`action_fence_name_at`) — NOT by trimming the info line. ` json` is a
        // fence named ` json`, not a json block, so its content is masked and the
        // bare-line tolerance cannot read it (3.79.5).
        let is_recognised = action_fence_name_at(content, at).is_some();
        // A NAMED fence is a non-empty info string that is not itself a JSON
        // payload — the renderer's `maskForeignNamedFences` applies the identical
        // predicate, so the two readers cannot disagree about what is content.
        let named = !written.is_empty() && !written.starts_with('{') && !written.starts_with('[');
        match close {
            None => break,
            Some(close_at) => {
                if named && !is_recognised {
                    out.push_str(&content[from..at]);
                    out.push(' ');
                    from = close_at + 3;
                }
                cursor = close_at + 3;
            }
        }
    }
    out.push_str(&content[from..]);
    out
}

/// Validate an action block against allowed tools and required fields.
/// Returns the validated block or None if invalid.
fn validate_action_block(block: &serde_json::Value) -> Option<serde_json::Value> {
    // Extract tool name
    let tool = block
        .get("tool")
        .or_else(|| block.get("name"))
        .and_then(|t| t.as_str())?;

    // List of allowed tools
    let allowed_tools = [
        "create_project",
        "create_task",
        "create_note",
        "create_event",
        "create_knowledgebase",
        "link_knowledgebase",
        "update_project",
        "update_task",
        "update_note",
        "update_event",
        "delete_project",
        "delete_task",
        "delete_note",
        "delete_event",
        "list_projects",
        "list_tasks",
        "list_notes",
        "list_events",
        "search_notes",
        "global_search",
        "web_search",
    ];

    if !allowed_tools.contains(&tool) {
        eprintln!("[ActionValidation] Rejected unknown tool: {}", tool);
        return None;
    }

    // Validate args based on tool type
    let args = block
        .get("args")
        .cloned()
        .unwrap_or(serde_json::Value::Object(Default::default()));

    // Tool-specific validation
    match tool {
        "create_task" | "create_event" => {
            // These need at least a title
            let title = args.get("title").and_then(|t| t.as_str());
            if title.is_none() || title.unwrap().is_empty() {
                eprintln!("[ActionValidation] Missing required 'title' for {}", tool);
                return None;
            }
        }
        "create_project" => {
            let name = args.get("name").and_then(|n| n.as_str());
            if name.is_none() || name.unwrap().is_empty() {
                eprintln!("[ActionValidation] Missing required 'name' for create_project");
                return None;
            }
        }
        "create_note" => {
            let content = args.get("content").and_then(|c| c.as_str());
            if content.is_none() {
                // Notes can have empty content but field must exist
                eprintln!("[ActionValidation] Missing required 'content' for create_note");
                return None;
            }
        }
        "create_knowledgebase" => {
            let name = args.get("name").and_then(|n| n.as_str());
            if name.is_none() || name.unwrap().is_empty() {
                eprintln!("[ActionValidation] Missing required 'name' for create_knowledgebase");
                return None;
            }
        }
        // Update/delete operations need an id
        _ if tool.starts_with("update_") || tool.starts_with("delete_") => {
            let id = args.get("id").and_then(|i| i.as_str());
            if id.is_none() || id.unwrap().is_empty() {
                eprintln!("[ActionValidation] Missing required 'id' for {}", tool);
                return None;
            }
        }
        // Search operations need a query
        _ if tool.contains("search") => {
            let query = args.get("query").and_then(|q| q.as_str());
            if query.is_none() || query.unwrap().is_empty() {
                eprintln!("[ActionValidation] Missing required 'query' for {}", tool);
                return None;
            }
        }
        _ => {}
    }

    // Return validated block
    Some(block.clone())
}

/// Execute a single CRUD action block against the SQLite database.
/// Supports full CRUD operations: create, get, update, delete, list
pub(crate) fn execute_crud_action(
    tool_name: &str,
    args: serde_json::Value,
    default_project_id: &Option<String>,
) -> Result<serde_json::Value, String> {
    // Resolve projectId — use arg's projectId if provided, else default
    let project_id = args
        .get("projectId")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .or_else(|| default_project_id.clone())
        .unwrap_or_default();

    match tool_name {
        // ========== TASK CRUD ==========
        "create_task" => {
            let status_raw = args
                .get("status")
                .and_then(|v| v.as_str())
                .unwrap_or("todo");
            let status = normalize_status_rust(status_raw);

            // Resolve projectId - if it's a name instead of UUID, look it up
            let resolved_project_id = if !project_id.is_empty() {
                // Check if it looks like a UUID (has hyphens and length 36)
                if project_id.contains('-') && project_id.len() == 36 {
                    project_id.clone()
                } else {
                    // Treat as project name - try to find by name
                    match project_get_by_name(&project_id) {
                        Ok(Some(p)) => p.id,
                        _ => project_id.clone(), // Use as-is if lookup fails
                    }
                }
            } else {
                project_id.clone()
            };

            let mut data = args.clone();
            if let serde_json::Value::Object(ref mut map) = data {
                map.insert(
                    "projectId".to_string(),
                    serde_json::json!(resolved_project_id),
                );
                map.insert("status".to_string(), serde_json::json!(status));
                map.insert("kanbanColumn".to_string(), serde_json::json!(status));
            }
            let task = task_create(data)?;
            Ok(
                serde_json::json!({ "type": "task", "id": task.id, "title": task.title, "action": "created" }),
            )
        }
        "get_task" => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or("Task ID required")?;
            match task_get(id.to_string())? {
                Some(task) => Ok(
                    serde_json::json!({ "type": "task", "id": task.id, "title": task.title, "action": "retrieved", "data": task }),
                ),
                None => Err(format!("Task '{}' not found", id)),
            }
        }
        "update_task" => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or("Task ID required")?;
            let mut data = args.clone();
            // Remove id from data before passing to update
            if let serde_json::Value::Object(ref mut map) = data {
                map.remove("id");
                // Normalize status if provided
                if let Some(status_raw) = map.get("status").and_then(|v| v.as_str()) {
                    let status = normalize_status_rust(status_raw);
                    map.insert("status".to_string(), serde_json::json!(status));
                    map.insert("kanbanColumn".to_string(), serde_json::json!(status));
                }
            }
            let task = task_update(id.to_string(), data)?;
            Ok(
                serde_json::json!({ "type": "task", "id": task.id, "title": task.title, "action": "updated" }),
            )
        }
        "delete_task" => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or("Task ID required")?;
            task_delete(id.to_string())?;
            Ok(serde_json::json!({ "type": "task", "id": id, "action": "deleted" }))
        }
        "list_tasks" => {
            let project_id_filter = args
                .get("projectId")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .or_else(|| default_project_id.clone());
            let tasks = task_list(project_id_filter)?;
            Ok(serde_json::json!({ "type": "task_list", "count": tasks.len(), "data": tasks }))
        }

        // ========== NOTE CRUD ==========
        "create_note" => {
            // Get projectId from args or use default
            let note_project_id = args
                .get("projectId")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| project_id.clone());

            // Resolve projectId - if it's a name instead of UUID, look it up
            let resolved_project_id = if !note_project_id.is_empty() {
                // Check if it looks like a UUID (has hyphens and length 36)
                if note_project_id.contains('-') && note_project_id.len() == 36 {
                    note_project_id.clone()
                } else {
                    // Treat as project name - try to find by name
                    match project_get_by_name(&note_project_id) {
                        Ok(Some(p)) => p.id,
                        _ => note_project_id.clone(), // Use as-is if lookup fails
                    }
                }
            } else {
                note_project_id.clone()
            };

            let mut data = args.clone();
            if let serde_json::Value::Object(ref mut map) = data {
                map.insert(
                    "projectId".to_string(),
                    serde_json::json!(resolved_project_id),
                );
            }
            let note = note_create(data)?;
            Ok(
                serde_json::json!({ "type": "note", "id": note.id, "title": note.title, "action": "created" }),
            )
        }
        "get_note" => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or("Note ID required")?;
            match note_get(id.to_string())? {
                Some(note) => Ok(
                    serde_json::json!({ "type": "note", "id": note.id, "title": note.title, "action": "retrieved", "data": note }),
                ),
                None => Err(format!("Note '{}' not found", id)),
            }
        }
        "update_note" => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or("Note ID required")?;
            let mut data = args.clone();
            if let serde_json::Value::Object(ref mut map) = data {
                map.remove("id");
            }
            let note = note_update(id.to_string(), data)?;
            Ok(
                serde_json::json!({ "type": "note", "id": note.id, "title": note.title, "action": "updated" }),
            )
        }
        "delete_note" => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or("Note ID required")?;
            note_delete(id.to_string())?;
            Ok(serde_json::json!({ "type": "note", "id": id, "action": "deleted" }))
        }
        "list_notes" => {
            let project_id_filter = args
                .get("projectId")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .or_else(|| default_project_id.clone());
            let notes = note_list(project_id_filter)?;
            Ok(serde_json::json!({ "type": "note_list", "count": notes.len(), "data": notes }))
        }

        // ========== EVENT CRUD ==========
        "create_event" => {
            // Resolve projectId - if it's a name instead of UUID, look it up
            // ALWAYS resolve, even if projectId is present (could be a name, not UUID)
            let resolved_project_id = if !project_id.is_empty() {
                if project_id.contains('-') && project_id.len() == 36 {
                    // Looks like a UUID format - assume it's valid (the DB will reject invalid FK)
                    project_id.clone()
                } else {
                    // Not a UUID format, treat as project name and resolve
                    match project_get_by_name(&project_id) {
                        Ok(Some(p)) => p.id,
                        _ => project_id.clone(), // Keep original if lookup fails
                    }
                }
            } else {
                project_id.clone()
            };

            let mut data = args.clone();
            if let serde_json::Value::Object(ref mut map) = data {
                // ALWAYS set the resolved projectId (not just if missing)
                map.insert(
                    "projectId".to_string(),
                    serde_json::json!(resolved_project_id),
                );
            }
            let event = event_create(data)?;
            println!(
                "[commands] create_event resolved projectId '{}' -> '{}'",
                project_id, resolved_project_id
            );
            Ok(
                serde_json::json!({ "type": "event", "id": event.id, "title": event.title, "action": "created" }),
            )
        }
        "get_event" => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or("Event ID required")?;
            match event_get(id.to_string())? {
                Some(event) => Ok(
                    serde_json::json!({ "type": "event", "id": event.id, "title": event.title, "action": "retrieved", "data": event }),
                ),
                None => Err(format!("Event '{}' not found", id)),
            }
        }
        "update_event" => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or("Event ID required")?;
            let mut data = args.clone();
            if let serde_json::Value::Object(ref mut map) = data {
                map.remove("id");
            }
            let event = event_update(id.to_string(), data)?;
            Ok(
                serde_json::json!({ "type": "event", "id": event.id, "title": event.title, "action": "updated" }),
            )
        }
        "delete_event" => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or("Event ID required")?;
            event_delete(id.to_string())?;
            Ok(serde_json::json!({ "type": "event", "id": id, "action": "deleted" }))
        }
        "list_events" => {
            let project_id_filter = args
                .get("projectId")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .or_else(|| default_project_id.clone());
            let start_date = args.get("startDate").and_then(|v| v.as_i64());
            let end_date = args.get("endDate").and_then(|v| v.as_i64());
            let events = event_list(project_id_filter, start_date, end_date)?;
            Ok(serde_json::json!({ "type": "event_list", "count": events.len(), "data": events }))
        }

        // ========== PROJECT CRUD ==========
        "create_project" => {
            let project = project_create(args)?;
            Ok(
                serde_json::json!({ "type": "project", "id": project.id, "name": project.name, "action": "created" }),
            )
        }
        "get_project" => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or("Project ID required")?;
            match project_get(id.to_string())? {
                Some(project) => Ok(
                    serde_json::json!({ "type": "project", "id": project.id, "name": project.name, "action": "retrieved", "data": project }),
                ),
                None => Err(format!("Project '{}' not found", id)),
            }
        }
        "update_project" => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or("Project ID required")?;
            let mut data = args.clone();
            if let serde_json::Value::Object(ref mut map) = data {
                map.remove("id");
            }
            let project = project_update(id.to_string(), data)?;
            Ok(
                serde_json::json!({ "type": "project", "id": project.id, "name": project.name, "action": "updated" }),
            )
        }
        "delete_project" => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or("Project ID required")?;
            project_delete(id.to_string())?;
            Ok(serde_json::json!({ "type": "project", "id": id, "action": "deleted" }))
        }
        "list_projects" => {
            let projects = project_list()?;
            Ok(
                serde_json::json!({ "type": "project_list", "count": projects.len(), "data": projects }),
            )
        }

        // ========== FINANCE ROW CRUD ==========
        "create_finance_row" => {
            let mut data = args.clone();
            if let serde_json::Value::Object(ref mut map) = data {
                if map.get("projectId").and_then(|v| v.as_str()).is_none() {
                    map.insert("projectId".to_string(), serde_json::json!(project_id));
                }
            }
            let row = finance_row_create(data)?;
            println!("[AI] Created finance row: {}", row.id);
            Ok(
                serde_json::json!({ "type": "finance_row", "id": row.id, "name": row.name, "action": "created" }),
            )
        }
        "list_finance_rows" => {
            let project_id_filter = args
                .get("projectId")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| default_project_id.clone().unwrap_or_default());
            let rows = finance_row_list(project_id_filter)?;
            Ok(serde_json::json!({ "type": "finance_row_list", "count": rows.len(), "data": rows }))
        }
        "get_finance_row" => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or("Finance row ID required")?;
            let row = finance_row_get(id.to_string())?;
            Ok(
                serde_json::json!({ "type": "finance_row", "id": row.id, "name": row.name, "action": "retrieved", "data": row }),
            )
        }
        "get_finance_summary" => {
            let project_id_filter = args
                .get("projectId")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| default_project_id.clone().unwrap_or_default());
            let summary = finance_row_get_summary(project_id_filter)?;
            Ok(serde_json::json!({ "type": "finance_summary", "data": summary }))
        }
        "update_finance_row" => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or("Finance row ID required")?;
            let mut data = args.clone();
            if let serde_json::Value::Object(ref mut map) = data {
                map.remove("id");
            }
            let row = finance_row_update(id.to_string(), data)?;
            println!("[AI] Updated finance row: {}", row.id);
            Ok(
                serde_json::json!({ "type": "finance_row", "id": row.id, "name": row.name, "action": "updated" }),
            )
        }
        "delete_finance_row" => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or("Finance row ID required")?;
            finance_row_delete(id.to_string())?;
            println!("[AI] Deleted finance row: {}", id);
            Ok(serde_json::json!({ "type": "finance_row", "id": id, "action": "deleted" }))
        }

        // ========== DELIVERABLE CRUD ==========
        "create_deliverable" => {
            let mut data = args.clone();
            if let serde_json::Value::Object(ref mut map) = data {
                if map.get("projectId").and_then(|v| v.as_str()).is_none() {
                    map.insert("projectId".to_string(), serde_json::json!(project_id));
                }
            }
            let deliverable = deliverable_create(data)?;
            println!("[AI] Created deliverable: {}", deliverable.id);
            Ok(
                serde_json::json!({ "type": "deliverable", "id": deliverable.id, "title": deliverable.title, "action": "created" }),
            )
        }
        "list_deliverables" => {
            let project_id_filter = args
                .get("projectId")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| default_project_id.clone().unwrap_or_default());
            let deliverables = deliverable_list(project_id_filter)?;
            Ok(
                serde_json::json!({ "type": "deliverable_list", "count": deliverables.len(), "data": deliverables }),
            )
        }
        "get_deliverable" => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or("Deliverable ID required")?;
            let deliverable = deliverable_get(id.to_string())?;
            Ok(
                serde_json::json!({ "type": "deliverable", "id": deliverable.id, "title": deliverable.title, "action": "retrieved", "data": deliverable }),
            )
        }
        "get_deliverable_summary" => {
            let project_id_filter = args
                .get("projectId")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| default_project_id.clone().unwrap_or_default());
            let summary = deliverable_get_summary(project_id_filter)?;
            Ok(serde_json::json!({ "type": "deliverable_summary", "data": summary }))
        }
        "update_deliverable" => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or("Deliverable ID required")?;
            let mut data = args.clone();
            if let serde_json::Value::Object(ref mut map) = data {
                map.remove("id");
            }
            let deliverable = deliverable_update(id.to_string(), data)?;
            println!("[AI] Updated deliverable: {}", deliverable.id);
            Ok(
                serde_json::json!({ "type": "deliverable", "id": deliverable.id, "title": deliverable.title, "action": "updated" }),
            )
        }
        "delete_deliverable" => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or("Deliverable ID required")?;
            deliverable_delete(id.to_string())?;
            println!("[AI] Deleted deliverable: {}", id);
            Ok(serde_json::json!({ "type": "deliverable", "id": id, "action": "deleted" }))
        }

        // ========== KNOWLEDGEBASE (NOTEBOOK) CRUD ==========
        "create_knowledgebase" | "create_notebook" => {
            let kb = knowledgebase_create(args)?;
            Ok(
                serde_json::json!({ "type": "knowledgebase", "id": kb.id, "name": kb.name, "action": "created" }),
            )
        }
        "list_knowledgebases" | "list_notebooks" => {
            let kbs = knowledgebase_list()?;
            Ok(serde_json::json!({ "type": "knowledgebase_list", "count": kbs.len(), "data": kbs }))
        }
        "link_knowledgebase" | "link_notebook" => {
            let project_id = args
                .get("projectId")
                .or(args.get("project_id"))
                .and_then(|v| v.as_str())
                .ok_or("Project ID required")?;
            let knowledgebase_id = args
                .get("knowledgebaseId")
                .or(args.get("kbId"))
                .or(args.get("knowledgeBaseId"))
                .and_then(|v| v.as_str())
                .ok_or("Knowledgebase ID required")?;
            project_link_knowledge_base(project_id.to_string(), knowledgebase_id.to_string())?;
            Ok(
                serde_json::json!({ "type": "link", "action": "linked", "project_id": project_id, "knowledgebase_id": knowledgebase_id }),
            )
        }

        _ => Err(format!("Unknown tool in job context: {}", tool_name)),
    }
}

pub(crate) fn normalize_status_rust(raw: &str) -> &'static str {
    let s = raw.to_lowercase();
    let s = s.trim().replace('_', "-");
    if s.contains("progress") || s == "active" || s == "doing" {
        return "in-progress";
    }
    if s == "done" || s.contains("complet") || s == "finished" || s == "closed" {
        return "done";
    }
    if s == "review" || s.contains("review") {
        return "review";
    }
    if s == "blocked" || s.contains("hold") {
        return "blocked";
    }
    "todo"
}

#[cfg(test)]
mod secret_recovery_tests {
    //! Stage 2E (F6) — the full reproduction AND the regression proof in
    //! one test: a secret encrypted under one derivation context, restored
    //! (simulated) under a different one, then saved through the EXACT
    //! payload shape the real frontend sends (the full draft, including
    //! whatever `settings_get()` last returned for the key field — proven
    //! this session by reading `Settings.tsx`'s `handleSave`, which always
    //! includes `geminiApiKey` from its own component state, populated
    //! straight from `settings_get()`'s response with no sentinel
    //! awareness at all). Drives the REAL `settings_update`/`settings_get`
    //! commands against a real on-disk SQLite DB — never a helper function
    //! in isolation. Run serially (`--test-threads=1`, already the repo's
    //! mandated invocation) — shared global DB connection AND shared
    //! global encryption key.
    use super::*;
    use crate::database;
    use crate::encryption::{is_encryption_sentinel, set_key_for_test};

    const SALT: &[u8] = b"stage2e-settings-test-fixed-salt";

    fn init_test_db(name: &str) {
        let path_buf = std::env::temp_dir().join(format!("gn_secret_recovery_{}_{}.db", name, std::process::id()));
        let path = path_buf.to_str().unwrap();
        let _ = std::fs::remove_file(path);
        database::init_database(path).expect("init db");
    }

    fn raw_gemini_ciphertext() -> Option<String> {
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.query_row("SELECT gemini_api_key FROM settings WHERE id = 1", [], |r| r.get(0)).unwrap()
    }

    /// The core reproduction + regression proof.
    #[test]
    fn a_decryption_failure_sentinel_resaved_by_the_frontend_does_not_destroy_the_original_secret() {
        init_test_db("core");

        // Context A: the secret is entered and saved for real.
        set_key_for_test("PC-A", "alice", r"C:\Users\alice", SALT);
        settings_update(serde_json::json!({ "geminiApiKey": "sk-real-secret-abc123" })).unwrap();
        assert_eq!(settings_get().unwrap().gemini_api_key.as_deref(), Some("sk-real-secret-abc123"));
        let original_ciphertext = raw_gemini_ciphertext().expect("a ciphertext was stored");
        assert!(original_ciphertext.starts_with("enc:v2:"));

        // Simulated restore onto a different context (a different machine,
        // or the same machine with a regenerated salt — either way, the
        // key derived is different, and this app's own DB rows travelled
        // via a backup that never carried the salt file — see backup.rs's
        // BACKUP_FILE_DIRS).
        set_key_for_test("PC-B", "someone-else", r"C:\Users\someone-else", SALT);
        let loaded = settings_get().unwrap();
        let sentinel_value = loaded.gemini_api_key.expect("a value is still returned, not silently dropped");
        assert!(is_encryption_sentinel(&sentinel_value), "expected a sentinel, got: {}", sentinel_value);

        // The exact real-world shape: the frontend changes ONE unrelated
        // setting (theme) and saves the FULL draft it holds — which
        // includes the sentinel string it received above, because
        // Settings.tsx has no sentinel awareness and always resends
        // whatever is in its geminiApiKey component state.
        settings_update(serde_json::json!({
            "theme": "dark",
            "geminiApiKey": sentinel_value,
        })).unwrap();

        // The unrelated change DID apply...
        assert_eq!(settings_get().unwrap().theme, "dark");

        // ...but the original ciphertext must be BYTE-FOR-BYTE unchanged —
        // not re-encrypted as the sentinel text, not cleared, not touched.
        let ciphertext_after_save = raw_gemini_ciphertext().expect("ciphertext must still be present");
        assert_eq!(
            ciphertext_after_save, original_ciphertext,
            "the unrelated Settings save must not have touched the encrypted secret at all"
        );

        // The ultimate proof of recoverability: switch back to the ORIGINAL
        // context and confirm the secret still decrypts correctly — it was
        // never destroyed, only temporarily unreadable.
        set_key_for_test("PC-A", "alice", r"C:\Users\alice", SALT);
        assert_eq!(
            settings_get().unwrap().gemini_api_key.as_deref(),
            Some("sk-real-secret-abc123"),
            "the secret must still be recoverable once the correct context returns"
        );
    }

    /// Multiple encrypted fields: one failing to decrypt must not corrupt
    /// or even touch the others.
    #[test]
    fn one_undecryptable_field_does_not_affect_other_encrypted_fields() {
        init_test_db("multi_field");

        set_key_for_test("PC-A", "alice", r"C:\Users\alice", SALT);
        settings_update(serde_json::json!({
            "geminiApiKey": "sk-gemini-secret",
            "openRouterApiKey": "sk-or-secret",
            "anthropicApiKey": "sk-anthropic-secret",
        })).unwrap();

        set_key_for_test("PC-B", "bob", r"C:\Users\bob", SALT);
        let loaded = settings_get().unwrap();
        assert!(is_encryption_sentinel(&loaded.gemini_api_key.clone().unwrap()));
        assert!(is_encryption_sentinel(&loaded.open_router_api_key.clone().unwrap()));
        assert!(is_encryption_sentinel(&loaded.anthropic_api_key.clone().unwrap()));

        // Save with all three sentinels resent, as the frontend would.
        settings_update(serde_json::json!({
            "geminiApiKey": loaded.gemini_api_key,
            "openRouterApiKey": loaded.open_router_api_key,
            "anthropicApiKey": loaded.anthropic_api_key,
        })).unwrap();

        set_key_for_test("PC-A", "alice", r"C:\Users\alice", SALT);
        let restored = settings_get().unwrap();
        assert_eq!(restored.gemini_api_key.as_deref(), Some("sk-gemini-secret"));
        assert_eq!(restored.open_router_api_key.as_deref(), Some("sk-or-secret"));
        assert_eq!(restored.anthropic_api_key.as_deref(), Some("sk-anthropic-secret"));
    }

    /// Secret re-entry: the user explicitly typing a NEW key under the new
    /// context must genuinely replace the old, unusable one — the
    /// sentinel-filtering must not block a real, deliberate change.
    #[test]
    fn explicit_re_entry_under_the_new_context_genuinely_replaces_the_old_secret() {
        init_test_db("reentry");

        set_key_for_test("PC-A", "alice", r"C:\Users\alice", SALT);
        settings_update(serde_json::json!({ "geminiApiKey": "sk-old-secret" })).unwrap();

        set_key_for_test("PC-B", "bob", r"C:\Users\bob", SALT);
        // The user notices the key doesn't work and types a brand new one.
        settings_update(serde_json::json!({ "geminiApiKey": "sk-new-secret-typed-by-user" })).unwrap();

        // It is usable immediately, under the CURRENT (B) context.
        assert_eq!(
            settings_get().unwrap().gemini_api_key.as_deref(),
            Some("sk-new-secret-typed-by-user")
        );

        // And the OLD secret is gone — this was an intentional replace,
        // not a preserve. Confirmed by checking A can no longer produce
        // the new key (different ciphertext/key entirely).
        set_key_for_test("PC-A", "alice", r"C:\Users\alice", SALT);
        let under_a = settings_get().unwrap().gemini_api_key.unwrap_or_default();
        assert_ne!(under_a, "sk-new-secret-typed-by-user");
    }

    /// A backup/restore with no secrets configured at all must restore
    /// normally — the sentinel machinery must never fire on a genuinely
    /// empty field.
    #[test]
    fn no_secret_configured_restores_and_saves_normally() {
        init_test_db("no_secrets");
        set_key_for_test("PC-A", "alice", r"C:\Users\alice", SALT);

        let loaded = settings_get().unwrap();
        assert!(loaded.gemini_api_key.unwrap_or_default().is_empty());

        settings_update(serde_json::json!({ "theme": "dark" })).unwrap();
        let after = settings_get().unwrap();
        assert_eq!(after.theme, "dark");
        // settings_update's SQL always writes a value for every column
        // (None becomes "" at write time, pre-existing/unrelated behaviour)
        // — either representation of "not configured" is correct here, and
        // neither is ever mistaken for a sentinel: encrypt_field/
        // decrypt_field both special-case an empty string as a no-op.
        assert!(after.gemini_api_key.unwrap_or_default().is_empty());
    }

    /// Same-machine regression: Stage 1's proven behaviour must still
    /// hold — a secret set and read back within the SAME context works
    /// exactly as before, unaffected by this stage's changes.
    #[test]
    fn same_context_round_trip_is_unaffected() {
        init_test_db("same_context");
        set_key_for_test("PC-A", "alice", r"C:\Users\alice", SALT);

        settings_update(serde_json::json!({ "geminiApiKey": "sk-stable-secret" })).unwrap();
        settings_update(serde_json::json!({ "theme": "dark" })).unwrap(); // unrelated save, same context
        assert_eq!(settings_get().unwrap().gemini_api_key.as_deref(), Some("sk-stable-secret"));
        assert_eq!(settings_get().unwrap().theme, "dark");
    }

    // B4 (v3.79.21) — saving ONE provider's credential must never touch another
    // provider's stored ciphertext, in either direction.
    fn raw_field(column: &str) -> String {
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.query_row(
            &format!("SELECT {} FROM settings WHERE id = 1", column),
            [],
            |r| r.get::<_, String>(0),
        )
        .unwrap()
    }

    #[test]
    fn saving_one_provider_never_touches_another_providers_ciphertext() {
        init_test_db("provider_isolation");
        set_key_for_test("PC-A", "alice", r"C:\Users\alice", SALT);

        settings_update(serde_json::json!({
            "geminiApiKey": "AIza-gemini-original",
            "openRouterApiKey": "sk-or-original",
            "deepseekApiKey": "sk-deepseek-original",
            "openaiApiKey": "sk-openai-original",
        }))
        .unwrap();

        let gem = raw_field("gemini_api_key");
        let or = raw_field("open_router_api_key");
        let ds = raw_field("deepseek_api_key");
        let oa = raw_field("openai_api_key");
        for (name, v) in [("gemini", &gem), ("openrouter", &or), ("deepseek", &ds), ("openai", &oa)] {
            assert!(v.starts_with("enc:v2:"), "{name} must be stored encrypted, got {v}");
        }

        // Save a NEW OpenRouter key; the other three ciphertexts must be
        // byte-for-byte unchanged.
        settings_update(serde_json::json!({ "openRouterApiKey": "sk-or-replaced" })).unwrap();
        assert_ne!(raw_field("open_router_api_key"), or, "the saved provider must change");
        assert_eq!(raw_field("gemini_api_key"), gem, "saving OpenRouter must not touch Gemini");
        assert_eq!(raw_field("deepseek_api_key"), ds, "saving OpenRouter must not touch DeepSeek");
        assert_eq!(raw_field("openai_api_key"), oa, "saving OpenRouter must not touch the custom endpoint");

        // …and the reverse direction: save a new Gemini key, other providers stay put.
        let or_after = raw_field("open_router_api_key");
        settings_update(serde_json::json!({ "geminiApiKey": "AIza-gemini-replaced" })).unwrap();
        assert_ne!(raw_field("gemini_api_key"), gem, "the saved provider must change");
        assert_eq!(raw_field("open_router_api_key"), or_after, "saving Gemini must not touch OpenRouter");
        assert_eq!(raw_field("deepseek_api_key"), ds);
        assert_eq!(raw_field("openai_api_key"), oa);

        // And each newly saved value decrypts correctly under the live context.
        let loaded = settings_get().unwrap();
        assert_eq!(loaded.gemini_api_key.as_deref(), Some("AIza-gemini-replaced"));
        assert_eq!(loaded.open_router_api_key.as_deref(), Some("sk-or-replaced"));
        assert_eq!(loaded.deepseek_api_key.as_deref(), Some("sk-deepseek-original"));
        assert_eq!(loaded.openai_api_key.as_deref(), Some("sk-openai-original"));
    }
}

#[cfg(test)]
mod action_fence_tests {
    //! 3.79.4 — the router path on the routed (Telegram / API) surface reads the
    //! same fence FAMILY the renderer does. The release verification failed
    //! because Gemini Direct wrote a valid action inside ```` ```artifact ```` and
    //! this reader (and every renderer reader) knew only json|tool|action, so the
    //! block executed nothing while the raw JSON reached the user.
    //!
    //! Pure: no DB, no global connection — safe in the parallel suite.
    use super::*;

    fn tool_of(blocks: &[serde_json::Value]) -> Vec<String> {
        blocks
            .iter()
            .map(|b| b.get("tool").and_then(|t| t.as_str()).unwrap_or("").to_string())
            .collect()
    }

    /// Wrapping ONE real action in each recognised fence name dispatches it.
    #[test]
    fn every_recognised_fence_name_dispatches_the_same_action() {
        let body = r#"{"tool":"create_task","args":{"title":"Steypa"}}"#;
        for name in ["action", "json", "tool", "ac", "artifact"] {
            let text = format!("```{}\n{}\n```", name, body);
            let blocks = parse_action_blocks_rust(&text);
            assert_eq!(tool_of(&blocks), vec!["create_task".to_string()], "fence {name}");
            assert_eq!(
                blocks[0].get("args").and_then(|a| a.get("title")).and_then(|t| t.as_str()),
                Some("Steypa"),
                "fence {name} kept its arguments"
            );
        }
    }

    /// The provider variance the 3.79.4 acceptance captured: an action inside
    /// ```` ```artifact ```` is a block, not prose.
    #[test]
    fn an_artifact_fenced_action_is_parsed() {
        let text = "```artifact\n{\"tool\":\"create_task\",\"args\":{\"title\":\"Niðurrif\"}}\n```";
        let blocks = parse_action_blocks_rust(text);
        assert_eq!(tool_of(&blocks), vec!["create_task".to_string()]);
    }

    /// A code fence is not a block: the name must END at the marker, and only
    /// the recognised names count — a model must not gain execution by renaming
    /// its fence, and a JSON example in documentation stays text.
    #[test]
    fn ordinary_and_unknown_code_fences_are_not_blocks() {
        let body = r#"{"tool":"create_task","args":{"title":"Steypa"}}"#;
        for name in ["typescript", "javascript", "sql", "markdown", "text", "yaml", "banana", "toolkit"] {
            let text = format!("```{}\n{}\n```", name, body);
            let blocks = parse_action_blocks_rust(&text);
            assert!(blocks.is_empty(), "fence {name} must not dispatch");
        }
    }

    /// Malformed inner content behaves exactly as it does under ```action —
    /// adding the alias must not make invalid content acceptable.
    #[test]
    fn an_invalid_body_inside_an_artifact_fence_is_still_refused() {
        for body in [
            "{\"tool\":\"create_task\",\"args\":{\"title\":\"x\"",   // unterminated
            "{\"tool\":\"not_a_real_tool\",\"args\":{}}",            // unknown tool
            "{\"tool\":\"create_task\",\"args\":{}}",                // missing required title
        ] {
            let text = format!("```artifact\n{}\n```", body);
            assert!(
                parse_action_blocks_rust(&text).is_empty(),
                "an invalid block must stay invalid: {body}"
            );
        }
    }

    /// 3.79.5 (adversarial review) — a fence whose info string is not EXACTLY an
    /// action name is a NAMED code fence, and its content is content. The routed
    /// reader used to treat ` json` / ` ac` as recognised for masking (so it did
    /// not blank them) while `parse_fenced` did not parse them — leaving the
    /// bare-line tolerance to execute a JSON example the renderer masked.
    #[test]
    fn a_spaced_action_fence_name_is_content() {
        let body = r#"{"tool":"create_task","args":{"title":"x"}}"#;
        for name in [" json", " ac", "\tjson", " action"] {
            let text = format!("```{}\n{}\n```", name, body);
            let blocks = parse_action_blocks_rust(&text);
            assert!(
                blocks.is_empty(),
                "a fence named {name:?} executed: {:?}",
                blocks
            );
        }
    }

    /// 3.79.5 — any other named fence is content too: a numeric name, an
    /// underscore name, a punctuated name, and a Unicode continuation
    /// ("```toolé" continues the name, so it is not the `tool` fence). The
    /// renderer's `maskForeignNamedFences` applies the identical rule.
    #[test]
    fn non_action_named_fences_are_content() {
        let body = r#"{"tool":"create_task","args":{"title":"x"}}"#;
        for name in ["123", "_x", "sql; drop table x", "toolé", "json5", "toolkit"] {
            let text = format!("```{}\n{}\n```", name, body);
            let blocks = parse_action_blocks_rust(&text);
            assert!(
                blocks.is_empty(),
                "a fence named {name:?} executed: {:?}",
                blocks
            );
        }
    }

    /// The fallback tolerance itself is unchanged: an unfenced single-line
    /// object and a BARE fence still dispatch (the shapes a local 4B writes).
    #[test]
    fn the_unfenced_and_bare_fence_tolerance_survives() {
        let body = r#"{"tool":"create_task","args":{"title":"x"}}"#;
        assert_eq!(parse_action_blocks_rust(body).len(), 1, "unfenced dispatch");
        let bare = format!("```\n{}\n```", body);
        assert_eq!(parse_action_blocks_rust(&bare).len(), 1, "bare-fence dispatch");
    }
}
