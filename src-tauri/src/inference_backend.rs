// Inference Backend Abstraction
//
// Provides a unified interface for different AI backends (Ollama, llama.cpp, etc.)
// Allows runtime switching between backends while maintaining API compatibility.

use async_trait::async_trait;
use serde_json::Value;
use std::time::Duration;
use tokio::time::sleep;

#[async_trait]
#[allow(dead_code)] // Trait methods dispatched via Arc<dyn InferenceBackend>, not called statically
pub trait InferenceBackend: Send + Sync + 'static {
    /// Return the backend name for routing/logging (e.g. "ollama" or "llamacpp")
    fn name(&self) -> &str;

    async fn chat_completion(
        &self,
        messages: Vec<Value>,
        model: &str,
        max_tokens: Option<i32>,
        temperature: Option<f32>,
    ) -> Result<String, String>;

    async fn chat_completion_stream(
        &self,
        messages: Vec<Value>,
        model: &str,
        max_tokens: Option<i32>,
        temperature: Option<f32>,
        on_token: Box<dyn FnMut(String) + Send>,
    ) -> Result<(), String>;

    async fn embeddings(&self, inputs: Vec<String>, model: &str) -> Result<Vec<Vec<f32>>, String>;

    async fn health_check(&self) -> Result<bool, String>;
}

// ============================================================================
// Ollama Backend Implementation
// ============================================================================

pub struct OllamaBackend;

impl OllamaBackend {
    pub fn new() -> Self {
        Self
    }
}

#[async_trait]
impl InferenceBackend for OllamaBackend {
    fn name(&self) -> &str {
        "ollama"
    }

    async fn chat_completion(
        &self,
        messages: Vec<Value>,
        model: &str,
        max_tokens: Option<i32>,
        temperature: Option<f32>,
    ) -> Result<String, String> {
        // IMPORTANT: Do NOT call call_ai_chat_blocking — that routes through
        // BackendRouter and would cause infinite recursion. Make the HTTP call directly.

        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(120))
            .build()
            .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

        let mut body = serde_json::json!({
            "model": model,
            "messages": messages,
            "stream": false,
            "options": {
                "num_predict": max_tokens.unwrap_or(2000),
                "temperature": temperature.unwrap_or(0.7),
                "num_ctx": 16384,
            }
        });

        // Add think: false for qwen3
        if model.starts_with("qwen3") || model.starts_with("gemma4") {
            body.as_object_mut()
                .unwrap()
                .insert("think".to_string(), serde_json::json!(false));
        }

        let response = client
            .post(format!(
                "{}/api/chat",
                crate::ollama_client::OLLAMA_BASE_URL
            ))
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("Ollama chat request failed: {}", e))?;

        if !response.status().is_success() {
            let status = response.status();
            let error_text = response.text().await.unwrap_or_default();
            return Err(format!("Ollama error {}: {}", status, error_text));
        }

        let data: serde_json::Value = response
            .json()
            .await
            .map_err(|e| format!("Failed to parse Ollama response: {}", e))?;

        let content = data
            .get("message")
            .and_then(|m| m.get("content"))
            .and_then(|c| c.as_str())
            .unwrap_or("")
            .to_string();

        Ok(content)
    }

    async fn chat_completion_stream(
        &self,
        messages: Vec<Value>,
        model: &str,
        max_tokens: Option<i32>,
        temperature: Option<f32>,
        mut on_token: Box<dyn FnMut(String) + Send>,
    ) -> Result<(), String> {
        use futures_util::StreamExt;
        use std::time::Duration;

        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(600))
            .build()
            .map_err(|e| e.to_string())?;

        // Build request body similar to ai_stream_chat
        let mut body = serde_json::json!({
            "model": model,
            "messages": messages,
            "stream": true,
            "options": {
                "num_predict": max_tokens.unwrap_or(2000),
                "temperature": temperature.unwrap_or(0.7),
                "num_ctx": 16384,
            }
        });

        // Add think: false for qwen3
        if model.starts_with("qwen3") || model.starts_with("gemma4") {
            body.as_object_mut()
                .unwrap()
                .insert("think".to_string(), serde_json::json!(false));
        }

        let response = client
            .post(format!(
                "{}/api/chat",
                crate::ollama_client::OLLAMA_BASE_URL
            ))
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("Ollama request failed: {}", e))?;

        if !response.status().is_success() {
            let status = response.status();
            let error_text = response.text().await.unwrap_or_default();
            return Err(format!("Ollama error {}: {}", status, error_text));
        }

        let mut stream = response.bytes_stream();
        let mut buffer = String::new();

        // Basic NDJSON parsing like ai_stream_chat
        while let Some(chunk_result) = stream.next().await {
            let bytes = chunk_result.map_err(|e| format!("Stream error: {}", e))?;
            buffer.push_str(&String::from_utf8_lossy(&bytes));

            while let Some(newline_pos) = buffer.find('\n') {
                let line = buffer[..newline_pos].trim().to_string();
                buffer = buffer[newline_pos + 1..].to_string();

                if line.is_empty() {
                    continue;
                }

                if let Ok(parsed) = serde_json::from_str::<Value>(&line) {
                    let token = parsed
                        .get("message")
                        .and_then(|m| m.get("content"))
                        .and_then(|c| c.as_str())
                        .unwrap_or("");

                    if !token.is_empty() {
                        on_token(token.to_string());
                    }
                }
            }
        }

        Ok(())
    }

    async fn embeddings(&self, inputs: Vec<String>, model: &str) -> Result<Vec<Vec<f32>>, String> {
        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(60))
            .build()
            .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

        let body = serde_json::json!({
            "model": model,
            "input": inputs,
        });

        let response = client
            .post(format!(
                "{}/api/embed",
                crate::ollama_client::OLLAMA_BASE_URL
            ))
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("Ollama embeddings request failed: {}", e))?;

        if !response.status().is_success() {
            let error_text = response.text().await.unwrap_or_default();
            return Err(format!("Ollama embeddings error: {}", error_text));
        }

        let data: serde_json::Value = response
            .json()
            .await
            .map_err(|e| format!("Failed to parse embeddings response: {}", e))?;

        let embeddings = data
            .get("embeddings")
            .and_then(|e| e.as_array())
            .ok_or("Missing embeddings array in response")?
            .iter()
            .map(|v| {
                v.as_array()
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|f| f.as_f64())
                            .map(|f| f as f32)
                            .collect()
                    })
                    .unwrap_or_default()
            })
            .collect();

        Ok(embeddings)
    }

    async fn health_check(&self) -> Result<bool, String> {
        let health = crate::ollama_client::check_health().await?;
        Ok(health.healthy)
    }
}

// ============================================================================
// Llama.cpp Backend Implementation
// ============================================================================

pub struct LlamaCppBackend;

impl LlamaCppBackend {
    pub fn new() -> Self {
        Self
    }
}

#[async_trait]
impl InferenceBackend for LlamaCppBackend {
    fn name(&self) -> &str {
        "llamacpp"
    }

    async fn chat_completion(
        &self,
        messages: Vec<Value>,
        model: &str,
        max_tokens: Option<i32>,
        temperature: Option<f32>,
    ) -> Result<String, String> {
        // Convert Value messages to ChatMessage format
        let chat_messages: Vec<crate::llama_client::ChatMessage> = messages
            .into_iter()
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

        // For qwen3 models: inject /no_think
        let mut chat_messages = chat_messages;
        if model.starts_with("qwen3") {
            for msg in &mut chat_messages {
                if msg.role == "system" && !msg.content.contains("/no_think") {
                    msg.content = format!("{}\n/no_think", msg.content);
                    break;
                }
            }
        }

        // Clone messages for retry loop (FnMut closure needs owned data each iteration)
        let chat_messages_for_retry = chat_messages.clone();

        // Retry with exponential backoff for cold starts (10-15s model loading)
        let max_retries = 3;
        let base_delay_ms = 2000; // Start with 2s backoff
        
        let response = with_retry(
            move |attempt| {
                let messages = chat_messages_for_retry.clone();
                async move {
                    if attempt > 0 {
                        println!("[LlamaCppBackend] Retry attempt {} for chat completion", attempt);
                    }
                    crate::llama_client::chat_completion(
                        messages,
                        Some(model),
                        max_tokens,
                        temperature,
                    )
                    .await
                }
            },
            max_retries,
            base_delay_ms,
        )
        .await?;

        // Extract content from response
        if let Some(choice) = response.choices.get(0) {
            if let Some(message) = &choice.message {
                Ok(message.content.clone())
            } else {
                Ok("".to_string())
            }
        } else {
            Err("No choices in response".to_string())
        }
    }

    async fn chat_completion_stream(
        &self,
        messages: Vec<Value>,
        model: &str,
        max_tokens: Option<i32>,
        temperature: Option<f32>,
        mut on_token: Box<dyn FnMut(String) + Send>,
    ) -> Result<(), String> {
        // Convert Value messages to ChatMessage format
        let chat_messages: Vec<crate::llama_client::ChatMessage> = messages
            .into_iter()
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

        // For qwen3 models: inject /no_think
        let mut chat_messages = chat_messages;
        if model.starts_with("qwen3") {
            for msg in &mut chat_messages {
                if msg.role == "system" && !msg.content.contains("/no_think") {
                    msg.content = format!("{}\n/no_think", msg.content);
                    break;
                }
            }
        }

        crate::llama_client::chat_completion_stream(
            chat_messages,
            Some(model),
            max_tokens,
            temperature,
            move |token: &str| {
                // Basic think filtering for qwen3
                let is_qwen3 = model.starts_with("qwen3");
                let emit_token = if is_qwen3 {
                    !token.contains("<think>") && !token.contains("</think>")
                } else {
                    true
                };

                if emit_token {
                    on_token(token.to_string());
                }
            },
        )
        .await
    }

    async fn embeddings(&self, _inputs: Vec<String>, model: &str) -> Result<Vec<Vec<f32>>, String> {
        // CRITICAL: llama-server does NOT serve embedding models — it only loads
        // one chat GGUF. All embedding calls should go through BackendRouter::get_embeddings_backend()
        // which returns the OllamaBackend. This method exists only for trait compliance.
        // If reached directly, delegate to OllamaBackend as a safety net.
        println!("[LlamaCppBackend] WARNING: embeddings() called on llamacpp backend — delegating to Ollama. Use BackendRouter::get_embeddings_backend() instead.");
        let ollama = OllamaBackend::new();
        ollama.embeddings(_inputs, model).await
    }

    async fn health_check(&self) -> Result<bool, String> {
        let health = crate::llama_client::check_health().await?;
        Ok(health.healthy)
    }
}

// ============================================================================
// Backend Router
// ============================================================================

pub struct BackendRouter {
    ollama: std::sync::Arc<dyn InferenceBackend>,
    llamacpp: std::sync::Arc<dyn InferenceBackend>,
}

// Singleton BackendRouter — avoids creating new backends on every request
static BACKEND_ROUTER: std::sync::OnceLock<BackendRouter> = std::sync::OnceLock::new();

pub fn get_backend_router() -> &'static BackendRouter {
    BACKEND_ROUTER.get_or_init(BackendRouter::new)
}

impl BackendRouter {
    pub fn new() -> Self {
        Self {
            ollama: std::sync::Arc::new(OllamaBackend::new())
                as std::sync::Arc<dyn InferenceBackend>,
            llamacpp: std::sync::Arc::new(LlamaCppBackend::new())
                as std::sync::Arc<dyn InferenceBackend>,
        }
    }

    pub fn get_backend(&self, backend_name: &str) -> std::sync::Arc<dyn InferenceBackend> {
        match backend_name {
            "llamacpp" => std::sync::Arc::clone(&self.llamacpp),
            "ollama" => std::sync::Arc::clone(&self.ollama),
            _ => std::sync::Arc::clone(&self.ollama), // Default fallback
        }
    }

    /// Always returns the Ollama backend for embeddings.
    /// llama-server cannot serve embedding models — it only loads one chat GGUF.
    /// Ollama always has nomic-embed-text loaded for embedding operations.
    pub fn get_embeddings_backend(&self) -> std::sync::Arc<dyn InferenceBackend> {
        std::sync::Arc::clone(&self.ollama)
    }

}

// ============================================================================
// RETRY WITH EXPONENTIAL BACKOFF UTILITY
// ============================================================================

// Execute a function with exponential backoff retry.
/// Useful for cold-start scenarios where model needs loading time.
async fn with_retry<F, Fut, T>(mut f: F, max_retries: u32, base_delay_ms: u64) -> Result<T, String>
where
    F: FnMut(usize) -> Fut,
    Fut: std::future::Future<Output = Result<T, String>>,
{
    let mut attempt = 0;
    loop {
        match f(attempt).await {
            Ok(result) => return Ok(result),
            Err(e) => {
                attempt += 1;
                if attempt as u32 >= max_retries {
                    return Err(format!("Failed after {} retries: {}", max_retries, e));
                }
                // Exponential backoff: base * 2^attempt (e.g., 500ms, 1s, 2s, 4s)
                let delay_ms = base_delay_ms * (1 << (attempt - 1).min(3)); // Cap at 4x base
                sleep(Duration::from_millis(delay_ms)).await;
            }
        }
    }
}

impl Default for BackendRouter {
    fn default() -> Self {
        Self::new()
    }
}
