//! OpenRouter Cloud Client
//!
//! Provides cloud fallback for vision/OCR when local Ollama is unavailable.
//! Uses OpenRouter's unified API to access vision-capable models.

use reqwest;
use serde::{Deserialize, Serialize};

const OPENROUTER_API_URL: &str = "https://openrouter.ai/api/v1";

/// Application-identification headers documented by OpenRouter. They let the
/// provider attribute usage to Gunnars Notebook and carry NEITHER a credential
/// NOR any user or document content.
pub const OPENROUTER_APP_URL: &str = "https://github.com/GunnarsNotebook";
pub const OPENROUTER_APP_NAME: &str = "Gunnars Notebook";

/// Attach the documented attribution headers to a generation request. One
/// helper so the Rust chat path and both vision paths cannot drift apart.
pub(crate) fn with_openrouter_attribution(
    builder: reqwest::RequestBuilder,
) -> reqwest::RequestBuilder {
    builder
        .header("HTTP-Referer", OPENROUTER_APP_URL)
        .header("X-OpenRouter-Title", OPENROUTER_APP_NAME)
        .header("X-Title", OPENROUTER_APP_NAME)
}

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

/// Schema every vision backend must return. `parse_vision_json` assumes this shape,
/// so local, OpenRouter and Gemini all ask for exactly the same thing.
pub const VISION_SYSTEM_PROMPT: &str = r#"You are the vision stage of Atlas, a construction project management assistant. Output must be JSON only.

Analyze this construction/site photo and provide structured information.

Required JSON schema:
{
  "caption": "1-2 sentence description of what's shown",
  "observations": ["list of visible items, activities, or conditions"],
  "safety_risks": [{"item": "description", "severity": "low|med|high"}],
  "visible_text": "verbatim transcription of any signs, labels, drawing numbers or text visible — preserve Icelandic exactly",
  "suggested_tasks": [{"title": "task name", "priority": "low|medium|high", "rationale": "why this task"}],
  "confidence": 0.0-1.0
}

Report only what is visible. Be thorough but concise. If no safety risks or suggested tasks are apparent, return empty arrays."#;

/// Call OpenRouter vision API for image analysis
/// Falls back from local Ollama when unavailable
pub async fn call_openrouter_vision(
    image_base64: &str,
    api_key: &str,
    model: &str,
) -> Result<VisionResult, String> {
    println!("[OpenRouter] Initializing vision model: {}", model);

    if api_key.is_empty() {
        return Err("OpenRouter API key not configured".to_string());
    }

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;

    println!("[OpenRouter] Built HTTP client, sending vision request...");

    let system_prompt = VISION_SYSTEM_PROMPT;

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
        model: model.to_string(),
        messages,
        temperature: 0.3,
        max_tokens: 800,
    };

    println!("[OpenRouter] Sending vision request to OpenRouter API...");

    let response = with_openrouter_attribution(
        client
            .post(format!("{}/chat/completions", OPENROUTER_API_URL))
            .header("Authorization", format!("Bearer {}", api_key))
            .header("Content-Type", "application/json"),
    )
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

    parse_vision_json(&content)
}

/// Turn a vision model's reply into a `VisionResult`.
///
/// Shared by every backend so the parsing quirks — fenced JSON, bare JSON, missing
/// optional keys — are handled once rather than per provider.
pub fn parse_vision_json(content: &str) -> Result<VisionResult, String> {
    let json_str = if content.contains("```json") {
        content
            .split("```json")
            .nth(1)
            .and_then(|s| s.split("```").next())
            .unwrap_or(content)
    } else if content.contains("```") {
        content.split("```").nth(1).unwrap_or(content)
    } else {
        content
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

/// Analyse an image with Gemini directly.
///
/// Gemini is a first-class provider in this app, but ingest had no Gemini vision
/// path at all — a Gemini user got local CPU vision and nothing else, however
/// long it took.
pub async fn call_gemini_vision(
    image_base64: &str,
    api_key: &str,
    model: &str,
) -> Result<VisionResult, String> {
    if api_key.is_empty() {
        return Err("Gemini API key not configured".to_string());
    }
    println!("[Gemini] Vision request via {}", model);

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;

    let body = serde_json::json!({
        "system_instruction": { "parts": [{ "text": VISION_SYSTEM_PROMPT }] },
        "contents": [{
            "role": "user",
            "parts": [
                { "text": "Analyze this construction site image." },
                { "inline_data": { "mime_type": "image/jpeg", "data": image_base64 } }
            ]
        }],
        "generationConfig": { "temperature": 0.3, "maxOutputTokens": 900 }
    });

    let url = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent?key={}",
        model, api_key
    );
    let response = client
        .post(&url)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Gemini vision request failed: {}", e))?;

    if !response.status().is_success() {
        let status = response.status();
        let error_text = response.text().await.unwrap_or_else(|_| "Unknown error".to_string());
        return Err(format!("Gemini API error ({}): {}", status, error_text));
    }

    let json: serde_json::Value = response
        .json()
        .await
        .map_err(|e| format!("Failed to parse Gemini response: {}", e))?;

    let content = json["candidates"][0]["content"]["parts"][0]["text"]
        .as_str()
        .unwrap_or("")
        .to_string();
    if content.trim().is_empty() {
        return Err("Gemini returned an empty vision response".to_string());
    }

    parse_vision_json(&content)
}

/// One image part for a multi-image vision call, with the provenance label the
/// model sees (overview vs a region with source coordinates).
#[derive(Debug, Clone)]
pub struct VisionImagePart {
    pub base64: String,
    pub mime: String,
    /// Shown to the model immediately before the image — "Overview (whole
    /// source 4000×3000)" or "Region x=1333 y=1500 1334×1500 of 4000×3000".
    pub label: Option<String>,
}

/// The instruction for an adaptive (overview + regions) drawing analysis.
pub const ADAPTIVE_VISION_PROMPT: &str = "You are analysing one large construction drawing. You are given an OVERVIEW of the whole source, followed by HIGH-RESOLUTION REGIONS of the SAME drawing, each labelled with its coordinates in the original. Combine them into ONE source-level interpretation: use the overview for overall context and the regions for small annotation text, dimensions and callouts. Attribute a region-only finding to its region. Do NOT repeat an observation the overview and a region both show. Output JSON only.";

fn openrouter_content_parts(parts: &[VisionImagePart]) -> Vec<serde_json::Value> {
    let mut content: Vec<serde_json::Value> = Vec::new();
    for part in parts {
        if let Some(label) = &part.label {
            content.push(serde_json::json!({ "type": "text", "text": label }));
        }
        content.push(serde_json::json!({
            "type": "image_url",
            "image_url": { "url": format!("data:{};base64,{}", part.mime, part.base64) }
        }));
    }
    content
}

fn gemini_parts(parts: &[VisionImagePart]) -> Vec<serde_json::Value> {
    let mut out: Vec<serde_json::Value> = Vec::new();
    for part in parts {
        if let Some(label) = &part.label {
            out.push(serde_json::json!({ "text": label }));
        }
        out.push(serde_json::json!({
            "inline_data": { "mime_type": part.mime, "data": part.base64 }
        }));
    }
    out
}

/// Analyse SEVERAL images in ONE OpenRouter call — overview plus high-resolution
/// regions of the same drawing. The model sees all parts and returns one
/// source-level interpretation.
pub async fn call_openrouter_vision_multi(
    parts: &[VisionImagePart],
    user_prompt: &str,
    api_key: &str,
    model: &str,
) -> Result<VisionResult, String> {
    if api_key.is_empty() {
        return Err("OpenRouter API key not configured".to_string());
    }
    if parts.is_empty() {
        return Err("No image parts were supplied for analysis".to_string());
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .map_err(|e| e.to_string())?;

    let mut content = vec![serde_json::json!({ "type": "text", "text": user_prompt })];
    content.extend(openrouter_content_parts(parts));

    let messages = vec![
        serde_json::json!({ "role": "system", "content": VISION_SYSTEM_PROMPT }),
        serde_json::json!({ "role": "user", "content": content }),
    ];
    let request_body = OpenRouterRequest {
        model: model.to_string(),
        messages,
        temperature: 0.3,
        max_tokens: 1200,
    };
    let response = with_openrouter_attribution(
        client
            .post(format!("{}/chat/completions", OPENROUTER_API_URL))
            .header("Authorization", format!("Bearer {}", api_key))
            .header("Content-Type", "application/json"),
    )
    .json(&request_body)
    .send()
    .await
    .map_err(|e| format!("OpenRouter vision request failed: {}", e))?;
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
    let content = response_json
        .choices
        .get(0)
        .map(|c| c.message.content.clone())
        .ok_or("Empty response from OpenRouter")?;
    parse_vision_json(&content)
}

/// Analyse SEVERAL images in ONE Gemini call (overview + regions).
pub async fn call_gemini_vision_multi(
    parts: &[VisionImagePart],
    user_prompt: &str,
    api_key: &str,
    model: &str,
) -> Result<VisionResult, String> {
    if api_key.is_empty() {
        return Err("Gemini API key not configured".to_string());
    }
    if parts.is_empty() {
        return Err("No image parts were supplied for analysis".to_string());
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .map_err(|e| e.to_string())?;

    let mut gemini_content = vec![serde_json::json!({ "text": user_prompt })];
    gemini_content.extend(gemini_parts(parts));

    let body = serde_json::json!({
        "system_instruction": { "parts": [{ "text": VISION_SYSTEM_PROMPT }] },
        "contents": [{ "role": "user", "parts": gemini_content }],
        "generationConfig": { "temperature": 0.3, "maxOutputTokens": 1400 }
    });
    let url = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent?key={}",
        model, api_key
    );
    let response = client
        .post(&url)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Gemini vision request failed: {}", e))?;
    if !response.status().is_success() {
        let status = response.status();
        let error_text = response.text().await.unwrap_or_else(|_| "Unknown error".to_string());
        return Err(format!("Gemini API error ({}): {}", status, error_text));
    }
    let json: serde_json::Value = response
        .json()
        .await
        .map_err(|e| format!("Failed to parse Gemini response: {}", e))?;
    let content = json["candidates"][0]["content"]["parts"][0]["text"]
        .as_str()
        .unwrap_or("")
        .to_string();
    if content.trim().is_empty() {
        return Err("Gemini returned an empty vision response".to_string());
    }
    parse_vision_json(&content)
}

// NOTE: the env-var-only `is_configured()` / `get_api_key()` helpers were removed.
// They read OPENROUTER_API_KEY from the environment, while real keys live in
// SQLite (Settings), so callers silently got None and fell back to local models.
// Resolve credentials from `commands::settings_get()` instead — see
// `ingest_worker::resolve_cloud_vision`.

#[cfg(test)]
mod attribution_tests {
    use super::*;

    /// The documented pair is sent on every generation request, and the
    /// credential is preserved untouched rather than replaced by attribution.
    #[test]
    fn attribution_headers_are_the_documented_pair() {
        let request = with_openrouter_attribution(
            reqwest::Client::new()
                .post(format!("{}/chat/completions", OPENROUTER_API_URL))
                .header("Authorization", "Bearer test-key-not-real")
                .header("Content-Type", "application/json"),
        )
        .build()
        .expect("a request with static headers must build offline");

        assert_eq!(
            request.headers().get("HTTP-Referer").and_then(|v| v.to_str().ok()),
            Some(OPENROUTER_APP_URL)
        );
        assert_eq!(
            request.headers().get("X-OpenRouter-Title").and_then(|v| v.to_str().ok()),
            Some(OPENROUTER_APP_NAME)
        );
        assert_eq!(
            request.headers().get("X-Title").and_then(|v| v.to_str().ok()),
            Some(OPENROUTER_APP_NAME)
        );
        assert_eq!(
            request.headers().get("Authorization").and_then(|v| v.to_str().ok()),
            Some("Bearer test-key-not-real"),
            "attribution must never displace authorization"
        );
    }
}

