#![allow(unused_imports)]
use super::*;
use crate::database;
use chrono::{Datelike, Timelike};
use rusqlite::types::Null;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use std::collections::HashMap;
use std::time::{Duration, Instant};
use tokio::sync::watch;
use tauri::{command, Manager};
use uuid::Uuid;
use std::collections::VecDeque;

// ============================================================================
// AI COMMANDS (Stubs - require LLM integration)
// ============================================================================

#[command]
pub async fn ai_ollama_request(
    method: String,
    endpoint: String,
    body: serde_json::Value,
) -> Result<serde_json::Value, String> {
    use crate::ollama_client;
    let url = format!("{}{}", ollama_client::OLLAMA_BASE_URL, endpoint);
    println!("[Commands] ai_ollama_request: {} {}", method, endpoint);

    // 300s timeout: vision model + image can take 3-5 min on CPU-first setup
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(300))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

    let response = match method.to_uppercase().as_str() {
        "GET" => client.get(&url).send().await,
        "POST" => client.post(&url).json(&body).send().await,
        _ => return Err(format!("Unsupported method: {}", method)),
    }
    .map_err(|e| format!("Ollama request failed: {}", e))?;

    if !response.status().is_success() {
        let status = response.status();
        let error_text = response.text().await.unwrap_or_default();
        return Err(format!(
            "Ollama returned error: {} - {}",
            status, error_text
        ));
    }

    let data = response
        .json::<serde_json::Value>()
        .await
        .map_err(|e| format!("Failed to parse Ollama response: {}", e))?;

    Ok(data)
}

#[command]
pub async fn ollama_health_check() -> Result<serde_json::Value, String> {
    use crate::ollama_client;
    let tags_url = format!("{}/api/tags", ollama_client::OLLAMA_BASE_URL);
    let ps_url = format!("{}/api/ps", ollama_client::OLLAMA_BASE_URL);
    println!(
        "[Commands] ollama_health_check called, tags URL: {}",
        tags_url
    );

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

    // Check available models
    let tags_response = client
        .get(&tags_url)
        .send()
        .await
        .map_err(|e| format!("Failed to connect to Ollama: {}", e))?;

    if !tags_response.status().is_success() {
        return Err(format!("Ollama tags returned: {}", tags_response.status()));
    }

    let tags_data = tags_response
        .json::<serde_json::Value>()
        .await
        .map_err(|e| format!("Failed to parse tags response: {}", e))?;

    // Check running models
    let ps_response = client
        .get(&ps_url)
        .send()
        .await
        .map_err(|e| format!("Failed to get running models: {}", e))?;

    let ps_data = if ps_response.status().is_success() {
        ps_response
            .json::<serde_json::Value>()
            .await
            .unwrap_or(serde_json::json!({"models": []}))
    } else {
        serde_json::json!({"models": []})
    };

    // Combine data
    let mut result = tags_data;
    result["running_models"] = ps_data["models"].clone();
    result["default_model_loaded"] = serde_json::Value::Bool(
        ps_data["models"]
            .as_array()
            .unwrap_or(&vec![])
            .iter()
            .any(|m| m["name"] == crate::ollama_client::default_model()),
    );

    println!("[Commands] Ollama health check result: models available: {}, running: {}, default loaded: {}",
        result["models"].as_array().map(|a| a.len()).unwrap_or(0),
        result["running_models"].as_array().map(|a| a.len()).unwrap_or(0),
        result["default_model_loaded"]);

    Ok(result)
}

/// Check llama-server health — used by frontend to show correct status badge
/// when AI_BACKEND is "llamacpp". Returns healthy=true if llama-server responds.
#[command]
pub async fn llamacpp_health_check() -> Result<serde_json::Value, String> {
    let health = crate::llama_client::check_health().await?;
    let model_path = crate::constants::default_gguf_model_path();
    let model_name = model_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("unknown")
        .to_string();
    let model_path_str = model_path.display().to_string();
    let port = crate::llama_server_manager::get_server_port();
    let process_running = crate::llama_server_manager::is_llama_server_running();
    Ok(serde_json::json!({
        "healthy": health.healthy,
        "backend": crate::constants::AI_BACKEND,
        "modelName": model_name,
        "modelPath": model_path_str,
        "port": port,
        "processRunning": process_running,
    }))
}

/// Pre-warm the model by sending a dummy request to load it into memory.
/// This ensures the model is resident and ready for subsequent requests.
/// Uses keep_alive=-1 to keep the model loaded indefinitely.
pub async fn warm_model(model: &str) -> Result<(), String> {
    use crate::ollama_client;

    println!("[Commands] Pre-warming model: {}", model);

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(180))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

    let body = serde_json::json!({
        "model": model,
        "messages": [{"role": "user", "content": "hi"}],
        "stream": false,
        "keep_alive": "-1s",
        "options": {
            "num_predict": 10,
            "num_ctx": 16384,
            "temperature": 0.3,
        }
    });

    match client
        .post(format!("{}/api/chat", ollama_client::OLLAMA_BASE_URL))
        .json(&body)
        .send()
        .await
    {
        Ok(response) => {
            if response.status().is_success() {
                println!("[Commands] Model {} warmed up successfully", model);
                Ok(())
            } else {
                println!(
                    "[Commands] Warning: Model warmup returned status {}",
                    response.status()
                );
                Ok(()) // Non-fatal — model may still work
            }
        }
        Err(e) => {
            println!("[Commands] Warning: Model warmup failed: {}", e);
            Ok(()) // Non-fatal — don't block startup
        }
    }
}

#[command]
pub async fn api_health_check() -> Result<serde_json::Value, String> {
    let url = "http://127.0.0.1:9001/health";
    println!("[Commands] api_health_check called, URL: {}", url);

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(3))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

    let response = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("Failed to connect to API server: {}", e))?;

    if !response.status().is_success() {
        return Err(format!("API server returned: {}", response.status()));
    }

    Ok(serde_json::json!({ "status": "ok", "port": 9001 }))
}

#[command]
pub async fn ai_chat(data: serde_json::Value) -> Result<serde_json::Value, String> {
    let prompt = data.get("prompt").and_then(|v| v.as_str()).unwrap_or("");
    let system = data.get("system").and_then(|v| v.as_str());
    let model = data.get("model").and_then(|v| v.as_str());
    let temperature = data
        .get("temperature")
        .and_then(|v| v.as_f64())
        .map(|t| t as f32);
    let session_id = data
        .get("sessionId")
        .or_else(|| data.get("session_id"))
        .and_then(|v| v.as_str());

    let model_name = model
        .unwrap_or(&crate::ollama_client::default_model())
        .to_string();
    println!(
        "[AI] Chat request via BackendRouter (model: {})",
        model_name
    );

    // Build messages from prompt+system format
    let mut messages: Vec<serde_json::Value> = Vec::new();
    if let Some(sys) = system {
        if !sys.is_empty() {
            messages.push(serde_json::json!({"role": "system", "content": sys}));
        }
    }
    messages.push(serde_json::json!({"role": "user", "content": prompt}));

    // Start timing
    let start_time = std::time::Instant::now();

    // Use BackendRouter for abstraction
    let router = crate::inference_backend::get_backend_router();
    let backend = router.get_backend(crate::constants::AI_BACKEND);

    match backend
        .chat_completion(messages, &model_name, Some(2000), temperature)
        .await
    {
        Ok(response_text) => {
            let duration_ms = start_time.elapsed().as_millis() as f64;

            // Record successful response time
            let _ = performance_metric_create_inner(serde_json::json!({
                "metricType": "ai_response_time",
                "value": duration_ms,
                "metadata": {
                    "model": model_name,
                    "promptLength": prompt.len(),
                    "responseLength": response_text.len(),
                },
                "sessionId": session_id
            }));

            Ok(serde_json::json!({
                "content": response_text,
                "model": model_name,
                "done": true,
            }))
        }
        Err(e) => {
            let duration_ms = start_time.elapsed().as_millis() as f64;

            // Record error metric
            let _ = performance_metric_create_inner(serde_json::json!({
                "metricType": "ai_error",
                "value": duration_ms,
                "metadata": {
                    "model": model_name,
                    "error": e.to_string(),
                    "promptLength": prompt.len()
                },
                "sessionId": session_id
            }));

            Err(format!(
                "AI backend error: {}. Is the AI backend running?",
                e
            ))
        }
    }
}

// Helper function to create performance metrics without async (for use in async contexts)
fn performance_metric_create_inner(data: serde_json::Value) -> Result<(), String> {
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

    Ok(())
}

#[command]
pub fn ai_get_project_context(id: String) -> Result<serde_json::Value, String> {
    println!("[AI] Building project context for: {}", id);
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    // Fetch project details
    let project: serde_json::Value = conn.query_row(
        "SELECT id, name, description, status, type, created_at, updated_at FROM projects WHERE id = ?1",
        [&id],
        |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, String>(0)?,
                "name": row.get::<_, String>(1)?,
                "description": row.get::<_, Option<String>>(2)?,
                "status": row.get::<_, String>(3)?,
                "type": row.get::<_, String>(4)?,
                "createdAt": row.get::<_, i64>(5)?,
                "updatedAt": row.get::<_, i64>(6)?,
            }))
        },
    ).map_err(|e| e.to_string())?;

    // Fetch tasks for this project
    let mut tasks_stmt = conn
        .prepare("SELECT id, title, description, status, priority, project_id, created_at, updated_at FROM tasks WHERE project_id = ?1 ORDER BY created_at DESC")
        .map_err(|e| e.to_string())?;

    let tasks: Vec<serde_json::Value> = tasks_stmt
        .query_map([&id], |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, String>(0)?,
                "title": row.get::<_, String>(1)?,
                "description": row.get::<_, Option<String>>(2)?,
                "status": row.get::<_, String>(3)?,
                "priority": row.get::<_, String>(4)?,
                "projectId": row.get::<_, String>(5)?,
                "createdAt": row.get::<_, i64>(6)?,
                "updatedAt": row.get::<_, i64>(7)?,
            }))
        })
        .map_err(|e| e.to_string())?
        .flatten()
        .collect();

    // Calculate task summary
    let task_summary = {
        let total = tasks.len();
        let done = tasks
            .iter()
            .filter(|t| t.get("status").and_then(|s| s.as_str()) == Some("done"))
            .count();
        let in_progress = tasks
            .iter()
            .filter(|t| t.get("status").and_then(|s| s.as_str()) == Some("in_progress"))
            .count();
        serde_json::json!({
            "total": total,
            "done": done,
            "inProgress": in_progress,
        })
    };

    // Fetch notes for this project
    let mut notes_stmt = conn
        .prepare("SELECT id, title, content, project_id, created_at, updated_at FROM notes WHERE project_id = ?1 ORDER BY updated_at DESC")
        .map_err(|e| e.to_string())?;

    let notes: Vec<serde_json::Value> = notes_stmt
        .query_map([&id], |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, String>(0)?,
                "title": row.get::<_, String>(1)?,
                "content": row.get::<_, Option<String>>(2)?,
                "projectId": row.get::<_, Option<String>>(3)?,
                "createdAt": row.get::<_, i64>(4)?,
                "updatedAt": row.get::<_, i64>(5)?,
            }))
        })
        .map_err(|e| e.to_string())?
        .flatten()
        .collect();

    // Fetch events for this project
    let mut events_stmt = conn
        .prepare("SELECT id, title, start_date, end_date, project_id FROM events WHERE project_id = ?1 ORDER BY start_date")
        .map_err(|e| e.to_string())?;

    let events: Vec<serde_json::Value> = events_stmt
        .query_map([&id], |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, String>(0)?,
                "title": row.get::<_, String>(1)?,
                "startDate": row.get::<_, Option<i64>>(2)?,
                "endDate": row.get::<_, Option<i64>>(3)?,
                "projectId": row.get::<_, String>(4)?,
            }))
        })
        .map_err(|e| e.to_string())?
        .flatten()
        .collect();

    // Fetch knowledge bases linked to this project
    let mut kbs_stmt = conn
        .prepare("SELECT kb.id, kb.name, kb.description FROM knowledge_bases kb JOIN project_knowledge_bases pkb ON kb.id = pkb.knowledge_base_id WHERE pkb.project_id = ?1")
        .map_err(|e| e.to_string())?;

    let knowledge_bases: Vec<serde_json::Value> = kbs_stmt
        .query_map([&id], |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, String>(0)?,
                "name": row.get::<_, String>(1)?,
                "description": row.get::<_, Option<String>>(2)?,
            }))
        })
        .map_err(|e| e.to_string())?
        .flatten()
        .collect();

    // Fetch existing ai_contexts (project briefs, etc.)
    let mut stmt = conn
        .prepare("SELECT * FROM ai_contexts WHERE project_id = ?1")
        .map_err(|e| e.to_string())?;

    let rows = stmt.query_map([&id], |row| {
        let data_str: String = row.get(3)?;
        Ok(serde_json::json!({
            "id": row.get::<_, String>(0)?,
            "projectId": row.get::<_, String>(1)?,
            "type": row.get::<_, String>(2)?,
            "data": serde_json::from_str::<serde_json::Value>(&data_str).unwrap_or(serde_json::json!({})),
            "tokenCount": row.get::<_, i32>(4)?,
            "createdAt": row.get::<_, i64>(5)?,
            "updatedAt": row.get::<_, i64>(6)?,
        }))
    }).map_err(|e| e.to_string())?;

    let context_results: Vec<_> = rows.flatten().collect();

    // Fetch finance rows for this project
    let mut finance_stmt = conn
        .prepare("SELECT id, project_id, code, name, division, phase, sort_order, budget_hours, actual_hours, progress_percent, owner_user_id, target_date, notes, created_at, updated_at FROM project_finance_rows WHERE project_id = ?1 ORDER BY sort_order, name")
        .map_err(|e| e.to_string())?;

    let finance_rows: Vec<serde_json::Value> = finance_stmt
        .query_map([&id], |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, String>(0)?,
                "projectId": row.get::<_, String>(1)?,
                "code": row.get::<_, Option<String>>(2)?,
                "name": row.get::<_, String>(3)?,
                "division": row.get::<_, Option<String>>(4)?,
                "phase": row.get::<_, Option<String>>(5)?,
                "sortOrder": row.get::<_, i32>(6)?,
                "budgetHours": row.get::<_, f64>(7)?,
                "actualHours": row.get::<_, f64>(8)?,
                "progressPercent": row.get::<_, f64>(9)?,
                "ownerUserId": row.get::<_, Option<String>>(10)?,
                "targetDate": row.get::<_, Option<i64>>(11)?,
                "notes": row.get::<_, Option<String>>(12)?,
                "createdAt": row.get::<_, i64>(13)?,
                "updatedAt": row.get::<_, i64>(14)?,
            }))
        })
        .map_err(|e| e.to_string())?
        .flatten()
        .collect();

    // Fetch finance summary
    let finance_summary = {
        let rows = conn.query_row(
            "SELECT COALESCE(SUM(budget_hours), 0), COALESCE(SUM(actual_hours), 0), COALESCE(AVG(progress_percent), 0) FROM project_finance_rows WHERE project_id = ?1",
            [&id],
            |row| {
                Ok(serde_json::json!({
                    "totalBudgetHours": row.get::<_, f64>(0)?,
                    "totalActualHours": row.get::<_, f64>(1)?,
                    "averageProgress": row.get::<_, f64>(2)?,
                }))
            },
        ).unwrap_or(serde_json::json!({
            "totalBudgetHours": 0,
            "totalActualHours": 0,
            "averageProgress": 0,
        }));
        rows
    };

    // Fetch deliverables for this project
    let mut deliverables_stmt = conn
        .prepare("SELECT id, project_id, finance_row_id, code, title, description, type, division, phase, status, priority, planned_start, planned_due, actual_completed_at, owner_user_id, planned_hours, actual_hours, revision_count, approval_status, notes, metadata_json, created_at, updated_at FROM project_deliverables WHERE project_id = ?1 ORDER BY status, title")
        .map_err(|e| e.to_string())?;

    let deliverable_rows: Vec<serde_json::Value> = deliverables_stmt
        .query_map([&id], |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, String>(0)?,
                "projectId": row.get::<_, String>(1)?,
                "financeRowId": row.get::<_, Option<String>>(2)?,
                "code": row.get::<_, Option<String>>(3)?,
                "title": row.get::<_, String>(4)?,
                "description": row.get::<_, Option<String>>(5)?,
                "type": row.get::<_, String>(6)?,
                "division": row.get::<_, Option<String>>(7)?,
                "phase": row.get::<_, Option<String>>(8)?,
                "status": row.get::<_, String>(9)?,
                "priority": row.get::<_, String>(10)?,
                "plannedStart": row.get::<_, Option<i64>>(11)?,
                "plannedDue": row.get::<_, Option<i64>>(12)?,
                "actualCompletedAt": row.get::<_, Option<i64>>(13)?,
                "ownerUserId": row.get::<_, Option<String>>(14)?,
                "plannedHours": row.get::<_, f64>(15)?,
                "actualHours": row.get::<_, f64>(16)?,
                "revisionCount": row.get::<_, i32>(17)?,
                "approvalStatus": row.get::<_, String>(18)?,
                "notes": row.get::<_, Option<String>>(19)?,
                "metadataJson": row.get::<_, Option<String>>(20)?,
                "createdAt": row.get::<_, i64>(21)?,
                "updatedAt": row.get::<_, i64>(22)?,
            }))
        })
        .map_err(|e| e.to_string())?
        .flatten()
        .collect();

    // Fetch deliverables summary
    let deliverables_summary = {
        let rows = conn.query_row(
            "SELECT COUNT(*), SUM(CASE WHEN status = 'planned' THEN 1 ELSE 0 END), SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END), SUM(CASE WHEN status = 'delivered' THEN 1 ELSE 0 END), SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END), SUM(CASE WHEN planned_due < strftime('%s', 'now') * 1000 AND status NOT IN ('delivered', 'approved', 'cancelled') THEN 1 ELSE 0 END) FROM project_deliverables WHERE project_id = ?1",
            [&id],
            |row| {
                Ok(serde_json::json!({
                    "total": row.get::<_, i32>(0)?,
                    "planned": row.get::<_, i32>(1)?,
                    "inProgress": row.get::<_, i32>(2)?,
                    "delivered": row.get::<_, i32>(3)?,
                    "approved": row.get::<_, i32>(4)?,
                    "overdue": row.get::<_, i32>(5)?,
                }))
            },
        ).unwrap_or(serde_json::json!({
            "total": 0,
            "planned": 0,
            "inProgress": 0,
            "delivered": 0,
            "approved": 0,
            "overdue": 0,
        }));
        rows
    };

    println!(
        "[AI] Project context ready: {} tasks, {} notes, {} events, {} KBs, {} finance rows, {} deliverables",
        tasks.len(),
        notes.len(),
        events.len(),
        knowledge_bases.len(),
        finance_rows.len(),
        deliverable_rows.len()
    );

    // Combine all data
    Ok(serde_json::json!({
        "project": project,
        "tasks": tasks,
        "taskSummary": task_summary,
        "notes": notes,
        "events": events,
        "knowledgeBases": knowledge_bases,
        "contexts": context_results,
        "financeRows": finance_rows,
        "financeSummary": finance_summary,
        "deliverables": deliverable_rows,
        "deliverablesSummary": deliverables_summary,
    }))
}


// ============================================================================
// AI STREAMING COMMAND (HP-2)
// ============================================================================

/// Per-stream cancellation state and dispatch facts.
///
/// The frontend's `AbortController` only stops READING tokens. It cannot stop
/// the llama-server generation by itself, so a stopped turn kept the single
/// server slot busy while the next turn waited — the independent B2 verification
/// measured an empty next answer after 156 s with no chat request reaching
/// llama.cpp. This registry lets `ai_stream_cancel` terminate the HTTP stream
/// itself.
///
/// `dispatched` is set immediately before the HTTP request is sent and
/// `responded` when a response arrives, so the caller can distinguish "never
/// sent", "in flight" and "already answered" instead of guessing from UI state.
pub(crate) struct StreamControl {
    cancel: watch::Sender<bool>,
    dispatched: AtomicBool,
    responded: AtomicBool,
}

// ── ONE STREAM REGISTRY ──────────────────────────────────────────────────────
//
// The renderer registers four Tauri event listeners before it invokes
// `ai_stream_chat`. A Stop that lands during that window may send
// `ai_stream_cancel` BEFORE the command has inserted its `StreamControl`, in
// which case the old command could only answer `cancelled:false` — and the
// request then started after the UI had reported cancellation.
//
// A stream id is unique per request, so a cancel for an absent id is not
// ambiguous: it belongs to a request that has not registered yet (or one that
// will never). The cancel arms a short-lived pre-cancel; registration consumes
// it BEFORE building the request and returns a cancelled done event with zero
// provider dispatch. The pre-cancel expires, and is bounded, so a cancel for a
// request that never starts cannot accumulate state.
//
// The two maps live under ONE mutex and BOTH the cancel lookup/arm and the
// registration check/insert happen while it is held. With separate locks there
// was a narrow window: cancel read `active` (absent), registration then inserted
// and consumed nothing, and only after that did cancel arm the pre-cancel — so
// the request dispatched despite the Stop. One lock makes "cancelled" and
// "registered" mutually exclusive for a given id.
const PRE_CANCEL_TTL: Duration = Duration::from_secs(120);
const PRE_CANCEL_MAX: usize = 64;

/// Transport ceiling for ONE streaming generation.
///
/// This is deliberately LATER than the renderer's `STREAM_TIMEOUT`
/// (`textAiService.ts`, 600_000 ms), not equal to it. The renderer owns the
/// user-visible total-stream deadline: when it expires it cancels the request
/// and yields a truthful "response was cut short" notice. If the transport
/// cap fires at the same instant (or earlier), reqwest closes the body first
/// and the renderer sees `Stream read error: error decoding response body`
/// instead — a partial answer with a transport failure and no timeout notice.
/// That was observed live at 600,759 ms. The old 300 s cap preempted the
/// renderer even more often. This 60 s margin makes the transport a BACKSTOP
/// for a wedged socket, never the first of the two limits to fire.
///
/// This is a correctness alignment, not a silent increase: the user-visible
/// limit remains the renderer's 600 s budget.
pub(crate) const STREAM_TRANSPORT_TIMEOUT_SECS: u64 = 660;

#[derive(Default)]
struct StreamRegistry {
    active: HashMap<String, Arc<StreamControl>>,
    pre_cancelled: HashMap<String, Instant>,
}

static STREAM_REGISTRY: OnceLock<Mutex<StreamRegistry>> = OnceLock::new();

fn stream_registry() -> &'static Mutex<StreamRegistry> {
    STREAM_REGISTRY.get_or_init(|| Mutex::new(StreamRegistry::default()))
}

fn prune_pre_cancelled(map: &mut HashMap<String, Instant>, now: Instant) {
    map.retain(|_, at| now.saturating_duration_since(*at) < PRE_CANCEL_TTL);
}

/// Look up an active stream, or arm a bounded pre-cancel for an id that has not
/// registered. Both decisions are made under the SAME lock registration uses.
enum CancelLookup {
    Active(Arc<StreamControl>),
    PreCancelled,
    Absent,
}

fn lookup_or_arm_cancel(stream_id: &str, arm_if_absent: bool) -> CancelLookup {
    let now = Instant::now();
    let mut registry = match stream_registry().lock() {
        Ok(guard) => guard,
        Err(_) => return CancelLookup::Absent,
    };
    prune_pre_cancelled(&mut registry.pre_cancelled, now);
    if let Some(control) = registry.active.get(stream_id).cloned() {
        return CancelLookup::Active(control);
    }
    if !arm_if_absent {
        return CancelLookup::Absent;
    }
    if registry.pre_cancelled.len() >= PRE_CANCEL_MAX {
        if let Some(oldest) = registry
            .pre_cancelled
            .iter()
            .min_by_key(|(_, at)| **at)
            .map(|(id, _)| id.clone())
        {
            registry.pre_cancelled.remove(&oldest);
        }
    }
    registry.pre_cancelled.insert(stream_id.to_string(), now);
    CancelLookup::PreCancelled
}

/// Register a stream, consuming a pre-cancel in the same critical section.
/// `None` means a Stop won the race: the caller must emit the cancelled terminal
/// event and return WITHOUT building or sending a provider request.
fn register_stream(
    stream_id: &str,
    control: Arc<StreamControl>,
) -> Option<Arc<StreamControl>> {
    let now = Instant::now();
    let mut registry = stream_registry().lock().ok()?;
    prune_pre_cancelled(&mut registry.pre_cancelled, now);
    if registry.pre_cancelled.remove(stream_id).is_some() {
        return None;
    }
    registry.active.insert(stream_id.to_string(), control.clone());
    Some(control)
}

struct ActiveStreamGuard(String);

impl Drop for ActiveStreamGuard {
    fn drop(&mut self) {
        if let Ok(mut registry) = stream_registry().lock() {
            registry.active.remove(&self.0);
        }
    }
}

/// Cancel one in-flight streaming request by its stream id.
///
/// Read-only with respect to the database. Returns the dispatch facts so a
/// caller can report what it actually stopped: `cancelled: false` means the
/// stream had already finished and no cancellation was armed, never that a
/// generation is still running.
///
/// `arm_if_absent` is the ordering contract for the renderer's registration
/// window. The caller sets it when it has already dispatched `ai_stream_chat`
/// but cannot know whether the command registered first. An armed cancel is
/// consumed at registration (see `register_stream`) and prevents the provider
/// request entirely; `cancelled:true, armed:true, pending:true` means exactly
/// that. Without it, an absent id is reported as `cancelled:false` — a cancel
/// for a stream that will never start cannot silently cancel a later one.
#[command]
pub async fn ai_stream_cancel(
    stream_id: String,
    arm_if_absent: Option<bool>,
) -> Result<serde_json::Value, String> {
    match lookup_or_arm_cancel(&stream_id, arm_if_absent.unwrap_or(false)) {
        CancelLookup::Active(control) => {
            let dispatched = control.dispatched.load(Ordering::SeqCst);
            let responded = control.responded.load(Ordering::SeqCst);
            // A watch Sender keeps the value; a send failure means the receiver
            // is already gone (the stream finished between lookup and send).
            let _ = control.cancel.send(true);
            Ok(serde_json::json!({
                "cancelled": true,
                "armed": false,
                "pending": false,
                "dispatched": dispatched,
                "responded": responded,
            }))
        }
        CancelLookup::PreCancelled => Ok(serde_json::json!({
            "cancelled": true,
            "armed": true,
            "pending": true,
            "dispatched": false,
            "responded": false,
        })),
        CancelLookup::Absent => Ok(serde_json::json!({
            "cancelled": false,
            "armed": false,
            "pending": false,
            "dispatched": false,
            "responded": false,
        })),
    }
}

/// Stream an AI chat response via Tauri events.
/// Uses /api/chat with structured messages for proper multi-turn conversation.
#[command]
pub async fn ai_stream_chat(
    app: tauri::AppHandle,
    model: String,
    messages: serde_json::Value,
    stream_id: String,
    think: Option<bool>,
    num_predict: Option<i64>,
    tools: Option<serde_json::Value>,
    temperature: Option<f64>,
    _top_p: Option<f64>,
    _top_k: Option<i64>,
    _keep_alive: Option<i64>,
    _repeat_penalty: Option<f64>,
    _stop: Option<Vec<String>>,
) -> Result<serde_json::Value, String> {
    // Use BackendRouter for abstraction
    let router = crate::inference_backend::get_backend_router();
    let backend = router.get_backend(crate::constants::AI_BACKEND);

    // Use trait method for streaming
    return ai_stream_chat_via_backend(
        app,
        backend,
        model,
        messages,
        stream_id,
        temperature,
        num_predict,
        tools,
        think.unwrap_or(false),
    )
    .await;
}

/// Stream an AI chat response via the backend abstraction.
/// Handles both Ollama and llama.cpp backends with SSE streaming.
async fn ai_stream_chat_via_backend(
    app: tauri::AppHandle,
    backend: Arc<dyn crate::inference_backend::InferenceBackend>,
    model: String,
    messages: serde_json::Value,
    stream_id: String,
    temperature: Option<f64>,
    num_predict: Option<i64>,
    tools: Option<serde_json::Value>,
    thinking: bool,
) -> Result<serde_json::Value, String> {
    use tauri::Emitter;

    let backend_name = backend.name();
    println!(
        "[AI Stream] Starting stream via {} (model: {}, stream_id: {})",
        backend_name, model, stream_id
    );

    // Register cancellation BEFORE the request is dispatched, so a Stop that
    // lands during model load can still prevent a provider request.
    let (cancel_tx, mut cancel_rx) = watch::channel(false);
    let control = Arc::new(StreamControl {
        cancel: cancel_tx,
        dispatched: AtomicBool::new(false),
        responded: AtomicBool::new(false),
    });
    // Registration and pre-cancel consumption are ONE critical section. A
    // cancel either found this control (and its watch is set) or armed a
    // pre-cancel that this call consumes — never both, and never neither.
    let registered = register_stream(&stream_id, control.clone());
    // A cancel that found the registered control sends on the watch. It may
    // land before or after this check; the dispatch `select!` below covers the
    // latter, so the provider request is still prevented.
    let pre_cancelled = registered.is_none() || *cancel_rx.borrow_and_update();
    if pre_cancelled {
        let _ = app.emit(
            "ai-stream-done",
            serde_json::json!({
                "streamId": stream_id,
                "content": "",
                "model": model,
                "toolCalls": serde_json::Value::Null,
                "cancelled": true,
            }),
        );
        println!("[AI Stream] Pre-dispatch cancel consumed for {}", stream_id);
        return Ok(serde_json::json!({
            "content": "",
            "model": model,
            "done": true,
            "cancelled": true,
            "preCancelled": true,
        }));
    }
    let _active_guard = ActiveStreamGuard(stream_id.clone());

    // Build the messages array
    let messages_arr = match messages.as_array() {
        Some(arr) => arr.clone(),
        None => {
            // Single message format - convert to array
            vec![messages]
        }
    };

    // Convert to ChatMessage format for /no_think injection
    let mut chat_messages: Vec<crate::llama_client::ChatMessage> = messages_arr
        .iter()
        .map(|msg| {
            let role = msg
                .get("role")
                .and_then(|r| r.as_str())
                .unwrap_or("user")
                .to_string();
            let content = msg
                .get("content")
                .and_then(|c| c.as_str())
                .unwrap_or("")
                .to_string();
            crate::llama_client::ChatMessage { role, content }
        })
        .collect();

    // For qwen3 models: inject /no_think into the system message — but ONLY when the
    // caller has not asked for thinking. Injecting it alongside
    // chat_template_kwargs.enable_thinking gives the model contradictory instructions
    // and silently defeats the Settings toggle.
    if !thinking && model.starts_with("qwen3") {
        for msg in &mut chat_messages {
            if msg.role == "system" && !msg.content.contains("/no_think") {
                msg.content = format!("{}\n/no_think", msg.content);
                break;
            }
        }
    }

    // Determine the streaming URL based on backend.
    //
    // llamacpp: goes through llama_client::base_url(), the same seam
    // ai_text_chat_blocking's non-streaming path already uses (via
    // BackendRouter -> LlamaCppBackend -> llama_client::chat_completion).
    // This used to hand-build `http://127.0.0.1:{get_server_port()}` directly
    // — a THIRD independent construction of the llama-server URL, alongside
    // llama_client.rs's own constant and this same function's non-streaming
    // sibling — which meant GNN_LLAMA_BASE_URL (Stage 2F's E2E test seam)
    // silently did not apply to the one path real interactive chat actually
    // streams through. get_server_port() is a hardcoded 8080, identical to
    // LLAMA_BASE_URL, so this is byte-for-byte the same URL whenever the
    // override is unset — i.e. in every real install.
    let (base_url, endpoint) = if backend_name == "llamacpp" {
        (crate::llama_client::base_url(), "/v1/chat/completions")
    } else {
        (
            crate::ollama_client::OLLAMA_BASE_URL.to_string(),
            "/v1/chat/completions",
        )
    };

    let url = format!("{}{}", base_url, endpoint);

    // Build OpenAI-compatible request body
    let oai_messages: Vec<serde_json::Value> = chat_messages
        .iter()
        .map(|msg| {
            serde_json::json!({
                "role": msg.role,
                "content": msg.content
            })
        })
        .collect();

    // When thinking is on, the reasoning block is generated BEFORE the answer and is
    // billed against the same budget. At the chat default (2000) a Qwen3.5 think block
    // routinely consumes the lot and the reply streams back empty, which reads as a
    // broken toggle rather than a slow one. Raise the floor so the answer still fits.
    const THINKING_MIN_TOKENS: i64 = 4096;
    let max_tokens = if thinking {
        num_predict.unwrap_or(2000).max(THINKING_MIN_TOKENS)
    } else {
        num_predict.unwrap_or(2000)
    };

    let mut body = serde_json::json!({
        "model": model,
        "messages": oai_messages,
        "stream": true,
        "max_tokens": max_tokens,
    });

    // Per-request opt-in to the model's reasoning mode. llama-server is launched with
    // `--reasoning off` (constants::reasoning_mode) so thinking is off by default;
    // this kwarg is merged into the GGUF's own jinja template and flips it back on for
    // THIS request only — no server restart. Ollama's OpenAI-compatible endpoint has no
    // equivalent, so this is llamacpp-only.
    if thinking && backend_name == "llamacpp" {
        body["chat_template_kwargs"] = serde_json::json!({ "enable_thinking": true });
    }

    if let Some(temp) = temperature {
        body["temperature"] = serde_json::json!(temp);
    }

    // Pass tools for native function calling if provided
    if let Some(tools_value) = tools {
        if tools_value.as_array().map_or(false, |a| !a.is_empty()) {
            body["tools"] = tools_value;
        }
    }

    // Make streaming HTTP request
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(STREAM_TRANSPORT_TIMEOUT_SECS))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

    // Dispatch and cancellation race on purpose. A Stop that lands BEFORE the
    // request future is first polled must send nothing at all; `dispatched` is
    // set INSIDE the future so the fact is true only when it was actually
    // polled. A Stop while waiting for response headers drops the request.
    let mut send_future = Box::pin(async {
        control.dispatched.store(true, Ordering::SeqCst);
        client.post(&url).json(&body).send().await
    });
    let send_result = loop {
        tokio::select! {
            biased;
            changed = cancel_rx.changed() => {
                if changed.is_ok() && *cancel_rx.borrow() {
                    let _ = app.emit(
                        "ai-stream-done",
                        serde_json::json!({
                            "streamId": stream_id,
                            "content": "",
                            "model": model,
                            "toolCalls": serde_json::Value::Null,
                            "cancelled": true,
                        }),
                    );
                    return Ok(serde_json::json!({
                        "content": "",
                        "model": model,
                        "done": true,
                        "cancelled": true,
                    }));
                }
                if changed.is_err() {
                    // The sender is gone; no cancellation can arrive. Finish
                    // the dispatch attempt normally.
                    break send_future.await;
                }
            }
            result = &mut send_future => break result,
        }
    };

    let response = match send_result {
        Ok(response) => {
            control.responded.store(true, Ordering::SeqCst);
            response
        }
        Err(e) => return Err(format!("Stream request failed: {}", e)),
    };

    if !response.status().is_success() {
        let status = response.status();
        let error_text = response.text().await.unwrap_or_default();
        // CRITICAL: Use frontend-expected event name "ai-stream-error" (not "ai-stream-error-{id}")
        // and include streamId in payload so the frontend can match it.
        let _ = app.emit(
            "ai-stream-error",
            serde_json::json!({
                "streamId": stream_id,
                "error": format!("HTTP {}: {}", status, error_text),
            }),
        );
        return Err(format!("Stream HTTP error: {} - {}", status, error_text));
    }

    // Process SSE stream
    let mut full_response = String::new();
    let mut stream = response.bytes_stream();
    use futures_util::StreamExt;
    // Accumulate tool_calls across chunks (OpenAI format sends them incrementally)
    let mut accumulated_tool_calls: Vec<serde_json::Value> = Vec::new();

    let mut cancelled = false;
    loop {
        tokio::select! {
            biased;
            // A terminal Stop ends the provider request itself. Dropping the
            // response stream closes the HTTP connection, which is what frees
            // the single llama-server slot for the next legitimate turn.
            changed = cancel_rx.changed() => {
                match changed {
                    Ok(()) if *cancel_rx.borrow() => {
                        cancelled = true;
                        break;
                    }
                    Ok(()) => {}
                    Err(_) => {}
                }
            }
            next = stream.next() => {
                match next {
                    Some(chunk_result) => {
                        match chunk_result {
            Ok(bytes) => {
                let text = String::from_utf8_lossy(&bytes);
                for line in text.lines() {
                    let line = line.trim();
                    if !line.starts_with("data: ") {
                        continue;
                    }
                    let data = &line[6..];
                    if data == "[DONE]" {
                        continue;
                    }

                    if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(data) {
                        // Reasoning deltas (thinking mode). llama-server parses the think
                        // block into `reasoning_content`, NOT `content`, so it never reaches
                        // the token handler below. Emitting it on its own event keeps the
                        // frontend's stall watchdog alive — without this a 60s think block
                        // looks like a dead stream and trips the TTF cloud fallback.
                        if let Some(reasoning) =
                            parsed["choices"][0]["delta"]["reasoning_content"].as_str()
                        {
                            if !reasoning.is_empty() {
                                let _ = app.emit(
                                    "ai-stream-reasoning",
                                    serde_json::json!({
                                        "streamId": stream_id,
                                        "token": reasoning,
                                    }),
                                );
                            }
                        }

                        // OpenAI format: choices[0].delta.content
                        if let Some(content) = parsed["choices"][0]["delta"]["content"].as_str() {
                            full_response.push_str(content);
                            // CRITICAL: Use frontend-expected event name "ai-stream-token"
                            // (not "ai-stream-chunk-{id}"). Include streamId and token
                            // in payload to match the contract in ollamaService.streamChatResponse.
                            let _ = app.emit(
                                "ai-stream-token",
                                serde_json::json!({
                                    "streamId": stream_id,
                                    "token": content,
                                }),
                            );
                        }

                        // Accumulate tool_calls from delta (OpenAI function calling format)
                        if let Some(tool_calls) = parsed["choices"][0]["delta"]["tool_calls"].as_array() {
                            for tc in tool_calls {
                                let idx = tc["index"].as_u64().unwrap_or(0) as usize;
                                // Extend vector if needed
                                while accumulated_tool_calls.len() <= idx {
                                    accumulated_tool_calls.push(serde_json::json!({
                                        "id": "",
                                        "type": "function",
                                        "function": { "name": "", "arguments": "" }
                                    }));
                                }
                                // Merge fields
                                if let Some(id) = tc["id"].as_str() {
                                    accumulated_tool_calls[idx]["id"] = serde_json::json!(id);
                                }
                                if let Some(name) = tc["function"]["name"].as_str() {
                                    accumulated_tool_calls[idx]["function"]["name"] = serde_json::json!(name);
                                }
                                if let Some(args) = tc["function"]["arguments"].as_str() {
                                    // Append arguments incrementally
                                    let existing = accumulated_tool_calls[idx]["function"]["arguments"].as_str().unwrap_or("");
                                    accumulated_tool_calls[idx]["function"]["arguments"] = serde_json::json!(format!("{}{}", existing, args));
                                }
                            }
                        }

                        // Check for finish_reason
                        if let Some(finish) = parsed["choices"][0]["finish_reason"].as_str() {
                            if finish == "stop" || finish == "tool_calls" {
                                break;
                            }
                        }
                    }
                }
            }
            Err(e) => {
                eprintln!("[AI Stream] Error reading chunk: {}", e);
                // Emit error event using frontend-expected contract
                let _ = app.emit(
                    "ai-stream-error",
                    serde_json::json!({
                        "streamId": stream_id,
                        "error": format!("Stream read error: {}", e),
                    }),
                );
                break;
            }
                        }
                    }
                    None => break,
                }
            }
        }
    }

    if cancelled {
        // The caller stopped this turn. Emit a terminal, explicitly-cancelled
        // done event so a consumer that did not abort locally still settles;
        // the aborting frontend has already unlistened and ignores it.
        let _ = app.emit(
            "ai-stream-done",
            serde_json::json!({
                "streamId": stream_id,
                "content": full_response,
                "model": model,
                "toolCalls": serde_json::Value::Null,
                "cancelled": true,
            }),
        );
        println!("[AI Stream] Cancelled {}", stream_id);
        return Ok(serde_json::json!({
            "content": full_response,
            "model": model,
            "done": true,
            "cancelled": true,
        }));
    }

    // Emit completion event using frontend-expected contract:
    // Event name: "ai-stream-done" (not "ai-stream-done-{id}")
    // Payload includes streamId, content, model, and any tool_calls
    let tool_calls_value = if accumulated_tool_calls.is_empty() {
        serde_json::Value::Null
    } else {
        serde_json::json!(accumulated_tool_calls)
    };

    let _ = app.emit(
        "ai-stream-done",
        serde_json::json!({
            "streamId": stream_id,
            "content": full_response,
            "model": model,
            "toolCalls": tool_calls_value,
        }),
    );

    Ok(serde_json::json!({
        "content": full_response,
        "model": model,
        "done": true,
    }))
}

// ============================================================================
// AI PERFORMANCE MONITORING COMMANDS
// ============================================================================

#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct AIModelPerformance {
    #[serde(default)]
    pub id: String,
    pub model_name: String,
    pub provider: String,
    pub response_time_ms: i64,
    /// TOTAL tokens (input + output).
    pub tokens_used: Option<i32>,
    /// INPUT tokens, persisted in the table's pre-existing `token_count` column
    /// — the column has existed since the table was created and has never been
    /// read or written, so this needs no migration. Without a split a model
    /// whose output rate is 6x its input rate cannot be priced from a total.
    ///
    /// Named after the domain concept, not the legacy column: the renderer
    /// sends `prompt_tokens`, and a wire field whose name silently disagrees
    /// with the sender's is dropped by serde without complaint.
    #[serde(default)]
    pub prompt_tokens: Option<i32>,
    pub cost_usd: Option<f64>,
    pub success: bool,
    pub error_message: Option<String>,
    #[serde(default)]
    pub timestamp: i64,
    pub request_type: String,
}

#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct AvailableModel {
    pub model_name: String,
    pub provider: String,
    pub context_length: i32,
    pub supports_function_calling: bool,
    pub supports_vision: bool,
    pub cost_per_1k_input_tokens: f64,
    pub cost_per_1k_output_tokens: f64,
    pub last_health_check: i64,
    pub is_cloud: bool,
}

#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct ModelHealth {
    pub model_name: String,
    pub provider: String,
    pub status: String, // "healthy", "degraded", "offline"
    pub last_check: i64,
    pub response_time_avg: Option<f64>,
    pub error_rate: f64,
    pub consecutive_failures: i32,
}

#[command]
pub fn ai_performance_create(data: serde_json::Value) -> Result<String, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let performance: AIModelPerformance =
        serde_json::from_value(data).map_err(|e| format!("Invalid data format: {}", e))?;

    let success_int = if performance.success { 1 } else { 0 };
    let timestamp = chrono::Utc::now().timestamp_millis();
    let id = Uuid::new_v4().to_string();

    conn.execute(
        "INSERT INTO ai_model_performance (
            model_name, provider, response_time_ms, tokens_used, token_count, cost_usd,
            success, error_message, timestamp, request_type
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        rusqlite::params![
            performance.model_name,
            performance.provider,
            performance.response_time_ms,
            performance.tokens_used.unwrap_or(0),
            performance.prompt_tokens,
            performance.cost_usd.unwrap_or(0.0),
            success_int,
            performance.error_message.as_deref().unwrap_or(""),
            timestamp,
            performance.request_type,
        ],
    )
    .map_err(|e| format!("Database error: {}", e))?;

    Ok(id)
}

#[command]
pub fn ai_performance_list(hours_back: Option<i32>) -> Result<Vec<AIModelPerformance>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let hours = hours_back.unwrap_or(24);
    let since = chrono::Utc::now().timestamp_millis() - (hours as i64 * 60 * 60 * 1000);

    let mut stmt = conn
        .prepare(
            "SELECT id, model_name, provider, response_time_ms, tokens_used, cost_usd,
                    success, error_message, timestamp, request_type, token_count
             FROM ai_model_performance
             WHERE timestamp >= ?1
             ORDER BY timestamp DESC",
        )
        .map_err(|e| format!("Prepare statement error: {}", e))?;

    let rows = stmt
        .query_map([since], |row| {
            Ok(AIModelPerformance {
                id: row.get::<_, i32>(0).map(|id| id.to_string())?,
                model_name: row.get(1)?,
                provider: row.get(2)?,
                response_time_ms: row.get(3)?,
                tokens_used: row.get(4)?,
                cost_usd: row.get(5)?,
                success: row.get(6)?,
                error_message: row.get(7)?,
                timestamp: row.get(8)?,
                request_type: row.get(9)?,
                // Populated by the split-aware accounting; may be NULL for rows
                // written before it existed, and for estimated (non-reported)
                // totals, which have no input figure to offer.
                prompt_tokens: row.get(10)?,
            })
        })
        .map_err(|e| format!("Query error: {}", e))?;

    let mut performances = Vec::new();
    for row in rows {
        performances.push(row.map_err(|e| format!("Row mapping error: {}", e))?);
    }

    Ok(performances)
}

#[command]
pub fn ai_performance_analytics(hours_back: Option<i32>) -> Result<serde_json::Value, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let hours = hours_back.unwrap_or(24);
    let since = chrono::Utc::now().timestamp_millis() - (hours as i64 * 60 * 60 * 1000);

    // Aggregate by model and provider
    let model_stats: Result<Vec<serde_json::Value>, _> = conn
        .prepare(
            "SELECT
                model_name,
                provider,
                COUNT(*) as total_requests,
                AVG(response_time_ms) as avg_response_time,
                SUM(CASE WHEN success = 1 THEN 0 ELSE 1 END) as errors,
                AVG(cost_usd) as avg_cost,
                SUM(tokens_used) as total_tokens
             FROM ai_model_performance
             WHERE timestamp >= ?1
             GROUP BY model_name, provider
             ORDER BY total_requests DESC",
        )
        .and_then(|mut stmt| {
            stmt.query_map([since], |row| {
                Ok(serde_json::json!({
                    "model_name": row.get::<_, String>(0)?,
                    "provider": row.get::<_, String>(1)?,
                    "total_requests": row.get::<_, i64>(2)?,
                    "avg_response_time_ms": row.get::<_, Option<f64>>(3)?,
                    "errors": row.get::<_, i64>(4)?,
                    "avg_cost_usd": row.get::<_, Option<f64>>(5)?,
                    "total_tokens": row.get::<_, Option<i64>>(6)?,
                }))
            })
            .and_then(|rows| rows.collect::<Result<Vec<_>, _>>())
        });

    match model_stats {
        Ok(stats) => Ok(serde_json::json!({
            "period_hours": hours,
            "model_stats": stats,
            "timestamp": chrono::Utc::now().timestamp_millis()
        })),
        Err(e) => Err(format!("Analytics query error: {}", e)),
    }
}

#[command]
pub fn available_models_list() -> Result<Vec<AvailableModel>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut stmt = conn
        .prepare(
            "SELECT model_name, provider, context_length, supports_function_calling,
                    supports_vision, cost_per_1k_input_tokens, cost_per_1k_output_tokens,
                    last_health_check, is_cloud
             FROM available_models
             ORDER BY provider, model_name",
        )
        .map_err(|e| format!("Prepare statement error: {}", e))?;

    let rows = stmt
        .query_map([], |row| {
            Ok(AvailableModel {
                model_name: row.get(0)?,
                provider: row.get(1)?,
                context_length: row.get(2)?,
                supports_function_calling: row.get(3)?,
                supports_vision: row.get(4)?,
                cost_per_1k_input_tokens: row.get(5)?,
                cost_per_1k_output_tokens: row.get(6)?,
                last_health_check: row.get(7)?,
                is_cloud: row.get(8)?,
            })
        })
        .map_err(|e| format!("Query error: {}", e))?;

    let mut models = Vec::new();
    for row in rows {
        models.push(row.map_err(|e| format!("Row mapping error: {}", e))?);
    }

    Ok(models)
}

#[command]
pub fn model_health_check(model_name: String, provider: String) -> Result<ModelHealth, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let one_hour_ago = chrono::Utc::now().timestamp_millis() - (60 * 60 * 1000);

    // Get recent performance data
    let stats: Result<(i64, f64, Option<f64>), _> = conn.query_row(
        "SELECT
            COUNT(*) as total,
            AVG(CASE WHEN success = 1 THEN 0 ELSE 1 END) as error_rate,
            AVG(response_time_ms) as avg_response_time
         FROM ai_model_performance
         WHERE model_name = ?1 AND provider = ?2 AND timestamp >= ?3",
        [&model_name, &provider, &one_hour_ago.to_string()],
        |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, Option<f64>>(1)?.unwrap_or(0.0),
                row.get::<_, Option<f64>>(2)?,
            ))
        },
    );

    let (_total_requests, error_rate, avg_response_time) = stats.unwrap_or((0, 0.0, None));

    // Get consecutive failures (simplified - could be more sophisticated)
    let consecutive_failures: i32 = conn
        .query_row(
            "SELECT COUNT(*) FROM (
                SELECT success FROM ai_model_performance
                WHERE model_name = ?1 AND provider = ?2
                ORDER BY timestamp DESC LIMIT 5
            ) WHERE success = 0",
            [&model_name, &provider],
            |row| row.get(0),
        )
        .unwrap_or(0);

    // Determine status based on criteria
    let status = if consecutive_failures >= 3 {
        "offline"
    } else if error_rate > 0.5 || (avg_response_time.unwrap_or(0.0) > 30000.0) {
        "degraded"
    } else {
        "healthy"
    };

    Ok(ModelHealth {
        model_name,
        provider,
        status: status.to_string(),
        last_check: chrono::Utc::now().timestamp_millis(),
        response_time_avg: avg_response_time,
        error_rate,
        consecutive_failures,
    })
}


// ============================================================================
// AI OPERATIONS LOG — Phase 1: Undo + Operation Memory
// ============================================================================

/// Append an operation to the AI operations log
#[tauri::command]
pub fn ai_op_log_append(
    session_id: String,
    tool_name: String,
    entity_type: Option<String>,
    entity_id: Option<String>,
    action: String,
    args_json: String,
    result_json: Option<String>,
    undo_data: Option<String>,
) -> Result<i64, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let ts = chrono::Utc::now().timestamp_millis();
    conn.execute(
        "INSERT INTO ai_operations_log (session_id, ts, tool_name, entity_type, entity_id, action, args_json, result_json, undo_data) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        rusqlite::params![
            session_id,
            ts,
            tool_name,
            entity_type,
            entity_id,
            action,
            args_json,
            result_json,
            undo_data,
        ],
    )
    .map_err(|e| format!("Failed to append AI operation log: {}", e))?;
    Ok(conn.last_insert_rowid())
}

/// List recent AI operations for a session
#[tauri::command]
pub fn ai_op_log_list(session_id: String, limit: Option<i64>) -> Result<Vec<serde_json::Value>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let limit = limit.unwrap_or(20);
    let mut stmt = conn
        .prepare(
            "SELECT id, session_id, ts, tool_name, entity_type, entity_id, action, args_json, result_json, undo_data, undone, undone_at FROM ai_operations_log WHERE session_id = ?1 ORDER BY ts DESC LIMIT ?2",
        )
        .map_err(|e| format!("Failed to prepare AI operation log query: {}", e))?;

    let rows = stmt
        .query_map(rusqlite::params![session_id, limit], |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, i64>(0)?,
                "sessionId": row.get::<_, String>(1)?,
                "ts": row.get::<_, i64>(2)?,
                "toolName": row.get::<_, String>(3)?,
                "entityType": row.get::<_, Option<String>>(4)?,
                "entityId": row.get::<_, Option<String>>(5)?,
                "action": row.get::<_, String>(6)?,
                "argsJson": row.get::<_, String>(7)?,
                "resultJson": row.get::<_, Option<String>>(8)?,
                "undoData": row.get::<_, Option<String>>(9)?,
                "undone": row.get::<_, i64>(10)?,
                "undoneAt": row.get::<_, Option<i64>>(11)?,
            }))
        })
        .map_err(|e| format!("Failed to query AI operation log: {}", e))?;

    let mut result = Vec::new();
    for row in rows {
        result.push(row.map_err(|e| format!("Failed to read AI operation log row: {}", e))?);
    }
    Ok(result)
}

/// Get recent AI operations filtered by entity type
#[tauri::command]
pub fn ai_op_log_get_recent(
    session_id: String,
    entity_type: Option<String>,
    limit: Option<i64>,
) -> Result<Vec<serde_json::Value>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let limit = limit.unwrap_or(5);

    // Use a single query approach to avoid type mismatch with query_map closures
    let sql = if entity_type.is_some() {
        "SELECT id, session_id, ts, tool_name, entity_type, entity_id, action, args_json, result_json, undo_data, undone, undone_at FROM ai_operations_log WHERE session_id = ?1 AND entity_type = ?2 AND undone = 0 ORDER BY ts DESC LIMIT ?3"
    } else {
        "SELECT id, session_id, ts, tool_name, entity_type, entity_id, action, args_json, result_json, undo_data, undone, undone_at FROM ai_operations_log WHERE session_id = ?1 AND undone = 0 ORDER BY ts DESC LIMIT ?2"
    };

    let mut stmt = conn.prepare(sql).map_err(|e| format!("Failed to prepare query: {}", e))?;

    let result = if let Some(et) = &entity_type {
        stmt.query_map(rusqlite::params![session_id, et, limit], |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, i64>(0)?,
                "sessionId": row.get::<_, String>(1)?,
                "ts": row.get::<_, i64>(2)?,
                "toolName": row.get::<_, String>(3)?,
                "entityType": row.get::<_, Option<String>>(4)?,
                "entityId": row.get::<_, Option<String>>(5)?,
                "action": row.get::<_, String>(6)?,
                "argsJson": row.get::<_, String>(7)?,
                "resultJson": row.get::<_, Option<String>>(8)?,
                "undoData": row.get::<_, Option<String>>(9)?,
                "undone": row.get::<_, i64>(10)?,
                "undoneAt": row.get::<_, Option<i64>>(11)?,
            }))
        })
        .map_err(|e| format!("Failed to query: {}", e))?
        .filter_map(|r| r.ok())
        .collect::<Vec<_>>()
    } else {
        stmt.query_map(rusqlite::params![session_id, limit], |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, i64>(0)?,
                "sessionId": row.get::<_, String>(1)?,
                "ts": row.get::<_, i64>(2)?,
                "toolName": row.get::<_, String>(3)?,
                "entityType": row.get::<_, Option<String>>(4)?,
                "entityId": row.get::<_, Option<String>>(5)?,
                "action": row.get::<_, String>(6)?,
                "argsJson": row.get::<_, String>(7)?,
                "resultJson": row.get::<_, Option<String>>(8)?,
                "undoData": row.get::<_, Option<String>>(9)?,
                "undone": row.get::<_, i64>(10)?,
                "undoneAt": row.get::<_, Option<i64>>(11)?,
            }))
        })
        .map_err(|e| format!("Failed to query: {}", e))?
        .filter_map(|r| r.ok())
        .collect::<Vec<_>>()
    };

    Ok(result)
}

/// Undo an AI operation by ID — marks it as undone and returns the undo data
#[tauri::command]
pub fn ai_op_log_undo(operation_id: i64) -> Result<serde_json::Value, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    // Fetch the operation
    let mut stmt = conn
        .prepare(
            "SELECT id, tool_name, entity_type, entity_id, action, args_json, undo_data, undone FROM ai_operations_log WHERE id = ?1",
        )
        .map_err(|e| format!("Failed to prepare undo query: {}", e))?;

    let op: Option<serde_json::Value> = stmt
        .query_row(rusqlite::params![operation_id], |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, i64>(0)?,
                "toolName": row.get::<_, String>(1)?,
                "entityType": row.get::<_, Option<String>>(2)?,
                "entityId": row.get::<_, Option<String>>(3)?,
                "action": row.get::<_, String>(4)?,
                "argsJson": row.get::<_, String>(5)?,
                "undoData": row.get::<_, Option<String>>(6)?,
                "undone": row.get::<_, i64>(7)?,
            }))
        })
        .ok();

    let op = op.ok_or_else(|| format!("AI operation {} not found", operation_id))?;

    // Check if already undone
    if op["undone"].as_i64() == Some(1) {
        return Err(format!("Operation {} was already undone", operation_id));
    }

    // Mark as undone
    let now = chrono::Utc::now().timestamp_millis();
    conn.execute(
        "UPDATE ai_operations_log SET undone = 1, undone_at = ?1 WHERE id = ?2",
        rusqlite::params![now, operation_id],
    )
    .map_err(|e| format!("Failed to mark operation as undone: {}", e))?;

    Ok(op)
}

#[cfg(test)]
mod stream_cancel_tests {
    use super::*;

    #[tokio::test]
    async fn cancel_signals_the_registered_stream_and_reports_dispatch_facts() {
        let (tx, mut rx) = watch::channel(false);
        let control = Arc::new(StreamControl {
            cancel: tx,
            dispatched: AtomicBool::new(true),
            responded: AtomicBool::new(false),
        });
        assert!(register_stream("test-stream", control).is_some());

        let result = ai_stream_cancel("test-stream".to_string(), None)
            .await
            .unwrap();
        assert_eq!(result["cancelled"], serde_json::json!(true));
        assert_eq!(result["dispatched"], serde_json::json!(true));
        assert_eq!(result["responded"], serde_json::json!(false));
        assert!(*rx.borrow_and_update(), "the stream must receive the cancel signal");

        stream_registry()
            .lock()
            .unwrap()
            .active
            .remove("test-stream");
    }

    #[tokio::test]
    async fn cancelling_an_unknown_stream_reports_that_it_was_not_dispatched() {
        let result = ai_stream_cancel("never-registered".to_string(), None)
            .await
            .unwrap();
        assert_eq!(result["cancelled"], serde_json::json!(false));
        assert_eq!(result["armed"], serde_json::json!(false));
        assert_eq!(result["dispatched"], serde_json::json!(false));
        assert_eq!(result["responded"], serde_json::json!(false));
    }

    #[tokio::test]
    async fn a_cancel_during_the_registration_window_is_armed_and_consumed_once() {
        let id = format!("pre-cancel-{}", Uuid::new_v4());
        let result = ai_stream_cancel(id.clone(), Some(true)).await.unwrap();
        assert_eq!(result["cancelled"], serde_json::json!(true));
        assert_eq!(result["armed"], serde_json::json!(true));
        assert_eq!(result["pending"], serde_json::json!(true));
        assert_eq!(result["dispatched"], serde_json::json!(false));

        let make_control = || {
            let (tx, _rx) = watch::channel(false);
            Arc::new(StreamControl {
                cancel: tx,
                dispatched: AtomicBool::new(false),
                responded: AtomicBool::new(false),
            })
        };

        // Registration consumes it exactly once and refuses to dispatch.
        assert!(register_stream(&id, make_control()).is_none());
        // A later registration of the SAME id (which the renderer never reuses)
        // is not cancelled by the consumed pre-cancel.
        assert!(register_stream(&id, make_control()).is_some());
        stream_registry().lock().unwrap().active.remove(&id);
    }

    #[test]
    fn an_expired_pre_cancel_is_not_consumed() {
        let id = format!("expired-{}", Uuid::new_v4());
        {
            let mut registry = stream_registry().lock().unwrap();
            registry.pre_cancelled.insert(
                id.clone(),
                Instant::now() - PRE_CANCEL_TTL - Duration::from_secs(1),
            );
        }
        let (tx, _rx) = watch::channel(false);
        let control = Arc::new(StreamControl {
            cancel: tx,
            dispatched: AtomicBool::new(false),
            responded: AtomicBool::new(false),
        });
        assert!(register_stream(&id, control).is_some());
        let mut registry = stream_registry().lock().unwrap();
        assert!(!registry.pre_cancelled.contains_key(&id));
        registry.active.remove(&id);
    }

    #[tokio::test]
    async fn without_arm_an_absent_cancel_never_reaches_a_later_stream() {
        let id = format!("unarmed-{}", Uuid::new_v4());
        let result = ai_stream_cancel(id.clone(), None).await.unwrap();
        assert_eq!(result["cancelled"], serde_json::json!(false));
        // No pre-cancel was armed, so a registration of this id is not cancelled.
        let (tx, _rx) = watch::channel(false);
        let control = Arc::new(StreamControl {
            cancel: tx,
            dispatched: AtomicBool::new(false),
            responded: AtomicBool::new(false),
        });
        assert!(register_stream(&id, control).is_some());
        stream_registry().lock().unwrap().active.remove(&id);
    }

    #[test]
    fn cancel_and_registration_are_atomic_for_one_id() {
        // The two operations race from a shared start line. With one registry
        // lock every id must land in exactly one of two states:
        //   cancel saw the registered control  ⇔  registration succeeded
        //   cancel armed a pre-cancel          ⇔  registration was refused
        // The old two-lock design could produce "armed but registered", which
        // dispatched the request after the UI had cancelled it.
        for i in 0..500 {
            let id = format!("race-{}-{i}", Uuid::new_v4());
            let (tx, rx) = watch::channel(false);
            let control = Arc::new(StreamControl {
                cancel: tx,
                dispatched: AtomicBool::new(false),
                responded: AtomicBool::new(false),
            });
            let barrier = Arc::new(std::sync::Barrier::new(2));

            let cancel_barrier = barrier.clone();
            let cancel_id = id.clone();
            let cancel_handle = std::thread::spawn(move || {
                cancel_barrier.wait();
                match lookup_or_arm_cancel(&cancel_id, true) {
                    CancelLookup::Active(control) => {
                        let _ = control.cancel.send(true);
                        "active"
                    }
                    CancelLookup::PreCancelled => "armed",
                    CancelLookup::Absent => "absent",
                }
            });

            let register_barrier = barrier.clone();
            let register_id = id.clone();
            let register_handle = std::thread::spawn(move || {
                register_barrier.wait();
                register_stream(&register_id, control).is_some()
            });

            let cancel_state = cancel_handle.join().unwrap();
            let registered = register_handle.join().unwrap();
            assert_ne!(cancel_state, "absent", "an armed lookup must never be absent");
            if cancel_state == "active" {
                assert!(registered, "a stream that received the cancel must be registered");
                assert!(
                    *rx.borrow(),
                    "the registered control must observe the cancel for the same id"
                );
            } else {
                assert!(!registered, "a pre-cancelled id must not register and dispatch");
            }
            stream_registry().lock().unwrap().active.remove(&id);
        }
    }

    #[test]
    fn the_stream_transport_ceiling_is_a_backstop_above_the_renderer_stream_budget() {
        // `textAiService.ts` STREAM_TIMEOUT = 600_000 ms. The renderer must win
        // the race so its truthful "cut short" notice is what the user sees;
        // an equal or shorter transport cap turns the same deadline into a
        // `Stream read error` and a partial answer. Keep a real margin.
        assert!(STREAM_TRANSPORT_TIMEOUT_SECS > 600);
        assert_eq!(STREAM_TRANSPORT_TIMEOUT_SECS, 660);
    }

    #[test]
    fn the_active_guard_removes_the_entry_on_drop() {
        let (tx, _rx) = watch::channel(false);
        let control = Arc::new(StreamControl {
            cancel: tx,
            dispatched: AtomicBool::new(false),
            responded: AtomicBool::new(false),
        });
        stream_registry()
            .lock()
            .unwrap()
            .active
            .insert("guarded-stream".to_string(), control);
        {
            let _guard = ActiveStreamGuard("guarded-stream".to_string());
        }
        assert!(!stream_registry()
            .lock()
            .unwrap()
            .active
            .contains_key("guarded-stream"));
    }
}

#[cfg(test)]
mod operation_log_tests {
    //! The AI operations log is the durable half of Actions + Undo. These
    //! tests drive the REAL commands against a real on-disk SQLite, so
    //! persistence, session isolation and one-shot undo marking are proven in
    //! the store rather than in a mock. Run serially (`--test-threads=1`): the
    //! commands share the global connection.
    use super::*;

    fn with_db<T>(name: &str, f: impl FnOnce() -> T) -> T {
        let path = std::env::temp_dir().join(format!(
            "gn_ai_oplog_{}_{}.db",
            name,
            std::process::id()
        ));
        let _ = std::fs::remove_file(&path);
        crate::database::init_database(path.to_str().unwrap()).expect("init db");
        let result = f();
        let _ = std::fs::remove_file(&path);
        result
    }

    #[test]
    fn an_applied_update_is_persisted_listed_and_marked_undone_once() {
        with_db("round_trip", || {
            let undo_json = serde_json::json!({
                "undoAction": "update",
                "entityType": "task",
                "previousState": { "id": "task-9", "title": "Steypa", "status": "todo" }
            })
            .to_string();

            let id = ai_op_log_append(
                "conv-1".to_string(),
                "update_task".to_string(),
                Some("task".to_string()),
                Some("task-9".to_string()),
                "update".to_string(),
                serde_json::json!({"id": "task-9", "status": "done"}).to_string(),
                Some("Updated \"Steypa\" - status done.".to_string()),
                Some(undo_json.clone()),
            )
            .expect("append must succeed");
            assert!(id > 0);

            let rows = ai_op_log_list("conv-1".to_string(), Some(20)).expect("list");
            assert_eq!(rows.len(), 1);
            let row = &rows[0];
            assert_eq!(row["id"], serde_json::json!(id));
            assert_eq!(row["sessionId"], "conv-1");
            assert_eq!(row["toolName"], "update_task");
            assert_eq!(row["entityType"], "task");
            assert_eq!(row["entityId"], "task-9");
            assert_eq!(row["action"], "update");
            assert_eq!(row["undone"], 0);
            assert_eq!(row["undoData"].as_str(), Some(undo_json.as_str()));
            assert_eq!(
                serde_json::from_str::<serde_json::Value>(row["argsJson"].as_str().unwrap())
                    .unwrap()["status"],
                "done"
            );
            assert!(row["ts"].as_i64().unwrap() > 0);

            // Another conversation cannot see it - the panel's scope.
            assert!(ai_op_log_list("conv-2".to_string(), Some(20))
                .expect("list other session")
                .is_empty());
            assert!(ai_op_log_get_recent("conv-2".to_string(), None, Some(5))
                .expect("recent other session")
                .is_empty());

            // Undo returns the stored row, then refuses a second attempt.
            let op = ai_op_log_undo(id).expect("first undo");
            assert_eq!(op["entityId"], "task-9");
            assert_eq!(op["undoData"].as_str(), Some(undo_json.as_str()));
            assert!(ai_op_log_undo(id).is_err(), "a second undo must be refused");

            let after = ai_op_log_list("conv-1".to_string(), Some(20)).expect("list after");
            assert_eq!(after[0]["undone"], 1);
            assert!(after[0]["undoneAt"].as_i64().unwrap() > 0);
        });
    }

    #[test]
    fn an_empty_log_lists_as_empty_and_undoing_an_unknown_row_errors() {
        with_db("empty", || {
            assert!(ai_op_log_list("conv-1".to_string(), Some(20))
                .unwrap()
                .is_empty());
            assert!(ai_op_log_get_recent("conv-1".to_string(), Some("task".into()), Some(5))
                .unwrap()
                .is_empty());
            let err = ai_op_log_undo(12345).unwrap_err();
            assert!(err.contains("not found"), "{}", err);
        });
    }
}
