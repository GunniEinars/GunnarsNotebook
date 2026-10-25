// Offline JARVIS local-worker transport.
//
// This module is the ONLY bridge between the JARVIS read-only worker MVP and the
// production llama.cpp server. It deliberately does not use the general
// `ai_text_chat_blocking` command: that command silently falls back to Ollama,
// and an offline run must never be silently served by another runtime. It also
// never calls a cloud provider.
//
// Properties enforced here, because they cannot be enforced from the renderer
// reliably:
//
//   1. The endpoint is a STRUCTURED loopback HTTP origin on the configured
//      llama-server port. Parsing rejects userinfo, query, fragment, arbitrary
//      paths, non-HTTP schemes, malformed ports and any host that is not the
//      exact literal `127.0.0.1`, `[::1]` or an explicitly validated
//      `localhost` (normalised to `127.0.0.1` before connecting). Redirects are
//      not followed and environment proxies are ignored, so a redirect or a
//      proxy variable cannot carry a request body off loopback.
//   2. The server is serving the PINNED production Qwen3.5-4B GGUF. Matching is
//      exact — no substring match, no legacy fallback, no arbitrary alias. A
//      reported `/props.model_path` that names another file refuses the run even
//      if `/v1/models` reports the expected alias.
//   3. The reported build must be the qualified production build. A missing
//      build string is NOT accepted (`buildVerified: null` is a refusal, not a
//      pass).
//   4. The chat-response model identity must agree with the preflight snapshot.
//      One identity snapshot is used per call and an inconsistent response is
//      refused before its content is returned.
//
// The commands are READ-ONLY by construction: they issue GETs to inspect the
// runtime and one chat completion POST. No filesystem, database, tool, approval
// or project write exists in this module. Cancellation aborts the CLIENT
// request; it never kills or restarts the shared llama-server.
//
// TRUST LIMITATION: `/props` and `/v1/models` are self-reported by the server.
// They establish configuration agreement, not cryptographic authentication.
// The application's own child-pid record is reported as a lifecycle signal, but
// a listener started by a previous session is legitimately unowned and is not
// treated as fatal.

use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use crate::llama_client;
use crate::llama_server_manager;
use crate::text;

/// Production llama.cpp build this foundation is qualified against.
pub const EXPECTED_LOCAL_BUILD: &str = "10453";

/// PINNED production model identity. These are deliberately constants, not
/// resolved from `default_gguf_model_path()`: that resolver falls back through
/// legacy GGUF files, and a legacy model must never satisfy the offline gate.
pub const EXPECTED_LOCAL_MODEL_ALIAS: &str = "qwen3.5:4b";
pub const EXPECTED_LOCAL_MODEL_FILE: &str = "Qwen3.5-4B-Q4_K_M.gguf";
/// The exact production file build 10453 reports through `/props.model_path`,
/// `/v1/models` and the chat response `model`. This is deliberately a full path,
/// not a basename: a listener may report any basename, and a basename is not
/// evidence that the expected file was loaded. Comparison normalises separators
/// and Windows drive-letter case, then requires EXACT equality.
pub const EXPECTED_LOCAL_MODEL_PATH: &str =
    r"C:\Users\goe\Llama.cpp\models\Qwen3.5-4B-Q4_K_M.gguf";

/// Maximum completion tokens a local worker may ask for. The worker's own
/// budget is lower; this is the transport's hard ceiling.
pub const MAX_LOCAL_WORKER_TOKENS: i32 = 4096;

/// Minimum wall-clock timeout for one local completion.
pub const MIN_LOCAL_TIMEOUT_MS: u64 = 1_000;

/// Maximum wall-clock timeout for one local completion.
///
/// MEASURED: the pinned Qwen3.5-4B answered the production risk-worker prompt in
/// 187 s on this machine (build 10453), so the former 180 s ceiling refused work
/// the verified runtime completes. 300 s keeps the attempt and token ceilings
/// unchanged; the server itself is never reconfigured.
pub const MAX_LOCAL_TIMEOUT_MS: u64 = 300_000;

/// Hard bounds on what a caller may hand the local server. The worker sends two
/// messages and a few thousand characters; a caller above these bounds is not a
/// worker and must not be able to turn the single-slot server into a memory or
/// prefill sink.
pub const MAX_LOCAL_MESSAGES: usize = 16;
pub const MAX_LOCAL_MESSAGE_CHARS: usize = 200_000;
pub const MAX_LOCAL_REQUEST_BYTES: usize = 300_000;
/// A local server answers with one short completion. A body above this is not a
/// worker reply, and reading it unbounded would let a misbehaving listener
/// exhaust the process.
pub const MAX_LOCAL_RESPONSE_BYTES: usize = 2 * 1024 * 1024;

/// Deadline for the three identity GETs. Kept short: an identity probe that
/// hangs is an unavailable runtime, not a slow inference.
const IDENTITY_TIMEOUT: Duration = Duration::from_secs(5);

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
    /// True only when the application itself spawned and still owns the child
    /// process on the configured port. A previous session's server is
    /// legitimately unowned; this is a lifecycle signal, never authenticity.
    pub server_process_owned: bool,
    /// The `model` field the chat response itself reported, when one arrived.
    pub response_model: Option<String>,
    /// True when the chat-response model agreed with the pinned identity.
    pub response_model_verified: bool,
    /// True when the preflight identity and the chat-response identity agreed.
    pub identity_consistent: bool,
}

impl LocalWorkerIdentity {
    fn denied(endpoint: &str) -> Self {
        Self {
            endpoint: endpoint.to_string(),
            loopback: false,
            reachable: false,
            model_loaded: false,
            expected_model: EXPECTED_LOCAL_MODEL_ALIAS.to_string(),
            expected_model_file: EXPECTED_LOCAL_MODEL_FILE.to_string(),
            expected_build: EXPECTED_LOCAL_BUILD.to_string(),
            reported_models: Vec::new(),
            model_path: None,
            build_info: None,
            model_identity_verified: false,
            build_verified: None,
            server_process_owned: false,
            response_model: None,
            response_model_verified: false,
            identity_consistent: false,
        }
    }

    /// The identity is usable only when the endpoint is a validated loopback
    /// origin, the pinned model is actually being served, the production build
    /// was REPORTED and matched, and no identity step disagreed.
    pub fn accepted(&self) -> bool {
        self.loopback
            && self.reachable
            && self.model_loaded
            && self.model_identity_verified
            && self.build_verified == Some(true)
            && self.identity_consistent
    }
}

/// A structured loopback endpoint. Every request this module makes is built
/// from `origin`; the raw caller string is never used as a request URL after
/// validation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidatedEndpoint {
    pub origin: String,
    pub host: LoopbackHost,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LoopbackHost {
    Ipv4,
    Ipv6,
    LocalhostMappedToIpv4,
}

/// A validation refusal, carrying a stable code for the renderer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EndpointRejection {
    pub code: &'static str,
    pub reason: String,
}

impl EndpointRejection {
    fn new(code: &'static str, reason: impl Into<String>) -> Self {
        Self {
            code,
            reason: reason.into(),
        }
    }
}

/// Parse and validate the configured endpoint. This is the ONLY way a request
/// URL is produced.
///
/// Accepted: `http://127.0.0.1:<port>`, `http://[::1]:<port>` and
/// `http://localhost:<port>`, with no userinfo, query, fragment or path beyond
/// `/`, and with the port equal to the application's llama-server port.
pub fn validate_local_endpoint(raw: &str, expected_port: u16) -> Result<ValidatedEndpoint, EndpointRejection> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(EndpointRejection::new(
            "endpoint_malformed",
            "The local inference endpoint is empty.",
        ));
    }
    let url = reqwest::Url::parse(trimmed)
        .map_err(|e| EndpointRejection::new("endpoint_malformed", format!("The local inference endpoint is not a valid URL: {e}")))?;

    if url.scheme() != "http" {
        return Err(EndpointRejection::new(
            "endpoint_not_http",
            format!("The local inference endpoint must use http, not '{}'.", url.scheme()),
        ));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(EndpointRejection::new(
            "endpoint_userinfo_rejected",
            "The local inference endpoint may not carry a username or password; credentials are never sent to it.",
        ));
    }
    if url.query().is_some() {
        return Err(EndpointRejection::new(
            "endpoint_query_rejected",
            "The local inference endpoint may not carry a query string.",
        ));
    }
    if url.fragment().is_some() {
        return Err(EndpointRejection::new(
            "endpoint_fragment_rejected",
            "The local inference endpoint may not carry a fragment.",
        ));
    }
    if url.cannot_be_a_base() {
        return Err(EndpointRejection::new(
            "endpoint_malformed",
            "The local inference endpoint cannot be used as a base URL.",
        ));
    }
    if url.path() != "/" {
        return Err(EndpointRejection::new(
            "endpoint_path_rejected",
            format!(
                "The local inference endpoint must be an origin with no path; '{}' was supplied.",
                url.path()
            ),
        ));
    }

    let host = url
        .host_str()
        .ok_or_else(|| EndpointRejection::new("endpoint_malformed", "The local inference endpoint has no host."))?
        .trim()
        .to_ascii_lowercase();
    let (host, host_text) = if host == "127.0.0.1" {
        (LoopbackHost::Ipv4, "127.0.0.1")
    } else if host == "::1" || host == "[::1]" {
        (LoopbackHost::Ipv6, "[::1]")
    } else if host == "localhost" {
        // Resolve `localhost` to the literal IPv4 loopback BEFORE connecting:
        // no DNS lookup is involved in the request path, so a hosts-file or
        // resolver change cannot redirect the request.
        (LoopbackHost::LocalhostMappedToIpv4, "127.0.0.1")
    } else {
        return Err(EndpointRejection::new(
            "endpoint_not_loopback",
            format!(
                "The local inference endpoint host '{host}' is not the literal loopback address 127.0.0.1, [::1] or localhost."
            ),
        ));
    };

    let port = url.port().unwrap_or(80);
    if port != expected_port {
        return Err(EndpointRejection::new(
            "endpoint_port_rejected",
            format!(
                "The local inference endpoint port {port} is not the application's llama-server port {expected_port}."
            ),
        ));
    }

    Ok(ValidatedEndpoint {
        origin: format!("http://{host_text}:{port}"),
        host,
    })
}

/// Normalise an absolute Windows or POSIX file path into comparable components.
///
/// Returns `None` for anything that is not a plain absolute file path:
/// relative paths, UNC/device paths, traversal (`..`), `.` segments, empty
/// segments, percent-encoded separators, NUL bytes and extra drive-letter
/// colons. This is deliberately stricter than Windows accepts, because the
/// production path is a fixed constant and no caller needs a clever path.
fn path_components(raw: &str) -> Option<Vec<String>> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\0') || trimmed.contains('%') {
        return None;
    }
    // A URL or a UNC/device path is never the production file.
    if trimmed.contains("://") || trimmed.starts_with("\\\\") {
        return None;
    }
    let looks_like_drive = trimmed.len() >= 2
        && trimmed.as_bytes()[1] == b':'
        && trimmed.as_bytes()[0].is_ascii_alphabetic();
    // A colon is only legal as the drive marker; anywhere else it is an
    // alternate data stream or a malformed path.
    if trimmed.contains(':') && !looks_like_drive {
        return None;
    }
    let unified = trimmed.replace('\\', "/");
    if unified.contains("//") || unified.ends_with('/') {
        return None;
    }
    let bytes = unified.as_bytes();
    let (prefix, rest) = if bytes.len() >= 2 && bytes[1] == b':' && bytes[0].is_ascii_alphabetic() {
        (unified[..2].to_ascii_lowercase(), &unified[2..])
    } else if unified.starts_with('/') {
        ("/".to_string(), unified.as_str())
    } else {
        return None;
    };
    let rest = rest.trim_start_matches('/');
    let mut parts: Vec<String> = Vec::new();
    if prefix != "/" {
        parts.push(prefix);
    }
    for segment in rest.split('/') {
        if segment.is_empty() || segment == "." || segment == ".." {
            return None;
        }
        // A colon beyond the drive prefix is an alternate stream or a second
        // drive, not a component of the production path.
        if segment.contains(':') {
            return None;
        }
        parts.push(segment.to_ascii_lowercase());
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts)
    }
}

/// Does a reported path name EXACTLY the configured production model file?
fn model_path_matches(reported: &str, expected: &str) -> bool {
    match (path_components(reported), path_components(expected)) {
        (Some(a), Some(b)) => a == b,
        _ => false,
    }
}

/// Exact model identity. No substring match, no alias guessing.
fn model_id_matches(
    value: &str,
    expected_alias: &str,
    expected_file: &str,
    expected_path: &str,
) -> bool {
    let candidate = value.trim();
    if candidate.is_empty() {
        return false;
    }
    let expected_stem = expected_file
        .strip_suffix(".gguf")
        .or_else(|| expected_file.strip_suffix(".GGUF"))
        .unwrap_or(expected_file);
    candidate.eq_ignore_ascii_case(expected_alias)
        || candidate.eq_ignore_ascii_case(expected_file)
        || candidate.eq_ignore_ascii_case(expected_stem)
        || model_path_matches(candidate, expected_path)
}

/// Does the reported identity name the PINNED production Qwen3.5-4B model?
///
/// `/props.model_path` is REQUIRED and must be the exact production path. A
/// missing path is a refusal: `/v1/models` alone is a self-reported list and a
/// basename there proves nothing about which file was loaded. When the path
/// agrees, `/v1/models` must also contain an exact identity for the same model.
pub(crate) fn model_identity_matches(
    reported_models: &[String],
    model_path: Option<&str>,
    expected_alias: &str,
    expected_file: &str,
    expected_path: &str,
) -> bool {
    let Some(path) = model_path else {
        return false;
    };
    if !model_path_matches(path, expected_path) {
        return false;
    }
    if reported_models.is_empty() {
        return false;
    }
    reported_models.iter().any(|id| {
        model_id_matches(id, expected_alias, expected_file, expected_path)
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
    let expected = expected.to_ascii_lowercase();
    let expected_marked = format!("b{expected}");
    Some(
        lower
            .split(|c: char| !c.is_ascii_alphanumeric())
            .any(|token| token == expected.as_str() || token == expected_marked.as_str()),
    )
}

// ── Client construction ─────────────────────────────────────────────────────

fn local_client(timeout: Duration) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(timeout)
        // A redirect must never carry a request body to another destination.
        .redirect(reqwest::redirect::Policy::none())
        // Environment proxies are ignored: an HTTP_PROXY must not be able to
        // route loopback content to a remote host.
        .no_proxy()
        .build()
        .map_err(|e| format!("The local HTTP client could not be created: {e}"))
}

/// Read a body with a hard byte ceiling, including error bodies.
async fn read_bounded_body(mut response: reqwest::Response) -> Result<Vec<u8>, String> {
    if let Some(len) = response.content_length() {
        if len > MAX_LOCAL_RESPONSE_BYTES as u64 {
            return Err(format!(
                "The local response announced {len} bytes, above the {MAX_LOCAL_RESPONSE_BYTES}-byte limit."
            ));
        }
    }
    let mut out: Vec<u8> = Vec::with_capacity(8 * 1024);
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| format!("The local response could not be read: {e}"))?
    {
        if out.len() + chunk.len() > MAX_LOCAL_RESPONSE_BYTES {
            return Err(format!(
                "The local response exceeded the {MAX_LOCAL_RESPONSE_BYTES}-byte limit."
            ));
        }
        out.extend_from_slice(&chunk);
    }
    Ok(out)
}

async fn get_json(client: &reqwest::Client, url: &str) -> Option<Value> {
    let response = client.get(url).send().await.ok()?;
    if !response.status().is_success() {
        return None;
    }
    let body = read_bounded_body(response).await.ok()?;
    serde_json::from_slice::<Value>(&body).ok()
}

// ── Cancellation registry ───────────────────────────────────────────────────
//
// The renderer sends a request id; a cancel command flips the flag. The waiting
// request polls the flag and drops its in-flight future, which aborts the HTTP
// client request. It does NOT kill or restart the shared llama-server: the
// server may finish the slot it already accepted, but the client stops waiting
// and nothing from that response is used.
//
// The registry also records WHETHER THE REQUEST WAS DISPATCHED and whether a
// response arrived. That distinction is the truthful attempt ledger: a pause
// before send costs nothing, while a pause after send is a real inference
// attempt even though its response is discarded.

#[derive(Clone, Default)]
struct RequestState {
    cancel: Arc<AtomicBool>,
    dispatched: Arc<AtomicBool>,
    responded: Arc<AtomicBool>,
}

fn request_registry() -> &'static Mutex<HashMap<String, RequestState>> {
    static REGISTRY: OnceLock<Mutex<HashMap<String, RequestState>>> = OnceLock::new();
    REGISTRY.get_or_init(|| Mutex::new(HashMap::new()))
}

struct ActiveRequest {
    id: Option<String>,
    state: RequestState,
}

impl ActiveRequest {
    fn register(id: Option<String>) -> Self {
        let state = RequestState::default();
        if let Some(ref key) = id {
            if !key.trim().is_empty() {
                if let Ok(mut guard) = request_registry().lock() {
                    guard.insert(key.clone(), state.clone());
                }
            }
        }
        Self { id, state }
    }

    fn flag(&self) -> &Arc<AtomicBool> {
        &self.state.cancel
    }

    fn dispatched(&self) -> &Arc<AtomicBool> {
        &self.state.dispatched
    }

    fn responded(&self) -> &Arc<AtomicBool> {
        &self.state.responded
    }
}

impl Drop for ActiveRequest {
    fn drop(&mut self) {
        if let Some(ref key) = self.id {
            if let Ok(mut guard) = request_registry().lock() {
                guard.remove(key);
            }
        }
    }
}

/// Cancel one in-flight local worker request. Idempotent; a request that has
/// already finished is reported as not cancelled. The response states whether
/// the request had been dispatched and whether a provider response had arrived,
/// so the renderer can account for a pause truthfully.
#[tauri::command]
pub fn jarvis_local_worker_cancel(request_id: String) -> Result<Value, String> {
    let key = request_id.trim().to_string();
    if key.is_empty() {
        return Ok(json!({
            "cancelled": false,
            "dispatched": false,
            "responded": false,
            "reason": "no request id",
        }));
    }
    let outcome = if let Ok(guard) = request_registry().lock() {
        guard.get(&key).map(|state| {
            state.cancel.store(true, Ordering::SeqCst);
            (
                true,
                state.dispatched.load(Ordering::SeqCst),
                state.responded.load(Ordering::SeqCst),
            )
        })
    } else {
        None
    };
    match outcome {
        Some((cancelled, dispatched, responded)) => Ok(json!({
            "cancelled": cancelled,
            "dispatched": dispatched,
            "responded": responded,
        })),
        None => Ok(json!({
            "cancelled": false,
            "dispatched": false,
            "responded": false,
            "reason": "the request already finished",
        })),
    }
}

// ── Identity inspection ─────────────────────────────────────────────────────

/// Facts a user can act on before an offline run.
///
/// v3.79.37 — deliberately ADVISORY. Free physical memory is NOT probed and NOT
/// turned into a threshold: the application has measured no RAM guarantee for
/// this model, and a speculative gate could disable a runtime that works on a
/// smaller machine. What is reported is what can be established: the pinned
/// machine-specific model path, whether that file is present, the qualified
/// build, the real per-request ceiling and honest troubleshooting guidance.
fn prerequisites_payload() -> Value {
    let (present, bytes) = match std::fs::metadata(EXPECTED_LOCAL_MODEL_PATH) {
        Ok(meta) if meta.is_file() => (true, Some(meta.len())),
        _ => (false, None),
    };
    json!({
        "modelPath": EXPECTED_LOCAL_MODEL_PATH,
        "modelFilePresent": present,
        "modelFileBytes": bytes,
        "expectedBuild": EXPECTED_LOCAL_BUILD,
        "workerTimeoutMs": MAX_LOCAL_TIMEOUT_MS,
        // Named explicitly so a reader can see this is a LIMIT of the probe,
        // never a claim that enough memory is available.
        "freeMemoryProbe": "unavailable",
        "guidance": [
            format!(
                "Offline JARVIS requires the pinned Qwen3.5-4B Q4_K_M GGUF at the machine-specific path {}.",
                EXPECTED_LOCAL_MODEL_PATH
            ),
            format!(
                "It requires llama.cpp build {} serving that exact file on the configured loopback endpoint. Another build or another model file is refused.",
                EXPECTED_LOCAL_BUILD
            ),
            "Free-memory telemetry is not used to decide whether a run may start, so no RAM guarantee is claimed. Close memory-heavy applications if the server cannot load the model.",
            "One local worker request may take up to 300 seconds. A pause after the request was dispatched is a real attempt and is charged to the bounded attempt ledger.",
        ],
    })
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
        "serverProcessOwned": identity.server_process_owned,
        "responseModel": identity.response_model,
        "responseModelVerified": identity.response_model_verified,
        "identityConsistent": identity.identity_consistent,
        "prerequisites": prerequisites_payload(),
    })
}

fn failure(error_code: &str, error: &str, identity: &LocalWorkerIdentity) -> Value {
    json!({
        "ok": false,
        "errorCode": error_code,
        "error": error,
        "dispatchState": "not-dispatched",
        "identity": identity_payload(identity),
    })
}

/// A failure AFTER the HTTP request was handed to the client. `responded`
/// distinguishes "the request was sent and abandoned" from "the provider
/// answered, but its response could not be used". Both are real attempts.
fn failure_after_dispatch(
    error_code: &str,
    error: &str,
    identity: &LocalWorkerIdentity,
    responded: bool,
) -> Value {
    let mut payload = failure(error_code, error, identity);
    payload["dispatchState"] = json!(if responded {
        "response-received"
    } else {
        "dispatched"
    });
    payload
}

fn endpoint_failure(rejection: EndpointRejection, raw: &str) -> Value {
    let identity = LocalWorkerIdentity::denied(raw);
    failure(
        rejection.code,
        &format!("{} Refusing to send content there.", rejection.reason),
        &identity,
    )
}

fn identity_failure(identity: &LocalWorkerIdentity, base_url: &str) -> Value {
    if !identity.loopback {
        return failure(
            "endpoint_not_loopback",
            &format!(
                "The local inference endpoint is not a loopback HTTP origin ({base_url}). Refusing to send content there."
            ),
            identity,
        );
    }
    if !identity.reachable || !identity.model_loaded {
        return failure(
            "local_unavailable",
            &format!(
                "The configured local llama.cpp runtime did not answer on the application's inference endpoint. It was not started or replaced by this request. Configure or start it through the application, then retry. Offline JARVIS requires llama.cpp build {} serving the machine-specific model file {}.",
                EXPECTED_LOCAL_BUILD, EXPECTED_LOCAL_MODEL_PATH
            ),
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
                "The server on the configured endpoint is not serving the expected model. Expected {} / {} at {}; it reported {}.",
                identity.expected_model,
                identity.expected_model_file,
                EXPECTED_LOCAL_MODEL_PATH,
                reported
            ),
            identity,
        );
    }
    match identity.build_verified {
        Some(true) => {}
        Some(false) => {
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
        None => {
            return failure(
                "local_build_unverified",
                &format!(
                    "The server did not report a verifiable build identity. Offline JARVIS requires the qualified production build {}; an unverified build is refused rather than assumed.",
                    EXPECTED_LOCAL_BUILD
                ),
                identity,
            );
        }
    }
    failure(
        "local_identity_mismatch",
        "The local runtime identity could not be verified.",
        identity,
    )
}

async fn inspect_validated(
    endpoint: &ValidatedEndpoint,
    cancel: &AtomicBool,
) -> LocalWorkerIdentity {
    let mut identity = LocalWorkerIdentity::denied(&endpoint.origin);
    identity.loopback = true;
    identity.server_process_owned = llama_server_manager::owned_child_pid().is_some();

    let client = match local_client(IDENTITY_TIMEOUT) {
        Ok(client) => client,
        Err(_) => return identity,
    };
    if cancel.load(Ordering::SeqCst) {
        return identity;
    }

    let health = get_json(&client, &format!("{}/health", endpoint.origin)).await;
    if cancel.load(Ordering::SeqCst) {
        return identity;
    }
    let models = get_json(&client, &format!("{}/v1/models", endpoint.origin)).await;
    let props = get_json(&client, &format!("{}/props", endpoint.origin)).await;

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

    identity.model_identity_verified = model_identity_matches(
        &identity.reported_models,
        identity.model_path.as_deref(),
        EXPECTED_LOCAL_MODEL_ALIAS,
        EXPECTED_LOCAL_MODEL_FILE,
        EXPECTED_LOCAL_MODEL_PATH,
    );
    identity.build_verified = build_identity(identity.build_info.as_deref(), EXPECTED_LOCAL_BUILD);
    // The preflight snapshot is internally consistent when the pinned model and
    // the production build agree. The chat path tightens this to require the
    // RESPONSE model to agree as well.
    identity.identity_consistent =
        identity.model_identity_verified && identity.build_verified == Some(true);
    identity
}

/// Inspect a raw endpoint. Used by tests and by the production command after
/// endpoint validation.
#[allow(dead_code)] // test/diagnostic seam; production validates before inspecting
pub(crate) async fn inspect_local_runtime_at(raw: &str, expected_port: u16) -> LocalWorkerIdentity {
    match validate_local_endpoint(raw, expected_port) {
        Ok(endpoint) => inspect_validated(&endpoint, &AtomicBool::new(false)).await,
        Err(rejection) => {
            let mut identity = LocalWorkerIdentity::denied(raw);
            identity.endpoint = raw.to_string();
            // Preserve the refusal reason on the identity's build field only in
            // the failure payload; callers receive the code via `endpoint_failure`.
            identity.build_info = Some(rejection.reason);
            identity
        }
    }
}

/// The port the configured endpoint must use.
///
/// Production has ONE configured llama-server port. The documented
/// `GNN_LLAMA_BASE_URL` test override is allowed to name its own explicit
/// loopback port (the deterministic E2E stand-in), but nothing else is: the
/// host, scheme, path, userinfo, query and fragment rules still apply, and a
/// different model/build on that port is still refused.
fn expected_port_for(raw: &str) -> u16 {
    if std::env::var("GNN_LLAMA_BASE_URL").is_ok() {
        return reqwest::Url::parse(raw)
            .ok()
            .and_then(|url| url.port())
            .unwrap_or_else(llama_server_manager::get_server_port);
    }
    llama_server_manager::get_server_port()
}

/// Read-only runtime identity. Used by the renderer to fail clearly BEFORE a
/// local run is created, rather than creating a run that cannot execute.
#[tauri::command]
pub async fn jarvis_local_worker_status() -> Result<Value, String> {
    let base_url = llama_client::base_url();
    let expected_port = expected_port_for(&base_url);
    let endpoint = match validate_local_endpoint(&base_url, expected_port) {
        Ok(endpoint) => endpoint,
        Err(rejection) => return Ok(endpoint_failure(rejection, &base_url)),
    };
    let identity = inspect_validated(&endpoint, &AtomicBool::new(false)).await;
    if identity.accepted() {
        Ok(json!({
            "ok": true,
            "identity": identity_payload(&identity),
        }))
    } else {
        Ok(identity_failure(&identity, &base_url))
    }
}

// ── Chat ────────────────────────────────────────────────────────────────────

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

/// Accept only the fields a worker may send. Unknown fields are refused rather
/// than silently dropped: a caller that attaches tools, images or provider
/// options is not the read-only worker this transport exists for.
fn sanitize_messages(messages: Vec<Value>) -> Result<Vec<Value>, String> {
    if messages.is_empty() {
        return Err("The local worker request held no messages.".to_string());
    }
    if messages.len() > MAX_LOCAL_MESSAGES {
        return Err(format!(
            "The local worker request held {} messages; the maximum is {MAX_LOCAL_MESSAGES}.",
            messages.len()
        ));
    }
    let mut out: Vec<Value> = Vec::with_capacity(messages.len());
    let mut total_chars = 0usize;
    for raw in messages {
        let obj = raw
            .as_object()
            .ok_or_else(|| "Every local worker message must be a JSON object.".to_string())?;
        for key in obj.keys() {
            if key != "role" && key != "content" {
                return Err(format!(
                    "The local worker request carried an unsupported message field '{key}'."
                ));
            }
        }
        let role = obj
            .get("role")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "Every local worker message needs a string role.".to_string())?;
        if !matches!(role, "system" | "user" | "assistant") {
            return Err(format!("The local worker message role '{role}' is not allowed."));
        }
        let content = obj
            .get("content")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "Every local worker message needs string content.".to_string())?;
        let chars = content.chars().count();
        if chars > MAX_LOCAL_MESSAGE_CHARS {
            return Err(format!(
                "A local worker message held {chars} characters; the maximum is {MAX_LOCAL_MESSAGE_CHARS}."
            ));
        }
        total_chars += chars;
        if total_chars > MAX_LOCAL_MESSAGE_CHARS {
            return Err(format!(
                "The local worker request held {total_chars} characters; the maximum is {MAX_LOCAL_MESSAGE_CHARS}."
            ));
        }
        out.push(json!({ "role": role, "content": content }));
    }
    Ok(out)
}

/// One bounded local chat completion. No cloud, no Ollama, no fallback.
#[tauri::command]
pub async fn jarvis_local_worker_chat(
    messages: Vec<Value>,
    model: Option<String>,
    max_tokens: Option<i32>,
    temperature: Option<f32>,
    timeout_ms: Option<u64>,
    request_id: Option<String>,
) -> Result<Value, String> {
    let base_url = llama_client::base_url();
    local_worker_chat_at(
        &base_url,
        expected_port_for(&base_url),
        messages,
        model,
        clamp_tokens(max_tokens),
        clamp_temperature(temperature),
        clamp_timeout(timeout_ms),
        request_id,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn local_worker_chat_at(
    base_url: &str,
    expected_port: u16,
    messages: Vec<Value>,
    model: Option<String>,
    max_tokens: i32,
    temperature: f32,
    timeout_ms: u64,
    request_id: Option<String>,
) -> Result<Value, String> {
    let endpoint = match validate_local_endpoint(base_url, expected_port) {
        Ok(endpoint) => endpoint,
        Err(rejection) => return Ok(endpoint_failure(rejection, base_url)),
    };
    let active = ActiveRequest::register(request_id);
    let cancel = active.flag();
    let dispatched = active.dispatched().clone();
    let responded = active.responded().clone();

    let mut identity = inspect_validated(&endpoint, cancel).await;
    if cancel.load(Ordering::SeqCst) {
        return Ok(failure(
            "cancelled",
            "The local worker was cancelled before a request was sent. Nothing from it was used.",
            &identity,
        ));
    }
    if !identity.accepted() {
        return Ok(identity_failure(&identity, base_url));
    }

    // The caller may name a model only when it agrees with the pinned identity.
    // The request field selects nothing else on a single-model llama-server, but
    // accepting an arbitrary string would make the persisted run describe a
    // model the application never verified.
    if let Some(requested) = model.as_deref().map(str::trim).filter(|v| !v.is_empty()) {
        if !model_id_matches(
            requested,
            EXPECTED_LOCAL_MODEL_ALIAS,
            EXPECTED_LOCAL_MODEL_FILE,
            EXPECTED_LOCAL_MODEL_PATH,
        ) {
            identity.identity_consistent = false;
            return Ok(failure(
                "local_identity_mismatch",
                &format!(
                    "The caller requested model '{requested}', which is not the verified production model {}.",
                    EXPECTED_LOCAL_MODEL_ALIAS
                ),
                &identity,
            ));
        }
    }
    let requested_model = EXPECTED_LOCAL_MODEL_ALIAS.to_string();

    let mut normalized_messages = match sanitize_messages(messages) {
        Ok(messages) => messages,
        Err(message) => {
            return Ok(failure("local_request_too_large", &message, &identity));
        }
    };
    if !normalized_messages
        .iter()
        .any(|message| message.get("role").and_then(|r| r.as_str()) == Some("system"))
    {
        normalized_messages.insert(0, json!({ "role": "system", "content": "/no_think" }));
    } else {
        for message in normalized_messages.iter_mut() {
            if message.get("role").and_then(|r| r.as_str()) == Some("system") {
                let content = message
                    .get("content")
                    .and_then(|c| c.as_str())
                    .unwrap_or("")
                    .to_string();
                if !content.contains("/no_think") {
                    message["content"] = json!(format!("{content}\n/no_think"));
                }
                break;
            }
        }
    }

    let body = json!({
        "model": requested_model,
        "messages": normalized_messages,
        "max_tokens": max_tokens,
        "temperature": temperature,
        "stream": false,
    });
    let serialized = match serde_json::to_vec(&body) {
        Ok(bytes) => bytes,
        Err(e) => {
            return Ok(failure(
                "local_transport_error",
                &format!("The local request could not be serialised: {e}"),
                &identity,
            ));
        }
    };
    if serialized.len() > MAX_LOCAL_REQUEST_BYTES {
        return Ok(failure(
            "local_request_too_large",
            &format!(
                "The local worker request serialised to {} bytes; the maximum is {MAX_LOCAL_REQUEST_BYTES}. Nothing was sent.",
                serialized.len()
            ),
            &identity,
        ));
    }

    let client = match local_client(Duration::from_millis(timeout_ms)) {
        Ok(client) => client,
        Err(e) => return Ok(failure("local_transport_error", &e, &identity)),
    };

    let started = Instant::now();
    let url = format!("{}/v1/chat/completions", endpoint.origin);
    // Build the POST ONCE and poll the cancellation flag while it is pending.
    // Dropping the future aborts the client request; no server process is
    // touched.
    let send = client
        .post(&url)
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .body(serialized)
        .send();
    tokio::pin!(send);
    // From this point the request is DISPATCHED: a cancellation or deadline is
    // a real provider attempt, never a free one.
    dispatched.store(true, Ordering::SeqCst);
    let response = loop {
        tokio::select! {
            result = &mut send => break result,
            _ = tokio::time::sleep(Duration::from_millis(100)) => {
                if cancel.load(Ordering::SeqCst) {
                    return Ok(failure_after_dispatch(
                        "cancelled",
                        &format!(
                            "The local worker was cancelled after {} ms. The client request was abandoned; nothing from it was used.",
                            started.elapsed().as_millis()
                        ),
                        &identity,
                        false,
                    ));
                }
                if started.elapsed() >= Duration::from_millis(timeout_ms) {
                    return Ok(failure_after_dispatch(
                        "local_timeout",
                        &format!(
                            "The local worker did not answer within {timeout_ms} ms. The request was abandoned; nothing from it was used."
                        ),
                        &identity,
                        false,
                    ));
                }
            }
        }
    };
    let response = match response {
        Ok(response) => response,
        Err(e) => {
            let code = if e.is_timeout() { "local_timeout" } else { "local_unavailable" };
            let message = if e.is_timeout() {
                format!(
                    "The local worker did not answer within {timeout_ms} ms. The request was abandoned; nothing from it was used."
                )
            } else {
                format!("The local inference request failed: {e}")
            };
            return Ok(failure_after_dispatch(code, &message, &identity, false));
        }
    };
    responded.store(true, Ordering::SeqCst);

    if !response.status().is_success() {
        let status = response.status();
        let body_text = match read_bounded_body(response).await {
            Ok(bytes) => String::from_utf8_lossy(&bytes).to_string(),
            Err(e) => format!("(the error body could not be read: {e})"),
        };
        let bounded = text::truncate_ellipsis(&body_text, 500);
        return Ok(failure_after_dispatch(
            "local_http_error",
            &format!("llama-server returned HTTP {status}: {bounded}"),
            &identity,
            true,
        ));
    }

    let body = match read_bounded_body(response).await {
        Ok(bytes) => bytes,
        Err(e) => {
            return Ok(failure_after_dispatch(
                "local_response_too_large",
                &e,
                &identity,
                true,
            ))
        }
    };
    let data: Value = match serde_json::from_slice(&body) {
        Ok(value) => value,
        Err(e) => {
            // A body that arrived but is not JSON is MALFORMED, not oversized
            // and not a transport failure. Keeping the three distinct is what
            // lets the renderer retry the right thing (nothing) and report the
            // real cause.
            return Ok(failure_after_dispatch(
                "local_malformed_response",
                &format!("The local response body was not valid JSON: {e}"),
                &identity,
                true,
            ));
        }
    };
    if cancel.load(Ordering::SeqCst) {
        return Ok(failure_after_dispatch(
            "cancelled",
            "The local worker was cancelled before its response was used. Nothing from it was used.",
            &identity,
            true,
        ));
    }

    let reported_model = data
        .get("model")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("")
        .to_string();
    identity.response_model = Some(reported_model.clone());
    identity.response_model_verified = model_id_matches(
        &reported_model,
        EXPECTED_LOCAL_MODEL_ALIAS,
        EXPECTED_LOCAL_MODEL_FILE,
        EXPECTED_LOCAL_MODEL_PATH,
    );
    identity.identity_consistent = identity.model_identity_verified
        && identity.build_verified == Some(true)
        && identity.response_model_verified;
    if !identity.response_model_verified {
        return Ok(failure_after_dispatch(
            "local_identity_mismatch",
            &format!(
                "The chat response did not identify the verified model {}. It reported {:?}; the reply was refused.",
                EXPECTED_LOCAL_MODEL_ALIAS,
                if reported_model.is_empty() {
                    "(no model)".to_string()
                } else {
                    reported_model.clone()
                }
            ),
            &identity,
            true,
        ));
    }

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
        "dispatchState": "response-received",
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
    use axum::{
        routing::{get, post},
        Router,
    };
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    #[test]
    fn endpoint_is_structurally_loopback_only() {
        assert!(validate_local_endpoint("http://127.0.0.1:8080", 8080).is_ok());
        assert!(validate_local_endpoint("http://localhost:8080", 8080).is_ok());
        assert!(validate_local_endpoint("http://[::1]:8080", 8080).is_ok());
        assert_eq!(
            validate_local_endpoint("http://localhost:8080", 8080).unwrap().origin,
            "http://127.0.0.1:8080"
        );

        assert_eq!(
            validate_local_endpoint("https://api.deepseek.com", 8080).unwrap_err().code,
            "endpoint_not_http"
        );
        assert_eq!(
            validate_local_endpoint("http://192.168.1.5:8080", 8080).unwrap_err().code,
            "endpoint_not_loopback"
        );
        assert_eq!(
            validate_local_endpoint("http://127.0.0.1.example.com:8080", 8080).unwrap_err().code,
            "endpoint_not_loopback"
        );
        assert_eq!(
            validate_local_endpoint("http://127.0.0.2:8080", 8080).unwrap_err().code,
            "endpoint_not_loopback"
        );
        assert_eq!(
            validate_local_endpoint("http://user:secret@127.0.0.1:8080", 8080).unwrap_err().code,
            "endpoint_userinfo_rejected"
        );
        assert_eq!(
            validate_local_endpoint("http://127.0.0.1:8080/?q=1", 8080).unwrap_err().code,
            "endpoint_query_rejected"
        );
        assert_eq!(
            validate_local_endpoint("http://127.0.0.1:8080/#x", 8080).unwrap_err().code,
            "endpoint_fragment_rejected"
        );
        assert_eq!(
            validate_local_endpoint("http://127.0.0.1:8080/v1", 8080).unwrap_err().code,
            "endpoint_path_rejected"
        );
        assert_eq!(
            validate_local_endpoint("http://127.0.0.1:9999", 8080).unwrap_err().code,
            "endpoint_port_rejected"
        );
        // An out-of-range port is refused; the URL crate may report it as a
        // missing/invalid port rather than a parse error.
        let out_of_range = validate_local_endpoint("http://127.0.0.1:99999", 8080).unwrap_err();
        assert!(
            out_of_range.code == "endpoint_malformed" || out_of_range.code == "endpoint_port_rejected",
            "unexpected code {}",
            out_of_range.code
        );
        let missing_port = validate_local_endpoint("http://127.0.0.1:", 8080).unwrap_err();
        assert!(
            missing_port.code == "endpoint_malformed" || missing_port.code == "endpoint_port_rejected",
            "unexpected code {}",
            missing_port.code
        );
        assert_eq!(
            validate_local_endpoint("127.0.0.1:8080", 8080).unwrap_err().code,
            "endpoint_malformed"
        );
    }

    #[test]
    fn expected_model_identity_is_exact_and_pinned() {
        let alias = EXPECTED_LOCAL_MODEL_ALIAS;
        let file = EXPECTED_LOCAL_MODEL_FILE;
        let path = EXPECTED_LOCAL_MODEL_PATH;
        // The ACTUAL production response fixture (llama.cpp build 10453):
        // /props.model_path, /v1/models[0].id and the chat response `model` all
        // carry this full Windows path. It must be accepted.
        assert!(model_identity_matches(&[path.to_string()], Some(path), alias, file, path));
        assert!(model_id_matches(path, alias, file, path));
        // Windows and POSIX separator forms of the SAME path are equivalent.
        assert!(model_identity_matches(
            &["C:/Users/goe/Llama.cpp/models/Qwen3.5-4B-Q4_K_M.gguf".to_string()],
            Some("c:/Users/goe/Llama.cpp/models/Qwen3.5-4B-Q4_K_M.gguf"),
            alias,
            file,
            path
        ));
        // An exact alias or basename is still a NAME, not proof of the file.
        // `/v1/models` alone is a refusal; `/props.model_path` is required.
        assert!(!model_identity_matches(&[alias.to_string()], None, alias, file, path));
        assert!(!model_identity_matches(&[file.to_string()], None, alias, file, path));
        // A basename at another location is not the production file.
        assert!(!model_identity_matches(
            &[file.to_string()],
            Some("C:\\models\\Qwen3.5-4B-Q4_K_M.gguf"),
            alias,
            file,
            path
        ));
        assert!(!model_identity_matches(
            &[file.to_string()],
            Some("/tmp/Qwen3.5-4B-Q4_K_M.gguf"),
            alias,
            file,
            path
        ));
        // Traversal, encoded separators, alternate filenames and legacy names.
        for hostile in [
            "C:\\Users\\goe\\Llama.cpp\\models\\..\\models\\Qwen3.5-4B-Q4_K_M.gguf",
            "C:\\Users\\goe\\Llama.cpp\\models\\%2e%2e\\Qwen3.5-4B-Q4_K_M.gguf",
            "C:\\Users\\goe\\Llama.cpp\\models\\Qwen3.5-4B.gguf",
            "C:\\Users\\goe\\Llama.cpp\\models\\qwen3-4b-instruct-2507-q4_k_m.gguf",
            "C:\\Users\\goe\\Llama.cpp\\models\\Qwen3.5-4B-Q4_K_M.gguf:stream",
            "\\\\server\\share\\Qwen3.5-4B-Q4_K_M.gguf",
            "llama.cpp/models/Qwen3.5-4B-Q4_K_M.gguf",
        ] {
            assert!(
                !path_components(hostile).is_some_and(|parts| {
                    parts == path_components(path).unwrap()
                }),
                "hostile path was accepted: {hostile}"
            );
        }
        assert!(!model_id_matches("qwen3.5:4b-cloud", alias, file, path));
        assert!(!model_id_matches("Qwen3.5-4B", alias, file, path));
        assert!(!model_id_matches(
            "qwen3-4b-instruct-2507-q4_k_m.gguf",
            alias,
            file,
            path
        ));
        // A mismatching model_path refuses even when an id looks right.
        assert!(!model_identity_matches(
            &[alias.to_string()],
            Some("C:\\models\\gemma-4-12b.gguf"),
            alias,
            file,
            path
        ));
    }

    #[test]
    fn build_identity_is_reported_honestly_and_null_is_refused() {
        assert_eq!(build_identity(Some("b10453-3cb7ffb1a"), "10453"), Some(true));
        assert_eq!(build_identity(Some("0.4.1-dev b11059"), "10453"), Some(false));
        assert_eq!(build_identity(Some("0.1.0-dev"), "10453"), None);
        assert_eq!(build_identity(None, "10453"), None);

        let mut identity = LocalWorkerIdentity::denied("http://127.0.0.1:8080");
        identity.loopback = true;
        identity.reachable = true;
        identity.model_loaded = true;
        identity.model_identity_verified = true;
        identity.identity_consistent = true;
        identity.build_verified = Some(true);
        assert!(identity.accepted());
        identity.build_verified = None;
        assert!(!identity.accepted(), "buildVerified: null must not count as verified");
        identity.build_verified = Some(false);
        assert!(!identity.accepted());
    }

    #[test]
    fn local_prerequisites_are_advisory_and_name_the_machine_specific_dependency() {
        let facts = prerequisites_payload();
        assert_eq!(facts["modelPath"], EXPECTED_LOCAL_MODEL_PATH);
        assert_eq!(facts["expectedBuild"], EXPECTED_LOCAL_BUILD);
        // The probe LIMIT is stated; it is not a memory guarantee and must not
        // become a gate.
        assert_eq!(facts["freeMemoryProbe"], "unavailable");
        assert_eq!(
            facts["workerTimeoutMs"].as_u64(),
            Some(MAX_LOCAL_TIMEOUT_MS)
        );
        // Presence is reported as a fact, never as a refusal on its own.
        assert!(facts["modelFilePresent"].is_boolean());
        let guidance = facts["guidance"].as_array().expect("guidance list");
        assert!(guidance.len() >= 3);
        assert!(guidance
            .iter()
            .any(|line| line.as_str().unwrap_or("").contains(EXPECTED_LOCAL_MODEL_PATH)));
    }

    fn fake_model() -> String {
        EXPECTED_LOCAL_MODEL_FILE.to_string()
    }

    /// The path a fake server reports. For the pinned model this is the REAL
    /// production path fixture, so the identity fixture exercises the shape the
    /// installed build 10453 actually returns. Any other model gets a different
    /// path, which must be refused.
    fn fake_model_path(model_file: &str) -> String {
        if model_file.eq_ignore_ascii_case(EXPECTED_LOCAL_MODEL_FILE) {
            EXPECTED_LOCAL_MODEL_PATH.to_string()
        } else {
            format!("C:\\models\\{model_file}")
        }
    }

    struct FakeServer {
        base: String,
        port: u16,
    }

    async fn spawn_server(
        model_file: String,
        build: String,
        chat_status: u16,
        delay_ms: u64,
        response_model: String,
        chat_calls: Arc<AtomicUsize>,
    ) -> FakeServer {
        let state = (model_file, build, chat_status, delay_ms, response_model, chat_calls.clone());
        let app = Router::new()
            .route("/health", get(|| async { axum::Json(json!({"status": "ok"})) }))
            .route(
                "/v1/models",
                get({
                    let state = state.clone();
                    move || {
                        let (model_file, _, _, _, _, _) = state.clone();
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
                        let (model_file, build, _, _, _, _) = state.clone();
                        async move {
                            axum::Json(json!({
                                "model_path": fake_model_path(&model_file),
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
                        let (_, _, status, delay, response_model, calls) = state.clone();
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
                                        "model": response_model,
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
        FakeServer {
            base: format!("http://127.0.0.1:{}", addr.port()),
            port: addr.port(),
        }
    }

    fn messages() -> Vec<Value> {
        vec![
            json!({ "role": "system", "content": "Return JSON." }),
            json!({ "role": "user", "content": "Extract." }),
        ]
    }

    async fn chat(server: &FakeServer, request_id: Option<String>) -> Value {
        local_worker_chat_at(
            &server.base,
            server.port,
            messages(),
            None,
            100,
            0.1,
            5_000,
            request_id,
        )
        .await
        .unwrap()
    }

    #[tokio::test]
    async fn correct_identity_performs_one_bounded_chat() {
        let calls = Arc::new(AtomicUsize::new(0));
        let server = spawn_server(
            fake_model(),
            "b10453-3cb7ffb1a".to_string(),
            200,
            0,
            EXPECTED_LOCAL_MODEL_ALIAS.to_string(),
            calls.clone(),
        )
        .await;
        let result = chat(&server, None).await;
        assert_eq!(result["ok"], true);
        assert_eq!(result["dispatchState"], "response-received");
        assert_eq!(result["identity"]["modelIdentityVerified"], true);
        assert_eq!(result["identity"]["buildVerified"], true);
        assert_eq!(result["identity"]["identityConsistent"], true);
        assert_eq!(result["identity"]["responseModelVerified"], true);
        assert_eq!(result["usage"]["promptTokens"], 10);
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn userinfo_endpoint_never_reaches_the_network() {
        let calls = Arc::new(AtomicUsize::new(0));
        let server = spawn_server(
            fake_model(),
            "b10453".to_string(),
            200,
            0,
            EXPECTED_LOCAL_MODEL_ALIAS.to_string(),
            calls.clone(),
        )
        .await;
        let userinfo = format!("http://user:secret@127.0.0.1:{}", server.port);
        let result = local_worker_chat_at(
            &userinfo,
            server.port,
            messages(),
            None,
            100,
            0.1,
            5_000,
            None,
        )
        .await
        .unwrap();
        assert_eq!(result["ok"], false);
        assert_eq!(result["errorCode"], "endpoint_userinfo_rejected");
        assert_eq!(
            calls.load(Ordering::SeqCst),
            0,
            "a userinfo URL must be rejected before any request is made"
        );
    }

    #[tokio::test]
    async fn wrong_model_is_refused_before_any_content_is_sent() {
        let calls = Arc::new(AtomicUsize::new(0));
        let server = spawn_server(
            "gemma-4-12b.gguf".to_string(),
            "b10453".to_string(),
            200,
            0,
            "gemma-4-12b".to_string(),
            calls.clone(),
        )
        .await;
        let result = chat(&server, None).await;
        assert_eq!(result["ok"], false);
        assert_eq!(result["errorCode"], "local_identity_mismatch");
        assert_eq!(calls.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn legacy_model_is_refused_before_any_content_is_sent() {
        let calls = Arc::new(AtomicUsize::new(0));
        let server = spawn_server(
            "qwen3-4b-instruct-2507-q4_k_m.gguf".to_string(),
            "b10453".to_string(),
            200,
            0,
            "qwen3-4b-instruct-2507-q4_k_m.gguf".to_string(),
            calls.clone(),
        )
        .await;
        let result = chat(&server, None).await;
        assert_eq!(result["ok"], false);
        assert_eq!(result["errorCode"], "local_identity_mismatch");
        assert_eq!(calls.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn isolated_build_is_refused_before_any_content_is_sent() {
        let calls = Arc::new(AtomicUsize::new(0));
        let server = spawn_server(
            fake_model(),
            "b11059".to_string(),
            200,
            0,
            EXPECTED_LOCAL_MODEL_ALIAS.to_string(),
            calls.clone(),
        )
        .await;
        let result = chat(&server, None).await;
        assert_eq!(result["ok"], false);
        assert_eq!(result["errorCode"], "local_build_mismatch");
        assert_eq!(calls.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn missing_build_is_refused_before_any_content_is_sent() {
        let calls = Arc::new(AtomicUsize::new(0));
        let server = spawn_server(
            fake_model(),
            String::new(),
            200,
            0,
            EXPECTED_LOCAL_MODEL_ALIAS.to_string(),
            calls.clone(),
        )
        .await;
        let result = chat(&server, None).await;
        assert_eq!(result["ok"], false);
        assert_eq!(result["errorCode"], "local_build_unverified");
        assert_eq!(calls.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn chat_response_model_mismatch_is_refused() {
        let calls = Arc::new(AtomicUsize::new(0));
        let server = spawn_server(
            fake_model(),
            "b10453".to_string(),
            200,
            0,
            "some-other-model".to_string(),
            calls.clone(),
        )
        .await;
        let result = chat(&server, None).await;
        assert_eq!(result["ok"], false);
        assert_eq!(result["errorCode"], "local_identity_mismatch");
        assert_eq!(result["identity"]["responseModelVerified"], false);
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn oversized_request_is_refused_before_content_is_sent() {
        let calls = Arc::new(AtomicUsize::new(0));
        let server = spawn_server(
            fake_model(),
            "b10453".to_string(),
            200,
            0,
            EXPECTED_LOCAL_MODEL_ALIAS.to_string(),
            calls.clone(),
        )
        .await;
        let too_many: Vec<Value> = (0..(MAX_LOCAL_MESSAGES + 1))
            .map(|i| json!({ "role": "user", "content": format!("message {i}") }))
            .collect();
        let result = local_worker_chat_at(
            &server.base,
            server.port,
            too_many,
            None,
            100,
            0.1,
            5_000,
            None,
        )
        .await
        .unwrap();
        assert_eq!(result["ok"], false);
        assert_eq!(result["errorCode"], "local_request_too_large");
        assert_eq!(calls.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn unsupported_message_fields_are_refused() {
        let calls = Arc::new(AtomicUsize::new(0));
        let server = spawn_server(
            fake_model(),
            "b10453".to_string(),
            200,
            0,
            EXPECTED_LOCAL_MODEL_ALIAS.to_string(),
            calls.clone(),
        )
        .await;
        let hostile = vec![json!({
            "role": "user",
            "content": "Extract.",
            "tools": [{ "type": "function" }]
        })];
        let result = local_worker_chat_at(
            &server.base,
            server.port,
            hostile,
            None,
            100,
            0.1,
            5_000,
            None,
        )
        .await
        .unwrap();
        assert_eq!(result["ok"], false);
        assert_eq!(result["errorCode"], "local_request_too_large");
        assert_eq!(calls.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn unavailable_runtime_is_reported_clearly() {
        let identity = inspect_local_runtime_at("http://127.0.0.1:1", 1).await;
        assert!(identity.loopback);
        assert!(!identity.reachable);
        let result = local_worker_chat_at(
            "http://127.0.0.1:1",
            1,
            messages(),
            None,
            100,
            0.1,
            1_000,
            None,
        )
        .await
        .unwrap();
        assert_eq!(result["ok"], false);
        assert_eq!(result["errorCode"], "local_unavailable");
        assert_eq!(result["dispatchState"], "not-dispatched");
    }

    #[tokio::test]
    async fn http_error_is_a_transport_failure_not_a_finding() {
        let calls = Arc::new(AtomicUsize::new(0));
        let server = spawn_server(
            fake_model(),
            "b10453".to_string(),
            500,
            0,
            EXPECTED_LOCAL_MODEL_ALIAS.to_string(),
            calls.clone(),
        )
        .await;
        let result = chat(&server, None).await;
        assert_eq!(result["ok"], false);
        assert_eq!(result["errorCode"], "local_http_error");
        assert_eq!(result["dispatchState"], "response-received");
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn timeout_is_bounded_and_reported() {
        let calls = Arc::new(AtomicUsize::new(0));
        let server = spawn_server(
            fake_model(),
            "b10453".to_string(),
            200,
            1_500,
            EXPECTED_LOCAL_MODEL_ALIAS.to_string(),
            calls.clone(),
        )
        .await;
        let result = local_worker_chat_at(
            &server.base,
            server.port,
            messages(),
            None,
            100,
            0.1,
            1_000,
            None,
        )
        .await
        .unwrap();
        assert_eq!(result["ok"], false);
        assert_eq!(result["errorCode"], "local_timeout");
        assert_eq!(result["dispatchState"], "dispatched");
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn cancellation_stops_the_client_request() {
        let calls = Arc::new(AtomicUsize::new(0));
        let server = spawn_server(
            fake_model(),
            "b10453".to_string(),
            200,
            3_000,
            EXPECTED_LOCAL_MODEL_ALIAS.to_string(),
            calls.clone(),
        )
        .await;
        let request_id = "cancel-test".to_string();
        let cancel_id = request_id.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(250)).await;
            let result = jarvis_local_worker_cancel(cancel_id).unwrap();
            assert_eq!(result["cancelled"], true);
            assert_eq!(result["dispatched"], true);
            assert_eq!(result["responded"], false);
        });
        let started = Instant::now();
        let result = local_worker_chat_at(
            &server.base,
            server.port,
            messages(),
            None,
            100,
            0.1,
            10_000,
            Some(request_id),
        )
        .await
        .unwrap();
        assert_eq!(result["ok"], false);
        assert_eq!(result["errorCode"], "cancelled");
        assert_eq!(result["dispatchState"], "dispatched");
        assert!(started.elapsed() < Duration::from_secs(2));
    }

    #[tokio::test]
    async fn cancellation_reports_an_unknown_request_as_not_dispatched() {
        let result = jarvis_local_worker_cancel("never-registered-request".to_string()).unwrap();
        assert_eq!(result["cancelled"], false);
        assert_eq!(result["dispatched"], false);
        assert_eq!(result["responded"], false);
    }

    #[tokio::test]
    async fn redirect_is_not_followed_and_the_body_is_not_forwarded() {
        let calls_b = Arc::new(AtomicUsize::new(0));
        let server_b = spawn_server(
            fake_model(),
            "b10453".to_string(),
            200,
            0,
            EXPECTED_LOCAL_MODEL_ALIAS.to_string(),
            calls_b.clone(),
        )
        .await;

        // Server A answers identity correctly but redirects the POST.
        let calls_a = Arc::new(AtomicUsize::new(0));
        let redirect_base = server_b.base.clone();
        let state = (fake_model(), calls_a.clone());
        let app = Router::new()
            .route("/health", get(|| async { axum::Json(json!({"status": "ok"})) }))
            .route(
                "/v1/models",
                get({
                    let state = state.clone();
                    move || {
                        let (model, _) = state.clone();
                        async move { axum::Json(json!({ "data": [{ "id": model }] })) }
                    }
                }),
            )
            .route(
                "/props",
                get({
                    let state = state.clone();
                    move || {
                        let (model, _) = state.clone();
                        async move {
                            axum::Json(json!({
                                "model_path": fake_model_path(&model),
                                "build_info": "b10453",
                            }))
                        }
                    }
                }),
            )
            .route(
                "/v1/chat/completions",
                post({
                    let state = state.clone();
                    let target = redirect_base.clone();
                    move || {
                        let (_, calls) = state.clone();
                        let target = target.clone();
                        async move {
                            calls.fetch_add(1, Ordering::SeqCst);
                            let location = format!("{target}/v1/chat/completions");
                            (
                                axum::http::StatusCode::TEMPORARY_REDIRECT,
                                [(axum::http::header::LOCATION, location)],
                                "redirect",
                            )
                        }
                    }
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });
        let base = format!("http://127.0.0.1:{}", addr.port());
        let result = local_worker_chat_at(&base, addr.port(), messages(), None, 100, 0.1, 5_000, None)
            .await
            .unwrap();
        assert_eq!(result["ok"], false);
        assert_eq!(result["errorCode"], "local_http_error");
        assert_eq!(calls_a.load(Ordering::SeqCst), 1);
        assert_eq!(
            calls_b.load(Ordering::SeqCst),
            0,
            "a redirected POST must never deliver its body to the redirect destination"
        );
    }

    #[tokio::test]
    async fn permanent_redirect_308_is_also_not_followed() {
        let calls_b = Arc::new(AtomicUsize::new(0));
        let server_b = spawn_server(
            fake_model(),
            "b10453".to_string(),
            200,
            0,
            EXPECTED_LOCAL_MODEL_ALIAS.to_string(),
            calls_b.clone(),
        )
        .await;
        let calls_a = Arc::new(AtomicUsize::new(0));
        let redirect_base = server_b.base.clone();
        let state = (fake_model(), calls_a.clone());
        let app = Router::new()
            .route("/health", get(|| async { axum::Json(json!({"status": "ok"})) }))
            .route(
                "/v1/models",
                get({
                    let state = state.clone();
                    move || {
                        let (model, _) = state.clone();
                        async move { axum::Json(json!({ "data": [{ "id": model }] })) }
                    }
                }),
            )
            .route(
                "/props",
                get({
                    let state = state.clone();
                    move || {
                        let (model, _) = state.clone();
                        async move {
                            axum::Json(json!({
                                "model_path": fake_model_path(&model),
                                "build_info": "b10453",
                            }))
                        }
                    }
                }),
            )
            .route(
                "/v1/chat/completions",
                post({
                    let state = state.clone();
                    let target = redirect_base.clone();
                    move || {
                        let (_, calls) = state.clone();
                        let target = target.clone();
                        async move {
                            calls.fetch_add(1, Ordering::SeqCst);
                            let location = format!("{target}/v1/chat/completions");
                            (
                                axum::http::StatusCode::PERMANENT_REDIRECT,
                                [(axum::http::header::LOCATION, location)],
                                "redirect",
                            )
                        }
                    }
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });
        let base = format!("http://127.0.0.1:{}", addr.port());
        let result = local_worker_chat_at(&base, addr.port(), messages(), None, 100, 0.1, 5_000, None)
            .await
            .unwrap();
        assert_eq!(result["ok"], false);
        assert_eq!(result["errorCode"], "local_http_error");
        assert_eq!(calls_b.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn proxy_environment_does_not_route_loopback_content() {
        // Serialise this test against the process environment. `no_proxy()` is
        // what makes the assertion hold; the proxy counter is the proof.
        static ENV_LOCK: Mutex<()> = Mutex::new(());
        let _guard = ENV_LOCK.lock().unwrap();

        let proxy_calls = Arc::new(AtomicUsize::new(0));
        let proxy_state = proxy_calls.clone();
        let proxy_app = Router::new().fallback(move || {
            let calls = proxy_state.clone();
            async move {
                calls.fetch_add(1, Ordering::SeqCst);
                "proxied"
            }
        });
        let proxy_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let proxy_addr = proxy_listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(proxy_listener, proxy_app).await.unwrap();
        });

        let calls = Arc::new(AtomicUsize::new(0));
        let server = spawn_server(
            fake_model(),
            "b10453".to_string(),
            200,
            0,
            EXPECTED_LOCAL_MODEL_ALIAS.to_string(),
            calls.clone(),
        )
        .await;

        let proxy = format!("http://127.0.0.1:{}", proxy_addr.port());
        let previous_http = std::env::var("HTTP_PROXY").ok();
        let previous_https = std::env::var("HTTPS_PROXY").ok();
        let previous_all = std::env::var("ALL_PROXY").ok();
        std::env::set_var("HTTP_PROXY", &proxy);
        std::env::set_var("HTTPS_PROXY", &proxy);
        std::env::set_var("ALL_PROXY", &proxy);
        let result = chat(&server, None).await;
        match previous_http {
            Some(value) => std::env::set_var("HTTP_PROXY", value),
            None => std::env::remove_var("HTTP_PROXY"),
        }
        match previous_https {
            Some(value) => std::env::set_var("HTTPS_PROXY", value),
            None => std::env::remove_var("HTTPS_PROXY"),
        }
        match previous_all {
            Some(value) => std::env::set_var("ALL_PROXY", value),
            None => std::env::remove_var("ALL_PROXY"),
        }

        assert_eq!(result["ok"], true);
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(proxy_calls.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn oversized_response_body_is_refused() {
        let calls = Arc::new(AtomicUsize::new(0));
        let state = (fake_model(), calls.clone());
        let app = Router::new()
            .route("/health", get(|| async { axum::Json(json!({"status": "ok"})) }))
            .route(
                "/v1/models",
                get({
                    let state = state.clone();
                    move || {
                        let (model, _) = state.clone();
                        async move { axum::Json(json!({ "data": [{ "id": model }] })) }
                    }
                }),
            )
            .route(
                "/props",
                get({
                    let state = state.clone();
                    move || {
                        let (model, _) = state.clone();
                        async move {
                            axum::Json(json!({
                                "model_path": fake_model_path(&model),
                                "build_info": "b10453",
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
                        let (_, calls) = state.clone();
                        async move {
                            calls.fetch_add(1, Ordering::SeqCst);
                            "x".repeat(MAX_LOCAL_RESPONSE_BYTES + 1024)
                        }
                    }
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });
        let base = format!("http://127.0.0.1:{}", addr.port());
        let result = local_worker_chat_at(&base, addr.port(), messages(), None, 100, 0.1, 5_000, None)
            .await
            .unwrap();
        assert_eq!(result["ok"], false);
        assert_eq!(result["errorCode"], "local_response_too_large");
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn malformed_response_body_is_distinct_from_oversized() {
        let calls = Arc::new(AtomicUsize::new(0));
        let state = (fake_model(), calls.clone());
        let app = Router::new()
            .route("/health", get(|| async { axum::Json(json!({"status": "ok"})) }))
            .route(
                "/v1/models",
                get({
                    let state = state.clone();
                    move || {
                        let (model, _) = state.clone();
                        async move { axum::Json(json!({ "data": [{ "id": model }] })) }
                    }
                }),
            )
            .route(
                "/props",
                get({
                    let state = state.clone();
                    move || {
                        let (model, _) = state.clone();
                        async move {
                            axum::Json(json!({
                                "model_path": fake_model_path(&model),
                                "build_info": "b10453",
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
                        let (_, calls) = state.clone();
                        async move {
                            calls.fetch_add(1, Ordering::SeqCst);
                            (axum::http::StatusCode::OK, "{\"choices\":")
                        }
                    }
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });
        let base = format!("http://127.0.0.1:{}", addr.port());
        let result = local_worker_chat_at(&base, addr.port(), messages(), None, 100, 0.1, 5_000, None)
            .await
            .unwrap();
        assert_eq!(result["ok"], false);
        assert_eq!(
            result["errorCode"], "local_malformed_response",
            "a body that arrived but is not JSON must be malformed, not oversized"
        );
        assert_ne!(result["errorCode"], "local_response_too_large");
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }
}
