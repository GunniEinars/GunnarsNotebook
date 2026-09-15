// llama.cpp Client - OpenAI-Compatible Backend
//
// Provides HTTP client for llama-server's OpenAI-compatible API endpoints.
// Replaces Ollama-specific endpoints with standard OpenAI format.
//
// Architecture:
// - Health check via GET /health
// - Slots status via GET /slots
// - Chat completions via POST /v1/chat/completions
// - Embeddings via POST /v1/embeddings
//
// Process management is handled separately by llama_server_manager.rs

use serde::{Deserialize, Serialize};
use std::time::Duration;

// ============================================================================
// CONSTANTS
// ============================================================================

pub const LLAMA_BASE_URL: &str = "http://127.0.0.1:8080";

/// Stage 2F — the narrow test seam a deterministic Atlas E2E suite needs.
/// `GNN_LLAMA_BASE_URL`, checked once per call so no caching/restart is
/// required, mirrors the existing `GUNNARS_DB_PATH` override convention:
/// unset in every real install, so production behaviour is byte-for-byte
/// unchanged. When set, every request this client makes — health, slots,
/// chat completions, embeddings — goes to the override URL instead of the
/// real llama-server, letting an E2E test point the REAL application at a
/// scripted, deterministic HTTP stand-in without touching any application
/// code above this client (prompt construction, tool selection, target
/// resolution, toolExecutor, IPC, SQLite all still run for real). Only the
/// model's own "intelligence" is substituted.
pub(crate) fn base_url() -> String {
    std::env::var("GNN_LLAMA_BASE_URL").unwrap_or_else(|_| LLAMA_BASE_URL.to_string())
}

// ============================================================================
// TYPES
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LlamaHealthStatus {
    pub healthy: bool,
    pub status: String,
    /// Whether a model is currently loaded (slots has at least one ready slot)
    #[serde(default)]
    pub model_loaded: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[allow(dead_code)]
pub struct LlamaSlotsStatus {
    pub slots: Vec<LlamaSlot>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[allow(dead_code)]
pub struct LlamaSlot {
    pub id: i32,
    pub state: String,
    pub n_ctx: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatCompletionRequest {
    pub model: String,
    pub messages: Vec<ChatMessage>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_tokens: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub temperature: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub top_p: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub top_k: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stop: Option<Vec<String>>,
    #[serde(default)]
    pub stream: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatCompletionResponse {
    pub id: String,
    pub object: String,
    pub created: i64,
    pub model: String,
    pub choices: Vec<ChatChoice>,
    pub usage: Option<Usage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatChoice {
    pub index: i32,
    pub message: Option<ChatMessage>,
    pub delta: Option<ChatMessage>,
    pub finish_reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Usage {
    pub prompt_tokens: i32,
    pub completion_tokens: i32,
    pub total_tokens: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[allow(dead_code)]
pub struct EmbeddingRequest {
    pub model: String,
    pub input: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[allow(dead_code)]
pub struct EmbeddingResponse {
    pub object: String,
    pub data: Vec<EmbeddingData>,
    pub model: String,
    pub usage: Usage,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[allow(dead_code)]
pub struct EmbeddingData {
    pub object: String,
    pub embedding: Vec<f32>,
    pub index: i32,
}

// ============================================================================
// HEALTH CHECK
// ============================================================================

pub async fn check_health() -> Result<LlamaHealthStatus, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

    // First check health endpoint
    match client
        .get(format!("{}/health", base_url()))
        .send()
        .await
    {
        Ok(response) => {
            if !response.status().is_success() {
                return Ok(LlamaHealthStatus {
                    healthy: false,
                    status: format!("HTTP {}", response.status()),
                    model_loaded: false,
                });
            }
            
            let status: serde_json::Value = response
                .json()
                .await
                .unwrap_or(serde_json::json!({"status": "unknown"}));

            let status_str = status
                .get("status")
                .and_then(|s| s.as_str())
                .unwrap_or("unknown");

            let healthy = status_str == "ok";
            
            // If healthy, check if model is actually loaded (at least one slot ready)
            let model_loaded = if healthy {
                check_slots().await
                    .map(|slots| slots.slots.iter().any(|s| s.state == "0"))
                    .unwrap_or(false)
            } else {
                false
            };

            Ok(LlamaHealthStatus {
                healthy,
                status: status_str.to_string(),
                model_loaded,
            })
        }
        Err(e) => {
            println!("[LlamaClient] Health check failed: {}", e);
            Ok(LlamaHealthStatus {
                healthy: false,
                status: e.to_string(),
                model_loaded: false,
            })
        }
    }
}

#[allow(dead_code)] // Reserved for slot monitoring diagnostics
pub async fn check_slots() -> Result<LlamaSlotsStatus, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

    let response = client
        .get(format!("{}/slots", base_url()))
        .send()
        .await
        .map_err(|e| format!("Slots request failed: {}", e))?;

    if !response.status().is_success() {
        return Err(format!("Slots endpoint returned {}", response.status()));
    }

    let slots: Vec<LlamaSlot> = response
        .json()
        .await
        .map_err(|e| format!("Failed to parse slots response: {}", e))?;

    Ok(LlamaSlotsStatus { slots })
}

// ============================================================================
// CHAT COMPLETIONS
// ============================================================================

pub async fn chat_completion(
    messages: Vec<ChatMessage>,
    model: Option<&str>,
    max_tokens: Option<i32>,
    temperature: Option<f32>,
) -> Result<ChatCompletionResponse, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

    let request = ChatCompletionRequest {
        model: model.unwrap_or("qwen3.5:4b").to_string(),
        messages,
        max_tokens: Some(max_tokens.unwrap_or(2000)),
        temperature: Some(temperature.unwrap_or(0.7)),
        stream: false,
        top_p: None,
        top_k: None,
        stop: None,
    };

    let response = client
        .post(format!("{}/v1/chat/completions", base_url()))
        .json(&request)
        .send()
        .await
        .map_err(|e| format!("Chat completion request failed: {}", e))?;

    if !response.status().is_success() {
        let error_text = response.text().await.unwrap_or_default();
        return Err(format!("llama-server returned error: {}", error_text));
    }

    response
        .json::<ChatCompletionResponse>()
        .await
        .map_err(|e| format!("Failed to parse chat completion response: {}", e))
}

// ============================================================================
// EMBEDDINGS
// ============================================================================

#[allow(dead_code)] // Reserved for direct embedding calls (currently routed through Ollama)
pub async fn embeddings(input: Vec<String>, model: Option<&str>) -> Result<Vec<Vec<f32>>, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

    let request = EmbeddingRequest {
        model: model.unwrap_or("nomic-embed-text").to_string(),
        input,
    };

    let response = client
        .post(format!("{}/v1/embeddings", base_url()))
        .json(&request)
        .send()
        .await
        .map_err(|e| format!("Embeddings request failed: {}", e))?;

    if !response.status().is_success() {
        let error_text = response.text().await.unwrap_or_default();
        return Err(format!("llama-server returned error: {}", error_text));
    }

    let embedding_response: EmbeddingResponse = response
        .json()
        .await
        .map_err(|e| format!("Failed to parse embeddings response: {}", e))?;

    Ok(embedding_response.data.into_iter().map(|d| d.embedding).collect())
}

// ============================================================================
// STREAMING CHAT
// ============================================================================

#[allow(dead_code)] // Streaming routed through inference_backend.rs; kept for direct use if needed
pub async fn chat_completion_stream<F>(
    messages: Vec<ChatMessage>,
    model: Option<&str>,
    max_tokens: Option<i32>,
    temperature: Option<f32>,
    mut on_token: F,
) -> Result<(), String>
where
    F: FnMut(&str) -> (),
{
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

    let request = ChatCompletionRequest {
        model: model.unwrap_or("qwen3.5:4b").to_string(),
        messages,
        max_tokens: Some(max_tokens.unwrap_or(2000)),
        temperature: Some(temperature.unwrap_or(0.7)),
        stream: true,
        top_p: None,
        top_k: None,
        stop: None,
    };

    let response = client
        .post(format!("{}/v1/chat/completions", base_url()))
        .json(&request)
        .send()
        .await
        .map_err(|e| format!("Streaming chat request failed: {}", e))?;

    if !response.status().is_success() {
        let error_text = response.text().await.unwrap_or_default();
        return Err(format!("llama-server returned error: {}", error_text));
    }

    let mut stream = response.bytes_stream();
    use futures_util::StreamExt;
    let mut buffer = String::new();

    while let Some(chunk_result) = stream.next().await {
        let bytes = chunk_result.map_err(|e| format!("Stream error: {}", e))?;
        buffer.push_str(&String::from_utf8_lossy(&bytes));

        while let Some(line_end) = buffer.find('\n') {
            let line = buffer[..line_end].trim().to_string();
            buffer = buffer[line_end + 1..].to_string();

            if line.is_empty() || !line.starts_with("data: ") {
                continue;
            }

            let data = &line[6..]; // Remove "data: " prefix

            if data == "[DONE]" {
                break;
            }

            if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(data) {
                if let Some(choices) = parsed.get("choices").and_then(|c| c.as_array()) {
                    if let Some(choice) = choices.get(0) {
                        if let Some(delta) = choice.get("delta") {
                            if let Some(content) = delta.get("content").and_then(|c| c.as_str()) {
                                on_token(content);
                            }
                        }
                    }
                }
            }
        }
    }

    Ok(())
}