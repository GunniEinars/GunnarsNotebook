//! One assistant, one executor.
//!
//! Gunnars Notebook shipped **two** assistants. The renderer's Atlas has 86
//! tools and every guard the incident log produced — `resolveWriteTarget`,
//! `wasApplied`, `diffUpdate`, `repeatGuard`, `workingSet`. The Telegram bot
//! chats through `POST /v1/notebook/chat/completions`, which parsed its own
//! action blocks and ran them through `execute_crud_action` in Rust: a separate
//! executor that
//!
//!   * took `args.id` **on faith** — no resolution, no ambiguity refusal, no
//!     candidate list. That is the exact shape of the Olgerdin incident, in
//!     which sixteen title-only updates all wrote to one row and reported
//!     success under sixteen different names — fixed on the renderer path only;
//!   * knew seven verb families (projects, tasks, notes, events, deliverables,
//!     finance rows, knowledge bases) and **none of the nine registers**, so
//!     over Telegram Atlas could not touch an RFI, risk, change order,
//!     transmittal, submittal, procurement package, coordination interface,
//!     contact or meeting minute;
//!   * had no `wasApplied`, so a refusal could still be narrated as a success.
//!
//! Telegram is how a PM uses this from site. Every safety fix had landed on the
//! surface they were not using.
//!
//! The objection to routing into the renderer turns out to be false: this API
//! server runs **in-process** with the Tauri app, so Telegram already requires
//! the app to be running. There is no headless mode to preserve. Porting the
//! guards into Rust would have meant ~1,000 lines duplicating
//! `targetResolution.ts` and friends, and two copies of a safety rule drift —
//! which is the failure this whole module exists to end.
//!
//! So a tool call travels: Rust parses the action block -> emits
//! `atlas:tool-request` -> the renderer runs it through the ONE `toolExecutor`
//! -> replies via the `renderer_tool_result` command -> the waiting Rust task
//! resolves. If the renderer does not answer, the call **fails loudly**; it is
//! never quietly retried against the old executor, because a write that skipped
//! target resolution is precisely what must not happen.

use once_cell::sync::Lazy;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{command, Emitter};
use tokio::sync::oneshot;

/// How long to wait for the renderer before giving up on one tool call.
///
/// Generous because a tool call can hit SQLite, the vector store and an IPC
/// round trip. Bounded because a wedged renderer must not hold a Telegram
/// message open forever — the bot has its own timeouts and the user is waiting.
const RENDERER_TIMEOUT: Duration = Duration::from_secs(45);

static PENDING: Lazy<Mutex<HashMap<String, oneshot::Sender<serde_json::Value>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

/// The model-facing tool catalogue, pushed up by the renderer at boot.
///
/// `toolSchemas.ts` is the single source of truth for what Atlas can call, and
/// it is TypeScript — Rust cannot read it at compile time. Rather than
/// hand-maintaining a second list here (which is how the Rust executor came to
/// know seven verbs while the renderer knew 86), the renderer renders the
/// catalogue with `renderToolCatalog()` and sends it up. Empty until it does,
/// and the caller falls back to the built-in examples.
static TOOL_CATALOG: Lazy<Mutex<String>> = Lazy::new(|| Mutex::new(String::new()));

#[derive(Serialize, Clone)]
struct ToolRequest {
    #[serde(rename = "requestId")]
    request_id: String,
    tool: String,
    args: serde_json::Value,
    /// Which surface asked, so the renderer can record it in the AI audit log.
    source: String,
}

/// Run one tool call through the renderer's `toolExecutor` and wait for it.
///
/// Returns the `ToolResult` as JSON: `{ content, metadata? }`. `metadata`
/// carries `notApplied: true` when a write was refused, which is how the caller
/// tells "done" from "declined" — see `toolOutcome.wasApplied`.
pub async fn execute_via_renderer(
    tool: &str,
    args: serde_json::Value,
    source: &str,
) -> Result<serde_json::Value, String> {
    let app = crate::api_server::get_app_handle()
        .ok_or_else(|| "The app is still starting up — try again in a moment.".to_string())?;

    let request_id = uuid::Uuid::new_v4().to_string();
    let (tx, rx) = oneshot::channel();

    PENDING
        .lock()
        .map_err(|_| "tool bridge is unavailable".to_string())?
        .insert(request_id.clone(), tx);

    let payload = ToolRequest {
        request_id: request_id.clone(),
        tool: tool.to_string(),
        args,
        source: source.to_string(),
    };

    if let Err(e) = app.emit("atlas:tool-request", payload) {
        PENDING.lock().ok().and_then(|mut p| p.remove(&request_id));
        return Err(format!("Could not reach the app window: {}", e));
    }

    match tokio::time::timeout(RENDERER_TIMEOUT, rx).await {
        Ok(Ok(value)) => Ok(value),
        Ok(Err(_)) => {
            // Sender dropped without a value.
            PENDING.lock().ok().and_then(|mut p| p.remove(&request_id));
            Err(format!("The app window did not answer the '{}' call.", tool))
        }
        Err(_) => {
            PENDING.lock().ok().and_then(|mut p| p.remove(&request_id));
            Err(format!(
                "'{}' timed out after {}s. Nothing was changed.",
                tool,
                RENDERER_TIMEOUT.as_secs()
            ))
        }
    }
}

/// A chat turn the renderer should run with the USER'S configured provider.
///
/// **DORMANT since v3.79.15.** Its only caller was `handle_aog_chat_completions`
/// (the retired laptop-assistant endpoint), which the removal deleted, so
/// `chat_via_renderer` now has no production caller. The **Telegram** chat
/// endpoint (`handle_notebook_chat_completions`) never called it: it resolves the
/// local inference backend directly, so a Telegram chat reply does NOT pass
/// through the renderer's claim guard. This is retained, deliberately, as
/// deferred technical debt (see CLAUDE.md's v3.79.15 removal note) — not deleted
/// for dead-code-warning cleanliness, and NOT the Telegram chat path.
///
/// The paragraph below describes what it was built to do for the retired
/// endpoint; it never described Telegram behaviour.
///
/// The tool bridge fixed half the two-assistant problem: Telegram's writes go
/// through the one executor. This is the other half, for the surface that adopted
/// it. The endpoint resolved its own model and always used the local backend, so a
/// user on a cloud-primary setup got the local 4B for every message from site —
/// and when llama-server was not running, got nothing at all, with an error naming
/// a service they had never chosen.
///
/// Rust still composes the prompt (identity, projects, tool catalogue); the
/// renderer only decides which backend answers and how a failure is explained.
/// That split keeps prompt assembly in one place and routing in one place.
#[derive(Serialize, Clone)]
struct ChatRequest {
    #[serde(rename = "requestId")]
    request_id: String,
    system: String,
    prompt: String,
    source: String,
    #[serde(rename = "maxTokens")]
    max_tokens: u32,
    temperature: f32,
}

/// Longer than the tool timeout: a cloud turn on a large prompt legitimately
/// takes far longer than a SQLite write, and a local turn on CPU longer still.
const CHAT_TIMEOUT: Duration = Duration::from_secs(180);

/// Run one chat turn through the renderer. Returns the reply text.
pub async fn chat_via_renderer(
    system: &str,
    prompt: &str,
    source: &str,
    max_tokens: u32,
    temperature: f32,
) -> Result<String, String> {
    let app = crate::api_server::get_app_handle()
        .ok_or_else(|| "The app is still starting up — try again in a moment.".to_string())?;

    let request_id = uuid::Uuid::new_v4().to_string();
    let (tx, rx) = oneshot::channel();
    PENDING
        .lock()
        .map_err(|_| "chat bridge is unavailable".to_string())?
        .insert(request_id.clone(), tx);

    let payload = ChatRequest {
        request_id: request_id.clone(),
        system: system.to_string(),
        prompt: prompt.to_string(),
        source: source.to_string(),
        max_tokens,
        temperature,
    };

    if let Err(e) = app.emit("atlas:chat-request", payload) {
        PENDING.lock().ok().and_then(|mut p| p.remove(&request_id));
        return Err(format!("Could not reach the app window: {}", e));
    }

    match tokio::time::timeout(CHAT_TIMEOUT, rx).await {
        Ok(Ok(value)) => {
            if let Some(err) = value.get("error").and_then(|v| v.as_str()) {
                return Err(err.to_string());
            }
            // A cloud failure that fell back still produced an answer; surface
            // the reason in the log rather than discarding it.
            if let Some(note) = value.get("cloudError").and_then(|v| v.as_str()) {
                eprintln!("[Bridge] chat fell back to local — {}", note);
            }
            Ok(value
                .get("text")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string())
        }
        Ok(Err(_)) => {
            PENDING.lock().ok().and_then(|mut p| p.remove(&request_id));
            Err("The app window did not answer the chat request.".to_string())
        }
        Err(_) => {
            PENDING.lock().ok().and_then(|mut p| p.remove(&request_id));
            Err(format!(
                "The model did not answer within {}s.",
                CHAT_TIMEOUT.as_secs()
            ))
        }
    }
}

/// The renderer's reply to one `atlas:tool-request`.
#[command]
pub fn renderer_tool_result(
    request_id: String,
    result: serde_json::Value,
) -> Result<(), String> {
    resolve_pending(request_id, result)
}

/// A claim-verification request for the renderer's ONE claim verifier.
///
/// Stage 4 closes the KNOWN Telegram claim-boundary gap (`v3.79.15` recorded it
/// as deferred to Stage 4): the chat TURN still runs on the local backend
/// directly — no renderer dependency for generation, no cloud-routing surprise —
/// but the verdict on the model's reply is produced by the SAME
/// `atlasRuntime/claimVerification` the in-app chat uses. Rust sends the
/// model-authored text plus the execution facts it already holds (which tools
/// ran, which were refused); the renderer returns the correction to append.
///
/// This does not route Telegram through the renderer; it asks the renderer a
/// pure, bounded question, exactly as `execute_via_renderer` already does for
/// every action. The verifier never executes or authorises a mutation.
#[derive(Serialize, Clone)]
struct ClaimVerifyRequest {
    #[serde(rename = "requestId")]
    request_id: String,
    #[serde(rename = "modelText")]
    model_text: String,
    #[serde(rename = "trustedText")]
    trusted_text: String,
    #[serde(rename = "userMessage")]
    user_message: String,
    source: String,
    /// Stage 4 cross-project remediation — the application-owned CLAIM scope the
    /// caller supplies (project id / canonical target id / kind). Rust transports
    /// it VERBATIM and never derives it from user text or tool arguments. Opaque
    /// JSON here; its semantics live in `atlasRuntime/claimScope.ts` and the
    /// comparison in `claimCheck.ts`. Null means "no trusted scope", which the
    /// verifier treats as fail-closed for a target-scoped claim.
    #[serde(rename = "claimScope")]
    claim_scope: serde_json::Value,
    executed: Vec<ClaimActionEvidence>,
}

/// One executed action's claim-relevant evidence, transported verbatim to the
/// renderer's ONE claim verifier.
///
/// Stage 4 remediation: this replaced a `(toolName, applied)` pair. The pair
/// discarded canonical execution identity, so a write to Row B could clear a
/// model claim about Row A. Rust does NOT reinterpret any field — it carries
/// what the renderer already computed in `metadata.claimEvidence` (the outcome,
/// the reference-like arguments and the operation effect) and nothing else. The
/// outcome is opaque JSON here; its semantics live in exactly one place,
/// `atlasRuntime/executionOutcome.ts`.
#[derive(Serialize, Clone, Default)]
pub struct ClaimActionEvidence {
    pub tool: String,
    pub applied: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub refs: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effects: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "serde_json::Value::is_null")]
    pub outcome: serde_json::Value,
}

/// Build the bounded evidence record from one tool result.
///
/// Preferred source: the `metadata.claimEvidence` the renderer attached, which
/// already carries canonical target identity and the operation effect. Falls back
/// to `metadata.outcome` alone for a result that predates the contract, and to a
/// bare refused record when there is no result at all (a transport error). No
/// field is derived from prose and no target is re-resolved here.
pub fn claim_action_evidence(
    tool: &str,
    applied: bool,
    result: Option<&serde_json::Value>,
) -> ClaimActionEvidence {
    let metadata = result.and_then(|r| r.get("metadata"));
    let claim_evidence = metadata.and_then(|m| m.get("claimEvidence"));
    if let Some(ce) = claim_evidence {
        return ClaimActionEvidence {
            tool: tool.to_string(),
            applied: ce.get("applied").and_then(|v| v.as_bool()).unwrap_or(applied),
            refs: ce
                .get("refs")
                .and_then(|v| v.as_array())
                .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
                .unwrap_or_default(),
            effects: ce.get("effects").cloned().filter(|v| !v.is_null()),
            outcome: metadata
                .and_then(|m| m.get("outcome"))
                .cloned()
                .unwrap_or(serde_json::Value::Null),
        };
    }
    ClaimActionEvidence {
        tool: tool.to_string(),
        applied,
        refs: Vec::new(),
        effects: None,
        outcome: metadata
            .and_then(|m| m.get("outcome"))
            .cloned()
            .unwrap_or(serde_json::Value::Null),
    }
}

/// Shorter than the tool timeout: verification is a pure in-renderer function
/// with no I/O, so a slow answer means the renderer is wedged, not that the
/// check is expensive.
const CLAIM_VERIFY_TIMEOUT: Duration = Duration::from_secs(8);

/// The outcome of a claim-verification round trip.
///
/// The ONE verifier may ACCEPT, CORRECT or APPEND — or it may be UNAVAILABLE
/// (the bridge failed, timed out, or answered without a definitive verdict).
/// The two states MUST be distinguishable by the caller, because the Stage-4
/// invariant is
///
///     NO VERIFIED APPLICATION RESULT  =  NO VERIFIED EXECUTION CLAIM
///
/// and a verifier outage is NOT permission to deliver raw model prose that may
/// assert a change the application never made. `Verified` carries the
/// app-authored correction (empty when the answer is honest); `Unavailable`
/// carries the reason and tells the caller to FAIL CLOSED.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ClaimVerification {
    /// The verifier ran to completion. `correction` is empty when honest.
    Verified { correction: String },
    /// The verifier could not establish a trustworthy result — fail closed.
    Unavailable { reason: String },
}

/// The verdicts that mean the verifier actually RAN to completion. The
/// catch-all in `rendererToolBridge.handleClaimVerify` reports `unknown`, which
/// must NOT be read as a completed check that found nothing: an empty
/// correction is only trustworthy once the verdict says the check ran. Any
/// unrecognised or absent verdict fails closed too.
fn claim_verdict_completed(verdict: &str) -> bool {
    matches!(verdict, "ok" | "fabricated" | "announcedOnly" | "unattempted")
}

/// Normalize one bridge reply into the two-state contract. Pure, so the mapping
/// is unit-testable without a running app.
fn classify_claim_value(value: serde_json::Value) -> ClaimVerification {
    let verdict = value.get("verdict").and_then(|v| v.as_str()).unwrap_or("");
    if claim_verdict_completed(verdict) {
        let correction = value
            .get("correction")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        ClaimVerification::Verified { correction }
    } else {
        let reason = value
            .get("reason")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .unwrap_or("the verifier did not return a definitive result")
            .to_string();
        ClaimVerification::Unavailable { reason }
    }
}

/// Normalize a whole round trip (transport error OR bridge reply).
fn classify_claim_result(result: Result<serde_json::Value, String>) -> ClaimVerification {
    match result {
        Err(e) => ClaimVerification::Unavailable { reason: e },
        Ok(value) => classify_claim_value(value),
    }
}

/// Native-test seam: `GNN_CLAIM_VERIFY_DISABLED=1` makes the bridge answer
/// `Unavailable` without emitting, so the fail-closed composition can be driven
/// through the REAL Notebook API in the native failure harness
/// (`.e2e-tauri/atlas-stage4-failure-recovery.mjs`). Read from the process
/// environment at call time; unset in production, so the verifier always runs.
fn claim_verification_disabled() -> bool {
    matches!(
        std::env::var("GNN_CLAIM_VERIFY_DISABLED").ok().as_deref(),
        Some("1") | Some("true")
    )
}

/// Ask the renderer to verify one model-authored reply against the app's
/// execution evidence. Returns a [`ClaimVerification`] — never a bare `Result`
/// a caller could mistake for "nothing to correct".
pub async fn verify_execution_claim(
    model_text: &str,
    trusted_text: &str,
    user_message: &str,
    source: &str,
    claim_scope: Option<serde_json::Value>,
    executed: Vec<ClaimActionEvidence>,
) -> ClaimVerification {
    if claim_verification_disabled() {
        return ClaimVerification::Unavailable {
            reason: "claim verification disabled by GNN_CLAIM_VERIFY_DISABLED".to_string(),
        };
    }

    let app = match crate::api_server::get_app_handle() {
        Some(app) => app,
        None => {
            return ClaimVerification::Unavailable {
                reason: "The app is still starting up — try again in a moment.".to_string(),
            }
        }
    };

    let request_id = uuid::Uuid::new_v4().to_string();
    let rx = {
        let mut pending = match PENDING.lock() {
            Ok(p) => p,
            Err(_) => {
                return ClaimVerification::Unavailable {
                    reason: "claim bridge is unavailable".to_string(),
                }
            }
        };
        let (tx, rx) = oneshot::channel();
        pending.insert(request_id.clone(), tx);
        rx
    };

    let payload = ClaimVerifyRequest {
        request_id: request_id.clone(),
        model_text: model_text.to_string(),
        trusted_text: trusted_text.to_string(),
        user_message: user_message.to_string(),
        source: source.to_string(),
        claim_scope: claim_scope.unwrap_or(serde_json::Value::Null),
        executed,
    };

    if let Err(e) = app.emit("atlas:claim-verify-request", payload) {
        PENDING.lock().ok().and_then(|mut p| p.remove(&request_id));
        return ClaimVerification::Unavailable {
            reason: format!("Could not reach the app window: {}", e),
        };
    }

    match tokio::time::timeout(CLAIM_VERIFY_TIMEOUT, rx).await {
        Ok(Ok(value)) => classify_claim_result(Ok(value)),
        Ok(Err(_)) => {
            PENDING.lock().ok().and_then(|mut p| p.remove(&request_id));
            classify_claim_result(Err(
                "The app window did not answer the claim-verification request.".to_string(),
            ))
        }
        Err(_) => {
            PENDING.lock().ok().and_then(|mut p| p.remove(&request_id));
            classify_claim_result(Err(format!(
                "Claim verification timed out after {}s.",
                CLAIM_VERIFY_TIMEOUT.as_secs()
            )))
        }
    }
}

/// The renderer's reply to one `atlas:claim-verify-request`.
#[command]
pub fn renderer_claim_verify_result(
    request_id: String,
    result: serde_json::Value,
) -> Result<(), String> {
    resolve_pending(request_id, result)
}

/// Resolve a waiting bridge call. A late reply after a timeout is normal.
fn resolve_pending(request_id: String, result: serde_json::Value) -> Result<(), String> {
    let sender = PENDING
        .lock()
        .map_err(|_| "bridge is unavailable".to_string())?
        .remove(&request_id);
    match sender {
        None => Ok(()),
        Some(tx) => {
            let _ = tx.send(result);
            Ok(())
        }
    }
}

/// The renderer publishes its tool catalogue so the Rust-side prompt can
/// advertise exactly what the one executor implements.
#[command]
pub fn set_tool_catalog(markdown: String) -> Result<(), String> {
    let len = markdown.len();
    *TOOL_CATALOG
        .lock()
        .map_err(|_| "tool catalogue is unavailable".to_string())? = markdown;
    println!("[Bridge] Tool catalogue published by the renderer ({} bytes)", len);
    Ok(())
}

/// The catalogue, or empty if the renderer has not published one yet.
pub fn tool_catalog() -> String {
    TOOL_CATALOG.lock().map(|c| c.clone()).unwrap_or_default()
}

/// Is the renderer able to run tools right now?
pub fn is_ready() -> bool {
    crate::api_server::get_app_handle().is_some()
}

// ── Headless operator control (v3.79.20) ────────────────────────────────────
//
// The authenticated loopback endpoint (`/atlas/turn`) asks the renderer to run
// one Atlas TURN — not a tool call. The renderer hands the message to
// `agentController.processMessageStream`, so the turn enters the SAME
// application flow as in-app chat: `classifyTurn`, `routeCapability`, context
// construction, the write envelope, target resolution, the pending-confirmation
// mechanism, the ONE executor, the claim check and verification. The endpoint
// therefore never reaches for a mutation command of its own.

/// One headless Atlas turn the renderer should run through the real chat flow.
#[derive(Serialize, Clone)]
struct TurnRequest {
    #[serde(rename = "requestId")]
    request_id: String,
    message: String,
    #[serde(rename = "conversationId", skip_serializing_if = "Option::is_none")]
    conversation_id: Option<String>,
    #[serde(rename = "projectId", skip_serializing_if = "Option::is_none")]
    project_id: Option<String>,
    source: String,
}

/// A turn can legitimately involve a model call; bounded like the chat bridge.
const TURN_TIMEOUT: Duration = Duration::from_secs(180);

/// Run one Atlas turn through the renderer's ONE chat flow and return its result.
pub async fn run_turn_via_renderer(
    message: &str,
    conversation_id: Option<String>,
    project_id: Option<String>,
    source: &str,
) -> Result<serde_json::Value, String> {
    let app = crate::api_server::get_app_handle()
        .ok_or_else(|| "The app is still starting up — try again in a moment.".to_string())?;

    let request_id = uuid::Uuid::new_v4().to_string();
    let (tx, rx) = oneshot::channel();
    PENDING
        .lock()
        .map_err(|_| "turn bridge is unavailable".to_string())?
        .insert(request_id.clone(), tx);

    let payload = TurnRequest {
        request_id: request_id.clone(),
        message: message.to_string(),
        conversation_id,
        project_id,
        source: source.to_string(),
    };

    if let Err(e) = app.emit("atlas:turn-request", payload) {
        PENDING.lock().ok().and_then(|mut p| p.remove(&request_id));
        return Err(format!("Could not reach the app window: {}", e));
    }

    match tokio::time::timeout(TURN_TIMEOUT, rx).await {
        Ok(Ok(value)) => {
            if let Some(err) = value.get("error").and_then(|v| v.as_str()) {
                return Err(err.to_string());
            }
            Ok(value)
        }
        Ok(Err(_)) => {
            PENDING.lock().ok().and_then(|mut p| p.remove(&request_id));
            Err("The app window did not answer the turn request.".to_string())
        }
        Err(_) => {
            PENDING.lock().ok().and_then(|mut p| p.remove(&request_id));
            Err(format!(
                "The turn did not complete within {}s.",
                TURN_TIMEOUT.as_secs()
            ))
        }
    }
}

/// The renderer's reply to one `atlas:turn-request`.
#[command]
pub fn renderer_turn_result(request_id: String, result: serde_json::Value) -> Result<(), String> {
    resolve_pending(request_id, result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_reply_with_no_waiter_is_not_an_error() {
        // The 45s timeout fires, the user is told, and the renderer replies
        // anyway. That is a normal race, not a failure to report.
        assert!(renderer_tool_result("never-registered".into(), serde_json::json!({})).is_ok());
    }

    #[tokio::test]
    async fn a_reply_resolves_the_waiting_call() {
        let id = "test-request".to_string();
        let (tx, rx) = oneshot::channel();
        PENDING.lock().unwrap().insert(id.clone(), tx);

        renderer_tool_result(id.clone(), serde_json::json!({ "content": "Created RFI-004." }))
            .unwrap();

        let got = rx.await.unwrap();
        assert_eq!(got["content"], "Created RFI-004.");
        assert!(
            !PENDING.lock().unwrap().contains_key(&id),
            "the pending entry must be removed so it cannot leak"
        );
    }

    #[test]
    fn the_catalog_round_trips() {
        set_tool_catalog("## Tools\n- create_rfi(subject)".into()).unwrap();
        assert!(tool_catalog().contains("create_rfi"));
        set_tool_catalog(String::new()).unwrap();
        assert_eq!(tool_catalog(), "");
    }

    #[test]
    fn a_claim_verify_reply_resolves_the_waiting_call() {
        // Stage 4: the claim-verification reply rides the SAME pending map as a
        // tool result, resolved by `renderer_claim_verify_result`.
        let id = "claim-test".to_string();
        let (tx, mut rx) = oneshot::channel();
        PENDING.lock().unwrap().insert(id.clone(), tx);

        renderer_claim_verify_result(
            id.clone(),
            serde_json::json!({ "verdict": "fabricated", "correction": "Nothing was changed." }),
        )
        .unwrap();

        let got = rx.try_recv().unwrap();
        assert_eq!(got["verdict"], "fabricated");
        assert_eq!(got["correction"], "Nothing was changed.");
        assert!(
            !PENDING.lock().unwrap().contains_key(&id),
            "the pending entry must be removed so it cannot leak"
        );
    }

    // ── Stage-4 remediation: the two-state verification contract ─────────────
    //
    // A verifier outage must never be read as "completed, no correction". The
    // renderer's catch replies `{ verdict: "unknown", reason: "verifier-error",
    // correction: "" }` — an empty correction that is NOT success.

    #[test]
    fn an_unknown_claim_verdict_is_unavailable_not_verified() {
        let v = classify_claim_value(serde_json::json!({
            "verdict": "unknown",
            "reason": "verifier-error",
            "correction": ""
        }));
        assert_eq!(
            v,
            ClaimVerification::Unavailable {
                reason: "verifier-error".to_string()
            }
        );
    }

    #[test]
    fn every_completed_verdict_is_verified_and_carries_its_correction() {
        assert_eq!(
            classify_claim_value(serde_json::json!({ "verdict": "ok", "correction": "" })),
            ClaimVerification::Verified {
                correction: String::new()
            }
        );
        assert_eq!(
            classify_claim_value(serde_json::json!({
                "verdict": "fabricated",
                "reason": "no write tool was applied",
                "correction": "Nothing was changed."
            })),
            ClaimVerification::Verified {
                correction: "Nothing was changed.".to_string()
            }
        );
        for verdict in ["announcedOnly", "unattempted"] {
            assert!(matches!(
                classify_claim_value(serde_json::json!({ "verdict": verdict })),
                ClaimVerification::Verified { .. }
            ));
        }
    }

    #[test]
    fn a_missing_or_unrecognised_verdict_fails_closed() {
        assert!(matches!(
            classify_claim_value(serde_json::json!({})),
            ClaimVerification::Unavailable { .. }
        ));
        assert!(matches!(
            classify_claim_value(serde_json::json!({ "verdict": "whatever" })),
            ClaimVerification::Unavailable { .. }
        ));
    }

    #[test]
    fn a_transport_error_is_unavailable() {
        assert_eq!(
            classify_claim_result(Err("timed out".to_string())),
            ClaimVerification::Unavailable {
                reason: "timed out".to_string()
            }
        );
    }

    // ── Stage-4 remediation: canonical identity survives the bridge ──────────

    #[test]
    fn claim_evidence_preserves_refs_applied_effects_and_outcome() {
        // The renderer attaches `metadata.claimEvidence` beside the existing
        // metadata; Rust must carry it VERBATIM, never re-derive it.
        let result = serde_json::json!({
            "content": "Updated risk \"Risk B\" → closed.",
            "metadata": {
                "outcome": {
                    "status": "success",
                    "code": "OK",
                    "operation": "update_risk",
                    "target": { "kind": "risk", "id": "risk-b", "projectId": "p1" }
                },
                "claimEvidence": {
                    "tool": "update_risk",
                    "applied": true,
                    "refs": ["Risk B"],
                    "effects": { "status": "closed" }
                }
            }
        });
        let ev = claim_action_evidence("update_risk", true, Some(&result));
        assert_eq!(ev.tool, "update_risk");
        assert!(ev.applied);
        assert_eq!(ev.refs, vec!["Risk B".to_string()]);
        assert_eq!(ev.effects.unwrap()["status"], "closed");
        assert_eq!(ev.outcome["target"]["id"], "risk-b");
        assert_eq!(ev.outcome["target"]["projectId"], "p1");
    }

    #[test]
    fn a_refused_action_keeps_its_target_scope() {
        // Phase 10: a write that did NOT apply still carries the row it resolved
        // to, so a later success on another row cannot stand in for it.
        let result = serde_json::json!({
            "content": "That row could not be identified. Nothing was changed.",
            "metadata": {
                "notApplied": true,
                "outcome": {
                    "status": "not_found",
                    "code": "TARGET_NOT_FOUND",
                    "operation": "update_risk",
                    "target": { "kind": "risk", "projectId": "olgerdin" }
                },
                "claimEvidence": {
                    "tool": "update_risk",
                    "applied": false,
                    "refs": ["Risk A"],
                    "effects": {}
                }
            }
        });
        let ev = claim_action_evidence("update_risk", false, Some(&result));
        assert!(!ev.applied);
        assert_eq!(ev.refs, vec!["Risk A".to_string()]);
        assert_eq!(ev.outcome["target"]["projectId"], "olgerdin");
    }

    #[test]
    fn evidence_falls_back_to_the_outcome_when_no_claim_evidence_travels() {
        // A result that predates the contract still carries its outcome.
        let result = serde_json::json!({
            "content": "ok",
            "metadata": { "outcome": { "status": "success", "code": "OK" } }
        });
        let ev = claim_action_evidence("update_task", true, Some(&result));
        assert!(ev.refs.is_empty());
        assert!(ev.effects.is_none());
        assert_eq!(ev.outcome["status"], "success");
    }

    #[test]
    fn a_transport_failure_keeps_the_tool_name_and_no_outcome() {
        let ev = claim_action_evidence("update_task", false, None);
        assert_eq!(ev.tool, "update_task");
        assert!(!ev.applied);
        assert!(ev.outcome.is_null());
    }

    // ── Stage 4 cross-project remediation: the CLAIM scope rides the wire ────

    #[test]
    fn a_claim_verify_request_serializes_the_caller_claim_scope_verbatim() {
        // The renderer's ONE verifier needs the application-owned CLAIM scope to
        // compare against the evidence. Rust carries it verbatim and derives
        // nothing from user text; a null scope means "no trusted scope", which
        // the verifier treats as fail-closed for a target-scoped claim.
        let payload = ClaimVerifyRequest {
            request_id: "cv-scope".into(),
            model_text: "Ég lokaði RFI-01.".into(),
            trusted_text: String::new(),
            user_message: "Lokaðu RFI-01.".into(),
            source: "telegram".into(),
            claim_scope: serde_json::json!({
                "projectId": "project-a",
                "targetKind": "rfi"
            }),
            executed: Vec::new(),
        };
        let value = serde_json::to_value(&payload).unwrap();
        assert_eq!(value["claimScope"]["projectId"], "project-a");
        assert_eq!(value["claimScope"]["targetKind"], "rfi");
        assert!(value.get("executed").is_some());
    }

    #[test]
    fn an_absent_claim_scope_serializes_as_null_not_omitted() {
        let payload = ClaimVerifyRequest {
            request_id: "cv-none".into(),
            model_text: "x".into(),
            trusted_text: String::new(),
            user_message: "y".into(),
            source: "telegram".into(),
            claim_scope: serde_json::Value::Null,
            executed: Vec::new(),
        };
        let value = serde_json::to_value(&payload).unwrap();
        assert!(value["claimScope"].is_null());
    }
}
