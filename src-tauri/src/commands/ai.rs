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

// ============================================================================
// ZEROCLAW / AOG GATEWAY BRIDGE
// ----------------------------------------------------------------------------
// The AOG page is a desktop cockpit for the local ZeroClaw "Autonomous Operator
// Gateway" daemon — the machine operator (scripts, shell, browser automation),
// distinct from Atlas (the notebook/PM brain). ZeroClaw exposes a local HTTP
// gateway on 127.0.0.1:42617 with pairing-token auth. We proxy to its /webhook
// endpoint (POST {"message"} → {"response","model"}) from Rust so the WebView is
// never subject to CORS/CSP and never handles the token. ZeroClaw itself OTP-gates
// destructive actions (shell/file_write/browser) server-side.
// ============================================================================

/// Resolve the ZeroClaw gateway base URL.
/// Priority: env override (`ZEROCLAW_GATEWAY_URL`) → `~/.zeroclaw/config.toml`
/// `[gateway]` host/port → default `http://127.0.0.1:42617`.
///
/// NOTE: the gateway's `paired_tokens` in config.toml are SHA-256 HASHES, not the
/// raw bearer — the raw token is only issued at pair time. So we do NOT read a token
/// here; we self-pair (see `auto_pair`) and cache the resulting token instead.
fn resolve_gateway_base() -> String {
    if let Some(u) = std::env::var("ZEROCLAW_GATEWAY_URL")
        .ok()
        .filter(|s| !s.trim().is_empty())
    {
        return u.trim_end_matches('/').to_string();
    }

    let mut host = "127.0.0.1".to_string();
    let mut port: u32 = 42617;
    if let Some(home) = dirs::home_dir() {
        let cfg = home.join(".zeroclaw").join("config.toml");
        if let Ok(text) = std::fs::read_to_string(&cfg) {
            let mut in_gateway = false;
            for line in text.lines() {
                let t = line.trim();
                if t.starts_with('#') {
                    continue;
                }
                if t.starts_with('[') {
                    in_gateway = t == "[gateway]";
                    continue;
                }
                if !in_gateway {
                    continue;
                }
                if t.starts_with("host") {
                    if let Some(v) = first_quoted(t) {
                        host = v;
                    }
                } else if t.starts_with("port") {
                    if let Some(v) = t.split('=').nth(1) {
                        if let Ok(p) = v.trim().parse::<u32>() {
                            port = p;
                        }
                    }
                }
            }
        }
    }
    format!("http://{}:{}", host, port)
}

/// Extract the first double-quoted substring from a line (e.g. `host = "127.0.0.1"`).
fn first_quoted(s: &str) -> Option<String> {
    let start = s.find('"')?;
    let rest = &s[start + 1..];
    let end = rest.find('"')?;
    Some(rest[..end].to_string())
}

/// X-Session-Id must be `[A-Za-z0-9-_.]{1,128}` (ZeroClaw rejects otherwise).
fn sanitize_session_id(raw: &str) -> String {
    raw.chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        .take(128)
        .collect()
}

/// Where the app caches the ZeroClaw bearer token it obtained by self-pairing.
fn gateway_token_file(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("zeroclaw_gateway.token"))
}

/// Load a usable bearer token: explicit env override wins, else the cached token
/// from a prior self-pair. `None` means we must pair.
fn load_gateway_token(app: &tauri::AppHandle) -> Option<String> {
    if let Some(t) = std::env::var("ZEROCLAW_GATEWAY_TOKEN")
        .ok()
        .filter(|s| !s.trim().is_empty())
    {
        return Some(t.trim().to_string());
    }
    let f = gateway_token_file(app)?;
    std::fs::read_to_string(f)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn save_gateway_token(app: &tauri::AppHandle, token: &str) {
    if let Some(f) = gateway_token_file(app) {
        if let Some(dir) = f.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(f, token);
    }
}

/// Self-pair with the local ZeroClaw gateway: generate a one-time pairing code via
/// the localhost-only admin route, then exchange it for a bearer token. Requires no
/// user interaction because both calls originate from 127.0.0.1 on the same machine.
async fn auto_pair(client: &reqwest::Client, base: &str) -> Result<String, String> {
    let code_resp = client
        .post(format!("{}/admin/paircode/new", base))
        .send()
        .await
        .map_err(|e| format!("Could not reach ZeroClaw to pair ({}). Is the AOG daemon running?", e))?;
    let code_json: serde_json::Value = code_resp
        .json()
        .await
        .map_err(|e| format!("ZeroClaw pairing-code response was not JSON: {}", e))?;
    let code = code_json
        .get("pairing_code")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if code.is_empty() {
        return Err("ZeroClaw returned no pairing code — pairing may be disabled on the gateway.".to_string());
    }

    let pair_resp = client
        .post(format!("{}/pair", base))
        .header("X-Pairing-Code", code)
        .send()
        .await
        .map_err(|e| format!("ZeroClaw /pair request failed: {}", e))?;
    let pair_json: serde_json::Value = pair_resp
        .json()
        .await
        .map_err(|e| format!("ZeroClaw /pair response was not JSON: {}", e))?;
    match pair_json.get("token").and_then(|v| v.as_str()) {
        Some(t) if !t.is_empty() => Ok(t.to_string()),
        _ => Err(format!(
            "ZeroClaw pairing failed: {}",
            pair_json
                .get("error")
                .and_then(|v| v.as_str())
                .unwrap_or("no token returned")
        )),
    }
}

/// POST one message to the gateway `/webhook`; returns (status, body).
async fn gateway_webhook_call(
    client: &reqwest::Client,
    base: &str,
    message: &str,
    session_id: Option<&str>,
    token: Option<&str>,
) -> Result<(u16, String), String> {
    let url = format!("{}/webhook", base);
    let mut req = client
        .post(&url)
        .json(&serde_json::json!({ "message": message }));
    if let Some(t) = token {
        req = req.bearer_auth(t);
    }
    if let Some(sid) = session_id {
        req = req.header("X-Session-Id", sid);
    }
    let resp = req.send().await.map_err(|e| {
        format!(
            "Could not reach ZeroClaw gateway at {} — is the AOG daemon running? ({})",
            url, e
        )
    })?;
    let status = resp.status().as_u16();
    let body = resp.text().await.unwrap_or_default();
    Ok((status, body))
}

/// Health probe for the ZeroClaw gateway (GET /health, no auth). Used by the
/// AOG page status badge.
#[command]
pub async fn zeroclaw_gateway_health() -> Result<serde_json::Value, String> {
    let base = resolve_gateway_base();
    let url = format!("{}/health", base);
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(3))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;
    let response = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("ZeroClaw gateway offline: {}", e))?;
    if !response.status().is_success() {
        return Err(format!("ZeroClaw gateway returned: {}", response.status()));
    }
    Ok(serde_json::json!({ "status": "ok", "url": base }))
}

/// Send one message to the ZeroClaw agent and return its reply. Runs the FULL agent
/// turn server-side (keyword routes, shell, browser, tools) — hence the generous
/// timeout. Self-pairs on first use and transparently re-pairs if the cached token
/// was revoked (401), so the user never handles a token.
#[command]
pub async fn zeroclaw_gateway_chat(
    app: tauri::AppHandle,
    data: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let message = data
        .get("message")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if message.is_empty() {
        return Err("Empty message".to_string());
    }
    let session_id = data
        .get("sessionId")
        .or_else(|| data.get("session_id"))
        .and_then(|v| v.as_str())
        .map(sanitize_session_id)
        .filter(|s| !s.is_empty());

    let base = resolve_gateway_base();
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(180))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

    // Ensure we hold a token (pair on first ever use).
    let mut token = load_gateway_token(&app);
    if token.is_none() {
        let t = auto_pair(&client, &base).await?;
        save_gateway_token(&app, &t);
        token = Some(t);
    }

    let (mut status, mut body) =
        gateway_webhook_call(&client, &base, &message, session_id.as_deref(), token.as_deref()).await?;

    // Cached token stale/revoked → re-pair once and retry.
    if status == 401 {
        let t = auto_pair(&client, &base).await?;
        save_gateway_token(&app, &t);
        let retry =
            gateway_webhook_call(&client, &base, &message, session_id.as_deref(), Some(&t)).await?;
        status = retry.0;
        body = retry.1;
    }

    if !(200..300).contains(&status) {
        let msg = serde_json::from_str::<serde_json::Value>(&body)
            .ok()
            .and_then(|v| v.get("error").and_then(|e| e.as_str()).map(str::to_string))
            .unwrap_or_else(|| body.clone());
        return Err(format!("ZeroClaw gateway {}: {}", status, msg));
    }

    let json: serde_json::Value = serde_json::from_str(&body)
        .map_err(|e| format!("Unexpected gateway response: {} — {}", e, body))?;
    let reply = json
        .get("response")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let model = json
        .get("model")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    Ok(serde_json::json!({ "response": reply, "model": model }))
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
        .timeout(std::time::Duration::from_secs(300))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

    let response = client
        .post(&url)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Stream request failed: {}", e))?;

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

    while let Some(chunk_result) = stream.next().await {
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
