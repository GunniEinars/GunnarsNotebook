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
// TELEGRAM BOT COMMANDS
// ============================================================================

/// Returns the current bot status: { running: bool, username: string | null }
#[command]
pub fn telegram_get_status() -> Result<serde_json::Value, String> {
    let (running, username) = crate::telegram_bot::get_status();
    Ok(serde_json::json!({
        "running": running,
        "username": username,
    }))
}

/// Validate a bot token without saving or starting anything.
/// Returns { ok: bool, username: string | null, error: string | null }
#[command]
pub async fn telegram_test_token(token: String) -> Result<serde_json::Value, String> {
    match crate::telegram_bot::test_token(&token).await {
        Ok(username) => Ok(serde_json::json!({ "ok": true, "username": username, "error": null })),
        Err(e) => Ok(serde_json::json!({ "ok": false, "username": null, "error": e })),
    }
}

/// Save the bot token and start the polling loop. Returns the bot @username.
#[command]
pub async fn telegram_start(app: tauri::AppHandle, token: String) -> Result<String, String> {
    // Persist the token in user_preferences so it survives restarts
    save_telegram_token_to_prefs(&token)?;
    // Resolve data directory for file storage (through the ONE resolver, so an
    // isolated root keeps Telegram downloads out of production too).
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {}", e))
        .map(|d| crate::paths::resolve_data_dir(&d))?;
    // Start (validates token again internally, creates telegram_downloads dir)
    crate::telegram_bot::start(token, data_dir).await
}

/// Stop the running bot and clear the stored token.
#[command]
pub fn telegram_stop() -> Result<(), String> {
    // Clear the stored token so it doesn't auto-start next time
    clear_telegram_token_from_prefs()?;
    crate::telegram_bot::stop();
    Ok(())
}

/// Returns the current proactive-push target so the UI can show whether — and to
/// whom — Atlas alerts can be delivered: { chatId: number, username: string|null }.
/// chatId 0 means no one has messaged the bot yet (nothing to push to).
#[command]
pub fn telegram_get_push_target() -> serde_json::Value {
    let (chat_id, username) = crate::telegram_bot::get_push_target();
    serde_json::json!({ "chatId": chat_id, "username": username })
}

/// Send a proactive push notification via the running Telegram bot.
/// Requires that the bot has received at least one message (to know the chat_id).
#[command]
pub async fn telegram_send_push(text: String) -> Result<bool, String> {
    let token = get_telegram_token_from_prefs()
        .map_err(|e| format!("Failed to read token: {}", e))?
        .ok_or_else(|| "Telegram bot not configured".to_string())?;
    let sent = crate::telegram_bot::send_proactive_push(&token, &text).await;
    Ok(sent)
}

/// Send an Atlas approval request to Telegram with inline ✅/❌ keyboard.
/// approval_id is embedded in callback data so the user's tap is routed back.
#[command]
pub async fn telegram_send_approval_request(
    approval_id: String,
    tool_name: String,
    reasoning: String,
    project_name: String,
    project_id: String,
) -> Result<bool, String> {
    let token = get_telegram_token_from_prefs()
        .map_err(|e| format!("Failed to read token: {}", e))?
        .ok_or_else(|| "Telegram bot not configured".to_string())?;

    let message = format!(
        "🤖 *Atlas wants to act*\n\n\
         📌 *Project:* {}\n\
         🔧 *Action:* {}\n\
         💬 *Reason:* {}\n\n\
         Tap below to approve or reject:",
        project_name,
        tool_name.replace('_', " "),
        reasoning
    );

    let sent = crate::telegram_bot::send_approval_request(
        &token,
        &approval_id,
        &message,
        &project_id,
    )
    .await;
    Ok(sent)
}

/// Drain all pending Telegram approval results (approved/rejected via inline keyboard).
/// Returns a JSON array of {approvalId, approved, projectId} objects. Only
/// callbacks that passed sender/chat/approval/project binding are present.
#[command]
pub fn telegram_drain_approval_results() -> Vec<serde_json::Value> {
    crate::telegram_bot::drain_approval_results()
        .into_iter()
        .map(|result| {
            serde_json::json!({
                "approvalId": result.approval_id,
                "approved": result.approved,
                "projectId": result.project_id,
            })
        })
        .collect()
}

// ── Token persistence helpers (separate from IPC commands) ──────────────────

fn save_telegram_token_to_prefs(token: &str) -> Result<(), String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    // Ensure table exists
    conn.execute(
        "CREATE TABLE IF NOT EXISTS user_preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
        [],
    )
    .map_err(|e| e.to_string())?;

    // Load existing prefs
    let existing_json: String = conn
        .query_row(
            "SELECT value FROM user_preferences WHERE key = 'main'",
            [],
            |row| row.get(0),
        )
        .unwrap_or_else(|_| "{}".to_string());

    let mut prefs: serde_json::Value =
        serde_json::from_str(&existing_json).unwrap_or(serde_json::json!({}));

    prefs["telegramBotToken"] = serde_json::Value::String(token.to_string());

    let json_str = serde_json::to_string(&prefs).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT OR REPLACE INTO user_preferences (key, value) VALUES ('main', ?1)",
        rusqlite::params![json_str],
    )
    .map_err(|e| e.to_string())?;

    Ok(())
}

fn get_telegram_token_from_prefs() -> Result<Option<String>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let existing_json: String = conn
        .query_row(
            "SELECT value FROM user_preferences WHERE key = 'main'",
            [],
            |row| row.get(0),
        )
        .unwrap_or_else(|_| "{}".to_string());
    let prefs: serde_json::Value =
        serde_json::from_str(&existing_json).unwrap_or(serde_json::json!({}));
    let token = prefs["telegramBotToken"].as_str().unwrap_or("").to_string();
    if token.is_empty() {
        Ok(None)
    } else {
        Ok(Some(token))
    }
}

fn clear_telegram_token_from_prefs() -> Result<(), String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let existing_json: String = conn
        .query_row(
            "SELECT value FROM user_preferences WHERE key = 'main'",
            [],
            |row| row.get(0),
        )
        .unwrap_or_else(|_| "{}".to_string());

    let mut prefs: serde_json::Value =
        serde_json::from_str(&existing_json).unwrap_or(serde_json::json!({}));

    // Set to empty string (preserves the key so frontend can detect "was configured")
    prefs["telegramBotToken"] = serde_json::Value::String(String::new());

    let json_str = serde_json::to_string(&prefs).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT OR REPLACE INTO user_preferences (key, value) VALUES ('main', ?1)",
        rusqlite::params![json_str],
    )
    .map_err(|e| e.to_string())?;

    Ok(())
}
