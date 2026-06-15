// Ollama Client - Unified AI Backend
//
// Replaces the 3-model llama.cpp architecture with single Ollama instance.
// Ollama manages the model lifecycle externally - we just make HTTP requests.
//
// Architecture:
// - Health check via GET /api/tags
// - Completion via POST /api/generate
// - Chat via POST /api/chat
//
// No process management needed - Ollama runs as a system service.

use serde::{Deserialize, Serialize};
use std::time::Duration;

// ============================================================================
// CONSTANTS
// ============================================================================

pub const OLLAMA_BASE_URL: &str = "http://127.0.0.1:11434";

// Shared HTTP client with connection pooling for all Ollama API calls
static HTTP_CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();

pub fn get_http_client() -> &'static reqwest::Client {
    HTTP_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .pool_max_idle_per_host(2)
            .pool_idle_timeout(Duration::from_secs(30))
            .timeout(Duration::from_secs(300))
            .build()
            .expect("Failed to create HTTP client")
    })
}

// Note: DEFAULT_MODEL is now a function call at runtime to allow environment variable override
pub fn default_model() -> String {
    crate::constants::default_foreground_model()
}


// ============================================================================
// TYPES
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[allow(dead_code)]
pub struct OllamaHealthStatus {
    pub healthy: bool,
    pub models: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[allow(dead_code)] // Used by completion() — kept for Ollama fallback
pub struct OllamaCompletionRequest {
    pub model: String,
    pub prompt: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub system: Option<String>,
    #[serde(default)]
    pub stream: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub options: Option<OllamaOptions>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub keep_alive: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[allow(dead_code)] // Used by OllamaCompletionRequest
pub struct OllamaOptions {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub temperature: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub num_predict: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub num_ctx: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stop: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[allow(dead_code)] // Used by completion() — kept for Ollama fallback
pub struct OllamaCompletionResponse {
    pub model: String,
    pub created_at: String,
    pub response: String,
    pub done: bool,
    #[serde(default)]
    pub context: Option<Vec<i32>>,
    #[serde(default)]
    pub total_duration: Option<u64>,
    #[serde(default)]
    pub load_duration: Option<u64>,
    #[serde(default)]
    pub prompt_eval_count: Option<i32>,
    #[serde(default)]
    pub eval_count: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[allow(dead_code)]
pub struct OllamaTagsResponse {
    pub models: Option<Vec<OllamaModel>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[allow(dead_code)]
pub struct OllamaModel {
    pub name: String,
    pub model: Option<String>,
    pub modified_at: Option<String>,
    pub size: Option<u64>,
}



// ============================================================================
// HEALTH CHECK
// ============================================================================

/// Check if Ollama is running and get available models
#[allow(dead_code)]
pub async fn check_health() -> Result<OllamaHealthStatus, String> {
    let client = get_http_client();

    match client
        .get(format!("{}/api/tags", OLLAMA_BASE_URL))
        .send()
        .await
    {
        Ok(response) => {
            if response.status().is_success() {
                let tags: OllamaTagsResponse = response
                    .json()
                    .await
                    .unwrap_or(OllamaTagsResponse { models: None });

                let models = tags
                    .models
                    .unwrap_or_default()
                    .iter()
                    .map(|m| m.name.clone())
                    .collect();

                Ok(OllamaHealthStatus {
                    healthy: true,
                    models,
                })
            } else {
                Ok(OllamaHealthStatus {
                    healthy: false,
                    models: vec![],
                })
            }
        }
        Err(e) => {
            println!("[OllamaClient] Health check failed: {}", e);
            Ok(OllamaHealthStatus {
                healthy: false,
                models: vec![],
            })
        }
    }
}

// ============================================================================
// COMPLETION
// ============================================================================

/// Send a completion request to Ollama
#[allow(dead_code)] // Kept for Ollama fallback when llamacpp backend is unavailable
pub async fn completion(
    prompt: &str,
    system: Option<&str>,
    model: Option<&str>,
    temperature: Option<f32>,
) -> Result<OllamaCompletionResponse, String> {
    let client = get_http_client();

    let request = OllamaCompletionRequest {
        model: model.unwrap_or(&default_model()).to_string(),
        prompt: prompt.to_string(),
        system: system.map(|s| s.to_string()),
        stream: false,
        options: Some(OllamaOptions {
            temperature: Some(temperature.unwrap_or(0.3)),
            num_predict: Some(2048),
            num_ctx: Some(4096),
            stop: Some(vec![
                "<|im_end|>".to_string(),
                "<|endoftext|>".to_string(),
                "</s>".to_string(),
            ]),
        }),
        keep_alive: Some("2h".to_string()),
    };

    let response = client
        .post(format!("{}/api/generate", OLLAMA_BASE_URL))
        .json(&request)
        .send()
        .await
        .map_err(|e| format!("Ollama request failed: {}", e))?;

    if !response.status().is_success() {
        let error_text = response.text().await.unwrap_or_default();
        return Err(format!("Ollama returned error: {}", error_text));
    }

    response
        .json::<OllamaCompletionResponse>()
        .await
        .map_err(|e| format!("Failed to parse Ollama response: {}", e))
}

/// Check installation - verifies Ollama is running
pub fn check_installation() -> Result<bool, String> {
    // We'll do this synchronously using a blocking client
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(3))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

    let url = format!("{}/api/tags", OLLAMA_BASE_URL);
    println!("[OllamaClient] Checking installation at: {}", url);

    match client.get(&url).send() {
        Ok(response) => {
            let is_success = response.status().is_success();
            println!(
                "[OllamaClient] Installation check result: success={}",
                is_success
            );
            Ok(is_success)
        }
        Err(e) => {
            println!("[OllamaClient] Installation check failed: {}", e);
            Ok(false)
        }
    }
}

