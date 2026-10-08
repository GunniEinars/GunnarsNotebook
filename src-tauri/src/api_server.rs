/**
 * api_server.rs — Lightweight local HTTP API server.
 *
 * Runs on localhost:9001 so local tools can use Gunnars Notebook as their
 * backend. The chat surface is Atlas (via /v1/notebook/chat/completions);
 * there is no generic OpenAI-compatible chat route.
 *
 * Endpoints:
 *   POST /v1/notebook/chat/completions — Notebook assistant with CRUD
 *   POST /v1/notebook/analyze          — Catch-Up analysis (extract tasks/events/notes)
 *   GET  /v1/models                    — Returns dummy model list (required by OpenAI clients)
 *   GET  /health                       — Health check
 *
 * The chat handler runs the turn through the renderer (falling back to the
 * local backend), executes action blocks through the one tool executor, and
 * returns the conversational text.
 */
use axum::{
    extract::{Json, Path},
    http::{Method, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Router,
};
use tower_http::cors::{AllowOrigin, CorsLayer};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::sync::Mutex;
use uuid::Uuid;

// ── OpenAI-compatible request/response types ─────────────────────────────────

#[derive(Debug, Deserialize)]
pub struct ChatCompletionRequest {
    pub messages: Vec<serde_json::Value>,
    pub model: Option<String>,
    #[serde(default)]
    #[allow(dead_code)]
    pub stream: bool,
    /// Stage 4 cross-project remediation — an OPTIONAL, caller-supplied trusted
    /// claim scope (e.g. `{ "projectId": "…", "targetId": "…", "targetKind": "rfi" }`).
    ///
    /// It is application-owned input from the caller, never derived here from the
    /// user's text or from a tool argument: the endpoint has no active project of
    /// its own, so when this is absent the claim verifier has no trusted scope and
    /// fails closed for a target-scoped claim. The Telegram client does not send
    /// it; an API client (or the acceptance harness) that knows the turn's project
    /// can. It never reaches a tool call — it is only the CLAIM-side identity.
    #[serde(default)]
    pub claim_scope: Option<serde_json::Value>,
}

#[derive(Debug, Serialize)]
pub struct ChatCompletionResponse {
    pub id: String,
    pub object: String,
    pub created: i64,
    pub model: String,
    pub choices: Vec<Choice>,
    pub usage: Usage,
}

#[derive(Debug, Serialize)]
pub struct Choice {
    pub index: u32,
    pub message: ResponseMessage,
    pub finish_reason: String,
}

#[derive(Debug, Serialize)]
pub struct ResponseMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Serialize)]
pub struct Usage {
    pub prompt_tokens: u32,
    pub completion_tokens: u32,
    pub total_tokens: u32,
}

// ── Catch-Up Analysis Types ──────────────────────────────────────────────────

#[derive(Debug, Deserialize)]
pub struct AnalyzeRequest {
    /// Text content to analyze (optional if image is provided)
    pub text: Option<String>,
    /// Base64-encoded image (optional if text is provided)
    pub image_base64: Option<String>,
    /// Optional project ID to associate created items with
    pub project_id: Option<String>,
    /// Optional model override (defaults to vision model if image provided)
    pub model: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct AnalyzeResponse {
    pub success: bool,
    pub summary: String,
    pub items_created: Vec<serde_json::Value>,
    pub errors: Vec<String>,
}

// ── Local direct-integration types ───────────────────────────────────────────

#[derive(Debug, Deserialize)]
pub struct DirectTaskRequest {
    /// Project UUID or project name (resolved automatically)
    pub project_id: String,
    pub title: String,
    #[serde(default)]
    pub description: String,
    /// "high" | "medium" | "low"  (default: "medium")
    #[serde(default)]
    pub priority: String,
    /// YYYY-MM-DD
    #[serde(default)]
    pub due_date: String,
    /// "todo" | "in_progress" | "done"  (default: "todo")
    #[serde(default)]
    pub status: String,
}

#[derive(Debug, Deserialize)]
pub struct DirectNoteRequest {
    #[serde(default)]
    pub project_id: String,
    pub title: String,
    #[serde(default)]
    pub content: String,
}

#[derive(Debug, Deserialize)]
pub struct DrawingItem {
    #[serde(default)]
    pub drawing_no: String,
    #[serde(default)]
    pub rev: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub discipline: String,
}

#[derive(Debug, Deserialize)]
pub struct TransmittalRequest {
    /// Project UUID or project name
    pub project_id: String,
    pub title: String,
    /// Ref number e.g. "TRN-001" — auto-generated if omitted
    #[serde(default)]
    pub ref_no: String,
    #[serde(default)]
    pub revision: String,
    /// "drawings" | "specification" | "report" | "cost_proposal" | "boq" | "rfi_response" | "contract" | "other"
    #[serde(default)]
    pub transmittal_type: String,
    pub sent_to: String,
    /// YYYY-MM-DD (defaults to today)
    #[serde(default)]
    pub sent_date: String,
    #[serde(default)]
    pub description: String,
    /// "draft" | "sent" (default: "sent")
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub drawings: Vec<DrawingItem>,
    #[serde(default)]
    pub linked_rfi_id: String,
}

#[derive(Debug, Deserialize)]
pub struct EmailRegisterRequest {
    /// Project UUID or project name
    pub project_id: String,
    pub subject: String,
    pub sender_name: String,
    #[serde(default)]
    pub sender_email: String,
    #[serde(default)]
    pub sender_company: String,
    /// Full email body — used as note content
    #[serde(default)]
    pub body: String,
    /// "urgent" | "action_required" | "routine"  (default: "routine")
    #[serde(default)]
    pub urgency: String,
}

#[derive(Debug, Serialize)]
pub struct DirectCreateResponse {
    pub success: bool,
    pub id: String,
    pub message: String,
}

#[derive(Debug, Serialize)]
pub struct TransmittalCreateResponse {
    pub success: bool,
    pub id: String,
    pub ref_no: String,
    pub message: String,
}

// ── System prompts ───────────────────────────────────────────────────────────

// =============================================================================
// API ENDPOINT DOCUMENTATION
// =============================================================================
//
// The API server exposes two main endpoints with DIFFERENT prompts:
//
// 1. POST /v1/notebook/chat/completions  →  NOTEBOOK_SYSTEM_PROMPT
//    Purpose: Notebook assistant (used by Telegram, App chat, other integrations)
//    Behavior: Full CRUD capabilities with action blocks
//    Identity: Atlas — compiled in from src/renderer/directives/atlas_identity.md
//    Use case: Task/calendar/note management via chat
//
// 2. POST /v1/notebook/analyze  →  CATCHUP_SYSTEM_PROMPT
//    Purpose: Catch-Up analysis (extract tasks/events/notes from content)
//    Behavior: Content analysis and extraction
//    Use case: Photo/document analysis, meeting capture
//
// =============================================================================

/// Notebook Assistant - compact prompt for fast CPU inference via Telegram/API.
///
/// This endpoint answers Gunnar on Telegram, so it is Atlas speaking. It used to
/// declare its own separate identity here, which nobody maintained and which
/// contradicted the app. The identity is now compiled in from the same file the
/// frontend loads, and include_str! makes the Rust build depend on it, so the two
/// cannot drift apart. Only transport-specific rules live below.
const NOTEBOOK_SYSTEM_PROMPT: &str = concat!(
    include_str!("../../src/renderer/directives/atlas_identity.md"),
    "\n\n",
    r#"Today: {{TODAY}} {{CURRENT_TIME}}.

Output action blocks FIRST, then one confirmation sentence. Respond in the user's language.

Action formats:
```action
{"tool": "create_task", "args": {"title": "...", "priority": "high|medium|low", "status": "todo|review|in-progress|done", "dueDate": "YYYY-MM-DD", "projectId": "NAME_OR_UUID"}}
```
```action
{"tool": "create_event", "args": {"title": "...", "startDate": "YYYY-MM-DD", "startTime": "HH:MM", "endDate": "YYYY-MM-DD", "endTime": "HH:MM", "projectId": "NAME_OR_UUID"}}
```
```action
{"tool": "create_note", "args": {"title": "...", "content": "...", "projectId": "NAME_OR_UUID"}}
```
```action
{"tool": "create_project", "args": {"name": "...", "type": "construction|software|general|research|design"}}
```

Rules:
- projectId: use the project NAME from the list below — the system resolves it to UUID automatically
- ONLY create_project if user explicitly asks to create a NEW project
- Times: convert to 24h HH:MM (4pm=16:00, 9am=09:00). Default event duration: 1 hour. Default time if unspecified: 09:00
- Dates: use YYYY-MM-DD. tomorrow={{TODAY}}+1, next week={{TODAY}}+7
- LANGUAGE: Reply in English ONLY, UNLESS the user writes in Icelandic. NEVER use German, Spanish, French or any other language. Icelandic names like Odinn, Gunnar, Prufa do NOT mean the user wants Icelandic — only reply in Icelandic if the user writes full Icelandic sentences."#
);

/// Catch-Up Analysis - Extracts tasks, events, and notes from photos/text
const CATCHUP_SYSTEM_PROMPT: &str = r#"You are an intelligent content analyzer for Gunnar's notebook system. Your job is to analyze text or images and extract actionable items: tasks, events, and notes.

When analyzing content, identify:

1. **TASKS** - Action items, to-dos, deadlines, follow-ups
   - Include priority (high/medium/low) based on urgency
   - Include due date if mentioned (use YYYY-MM-DD format)
   - Use "create_task" tool

2. **EVENTS** - Meetings, appointments, scheduled activities
   - Extract date and time if present (use YYYY-MM-DD format)
   - Include location if mentioned
   - Use "create_event" tool

3. **NOTES** - Important information, ideas, observations
   - Create concise summary as title
   - Store full context in content
   - Use "create_note" tool

Available tools:
```action
{"tool": "create_task", "args": {"title": "...", "priority": "high|medium|low", "status": "todo", "dueDate": "YYYY-MM-DD", "projectId": "..."}}
```

```action
{"tool": "create_event", "args": {"title": "...", "startDate": "YYYY-MM-DD", "startTime": "HH:MM"}}
```

```action
{"tool": "create_note", "args": {"title": "...", "content": "..."}}
```

DATE PARSING RULES (CRITICAL):
- "tomorrow" = {{TODAY}} + 1 day in YYYY-MM-DD format
- "next week" = {{TODAY}} + 7 days in YYYY-MM-DD format
- "today" = {{TODAY}} in YYYY-MM-DD format
- Specific dates like "March 5" = YYYY-MM-DD using current year
- Always use ISO format (YYYY-MM-DD) for all dates

Rules:
- Extract ALL actionable items from the content
- Be proactive — if something looks like a task, create it
- Use today's date ({{TODAY}}) for relative references like "tomorrow" or "next week"
- After creating items, summarize what you found in 1-2 sentences
- Never say "I don't have access" — you DO have access to create items
- Output action blocks first, then the summary sentence

IMPORTANT - LANGUAGE (CRITICAL):
- Detect the language of the input content
- RESPOND in the SAME LANGUAGE as the input
- If content is Icelandic, create tasks/events/notes with Icelandic titles
- If content is English, use English
- Task titles, event titles, note content must match the input language"#;

// ── Handlers ─────────────────────────────────────────────────────────────────

async fn health() -> impl IntoResponse {
    use crate::health_monitor::get_health;
    use crate::ollama_client::check_health;
    use crate::database::health_check;
    
    println!("[ApiServer] GET /health");
    
    let health = get_health();
    let ollama_status = check_health().await.unwrap_or(
        crate::ollama_client::OllamaHealthStatus { healthy: false, models: vec![] }
    );
    let db_status = health_check();
    
    let body = serde_json::json!({
        "status": "ok",
        "ollama": {
            "healthy": ollama_status.healthy,
            "models": ollama_status.models.len()
        },
        "database": {
            "healthy": db_status
        },
        "uptime_seconds": health.uptime_seconds,
        "requests_total": health.requests_total,
        "timestamp": chrono::Utc::now().timestamp()
    });
    
    (StatusCode::OK, Json(body))
}

async fn list_models() -> impl IntoResponse {
    let body = serde_json::json!({
        "object": "list",
        "data": [{
            "id": "gunnars-notebook",
            "object": "model",
            "created": 1700000000,
            "owned_by": "local"
        }]
    });
    (StatusCode::OK, Json(body))
}

/// Notebook handler — full notebook assistant with action blocks and CRUD
async fn handle_notebook_chat_completions(
    body: axum::body::Bytes,
) -> Result<impl IntoResponse, (StatusCode, String)> {
    // Decode as UTF-8, replacing any invalid byte sequences with U+FFFD.
    // Clients like PowerShell 5.1 on Icelandic Windows can send Windows-1252
    // encoded bodies despite claiming application/json, corrupting non-ASCII chars
    // (em dash 0x97, Icelandic vowels). from_utf8_lossy makes parsing resilient.
    let body_str = String::from_utf8_lossy(&body).into_owned();
    let req: ChatCompletionRequest = serde_json::from_str(&body_str)
        .map_err(|e| (StatusCode::BAD_REQUEST, format!("Failed to parse request body as JSON: {}", e)))?;

    println!("[ApiServer] POST /v1/notebook/chat/completions - model: {:?}", req.model);

    if req.messages.is_empty() {
        return Err((StatusCode::BAD_REQUEST, "No messages provided".to_string()));
    }

    // Build messages for Ollama: prepend notebook system prompt
    let now = chrono::Local::now();
    let today = now.format("%A, %d %B %Y").to_string();
    let current_time = now.format("%H:%M").to_string();
    let mut system_content = NOTEBOOK_SYSTEM_PROMPT
        .replace("{{TODAY}}", &today)
        .replace("{{CURRENT_TIME}}", &current_time);

    // Inject language preference - replace the hardcoded language rule
    // `configured_language` is kept for the Stage-4 fail-closed composition:
    // when claim verification is unavailable the reply is rebuilt from
    // application truth, and it must be written in the user's language.
    let mut configured_language = "auto".to_string();
    let notebook_settings_result = tokio::task::spawn_blocking(|| {
        crate::commands::settings_get()
    }).await;

    if let Ok(Ok(settings)) = notebook_settings_result {
        configured_language = settings.language.clone();
        if settings.language != "auto" {
            let language_rule = if settings.language == "is" {
                "LANGUAGE: Reply in Icelandic ONLY. Do NOT use English, German, Spanish, French or any other language. Icelandic names like Odinn, Gunnar, Prufa do NOT mean the user wants Icelandic — only reply in Icelandic if the user writes full Icelandic sentences."
            } else {
                "LANGUAGE: Reply in English ONLY. Do NOT use Icelandic, German, Spanish, French or any other language."
            };
            system_content = system_content.replace(
                "LANGUAGE: Reply in English ONLY, UNLESS the user writes in Icelandic. NEVER use German, Spanish, French or any other language. Icelandic names like Odinn, Gunnar, Prufa do NOT mean the user wants Icelandic — only reply in Icelandic if the user writes full Icelandic sentences.",
                language_rule,
            );
        }
    }

    // Inject available projects so the model uses correct UUIDs instead of guessing
    if let Ok(projects) = crate::commands::project_list() {
        if !projects.is_empty() {
            let project_lines: Vec<String> = projects
                .iter()
                .map(|p| format!("  - \"{}\" → projectId: \"{}\"", p.name, p.id))
                .collect();
            system_content.push_str(&format!(
                "\n\nAVAILABLE PROJECTS (use these exact UUIDs for projectId):\n{}",
                project_lines.join("\n")
            ));
        }
    }

    let mut ollama_messages: Vec<serde_json::Value> =
        vec![serde_json::json!({ "role": "system", "content": system_content })];

    // Append the incoming messages (skip any system messages from the client)
    for msg in &req.messages {
        let role = msg.get("role").and_then(|r| r.as_str()).unwrap_or("user");
        if role != "system" {
            ollama_messages.push(msg.clone());
        }
    }

    // Resolve model — always local Ollama foreground model for the Telegram/notebook endpoint.
    // This endpoint is used by the Telegram bot and local integrations; cloud provider
    // settings should NOT affect it (they are for the main app chat only).
    let model = req
        .model
        .filter(|m| !m.is_empty() && m != "gunnars-notebook")
        .unwrap_or_else(|| crate::constants::default_foreground_model());

    // Always use local Ollama — Telegram is a local bot; cloud routing would make it
    // depend on external API availability and ignore the user's local model preference.
    // Acquire semaphore to serialize Rust-side Ollama calls and prevent contention
    // with other Telegram messages or CatchUp requests hitting the same model slot.
    let _permit = get_ollama_semaphore()
        .acquire()
        .await
        .map_err(|e| (StatusCode::SERVICE_UNAVAILABLE, format!("Queue error: {}", e)))?;

    let router = crate::inference_backend::get_backend_router();
    let backend = router.get_backend(crate::constants::AI_BACKEND);
    let raw_response = backend.chat_completion(
        ollama_messages.clone(),
        &model,
        Some(2000),
        Some(0.7),
    ).await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Ollama error: {}", e),
            )
        })?;

    // Parse and execute any action blocks (notebook only)
    // TWO-STEP EXECUTION: Execute first action, then ask AI what to do with result
    let action_blocks = crate::commands::parse_action_blocks_rust(&raw_response);
    println!(
        "[ApiServer] Found {} action blocks in response",
        action_blocks.len()
    );
    println!("[ApiServer] Raw LLM response (first 200 chars): {}", crate::text::truncate_chars(&raw_response, 200));

    let mut action_results: Vec<serde_json::Value> = vec![];
    let mut action_errors: Vec<String> = vec![];
    // Stage 4 — every tool that ran, with its bounded structured claim evidence:
    // whether it applied, the canonical target identity and operation effect the
    // renderer attached, and its outcome code. This is what the claim verifier
    // matches a target-scoped claim against; it is read from the SAME
    // `metadata.claimEvidence` / `metadata.outcome` the executor sets, never
    // derived from the model's prose.
    let mut executed_actions: Vec<crate::renderer_bridge::ClaimActionEvidence> = vec![];
    let mut followup_depth: u32 = 0;
    const MAX_FOLLOWUP_DEPTH: u32 = 5;

    // The user's own message — the verifier needs it to classify the turn
    // (write vs read) and to choose register vs document correction wording.
    let user_message: String = req
        .messages
        .iter()
        .rev()
        .find(|m| m.get("role").and_then(|r| r.as_str()) == Some("user"))
        .and_then(|m| m.get("content"))
        .and_then(|c| c.as_str())
        .unwrap_or("")
        .to_string();

    // Execute action blocks one by one, feeding results back to AI if multiple
    for (i, block) in action_blocks.iter().enumerate() {
        let tool_name = block
            .get("tool")
            .or(block.get("name"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let args = block.get("args").cloned().unwrap_or(serde_json::json!({}));
        println!(
            "[ApiServer] Executing action {} of {}: {} with args: {:?}",
            i + 1,
            action_blocks.len(),
            tool_name,
            args
        );

        // ONE executor. This used to call execute_crud_action, a second
        // implementation that trusted args.id, knew none of the nine
        // registers, and had no wasApplied — so a refusal could be narrated
        // as a success. See renderer_bridge for the full account.
        //
        // FINAL_READINESS_AUDIT.md F-1b: this used to fill a missing
        // `projectId` with `get_or_create_default_project()` — the
        // alphabetically-first project — BEFORE the renderer ever saw the
        // call, so a no-project create or one naming a project only via
        // `_projectName` silently landed in whatever project sorted first.
        // There is no trusted explicit project on this request (unlike
        // Catch-Up's `AnalyzeRequest.project_id`), so there is nothing
        // legitimate to inject — `args` reach the executor exactly as the
        // model produced them, and `resolveTargetProject` refuses cleanly
        // when nothing resolves.
        match crate::renderer_bridge::execute_via_renderer(tool_name, args, "telegram").await {
            Ok(result) => {
                // A refused write is NOT a success. The renderer marks one with
                // metadata.notApplied, the same flag wasApplied() reads in-app,
                // so the follow-up prose cannot claim a change that never
                // happened — which is the bug this endpoint had from birth.
                let not_applied = result
                    .get("metadata")
                    .and_then(|m| m.get("notApplied"))
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                if not_applied {
                    let reason = result
                        .get("content")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Nothing was changed.")
                        .to_string();
                    println!("[ApiServer] Action '{}' was REFUSED: {}", tool_name, reason);
                    action_errors.push(format!("{}: {}", tool_name, reason));
                    executed_actions.push(crate::renderer_bridge::claim_action_evidence(
                        tool_name,
                        false,
                        Some(&result),
                    ));
                    continue;
                }
                println!("[ApiServer] Action '{}' succeeded: {:?}", tool_name, result);
                action_results.push(serde_json::json!({
                    "action_index": i,
                    "tool": tool_name,
                    "result": result.clone()
                }));
                executed_actions.push(crate::renderer_bridge::claim_action_evidence(
                    tool_name,
                    true,
                    Some(&result),
                ));

                // No data-changed emit here any more: toolExecutor calls
                // emitDataChanged() itself, with the right entity type and the
                // real row id. This hand-rolled version guessed the type from
                // the tool name, fell back to "all", and always reported
                // action "created" even for an update or a delete.

                // If there are more actions, ask AI what to do with this result
                if i + 1 < action_blocks.len() {
                    followup_depth += 1;
                    if followup_depth > MAX_FOLLOWUP_DEPTH {
                        eprintln!("[ApiServer] Max follow-up depth ({}) reached, stopping action loop", MAX_FOLLOWUP_DEPTH);
                        break;
                    }
                    println!(
                        "[ApiServer] Asking AI what to do with result of action {}...",
                        i + 1
                    );

                    // Build a follow-up prompt asking the AI to generate the next action
                    let follow_up_prompt = format!(
                        "The previous action ({} of {}) returned: {}. 
                        You need to execute the remaining action(s). 
                        Use the ID from this result if you need to link to what was just created.
                        Output ONLY the action block(s) for the remaining action(s), no conversational text.",
                        i + 1,
                        action_blocks.len(),
                        serde_json::to_string(&action_results.last().unwrap()).unwrap()
                    );

                    let follow_up_messages = vec![
                        serde_json::json!({ "role": "system", "content": system_content }),
                        serde_json::json!({ "role": "user", "content": follow_up_prompt }),
                    ];

                    let follow_up_response =
                        call_ai_chat(&follow_up_messages, &model, true)
                            .await
                            .map_err(|e| {
                                (
                                    StatusCode::INTERNAL_SERVER_ERROR,
                                    format!("Ollama error: {}", e),
                                )
                            })?;

                    // Parse and execute any new action blocks from follow-up
                    let follow_up_blocks =
                        crate::commands::parse_action_blocks_rust(&follow_up_response);
                    println!(
                        "[ApiServer] Found {} follow-up action blocks",
                        follow_up_blocks.len()
                    );

                    for follow_up_block in follow_up_blocks {
                        let follow_up_tool = follow_up_block
                            .get("tool")
                            .or(follow_up_block.get("name"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("");
                        let follow_up_args = follow_up_block
                            .get("args")
                            .cloned()
                            .unwrap_or(serde_json::json!({}));
                        println!(
                            "[ApiServer] Executing follow-up action: {} with args: {:?}",
                            follow_up_tool, follow_up_args
                        );

                        // Same one executor as the first pass. A follow-up
                        // action is still a write, and it had exactly the same
                        // problem: no target resolution, no notApplied.
                        match crate::renderer_bridge::execute_via_renderer(
                            follow_up_tool,
                            follow_up_args,
                            "telegram",
                        )
                        .await
                        {
                            Ok(follow_up_result) => {
                                let refused = follow_up_result
                                    .get("metadata")
                                    .and_then(|m| m.get("notApplied"))
                                    .and_then(|v| v.as_bool())
                                    .unwrap_or(false);
                                if refused {
                                    let reason = follow_up_result
                                        .get("content")
                                        .and_then(|v| v.as_str())
                                        .unwrap_or("Nothing was changed.")
                                        .to_string();
                                    eprintln!(
                                        "[ApiServer] Follow-up '{}' was REFUSED: {}",
                                        follow_up_tool, reason
                                    );
                                    action_errors.push(format!("{}: {}", follow_up_tool, reason));
                                    executed_actions.push(
                                        crate::renderer_bridge::claim_action_evidence(
                                            follow_up_tool,
                                            false,
                                            Some(&follow_up_result),
                                        ),
                                    );
                                    break;
                                }
                                println!(
                                    "[ApiServer] Follow-up action '{}' succeeded: {:?}",
                                    follow_up_tool, follow_up_result
                                );
                                action_results.push(serde_json::json!({
                                    "action_index": action_blocks.len() + action_results.len(),
                                    "tool": follow_up_tool,
                                    "result": follow_up_result.clone()
                                }));
                                executed_actions.push(
                                    crate::renderer_bridge::claim_action_evidence(
                                        follow_up_tool,
                                        true,
                                        Some(&follow_up_result),
                                    ),
                                );

                                // Emit event to frontend for follow-up actions too
                                if let Some(app) = get_app_handle() {
                                    // Determine the data type based on the tool name
                                    let data_type = match &follow_up_tool[..] {
                                        "create_project" | "update_project" | "delete_project" => {
                                            "project"
                                        }
                                        "create_note" | "update_note" | "delete_note" => "note",
                                        "create_task" | "update_task" | "delete_task" => "task",
                                        "create_event" | "update_event" | "delete_event" => "event",
                                        "create_knowledgebase" | "link_knowledgebase" => {
                                            "knowledgebase"
                                        }
                                        _ => "all",
                                    };
                                    let _ = app.emit(
                                        "gunnars:data-changed",
                                        serde_json::json!({
                                            "type": data_type,
                                            "action": "created",
                                            "tool": follow_up_tool,
                                            "result": follow_up_result
                                        }),
                                    );
                                    println!(
                                        "[ApiServer] Emitted data-changed event for follow-up {}",
                                        follow_up_tool
                                    );
            }
            }
                            Err(e) => {
                                eprintln!(
                                    "[ApiServer] Follow-up CRUD action '{}' failed: {}",
                                    follow_up_tool, e
                                );
                                executed_actions.push(
                                    crate::renderer_bridge::claim_action_evidence(
                                        follow_up_tool,
                                        false,
                                        None,
                                    ),
                                );
    }
}
    }
                    // Continue to next original action block (don't break)
                }
            }
            Err(e) => {
                eprintln!("[ApiServer] CRUD action '{}' failed: {}", tool_name, e);
                action_errors.push(format!("{}: {}", tool_name, e));
                executed_actions.push(crate::renderer_bridge::claim_action_evidence(
                    tool_name,
                    false,
                    None,
                ));
            }
        }
    }

    // The MODEL-authored reply — action and think blocks removed. It is kept
    // separate from the composed message because the claim verifier must scan
    // ONLY the model's own prose. The app-authored notices below (refusals,
    // created-lines) are evidence, not claims, and travel as `trustedText`.
    let model_text = strip_think_blocks(&strip_action_blocks(&raw_response));
    let mut clean_reply = model_text.clone();
    let mut trusted_parts: Vec<String> = vec![];

    // If any actions failed, append explicit error notice so user is not misled
    if !action_errors.is_empty() {
        let error_notice = format!(
            "\n\n⚠️ Some actions failed:\n{}",
            action_errors.iter().map(|e| format!("• {}", e)).collect::<Vec<_>>().join("\n")
        );
        trusted_parts.push(error_notice.clone());
        clean_reply.push_str(&error_notice);
    }

    // When actions CREATED records, make the reply name them — even if the model already
    // added a sentence (its sentence is often vague, e.g. "I've completed your request",
    // which is useless out-of-office on Telegram). This guarantees the user sees WHAT was
    // captured. Dedupe: skip a line whose title the model already mentioned.
    if !action_results.is_empty() {
        let created: Vec<(&str, String)> = action_results
            .iter()
            .filter_map(|r| {
                let tool = r.get("tool")?.as_str()?;
                let result = r.get("result")?;
                let label = match tool {
                    "create_task" => "Task",
                    "create_event" => "Event",
                    "create_note" => "Note",
                    "create_project" => "Project",
                    _ => return None, // updates/deletes/etc. don't need a "created" line
                };
                let title = result
                    .get("title")
                    .and_then(|v| v.as_str())
                    .or_else(|| result.get("name").and_then(|v| v.as_str()))
                    .unwrap_or("")
                    .to_string();
                Some((label, title))
            })
            .collect();

        let lines: Vec<String> = created
            .iter()
            .filter(|(_, title)| title.is_empty() || !clean_reply.contains(title.as_str()))
            .map(|(label, title)| {
                if title.is_empty() {
                    format!("✅ {} created", label)
                } else {
                    format!("✅ {} created: \"{}\"", label, title)
                }
            })
            .collect();

        let created_block = lines.join("\n");
        if clean_reply.trim().is_empty() {
            clean_reply = created_block.clone();
        } else if !lines.is_empty() {
            clean_reply = format!("{}\n\n{}", clean_reply.trim(), created_block);
        }
        if !lines.is_empty() {
            trusted_parts.push(created_block);
        }
    }

    // ── Stage 4 — the ONE claim verifier on the Telegram/Notebook surface ────
    //
    // v3.79.15 recorded this as a KNOWN gap: the chat TURN runs on the local
    // backend directly (unchanged — no renderer dependency for generation, no
    // cloud-routing surprise), and a reply that says "I updated the task." with
    // no action block reached the PM unchecked. It does not any more: the reply
    // is judged by the SAME `atlasRuntime/claimVerification` the in-app chat
    // uses, called through the renderer bridge with the execution facts Rust
    // already holds. The verifier may ACCEPT, CORRECT and APPEND — it never
    // executes, retries or authorises.
    //
    // FAIL CLOSED. If the verifier cannot establish a trustworthy result — the
    // bridge timed out, the renderer was unavailable, or it answered without a
    // definitive verdict — the raw model prose is NOT delivered as
    // authoritative text and is NOT appended to. An unverified execution claim
    // must never become a "verified" one merely because the check failed. The
    // reply is rebuilt from application truth alone (verified applied-write
    // counts and the app-authored refusal/creation notices). This is the ONE
    // application-owned fallback composition point; the renderer composes no
    // user-facing text.
    match crate::renderer_bridge::verify_execution_claim(
        &model_text,
        &trusted_parts.join("\n\n"),
        &user_message,
        "telegram",
        // Stage 4 cross-project remediation — the caller-supplied trusted claim
        // scope, transported verbatim. `None` when the caller named none (the
        // Telegram client), which the verifier treats as fail-closed for a
        // target-scoped claim.
        req.claim_scope.clone(),
        executed_actions,
    )
    .await
    {
        crate::renderer_bridge::ClaimVerification::Verified { correction } => {
            if !correction.trim().is_empty() {
                clean_reply.push_str(&correction);
            }
        }
        crate::renderer_bridge::ClaimVerification::Unavailable { reason } => {
            eprintln!(
                "[ApiServer] Claim verification unavailable — failing closed: {}",
                reason
            );
            let mut verified_changes = 0usize;
            let mut partial_failures = 0usize;
            for result in &action_results {
                let (applied, failed) = count_action_truth(&result["result"]);
                verified_changes += applied;
                partial_failures += failed;
            }
            let refused_or_failed = action_errors.len() + partial_failures;
            clean_reply = claim_verification_unavailable_reply(
                reply_is_icelandic(&configured_language, &user_message),
                verified_changes,
                refused_or_failed,
                &trusted_parts,
            );
        }
    }

    // Build OpenAI-compatible response
    let response = ChatCompletionResponse {
        id: format!("chatcmpl-{}", Uuid::new_v4()),
        object: "chat.completion".to_string(),
        created: Utc::now().timestamp(),
        model: model,
        choices: vec![Choice {
            index: 0,
            message: ResponseMessage {
                role: "assistant".to_string(),
                content: clean_reply,
            },
            finish_reason: "stop".to_string(),
        }],
        usage: Usage {
            prompt_tokens: 0,
            completion_tokens: 0,
            total_tokens: 0,
        },
    };

    Ok((StatusCode::OK, Json(response)))
}

/// Application-verified changes from ONE tool result, for the fail-closed
/// fallback. Reads the structured `metadata.outcome` the renderer attaches —
/// never prose, never a second claim parser. A write `success` counts one
/// applied change; a read `success` (`NO_WRITE_REQUEST`) counts none; a
/// `partial` batch counts its own `appliedCount` and the `workflowApply`
/// failures that travelled beside it.
fn count_action_truth(result: &serde_json::Value) -> (usize, usize) {
    let metadata = &result["metadata"];
    let outcome = &metadata["outcome"];
    match outcome["status"].as_str().unwrap_or("") {
        "success" => {
            if outcome["code"].as_str() == Some("NO_WRITE_REQUEST") {
                (0, 0)
            } else {
                (1, 0)
            }
        }
        "partial" => {
            let applied = outcome["actualEffects"]["appliedCount"]
                .as_u64()
                .unwrap_or(0) as usize;
            let failed = metadata["workflowApply"]["results"]
                .as_array()
                .map(|rows| {
                    rows.iter()
                        .filter(|r| r["status"].as_str() == Some("failed"))
                        .count()
                })
                .unwrap_or(0);
            (applied, failed)
        }
        _ => (0, 0),
    }
}

/// Which language the user is writing in, for the app-authored fallback. The
/// configured setting wins; `"auto"` falls back to the user's own words —
/// Icelandic letters are a deterministic signal, never model prose.
fn reply_is_icelandic(configured_language: &str, user_message: &str) -> bool {
    if configured_language == "is" {
        return true;
    }
    if configured_language == "en" {
        return false;
    }
    let lower = user_message.to_lowercase();
    lower.contains('þ')
        || lower.contains('ð')
        || lower.contains('æ')
        || lower.contains('ö')
        || lower.contains('á')
        || lower.contains('í')
        || lower.contains('ó')
        || lower.contains('ú')
        || lower.contains('ý')
}

/// The application-authored reply when the ONE claim verifier is UNAVAILABLE.
///
/// It contains NO model-authored prose: with the verifier down there is no way
/// to tell an honest answer from a fabricated confirmation, so the raw text is
/// not delivered as authoritative output. Everything here is application truth
/// — how many changes the app verified, how many actions were refused/failed,
/// and the app-authored refusal/creation notices. It never claims a rollback:
/// a verified write is REPORTED, not denied.
fn claim_verification_unavailable_reply(
    icelandic: bool,
    verified_changes: usize,
    refused_or_failed: usize,
    trusted_parts: &[String],
) -> String {
    let mut out = if icelandic {
        "⚠️ **Athugið:** Ekki tókst að staðfesta fullyrðingar um framkvæmd í svarinu.".to_string()
    } else {
        "⚠️ **Note:** I couldn't verify the execution claims in that response.".to_string()
    };

    if verified_changes == 0 && refused_or_failed == 0 {
        out.push_str(if icelandic {
            "\n\nEngin breyting er staðfest."
        } else {
            "\n\nNo change is confirmed."
        });
    } else {
        if verified_changes > 0 {
            out.push_str(&if icelandic {
                format!(
                    "\n\nForritið staðfesti {} breytingu/breytingar sem tókust.",
                    verified_changes
                )
            } else {
                format!(
                    "\n\nThe application confirmed {} successful change(s).",
                    verified_changes
                )
            });
        }
        if refused_or_failed > 0 {
            out.push_str(&if icelandic {
                format!(
                    "\n\n{} aðgerð(ir) voru hafnaðar eða mistókust.",
                    refused_or_failed
                )
            } else {
                format!("\n\n{} action(s) were refused or failed.", refused_or_failed)
            });
        }
    }

    if !trusted_parts.is_empty() {
        out.push_str("\n\n");
        out.push_str(&trusted_parts.join("\n\n"));
    }
    out
}

/// Catch-Up Analysis handler — extracts tasks, events, notes from text/image
/// Which entity a tool creates, for counting.
///
/// The old Rust executor returned a payload carrying its own `"type"`. The
/// renderer returns a ToolResult, which does not — so the count has to come
/// from the tool name. Anything unrecognised counts as "other" rather than
/// silently landing in one of the three named buckets.
fn entity_type_for_tool(tool: &str) -> &str {
    match tool {
        t if t.ends_with("_task") || t == "create_tasks" || t == "update_tasks" => "task",
        t if t.ends_with("_event") => "event",
        t if t.ends_with("_note") => "note",
        t if t.ends_with("_project") => "project",
        t if t.ends_with("_rfi") => "rfi",
        t if t.ends_with("_risk") => "risk",
        _ => "other",
    }
}
async fn handle_catchup_analysis(
    Json(req): Json<AnalyzeRequest>,
) -> Result<impl IntoResponse, (StatusCode, Json<AnalyzeResponse>)> {
    println!("[ApiServer] POST /v1/notebook/analyze - text: {}, image: {}", 
        req.text.is_some(), req.image_base64.is_some());
    
    // Validate input
    if req.text.is_none() && req.image_base64.is_none() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(AnalyzeResponse {
                success: false,
                summary: "Either text or image_base64 must be provided".to_string(),
                items_created: vec![],
                errors: vec!["Missing input: provide text or image".to_string()],
            }),
        ));
    }

    // FINAL_READINESS_AUDIT.md F-1b: this used to fall back to
    // `get_or_create_default_project()` — the alphabetically-first project —
    // whenever the caller sent no `project_id`, which Telegram's Catch-Up
    // text/photo handlers never do. Every extracted item then silently landed
    // in that arbitrary project. `project_id` is now exactly what the caller
    // explicitly supplied (a genuine trusted value, e.g. a UI that already
    // knows which project it is working in) — `None` when it did not, which
    // the injection below and `resolveTargetProject` both treat as "refuse or
    // resolve by name", never "invent one".
    let project_id = req.project_id.clone();

    // Build messages for Ollama
    let today = chrono::Local::now().format("%A, %d %B %Y").to_string();
    let system_content = CATCHUP_SYSTEM_PROMPT.replace("{{TODAY}}", &today);

    let mut messages: Vec<serde_json::Value> =
        vec![serde_json::json!({ "role": "system", "content": system_content })];

    // Build user message — Ollama native format uses "images" array (raw base64),
    // NOT OpenAI multipart "image_url" format.
    let mut user_text = String::new();

    if let Some(text) = &req.text {
        user_text = format!(
            "Analyze this content and extract tasks, events, and notes:\n\n{}",
            text
        );
    }

    if req.image_base64.is_some() && req.text.is_none() {
        user_text = "Analyze this image and extract any tasks, events, and notes. Look for: meeting notes, whiteboards, handwritten lists, schedules, deadlines, action items.".to_string();
    } else if req.image_base64.is_some() {
        // Both text and image — prepend image analysis instruction
        user_text = format!("Analyze this image along with the following content and extract tasks, events, and notes:\n\n{}", user_text);
    }

    let mut user_msg = serde_json::json!({
        "role": "user",
        "content": user_text
    });

    // Add images in Ollama native format (raw base64, no data: prefix)
    // Resize to 1024px max for CPU-efficient vision inference
    if let Some(image_base64) = &req.image_base64 {
        let resized_b64 = match base64::Engine::decode(
            &base64::engine::general_purpose::STANDARD,
            image_base64,
        ) {
            Ok(raw) => {
                let resized = crate::telegram_bot::resize_image_bytes(&raw, 1024);
                base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &resized)
            }
            Err(_) => image_base64.clone(), // Fallback: use original if decode fails
        };
        user_msg
            .as_object_mut()
            .unwrap()
            .insert("images".to_string(), serde_json::json!([resized_b64]));
    }

    messages.push(user_msg);

    // Resolve model: vision model for images, foreground model for text analysis
    let model = req.model.filter(|m| !m.is_empty()).unwrap_or_else(|| {
        if req.image_base64.is_some() {
            "qwen3-vl:4b-instruct".to_string()
        } else {
            crate::constants::default_foreground_model()
        }
    });

    // Call Ollama
    // Acquire semaphore — serializes with notebook chat endpoint so they don't
    // both hammer Ollama simultaneously (e.g. rapid Telegram messages + CatchUp).
    let _permit = match get_ollama_semaphore().acquire().await {
        Ok(p) => p,
        Err(e) => {
            return Err((
                StatusCode::SERVICE_UNAVAILABLE,
                Json(AnalyzeResponse {
                    success: false,
                    summary: format!("Queue error: {}", e),
                    items_created: vec![],
                    errors: vec![format!("Queue error: {}", e)],
                }),
            ));
        }
    };

    let router = crate::inference_backend::get_backend_router();
    let backend = router.get_backend(crate::constants::AI_BACKEND);
    let raw_response = match backend.chat_completion(
        messages.clone(),
        &model,
        Some(2000),
        Some(0.7),
    ).await {
        Ok(text) => text,
        Err(e) => {
            return Err((
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AnalyzeResponse {
                    success: false,
                    summary: format!("AI analysis failed: {}", e),
                    items_created: vec![],
                    errors: vec![format!("Ollama error: {}", e)],
                }),
            ));
        }
    };

    // Parse and execute action blocks through the ONE trusted executor, then
    // account for each result HONESTLY.
    //
    // v3.79.23 checkpoint 2b-3A-sibling — OUTCOME ACCOUNTING. This handler used
    // to push EVERY completed (non-`notApplied`) result into `items_created`, so
    // a READ, an UPDATE, a DELETE or a LINK was narrated to Telegram as
    // "item(s) added to your notebook". A verified applied action is NOT
    // necessarily a CREATED record: only the `create_*` family mints new rows.
    // `execute_catchup_actions` (below) splits created / updated / deleted /
    // other / read / refused exactly as the background-job path does, and never
    // invents a created-row count.
    let action_blocks = crate::commands::parse_action_blocks_rust(&raw_response);

    let outcome = execute_catchup_actions(&action_blocks, |tool, args| {
        // Catch-Up writes go through the one executor too. This endpoint
        // creates tasks and events from a wall of pasted text, which is
        // precisely where a fabricated id or a silent no-op does most damage.
        //
        // FINAL_READINESS_AUDIT.md F-1b: this used to inject `project_id`
        // (itself `get_or_create_default_project()`'s alphabetically-first
        // fallback until the fix above) whenever the block's OWN `projectId`
        // was empty — even when the model had named a project by
        // `_projectName`. Since `resolveTargetProject` checks a present
        // `projectId` before it ever looks at `_projectName`, the injected
        // value silently overrode the model's own, correct reference. Only
        // fill in the CALLER's own explicit `project_id` (never a fabricated
        // one — there is none any more), and only when the block references
        // no project of its own by either id or name, so a named reference
        // always reaches `resolveTargetProject` untouched. Preserved verbatim
        // from the pre-accounting implementation.
        let mut args = args;
        if !args_reference_a_project(&args) {
            if let Some(pid) = project_id.as_ref() {
                if let Some(obj) = args.as_object_mut() {
                    obj.insert("projectId".into(), serde_json::json!(pid));
                }
            }
        }
        Box::pin(async move {
            crate::renderer_bridge::execute_via_renderer(&tool, args, "catchup").await
        })
    })
    .await;

    // Build the app-authored summary. It NEVER describes an update, a delete, a
    // link or a read as a creation, and it states refusals rather than hiding
    // them behind a bare "success".
    let summary = catchup_outcome_summary(&outcome);

    // Strip action blocks and <think> blocks for conversational reply
    let clean_reply = strip_think_blocks(&strip_action_blocks(&raw_response));
    let full_summary = if clean_reply.is_empty() {
        summary.clone()
    } else {
        format!("{}\n\n{}", summary, clean_reply)
    };

    let response = AnalyzeResponse {
        // Processing SUCCEEDED when nothing was refused or failed. A completed
        // READ is a success with zero records created; an all-refused or mixed
        // request is NOT a full success (the summary carries the split).
        success: outcome.errors.is_empty(),
        summary: full_summary,
        items_created: outcome.items_created,
        errors: outcome.errors,
    };

    Ok((StatusCode::OK, Json(response)))
}

// ── Catch-Up outcome accounting (v3.79.23 checkpoint 2b-3A-sibling) ───────────
//
// The sibling of `commands::settings::JobActionOutcome` (checkpoint 2b-3A). That
// module owns the SAME contract for the background-job path; this mirrors its
// rules for the API Catch-Up path because the two live in different modules and
// this checkpoint's approved production scope is `api_server.rs` only —
// `settings.rs` is deliberately untouched. KEEP THE TWO IN STEP: a verified
// applied action of ANY kind is ONE executed action, and ONLY a verified creator
// is a CREATED record.

/// What the Catch-Up request actually achieved, in honest terms.
///
/// A verified applied action is NOT necessarily a CREATED record. An applied
/// `update_*`, `delete_*` or link is one executed action and ZERO items created.
/// The two are tracked separately so the summary can never describe an update as
/// a creation.
#[derive(Debug, Default)]
struct CatchupActionOutcome {
    /// Verified NEW records. One descriptor per row the application PROVED it
    /// created; a batch creator with no proven count contributes NONE (its
    /// applied ACTION is still counted, but no row quantity is invented).
    items_created: Vec<serde_json::Value>,
    /// Every verified applied action, of every kind.
    actions_applied: usize,
    /// Applied actions that MODIFIED an existing row.
    updated: usize,
    /// Applied actions that REMOVED an existing row.
    deleted: usize,
    /// Other verified applied side effects (a link, a reminder, a message).
    other_applied: usize,
    /// Applied creators whose created-row count the structured result did not
    /// state (a batch tool). Counted as an action, never given an invented
    /// created quantity.
    creates_unquantified: usize,
    /// Every refusal/failure, in the boundary's own words.
    errors: Vec<String>,
}

/// One injected executor reply. Boxed so the production closure and each test's
/// closure share a single callable shape without naming `impl Future`.
type CatchupActionFuture = std::pin::Pin<
    Box<dyn std::future::Future<Output = Result<serde_json::Value, String>> + Send>,
>;

/// How ONE bridge reply should be counted for the Catch-Up report.
enum CatchupBridgeVerdict {
    /// The application established that a WRITE persisted.
    Applied { content: serde_json::Value },
    /// A read completed. It changed nothing, so it is neither an item created
    /// nor an error.
    ReadOnly,
    /// Refused or failed. Nothing was created.
    NotApplied { reason: String },
}

/// Classify ONE bridge reply using ONLY the structured fields the renderer
/// attaches — never prose. `metadata.outcome.code == "OK"` is the renderer's
/// precise "a write applied" signal (a read success is `NO_WRITE_REQUEST`), and
/// `metadata.claimEvidence.applied` corroborates it. A missing or malformed
/// outcome is deliberately NOT applied: an unverifiable result must never be
/// counted as created. `metadata.notApplied` wins over any contradictory inline
/// `claimEvidence.applied = true`.
fn catchup_bridge_verdict(tool_name: &str, reply: &serde_json::Value) -> CatchupBridgeVerdict {
    let content = reply
        .get("content")
        .cloned()
        .unwrap_or(serde_json::Value::Null);
    let metadata = reply.get("metadata");

    let not_applied = metadata
        .and_then(|m| m.get("notApplied"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let outcome_code = metadata
        .and_then(|m| m.get("outcome"))
        .and_then(|o| o.get("code"))
        .and_then(|v| v.as_str());
    let claim_applied = metadata
        .and_then(|m| m.get("claimEvidence"))
        .and_then(|c| c.get("applied"))
        .and_then(|v| v.as_bool());

    if !not_applied && outcome_code == Some("OK") && claim_applied == Some(true) {
        return CatchupBridgeVerdict::Applied { content };
    }
    if !not_applied && outcome_code == Some("NO_WRITE_REQUEST") {
        return CatchupBridgeVerdict::ReadOnly;
    }

    let text = content.as_str().unwrap_or("").trim().to_string();
    let reason = if text.is_empty() {
        format!("{} did not apply a change", tool_name)
    } else {
        text
    };
    CatchupBridgeVerdict::NotApplied { reason }
}

/// What a VERIFIED applied action actually did, read from the tool NAME alone.
///
/// The renderer's ToolResult carries no `type`, so the outcome must not infer one
/// from prose. The tool name is the one structural fact available, and it is
/// sufficient: only the `create_*` family mints new canonical rows, `update_*`
/// modifies, `delete_*` removes, and everything else is an authorized side
/// effect (a link, a reminder, an email). A verified applied action that is not a
/// creator must NEVER be counted as a created record.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CatchupAppliedKind {
    /// A singular creator: the tool name proves exactly one new row.
    CreateOne,
    /// A batch creator: one call may mint several rows or none, so a count of
    /// one is never inferred. Only a structured, proven count is used.
    CreateBatch,
    /// An existing row was modified.
    Update,
    /// An existing row was removed.
    Delete,
    /// Any other authorized applied side effect.
    Other,
}

fn catchup_applied_kind_for_tool(tool: &str) -> CatchupAppliedKind {
    let t = tool.trim().to_ascii_lowercase();
    // Names that may mint MORE THAN ONE row per call. `create_artifact_tasks`
    // creates up to N tasks and `analyze_and_create_tasks` carries no `create_`
    // prefix, so both are listed explicitly rather than caught by the prefix
    // rule. `create_artifact_tasks`'s created-row cardinality is deferred to
    // checkpoint 2b-3B; until then it is never assumed to be a single row.
    const BATCH_CREATORS: &[&str] = &[
        "create_tasks",
        "create_artifact_tasks",
        "analyze_and_create_tasks",
    ];
    if BATCH_CREATORS.contains(&t.as_str()) {
        return CatchupAppliedKind::CreateBatch;
    }
    if t.starts_with("create_") {
        return CatchupAppliedKind::CreateOne;
    }
    if t.starts_with("update_") {
        return CatchupAppliedKind::Update;
    }
    if t.starts_with("delete_") || t.starts_with("remove_") {
        return CatchupAppliedKind::Delete;
    }
    CatchupAppliedKind::Other
}

/// The number of NEW rows a verified create reply PROVES it made, if any. Reads
/// ONLY structured, executor-generated fields (`metadata.outcome.actualEffects`
/// — its `appliedCount` or its `canonicalIds`) — never prose, and never the
/// model-supplied arguments. A creator with no proven count yields `None` and is
/// never assumed to have made exactly one row.
fn catchup_created_rows_proven_by_reply(reply: &serde_json::Value) -> Option<usize> {
    let effects = reply.get("metadata")?.get("outcome")?.get("actualEffects")?;
    if let Some(n) = effects.get("appliedCount").and_then(|v| v.as_u64()) {
        return Some(n as usize);
    }
    effects
        .get("canonicalIds")
        .and_then(|v| v.as_array())
        .map(|ids| ids.len())
}

/// Account for ONE bridge result into the outcome. The production handler and
/// the tests share this exact function.
fn account_catchup_bridge_result(
    tool_name: &str,
    result: &Result<serde_json::Value, String>,
    outcome: &mut CatchupActionOutcome,
) {
    match result {
        Ok(reply) => match catchup_bridge_verdict(tool_name, reply) {
            CatchupBridgeVerdict::Applied { content } => {
                // A verified applied action of ANY kind is one executed action...
                outcome.actions_applied += 1;
                let kind = catchup_applied_kind_for_tool(tool_name);
                match kind {
                    // ...but only a CREATOR is a created record.
                    CatchupAppliedKind::CreateOne | CatchupAppliedKind::CreateBatch => {
                        // A singular creator proves ONE row by its own name; a
                        // batch creator proves nothing unless the result states a
                        // count. Never invent a quantity.
                        let proven = catchup_created_rows_proven_by_reply(reply).or(
                            if kind == CatchupAppliedKind::CreateOne {
                                Some(1)
                            } else {
                                None
                            },
                        );
                        match proven {
                            Some(n) => {
                                for _ in 0..n {
                                    outcome.items_created.push(serde_json::json!({
                                        "type": entity_type_for_tool(tool_name),
                                        "tool": tool_name,
                                        "content": content.clone(),
                                    }));
                                }
                            }
                            None => outcome.creates_unquantified += 1,
                        }
                    }
                    CatchupAppliedKind::Update => outcome.updated += 1,
                    CatchupAppliedKind::Delete => outcome.deleted += 1,
                    CatchupAppliedKind::Other => outcome.other_applied += 1,
                }
            }
            CatchupBridgeVerdict::ReadOnly => { /* a read created nothing */ }
            CatchupBridgeVerdict::NotApplied { reason } => {
                outcome.errors.push(format!("{}: {}", tool_name, reason));
            }
        },
        // The bridge failed or timed out. That is never a success and there is
        // NO direct-executor fallback.
        Err(e) => outcome.errors.push(format!("{}: {}", tool_name, e)),
    }
}

/// Run every model-generated action block through the injected execution
/// boundary — in production, `renderer_bridge::execute_via_renderer`.
///
/// This function NEVER touches SQLite, the model, or a CRUD handler. The
/// executor is a parameter precisely so that property holds by construction and
/// is testable without a database or a renderer.
async fn execute_catchup_actions<F>(
    action_blocks: &[serde_json::Value],
    execute: F,
) -> CatchupActionOutcome
where
    F: Fn(String, serde_json::Value) -> CatchupActionFuture,
{
    let mut outcome = CatchupActionOutcome::default();

    for block in action_blocks {
        let tool_name = block
            .get("tool")
            .or(block.get("name"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if tool_name.is_empty() {
            outcome
                .errors
                .push("an action block named no tool".to_string());
            continue;
        }
        let args = block.get("args").cloned().unwrap_or(serde_json::json!({}));

        let result = execute(tool_name.to_string(), args).await;
        account_catchup_bridge_result(tool_name, &result, &mut outcome);
    }

    outcome
}

/// The human noun for a created entity bucket, pluralised. Only ever applied to
/// a CREATED record — an update or delete never reaches this.
fn catchup_entity_label(kind: &str, n: usize) -> String {
    let singular = match kind {
        "task" => "task",
        "event" => "event",
        "note" => "note",
        "project" => "project",
        "rfi" => "RFI",
        "risk" => "risk",
        "other" => "item",
        other => other,
    };
    if n == 1 {
        format!("{} {}", n, singular)
    } else {
        format!("{} {}s", n, singular)
    }
}

/// The honest, user-facing summary for a Catch-Up outcome. Pure, so it is unit
/// testable without a database and so the wording cannot drift from the counts.
/// A verified UPDATE or DELETE is NEVER described as a creation.
fn catchup_outcome_summary(outcome: &CatchupActionOutcome) -> String {
    let plural = |n: usize| if n == 1 { "" } else { "s" };

    // Nothing applied: there was either nothing actionable, or every action was
    // refused. Both are stated honestly and neither claims a creation.
    if outcome.actions_applied == 0 {
        return if outcome.errors.is_empty() {
            "No actionable items found in the content.".to_string()
        } else {
            format!(
                "No items were created — {} action{} not applied",
                outcome.errors.len(),
                plural(outcome.errors.len())
            )
        };
    }

    // Group created records by their entity bucket, preserving action order.
    let mut order: Vec<String> = Vec::new();
    let mut counts: std::collections::BTreeMap<String, usize> = std::collections::BTreeMap::new();
    for item in &outcome.items_created {
        let kind = item["type"].as_str().unwrap_or("other").to_string();
        if !counts.contains_key(&kind) {
            order.push(kind.clone());
        }
        *counts.entry(kind).or_insert(0) += 1;
    }

    let mut segments: Vec<String> = Vec::new();
    if order.is_empty() {
        segments.push("No items created".to_string());
    } else {
        let created_parts: Vec<String> = order
            .iter()
            .map(|kind| catchup_entity_label(kind, counts[kind]))
            .collect();
        segments.push(format!("Created {}", created_parts.join(", ")));
    }
    if outcome.updated > 0 {
        segments.push(format!(
            "{} update{} applied",
            outcome.updated,
            plural(outcome.updated)
        ));
    }
    if outcome.deleted > 0 {
        segments.push(format!(
            "{} deletion{} applied",
            outcome.deleted,
            plural(outcome.deleted)
        ));
    }
    if outcome.other_applied > 0 {
        segments.push(format!(
            "{} other action{} applied",
            outcome.other_applied,
            plural(outcome.other_applied)
        ));
    }
    if outcome.creates_unquantified > 0 {
        segments.push(format!(
            "{} create action{} applied without a reported count",
            outcome.creates_unquantified,
            plural(outcome.creates_unquantified)
        ));
    }
    if !outcome.errors.is_empty() {
        segments.push(format!(
            "{} action{} not applied",
            outcome.errors.len(),
            plural(outcome.errors.len())
        ));
    }
    segments.join("; ")
}

// ── Local direct-integration handlers ────────────────────────────────────────

/// POST /v1/tasks — create a task directly, no AI required.
/// Accepts project UUID or project name in project_id.
async fn handle_direct_task_create(
    body: axum::body::Bytes,
) -> Result<impl IntoResponse, (StatusCode, Json<DirectCreateResponse>)> {
    let body_str = String::from_utf8_lossy(&body).into_owned();
    let req: DirectTaskRequest = serde_json::from_str(&body_str).map_err(|e| (
        StatusCode::BAD_REQUEST,
        Json(DirectCreateResponse { success: false, id: String::new(), message: format!("Bad request: {}", e) }),
    ))?;

    println!("[ApiServer] POST /v1/tasks - title: {}", req.title);

    let result = tokio::task::spawn_blocking(move || {
        let project_id = resolve_project_reference(&req.project_id)?
            .ok_or_else(|| "project_id is required to create a task.".to_string())?;

        let priority = if req.priority.is_empty() { "medium".to_string() } else { req.priority.clone() };
        let status   = if req.status.is_empty()   { "todo".to_string()   } else { req.status.clone() };

        let mut data = serde_json::json!({
            "projectId": project_id,
            "title":     req.title,
            "description": req.description,
            "priority":  priority,
            "status":    status,
            "kanbanColumn": status,
        });
        if !req.due_date.is_empty() {
            data.as_object_mut().unwrap().insert("dueDate".to_string(), serde_json::json!(req.due_date));
        }
        crate::commands::task_create(data)
    }).await.map_err(|e| (
        StatusCode::INTERNAL_SERVER_ERROR,
        Json(DirectCreateResponse { success: false, id: String::new(), message: format!("Task thread error: {}", e) }),
    ))?;

    match result {
        Ok(task) => {
            emit_data_changed("tasks");
            Ok((StatusCode::CREATED, Json(DirectCreateResponse {
                success: true,
                id: task.id,
                message: format!("Task '{}' created", task.title),
            })))
        }
        Err(e) => Err((status_for_create_error(&e), Json(DirectCreateResponse {
            success: false, id: String::new(), message: format!("Failed to create task: {}", e),
        }))),
    }
}

/// POST /v1/notes — create a note directly, no AI required.
async fn handle_direct_note_create(
    body: axum::body::Bytes,
) -> Result<impl IntoResponse, (StatusCode, Json<DirectCreateResponse>)> {
    let body_str = String::from_utf8_lossy(&body).into_owned();
    let req: DirectNoteRequest = serde_json::from_str(&body_str).map_err(|e| (
        StatusCode::BAD_REQUEST,
        Json(DirectCreateResponse { success: false, id: String::new(), message: format!("Bad request: {}", e) }),
    ))?;

    println!("[ApiServer] POST /v1/notes - title: {}", req.title);

    let result = tokio::task::spawn_blocking(move || {
        // Unlike the other three direct-create routes, an unscoped note is a
        // legitimate, existing product feature — empty project_id resolves
        // to None here rather than being required.
        let project_id = resolve_project_reference(&req.project_id)?;

        let data = serde_json::json!({
            "projectId": project_id.unwrap_or_default(),
            "title":   req.title,
            "content": req.content,
        });
        crate::commands::note_create(data)
    }).await.map_err(|e| (
        StatusCode::INTERNAL_SERVER_ERROR,
        Json(DirectCreateResponse { success: false, id: String::new(), message: format!("Note thread error: {}", e) }),
    ))?;

    match result {
        Ok(note) => {
            emit_data_changed("notes");
            Ok((StatusCode::CREATED, Json(DirectCreateResponse {
                success: true,
                id: note.id,
                message: format!("Note '{}' created", note.title),
            })))
        }
        Err(e) => Err((status_for_create_error(&e), Json(DirectCreateResponse {
            success: false, id: String::new(), message: format!("Failed to create note: {}", e),
        }))),
    }
}

/// POST /v1/transmittals — create a transmittal record in the transmittals table (schema v18).
/// Auto-generates ref_no (TRN-NNN) if not provided.
async fn handle_transmittal_create(
    body: axum::body::Bytes,
) -> Result<impl IntoResponse, (StatusCode, Json<TransmittalCreateResponse>)> {
    let body_str = String::from_utf8_lossy(&body).into_owned();
    let req: TransmittalRequest = serde_json::from_str(&body_str).map_err(|e| (
        StatusCode::BAD_REQUEST,
        Json(TransmittalCreateResponse { success: false, id: String::new(), ref_no: String::new(), message: format!("Bad request: {}", e) }),
    ))?;

    println!("[ApiServer] POST /v1/transmittals - title: {}", req.title);

    let result = tokio::task::spawn_blocking(move || {
        let project_id = resolve_project_reference(&req.project_id)?
            .ok_or_else(|| "project_id is required to create a transmittal.".to_string())?;

        // Auto-generate ref_no if not provided by counting existing transmittals
        let ref_no = if req.ref_no.is_empty() {
            let existing = crate::commands::transmittal_list(Some(project_id.clone())).unwrap_or_default();
            format!("TRN-{:03}", existing.len() + 1)
        } else {
            req.ref_no.clone()
        };

        let revision        = if req.revision.is_empty() { "Rev A".to_string() } else { req.revision.clone() };
        let transmittal_type = if req.transmittal_type.is_empty() { "drawings".to_string() } else { req.transmittal_type.clone() };
        let status          = if req.status.is_empty() { "sent".to_string() } else { req.status.clone() };

        // sent_date: use provided YYYY-MM-DD or today
        let sent_date_ts: Option<i64> = if req.sent_date.is_empty() {
            Some(chrono::Utc::now().timestamp_millis())
        } else {
            chrono::NaiveDate::parse_from_str(&req.sent_date, "%Y-%m-%d")
                .ok()
                .and_then(|d| d.and_hms_opt(12, 0, 0))
                .map(|dt| dt.and_utc().timestamp_millis())
        };

        let drawings_json = serde_json::to_string(&req.drawings.iter().map(|d| serde_json::json!({
            "drawingNo":  d.drawing_no,
            "rev":        d.rev,
            "title":      d.title,
            "discipline": d.discipline,
            "status":     "issued",
            "date":       req.sent_date.clone(),
            "preparedBy": "",
            "remarks":    "",
        })).collect::<Vec<_>>()).unwrap_or_else(|_| "[]".to_string());

        let data = serde_json::json!({
            "projectId":   project_id,
            "title":       req.title,
            "description": req.description,
            "refNo":       ref_no.clone(),
            "revision":    revision,
            "type":        transmittal_type,
            "sentTo":      req.sent_to,
            "sentDate":    sent_date_ts,
            "status":      status,
            "drawings":    drawings_json,
            "linkedRfiId": if req.linked_rfi_id.is_empty() { serde_json::Value::Null } else { serde_json::json!(req.linked_rfi_id) },
        });

        crate::commands::transmittal_create(data).map(|tx| (tx, ref_no))
    }).await.map_err(|e| (
        StatusCode::INTERNAL_SERVER_ERROR,
        Json(TransmittalCreateResponse { success: false, id: String::new(), ref_no: String::new(), message: format!("Thread error: {}", e) }),
    ))?;

    match result {
        Ok((tx, ref_no)) => {
            emit_data_changed("transmittal");
            Ok((StatusCode::CREATED, Json(TransmittalCreateResponse {
                success: true,
                id: tx.id,
                ref_no: ref_no.clone(),
                message: format!("Transmittal {} created: {}", ref_no, tx.title),
            })))
        }
        Err(e) => Err((status_for_create_error(&e), Json(TransmittalCreateResponse {
            success: false, id: String::new(), ref_no: String::new(),
            message: format!("Failed to create transmittal: {}", e),
        }))),
    }
}

/// POST /v1/email-register — store an email intelligence record (stored as note with metadata).
/// The body field is saved as note content for reference.
async fn handle_email_register(
    body: axum::body::Bytes,
) -> Result<impl IntoResponse, (StatusCode, Json<DirectCreateResponse>)> {
    let body_str = String::from_utf8_lossy(&body).into_owned();
    let req: EmailRegisterRequest = serde_json::from_str(&body_str).map_err(|e| (
        StatusCode::BAD_REQUEST,
        Json(DirectCreateResponse { success: false, id: String::new(), message: format!("Bad request: {}", e) }),
    ))?;

    println!("[ApiServer] POST /v1/email-register - subject: {}", req.subject);

    let result = tokio::task::spawn_blocking(move || {
        let project_id = resolve_project_reference(&req.project_id)?
            .ok_or_else(|| "project_id is required to register an email.".to_string())?;

        let urgency = if req.urgency.is_empty() { "routine".to_string() } else { req.urgency.clone() };

        let metadata = serde_json::json!({
            "type":          "email_intel",
            "subject":       req.subject.clone(),
            "senderName":    req.sender_name,
            "senderEmail":   req.sender_email,
            "senderCompany": req.sender_company,
            "summary":       req.body.chars().take(200).collect::<String>(),
            "urgency":       urgency,
            "status":        "new",
        });

        let title = format!("{}: {}", req.sender_name, req.subject);
        let data = serde_json::json!({
            "projectId": project_id,
            "title":     title,
            "content":   req.body,
            "metadata":  metadata,
        });

        crate::commands::note_create(data)
    }).await.map_err(|e| (
        StatusCode::INTERNAL_SERVER_ERROR,
        Json(DirectCreateResponse { success: false, id: String::new(), message: format!("Thread error: {}", e) }),
    ))?;

    match result {
        Ok(note) => {
            emit_data_changed("notes");
            Ok((StatusCode::CREATED, Json(DirectCreateResponse {
                success: true,
                id: note.id,
                message: format!("Email registered: {}", note.title),
            })))
        }
        Err(e) => Err((status_for_create_error(&e), Json(DirectCreateResponse {
            success: false, id: String::new(), message: format!("Failed to register email: {}", e),
        }))),
    }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/// Resolve a caller-supplied `project_id` field (a real UUID or a project
/// name) to a real project id, or refuse — never fall back to using
/// unresolved caller input as if it were a valid id.
///
/// Found live during the Stage 2B API-surface audit: all four
/// direct-integration handlers below used to fall through to
/// `req.project_id.clone()` whenever the name lookup failed OR whenever a
/// UUID-shaped id simply didn't exist — silently writing a row whose
/// `project_id` matches no real project, immediately invisible to every
/// project-scoped view in the app. This is the same resolve-exactly-or-
/// refuse contract `targetResolution.ts` established for every other
/// write-target lookup in this codebase, applied here for the one thing
/// missing it: a UUID-shaped id was never checked for existence either.
///
/// Empty input resolves to `Ok(None)` — the caller decides whether that is
/// acceptable. Only `/v1/notes` allows an unscoped note; the others require
/// `Some`.
fn resolve_project_reference(raw: &str) -> Result<Option<String>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.contains('-') && trimmed.len() == 36 {
        return match crate::commands::project_get(trimmed.to_string()) {
            Ok(Some(p)) => Ok(Some(p.id)),
            Ok(None) => Err(format!("No project with id \"{}\". Nothing was created.", trimmed)),
            Err(e) => Err(e),
        };
    }
    match crate::commands::project_get_by_name(trimmed) {
        Ok(Some(p)) => Ok(Some(p.id)),
        Ok(None) => Err(format!("No project named \"{}\". Nothing was created.", trimmed)),
        Err(e) => Err(e),
    }
}

/// A `resolve_project_reference` refusal is the CALLER's fault (a bad or
/// missing project reference), not a server failure — the direct-create
/// handlers below map it to 400 instead of the generic 500 every other
/// backend error gets, so a real API caller can tell "you named a project
/// that doesn't exist" apart from "something broke."
fn status_for_create_error(message: &str) -> StatusCode {
    if message.starts_with("No project") || message.contains("project_id is required") {
        StatusCode::BAD_REQUEST
    } else {
        StatusCode::INTERNAL_SERVER_ERROR
    }
}

/// True when an action block's own args already reference a project — by id
/// OR by name. FINAL_READINESS_AUDIT.md F-1b: a caller-trusted project id
/// must never be injected over a name the model explicitly supplied, because
/// `resolveTargetProject` (the renderer's resolver) checks a present
/// `projectId` before it ever looks at `_projectName` — an injected id would
/// silently win over a correct name.
fn args_reference_a_project(args: &serde_json::Value) -> bool {
    let non_empty = |key: &str| {
        args.get(key)
            .and_then(|v| v.as_str())
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false)
    };
    non_empty("projectId") || non_empty("_projectName") || non_empty("projectName")
}

pub fn strip_think_blocks(text: &str) -> String {
    let mut result = String::new();
    let mut remaining = text;
    while let Some(start) = remaining.find("<think>") {
        result.push_str(&remaining[..start]);
        if let Some(end) = remaining.find("</think>") {
            remaining = &remaining[end + "</think>".len()..];
        } else {
            remaining = "";
            break;
        }
    }
    result.push_str(remaining);
    result.trim().to_string()
}

fn strip_action_blocks(text: &str) -> String {
    // Remove all fenced action blocks and trim.
    // The fence NAMES are the family the parser executes
    // (`json|tool|action|ac|artifact` — see `atlasRuntime/actionFence.ts`), so a
    // block that runs is never also shown, and a fence named something else
    // (`typescript`, `sql`, `toolkit`) is content, not a block.
    // Also handles plain JSON like {"tool": ...}
    let mut result = String::new();
    let mut remaining = text;

    // Try multiple patterns. A NAMED candidate counts only when the fence name
    // ends there ("```actionable" is not an action block); the bare "```" is the
    // legacy plain-fence tolerance and needs no name.
    let patterns: [(&str, bool); 6] = [
        ("```action", true),
        ("```json", true),
        ("```tool", true),
        ("```ac", true),
        ("```artifact", true),
        ("```", false),
    ];

    loop {
        let mut found_start = None;
        let mut found_pattern = None;

        // Find the earliest occurrence of any pattern
        for (pattern, needs_name_boundary) in &patterns {
            let mut from = 0;
            while let Some(pos) = remaining[from..].find(*pattern) {
                let start = from + pos;
                let boundary_ok =
                    !*needs_name_boundary || crate::commands::fence_name_ended(remaining, start + pattern.len());
                if boundary_ok {
                    if found_start.is_none() || start < found_start.unwrap() {
                        found_start = Some(start);
                        found_pattern = Some(*pattern);
                    }
                    break;
                }
                from = start + pattern.len();
            }
        }

        match (found_start, found_pattern) {
            (Some(start), Some(pattern)) => {
                result.push_str(&remaining[..start]);
                let after_open = &remaining[start + pattern.len()..];
                // Skip to end of line after opening fence
                if let Some(newline) = after_open.find('\n') {
                    remaining = &after_open[newline + 1..];
                } else {
                    remaining = after_open;
                }
                // Find closing fence
                if let Some(close) = remaining.find("```") {
                    remaining = &remaining[close + 3..];
                } else {
                    remaining = "";
                    break;
                }
            }
            _ => {
                break;
            }
        }
    }

    result.push_str(remaining);
    let final_result = result.trim().to_string();

    // Also remove plain JSON action blocks like {"tool": "create_xxx", ...}
    // These can appear without code fences
    let mut cleaned = String::new();
    let mut search_from = 0;

    // Pattern to match JSON objects starting with "tool" key
    while let Some(start) = final_result[search_from..].find("{\"tool\"") {
        let abs_start = search_from + start;
        cleaned.push_str(&final_result[search_from..abs_start]);

        // Find the matching closing brace
        let mut brace_count = 0;
        let mut json_end = abs_start;
        for (i, c) in final_result[abs_start..].chars().enumerate() {
            match c {
                '{' => brace_count += 1,
                '}' => {
                    brace_count -= 1;
                    if brace_count == 0 {
                        json_end = abs_start + i + 1;
                        break;
    }
    }
                _ => {}
            }
        }
        search_from = json_end;
    }
    cleaned.push_str(&final_result[search_from..]);

    cleaned.trim().to_string()
}

/// Route AI call to cloud (Gemini / OpenRouter) or local Ollama based on
/// the user's current app settings. Routing is strictly based on ai_provider —
/// a Gemini key alone does NOT trigger Gemini unless ai_provider == "gemini".
async fn call_ai_chat(
    messages: &[serde_json::Value],
    fallback_model: &str,
    semaphore_already_held: bool,
) -> Result<String, String> {
    // Inject language rule into system message if needed
    let mut messages_with_language = messages.to_vec();
    let cloud_settings_result = tokio::task::spawn_blocking(|| {
        crate::commands::settings_get()
    }).await;

    if let Ok(Ok(settings)) = cloud_settings_result {
    if settings.language != "auto" {
        let language_rule = match settings.language.as_str() {
            "is" => "LANGUAGE RULE (ABSOLUTE PRIORITY): The user communicates in Icelandic (Íslenska). You MUST respond entirely in Icelandic. Every word of your response — titles, content, explanations — must be in Icelandic. DO NOT respond in English or any other language under any circumstances.",
            "en" => "LANGUAGE RULE: Respond in English only.",
            _ => "",
        };

        if !language_rule.is_empty() {
            // Find and modify the system message
            for msg in &mut messages_with_language {
                if msg.get("role").and_then(|r| r.as_str()) == Some("system") {
                    let existing_content = msg.get("content")
                        .and_then(|c| c.as_str())
                        .unwrap_or("");
                    let new_content = format!("{}\n\n{}", language_rule, existing_content);
                    msg.as_object_mut()
                        .unwrap()
                        .insert("content".to_string(), serde_json::json!(new_content));
                    break;
                }
            }
        }
    }

        let ai_provider = settings.ai_provider.as_str();

        // OpenRouter / Hybrid
        if ai_provider == "openrouter" || ai_provider == "hybrid" {
            if let Some(key) = settings.open_router_api_key.as_ref() {
                if !key.is_empty() {
                    // OpenRouter retired the Gemini 2.5 line — auto-heal saved dead ids
                    // (and the unset default) to the current 3.x equivalents.
                    let model = match settings.open_router_model.as_deref() {
                        None | Some("google/gemini-2.5-flash-lite") => "google/gemini-3.1-flash-lite",
                        Some("google/gemini-2.5-flash") => "google/gemini-3.5-flash",
                        Some(m) => m,
                    };
                    return crate::commands::call_openrouter_chat(&messages_with_language, key, model).await;
                }
            }
        }

        // Gemini Direct — only when explicitly selected
        if ai_provider == "gemini" {
            if let Some(key) = settings.gemini_api_key.as_ref() {
                if !key.is_empty() {
                    let model = settings.gemini_model
                        .as_deref()
                        .unwrap_or("gemini-2.0-flash");
                    return crate::commands::call_gemini_chat(&messages_with_language, key, model).await;
                }
            }
        }
    }

    // Default: local Ollama - acquire semaphore only if caller doesn't already hold it
    // (prevents deadlock when called from handle_notebook_chat_completions which already holds it)
    let _permit = if !semaphore_already_held {
        Some(get_ollama_semaphore().acquire().await
            .map_err(|e| format!("Semaphore acquisition failed: {}", e))?)
    } else {
        None
    };
    {
        let router = crate::inference_backend::get_backend_router();
        let backend = router.get_backend(crate::constants::AI_BACKEND);
        backend.chat_completion(
            messages.to_vec(),
            fallback_model,
            Some(2000),
            Some(0.7),
        ).await
    }
}

use std::sync::Arc;
use std::sync::OnceLock;
use tauri::Emitter;

// Global app handle for emitting events to frontend
static APP_HANDLE: OnceLock<tauri::AppHandle> = OnceLock::new();

// Serializes all Rust-side Ollama calls so Telegram/API requests never starve each other
// or race with frontend streaming (which uses the TS RequestQueue on the other side).
// Semaphore(1) = one active Ollama call at a time from the API server.
static OLLAMA_SEMAPHORE: OnceLock<tokio::sync::Semaphore> = OnceLock::new();

pub fn get_ollama_semaphore() -> &'static tokio::sync::Semaphore {
    OLLAMA_SEMAPHORE.get_or_init(|| tokio::sync::Semaphore::new(1))
}

pub fn set_app_handle(handle: tauri::AppHandle) {
    let _ = APP_HANDLE.set(handle);
}

pub fn get_app_handle() -> Option<&'static tauri::AppHandle> {
    APP_HANDLE.get()
}

/// Emit a data-changed event to the frontend so UI tables refresh automatically.
fn emit_data_changed(data_type: &str) {
    if let Some(app) = get_app_handle() {
        let _ = app.emit(
            "gunnars:data-changed",
            serde_json::json!({ "type": data_type, "action": "created" }),
        );
    }
}

// ── API Authentication Middleware ─────────────────────────────────────────────────────────────

use axum::{
    body::Body,
    extract::Request,
    middleware::Next,
    response::Response,
};

/// Check optional API key from Authorization header.
/// Also applies rate limiting per client IP.
async fn api_auth_middleware(
    request: Request<Body>,
    next: Next,
) -> Response {
    // Get client IP for rate limiting
    let client_ip = get_client_ip(&request);

    // ── Loopback-only, by the Host header as well as the bind address ───────
    //
    // The socket is bound to 127.0.0.1, so a remote machine cannot connect —
    // but a page in the user's own browser CAN reach it, and DNS rebinding is
    // how that becomes "same-origin": the attacker's hostname resolves to
    // 127.0.0.1 and the browser then sends `Host: evil.example`, which the CORS
    // origin check does not see. Requiring a loopback Host is the standard
    // defence, costs the legitimate clients nothing (they all address
    // 127.0.0.1/localhost directly) and closes the rebinding path even if a
    // future route forgets the origin check.
    //
    // An ABSENT Host is allowed, deliberately: every browser request carries
    // one, so a request without it is a programmatic client (the test harness,
    // or a script on this machine, which needs no rebinding to reach loopback).
    // A PRESENT Host must be loopback.
    if !host_is_loopback_or_absent(&request) {
        return Response::builder()
            .status(StatusCode::FORBIDDEN)
            .body(Body::from(
                r#"{"error": "This endpoint is loopback-only. Address it as http://127.0.0.1:9001."}"#,
            ))
            .unwrap();
    }

    // Check rate limit first (apply to all requests)
    if !check_rate_limit(&client_ip) {
        return Response::builder()
            .status(StatusCode::TOO_MANY_REQUESTS)
            .body(Body::from(r#"{"error": "Rate limit exceeded. Max 100 requests per minute."}"#))
            .unwrap();
    }
    
    // Get API key from settings if configured
    let api_key = get_api_key_from_settings();
    
    // If no API key is configured, allow all requests (backward compatibility)
    if api_key.is_empty() {
        return next.run(request).await;
    }

    // Check Authorization header
    let auth_header = request.headers()
        .get("authorization")
        .and_then(|h| h.to_str().ok());
    
    match auth_header {
        Some(auth) if auth.starts_with("Bearer ") => {
            let provided_key = auth.trim_start_matches("Bearer ");
            if provided_key == api_key {
                next.run(request).await
            } else {
                // Invalid key - return 401
                Response::builder()
                    .status(StatusCode::UNAUTHORIZED)
                    .body(Body::from(r#"{"error": "Invalid API key"}"#))
                    .unwrap()
            }
        }
        _ => {
            // No valid Authorization header
            Response::builder()
                .status(StatusCode::UNAUTHORIZED)
                .body(Body::from(r#"{"error": "Missing or invalid Authorization header. Use Bearer YOUR_API_KEY"}"#))
                .unwrap()
        }
    }
}

/// Reject any write whose Content-Type is not `application/json`.
///
/// This is the actual fix for the live CSRF gap (audit finding F5), not the
/// auth middleware below it. `axum::Json<T>` already rejects a non-JSON
/// Content-Type internally, so `/v1/notebook/analyze` — which uses it — was
/// never exploitable this way.
/// The other five write handlers take raw `axum::body::Bytes` instead, on
/// purpose: PowerShell 5.1 on Icelandic Windows can send a Windows-1252 body
/// while still claiming `application/json`, and `String::from_utf8_lossy`
/// recovers from that (see `handle_notebook_chat_completions`'s doc comment).
/// That fix means those five handlers must do their own Content-Type check,
/// since they cannot use `Json<T>` without losing the lossy-decode recovery.
///
/// Why checking Content-Type is the fix, not merely a formality: `text/plain`
/// is a CORS "simple" value, so a cross-origin `fetch()` sending it skips the
/// preflight the browser would otherwise send — E4 proved exactly this
/// against the live binary (`POST /v1/tasks`, `Content-Type: text/plain`,
/// foreign Origin, request executed). Requiring `application/json` — not a
/// simple value — forces the browser to preflight, and the existing CORS
/// layer's `is_local_origin` check then does its job: a non-local origin's
/// preflight is refused, so the browser never sends the real request at all.
/// This closes the gap independent of whether an API key is configured —
/// load-bearing, since `get_api_key_from_settings()` has no UI/IPC path to
/// set it today, so every real installation runs with auth effectively off.
///
/// A genuine local caller (Telegram's own `reqwest` client, curl)
/// is unaffected: CORS and this check both key off the declared header, and
/// every real JSON client sets `Content-Type: application/json` already.
async fn require_json_content_type(request: Request<Body>, next: Next) -> Response {
    // Every route behind this layer is POST-only (`write_routes`), but the
    // check is scoped to POST explicitly rather than "every method that
    // reaches here" — a GET/HEAD carries no body to validate, and should
    // fall through to axum's own routing, which reports a clean 405 for a
    // method mismatch instead of a misleading 415 about a body that was
    // never sent.
    if request.method() != Method::POST {
        return next.run(request).await;
    }

    let is_json = request
        .headers()
        .get("content-type")
        .and_then(|h| h.to_str().ok())
        .map(|ct| {
            let ct = ct.split(';').next().unwrap_or(ct).trim();
            ct.eq_ignore_ascii_case("application/json")
        })
        .unwrap_or(false);

    if !is_json {
        return Response::builder()
            .status(StatusCode::UNSUPPORTED_MEDIA_TYPE)
            .header("content-type", "application/json")
            .body(Body::from(
                r#"{"error": "Content-Type must be application/json"}"#,
            ))
            .unwrap();
    }

    next.run(request).await
}

/// Extract client IP from request headers or connection info
fn get_client_ip(request: &Request<Body>) -> String {
    // Try X-Forwarded-For header first (for proxied requests)
    if let Some(forwarded) = request.headers().get("x-forwarded-for") {
        if let Ok(forwarded_str) = forwarded.to_str() {
            // Take first IP in the chain
            return forwarded_str.split(',').next().unwrap_or("unknown").trim().to_string();
        }
    }
    
    // Try X-Real-IP header
    if let Some(real_ip) = request.headers().get("x-real-ip") {
        if let Ok(ip_str) = real_ip.to_str() {
            return ip_str.to_string();
        }
    }
    
    // Fallback to connection info - extract from request
    // Note: Axum doesn't directly expose peer addr in middleware easily
    // Use a default for local requests
    "127.0.0.1".to_string()
}

/// Get API key from settings or environment.
/// Checks user_preferences table first, then falls back to environment variable.
fn get_api_key_from_settings() -> String {
    // Check environment variable first (for quick testing)
    if let Ok(key) = std::env::var("GUNNARS_API_KEY") {
        if !key.is_empty() {
            return key;
        }
    }
    
    // Check user preferences in database
    if let Some(guard) = crate::database::try_get_connection() {
        if let Some(conn) = guard.as_ref() {
            if let Ok(key) = conn.query_row(
                "SELECT value FROM user_preferences WHERE key = 'api_key'",
                [],
                |row| row.get::<_, String>(0),
            ) {
                return key;
            }
        }
    }
    
    String::new()
}

// ── Rate Limiting ───────────────────────────────────────────────────────────────

use std::collections::HashMap;
use std::sync::RwLock;
use std::time::{Duration, Instant};

/// Simple rate limiter: max 100 requests per minute per IP
struct RateLimiter {
    requests: RwLock<HashMap<String, (u32, Instant)>>,
    max_per_minute: u32,
}

impl RateLimiter {
    fn new(max: u32) -> Self {
        Self {
            requests: RwLock::new(HashMap::new()),
            max_per_minute: max,
        }
    }
    
    fn check(&self, ip: &str) -> bool {
        let mut requests = self.requests.write().ok().unwrap();
        
        let now = Instant::now();
        
        // Clean up old entries (older than 1 minute)
        requests.retain(|_, v| now.duration_since(v.1) < Duration::from_secs(60));
        
        if let Some((count, _)) = requests.get_mut(ip) {
            if *count >= self.max_per_minute {
                return false; // Rate limited
            }
            *count += 1;
        } else {
            requests.insert(ip.to_string(), (1, now));
        }
        
        true
    }
}

use once_cell::sync::Lazy;
static RATE_LIMITER: Lazy<RateLimiter> = Lazy::new(|| RateLimiter::new(100));

/// Check rate limit for an IP. Returns true if allowed, false if rate limited.
fn check_rate_limit(ip: &str) -> bool {
    RATE_LIMITER.check(ip)
}

// ── Dashboard Endpoint ────────────────────────────────────────────────────────

/// Lightweight dashboard snapshot for external tools.
/// Returns active projects, overdue tasks, today's events, and computed flags.
/// No auth required — endpoint is localhost-only.
async fn handle_dashboard() -> impl IntoResponse {
    use crate::database;
    use chrono::{Local, TimeZone};
    use std::collections::HashMap;

    let guard = database::get_connection();
    let conn = match guard.as_ref() {
        Some(c) => c,
        None => {
            return (StatusCode::SERVICE_UNAVAILABLE, Json(serde_json::json!({
                "error": "Database not initialized"
            })));
        }
    };

    let now_ms    = chrono::Utc::now().timestamp_millis();
    let today     = Local::now();
    let day_start = today.date_naive()
        .and_hms_opt(0, 0, 0)
        .map(|dt| Local.from_local_datetime(&dt).single().map(|d| d.timestamp_millis()).unwrap_or(now_ms))
        .unwrap_or(now_ms);
    let day_end   = today.date_naive()
        .and_hms_opt(23, 59, 59)
        .map(|dt| Local.from_local_datetime(&dt).single().map(|d| d.timestamp_millis()).unwrap_or(now_ms + 86_400_000))
        .unwrap_or(now_ms + 86_400_000);

    // Step A: collect raw project rows into a Vec first (closes the statement)
    let raw_projects: Vec<(String, String, String, Option<i64>, String)> = {
        let mut stmt = match conn.prepare(
            "SELECT id, name, status, end_date, metadata FROM projects WHERE status NOT IN ('archived','completed') ORDER BY updated_at DESC"
        ) {
            Ok(s) => s,
            Err(_) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({"error": "projects query failed"}))),
        };
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, Option<i64>>(3)?,
                row.get::<_, String>(4)?,
            ))
        });
        match rows {
            Ok(mapped) => mapped.filter_map(|r| r.ok()).collect(),
            Err(_) => vec![],
        }
    }; // stmt dropped here — connection free again

    // Step B: overdue task counts per project in one GROUP BY query
    let overdue_counts: HashMap<String, i64> = {
        let mut stmt = match conn.prepare(
            "SELECT project_id, COUNT(*) FROM tasks \
             WHERE status NOT IN ('done','completed') AND due_date IS NOT NULL AND due_date < ?1 \
             GROUP BY project_id"
        ) {
            Ok(s) => s,
            Err(_) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({"error": "overdue count query failed"}))),
        };
        let rows = stmt.query_map(rusqlite::params![&now_ms], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
        });
        match rows {
            Ok(mapped) => mapped.filter_map(|r| r.ok()).collect(),
            Err(_) => HashMap::new(),
        }
    };

    // Step C: build projects JSON (pure Rust, no DB calls)
    let projects: Vec<serde_json::Value> = raw_projects.into_iter().map(|(id, name, status, end_date, meta_str)| {
        // Parsed for validation/forward-compat; not currently surfaced in the dashboard JSON.
        let _meta: serde_json::Value = serde_json::from_str(&meta_str).unwrap_or(serde_json::json!({}));
        let overdue_count = *overdue_counts.get(&id).unwrap_or(&0);
        let mut health: i64 = 100 - (overdue_count * 10);
        if let Some(end) = end_date {
            if end < now_ms { health -= 20; }
        }
        serde_json::json!({
            "id": id,
            "name": name,
            "status": status,
            "health_score": health.max(0),
            "overdue_task_count": overdue_count
        })
    }).collect();

    // 2. Overdue tasks (due_date in the past, not done) — include project name
    let overdue_tasks: Vec<serde_json::Value> = {
        let mut stmt = match conn.prepare(
            "SELECT t.id, t.title, t.priority, t.due_date, t.project_id, p.name as project_name \
             FROM tasks t LEFT JOIN projects p ON t.project_id = p.id \
             WHERE t.status NOT IN ('done','completed') AND t.due_date IS NOT NULL AND t.due_date < ?1 \
             ORDER BY t.priority DESC, t.due_date ASC LIMIT 20"
        ) {
            Ok(s) => s,
            Err(_) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({"error": "tasks query failed"}))),
        };

        let rows = stmt.query_map(rusqlite::params![&now_ms], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, Option<i64>>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, Option<String>>(5)?,
            ))
        });

        match rows {
            Ok(mapped) => mapped.filter_map(|r| r.ok()).map(|(id, title, priority, due_date, project_id, project_name)| {
                let due_str = due_date.map(|d| {
                    chrono::DateTime::from_timestamp_millis(d)
                        .map(|dt| dt.format("%d %b %Y").to_string())
                        .unwrap_or_default()
                });
                serde_json::json!({
                    "id": id,
                    "title": title,
                    "priority": priority,
                    "due_date": due_str,
                    "project_id": project_id,
                    "project_name": project_name.unwrap_or_default()
                })
            }).collect(),
            Err(_) => vec![],
        }
    };

    // 3. Today's events
    let today_events: Vec<serde_json::Value> = {
        let mut stmt = match conn.prepare(
            "SELECT e.id, e.title, e.start_date, e.start_time, e.all_day, e.location, p.name as project_name \
             FROM events e LEFT JOIN projects p ON e.project_id = p.id \
             WHERE e.start_date >= ?1 AND e.start_date <= ?2 \
             ORDER BY e.start_date ASC, e.start_time ASC LIMIT 15"
        ) {
            Ok(s) => s,
            Err(_) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({"error": "events query failed"}))),
        };

        let rows = stmt.query_map(rusqlite::params![&day_start, &day_end], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, i32>(4)?,
                row.get::<_, Option<String>>(5)?,
                row.get::<_, Option<String>>(6)?,
            ))
        });

        match rows {
            Ok(mapped) => mapped.filter_map(|r| r.ok()).map(|(id, title, _start_date, start_time, all_day, location, project_name)| {
                let time_str = if all_day != 0 {
                    "All day".to_string()
                } else {
                    chrono::DateTime::from_timestamp_millis(start_time)
                        .map(|dt| dt.format("%H:%M").to_string())
                        .unwrap_or_default()
                };
                serde_json::json!({
                    "id": id,
                    "title": title,
                    "start_time_str": time_str,
                    "all_day": all_day != 0,
                    "location": location,
                    "project_name": project_name.unwrap_or_default()
                })
            }).collect(),
            Err(_) => vec![],
        }
    };

    // 4. Atlas flags — computed from live data (always current, no stale state)
    let mut atlas_flags: Vec<serde_json::Value> = vec![];

    // Flag: high-priority overdue tasks
    let high_overdue = overdue_tasks.iter().filter(|t| t["priority"] == "high").count();
    if high_overdue > 0 {
        atlas_flags.push(serde_json::json!({
            "urgency": "high",
            "description": format!("{} high-priority task{} overdue", high_overdue, if high_overdue == 1 { "" } else { "s" }),
            "suggested_action": "Review and reassign or update due dates for high-priority overdue tasks"
        }));
    }

    // Flag: projects with poor health
    let sick_projects: Vec<&str> = projects.iter()
        .filter(|p| p["health_score"].as_i64().unwrap_or(100) < 50)
        .filter_map(|p| p["name"].as_str())
        .collect();
    if !sick_projects.is_empty() {
        atlas_flags.push(serde_json::json!({
            "urgency": "medium",
            "description": format!("Project health below 50%: {}", sick_projects.join(", ")),
            "suggested_action": "Check overdue tasks and deadlines for these projects"
        }));
    }

    // Flag: general overdue count
    if overdue_tasks.len() > 3 && high_overdue == 0 {
        atlas_flags.push(serde_json::json!({
            "urgency": "medium",
            "description": format!("{} tasks overdue across all projects", overdue_tasks.len()),
            "suggested_action": "Review task list and prioritize or reschedule overdue items"
        }));
    }

    // Flag: all clear
    if atlas_flags.is_empty() && overdue_tasks.is_empty() {
        atlas_flags.push(serde_json::json!({
            "urgency": "low",
            "description": "All clear — no overdue tasks or project health issues",
            "suggested_action": null
        }));
    }

    let summary = serde_json::json!({
        "project_count": projects.len(),
        "total_overdue": overdue_tasks.len(),
        "events_today": today_events.len(),
        "flags_count": atlas_flags.len(),
        "generated_at": chrono::Utc::now().format("%Y-%m-%d %H:%M UTC").to_string()
    });

    let body = serde_json::json!({
        "summary": summary,
        "projects": projects,
        "overdue_tasks": overdue_tasks,
        "today_events": today_events,
        "atlas_flags": atlas_flags
    });

    (StatusCode::OK, Json(body))
}

// ── Server startup ────────────────────────────────────────────────────────────

/// True only for origins served from the local machine: the Tauri WebView
/// (`http://tauri.localhost`), the Vite dev server (`http://localhost:*`), and
/// anything on `localhost` / `127.0.0.1` / `*.localhost`. Used by the CORS layer
/// so arbitrary internet origins can't reach the local API from a user's browser.
fn is_local_origin(origin: &str) -> bool {
    // origin looks like "http://tauri.localhost" or "http://localhost:1420"
    let after_scheme = origin.split_once("://").map(|(_, r)| r).unwrap_or(origin);
    let host = after_scheme.split('/').next().unwrap_or(after_scheme); // strip path
    let host = host.split(':').next().unwrap_or(host); // strip port
    host == "localhost"
        || host == "127.0.0.1"
        || host == "[::1]"
        || host == "tauri.localhost"
        || host.ends_with(".localhost")
}

// ── Local operator control (v3.79.20) ───────────────────────────────────────
//
// A narrow, authenticated surface on the EXISTING loopback server. It is
// disabled unless `GUNNARS_OPERATOR_TOKEN` is set; every request must carry
// `Authorization: Bearer <token>`. A turn runs through the renderer's ONE chat
// flow (see `renderer_bridge::run_turn_via_renderer`) — the endpoint never calls
// a mutation command, executes SQL, a shell, or an arbitrary tool.

/// The configured operator token, or `None` when the surface is disabled.
fn operator_token() -> Option<String> {
    std::env::var("GUNNARS_OPERATOR_TOKEN")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// Constant-time comparison so a bad token leaks no length/prefix information.
///
/// Both sides are hashed to a fixed 32-byte SHA-256 digest first: the previous
/// implementation returned early on a length mismatch, which leaks the expected
/// token's length, and its byte loop only ran over equal-length inputs. Two
/// digests are always the same length, so the comparison below is over a fixed
/// representation and never branches on the input. Uses the crate's existing
/// `sha2` dependency — no hand-rolled primitive.
fn token_matches(provided: &str, expected: &str) -> bool {
    let a = Sha256::digest(provided.as_bytes());
    let b = Sha256::digest(expected.as_bytes());
    let mut diff = 0u8;
    for i in 0..a.len() {
        diff |= a[i] ^ b[i];
    }
    diff == 0
}

/// Bounded, in-memory registry of completed turns so `GET /atlas/turn/:id` can
/// return the same result. Never persisted; the last 50 are retained.
const OPERATOR_TURN_LIMIT: usize = 50;
static OPERATOR_TURNS: Lazy<Mutex<(Vec<String>, HashMap<String, serde_json::Value>)>> =
    Lazy::new(|| Mutex::new((Vec::new(), HashMap::new())));

fn remember_turn(id: &str, value: serde_json::Value) {
    if let Ok(mut guard) = OPERATOR_TURNS.lock() {
        let (order, map) = &mut *guard;
        order.push(id.to_string());
        map.insert(id.to_string(), value);
        while order.len() > OPERATOR_TURN_LIMIT {
            let old = order.remove(0);
            map.remove(&old);
        }
    }
}

#[derive(Debug, Deserialize)]
struct OperatorTurnBody {
    message: String,
    #[serde(rename = "conversationId")]
    conversation_id: Option<String>,
    #[serde(rename = "projectId")]
    project_id: Option<String>,
}

/// POST /atlas/turn — run one Atlas turn through the app's own chat pipeline.
async fn handle_operator_atlas_turn(
    body: axum::body::Bytes,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let parsed: OperatorTurnBody = serde_json::from_slice(&body).map_err(|e| {
        (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": format!("Invalid JSON body: {}", e) })),
        )
    })?;
    if parsed.message.trim().is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "message is required" })),
        ));
    }

    let id = Uuid::new_v4().to_string();
    let result = crate::renderer_bridge::run_turn_via_renderer(
        &parsed.message,
        parsed.conversation_id.clone(),
        parsed.project_id.clone(),
        "operator",
    )
    .await
    .map_err(|e| {
        (
            StatusCode::BAD_GATEWAY,
            Json(serde_json::json!({ "error": e })),
        )
    })?;

    let mut response = serde_json::json!({
        "id": id,
        "message": parsed.message,
        "conversationId": parsed.conversation_id,
        "projectId": parsed.project_id,
    });
    if let Some(obj) = response.as_object_mut() {
        if let Some(inner) = result.as_object() {
            for (k, v) in inner {
                obj.insert(k.clone(), v.clone());
            }
        }
    }
    remember_turn(&id, response.clone());
    Ok((StatusCode::OK, Json(response)))
}

/// GET /atlas/turn/:id — the stored result of a completed turn.
async fn handle_operator_turn_status(
    Path(id): Path<String>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let found = OPERATOR_TURNS
        .lock()
        .ok()
        .and_then(|guard| guard.1.get(&id).cloned());
    match found {
        Some(value) => Ok((StatusCode::OK, Json(value))),
        None => Err((
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "No such turn on this instance." })),
        )),
    }
}

/// True when the request's Host is absent or names loopback — the ONE
/// DNS-rebinding defence, shared by the notebook and operator auth layers.
fn host_is_loopback_or_absent(request: &Request<Body>) -> bool {
    let host = request
        .headers()
        .get("host")
        .and_then(|h| h.to_str().ok())
        .unwrap_or("");
    if host.is_empty() {
        return true;
    }
    let host_name = host.split(':').next().unwrap_or(host).trim();
    matches!(host_name, "localhost" | "127.0.0.1" | "[::1]" | "::1")
        || host_name.ends_with(".localhost")
}

/// Authentication for the operator surface.
///
/// Disabled (no token configured) answers 404 so the surface is invisible by
/// default. Otherwise a missing/incorrect Bearer token answers 401 and the
/// request never reaches a handler. The token is never echoed or logged.
async fn operator_auth_middleware(request: Request<Body>, next: Next) -> Response {
    if !host_is_loopback_or_absent(&request) {
        return Response::builder()
            .status(StatusCode::FORBIDDEN)
            .body(Body::from(
                r#"{"error": "This endpoint is loopback-only. Address it as http://127.0.0.1:9001."}"#,
            ))
            .unwrap();
    }
    let expected = match operator_token() {
        Some(t) => t,
        None => {
            return Response::builder()
                .status(StatusCode::NOT_FOUND)
                .body(Body::from(r#"{"error": "Not found"}"#))
                .unwrap();
        }
    };
    let provided = request
        .headers()
        .get("authorization")
        .and_then(|h| h.to_str().ok())
        .and_then(|h| h.strip_prefix("Bearer "));
    match provided {
        Some(token) if token_matches(token, &expected) => next.run(request).await,
        _ => Response::builder()
            .status(StatusCode::UNAUTHORIZED)
            .body(Body::from(
                r#"{"error": "Missing or invalid operator token."}"#,
            ))
            .unwrap(),
    }
}

/// Build the router. Extracted from `start()` so tests can drive the real
/// middleware stack (`tower::ServiceExt::oneshot`) without binding a socket.
///
/// Route split, corrected from the pre-F5-fix version: this used to be
/// "public = health/models/dashboard/the four direct-integration writes,
/// protected = the three chat/analyze writes" — which is a read/write split
/// in name only, since four of the seven writes carried no middleware at
/// all. It is now genuinely read vs. write: `public_routes` is exactly the
/// three GET, no-side-effect endpoints; every route that mutates state is in
/// `write_routes` and passes through BOTH layers below, regardless of which
/// handler implements it. A new write route joins `write_routes` and is
/// protected by construction — it cannot be added to the public group by
/// accident the way the four direct endpoints were.
fn build_router() -> Router {
    let public_routes = Router::new()
        .route("/health", get(health))
        .route("/v1/models", get(list_models))
        .route("/v1/dashboard", get(handle_dashboard));

    // Every state-mutating route, one group, two layers applied to all of
    // them uniformly: `require_json_content_type` (outer — cheap, no DB,
    // closes the CORS-simple-request bypass regardless of auth state) then
    // `api_auth_middleware` (inner — the optional Bearer-token check).
    let write_routes = Router::new()
        .route(
            "/v1/notebook/chat/completions",
            post(handle_notebook_chat_completions),
        )
        .route("/v1/notebook/analyze", post(handle_catchup_analysis))
        .route("/v1/tasks", post(handle_direct_task_create))
        .route("/v1/notes", post(handle_direct_note_create))
        .route("/v1/transmittals", post(handle_transmittal_create))
        .route("/v1/email-register", post(handle_email_register))
        .layer(axum::middleware::from_fn(api_auth_middleware))
        .layer(axum::middleware::from_fn(require_json_content_type));

    // v3.79.20 — local operator control. Disabled by default (the middleware
    // answers 404 until `GUNNARS_OPERATOR_TOKEN` is set) and token-gated when
    // enabled. Routed through the renderer's ONE chat flow.
    let operator_routes = Router::new()
        .route("/atlas/turn", post(handle_operator_atlas_turn))
        .route("/atlas/turn/:id", get(handle_operator_turn_status))
        .layer(axum::middleware::from_fn(require_json_content_type))
        .layer(axum::middleware::from_fn(operator_auth_middleware));

    let app = public_routes.merge(write_routes).merge(operator_routes);

    // CORS: allow ONLY local origins — the Tauri WebView (http://tauri.localhost),
    // the dev server (http://localhost:*), and anything served from localhost/127.0.0.1.
    // This unblocks a local browser fetch()/preflight while NOT exposing the
    // local API to arbitrary internet origins: a malicious site the user visits while
    // the app is open must not be able to write through this API. The badge's primary
    // path is IPC (api_health_check) which needs no CORS at all; this only gates
    // browser callers. Non-browser local callers (Telegram's own `reqwest`
    // client, curl) are never subject to CORS — it is a browser-only mechanism — so
    // this layer, and `require_json_content_type` above, change nothing for them.
    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(|origin: &axum::http::HeaderValue, _parts| {
            origin.to_str().map(is_local_origin).unwrap_or(false)
        }))
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::OPTIONS,
        ])
        .allow_headers(tower_http::cors::Any);

    app.layer(cors)
}

pub async fn start(app: tauri::AppHandle) {
    set_app_handle(app.clone());
    let _app = Arc::new(app);

    let app = build_router();
    let addr = "127.0.0.1:9001";

    // Retry binding up to 30 times with 2-second delays (60 seconds total)
    // Windows TIME_WAIT state can last 30-120 seconds after process shutdown
    // We need to wait long enough to catch the port when it becomes available
    let mut listener = None;
    for attempt in 1..=30 {
        match tokio::net::TcpListener::bind(addr).await {
            Ok(l) => {
                listener = Some(l);
                println!("[ApiServer] Listening on http://{}", addr);
                break;
            }
            Err(e) if attempt < 30 => {
                if attempt % 5 == 1 {
                    // Log every 5th attempt to reduce spam
                    eprintln!(
                        "[ApiServer] Failed to bind to {} (attempt {}/30): {} — retrying...",
                        addr, attempt, e
                    );
                }
                tokio::time::sleep(tokio::time::Duration::from_secs(2)).await;
            }
            Err(e) => {
                eprintln!(
                    "[ApiServer] Failed to bind to {} after {} attempts: {} — server disabled",
                    addr, attempt, e
                );
            }
        }
    }

    if let Some(listener) = listener {
        if let Err(e) = axum::serve(listener, app).await {
            eprintln!("[ApiServer] Server error: {}", e);
        }
    }
}

#[cfg(test)]
mod security_tests {
    //! Stage 2A (F5) — drives the REAL router built by `build_router()`
    //! through `tower::ServiceExt::oneshot`, exercising the actual CORS,
    //! content-type and auth middleware stack rather than unit-testing
    //! `api_auth_middleware` in isolation. Each test's DB assertion checks
    //! the row that was or was not written, not just the HTTP status.
    //!
    //! `GUNNARS_API_KEY` is a process-global env var, so — same reason
    //! `coordination_full_round_trip` in `commands/registers.rs` must run
    //! serially — this module requires `--test-threads=1`
    //! (`CLAUDE.md`'s mandated cargo-test invocation already sets this).
    //! Every test clears the var on exit so it cannot leak into another test.
    use super::*;
    use crate::database;
    use axum::http::{header, Request};
    use tower::ServiceExt;

    const PROJECT_ID: &str = "aaaaaaaa-1111-4111-8111-111111111111";

    fn init_test_db(name: &str) {
        let path_buf = std::env::temp_dir().join(format!("gn_api_sec_{}_{}.db", name, std::process::id()));
        let path = path_buf.to_str().unwrap();
        let _ = std::fs::remove_file(path);
        database::init_database(path).expect("init db");
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.execute(
            "INSERT OR IGNORE INTO projects (id, name, status, created_at, updated_at) VALUES (?1,'Test','active',0,0)",
            rusqlite::params![PROJECT_ID],
        ).unwrap();
    }

    fn task_count() -> i64 {
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.query_row("SELECT COUNT(*) FROM tasks", [], |r| r.get(0)).unwrap_or(-1)
    }

    fn task_json_body() -> String {
        serde_json::json!({"project_id": PROJECT_ID, "title": "from the security drill"}).to_string()
    }

    /// v3.79.20 LOW-1 — the operator token comparison is constant-time over a
    /// fixed representation. The old byte loop returned early on a length
    /// mismatch (leaking the token length); hashing both sides to a fixed
    /// 32-byte digest removes that branch. Behaviour is otherwise identical.
    #[test]
    fn token_comparison_is_exact_and_length_independent() {
        assert!(token_matches("correct-horse", "correct-horse"));
        assert!(!token_matches("wrong-token", "correct-horse"));
        // A correct PREFIX of a different length must not match.
        assert!(!token_matches("correct", "correct-horse"));
        // A longer string that shares a prefix must not match.
        assert!(!token_matches("correct-horse-battery", "correct-horse"));
        // Empty against a real token never matches.
        assert!(!token_matches("", "correct-horse"));
        // Icelandic/multi-byte input is compared byte-exact.
        assert!(token_matches("lykilorð-á-íslensku", "lykilorð-á-íslensku"));
    }

    /// Case 1b - a DNS-rebinding request is refused by the Host check.
    ///
    /// The socket is bound to loopback, so a remote machine cannot connect; a
    /// page in the user's browser can, and DNS rebinding is how that becomes
    /// same-origin: the attacker's name resolves to 127.0.0.1 and the browser
    /// sends that name as `Host`. Without this check the only barrier on the
    /// write routes would be the origin check.
    #[tokio::test]
    async fn a_non_loopback_host_is_refused_and_writes_nothing() {
        init_test_db("rebind");
        std::env::remove_var("GUNNARS_API_KEY");
        let before = task_count();

        let req = Request::builder()
            .method("POST")
            .uri("/v1/tasks")
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::HOST, "evil.example")
            .body(Body::from(task_json_body()))
            .unwrap();
        let resp = build_router().oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::FORBIDDEN);
        assert_eq!(task_count(), before, "a rebound Host must not write a row");

        // and a loopback Host is still served, so the check is not a blanket ban
        let ok = Request::builder()
            .method("POST")
            .uri("/v1/tasks")
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::HOST, "127.0.0.1:9001")
            .body(Body::from(task_json_body()))
            .unwrap();
        let ok_resp = build_router().oneshot(ok).await.unwrap();
        assert_eq!(ok_resp.status(), StatusCode::CREATED);
        assert_eq!(task_count(), before + 1);
    }
    /// Case 1 — valid authenticated request succeeds, and the row is real.
    #[tokio::test]
    async fn valid_authenticated_json_request_succeeds() {
        init_test_db("valid_auth");
        std::env::set_var("GUNNARS_API_KEY", "test-secret-key");
        let before = task_count();

        let req = Request::builder()
            .method("POST")
            .uri("/v1/tasks")
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::AUTHORIZATION, "Bearer test-secret-key")
            .body(Body::from(task_json_body()))
            .unwrap();
        let resp = build_router().oneshot(req).await.unwrap();

        assert_eq!(resp.status(), StatusCode::CREATED);
        assert_eq!(task_count(), before + 1, "the row was actually written, not just a 201");
        std::env::remove_var("GUNNARS_API_KEY");
    }

    /// Case 2 — missing credential fails, and nothing is written.
    #[tokio::test]
    async fn missing_credential_is_rejected_and_writes_nothing() {
        init_test_db("missing_cred");
        std::env::set_var("GUNNARS_API_KEY", "test-secret-key");
        let before = task_count();

        let req = Request::builder()
            .method("POST")
            .uri("/v1/tasks")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(task_json_body()))
            .unwrap();
        let resp = build_router().oneshot(req).await.unwrap();

        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
        assert_eq!(task_count(), before, "no row written on a rejected request");
        std::env::remove_var("GUNNARS_API_KEY");
    }

    /// Case 3 — invalid credential fails, and nothing is written.
    #[tokio::test]
    async fn invalid_credential_is_rejected_and_writes_nothing() {
        init_test_db("invalid_cred");
        std::env::set_var("GUNNARS_API_KEY", "test-secret-key");
        let before = task_count();

        let req = Request::builder()
            .method("POST")
            .uri("/v1/tasks")
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::AUTHORIZATION, "Bearer wrong-key")
            .body(Body::from(task_json_body()))
            .unwrap();
        let resp = build_router().oneshot(req).await.unwrap();

        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
        assert_eq!(task_count(), before);
        std::env::remove_var("GUNNARS_API_KEY");
    }

    /// Case 4/5 — the actual F5/E4 regression: a cross-origin-style
    /// `text/plain` write must not execute, WITH auth configured...
    #[tokio::test]
    async fn text_plain_content_type_cannot_bypass_auth() {
        init_test_db("text_plain_auth");
        std::env::set_var("GUNNARS_API_KEY", "test-secret-key");
        let before = task_count();

        let req = Request::builder()
            .method("POST")
            .uri("/v1/tasks")
            .header(header::CONTENT_TYPE, "text/plain")
            .body(Body::from(task_json_body()))
            .unwrap();
        let resp = build_router().oneshot(req).await.unwrap();

        assert_eq!(resp.status(), StatusCode::UNSUPPORTED_MEDIA_TYPE);
        assert_eq!(task_count(), before, "the E4 exploit path must not create a row");
        std::env::remove_var("GUNNARS_API_KEY");
    }

    /// ...and WITHOUT auth configured — this is the case that actually
    /// matters, since `get_api_key_from_settings()` has no UI/IPC path for a
    /// real user to set it, so every shipped install runs with auth off.
    #[tokio::test]
    async fn text_plain_content_type_cannot_bypass_when_auth_is_disabled() {
        init_test_db("text_plain_noauth");
        std::env::remove_var("GUNNARS_API_KEY");
        let before = task_count();

        let req = Request::builder()
            .method("POST")
            .uri("/v1/tasks")
            .header(header::CONTENT_TYPE, "text/plain")
            .body(Body::from(task_json_body()))
            .unwrap();
        let resp = build_router().oneshot(req).await.unwrap();

        assert_eq!(resp.status(), StatusCode::UNSUPPORTED_MEDIA_TYPE);
        assert_eq!(task_count(), before, "no API key configured must not mean no content-type gate");
    }

    /// Case 6 — another representative write route, proving the fix is
    /// centralized (both layers apply to `write_routes` as a whole) rather
    /// than a patch aimed only at `/v1/tasks`.
    #[tokio::test]
    async fn text_plain_content_type_cannot_bypass_on_a_different_route() {
        init_test_db("text_plain_other_route");
        std::env::remove_var("GUNNARS_API_KEY");

        let body = serde_json::json!({
            "project_id": PROJECT_ID, "subject": "test", "sender_name": "x", "body": "y"
        }).to_string();
        let req = Request::builder()
            .method("POST")
            .uri("/v1/email-register")
            .header(header::CONTENT_TYPE, "text/plain")
            .body(Body::from(body))
            .unwrap();
        let resp = build_router().oneshot(req).await.unwrap();

        assert_eq!(resp.status(), StatusCode::UNSUPPORTED_MEDIA_TYPE);
    }

    /// Case 7 — API-key-disabled mode still behaves per its documented
    /// intent: a genuine local JSON caller with no key configured succeeds.
    /// The fix must not turn "no key configured" into "nothing works".
    #[tokio::test]
    async fn no_api_key_configured_still_allows_a_genuine_json_write() {
        init_test_db("no_key_genuine");
        std::env::remove_var("GUNNARS_API_KEY");
        let before = task_count();

        let req = Request::builder()
            .method("POST")
            .uri("/v1/tasks")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(task_json_body()))
            .unwrap();
        let resp = build_router().oneshot(req).await.unwrap();

        assert_eq!(resp.status(), StatusCode::CREATED);
        assert_eq!(task_count(), before + 1);
    }

    /// Sanity: the genuinely public, read-only routes are untouched by
    /// either new layer (they were never in `write_routes`).
    #[tokio::test]
    async fn public_read_routes_still_need_no_auth_or_content_type() {
        std::env::remove_var("GUNNARS_API_KEY");
        let req = Request::builder().method("GET").uri("/health").body(Body::empty()).unwrap();
        let resp = build_router().oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
    }

    /// Stage 2B checklist item — "mutations reachable through GET or
    /// unexpected methods": a write route only ever dispatches its
    /// registered method. axum's router itself refuses an unregistered
    /// method/path combination; this proves it rather than assuming it.
    #[tokio::test]
    async fn wrong_http_method_on_a_write_route_is_not_dispatched() {
        let req = Request::builder().method("GET").uri("/v1/tasks").body(Body::empty()).unwrap();
        let resp = build_router().oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::METHOD_NOT_ALLOWED);
    }

    /// Stage 2B checklist item — "incomplete OPTIONS/preflight behavior":
    /// proves the CORS layer's origin check actually governs the preflight
    /// response, not merely that the source code says it should. A foreign
    /// origin's preflight gets no Access-Control-Allow-Origin header, which
    /// is what makes a browser refuse to send the real cross-origin request
    /// at all — the mechanism the Stage 2A content-type fix depends on.
    #[tokio::test]
    async fn cors_preflight_denies_a_foreign_origin_and_allows_a_local_one() {
        let foreign = Request::builder()
            .method("OPTIONS")
            .uri("/v1/tasks")
            .header(header::ORIGIN, "https://evil.example.com")
            .header("access-control-request-method", "POST")
            .header("access-control-request-headers", "content-type")
            .body(Body::empty())
            .unwrap();
        let resp = build_router().oneshot(foreign).await.unwrap();
        assert!(
            resp.headers().get("access-control-allow-origin").is_none(),
            "a foreign origin's preflight must not be approved"
        );

        let local = Request::builder()
            .method("OPTIONS")
            .uri("/v1/tasks")
            .header(header::ORIGIN, "http://tauri.localhost")
            .header("access-control-request-method", "POST")
            .header("access-control-request-headers", "content-type")
            .body(Body::empty())
            .unwrap();
        let resp = build_router().oneshot(local).await.unwrap();
        assert_eq!(
            resp.headers().get("access-control-allow-origin").map(|v| v.to_str().unwrap()),
            Some("http://tauri.localhost"),
            "the legitimate in-app origin's preflight must be approved"
        );
    }

    /// 3.79.15 — the retired legacy `/v1/chat/completions` route is gone.
    ///
    /// This proves the removal at the ROUTER, not merely in the source: an
    /// unregistered path returns 404. It also pins that the surviving Atlas
    /// route on the same server is still routed — an empty message list is
    /// refused by the handler (400), which a missing route could not produce,
    /// and which needs neither the renderer bridge nor a model call.
    #[tokio::test]
    async fn the_retired_legacy_chat_route_is_gone_but_the_notebook_route_survives() {
        init_test_db("legacy_route_removed");
        std::env::remove_var("GUNNARS_API_KEY");

        let gone = Request::builder()
            .method("POST")
            .uri("/v1/chat/completions")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(serde_json::json!({ "messages": [] }).to_string()))
            .unwrap();
        let resp = build_router().oneshot(gone).await.unwrap();
        assert_eq!(resp.status(), StatusCode::NOT_FOUND, "the removed legacy chat route must 404");

        let alive = Request::builder()
            .method("POST")
            .uri("/v1/notebook/chat/completions")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(serde_json::json!({ "messages": [] }).to_string()))
            .unwrap();
        let resp = build_router().oneshot(alive).await.unwrap();
        assert_eq!(resp.status(), StatusCode::BAD_REQUEST, "the Atlas notebook route must still be routed");
    }
}

#[cfg(test)]
mod project_reference_tests {
    //! Stage 2B — found while inventorying the API surface: all four
    //! direct-integration handlers resolved `project_id` through
    //! `project_get_by_name`, which did a substring `LIKE '%name%'` match
    //! with `LIMIT 1` and no ambiguity check, and then — if resolution
    //! failed entirely — fell back to using the caller's raw, unresolved
    //! string AS the project id, silently orphaning the new row. Same
    //! `--test-threads=1` requirement as `security_tests` above (shared
    //! global DB connection, not an env var this time, but the repo
    //! convention already covers it).
    use super::*;
    use crate::database;
    use axum::http::{header, Request};
    use tower::ServiceExt;

    const PROJECT_A: &str = "aaaaaaaa-1111-4111-8111-111111111111";
    const PROJECT_B: &str = "bbbbbbbb-2222-4222-8222-222222222222";
    const GHOST_UUID: &str = "ffffffff-9999-4999-8999-999999999999";

    /// Two projects, one of whose full name contains the other's — the
    /// specific shape that made the old `LIKE '%name%'` query dangerous
    /// even for a well-formed, real reference.
    fn init_two_project_db(name: &str) {
        let path_buf = std::env::temp_dir().join(format!("gn_proj_ref_{}_{}.db", name, std::process::id()));
        let path = path_buf.to_str().unwrap();
        let _ = std::fs::remove_file(path);
        database::init_database(path).expect("init db");
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.execute(
            "INSERT INTO projects (id, name, status, created_at, updated_at) VALUES (?1,'Menningarhúsið í Skagafirði','active',0,0)",
            rusqlite::params![PROJECT_A],
        ).unwrap();
        conn.execute(
            "INSERT INTO projects (id, name, status, created_at, updated_at) VALUES (?1,'Ölgerðin','active',0,0)",
            rusqlite::params![PROJECT_B],
        ).unwrap();
    }

    fn tasks_in(project_id: &str) -> i64 {
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.query_row(
            "SELECT COUNT(*) FROM tasks WHERE project_id = ?1",
            rusqlite::params![project_id],
            |r| r.get(0),
        ).unwrap_or(-1)
    }

    fn total_tasks() -> i64 {
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.query_row("SELECT COUNT(*) FROM tasks", [], |r| r.get(0)).unwrap_or(-1)
    }

    async fn post_task(body: serde_json::Value) -> axum::http::Response<Body> {
        let req = Request::builder()
            .method("POST")
            .uri("/v1/tasks")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        build_router().oneshot(req).await.unwrap()
    }

    /// Case: an exact UUID reference to one of two real projects lands in
    /// exactly that project, not the other.
    #[tokio::test]
    async fn exact_uuid_reference_lands_in_the_named_project_only() {
        init_two_project_db("exact_uuid");
        let resp = post_task(serde_json::json!({"project_id": PROJECT_A, "title": "x"})).await;
        assert_eq!(resp.status(), StatusCode::CREATED);
        assert_eq!(tasks_in(PROJECT_A), 1);
        assert_eq!(tasks_in(PROJECT_B), 0, "must not also/instead land in the other real project");
    }

    /// Case: an exact NAME reference to one of two real projects lands in
    /// exactly that project.
    #[tokio::test]
    async fn exact_name_reference_lands_in_the_named_project_only() {
        init_two_project_db("exact_name");
        let resp = post_task(serde_json::json!({"project_id": "Ölgerðin", "title": "x"})).await;
        assert_eq!(resp.status(), StatusCode::CREATED);
        assert_eq!(tasks_in(PROJECT_B), 1);
        assert_eq!(tasks_in(PROJECT_A), 0);
    }

    /// Case: a name that matches NO project exactly is refused — never
    /// falls back to writing the raw string in as a fabricated project id.
    #[tokio::test]
    async fn nonexistent_project_name_is_refused_not_orphaned() {
        init_two_project_db("nonexistent_name");
        let resp = post_task(serde_json::json!({"project_id": "Ghost Project", "title": "x"})).await;
        assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
        assert_eq!(total_tasks(), 0, "no orphaned row with a fabricated project_id");
    }

    /// Case: a syntactically UUID-shaped id that does not exist is refused
    /// — the pre-fix code never even checked existence for the UUID path.
    #[tokio::test]
    async fn nonexistent_uuid_shaped_id_is_refused_not_orphaned() {
        init_two_project_db("nonexistent_uuid");
        let resp = post_task(serde_json::json!({"project_id": GHOST_UUID, "title": "x"})).await;
        assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
        assert_eq!(total_tasks(), 0);
    }

    /// The actual regression: a reference that is a real SUBSTRING of an
    /// existing project's name, but not an exact match to any project,
    /// used to silently resolve via `LIKE '%name%'` instead of being
    /// refused. "Menningarhúsið" is not the full stored name
    /// ("Menningarhúsið í Skagafirði") of either project.
    #[tokio::test]
    async fn partial_project_name_no_longer_silently_resolves() {
        init_two_project_db("partial_name");
        let resp = post_task(serde_json::json!({"project_id": "Menningarhúsið", "title": "x"})).await;
        assert_eq!(resp.status(), StatusCode::BAD_REQUEST, "a partial name must be refused, not guessed");
        assert_eq!(total_tasks(), 0);
    }

    /// project_id absent entirely is refused the same way as unresolvable —
    /// task/transmittal/email-register all require a project (unlike notes).
    #[tokio::test]
    async fn empty_project_id_is_refused_for_task_create() {
        init_two_project_db("empty_id");
        let resp = post_task(serde_json::json!({"project_id": "", "title": "x"})).await;
        assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
        assert_eq!(total_tasks(), 0);
    }
}

#[cfg(test)]
mod default_project_injection_tests {
    //! FINAL_READINESS_AUDIT.md F-1b, closure pass — the Telegram/Catch-Up
    //! endpoints (`handle_notebook_chat_completions`, `handle_catchup_analysis`)
    //! used to fill a missing `projectId` with `get_or_create_default_project()`
    //! (the alphabetically-first project) BEFORE the renderer's own safe
    //! resolver ever saw the call. `handle_notebook_chat_completions` no longer
    //! injects anything at all — it has no trusted project source. Catch-Up
    //! still has one (`AnalyzeRequest.project_id`, an explicit value the
    //! caller supplied), gated by `args_reference_a_project`: the function this
    //! module tests directly.
    //!
    //! `execute_via_renderer` needs a live renderer to answer, which a plain
    //! `cargo test` has none of (`get_app_handle()` returns `None` and the call
    //! fails immediately) — so the end-to-end "did the right project id reach
    //! SQLite" proof lives in the native E2E suite
    //! (`.e2e-tauri/atlas-e2e.mjs`), which drives the real HTTP endpoint against
    //! the real renderer. What IS unit-testable, deterministically and without
    //! a renderer, is the gating decision itself.
    use super::*;

    #[test]
    fn a_block_with_no_project_reference_at_all_may_receive_the_injected_id() {
        assert!(!args_reference_a_project(&serde_json::json!({ "title": "x" })));
    }

    #[test]
    fn an_explicit_project_name_must_never_be_overridden() {
        // The exact shape of the live bug: the model named a project by
        // `_projectName` and the Rust side injected a DIFFERENT project's id
        // over it because only `projectId` was checked for emptiness.
        assert!(args_reference_a_project(&serde_json::json!({
            "title": "x", "_projectName": "Hverfisgata 12"
        })));
    }

    #[test]
    fn the_legacy_project_name_field_is_also_respected() {
        assert!(args_reference_a_project(&serde_json::json!({
            "title": "x", "projectName": "Hverfisgata 12"
        })));
    }

    #[test]
    fn an_explicit_project_id_must_never_be_overridden() {
        assert!(args_reference_a_project(&serde_json::json!({
            "title": "x", "projectId": "aaaaaaaa-1111-4111-8111-111111111111"
        })));
    }

    #[test]
    fn a_blank_or_whitespace_only_reference_does_not_count_as_one() {
        assert!(!args_reference_a_project(&serde_json::json!({
            "title": "x", "projectId": "", "_projectName": "   "
        })));
    }

    #[test]
    fn a_non_string_project_field_does_not_count_as_a_reference() {
        // Defends against a malformed action block crashing the check —
        // treated as absent, never as a panic.
        assert!(!args_reference_a_project(&serde_json::json!({
            "title": "x", "projectId": null
        })));
    }
}

#[cfg(test)]
mod claim_verification_fallback_tests {
    //! Stage-4 remediation C1 — the fail-closed composition.
    //!
    //! When the ONE claim verifier is UNAVAILABLE, `handle_notebook_chat_completions`
    //! rebuilds its reply from application truth. These pin the deterministic
    //! wording and the count extraction. The end-to-end proof through the REAL
    //! HTTP endpoint (with the verifier forced unavailable) lives in
    //! `.e2e-tauri/atlas-stage4-failure-recovery.mjs`.
    use super::*;

    fn outcome(result: serde_json::Value) -> serde_json::Value {
        // The shape `count_action_truth` receives is a ToolResult:
        // `{ content, metadata: { outcome } }` (the caller passes `&action_entry["result"]`).
        serde_json::json!({ "metadata": { "outcome": result } })
    }

    #[test]
    fn a_verified_write_counts_one_change_and_a_read_counts_none() {
        assert_eq!(
            count_action_truth(&outcome(serde_json::json!({ "status": "success", "code": "OK" }))),
            (1, 0)
        );
        // A read "success" changes nothing and must never vouch for a change.
        assert_eq!(
            count_action_truth(&outcome(
                serde_json::json!({ "status": "success", "code": "NO_WRITE_REQUEST" })
            )),
            (0, 0)
        );
    }

    #[test]
    fn a_partial_batch_reports_its_applied_count_and_failures() {
        let result = serde_json::json!({
            "metadata": {
                "outcome": {
                    "status": "partial",
                    "code": "PARTIAL_APPLY",
                    "actualEffects": { "appliedCount": 2 }
                },
                "workflowApply": { "results": [
                    { "status": "applied" }, { "status": "applied" }, { "status": "failed" }
                ] }
            }
        });
        assert_eq!(count_action_truth(&result), (2, 1));
    }

    #[test]
    fn a_refused_or_unknown_outcome_counts_nothing_as_applied() {
        for status in ["refused", "not_found", "ambiguous", "stale", "conflict", "failed", "unavailable", "unknown", ""] {
            let result = outcome(serde_json::json!({ "status": status, "code": "UNKNOWN" }));
            assert_eq!(count_action_truth(&result), (0, 0), "status {status}");
        }
    }

    #[test]
    fn reply_language_follows_the_setting_then_the_users_own_words() {
        assert!(reply_is_icelandic("is", "anything at all"));
        assert!(!reply_is_icelandic("en", "Uppfærðu þessa áhættu."));
        assert!(reply_is_icelandic("auto", "Uppfærðu þessa áhættu."));
        assert!(!reply_is_icelandic("auto", "Update this task."));
    }

    #[test]
    fn no_verified_change_reports_no_change_confirmed_and_no_model_prose() {
        // CASE 1 — a bare false claim with no actions. The raw model sentence is
        // NEVER passed to this function, so the only text is application truth.
        let text = claim_verification_unavailable_reply(false, 0, 0, &[]);
        assert!(text.contains("couldn't verify the execution claims"));
        assert!(text.contains("No change is confirmed."));
        assert!(!text.contains("updated"));
    }

    #[test]
    fn verified_changes_are_reported_and_never_denied() {
        // CASE 2/3 — application truth survives. It must NOT say "nothing
        // changed" and must NOT echo any broader model claim (none is passed).
        let text = claim_verification_unavailable_reply(false, 2, 0, &[]);
        assert!(text.contains("confirmed 2 successful change(s)"));
        assert!(!text.contains("Nothing was changed."));
        assert!(!text.contains("No change is confirmed."));
        // CASE 3 — partial: the refusal count is stated exactly.
        let partial = claim_verification_unavailable_reply(false, 2, 1, &[]);
        assert!(partial.contains("confirmed 2 successful change(s)"));
        assert!(partial.contains("1 action(s) were refused or failed."));
    }

    #[test]
    fn a_refusal_keeps_its_app_authored_truth() {
        // CASE 5 — the model said "Updated successfully" but the write was
        // refused. The app-authored refusal notice is preserved verbatim.
        let notice = "⚠️ Some actions failed:\n• update_task: No task matching \"x\". Nothing was changed."
            .to_string();
        let text = claim_verification_unavailable_reply(false, 0, 1, &[notice.clone()]);
        assert!(text.contains("1 action(s) were refused or failed."));
        assert!(text.contains("Nothing was changed."));
        assert!(!text.contains("No change is confirmed."));
    }

    #[test]
    fn the_fallback_is_written_in_the_users_language() {
        let is = claim_verification_unavailable_reply(true, 0, 0, &[]);
        assert!(is.contains("Engin breyting er staðfest."));
        assert!(!is.contains("No change"));
    }
}

#[cfg(test)]
mod operator_security_tests {
    //! v3.79.20 — the local operator surface through the REAL router.
    //!
    //! `GUNNARS_OPERATOR_TOKEN` is a process-global env var, so (like
    //! `security_tests`) this module requires `--test-threads=1`. Every test
    //! clears the var so it cannot leak.
    use super::*;
    use axum::http::{header, Request};
    use tower::ServiceExt;

    fn req(method: &str, uri: &str, token: Option<&str>, host: Option<&str>) -> Request<Body> {
        let mut b = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::CONTENT_TYPE, "application/json");
        if let Some(h) = host {
            b = b.header(header::HOST, h);
        }
        if let Some(t) = token {
            b = b.header(header::AUTHORIZATION, format!("Bearer {}", t));
        }
        b.body(Body::empty()).unwrap()
    }

    #[tokio::test]
    async fn operator_is_disabled_by_default() {
        std::env::remove_var("GUNNARS_OPERATOR_TOKEN");
        let resp = build_router()
            .oneshot(req("POST", "/atlas/turn", None, Some("127.0.0.1:9001")))
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::NOT_FOUND);
        std::env::remove_var("GUNNARS_OPERATOR_TOKEN");
    }

    #[tokio::test]
    async fn operator_requires_a_token() {
        std::env::set_var("GUNNARS_OPERATOR_TOKEN", "op-secret");
        let missing = build_router()
            .oneshot(req("POST", "/atlas/turn", None, Some("127.0.0.1:9001")))
            .await
            .unwrap();
        assert_eq!(missing.status(), StatusCode::UNAUTHORIZED);
        let bad = build_router()
            .oneshot(req("POST", "/atlas/turn", Some("wrong"), Some("127.0.0.1:9001")))
            .await
            .unwrap();
        assert_eq!(bad.status(), StatusCode::UNAUTHORIZED);
        std::env::remove_var("GUNNARS_OPERATOR_TOKEN");
    }

    #[tokio::test]
    async fn operator_rejects_a_non_loopback_host() {
        std::env::set_var("GUNNARS_OPERATOR_TOKEN", "op-secret");
        let resp = build_router()
            .oneshot(req("POST", "/atlas/turn", Some("op-secret"), Some("evil.example")))
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::FORBIDDEN);
        std::env::remove_var("GUNNARS_OPERATOR_TOKEN");
    }

    #[tokio::test]
    async fn a_valid_token_reaches_the_turn_handler() {
        std::env::set_var("GUNNARS_OPERATOR_TOKEN", "op-secret");
        // No app handle exists in a unit test, so the bridge itself fails — but
        // AUTH passed, which is the property under test: not 401/403/404.
        let resp = build_router()
            .oneshot(req("POST", "/atlas/turn", Some("op-secret"), Some("127.0.0.1:9001")))
            .await
            .unwrap();
        assert!(
            resp.status() != StatusCode::UNAUTHORIZED
                && resp.status() != StatusCode::FORBIDDEN
                && resp.status() != StatusCode::NOT_FOUND,
            "auth should have passed, got {}",
            resp.status()
        );
        std::env::remove_var("GUNNARS_OPERATOR_TOKEN");
    }

    #[tokio::test]
    async fn health_stays_public() {
        std::env::remove_var("GUNNARS_OPERATOR_TOKEN");
        let resp = build_router()
            .oneshot(req("GET", "/health", None, Some("127.0.0.1:9001")))
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
    }
}

#[cfg(test)]
mod catchup_outcome_tests {
    //! v3.79.23 checkpoint 2b-3A-sibling — the API Catch-Up endpoint's OUTCOME
    //! ACCOUNTING.
    //!
    //! `handle_catchup_analysis` used to push EVERY completed (non-`notApplied`)
    //! result into `items_created`, so a completed READ, an UPDATE, a DELETE or a
    //! LINK was counted as a NEW RECORD and the Telegram caller reported
    //! "N item(s) added to your notebook". These tests drive the REAL loop
    //! (`execute_catchup_actions` plus the real reply classifier) with STRUCTURED
    //! MOCKED renderer replies and NO renderer/database/model, so the accounting
    //! contract is proven behaviourally rather than by grepping source. The
    //! production handler calls the same `execute_catchup_actions`.
    use super::*;
    use std::collections::VecDeque;
    use std::sync::{Arc, Mutex};

    fn blocks(items: Vec<(&str, serde_json::Value)>) -> Vec<serde_json::Value> {
        items
            .into_iter()
            .map(|(tool, args)| serde_json::json!({ "tool": tool, "args": args }))
            .collect()
    }

    /// A WRITE the renderer's executor VERIFIED applied (`outcome.code == "OK"`).
    fn applied_write(content: &str) -> serde_json::Value {
        serde_json::json!({
            "content": content,
            "metadata": {
                "outcome": { "status": "success", "code": "OK" },
                "claimEvidence": { "applied": true }
            }
        })
    }

    /// A refusal at the renderer's mutation-authority gate.
    fn refused(content: &str) -> serde_json::Value {
        serde_json::json!({
            "content": content,
            "metadata": {
                "notApplied": true,
                "outcome": { "status": "refused", "code": "WRITE_NOT_AUTHORIZED" },
                "claimEvidence": { "applied": false }
            }
        })
    }

    /// A verified READ success — it created nothing (`NO_WRITE_REQUEST`).
    fn read_success(content: &str) -> serde_json::Value {
        serde_json::json!({
            "content": content,
            "metadata": {
                "outcome": { "status": "success", "code": "NO_WRITE_REQUEST" },
                "claimEvidence": { "applied": true }
            }
        })
    }

    /// A reply carrying no verifiable applied evidence.
    fn malformed() -> serde_json::Value {
        serde_json::json!({ "content": "done" })
    }

    /// A scripted executor that records every forwarded call, so a test can
    /// prove the action reached the boundary (and nothing ran locally).
    fn scripted(
        replies: Vec<Result<serde_json::Value, String>>,
    ) -> (
        Arc<Mutex<Vec<(String, serde_json::Value)>>>,
        impl Fn(String, serde_json::Value) -> CatchupActionFuture,
    ) {
        let calls: Arc<Mutex<Vec<(String, serde_json::Value)>>> =
            Arc::new(Mutex::new(Vec::new()));
        let queue = Arc::new(Mutex::new(VecDeque::from(replies)));
        let calls_for_exec = Arc::clone(&calls);
        let exec = move |tool: String, args: serde_json::Value| {
            calls_for_exec.lock().unwrap().push((tool, args));
            let reply = queue
                .lock()
                .unwrap()
                .pop_front()
                .unwrap_or_else(|| Err("no scripted reply".to_string()));
            let fut: CatchupActionFuture = Box::pin(async move { reply });
            fut
        };
        (calls, exec)
    }

    /// The Telegram Catch-Up caller's OWN branch — it advertises "item(s) added"
    /// iff `items_created` is non-empty. Reproduced here so the honesty contract
    /// is asserted on the field Telegram actually reads.
    fn telegram_would_advertise_items_added(outcome: &CatchupActionOutcome) -> bool {
        !outcome.items_created.is_empty()
    }

    // ── 1/2. A verified creator contributes exactly the rows it proves. ──────

    #[tokio::test]
    async fn verified_create_task_counts_exactly_one_created() {
        let (calls, exec) = scripted(vec![Ok(applied_write("Created task \"Steypa\"."))]);
        let outcome = execute_catchup_actions(
            &blocks(vec![("create_task", serde_json::json!({ "title": "Steypa" }))]),
            exec,
        )
        .await;
        assert_eq!(calls.lock().unwrap().len(), 1, "the action reached the boundary");
        assert_eq!(outcome.items_created.len(), 1);
        assert_eq!(outcome.actions_applied, 1);
        assert_eq!(outcome.items_created[0]["type"], "task");
        assert_eq!(catchup_outcome_summary(&outcome), "Created 1 task");
    }

    #[tokio::test]
    async fn verified_create_rfi_is_exactly_one_created_rfi() {
        let (_, exec) = scripted(vec![Ok(applied_write("Created RFI-031."))]);
        let outcome = execute_catchup_actions(
            &blocks(vec![("create_rfi", serde_json::json!({ "subject": "x" }))]),
            exec,
        )
        .await;
        assert_eq!(outcome.items_created.len(), 1);
        assert_eq!(outcome.actions_applied, 1);
        assert_eq!(outcome.items_created[0]["type"], "rfi");
    }

    // ── 3/4/20. A read creates nothing and is never advertised as added. ─────

    #[tokio::test]
    async fn a_completed_read_creates_nothing_and_is_never_advertised_as_added() {
        let (_, exec) = scripted(vec![Ok(read_success("2 tasks"))]);
        let outcome = execute_catchup_actions(
            &blocks(vec![("list_tasks", serde_json::json!({ "projectId": "p1" }))]),
            exec,
        )
        .await;
        assert!(outcome.items_created.is_empty(), "a read is not a created item");
        assert_eq!(outcome.actions_applied, 0, "a read mutates nothing");
        assert!(outcome.errors.is_empty(), "a completed read is not an error");
        assert!(
            !telegram_would_advertise_items_added(&outcome),
            "a completed read must never be advertised as items added"
        );
        assert!(!catchup_outcome_summary(&outcome).contains("Created"));
    }

    #[tokio::test]
    async fn zero_created_items_are_never_advertised_as_items_added() {
        // The three shapes that previously produced a false "items added": a
        // completed read, a non-create applied action, and an all-refused write.
        for (label, reply, tool) in [
            ("read", read_success("2 tasks"), "list_tasks"),
            ("update", applied_write("Updated task."), "update_task"),
            ("refused", refused("Nothing was changed."), "create_task"),
        ] {
            let (_, exec) = scripted(vec![Ok(reply)]);
            let outcome =
                execute_catchup_actions(&blocks(vec![(tool, serde_json::json!({}))]), exec).await;
            assert!(outcome.items_created.is_empty(), "{label}: created nothing");
            assert!(
                !telegram_would_advertise_items_added(&outcome),
                "{label}: Telegram must not advertise an added item"
            );
        }
    }

    // ── 5/6. A refused write creates nothing and keeps its refusal. ──────────

    #[tokio::test]
    async fn a_refused_create_task_creates_nothing_and_keeps_the_refusal() {
        let (calls, exec) = scripted(vec![Ok(refused(
            "I did not run \"create_task\" — no execution authority. Nothing was changed.",
        ))]);
        let outcome = execute_catchup_actions(
            &blocks(vec![("create_task", serde_json::json!({ "title": "Steypa" }))]),
            exec,
        )
        .await;
        assert_eq!(calls.lock().unwrap().len(), 1);
        assert!(outcome.items_created.is_empty(), "a refused write must not create an item");
        assert_eq!(outcome.actions_applied, 0);
        assert_eq!(outcome.errors.len(), 1);
        assert!(outcome.errors[0].contains("Nothing was changed"));
    }

    #[tokio::test]
    async fn a_refused_update_task_creates_nothing_and_keeps_the_refusal() {
        let (_, exec) = scripted(vec![Ok(refused("No task matching \"x\". Nothing was changed."))]);
        let outcome = execute_catchup_actions(
            &blocks(vec![("update_task", serde_json::json!({ "targetName": "x", "status": "done" }))]),
            exec,
        )
        .await;
        assert!(outcome.items_created.is_empty());
        assert_eq!(outcome.updated, 0, "a refusal is not an applied update");
        assert_eq!(outcome.actions_applied, 0);
        assert_eq!(outcome.errors.len(), 1);
    }

    // ── 7/8/9. Applied non-creators are acknowledged, never counted created. ─

    #[tokio::test]
    async fn a_verified_update_task_creates_nothing_and_is_acknowledged_as_an_update() {
        let (_, exec) = scripted(vec![Ok(applied_write("Updated task \"Steypa\"."))]);
        let outcome = execute_catchup_actions(
            &blocks(vec![("update_task", serde_json::json!({ "id": "t1", "status": "done" }))]),
            exec,
        )
        .await;
        assert_eq!(outcome.actions_applied, 1, "an applied update IS an action");
        assert!(outcome.items_created.is_empty(), "an applied UPDATE is never created");
        assert_eq!(outcome.updated, 1);
        let summary = catchup_outcome_summary(&outcome);
        assert_eq!(summary, "No items created; 1 update applied");
        assert!(!summary.contains("Created"), "no created claim on an update: {summary}");
    }

    #[tokio::test]
    async fn a_verified_delete_task_creates_nothing_and_is_acknowledged_as_a_deletion() {
        let (_, exec) = scripted(vec![Ok(applied_write("Deleted task \"Steypa\"."))]);
        let outcome = execute_catchup_actions(
            &blocks(vec![("delete_task", serde_json::json!({ "id": "t1" }))]),
            exec,
        )
        .await;
        assert!(outcome.items_created.is_empty());
        assert_eq!(outcome.actions_applied, 1);
        assert_eq!(outcome.deleted, 1);
        assert!(catchup_outcome_summary(&outcome).contains("1 deletion applied"));
    }

    #[tokio::test]
    async fn a_verified_link_entities_creates_nothing_and_acknowledges_the_effect() {
        let (_, exec) = scripted(vec![Ok(applied_write("Linked RFI-031 to task X."))]);
        let outcome = execute_catchup_actions(
            &blocks(vec![("link_entities", serde_json::json!({ "fromId": "a", "toId": "b" }))]),
            exec,
        )
        .await;
        assert!(outcome.items_created.is_empty());
        assert_eq!(outcome.actions_applied, 1);
        assert_eq!(outcome.other_applied, 1);
        assert!(!catchup_outcome_summary(&outcome).contains("Created"));
    }

    // ── 10/11. `notApplied` always wins, even against a claim lookalike. ─────

    #[tokio::test]
    async fn a_not_applied_flag_is_never_counted_as_applied() {
        let (_, exec) = scripted(vec![Ok(serde_json::json!({
            "content": "refused",
            "metadata": { "notApplied": true }
        }))]);
        let outcome = execute_catchup_actions(
            &blocks(vec![("create_task", serde_json::json!({ "title": "x" }))]),
            exec,
        )
        .await;
        assert!(outcome.items_created.is_empty());
        assert_eq!(outcome.actions_applied, 0);
        assert_eq!(outcome.errors.len(), 1);
    }

    #[tokio::test]
    async fn a_not_applied_flag_beats_a_claim_evidence_applied_true() {
        let contradictory = serde_json::json!({
            "content": "refused",
            "metadata": {
                "notApplied": true,
                "outcome": { "status": "refused", "code": "WRITE_NOT_AUTHORIZED" },
                "claimEvidence": { "applied": true }
            }
        });
        let (_, exec) = scripted(vec![Ok(contradictory)]);
        let outcome = execute_catchup_actions(
            &blocks(vec![("create_task", serde_json::json!({ "title": "x" }))]),
            exec,
        )
        .await;
        assert!(outcome.items_created.is_empty());
        assert_eq!(outcome.actions_applied, 0);
        assert_eq!(outcome.errors.len(), 1);
    }

    // ── 12/13. Missing evidence means no applied or created claim. ───────────

    #[tokio::test]
    async fn a_missing_outcome_metadata_is_never_counted_as_applied() {
        let (_, exec) = scripted(vec![Ok(malformed())]);
        let outcome = execute_catchup_actions(
            &blocks(vec![("create_task", serde_json::json!({ "title": "x" }))]),
            exec,
        )
        .await;
        assert!(outcome.items_created.is_empty(), "an unverifiable result is never created");
        assert_eq!(outcome.actions_applied, 0);
        assert_eq!(outcome.errors.len(), 1);
    }

    #[tokio::test]
    async fn a_missing_claim_evidence_is_never_counted_as_applied() {
        // An `OK` outcome with no `claimEvidence` does not corroborate a write.
        let reply = serde_json::json!({
            "content": "done",
            "metadata": { "outcome": { "status": "success", "code": "OK" } }
        });
        let (_, exec) = scripted(vec![Ok(reply)]);
        let outcome = execute_catchup_actions(
            &blocks(vec![("create_task", serde_json::json!({ "title": "x" }))]),
            exec,
        )
        .await;
        assert!(outcome.items_created.is_empty());
        assert_eq!(outcome.actions_applied, 0);
        assert_eq!(outcome.errors.len(), 1);
    }

    // ── 14/15. A timeout or malformed result is a failure, never a creation. ─

    #[tokio::test]
    async fn a_bridge_timeout_counts_nothing_and_claims_no_success() {
        let (_, exec) = scripted(vec![Err(
            "'create_task' timed out after 45s. Nothing was changed.".into(),
        )]);
        let outcome = execute_catchup_actions(
            &blocks(vec![("create_task", serde_json::json!({ "title": "x" }))]),
            exec,
        )
        .await;
        assert!(outcome.items_created.is_empty());
        assert_eq!(outcome.actions_applied, 0);
        assert_eq!(outcome.errors.len(), 1);
        assert!(!catchup_outcome_summary(&outcome).contains("Created"));
    }

    #[tokio::test]
    async fn a_malformed_bridge_result_counts_nothing() {
        let (_, exec) = scripted(vec![Ok(malformed())]);
        let outcome = execute_catchup_actions(
            &blocks(vec![("create_task", serde_json::json!({ "title": "x" }))]),
            exec,
        )
        .await;
        assert!(outcome.items_created.is_empty());
        assert_eq!(outcome.actions_applied, 0);
        assert_eq!(outcome.errors.len(), 1);
    }

    // ── 16. Mixed CREATE + READ: only the create is counted. ─────────────────

    #[tokio::test]
    async fn a_mixed_create_and_read_counts_only_the_create() {
        let (_, exec) = scripted(vec![
            Ok(applied_write("Created task \"Steypa\".")),
            Ok(read_success("2 tasks")),
        ]);
        let outcome = execute_catchup_actions(
            &blocks(vec![
                ("create_task", serde_json::json!({ "title": "Steypa" })),
                ("list_tasks", serde_json::json!({ "projectId": "p1" })),
            ]),
            exec,
        )
        .await;
        assert_eq!(outcome.items_created.len(), 1, "only the create contributes");
        assert_eq!(outcome.actions_applied, 1);
        assert!(outcome.errors.is_empty(), "a read is not an error");
    }

    // ── 17. Mixed CREATE + UPDATE + REFUSAL: each kind reported, refusal kept.─

    #[tokio::test]
    async fn a_mixed_create_update_and_refusal_reports_each_and_keeps_the_refusal() {
        let (_, exec) = scripted(vec![
            Ok(applied_write("Created task \"Steypa\".")),
            Ok(applied_write("Updated task \"Málun\".")),
            Ok(refused("Nothing was changed.")),
        ]);
        let outcome = execute_catchup_actions(
            &blocks(vec![
                ("create_task", serde_json::json!({ "title": "Steypa" })),
                ("update_task", serde_json::json!({ "id": "t2", "status": "done" })),
                ("delete_task", serde_json::json!({ "id": "t3" })),
            ]),
            exec,
        )
        .await;
        assert_eq!(outcome.items_created.len(), 1, "only the verified create");
        assert_eq!(outcome.actions_applied, 2, "create + update both applied");
        assert_eq!(outcome.updated, 1);
        assert_eq!(outcome.deleted, 0, "a refusal is not a deletion");
        assert_eq!(outcome.errors.len(), 1, "the refusal is retained");

        let summary = catchup_outcome_summary(&outcome);
        assert!(summary.contains("Created 1 task"), "{summary}");
        assert!(summary.contains("1 update applied"), "{summary}");
        assert!(summary.contains("1 action not applied"), "{summary}");
    }

    // ── 18. All writes refused: no successful creation claim. ────────────────

    #[tokio::test]
    async fn all_writes_refused_never_claims_a_successful_creation() {
        let (_, exec) = scripted(vec![Ok(refused("Nothing was changed.")), Ok(refused("Nothing was changed."))]);
        let outcome = execute_catchup_actions(
            &blocks(vec![
                ("create_task", serde_json::json!({ "title": "x" })),
                ("create_rfi", serde_json::json!({ "subject": "y" })),
            ]),
            exec,
        )
        .await;
        assert!(outcome.items_created.is_empty());
        assert_eq!(outcome.actions_applied, 0);
        assert_eq!(outcome.errors.len(), 2);
        let summary = catchup_outcome_summary(&outcome);
        assert!(!summary.contains("Created"), "no creation claim: {summary}");
        assert_eq!(summary, "No items were created — 2 actions not applied");
        assert!(!telegram_would_advertise_items_added(&outcome));
    }

    // ── 19. Batch creators: never invent a created-row quantity. ─────────────

    #[tokio::test]
    async fn a_batch_create_without_a_proven_count_invents_no_quantity() {
        let (_, exec) = scripted(vec![Ok(applied_write("Created tasks from the notes."))]);
        let outcome = execute_catchup_actions(
            &blocks(vec![(
                "create_artifact_tasks",
                serde_json::json!({ "artifactId": "a1" }),
            )]),
            exec,
        )
        .await;
        assert!(outcome.items_created.is_empty(), "no fabricated created rows");
        assert_eq!(outcome.actions_applied, 1);
        assert_eq!(outcome.creates_unquantified, 1);
        let summary = catchup_outcome_summary(&outcome);
        assert!(!summary.contains("Created"), "no invented quantity: {summary}");
        assert!(summary.contains("without a reported count"), "{summary}");
    }

    #[tokio::test]
    async fn a_batch_create_with_a_proven_count_counts_exactly() {
        let reply = serde_json::json!({
            "content": "Created tasks.",
            "metadata": {
                "outcome": {
                    "status": "success",
                    "code": "OK",
                    "actualEffects": { "appliedCount": 3 }
                },
                "claimEvidence": { "applied": true }
            }
        });
        let (_, exec) = scripted(vec![Ok(reply)]);
        let outcome = execute_catchup_actions(
            &blocks(vec![("create_tasks", serde_json::json!({ "projectId": "p1" }))]),
            exec,
        )
        .await;
        assert_eq!(outcome.items_created.len(), 3);
        assert_eq!(outcome.actions_applied, 1);
        assert_eq!(outcome.creates_unquantified, 0);
        assert_eq!(catchup_outcome_summary(&outcome), "Created 3 tasks");
    }

    // ── 21. Model-supplied arguments cannot fabricate evidence. ──────────────

    #[tokio::test]
    async fn model_supplied_arguments_cannot_fabricate_evidence() {
        // The model's OWN args claim a verified applied write with 500 created
        // rows. The classifier reads ONLY the reply's structured metadata, so a
        // reply that proves nothing counts nothing.
        let fabricated_args = serde_json::json!({
            "title": "x",
            "claimEvidence": { "applied": true },
            "outcome": { "status": "success", "code": "OK", "actualEffects": { "appliedCount": 500 } },
            "appliedCount": 500
        });
        let (calls, exec) = scripted(vec![Ok(malformed())]);
        let outcome = execute_catchup_actions(
            &blocks(vec![("create_task", fabricated_args.clone())]),
            exec,
        )
        .await;
        assert_eq!(
            calls.lock().unwrap()[0].1,
            fabricated_args,
            "args are forwarded verbatim to the executor"
        );
        assert!(outcome.items_created.is_empty(), "model args must not fabricate created rows");
        assert_eq!(outcome.actions_applied, 0);
        assert_eq!(outcome.errors.len(), 1);
    }

    // ── 22. The renderer authority path is unchanged and fail-closed. ────────

    #[test]
    fn the_catchup_path_still_routes_only_through_the_one_renderer_executor() {
        let source = include_str!("api_server.rs");
        // The production handler calls the tested accounting helper...
        assert!(
            source.contains("execute_catchup_actions("),
            "the handler must use the tested accounting helper"
        );
        // ...which forwards ONLY through the ONE trusted renderer bridge.
        assert!(
            source.contains("renderer_bridge::execute_via_renderer"),
            "every Catch-Up action must go through the renderer executor"
        );
        // No direct Rust CRUD executor survives on this path. The needle is built
        // by concatenation so this test's own source cannot satisfy it.
        let removed = concat!("execute_crud", "_action(");
        let live: Vec<&str> = source
            .lines()
            .filter(|l| !l.trim_start().starts_with("//") && l.contains(removed))
            .collect();
        assert!(live.is_empty(), "a direct Rust CRUD call remains: {:?}", live);
    }
}
