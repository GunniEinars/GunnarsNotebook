//! OpenRouter Cloud Client
//!
//! Provides cloud fallback for vision/OCR when local Ollama is unavailable.
//! Uses OpenRouter's unified API to access vision-capable models.

use reqwest;
use serde::{Deserialize, Serialize};

const OPENROUTER_API_URL: &str = "https://openrouter.ai/api/v1";

/// Vision result structure (matches ingest_worker::VisionResult)
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct VisionResult {
    pub caption: String,
    pub observations: Vec<String>,
    pub safety_risks: Vec<serde_json::Value>,
    pub visible_text: String,
    pub suggested_tasks: Vec<serde_json::Value>,
    pub confidence: f64,
}

/// OpenRouter chat message
#[derive(Debug, Serialize)]
#[allow(dead_code)]
struct ChatMessage {
    role: String,
    content: String,
}

/// OpenRouter vision message with image
#[derive(Debug, Serialize)]
#[allow(dead_code)]
struct VisionMessage {
    role: String,
    content: Vec<ContentPart>,
}

#[derive(Debug, Serialize)]
#[serde(untagged)]
#[allow(dead_code)]
enum ContentPart {
    Text { text: String, r#type: String },
    Image { image_url: ImageUrl, r#type: String },
}

#[derive(Debug, Serialize)]
#[allow(dead_code)]
struct ImageUrl {
    url: String,
}

/// OpenRouter API request
#[derive(Debug, Serialize)]
struct OpenRouterRequest {
    model: String,
    messages: Vec<serde_json::Value>,
    temperature: f64,
    max_tokens: i32,
}

/// OpenRouter API response
#[derive(Debug, Deserialize)]
struct OpenRouterResponse {
    choices: Vec<Choice>,
}

#[derive(Debug, Deserialize)]
struct Choice {
    message: ResponseMessage,
}

#[derive(Debug, Deserialize)]
struct ResponseMessage {
    content: String,
}

/// Call OpenRouter vision API for image analysis
/// Falls back from local Ollama when unavailable
pub async fn call_openrouter_vision(
    image_base64: &str,
    api_key: &str,
) -> Result<VisionResult, String> {
    println!("[OpenRouter] Initializing vision model: qwen/qwen2.5-vl-72b-instruct");

    if api_key.is_empty() {
        return Err("OpenRouter API key not configured".to_string());
    }

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;

    println!("[OpenRouter] Built HTTP client, sending vision request...");

    let system_prompt = r#"You are a construction site analysis assistant. Output must be JSON only.

Analyze this construction/site photo and provide structured information.

Required JSON schema:
{
  "caption": "1-2 sentence description of what's shown",
  "observations": ["list of visible items, activities, or conditions"],
  "safety_risks": [{"item": "description", "severity": "low|med|high"}],
  "visible_text": "verbatim transcription of any signs, labels, or text visible",
  "suggested_tasks": [{"title": "task name", "priority": "low|medium|high", "rationale": "why this task"}],
  "confidence": 0.0-1.0
}

Be thorough but concise. If no safety risks or suggested tasks are apparent, return empty arrays."#;

    // Build the data URI for the image
    let image_data_uri = format!("data:image/jpeg;base64,{}", image_base64);

    // Build messages with vision content
    let messages = vec![
        serde_json::json!({
            "role": "system",
            "content": system_prompt
        }),
        serde_json::json!({
            "role": "user",
            "content": [
                {
                    "type": "text",
                    "text": "Analyze this construction site image."
                },
                {
                    "type": "image_url",
                    "image_url": {
                        "url": image_data_uri
                    }
                }
            ]
        }),
    ];

    let request_body = OpenRouterRequest {
        model: "qwen/qwen2.5-vl-72b-instruct".to_string(), // Vision-capable model via OpenRouter
        messages,
        temperature: 0.3,
        max_tokens: 800,
    };

    println!("[OpenRouter] Sending vision request to OpenRouter API...");

    let response = client
        .post(format!("{}/chat/completions", OPENROUTER_API_URL))
        .header("Authorization", format!("Bearer {}", api_key))
        .header("Content-Type", "application/json")
        .json(&request_body)
        .send()
        .await
        .map_err(|e| format!("OpenRouter vision request failed: {}", e))?;

    println!(
        "[OpenRouter] Received response: status={}",
        response.status()
    );

    if !response.status().is_success() {
        let status = response.status();
        let error_text = response
            .text()
            .await
            .unwrap_or_else(|_| "Unknown error".to_string());
        return Err(format!("OpenRouter API error ({}): {}", status, error_text));
    }

    let response_json: OpenRouterResponse = response
        .json()
        .await
        .map_err(|e| format!("Failed to parse OpenRouter response: {}", e))?;

    println!("[OpenRouter] Parsed JSON response successfully");

    let content = response_json
        .choices
        .get(0)
        .map(|c| c.message.content.clone())
        .ok_or("Empty response from OpenRouter")?;

    // Parse JSON from the response (same logic as Ollama version)
    let json_str = if content.contains("```json") {
        content
            .split("```json")
            .nth(1)
            .and_then(|s| s.split("```").next())
            .unwrap_or(&content)
    } else if content.contains("```") {
        content.split("```").nth(1).unwrap_or(&content)
    } else {
        &content
    };

    let parsed: serde_json::Value = serde_json::from_str(json_str.trim())
        .map_err(|e| format!("Failed to parse vision JSON: {} - Content: {}", e, content))?;

    Ok(VisionResult {
        caption: parsed
            .get("caption")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        observations: parsed
            .get("observations")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|v| v.as_str().map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default(),
        safety_risks: parsed
            .get("safety_risks")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default(),
        visible_text: parsed
            .get("visible_text")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        suggested_tasks: parsed
            .get("suggested_tasks")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default(),
        confidence: parsed
            .get("confidence")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.8),
    })
}

/// Check if OpenRouter is configured
#[allow(dead_code)]
pub fn is_configured() -> bool {
    // Check environment variable or settings
    std::env::var("OPENROUTER_API_KEY").is_ok()
}

/// Get OpenRouter API key from environment
pub fn get_api_key() -> Option<String> {
    std::env::var("OPENROUTER_API_KEY").ok()
}
