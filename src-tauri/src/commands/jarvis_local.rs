// Offline JARVIS local-worker transport.
//
// This module is the ONLY bridge between the JARVIS read-only worker MVP and the
// production llama.cpp server. It deliberately does not use the general
// `ai_text_chat_blocking` command: that command silently falls back to Ollama,
// and an offline run must never be silently served by another runtime. It also
// never calls a cloud provider.
//
// Two properties are enforced here, because they cannot be enforced from the
// renderer reliably:
//
//   1. The endpoint is the CONFIGURED loopback inference endpoint. A port being
//      open is not evidence; an arbitrary host is refused.
//   2. The server is serving the expected model. The model path reported by
//      llama-server's `/props` (or the id in `/v1/models`) must match the
//      production Qwen3.5-4B GGUF / alias. A different model is refused.
//
// A reported build that is not the production build (10453) is also refused.
// A server that reports no build string at all is allowed but the result records
// `build_verified: null` rather than pretending the build was checked.
//
// The commands are READ-ONLY by construction: they issue GETs to inspect the
// runtime and one chat completion POST. No filesystem, database, tool, approval
// or project write exists in this module.

use serde::Serialize;
use serde_json::{json, Value};
use std::time::{Duration, Instant};

use crate::llama_client;
use crate::text;

/// Production llama.cpp build this foundation is qualified against.
pub const EXPECTED_LOCAL_BUILD: &str = "10453";

/// Maximum completion tokens a local worker may ask for. The worker's own
/// budget is lower; this is the transport's hard ceiling.
pub const MAX_LOCAL_WORKER_TOKENS: i32 = 4096;

/// Minimum and maximum wall-clock timeout for one local completion.
pub const MIN_LOCAL_TIMEOUT_MS: u64 = 1_000;
pub const MAX_LOCAL_TIMEOUT_MS: u64 = 180_000;

/// Hard bounds on what a caller may hand the local server. The worker sends two
/// messages and a few thousand characters; a caller above these bounds is not a
/// worker and must not be able to turn the single-slot server into a memory or
/// prefill sink.
pub const MAX_LOCAL_MESSAGES: usize = 16;
pub const MAX_LOCAL_MESSAGE_CHARS: usize = 200_000;

#[derive(Debug, Clone, Serialize)]
pub struct LocalWorkerIdentity {
    pub endpoint: String,
    pub loopback: bool,
    pub reachable: bool,
    pub model_loaded: bool,
    pub expected_model: String,
    pub expected_model_file: String,
    pub expected_build: String,
    pub reported_models: Vec<String>,
    pub model_path: Option<String>,
    pub build_info: Option<String>,
    pub model_identity_verified: bool,
    /// `true` when a reported build matches production, `false` when a
    /// different build answered, `null` when the server reported no build.
    pub build_verified: Option<bool>,
}

impl LocalWorkerIdentity {
    fn denied(endpoint: &str) -> Self {
        let expected_model = crate::constants::default_foreground_model();
        let expected_model_file = expected_model_file();
        Self {
            endpoint: endpoint.to_string(),
            loopback: false,
            reachable: false,
            model_loaded: false,
            expected_model,
            expected_model_file,
            expected_build: EXPECTED_LOCAL_BUILD.to_string(),
            reported_models: Vec::new(),
            model_path: None,
            build_info: None,
            model_identity_verified: false,
            build_verified: None,
        }
    }

    /// The identity is usable only when the configured model is actually being
    /// served and the build is not a DIFFERENT, reported build.
    pub fn accepted(&self) -> bool {
        self.loopback
            && self.reachable
            && self.model_loaded
            && self.model_identity_verified
            && self.build_verified != Some(false)
    }
}

/// The expected GGUF file name, resolved from the ONE production model-path
/// helper. It is a file name, never a directory.
fn expected_model_file() -> String {
    crate::constants::default_gguf_model_path()
        .file_name()
        .and_then(|v| v.to_str())
        .unwrap_or("Qwen3.5-4B-Q4_K_M.gguf")
        .to_string()
}

fn file_name_of(path: &str) -> String {
    path.rsplit(['\\', '/']).next().unwrap_or(path).to_string()
}

/// The endpoint must be an explicitly configured loopback HTTP origin.
///
/// Deliberately a string check rather than a URL-crate parse: the application
/// has one configured base URL helper (`llama_client::base_url`) and the only
/// accepted shapes are the loopback forms below. A hostname that merely starts
/// with `127.0.0.1` (for example `127.0.0.1.example.com`) is refused because the
/// host is compared exactly.
pub(crate) fn is_loopback_base_url(raw: &str) -> bool {
    let value = raw.trim().to_ascii_lowercase();
    let rest = match value.strip_prefix("http://") {
        Some(rest) => rest,
        None => return false,
    };
    let authority = rest.split('/').next().unwrap_or("");
    if authority.is_empty() {
        return false;
    }
    if let Some(after_open) = authority.strip_prefix('[') {
        // IPv6: [::1]:8080
        let host = after_open.split(']').next().unwrap_or("");
        return host == "::1";
    }
    let host = authority.split(':').next().unwrap_or("");
    host == "127.0.0.1" || host == "localhost"
}

/// Does any model id (or the reported model path) identify the production
/// Qwen3.5-4B model? The alias is accepted because llama-server's `/v1/models`
/// id is commonly the alias the client sent, while `/props.model_path` is the
/// strongest evidence: it is the file the server actually loaded.
pub(crate) fn model_identity_matches(
    reported_models: &[String],
    model_path: Option<&str>,
    expected_alias: &str,
    expected_file: &str,
) -> bool {
    if let Some(path) = model_path {
        if file_name_of(path).eq_ignore_ascii_case(expected_file) {
            return true;
        }
    }
    let expected_stem = expected_file
        .trim_end_matches(".gguf")
        .trim_end_matches(".GGUF")
        .to_ascii_lowercase();
    let alias = expected_alias.to_ascii_lowercase();
    reported_models.iter().any(|id| {
        let lower = id.to_ascii_lowercase();
        lower.contains(&alias) || lower.contains(&expected_stem)
    })
}

/// `Some(true)` when a reported build matches production, `Some(false)` when a
/// different build answered, `None` when the server reported no build string.
pub(crate) fn build_identity(build_info: Option<&str>, expected: &str) -> Option<bool> {
    let value = build_info?.trim();
    if value.is_empty() {
        return None;
    }
    // A version-only string ("0.1.0-dev") states no BUILD. It must be reported
    // as unknown, not as a mismatch; only a string that actually carries a
    // build marker (bNNNNN or "build") can disagree with production.
    let lower = value.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    let carries_build = lower.contains("build")
        || bytes
            .windows(2)
            .any(|pair| pair[0] == b'b' && pair[1].is_ascii_digit());
    if !carries_build {
        return None;
    }
    Some(lower.contains(&expected.to_ascii_lowercase()))
}

async fn get_json(client: &reqwest::Client, url: &str) -> Option<Value> {
    match client.get(url).send().await {
        Ok(response) if response.status().is_success() => response.json::<Value>().await.ok(),
        _ => None,
    }
}

/// Inspect the configured runtime WITHOUT sending any content to it.
pub(crate) async fn inspect_local_runtime(base_url: &str) -> LocalWorkerIdentity {
    let mut identity = LocalWorkerIdentity::denied(base_url);
    if !is_loopback_base_url(base_url) {
        return identity;
    }
    identity.loopback = true;

    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()
    {
        Ok(client) => client,
        Err(_) => return identity,
    };

    let base = base_url.trim_end_matches('/');
    let health = get_json(&client, &format!("{}/health", base)).await;
    let models = get_json(&client, &format!("{}/v1/models", base)).await;
    let props = get_json(&client, &format!("{}/props", base)).await;

    identity.reachable = health
        .as_ref()
        .and_then(|v| v.get("status"))
        .and_then(|v| v.as_str())
        .map(|status| status == "ok")
        .unwrap_or(false);
    identity.model_loaded = identity.reachable;

    if let Some(list) = models.as_ref().and_then(|v| v.get("data")).and_then(|v| v.as_array()) {
        identity.reported_models = list
            .iter()
            .filter_map(|item| item.get("id").and_then(|v| v.as_str()))
            .map(|id| id.to_string())
            .collect();
    }
    identity.model_path = props
        .as_ref()
        .and_then(|v| v.get("model_path"))
        .and_then(|v| v.as_str())
        .map(|v| v.to_string());
    identity.build_info = props
        .as_ref()
        .and_then(|v| v.get("build_info").or_else(|| v.get("build")))
        .and_then(|v| v.as_str())
        .map(|v| v.to_string());

    let expected_alias = crate::constants::default_foreground_model();
    identity.model_identity_verified = model_identity_matches(
        &identity.reported_models,
        identity.model_path.as_deref(),
        &expected_alias,
        &expected_model_file(),
    );
    identity.build_verified = build_identity(identity.build_info.as_deref(), EXPECTED_LOCAL_BUILD);
    identity
}

fn identity_payload(identity: &LocalWorkerIdentity) -> Value {
    json!({
        "endpoint": identity.endpoint,
        "loopback": identity.loopback,
        "reachable": identity.reachable,
        "modelLoaded": identity.model_loaded,
        "expectedModel": identity.expected_model,
        "expectedModelFile": identity.expected_model_file,
        "expectedBuild": identity.expected_build,
        "reportedModels": identity.reported_models,
        "modelPath": identity.model_path,
        "buildInfo": identity.build_info,
        "modelIdentityVerified": identity.model_identity_verified,
        "buildVerified": identity.build_verified,
    })
}

fn failure(error_code: &str, error: &str, identity: &LocalWorkerIdentity) -> Value {
    json!({
        "ok": false,
        "errorCode": error_code,
        "error": error,
        "identity": identity_payload(identity),
    })
}

fn identity_failure(identity: &LocalWorkerIdentity, base_url: &str) -> Value {
    if !identity.loopback {
        return failure(
            "endpoint_not_loopback",
            &format!(
                "The local inference endpoint is not a loopback HTTP origin ({}). Refusing to send content there.",
                base_url
            ),
            identity,
        );
    }
    if !identity.reachable || !identity.model_loaded {
        return failure(
            "local_unavailable",
            "The configured local llama.cpp runtime did not answer on the application's inference endpoint. It was not started or replaced by this request. Configure or start it through the application, then retry.",
            identity,
        );
    }
    if !identity.model_identity_verified {
        let reported = if identity.reported_models.is_empty() {
            identity
                .model_path
                .clone()
                .unwrap_or_else(|| "(none reported)".to_string())
        } else {
            identity.reported_models.join(", ")
        };
        return failure(
            "local_identity_mismatch",
            &format!(
                "The server on the configured endpoint is not serving the expected model. Expected {} / {}; it reported {}.",
                identity.expected_model, identity.expected_model_file, reported
            ),
            identity,
        );
    }
    if identity.build_verified == Some(false) {
        return failure(
            "local_build_mismatch",
            &format!(
                "The server reported build {:?}, which is not the production build {}. The offline foundation must not silently run on the isolated benchmark runtime.",
                identity.build_info.clone().unwrap_or_default(),
                EXPECTED_LOCAL_BUILD
            ),
            identity,
        );
    }
    failure(
        "local_identity_mismatch",
        "The local runtime identity could not be verified.",
        identity,
    )
}

/// Read-only runtime identity. Used by the renderer to fail clearly BEFORE a
/// local run is created, rather than creating a run that cannot execute.
#[tauri::command]
pub async fn jarvis_local_worker_status() -> Result<Value, String> {
    let base_url = llama_client::base_url();
    let identity = inspect_local_runtime(&base_url).await;
    if identity.accepted() {
        Ok(json!({
            "ok": true,
            "identity": identity_payload(&identity),
        }))
    } else {
        Ok(identity_failure(&identity, &base_url))
    }
}

fn clamp_tokens(value: Option<i32>) -> i32 {
    value.unwrap_or(1200).clamp(1, MAX_LOCAL_WORKER_TOKENS)
}

fn clamp_temperature(value: Option<f32>) -> f32 {
    let value = value.unwrap_or(0.1);
    if value.is_finite() {
        value.clamp(0.0, 1.5)
    } else {
        0.1
    }
}

fn clamp_timeout(value: Option<u64>) -> u64 {
    value.unwrap_or(120_000).clamp(MIN_LOCAL_TIMEOUT_MS, MAX_LOCAL_TIMEOUT_MS)
}

/// One bounded local chat completion. No cloud, no Ollama, no fallback.
#[tauri::command]
pub async fn jarvis_local_worker_chat(
    messages: Vec<Value>,
    model: Option<String>,
    max_tokens: Option<i32>,
    temperature: Option<f32>,
    timeout_ms: Option<u64>,
) -> Result<Value, String> {
    let base_url = llama_client::base_url();
    local_worker_chat_at(
        &base_url,
        messages,
        model,
        clamp_tokens(max_tokens),
        clamp_temperature(temperature),
        clamp_timeout(timeout_ms),
    )
    .await
}

pub(crate) async fn local_worker_chat_at(
    base_url: &str,
    messages: Vec<Value>,
    model: Option<String>,
    max_tokens: i32,
    temperature: f32,
    timeout_ms: u64,
) -> Result<Value, String> {
    let identity = inspect_local_runtime(base_url).await;
    if !identity.accepted() {
        return Ok(identity_failure(&identity, base_url));
    }

    // Prefer the model the caller asked for, falling back to the verified
    // production alias. The identity check above has already established that
    // the served model is the expected one; the request field selects nothing
    // else on a single-model llama-server.
    let requested_model = model
        .filter(|v| !v.trim().is_empty())
        .unwrap_or_else(|| identity.expected_model.clone());
    let is_qwen3 = requested_model.to_ascii_lowercase().starts_with("qwen3")
        || identity
            .expected_model
            .to_ascii_lowercase()
            .starts_with("qwen3");

    // The production server launches with reasoning OFF. `/no_think` is the
    // per-request belt-and-braces the existing llama.cpp backend also sends for
    // Qwen3; it keeps a worker's visible JSON budget from being spent thinking.
    let mut normalized_messages = messages;
    if is_qwen3 {
        let has_system = normalized_messages
            .iter()
            .any(|m| m.get("role").and_then(|r| r.as_str()) == Some("system"));
        if has_system {
            for message in normalized_messages.iter_mut() {
                if message.get("role").and_then(|r| r.as_str()) == Some("system") {
                    let content = message
                        .get("content")
                        .and_then(|c| c.as_str())
                        .unwrap_or("")
                        .to_string();
                    if !content.contains("/no_think") {
                        message["content"] = json!(format!("{}\n/no_think", content));
                    }
                    break;
                }
            }
        } else {
            normalized_messages.insert(
                0,
                json!({ "role": "system", "content": "/no_think" }),
            );
        }
    }

    let total_chars: usize = normalized_messages
        .iter()
        .filter_map(|message| message.get("content").and_then(|content| content.as_str()))
        .map(|content| content.chars().count())
        .sum();
    if normalized_messages.len() > MAX_LOCAL_MESSAGES || total_chars > MAX_LOCAL_MESSAGE_CHARS {
        return Ok(failure(
            "local_request_too_large",
            &format!(
                "The local worker request exceeded its transport bound ({} messages, {} characters; max {} / {}). Nothing was sent.",
                normalized_messages.len(),
                total_chars,
                MAX_LOCAL_MESSAGES,
                MAX_LOCAL_MESSAGE_CHARS
            ),
            &identity,
        ));
    }

    let body = json!({
        "model": requested_model,
        "messages": normalized_messages,
        "max_tokens": max_tokens,
        "temperature": temperature,
        "stream": false,
    });

    let client = match reqwest::Client::builder()
        .timeout(Duration::from_millis(timeout_ms))
        .build()
    {
        Ok(client) => client,
        Err(e) => {
            return Ok(failure(
                "local_transport_error",
                &format!("The local HTTP client could not be created: {}", e),
                &identity,
            ))
        }
    };

    let started = Instant::now();
    let url = format!("{}/v1/chat/completions", base_url.trim_end_matches('/'));
    let response = match tokio::time::timeout(
        Duration::from_millis(timeout_ms),
        client.post(&url).json(&body).send(),
    )
    .await
    {
        Err(_) => {
            return Ok(failure(
                "local_timeout",
                &format!(
                    "The local worker did not answer within {} ms. The request was abandoned; nothing from it was used.",
                    timeout_ms
                ),
                &identity,
            ))
        }
        Ok(Err(e)) => {
            let code = if e.is_timeout() {
                "local_timeout"
            } else {
                "local_unavailable"
            };
            let message = if e.is_timeout() {
                format!(
                    "The local worker did not answer within {} ms. The request was abandoned; nothing from it was used.",
                    timeout_ms
                )
            } else {
                format!("The local inference request failed: {}", e)
            };
            return Ok(failure(code, &message, &identity));
        }
        Ok(Ok(response)) => response,
    };

    if !response.status().is_success() {
        let status = response.status();
        let body_text = response.text().await.unwrap_or_default();
        let bounded = text::truncate_ellipsis(&body_text, 500);
        return Ok(failure(
            "local_http_error",
            &format!("llama-server returned HTTP {}: {}", status, bounded),
            &identity,
        ));
    }

    let data: Value = match response.json().await {
        Ok(value) => value,
        Err(e) => {
            return Ok(failure(
                "local_transport_error",
                &format!("The local response was not valid JSON: {}", e),
                &identity,
            ))
        }
    };
    let content = data
        .get("choices")
        .and_then(|v| v.as_array())
        .and_then(|choices| choices.first())
        .and_then(|choice| choice.get("message"))
        .and_then(|message| message.get("content"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let finish_reason = data
        .get("choices")
        .and_then(|v| v.as_array())
        .and_then(|choices| choices.first())
        .and_then(|choice| choice.get("finish_reason"))
        .and_then(|v| v.as_str())
        .map(|v| v.to_string());
    let reported_model = data
        .get("model")
        .and_then(|v| v.as_str())
        .map(|v| v.to_string())
        .unwrap_or_else(|| identity.expected_model.clone());
    let prompt_tokens = data
        .get("usage")
        .and_then(|v| v.get("prompt_tokens"))
        .and_then(|v| v.as_i64())
        .unwrap_or(0);
    let completion_tokens = data
        .get("usage")
        .and_then(|v| v.get("completion_tokens"))
        .and_then(|v| v.as_i64())
        .unwrap_or(0);

    Ok(json!({
        "ok": true,
        "content": content,
        "model": reported_model,
        "finishReason": finish_reason,
        "usage": {
            "promptTokens": prompt_tokens,
            "completionTokens": completion_tokens,
        },
        "latencyMs": started.elapsed().as_millis() as u64,
        "identity": identity_payload(&identity),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{routing::get, routing::post, Router};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    #[test]
    fn loopback_endpoint_is_required() {
        assert!(is_loopback_base_url("http://127.0.0.1:8080"));
        assert!(is_loopback_base_url("http://localhost:8080/"));
        assert!(is_loopback_base_url("http://[::1]:8080"));
        assert!(!is_loopback_base_url("https://api.deepseek.com"));
        assert!(!is_loopback_base_url("http://192.168.1.5:8080"));
        assert!(!is_loopback_base_url("http://127.0.0.1.example.com:8080"));
        assert!(!is_loopback_base_url("http://localhost.example.com:8080"));
    }

    #[test]
    fn expected_model_identity_is_specific() {
        let alias = "qwen3.5:4b";
        let file = "Qwen3.5-4B-Q4_K_M.gguf";
        assert!(model_identity_matches(
            &["qwen3.5:4b".to_string()],
            None,
            alias,
            file
        ));
        assert!(model_identity_matches(
            &[],
            Some("C:\\models\\Qwen3.5-4B-Q4_K_M.gguf"),
            alias,
            file
        ));
        assert!(!model_identity_matches(
            &["gemma-4-12b".to_string()],
            Some("C:\\models\\gemma-4-12b.gguf"),
            alias,
            file
        ));
    }

    #[test]
    fn build_identity_is_reported_honestly() {
        assert_eq!(build_identity(Some("b10453-3cb7ffb1a"), "10453"), Some(true));
        assert_eq!(build_identity(Some("0.4.1-dev b11059"), "10453"), Some(false));
        assert_eq!(build_identity(Some("0.1.0-dev"), "10453"), None);
        assert_eq!(build_identity(None, "10453"), None);
    }

    fn fake_model() -> String {
        expected_model_file()
    }

    async fn spawn_server(
        model_file: String,
        build: String,
        chat_status: u16,
        delay_ms: u64,
        chat_calls: Arc<AtomicUsize>,
    ) -> String {
        let state = (model_file, build, chat_status, delay_ms, chat_calls);
        let app = Router::new()
            .route("/health", get(|| async { axum::Json(json!({"status": "ok"})) }))
            .route(
                "/v1/models",
                get({
                    let state = state.clone();
                    move || {
                        let (model_file, _, _, _, _) = state.clone();
                        async move {
                            axum::Json(json!({
                                "object": "list",
                                "data": [{ "id": model_file, "object": "model" }]
                            }))
                        }
                    }
                }),
            )
            .route(
                "/props",
                get({
                    let state = state.clone();
                    move || {
                        let (model_file, build, _, _, _) = state.clone();
                        async move {
                            axum::Json(json!({
                                "model_path": format!("C:\\\\models\\\\{}", model_file),
                                "build_info": build,
                            }))
                        }
                    }
                }),
            )
            .route(
                "/v1/chat/completions",
                post({
                    let state = state.clone();
                    move || {
                        let (_, _, status, delay, calls) = state.clone();
                        async move {
                            calls.fetch_add(1, Ordering::SeqCst);
                            if delay > 0 {
                                tokio::time::sleep(Duration::from_millis(delay)).await;
                            }
                            let code = axum::http::StatusCode::from_u16(status)
                                .unwrap_or(axum::http::StatusCode::OK);
                            if code.is_success() {
                                (
                                    code,
                                    axum::Json(json!({
                                        "model": "qwen3.5:4b",
                                        "choices": [{
                                            "index": 0,
                                            "message": { "role": "assistant", "content": "{\"summary\":\"ok\",\"findings\":[]}" },
                                            "finish_reason": "stop"
                                        }],
                                        "usage": { "prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15 }
                                    })),
                                )
                            } else {
                                (
                                    code,
                                    axum::Json(json!({ "error": "synthetic upstream failure" })),
                                )
                            }
                        }
                    }
                }),
            );

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });
        format!("http://127.0.0.1:{}", addr.port())
    }

    fn messages() -> Vec<Value> {
        vec![
            json!({ "role": "system", "content": "Return JSON." }),
            json!({ "role": "user", "content": "Extract." }),
        ]
    }

    #[tokio::test]
    async fn correct_identity_performs_one_bounded_chat() {
        let calls = Arc::new(AtomicUsize::new(0));
        let base = spawn_server(fake_model(), "b10453-3cb7ffb1a".to_string(), 200, 0, calls.clone()).await;
        let result = local_worker_chat_at(&base, messages(), None, 100, 0.1, 5_000)
            .await
            .unwrap();
        assert_eq!(result["ok"], true);
        assert_eq!(result["identity"]["modelIdentityVerified"], true);
        assert_eq!(result["identity"]["buildVerified"], true);
        assert_eq!(result["usage"]["promptTokens"], 10);
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn wrong_model_is_refused_before_any_content_is_sent() {
        let calls = Arc::new(AtomicUsize::new(0));
        let base = spawn_server("gemma-4-12b.gguf".to_string(), "b10453".to_string(), 200, 0, calls.clone()).await;
        let result = local_worker_chat_at(&base, messages(), None, 100, 0.1, 5_000)
            .await
            .unwrap();
        assert_eq!(result["ok"], false);
        assert_eq!(result["errorCode"], "local_identity_mismatch");
        assert_eq!(calls.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn isolated_build_is_refused_before_any_content_is_sent() {
        let calls = Arc::new(AtomicUsize::new(0));
        let base = spawn_server(fake_model(), "b11059".to_string(), 200, 0, calls.clone()).await;
        let result = local_worker_chat_at(&base, messages(), None, 100, 0.1, 5_000)
            .await
            .unwrap();
        assert_eq!(result["ok"], false);
        assert_eq!(result["errorCode"], "local_build_mismatch");
        assert_eq!(calls.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn oversized_request_is_refused_before_content_is_sent() {
        let calls = Arc::new(AtomicUsize::new(0));
        let base = spawn_server(fake_model(), "b10453".to_string(), 200, 0, calls.clone()).await;
        let too_many: Vec<Value> = (0..(MAX_LOCAL_MESSAGES + 1))
            .map(|i| json!({ "role": "user", "content": format!("message {}", i) }))
            .collect();
        let result = local_worker_chat_at(&base, too_many, None, 100, 0.1, 5_000)
            .await
            .unwrap();
        assert_eq!(result["ok"], false);
        assert_eq!(result["errorCode"], "local_request_too_large");
        assert_eq!(calls.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn unavailable_runtime_is_reported_clearly() {
        let base = "http://127.0.0.1:1";
        let identity = inspect_local_runtime(base).await;
        assert!(identity.loopback);
        assert!(!identity.reachable);
        let result = local_worker_chat_at(base, messages(), None, 100, 0.1, 1_000)
            .await
            .unwrap();
        assert_eq!(result["ok"], false);
        assert_eq!(result["errorCode"], "local_unavailable");
    }

    #[tokio::test]
    async fn http_error_is_a_transport_failure_not_a_finding() {
        let calls = Arc::new(AtomicUsize::new(0));
        let base = spawn_server(fake_model(), "b10453".to_string(), 500, 0, calls.clone()).await;
        let result = local_worker_chat_at(&base, messages(), None, 100, 0.1, 5_000)
            .await
            .unwrap();
        assert_eq!(result["ok"], false);
        assert_eq!(result["errorCode"], "local_http_error");
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn timeout_is_bounded_and_reported() {
        let calls = Arc::new(AtomicUsize::new(0));
        let base = spawn_server(fake_model(), "b10453".to_string(), 200, 1_500, calls.clone()).await;
        let result = local_worker_chat_at(&base, messages(), None, 100, 0.1, 1_000)
            .await
            .unwrap();
        assert_eq!(result["ok"], false);
        assert_eq!(result["errorCode"], "local_timeout");
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }
}
