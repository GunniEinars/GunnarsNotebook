/**
 * telegram_bot.rs — Telegram Bot integration for Gunnars Notebook.
 *
 * Handles two message types:
 *   TEXT    → AI path (via API server → BackendRouter → CRUD action blocks → reply)
 *   MEDIA   → Ingest path (download → save → asset record → ingest job → immediate reply)
 *
 * Media files are saved to {app_data_dir}/telegram_downloads/{uuid}/{filename}
 * and linked to the "Telegram Inbox" knowledge base (auto-created on first use).
 *
 * The bot is started/stopped via Tauri commands (telegram_start / telegram_stop).
 * On app startup, it auto-starts if a token is stored in user_preferences.
 */
use base64;
use once_cell::sync::Lazy;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

// ── Global bot state ──────────────────────────────────────────────────────────

struct BotState {
    running: Arc<AtomicBool>,
    failure_count: Arc<AtomicU32>, // Track consecutive polling failures
    username: String,              // e.g. "@GunnarsNotebookBot"
    #[allow(dead_code)]
    data_dir: PathBuf, // retained for future use (hot-reload, debug info)
}

static BOT_STATE: Lazy<Mutex<Option<BotState>>> = Lazy::new(|| Mutex::new(None));

// Stores the most recent chat_id seen — used for proactive push notifications
static LAST_KNOWN_CHAT_ID: Lazy<Mutex<i64>> = Lazy::new(|| Mutex::new(0));

// Approval results from Telegram inline keyboard — drained by `telegram_drain_approval_results`
// Each entry: (approval_id, is_approved)
static TELEGRAM_APPROVAL_RESULTS: Lazy<Mutex<Vec<(String, bool)>>> =
    Lazy::new(|| Mutex::new(Vec::new()));

/// Drain all pending Telegram approval results (approve/reject from inline keyboard).
/// Returns all accumulated results since last drain and clears the queue.
pub fn drain_approval_results() -> Vec<(String, bool)> {
    let mut queue = TELEGRAM_APPROVAL_RESULTS.lock().unwrap();
    std::mem::take(&mut *queue)
}

/// Send an approval request message with inline keyboard buttons.
/// approval_id is embedded in the callback data so the bot can route the response.
pub async fn send_approval_request(token: &str, approval_id: &str, message: &str) -> bool {
    let chat_id = { *LAST_KNOWN_CHAT_ID.lock().unwrap() };
    if chat_id == 0 {
        println!("[TelegramBot] No known chat_id for approval request — not sent");
        return false;
    }

    let url = format!("{}{}/sendMessage", TELEGRAM_API_BASE, token);
    let client = reqwest::Client::new();
    let body = serde_json::json!({
        "chat_id": chat_id,
        "text": message,
        "parse_mode": "Markdown",
        "reply_markup": {
            "inline_keyboard": [[
                {
                    "text": "✅ Approve",
                    "callback_data": format!("approve:{}", approval_id)
                },
                {
                    "text": "❌ Reject",
                    "callback_data": format!("reject:{}", approval_id)
                }
            ]]
        }
    });

    match client.post(&url).json(&body).send().await {
        Ok(resp) => {
            if resp.status().is_success() {
                println!("[TelegramBot] Approval request sent for id={}", approval_id);
                true
            } else {
                let status = resp.status();
                eprintln!("[TelegramBot] Failed to send approval request: HTTP {}", status);
                false
            }
        }
        Err(e) => {
            eprintln!("[TelegramBot] Error sending approval request: {}", e);
            false
        }
    }
}

// ── Telegram Bot API constants ────────────────────────────────────────────────

const TELEGRAM_API_BASE: &str = "https://api.telegram.org/bot";
const TELEGRAM_FILE_BASE: &str = "https://api.telegram.org/file/bot";

// Foreground model — always resident, fast cold-start for responsive Telegram replies
// Uses function call at runtime to allow environment variable override
fn telegram_model() -> String {
    crate::constants::default_foreground_model()
}

// ── MIME type support ─────────────────────────────────────────────────────────

fn mime_to_ext(mime: &str) -> Option<&'static str> {
    match mime {
        "image/jpeg" | "image/jpg" => Some("jpg"),
        "image/png" => Some("png"),
        "image/gif" => Some("gif"),
        "image/webp" => Some("webp"),
        "application/pdf" => Some("pdf"),
        "application/msword" => Some("doc"),
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document" => Some("docx"),
        "text/plain" => Some("txt"),
        _ => None,
    }
}

fn is_supported_document_mime(mime: &str) -> bool {
    mime_to_ext(mime).is_some()
}

/// Returns "IMAGE_PREPROCESS" for images, "PDF_PREPROCESS" for docs.
fn mime_to_job_type(mime: &str) -> &'static str {
    if mime.starts_with("image/") {
        "IMAGE_PREPROCESS"
    } else {
        "PDF_PREPROCESS"
    }
}

// ── Image Resizing ───────────────────────────────────────────────────────────

/// Resize image bytes to max_dimension, preserving aspect ratio.
/// Returns JPEG bytes. If decoding fails, returns original bytes unchanged.
pub(crate) fn resize_image_bytes(raw_bytes: &[u8], max_dimension: u32) -> Vec<u8> {
    resize_image_bytes_with_quality(raw_bytes, max_dimension, 82)
}

/// Resize and re-encode an image as JPEG with explicit quality (1–100).
/// quality=82 is good visual quality with ~40% smaller files vs quality=95.
/// quality=70 is acceptable for thumbnails/embeds with ~60% smaller files.
pub(crate) fn resize_image_bytes_with_quality(raw_bytes: &[u8], max_dimension: u32, quality: u8) -> Vec<u8> {
    use image::ImageReader;
    use image::codecs::jpeg::JpegEncoder;
    use std::io::Cursor;

    let reader = match ImageReader::new(Cursor::new(raw_bytes)).with_guessed_format() {
        Ok(r) => r,
        Err(_) => return raw_bytes.to_vec(),
    };
    let img = match reader.decode() {
        Ok(img) => img,
        Err(e) => {
            eprintln!("[ImageResize] Failed to decode image: {}", e);
            return raw_bytes.to_vec();
        }
    };

    let (w, h) = (img.width(), img.height());
    let target = if w <= max_dimension && h <= max_dimension {
        img
    } else {
        let resized = img.resize(max_dimension, max_dimension, image::imageops::FilterType::Lanczos3);
        eprintln!(
            "[ImageResize] {}x{} → {}x{} (max {} q{})",
            w, h, resized.width(), resized.height(), max_dimension, quality
        );
        resized
    };

    let rgb = target.to_rgb8();
    let mut buf = Cursor::new(Vec::new());
    let mut encoder = JpegEncoder::new_with_quality(&mut buf, quality);
    match encoder.encode(rgb.as_raw(), rgb.width(), rgb.height(), image::ColorType::Rgb8.into()) {
        Ok(_) => buf.into_inner(),
        Err(_) => raw_bytes.to_vec(),
    }
}

// ── Public API ────────────────────────────────────────────────────────────────

/// Returns (is_running, bot_username). Thread-safe.
/// is_running=true when polling loop is active and connected (< 3 consecutive failures).
/// is_running=false but username=Some means reconnecting (polling loop alive but degraded).
pub fn get_status() -> (bool, Option<String>) {
    let state = BOT_STATE.lock().unwrap();
    match &*state {
        Some(s) if s.running.load(Ordering::Relaxed) => {
            let failures = s.failure_count.load(Ordering::Relaxed);
            if failures >= 3 {
                // Degraded — polling loop is still alive and retrying with backoff
                (false, Some(s.username.clone()))
            } else {
                (true, Some(s.username.clone()))
            }
        }
        _ => (false, None),
    }
}

/// Validate a bot token by calling Telegram's getMe endpoint.
/// Returns the bot's @username on success.
pub async fn test_token(token: &str) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| format!("HTTP client error: {}", e))?;

    let url = format!("{}{}/getMe", TELEGRAM_API_BASE, token);
    let resp: serde_json::Value = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Network error: {}", e))?
        .json()
        .await
        .map_err(|e| format!("Parse error: {}", e))?;

    if resp["ok"].as_bool() != Some(true) {
        let desc = resp["description"]
            .as_str()
            .unwrap_or("Invalid token")
            .to_string();
        return Err(desc);
    }

    let username = resp["result"]["username"]
        .as_str()
        .unwrap_or("unknown")
        .to_string();
    Ok(username)
}

/// Start the bot. Validates token, ensures downloads directory, spawns polling loop.
/// Returns the bot's @username on success.
pub async fn start(token: String, data_dir: PathBuf) -> Result<String, String> {
    // Validate token
    let username = test_token(&token).await?;
    let display_name = format!("@{}", username);

    // Ensure permanent download directory exists
    let downloads_root = data_dir.join("telegram_downloads");
    std::fs::create_dir_all(&downloads_root)
        .map_err(|e| format!("Failed to create telegram_downloads dir: {}", e))?;

    // Stop any existing instance
    stop_inner();

    // Register new state
    let running = Arc::new(AtomicBool::new(true));
    let failure_count = Arc::new(AtomicU32::new(0));
    {
        let mut state = BOT_STATE.lock().unwrap();
        *state = Some(BotState {
            running: running.clone(),
            failure_count: failure_count.clone(),
            username: display_name.clone(),
            data_dir: data_dir.clone(),
        });
    }

    // Restore the last-known chat_id from prefs so proactive pushes work
    // immediately after a restart (before the user re-messages the bot).
    let persisted_chat_id = read_chat_id_from_db();
    if persisted_chat_id != 0 {
        if let Ok(mut id) = LAST_KNOWN_CHAT_ID.lock() {
            if *id == 0 {
                *id = persisted_chat_id;
                println!("[TelegramBot] Restored chat_id from prefs for proactive push");
            }
        }
    }

    // Spawn polling loop
    let token_clone = token.clone();
    let running_clone = running.clone();
    let failure_count_clone = failure_count.clone();
    tokio::spawn(async move {
        polling_loop(token_clone, running_clone, failure_count_clone, data_dir).await;
    });

    println!("[TelegramBot] Started as {}", display_name);
    Ok(display_name)
}

/// Stop the running bot. Safe to call when no bot is running.
pub fn stop() {
    stop_inner();
}

/// Auto-start the bot at app startup if a token is stored in user_preferences.
pub async fn auto_start_if_configured(data_dir: PathBuf) {
    let token = read_bot_token_from_db();
    if let Some(token) = token {
        if !token.trim().is_empty() {
            println!("[TelegramBot] Auto-starting from stored configuration...");

            // Poll API server health until ready or timeout (30 seconds)
            // This ensures the API server is actually listening before we start the bot
            println!("[TelegramBot] Waiting for API server to be ready...");
            let api_ready = wait_for_api_server(30).await;
            
            if !api_ready {
                eprintln!("[TelegramBot] Warning: API server not ready after 30s, starting anyway");
            }

            // Pre-warm the model before Telegram requests come in
            // This ensures fast response times when users send messages
            println!("[TelegramBot] Pre-warming model for Telegram requests...");
            let _ = crate::commands::warm_model(&telegram_model()).await;

            // Retry before giving up. `start()` validates the token against
            // api.telegram.org, and at boot the network stack is often not ready
            // yet — a transient DNS/connect failure used to disable Telegram for
            // the WHOLE session while telling the user to "check token in
            // Settings", which was never the problem.
            const ATTEMPTS: u32 = 4;
            let mut last_err = String::new();
            for attempt in 1..=ATTEMPTS {
                match start(token.clone(), data_dir.clone()).await {
                    Ok(username) => {
                        println!("[TelegramBot] Auto-started as {}", username);
                        return;
                    }
                    Err(e) => {
                        last_err = e;
                        // A rejected token will be rejected every time; only a
                        // reachability problem is worth waiting out.
                        let looks_like_bad_token = last_err.contains("401")
                            || last_err.to_lowercase().contains("unauthorized");
                        if looks_like_bad_token || attempt == ATTEMPTS {
                            break;
                        }
                        let backoff = 3 * attempt as u64;
                        println!(
                            "[TelegramBot] Auto-start attempt {}/{} failed ({}) — retrying in {}s",
                            attempt, ATTEMPTS, last_err, backoff
                        );
                        tokio::time::sleep(std::time::Duration::from_secs(backoff)).await;
                    }
                }
            }
            if last_err.contains("401") || last_err.to_lowercase().contains("unauthorized") {
                eprintln!(
                    "[TelegramBot] Auto-start failed: Telegram rejected the token ({}). Update it in Settings -> Integrations.",
                    last_err
                );
            } else {
                eprintln!(
                    "[TelegramBot] Auto-start gave up after {} attempts: {}. The token is probably fine - api.telegram.org was unreachable at startup. Use Settings -> Integrations to start the bot once you are online.",
                    ATTEMPTS, last_err
                );
            }
        }
    }
}

/// Wait for API server to become healthy by polling the health endpoint.
/// Returns true if server becomes healthy within timeout seconds.
async fn wait_for_api_server(timeout_secs: u64) -> bool {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(5))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());
    
    let start = std::time::Instant::now();
    let health_url = crate::constants::API_SERVER_URL;
    
    while start.elapsed().as_secs() < timeout_secs {
        match client.get(health_url).send().await {
            Ok(resp) if resp.status().is_success() => {
                println!("[TelegramBot] API server is ready");
                return true;
            }
            Ok(resp) => {
                println!("[TelegramBot] API server responded: {}", resp.status());
            }
            Err(e) => {
                println!("[TelegramBot] API server not ready: {}", e);
            }
        }
        
        // Wait 1 second before retry
        tokio::time::sleep(tokio::time::Duration::from_secs(1)).await;
    }
    
    false
}

// ── Internal helpers ──────────────────────────────────────────────────────────

fn stop_inner() {
    let mut state = BOT_STATE.lock().unwrap();
    if let Some(s) = &*state {
        s.running.store(false, Ordering::Relaxed);
        println!("[TelegramBot] Stop signal sent");
    }
    *state = None;
}

async fn polling_loop(
    token: String,
    running: Arc<AtomicBool>,
    failure_count: Arc<AtomicU32>,
    data_dir: PathBuf,
) {
    // Polling client: 45s timeout covers 30s long-poll + margin
    let poll_client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(45))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());

    // Download client: no timeout — file downloads can be arbitrarily large
    let dl_client = reqwest::Client::new();

    let mut offset: i64 = 0;
    println!("[TelegramBot] Polling loop started");

    while running.load(Ordering::Relaxed) {
        match get_updates(&poll_client, &token, offset).await {
            Ok(updates) => {
                // Reset failure count on successful poll
                failure_count.store(0, Ordering::Relaxed);
                for update in updates {
                    if let Some(update_id) = update.get("update_id").and_then(|v| v.as_i64()) {
                        offset = update_id + 1;
                    }

                    if let Some(message) = update.get("message") {
                        process_message(&poll_client, &dl_client, &token, message, &data_dir).await;
                    }

                    if let Some(callback_json) = update.get("callback_query") {
                        if let Ok(callback) = serde_json::from_value::<CallbackQuery>(callback_json.clone()) {
                            let _ = handle_callback_query(&poll_client, &token, &callback).await;
                        }
                    }
                }
            }
            Err(e) => {
                // Increment failure counter
                let failures = failure_count.fetch_add(1, Ordering::Relaxed) + 1;
                eprintln!(
                    "[TelegramBot] getUpdates error #{}: {} — retrying...",
                    failures, e
                );

                // Exponential backoff: 5s, 10s, 20s, 30s, 30s, 30s...
                // Never die permanently — always retry with backoff
                let backoff_secs =
                    std::cmp::min(5u64 * (1u64 << std::cmp::min(failures as u64 - 1, 3)), 30);

                if failures >= 3 {
                    // Mark as disconnected for UI status, but keep retrying
                    eprintln!(
                        "[TelegramBot] {} consecutive failures — backoff {}s (will keep retrying)",
                        failures, backoff_secs
                    );
                }

                if running.load(Ordering::Relaxed) {
                    tokio::time::sleep(tokio::time::Duration::from_secs(backoff_secs)).await;
                }
            }
        }
    }

    println!(
        "[TelegramBot] Polling loop stopped (failures: {})",
        failure_count.load(Ordering::Relaxed)
    );
}

// ── Callback Query handling ────────────────────────────────────────────────────

#[derive(Debug, serde::Deserialize)]
struct CallbackQuery {
    id: String,
    from: serde_json::Value,
    #[allow(dead_code)]
    message: Option<serde_json::Value>,
    #[allow(dead_code)]
    chat_instance: Option<String>,
    data: Option<String>,
}

async fn handle_callback_query(
    client: &reqwest::Client,
    token: &str,
    callback: &CallbackQuery,
) -> Result<(), String> {
    let chat_id = callback.from["id"].as_i64().unwrap_or(0);
    let data = callback.data.as_deref().unwrap_or("");
    
    println!("[TelegramBot] Callback query: {} from user {}", data, chat_id);
    
    let parts: Vec<&str> = data.splitn(2, ':').collect();
    if parts.len() != 2 {
        println!("[TelegramBot] Invalid callback data format");
        return answer_callback_query(client, token, &callback.id, "Invalid command").await;
    }
    
    let action = parts[0];
    let target_id = parts[1];
    
    match action {
        "approve" => {
            println!("[TelegramBot] Approving action: {}", target_id);
            // Push approval result to queue — drained by frontend polling
            {
                let mut queue = TELEGRAM_APPROVAL_RESULTS.lock().unwrap();
                queue.push((target_id.to_string(), true));
            }
            let _ = answer_callback_query(client, token, &callback.id, "Approved! ✅ Executing now…").await;
            send_message(client, token, chat_id, "✅ *Approved* — Atlas is executing the action now. You'll get a confirmation shortly.").await;
        }
        "reject" => {
            println!("[TelegramBot] Rejecting action: {}", target_id);
            {
                let mut queue = TELEGRAM_APPROVAL_RESULTS.lock().unwrap();
                queue.push((target_id.to_string(), false));
            }
            let _ = answer_callback_query(client, token, &callback.id, "Dismissed ❌").await;
            send_message(client, token, chat_id, "❌ *Dismissed* — action will not be executed.").await;
        }
        _ => {
            println!("[TelegramBot] Unknown callback action: {}", action);
            let _ = answer_callback_query(client, token, &callback.id, "Unknown command").await;
        }
    }
    
    Ok(())
}

async fn answer_callback_query(
    client: &reqwest::Client,
    token: &str,
    callback_id: &str,
    text: &str,
) -> Result<(), String> {
    let url = format!("{}{}/answerCallbackQuery", TELEGRAM_API_BASE, token);
    
    let body = serde_json::json!({
        "callback_query_id": callback_id,
        "text": text
    });
    
    client
        .post(&url)
        .json(&body)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    
    Ok(())
}

// ── Update polling ─────────────────────────────────────────────────────────────

async fn get_updates(
    client: &reqwest::Client,
    token: &str,
    offset: i64,
) -> Result<Vec<serde_json::Value>, String> {
    let url = format!("{}{}/getUpdates", TELEGRAM_API_BASE, token);

    let resp: serde_json::Value = client
        .get(&url)
        .query(&[
            ("offset", offset.to_string()),
            ("timeout", "30".to_string()),
            ("allowed_updates", r#"["message", "callback_query"]"#.to_string()),
        ])
        .send()
        .await
        .map_err(|e| format!("Request failed: {}", e))?
        .json()
        .await
        .map_err(|e| format!("Parse failed: {}", e))?;

    if resp["ok"].as_bool() != Some(true) {
        return Err(resp["description"]
            .as_str()
            .unwrap_or("Telegram API error")
            .to_string());
    }

    let updates = resp["result"].as_array().cloned().unwrap_or_default();
    Ok(updates)
}

/// Route message to the correct handler based on content type.
/// Allowlist check happens here before any processing.
async fn process_message(
    poll_client: &reqwest::Client,
    dl_client: &reqwest::Client,
    token: &str,
    message: &serde_json::Value,
    data_dir: &PathBuf,
) {
    let chat_id = match message["chat"]["id"].as_i64() {
        Some(id) => id,
        None => return,
    };

    // Remember chat_id for proactive push notifications. Persist to the DB so it
    // survives app restarts — otherwise the in-memory id resets to 0 on every
    // launch and Atlas can't push until the user re-messages the bot. We also
    // store the sender's @username so Settings can show WHO alerts reach.
    {
        let mut last_id = LAST_KNOWN_CHAT_ID.lock().unwrap();
        *last_id = chat_id;
    }
    let from_username = message["from"]["username"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    persist_push_target(chat_id, from_username.as_deref());

    // Allowlist check first — blocks all message types equally
    if !is_sender_allowed(message) {
        let from = message["from"]["username"].as_str().unwrap_or("unknown");
        println!(
            "[TelegramBot] Blocked message from @{} (not in allowlist)",
            from
        );
        // Send a clear rejection message so the sender knows their message was
        // received but not processed — much better UX than silent dropping.
        send_message(
            poll_client,
            token,
            chat_id,
            "🔒 Access denied. Your Telegram username is not in the allowlist. \
             Ask the app owner to add @to the allowlist in Settings → Telegram.",
        )
        .await;
        return;
    }

    // Hard fork: photos → ingest, documents → ingest, text → AI
    if let Some(photos) = message.get("photo").and_then(|v| v.as_array()) {
        handle_photo(
            poll_client,
            dl_client,
            token,
            message,
            chat_id,
            photos,
            data_dir,
        )
        .await;
    } else if message.get("document").is_some() {
        handle_document(poll_client, dl_client, token, message, chat_id, data_dir).await;
    } else if let Some(text) = message["text"].as_str() {
        handle_text(poll_client, token, chat_id, text).await;
    }
    // Other types (stickers, voice, location, etc.) are silently ignored
}

// ── Media handlers ────────────────────────────────────────────────────────────

async fn handle_photo(
    poll_client: &reqwest::Client,
    dl_client: &reqwest::Client,
    token: &str,
    message: &serde_json::Value,
    chat_id: i64,
    photos: &[serde_json::Value],
    data_dir: &PathBuf,
) {
    // Telegram sends photos as an array of sizes — last element is highest resolution
    let best = match photos.last() {
        Some(p) => p,
        None => return,
    };

    let file_id = match best["file_id"].as_str() {
        Some(id) => id.to_string(),
        None => return,
    };

    let caption = message["caption"].as_str().unwrap_or("").to_string();
    println!(
        "[TelegramBot] Downloading photo (file_id: {}...)",
        crate::text::truncate_chars(&file_id, 16)
    );

    match download_and_store(dl_client, token, &file_id, "photo.jpg", data_dir).await {
        Ok((abs_path, filename, file_size)) => {
            // Route: note request → create note with embedded photo + vision description
            if is_note_request(&caption) {
                handle_photo_note(poll_client, token, chat_id, &abs_path, &caption).await;
            // Route: analysis request → extract tasks/events/notes via Catch-Up
            } else if is_analysis_request(&caption) {
                // Route to Catch-Up analysis endpoint
                handle_photo_analysis(poll_client, token, chat_id, &abs_path, &caption).await;
            } else {
                // Standard ingest path
                match create_telegram_ingest(
                    "image",
                    &filename,
                    &abs_path,
                    "image/jpeg",
                    file_size,
                    &caption,
                    "IMAGE_PREPROCESS",
                ) {
                    Ok(()) => {
                        let reply = if caption.is_empty() {
                            "Photo saved to Telegram Inbox.".to_string()
                        } else {
                            format!(
                                "Photo saved to Telegram Inbox with note: \"{}\"",
                                truncate_str(&caption, 60)
                            )
                        };
                        send_message(poll_client, token, chat_id, &reply).await;
                    }
                    Err(e) => {
                        eprintln!("[TelegramBot] Failed to save photo asset: {}", e);
                        send_message(
                            poll_client,
                            token,
                            chat_id,
                            "Photo received but failed to save. Check app logs.",
                        )
                        .await;
                    }
                }
            }
        }
        Err(e) => {
            eprintln!("[TelegramBot] Photo download failed: {}", e);
            send_message(
                poll_client,
                token,
                chat_id,
                "Photo download failed. Try again.",
            )
            .await;
        }
    }
}

/// Create a note from a photo: embeds the resized image as base64 + vision description + user caption.
/// The note content renders as markdown — in the app's Preview mode the actual photo is visible.
async fn handle_photo_note(
    client: &reqwest::Client,
    token: &str,
    chat_id: i64,
    photo_path: &str,
    caption: &str,
) {
    use tokio::fs;
    use crate::ollama_client::OLLAMA_BASE_URL;

    send_typing_action(client, token, chat_id).await;

    // Read photo bytes
    let image_bytes = match fs::read(photo_path).await {
        Ok(b) => b,
        Err(e) => {
            eprintln!("[TelegramBot] handle_photo_note: failed to read photo: {}", e);
            send_message(client, token, chat_id, "Failed to read photo. Try again.").await;
            return;
        }
    };

    // Resize to 800px, quality 70 for embedding in note (DB storage ~60-120KB base64)
    let embed_bytes = resize_image_bytes_with_quality(&image_bytes, 800, 70);
    let embed_b64 = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &embed_bytes);

    // Resize to 1024px, quality 82 for vision analysis (better detail for AI)
    let vision_bytes = resize_image_bytes_with_quality(&image_bytes, 1024, 82);
    let vision_b64 = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &vision_bytes);

    // Strip note trigger keywords from caption to get the actual user text
    let note_triggers = [
        "note this", "save as note", "create note", "add note",
        "make note", "save note", "note:",
        "vista sem minnismiða", "búa til minnismiða", "minnismiði", "skrá þetta",
    ];
    let user_text = {
        let lower = caption.to_lowercase();
        let mut cleaned = caption.to_string();
        for trigger in &note_triggers {
            if lower.contains(trigger) {
                // Case-insensitive removal
                let start = lower.find(trigger).unwrap();
                cleaned = format!("{}{}", &caption[..start], &caption[start + trigger.len()..]);
                break;
            }
        }
        cleaned.trim().to_string()
    };

    // Call Ollama vision model for a natural description
    let vision_prompt = if user_text.is_empty() {
        "Describe what you see in this image in 2-4 sentences. Be specific and informative.".to_string()
    } else {
        format!(
            "The user's note about this image: \"{}\"\n\nDescribe what you see in this image in 2-4 sentences, focusing on details relevant to the user's context.",
            user_text
        )
    };

    let vision_request = serde_json::json!({
        "model": "qwen3-vl:4b-instruct",
        "messages": [{
            "role": "user",
            "content": vision_prompt,
            "images": [vision_b64]
        }],
        "stream": false,
        "options": { "temperature": 0.3, "num_predict": 300 },
        "keep_alive": "600s"
    });

    let vision_description = match reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
        .post(format!("{}/api/chat", OLLAMA_BASE_URL))
        .json(&vision_request)
        .send()
        .await
    {
        Ok(resp) => {
            let json: serde_json::Value = resp.json().await.unwrap_or_default();
            json["message"]["content"]
                .as_str()
                .unwrap_or("Image received.")
                .trim()
                .to_string()
        }
        Err(e) => {
            eprintln!("[TelegramBot] Vision call failed: {}", e);
            "Image received (vision analysis unavailable).".to_string()
        }
    };

    // Build note title
    let now_str = chrono::Utc::now().format("%Y-%m-%d %H:%M").to_string();
    let note_title = if !user_text.is_empty() {
        // Capitalise first letter, max 80 CHARACTERS. Both halves used to be
        // byte-based: get_mut(0..1) returns None for a multi-byte first letter,
        // so Icelandic captions were the ones that never got capitalised, and
        // the 80-byte cut panicked outright.
        crate::text::truncate_ellipsis(&crate::text::capitalize_first(&user_text), 80)
    } else {
        format!("Photo — {}", now_str)
    };

    // Build note content: user text → embedded photo → AI description
    let note_content = {
        let mut parts: Vec<String> = vec![];
        if !user_text.is_empty() {
            parts.push(user_text.clone());
            parts.push(String::new());
        }
        parts.push(format!("![Photo](data:image/jpeg;base64,{})", embed_b64));
        parts.push(String::new());
        parts.push(format!("**Description:** {}", vision_description));
        parts.join("\n")
    };

    // Create note directly in DB
    match crate::commands::note_create(serde_json::json!({
        "title": note_title,
        "content": note_content
    })) {
        Ok(note) => {
            let reply = if user_text.is_empty() {
                format!("📝 Note created: \"{}\"\n\nOpen the Notes section in the app to view it — hit Preview to see the photo.", note.title)
            } else {
                format!("📝 Note created: \"{}\"\n\nOpen the Notes section in the app to view it — hit Preview to see the photo.", note.title)
            };
            send_message(client, token, chat_id, &reply).await;
        }
        Err(e) => {
            eprintln!("[TelegramBot] Failed to create note: {}", e);
            send_message(client, token, chat_id, "Photo received but failed to save note. Try again.").await;
        }
    }
}

// ── Catch-Up result presentation (v3.79.23 checkpoint 2b-3A-sibling) ──────────
//
// PRESENTATION ONLY for the Telegram Catch-Up reply. `handle_photo_analysis`
// (the image path) and `handle_catchup_text` used to choose the headline from
// `items_created.len()` ALONE, so:
//   * a REFUSED write (success=false, 0 created) was shown with a ✅ and the
//     false sentence "No actionable items were found" — the user was told there
//     was nothing actionable when their requested write had been DECLINED;
//   * a PARTIAL result (success=false, some created) was shown as unqualified
//     success;
//   * a completed READ/UPDATE (success=true, 0 created) claimed its content was
//     not actionable.
// The outcome is now derived from the trusted `AnalyzeResponse.success` AND
// `items_created` together. This module makes no tool call, contacts no provider
// and mutates no state: it only formats the API's own answer.

/// The display outcome of one Catch-Up `AnalyzeResponse`, derived ONLY from the
/// trusted top-level `success` and `items_created` fields — never prose, never
/// the model's own words.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CatchupResultOutcome {
    /// success=true, items_created>0 — records were verified created.
    Created { count: usize },
    /// success=true, items_created=0 — a completed read/update/delete or a
    /// genuine no-action result. Never a failure.
    CompletedWithoutCreate,
    /// success=false, items_created=0 — a refusal or failure; nothing created.
    Failed,
    /// success=false, items_created>0 — PARTIAL: verified creates plus a
    /// refusal/failure.
    Partial { count: usize },
    /// `success` absent or not a boolean — unverifiable. Never a success.
    Unverifiable { count: usize },
}

/// Classify the trusted result fields. Pure; shared by both handlers.
fn classify_catchup_result(success: Option<bool>, items_created: usize) -> CatchupResultOutcome {
    match success {
        Some(true) if items_created > 0 => CatchupResultOutcome::Created { count: items_created },
        Some(true) => CatchupResultOutcome::CompletedWithoutCreate,
        Some(false) if items_created > 0 => CatchupResultOutcome::Partial { count: items_created },
        Some(false) => CatchupResultOutcome::Failed,
        None => CatchupResultOutcome::Unverifiable { count: items_created },
    }
}

/// Build the user-facing Telegram reply for a Catch-Up analysis result.
///
/// ONE formatter for both the image and the text handler, so the two cannot
/// drift. It preserves the API's own `summary` verbatim and adds ONLY an
/// outcome-accurate headline and an evidence-backed created count. It NEVER
/// claims a create when `items_created` is empty, never reports an unqualified
/// success when `success` is false, and never asserts "no actionable items"
/// merely because a write was refused.
fn format_catchup_result_message(
    success: Option<bool>,
    summary: &str,
    items_created: usize,
) -> String {
    let summary = if summary.trim().is_empty() {
        "Analysis complete."
    } else {
        summary
    };
    match classify_catchup_result(success, items_created) {
        CatchupResultOutcome::Created { count } => {
            format!(
                "✅ {}\n\n📊 {} item(s) added to your notebook.",
                summary, count
            )
        }
        CatchupResultOutcome::CompletedWithoutCreate => {
            format!("✅ {}\n\nNo new items were added to your notebook.", summary)
        }
        CatchupResultOutcome::Failed => {
            format!("⚠️ {}\n\nNo new items were added to your notebook.", summary)
        }
        CatchupResultOutcome::Partial { count } => {
            format!(
                "⚠️ {}\n\n📊 {} item(s) added to your notebook, but some actions were not applied.",
                summary, count
            )
        }
        CatchupResultOutcome::Unverifiable { count: 0 } => {
            format!(
                "⚠️ {}\n\nI could not confirm whether anything was added to your notebook.",
                summary
            )
        }
        CatchupResultOutcome::Unverifiable { count } => {
            format!(
                "⚠️ {}\n\n📊 {} item(s) were reported as added, but the result could not be fully verified.",
                summary, count
            )
        }
    }
}

/// Handle photo analysis requests via Catch-Up analysis endpoint
async fn handle_photo_analysis(
    client: &reqwest::Client,
    token: &str,
    chat_id: i64,
    photo_path: &str,
    caption: &str,
) {
    use tokio::fs;

    println!("[TelegramBot] Starting photo analysis for chat {}", chat_id);

    // Send typing indicator
    send_typing_action(client, token, chat_id).await;

    // Read and encode photo as base64
    let image_bytes = match fs::read(photo_path).await {
        Ok(bytes) => bytes,
        Err(e) => {
            eprintln!("[TelegramBot] Failed to read photo for analysis: {}", e);
            send_message(client, token, chat_id, "Failed to read photo. Try again.").await;
            return;
        }
    };

    // Resize to 1024px max before sending to vision model (CPU inference optimization)
    let resized_bytes = resize_image_bytes(&image_bytes, 1024);
    let image_base64 =
        base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &resized_bytes);
    println!(
        "[TelegramBot] Photo encoded: {} bytes base64",
        image_base64.len()
    );

    // Build analysis request
    let request_body = serde_json::json!({
        "image_base64": image_base64,
        "text": if caption.is_empty() { None::<String> } else { Some(caption.to_string()) },
        "model": "qwen3-vl:4b-instruct"
    });

    println!("[TelegramBot] Calling analysis endpoint...");

    // Call analysis endpoint
    let response = match client
        .post(ANALYZE_API_URL)
        .json(&request_body)
        .timeout(std::time::Duration::from_secs(180))
        .send()
        .await
    {
        Ok(resp) => resp,
        Err(e) => {
            eprintln!("[TelegramBot] Analysis API request failed: {}", e);
            send_message(
                client,
                token,
                chat_id,
                "Analysis service error. Please try again.",
            )
            .await;
            return;
        }
    };

    if !response.status().is_success() {
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        eprintln!("[TelegramBot] Analysis API error {}: {}", status, body);
        send_message(
            client,
            token,
            chat_id,
            &format!("Analysis failed ({}). Please try again.", status),
        )
        .await;
        return;
    }

    // Parse response
    let analysis_result: serde_json::Value = match response.json().await {
        Ok(json) => json,
        Err(e) => {
            eprintln!("[TelegramBot] Failed to parse analysis response: {}", e);
            send_message(
                client,
                token,
                chat_id,
                "Failed to parse analysis result. Please try again.",
            )
            .await;
            return;
        }
    };

    let summary = analysis_result["summary"]
        .as_str()
        .unwrap_or("Analysis complete.");
    let items_created = analysis_result["items_created"]
        .as_array()
        .map(|a| a.len())
        .unwrap_or(0);

    println!(
        "[TelegramBot] Analysis complete: {} items created",
        items_created
    );

    // Send result to user. The outcome is decided from `success` AND
    // `items_created` together, so a refusal is never shown as success and a
    // read is never claimed to have created anything.
    let success = analysis_result["success"].as_bool();
    let reply = format_catchup_result_message(success, summary, items_created);

    send_message(client, token, chat_id, &reply).await;
}

/// Handle text analysis requests via Catch-Up analysis endpoint
async fn handle_catchup_text(client: &reqwest::Client, token: &str, chat_id: i64, text: &str) {
    println!("[TelegramBot] Starting text analysis for chat {}", chat_id);

    // Send typing indicator
    send_typing_action(client, token, chat_id).await;

    // Build analysis request - note: the AnalyzeRequest expects optional image_base64
    let request_body = serde_json::json!({
        "text": text,
        "image_base64": null
    });

    println!("[TelegramBot] Calling analysis endpoint for text...");

    // Call analysis endpoint
    let response = match client
        .post(ANALYZE_API_URL)
        .json(&request_body)
        .timeout(std::time::Duration::from_secs(180))
        .send()
        .await
    {
        Ok(resp) => resp,
        Err(e) => {
            eprintln!("[TelegramBot] Analysis API request failed: {}", e);
            send_message(
                client,
                token,
                chat_id,
                "Analysis service error. Please try again.",
            )
            .await;
            return;
        }
    };

    if !response.status().is_success() {
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        eprintln!("[TelegramBot] Analysis API error {}: {}", status, body);
        send_message(
            client,
            token,
            chat_id,
            &format!("Analysis failed ({}). Please try again.", status),
        )
        .await;
        return;
    }

    // Parse response
    let analysis_result: serde_json::Value = match response.json().await {
        Ok(json) => json,
        Err(e) => {
            eprintln!("[TelegramBot] Failed to parse analysis response: {}", e);
            send_message(
                client,
                token,
                chat_id,
                "Failed to parse analysis result. Please try again.",
            )
            .await;
            return;
        }
    };

    let summary = analysis_result["summary"]
        .as_str()
        .unwrap_or("Analysis complete.");
    let items_created = analysis_result["items_created"]
        .as_array()
        .map(|a| a.len())
        .unwrap_or(0);

    println!(
        "[TelegramBot] Text analysis complete: {} items created",
        items_created
    );

    // Send result to user. Same shared formatter as the image handler, so the
    // two paths cannot drift: the outcome is decided from `success` AND
    // `items_created` together.
    let success = analysis_result["success"].as_bool();
    let reply = format_catchup_result_message(success, summary, items_created);

    send_message(client, token, chat_id, &reply).await;
}

async fn handle_document(
    poll_client: &reqwest::Client,
    dl_client: &reqwest::Client,
    token: &str,
    message: &serde_json::Value,
    chat_id: i64,
    data_dir: &PathBuf,
) {
    let doc = &message["document"];

    let file_id = match doc["file_id"].as_str() {
        Some(id) => id.to_string(),
        None => return,
    };

    let mime = doc["mime_type"]
        .as_str()
        .unwrap_or("application/octet-stream");
    let original_name = doc["file_name"].as_str().unwrap_or("document");
    let caption = message["caption"].as_str().unwrap_or("").to_string();

    if !is_supported_document_mime(mime) {
        send_message(
            poll_client,
            token,
            chat_id,
            &format!(
                "File type '{}' is not supported. Send PDF, DOCX, DOC, TXT, or images.",
                mime
            ),
        )
        .await;
        return;
    }

    let ext = mime_to_ext(mime).unwrap_or("bin");
    let filename = sanitize_filename(original_name, ext);
    let job_type = mime_to_job_type(mime);
    let asset_type = if mime.starts_with("image/") {
        "image"
    } else {
        "pdf"
    };

    println!(
        "[TelegramBot] Downloading document: {} ({})",
        filename, mime
    );

    match download_and_store(dl_client, token, &file_id, &filename, data_dir).await {
        Ok((abs_path, saved_name, file_size)) => {
            match create_telegram_ingest(
                asset_type,
                &saved_name,
                &abs_path,
                mime,
                file_size,
                &caption,
                job_type,
            ) {
                Ok(()) => {
                    let reply = if caption.is_empty() {
                        format!(
                            "\"{}\" saved to Telegram Inbox — processing in background.",
                            saved_name
                        )
                    } else {
                        format!(
                            "\"{}\" saved with note: \"{}\"",
                            saved_name,
                            truncate_str(&caption, 50)
                        )
                    };
                    send_message(poll_client, token, chat_id, &reply).await;
                }
                Err(e) => {
                    eprintln!("[TelegramBot] Failed to save document asset: {}", e);
                    send_message(
                        poll_client,
                        token,
                        chat_id,
                        "File received but failed to save. Check app logs.",
                    )
                    .await;
                }
            }
        }
        Err(e) => {
            eprintln!("[TelegramBot] Document download failed: {}", e);
            send_message(
                poll_client,
                token,
                chat_id,
                "Download failed. Check your connection and try again.",
            )
            .await;
        }
    }
}

/// Telegram Bot AI endpoint — calls API server's notebook endpoint
/// which handles system prompt, action blocks, CRUD execution, and stripping.
const NOTEBOOK_API_URL: &str = "http://127.0.0.1:9001/v1/notebook/chat/completions";

/// Catch-Up Analysis endpoint — extracts tasks, events, notes from photos/text
const ANALYZE_API_URL: &str = "http://127.0.0.1:9001/v1/notebook/analyze";

/// Dedicated HTTP client for API server calls (Notebook/Catch-Up)
/// Separate from poll_client to avoid timeout conflicts
fn create_api_client() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(180))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
}

/// Check if caption is requesting a note to be created from this photo
fn is_note_request(caption: &str) -> bool {
    let lower = caption.to_lowercase();
    let triggers = [
        "note this",
        "save as note",
        "create note",
        "add note",
        "make note",
        "save note",
        "note:",
        // Icelandic
        "vista sem minnismiða",
        "búa til minnismiða",
        "minnismiði",
        "skrá þetta",
    ];
    triggers.iter().any(|&t| lower.contains(t))
}

/// Check if caption is requesting analysis
fn is_analysis_request(caption: &str) -> bool {
    let lower = caption.to_lowercase();
    let triggers = [
        // English triggers
        "analyze this",
        "analyze:",
        "analyze ",
        "extract tasks",
        "extract events",
        "extract notes",
        "what's in this",
        "what is in this",
        "scan this",
        "process this",
        "add tasks from this",
        "create tasks from this",
        "catch up",
        "catchup",
        "parse this",
        "review this",
        "look at this",
        "extract from",
        // Icelandic triggers (common)
        "greina",
        "þáttur",
        "skoða",
    ];
    triggers.iter().any(|&t| lower.contains(t))
}

async fn handle_text(client: &reqwest::Client, token: &str, chat_id: i64, text: &str) {
    let preview = crate::text::truncate_chars(text, 60);
    println!("[TelegramBot] Processing text: \"{}\"", preview);

    // Check if this is an analysis request - route to Catch-Up if so
    if is_analysis_request(text) {
        println!("[TelegramBot] Detected analysis request, routing to Catch-Up endpoint");
        handle_catchup_text(client, token, chat_id, text).await;
        return;
    }

    // Handle slash commands
    if text.starts_with('/') {
        handle_command(client, token, chat_id, text).await;
        return;
    }

    // Detect YES/NO replies to Atlas questions
    let trimmed = text.trim().to_lowercase();
    if trimmed == "yes" || trimmed == "y" || trimmed == "no" || trimmed == "n" {
        let answer = if trimmed == "yes" || trimmed == "y" { "yes" } else { "no" };
        // Find the most recent unanswered question and mark it answered
        let answered = {
            let conn_guard = crate::database::get_connection();
            if let Some(conn) = conn_guard.as_ref() {
                // Get the most recent pending question id
                let maybe_id: Option<String> = conn.query_row(
                    "SELECT id FROM agent_questions WHERE answer IS NULL AND executed = 0 ORDER BY asked_at DESC LIMIT 1",
                    [],
                    |row| row.get(0),
                ).ok();
                if let Some(id) = maybe_id {
                    let now = std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .unwrap_or_default()
                        .as_millis() as i64;
                    let _ = conn.execute(
                        "UPDATE agent_questions SET answer = ?1, answered_at = ?2 WHERE id = ?3",
                        rusqlite::params![answer, now, id],
                    );
                    true
                } else {
                    false
                }
            } else {
                false
            }
        };
        if answered {
            let reply = if answer == "yes" {
                "✅ Got it — Atlas will execute on the next cycle."
            } else {
                "🚫 Got it — Atlas will skip that action."
            };
            send_message(client, token, chat_id, reply).await;
            return;
        }
        // No pending question — fall through to normal AI handling
    }

    // Informational/read request ("give me an update on X", "status of Y") → answer with
    // REAL data from the DB and send it back, instead of letting the capture-oriented
    // notebook assistant dump a synthesized update into a note you can't see remotely.
    if is_status_request(text) {
        send_typing_action(client, token, chat_id).await;
        let reply = match extract_known_project_name(text) {
            Some(name) => build_project_status_text(&name),
            None => build_catchup_text(), // no specific project named → portfolio overview
        };
        send_message(client, token, chat_id, &reply).await;
        return;
    }

    // Send initial typing indicator
    send_typing_action(client, token, chat_id).await;

    // Spawn periodic typing indicator — Telegram's "typing" status expires after ~5s,
    // so we refresh it every 5s while the 30B model is generating.
    let typing_client = client.clone();
    let typing_token = token.to_string();
    let typing_active = Arc::new(AtomicBool::new(true));
    let typing_active_clone = Arc::clone(&typing_active);
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(5)).await;
            if !typing_active_clone.load(Ordering::Relaxed) {
                break;
            }
            send_typing_action(&typing_client, &typing_token, chat_id).await;
        }
    });

    // Create dedicated API client for this request (long timeout for AI generation)
    let api_client = create_api_client();
    println!("[TelegramBot] Using API client with 180s timeout");

    // First, test connection with a quick health check
    println!("[TelegramBot] Testing API server connection...");
    let health_result = api_client
        .get("http://127.0.0.1:9001/health")
        .timeout(std::time::Duration::from_secs(5))
        .send()
        .await;

    match health_result {
        Ok(resp) => {
            println!("[TelegramBot] Health check status: {}", resp.status());
        }
        Err(e) => {
            eprintln!("[TelegramBot] Health check failed: {} - {:?}", e, e);
            send_message(
                client,
                token,
                chat_id,
                "Cannot connect to AI server. Please try again.",
            )
            .await;
            return;
        }
    }

    // Note: Model warmup already happens in main.rs at startup
    // and auto_start_if_configured() pre-warms before bot starts
    // No need for per-message warmup

    // Build request body for API server
    // Note: API server prepends its own system prompt, so we only send user message
    let request_body = serde_json::json!({
        "model": telegram_model(),
        "messages": [
            { "role": "user", "content": text }
        ],
        "stream": false
    });

    println!("[TelegramBot] Calling API server at {}", NOTEBOOK_API_URL);

    // Call API server with 300s timeout (non-streaming).
    // Ollama can be slow on CPU-first systems; 5-minute timeout allows
    // even heavily loaded systems to respond without timing out.
    // Without a timeout this call hangs forever if Ollama stalls.
    let api_result = api_client
        .post(NOTEBOOK_API_URL)
        .json(&request_body)
        .timeout(std::time::Duration::from_secs(300))
        .send()
        .await;

    // Stop periodic typing indicator regardless of outcome
    typing_active.store(false, Ordering::Relaxed);

    let response_text = match api_result {
        Ok(resp) => {
            if !resp.status().is_success() {
                let status = resp.status();
                let body = resp.text().await.unwrap_or_default();
                eprintln!("[TelegramBot] API error {}: {}", status, body);
                send_message(
                    client,
                    token,
                    chat_id,
                    "AI service error. Please try again.",
                )
                .await;
                return;
            }

            // Parse OpenAI-compatible response
            match resp.json::<serde_json::Value>().await {
                Ok(json) => json["choices"][0]["message"]["content"]
                    .as_str()
                    .unwrap_or("")
                    .to_string(),
                Err(e) => {
                    eprintln!("[TelegramBot] Failed to parse API response: {}", e);
                    send_message(
                        client,
                        token,
                        chat_id,
                        "AI response error. Please try again.",
                    )
                    .await;
                    return;
                }
            }
        }
        Err(e) => {
            eprintln!("[TelegramBot] API request failed: {} - {:?}", e, e);
            // Detailed error classification
            let msg = if e.is_timeout() {
                "AI is taking longer than expected (>5 min). Try a shorter question or try again."
            } else {
                "AI is busy right now, try again shortly."
            };
            send_message(client, token, chat_id, msg).await;
            return;
        }
    };

    // Strip <think> blocks (qwen3 thinking model leaks reasoning tokens)
    let response_text = strip_think_blocks(&response_text);

    // Send reply - if empty after stripping, provide a default confirmation
    let final_message = if response_text.trim().is_empty() {
        "I've completed your request.".to_string()
    } else {
        response_text
    };

    // Send reply (action blocks already stripped by API server)
    if !final_message.is_empty() {
        send_message(client, token, chat_id, &final_message).await;
    }
}

// ── Command handlers ───────────────────────────────────────────────────────────

/// Build a catch-up summary from the database: overdue tasks + upcoming tasks.
/// Queries the tasks table directly — no AI needed for this overview.
fn build_catchup_text() -> String {
    use crate::database;

    // due_date is stored in milliseconds (see commands/entities.rs), so compare in ms.
    let now_ms = chrono::Utc::now().timestamp_millis();
    let three_days_ms = now_ms + 3 * 24 * 3600 * 1000;

    let guard = database::get_connection();
    let conn = match guard.as_ref() {
        Some(c) => c,
        None => return "⚠️ Database not initialized.".to_string(),
    };

    // Overdue tasks: due_date < now AND status NOT IN ('done', 'completed', 'cancelled')
    let mut overdue: Vec<(String, String, i64)> = Vec::new();
    let _ = conn.prepare(
        "SELECT title, priority, due_date FROM tasks \
         WHERE due_date IS NOT NULL AND due_date > 0 AND due_date < ?1 \
         AND status NOT IN ('done', 'completed', 'cancelled') \
         ORDER BY due_date ASC LIMIT 10"
    ).and_then(|mut stmt| {
        stmt.query(rusqlite::params![now_ms]).map(|rows| {
            let mut r = rows;
            while let Ok(Some(row)) = r.next() {
                let title: String = row.get(0).unwrap_or_default();
                let priority: String = row.get(1).unwrap_or_default();
                let due: i64 = row.get(2).unwrap_or_default();
                overdue.push((title, priority, due));
            }
        })
    });

    // Upcoming tasks due within 3 days
    let mut upcoming: Vec<(String, String, i64)> = Vec::new();
    let _ = conn.prepare(
        "SELECT title, priority, due_date FROM tasks \
         WHERE due_date IS NOT NULL AND due_date >= ?1 AND due_date <= ?2 \
         AND status NOT IN ('done', 'completed', 'cancelled') \
         ORDER BY due_date ASC LIMIT 10"
    ).and_then(|mut stmt| {
        stmt.query(rusqlite::params![now_ms, three_days_ms]).map(|rows| {
            let mut r = rows;
            while let Ok(Some(row)) = r.next() {
                let title: String = row.get(0).unwrap_or_default();
                let priority: String = row.get(1).unwrap_or_default();
                let due: i64 = row.get(2).unwrap_or_default();
                upcoming.push((title, priority, due));
            }
        })
    });

    // Open tasks count
    let open_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM tasks WHERE status NOT IN ('done', 'completed', 'cancelled')",
        [],
        |row| row.get(0),
    ).unwrap_or(0);

    // Format
    let mut parts: Vec<String> = Vec::new();
    parts.push("📊 *Your Project Catch-Up*\n".to_string());

    if overdue.is_empty() && upcoming.is_empty() {
        parts.push("✅ No overdue or upcoming tasks. You're all caught up!".to_string());
    }

    if !overdue.is_empty() {
        parts.push(format!("\n🔴 *Overdue ({})*", overdue.len()));
        for (title, priority, due) in &overdue {
            let days_overdue = (now_ms - due) / 86_400_000;
            let priority_emoji = match priority.as_str() {
                "urgent" => "🔥",
                "high" => "🔴",
                _ => "🟡",
            };
            parts.push(format!("{} {} — {}d overdue", priority_emoji, title, days_overdue));
        }
    }

    if !upcoming.is_empty() {
        parts.push(format!("\n⏰ *Due within 3 days ({})*", upcoming.len()));
        for (title, priority, due) in &upcoming {
            let days_left = (*due - now_ms) / 86_400_000;
            let priority_emoji = match priority.as_str() {
                "urgent" => "🔥",
                "high" => "🔴",
                _ => "🟡",
            };
            if days_left <= 0 {
                parts.push(format!("{} {} — due today", priority_emoji, title));
            } else if days_left == 1 {
                parts.push(format!("{} {} — due tomorrow", priority_emoji, title));
            } else {
                parts.push(format!("{} {} — {}d left", priority_emoji, title, days_left));
            }
        }
    }

    parts.push(format!("\n📋 {} open task(s) total", open_count));

    parts.join("\n")
}


/// List active project names — used when /status has no argument or no project matched.
fn build_projects_list_text() -> String {
    use crate::database;
    let guard = database::get_connection();
    let conn = match guard.as_ref() {
        Some(c) => c,
        None => return "⚠️ Database not initialized.".to_string(),
    };
    let mut names: Vec<String> = Vec::new();
    let _ = conn
        .prepare("SELECT name FROM projects WHERE status IS NULL OR status != 'archived' ORDER BY updated_at DESC LIMIT 25")
        .and_then(|mut stmt| {
            stmt.query([]).map(|mut rows| {
                while let Ok(Some(row)) = rows.next() {
                    names.push(row.get(0).unwrap_or_default());
                }
            })
        });
    if names.is_empty() {
        return "No projects yet.".to_string();
    }
    let list = names
        .iter()
        .map(|n| format!("• {}", n))
        .collect::<Vec<_>>()
        .join("\n");
    format!("📁 *Your projects* — send `/status <name>`:\n{}", list)
}

/// Build a real status summary for ONE project (resolved by fuzzy name) from the DB.
/// Returns formatted text suitable for a Telegram reply — a genuine read, no AI, so it
/// works out-of-office (the content comes back in the message, not into a hidden note).
fn build_project_status_text(query_name: &str) -> String {
    use crate::database;
    let q = query_name.trim();
    if q.is_empty() {
        return build_projects_list_text();
    }
    // due_date is stored in milliseconds (see commands/entities.rs), so compare in ms.
    let now_ms = chrono::Utc::now().timestamp_millis();

    let guard = database::get_connection();
    let conn = match guard.as_ref() {
        Some(c) => c,
        None => return "⚠️ Database not initialized.".to_string(),
    };

    // Resolve by exact (case-insensitive) name first, then partial match; prefer the
    // exact hit, then the shortest name (closest match).
    let like = format!("%{}%", q.to_lowercase());
    let project: Option<(String, String, String)> = conn
        .query_row(
            "SELECT id, name, COALESCE(status,'') FROM projects \
             WHERE LOWER(name) = LOWER(?1) OR LOWER(name) LIKE ?2 \
             ORDER BY (LOWER(name) = LOWER(?1)) DESC, LENGTH(name) ASC LIMIT 1",
            rusqlite::params![q, like],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .ok();

    let (pid, pname, pstatus) = match project {
        Some(p) => p,
        None => {
            return format!(
                "🔍 No project matching \"{}\".\n\n{}",
                q,
                build_projects_list_text()
            )
        }
    };

    let open_tasks: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM tasks WHERE project_id = ?1 AND status NOT IN ('done','completed','cancelled')",
            rusqlite::params![pid],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let overdue_tasks: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM tasks WHERE project_id = ?1 AND due_date IS NOT NULL AND due_date > 0 AND due_date < ?2 AND status NOT IN ('done','completed','cancelled')",
            rusqlite::params![pid, now_ms],
            |r| r.get(0),
        )
        .unwrap_or(0);

    let mut top_tasks: Vec<(String, String, i64)> = Vec::new();
    let _ = conn
        .prepare(
            "SELECT title, COALESCE(priority,''), COALESCE(due_date,0) FROM tasks \
             WHERE project_id = ?1 AND status NOT IN ('done','completed','cancelled') \
             ORDER BY (due_date IS NULL OR due_date = 0), due_date ASC LIMIT 5",
        )
        .and_then(|mut stmt| {
            stmt.query(rusqlite::params![pid]).map(|mut rows| {
                while let Ok(Some(row)) = rows.next() {
                    top_tasks.push((
                        row.get(0).unwrap_or_default(),
                        row.get(1).unwrap_or_default(),
                        row.get(2).unwrap_or_default(),
                    ));
                }
            })
        });

    let open_rfis: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM rfis WHERE project_id = ?1 AND status NOT IN ('answered','closed')",
            rusqlite::params![pid],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let open_risks: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM project_risks WHERE project_id = ?1 AND status = 'open'",
            rusqlite::params![pid],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let crit_risks: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM project_risks WHERE project_id = ?1 AND status = 'open' AND risk_score >= 15",
            rusqlite::params![pid],
            |r| r.get(0),
        )
        .unwrap_or(0);

    let mut parts: Vec<String> = Vec::new();
    parts.push(format!(
        "📊 *{}*{}",
        pname,
        if pstatus.is_empty() {
            String::new()
        } else {
            format!(" — {}", pstatus)
        }
    ));
    parts.push(format!(
        "\n📋 {} open task(s){}",
        open_tasks,
        if overdue_tasks > 0 {
            format!(", 🔴 {} overdue", overdue_tasks)
        } else {
            String::new()
        }
    ));
    if open_rfis > 0 {
        parts.push(format!("❓ {} open RFI(s)", open_rfis));
    }
    if open_risks > 0 {
        parts.push(format!(
            "⚠️ {} open risk(s){}",
            open_risks,
            if crit_risks > 0 {
                format!(", {} critical", crit_risks)
            } else {
                String::new()
            }
        ));
    }
    if !top_tasks.is_empty() {
        parts.push("\n*Top open tasks:*".to_string());
        for (title, priority, due) in &top_tasks {
            let emoji = match priority.as_str() {
                "urgent" => "🔥",
                "high" => "🔴",
                _ => "•",
            };
            let due_note = if *due > 0 {
                let days = (*due - now_ms) / 86_400_000;
                if days < 0 {
                    format!(" ({}d overdue)", -days)
                } else if days == 0 {
                    " (due today)".to_string()
                } else {
                    format!(" ({}d)", days)
                }
            } else {
                String::new()
            };
            parts.push(format!("{} {}{}", emoji, title, due_note));
        }
    }
    if open_tasks == 0 && open_rfis == 0 && open_risks == 0 {
        parts.push("\n✅ Nothing open — this project is quiet.".to_string());
    }
    parts.join("\n")
}

/// True when a free-text message is asking for a status/update (a READ), not a capture.
/// Kept specific to avoid hijacking genuine "update task X" capture requests.
fn is_status_request(text: &str) -> bool {
    let t = text.to_lowercase();
    const NEEDLES: &[&str] = &[
        "status of", "status on", "status for", "what's the status", "whats the status",
        "give me an update", "give me a status", "an update on", "update me on", "update on the",
        "progress on", "how is the", "how's the", "how are things", "where are we",
        "project update", "summary of", "summarise", "summarize",
        // Icelandic
        "hvernig gengur", "staðan", "staða ", "staða á", "yfirlit", "samantekt",
    ];
    NEEDLES.iter().any(|n| t.contains(n))
}

/// Scan the message for any known project NAME (case-insensitive substring) and return
/// the longest match — lets "give me an update on Skagafjörður" resolve to that project.
fn extract_known_project_name(text: &str) -> Option<String> {
    use crate::database;
    let lower = text.to_lowercase();
    let guard = database::get_connection();
    let conn = guard.as_ref()?;
    let mut best: Option<String> = None;
    let _ = conn
        .prepare("SELECT name FROM projects WHERE name IS NOT NULL AND name != ''")
        .and_then(|mut stmt| {
            stmt.query([]).map(|mut rows| {
                while let Ok(Some(row)) = rows.next() {
                    let name: String = row.get(0).unwrap_or_default();
                    if name.len() >= 3 && lower.contains(&name.to_lowercase()) {
                        if best.as_ref().map(|b| name.len() > b.len()).unwrap_or(true) {
                            best = Some(name);
                        }
                    }
                }
            })
        });
    best
}
async fn handle_command(client: &reqwest::Client, token: &str, chat_id: i64, text: &str) {
    println!("[TelegramBot] Handling command: {}", text);

    // Split "/cmd rest of line" → command word + argument (commands like /status take a name).
    let cmd = text.split_whitespace().next().unwrap_or("").to_lowercase();
    let arg = text.splitn(2, char::is_whitespace).nth(1).unwrap_or("").trim();

    match cmd.as_str() {
        "/start" | "/help" => {
            let help_text = "🤖 *GunnarsNotebook Bot*\n\n\
                             Available commands:\n\
                             /status <project> - Live status of a project (tasks, RFIs, risks)\n\
                             /projects - List your projects\n\
                             /catchup - View overdue tasks and upcoming deadlines\n\
                             /tasks - List your recent open tasks\n\
                             /help - Show this help message\n\n\
                             You can also:\n\
                             • Ask \"give me an update on <project>\" to get its status back\n\
                             • Send text to chat with AI / capture tasks, events, notes\n\
                             • Send \"analyze this\" + text to extract tasks/events/notes\n\
                             • Send photos with \"note this\" to create visual notes\n\
                             • Send documents (PDF, DOCX) to ingest into your Notebook";
            send_message(client, token, chat_id, help_text).await;
        }
        "/status" => {
            send_typing_action(client, token, chat_id).await;
            let status_text = build_project_status_text(arg);
            send_message(client, token, chat_id, &status_text).await;
        }
        "/projects" => {
            send_typing_action(client, token, chat_id).await;
            let list = build_projects_list_text();
            send_message(client, token, chat_id, &list).await;
        }
        "/catchup" | "/tasks" => {
            send_typing_action(client, token, chat_id).await;

            // Query real overdue tasks and upcoming tasks from the database
            let catchup_text = build_catchup_text();
            send_message(client, token, chat_id, &catchup_text).await;
        }
        _ => {
            send_message(client, token, chat_id, "Unknown command. Use /help for available commands.").await;
        }
    }
}

// ── File download ─────────────────────────────────────────────────────────────

/// Resolve file_id → download URL → save to {data_dir}/telegram_downloads/{uuid}/{name}.
/// Returns (absolute_path, saved_filename, file_size_bytes).
async fn download_and_store(
    client: &reqwest::Client,
    token: &str,
    file_id: &str,
    suggested_name: &str,
    data_dir: &PathBuf,
) -> Result<(String, String, u64), String> {
    // Step 1: Resolve file_path via getFile
    let get_file_url = format!("{}{}/getFile", TELEGRAM_API_BASE, token);
    let file_info: serde_json::Value = client
        .get(&get_file_url)
        .query(&[("file_id", file_id)])
        .send()
        .await
        .map_err(|e| format!("getFile request failed: {}", e))?
        .json()
        .await
        .map_err(|e| format!("getFile parse failed: {}", e))?;

    if file_info["ok"].as_bool() != Some(true) {
        return Err(format!(
            "getFile error: {}",
            file_info["description"].as_str().unwrap_or("unknown")
        ));
    }

    let tg_file_path = file_info["result"]["file_path"]
        .as_str()
        .ok_or("No file_path in getFile response")?;

    // Step 2: Download bytes
    // URL format: https://api.telegram.org/file/bot{TOKEN}/{file_path}
    let download_url = format!("{}{}/{}", TELEGRAM_FILE_BASE, token, tg_file_path);
    let bytes = client
        .get(&download_url)
        .send()
        .await
        .map_err(|e| format!("Download request failed: {}", e))?
        .bytes()
        .await
        .map_err(|e| format!("Download read failed: {}", e))?;

    let file_size = bytes.len() as u64;
    if file_size == 0 {
        return Err("Downloaded file is empty (0 bytes) — Telegram file may have expired or download failed".to_string());
    }

    // Step 3: Save to {data_dir}/telegram_downloads/{uuid}/{filename}
    // Prefer the real filename from Telegram's file path (e.g. "photos/file_123.jpg")
    let real_name = std::path::Path::new(tg_file_path)
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|n| !n.is_empty())
        .unwrap_or(suggested_name);

    let dir_uuid = uuid::Uuid::new_v4().to_string();
    let save_dir = data_dir.join("telegram_downloads").join(&dir_uuid);
    std::fs::create_dir_all(&save_dir)
        .map_err(|e| format!("Failed to create download dir: {}", e))?;

    let save_path = save_dir.join(real_name);
    std::fs::write(&save_path, &bytes).map_err(|e| format!("Failed to write file: {}", e))?;

    let abs_path = save_path
        .to_str()
        .ok_or("Path contains non-UTF-8 characters")?
        .to_string();

    println!("[TelegramBot] Saved {} bytes → {}", file_size, abs_path);

    Ok((abs_path, real_name.to_string(), file_size))
}

// ── Asset + KB pipeline ───────────────────────────────────────────────────────

/// Get or create the "Telegram Inbox" knowledge base. Returns its ID.
/// Idempotent: safe to call on every message. Uses a single DB lock scope.
fn ensure_telegram_inbox_kb() -> Result<String, String> {
    let guard = crate::database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    // Check if KB already exists
    let existing: Option<String> = conn
        .query_row(
            "SELECT id FROM knowledge_bases WHERE name = 'Telegram Inbox' LIMIT 1",
            [],
            |row| row.get(0),
        )
        .ok();

    if let Some(id) = existing {
        return Ok(id);
    }

    // Create it
    let id = uuid::Uuid::new_v4().to_string();
    let now = chrono::Utc::now().timestamp_millis();
    conn.execute(
        "INSERT INTO knowledge_bases (id, name, description, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
        rusqlite::params![
            id,
            "Telegram Inbox",
            "Files and media received via Telegram bot.",
            now,
            now
        ],
    )
    .map_err(|e| format!("Failed to create Telegram Inbox KB: {}", e))?;

    println!(
        "[TelegramBot] Created 'Telegram Inbox' knowledge base ({})",
        id
    );
    Ok(id)
    // guard dropped here — DB lock released
}

/// Full ingest pipeline for a Telegram file:
///   1. Get/create Telegram Inbox KB
///   2. INSERT asset record (pending)
///   3. Queue ingest job
///   4. INSERT KB document (caption or [File: name] placeholder)
///
/// Each DB step uses its own lock scope — no lock is held across create_job().
fn create_telegram_ingest(
    asset_type: &str,
    filename: &str,
    abs_path: &str,
    mime: &str,
    file_size: u64,
    caption: &str,
    job_type: &str,
) -> Result<(), String> {
    // Step 1: KB ID — lock acquired and released inside ensure_telegram_inbox_kb()
    let kb_id = ensure_telegram_inbox_kb()?;

    // Step 2: Asset record — explicit block scope releases lock before create_job()
    let asset_id = {
        let id = uuid::Uuid::new_v4().to_string();
        let now = chrono::Utc::now().timestamp_millis();

        let guard = crate::database::get_connection();
        let conn = guard.as_ref().ok_or("Database not initialized")?;

        conn.execute(
            r#"INSERT INTO assets
               (id, project_id, type, name, path, mime, sha256, size_bytes, source, status, created_at, updated_at)
               VALUES (?1, NULL, ?2, ?3, ?4, ?5, '', ?6, 'upload', 'pending', ?7, ?7)"#,
            rusqlite::params![id, asset_type, filename, abs_path, mime, file_size as i64, now],
        )
        .map_err(|e| format!("Failed to insert asset: {}", e))?;

        println!("[TelegramBot] Asset created: {} ({})", filename, id);
        id
        // guard dropped here — DB lock released
    };

    // Step 3: Ingest job — create_job() acquires its own DB lock internally
    let jt = match job_type {
        "IMAGE_PREPROCESS" => crate::ingest_worker::JobType::ImagePreprocess,
        _ => crate::ingest_worker::JobType::PdfPreprocess,
    };
    crate::ingest_worker::create_job(&asset_id, jt)
        .map_err(|e| format!("Failed to queue ingest job: {}", e))?;

    // Step 4: KB document — explicit block scope
    // First verify the knowledge base exists to avoid FOREIGN KEY constraint error
    {
        let guard = crate::database::get_connection();
        let conn = guard.as_ref().ok_or("Database not initialized")?;

        let kb_exists: bool = conn
            .query_row(
                "SELECT 1 FROM knowledge_bases WHERE id = ?1",
                rusqlite::params![kb_id],
                |_| Ok(true),
            )
            .unwrap_or(false);

        if !kb_exists {
            return Err(format!(
                "Knowledge base {} does not exist - cannot insert document",
                kb_id
            ));
        }
        // guard dropped here — DB lock released
    }

    {
        let doc_id = uuid::Uuid::new_v4().to_string();
        let now = chrono::Utc::now().timestamp_millis();
        let doc_content = if caption.is_empty() {
            format!("[File: {}]", filename)
        } else {
            caption.to_string()
        };

        let guard = crate::database::get_connection();
        let conn = guard.as_ref().ok_or("Database not initialized")?;

        let metadata = serde_json::json!({
            "hasAssetPipeline": true,
            "assetId": asset_id,
            "source": "telegram"
        })
        .to_string();

        conn.execute(
            r#"INSERT INTO knowledge_base_documents
               (id, knowledge_base_id, name, content, type, metadata, created_at, updated_at)
               VALUES (?1, ?2, ?3, ?4, 'file', ?6, ?5, ?5)"#,
            rusqlite::params![doc_id, kb_id, filename, doc_content, now, metadata],
        )
        .map_err(|e| format!("Failed to insert KB document: {}", e))?;

        println!(
            "[TelegramBot] KB document linked: {} → Telegram Inbox",
            filename
        );
        // guard dropped here — DB lock released
    }

    Ok(())
}

// ── Allowlist check ───────────────────────────────────────────────────────────

fn is_sender_allowed(message: &serde_json::Value) -> bool {
    let allowlist_str = match read_allowlist_from_db() {
        Some(s) => s,
        None => {
            // No preferences set → deny by default (security posture)
            println!("[TelegramBot] No allowlist configured — blocking message. Set allowlist in Settings.");
            return false;
        }
    };

    if allowlist_str.trim().is_empty() {
        // Empty allowlist → deny by default
        println!(
            "[TelegramBot] Empty allowlist — blocking message. Add usernames/IDs in Settings."
        );
        return false;
    }

    let from_username = message["from"]["username"]
        .as_str()
        .unwrap_or("")
        .to_lowercase();
    let chat_id = message["chat"]["id"].as_i64().unwrap_or(0);

    for line in allowlist_str.lines() {
        let entry = line.trim();
        if entry.is_empty() {
            continue;
        }
        if entry.starts_with('@') {
            // Match @username (case-insensitive)
            let entry_username = entry.trim_start_matches('@').to_lowercase();
            if !from_username.is_empty() && entry_username == from_username {
                return true;
            }
        } else if let Ok(allowed_id) = entry.parse::<i64>() {
            // Match numeric chat ID
            if allowed_id == chat_id {
                return true;
            }
        }
    }

    false
}

async fn send_message(client: &reqwest::Client, token: &str, chat_id: i64, text: &str) {
    let url = format!("{}{}/sendMessage", TELEGRAM_API_BASE, token);
    if let Err(e) = client
        .post(&url)
        .json(&serde_json::json!({
            "chat_id": chat_id,
            "text": text,
        }))
        .send()
        .await
    {
        eprintln!("[TelegramBot] Failed to send message to {}: {}", chat_id, e);
    }
}

/// Send a proactive push notification to the last known chat.
/// Returns false if no chat_id has been stored (bot never received a message).
pub async fn send_proactive_push(token: &str, text: &str) -> bool {
    let chat_id = match LAST_KNOWN_CHAT_ID.lock() {
        Ok(id) => *id,
        Err(_) => return false,
    };
    if chat_id == 0 {
        return false;
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .unwrap_or_default();
    let url = format!("{}{}/sendMessage", TELEGRAM_API_BASE, token);

    // First attempt: HTML formatting.
    let html_ok = client
        .post(&url)
        .json(&serde_json::json!({
            "chat_id": chat_id,
            "text": text,
            "parse_mode": "HTML",
        }))
        .send()
        .await
        .map(|r| r.status().is_success())
        .unwrap_or(false);
    if html_ok {
        return true;
    }

    // Fallback: plain text. A stray '<' or '&' in the message breaks Telegram's
    // HTML parser (HTTP 400) and would otherwise silently drop the notification.
    println!("[TelegramBot] Proactive push HTML send failed — retrying as plain text");
    client
        .post(&url)
        .json(&serde_json::json!({
            "chat_id": chat_id,
            "text": text,
        }))
        .send()
        .await
        .map(|r| r.status().is_success())
        .unwrap_or(false)
}

/// Send typing action to Telegram chat to show "...typing" indicator
async fn send_typing_action(client: &reqwest::Client, token: &str, chat_id: i64) {
    let url = format!("{}{}/sendChatAction", TELEGRAM_API_BASE, token);
    if let Err(e) = client
        .post(&url)
        .json(&serde_json::json!({
            "chat_id": chat_id,
            "action": "typing",
        }))
        .send()
        .await
    {
        eprintln!(
            "[TelegramBot] Failed to send typing action to {}: {}",
            chat_id, e
        );
    }
}

// ── Database helpers ──────────────────────────────────────────────────────────

fn read_bot_token_from_db() -> Option<String> {
    let prefs = read_prefs_json()?;
    prefs["telegramBotToken"].as_str().map(|s| s.to_string())
}

fn read_allowlist_from_db() -> Option<String> {
    let prefs = read_prefs_json()?;
    prefs["telegramAllowlist"].as_str().map(|s| s.to_string())
}

/// Read the persisted chat_id (0 if none). Used to restore the proactive-push
/// target across app restarts.
fn read_chat_id_from_db() -> i64 {
    read_prefs_json()
        .and_then(|p| p["telegramChatId"].as_i64())
        .unwrap_or(0)
}

/// The current proactive-push target: (chat_id, @username). chat_id 0 = none yet.
/// Read from prefs (kept in sync on every inbound message). Exposed for Settings
/// so the UI can show whether — and to whom — Atlas alerts can be delivered.
pub fn get_push_target() -> (i64, Option<String>) {
    match read_prefs_json() {
        Some(p) => (
            p["telegramChatId"].as_i64().unwrap_or(0),
            p["telegramChatUsername"]
                .as_str()
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string()),
        ),
        None => (0, None),
    }
}

/// Persist the proactive-push target (chat_id + optional @username) into the
/// `main` prefs JSON so it survives restarts. Best-effort — never panics, never
/// blocks the polling loop.
fn persist_push_target(chat_id: i64, username: Option<&str>) {
    let guard = crate::database::get_connection();
    let conn = match guard.as_ref() {
        Some(c) => c,
        None => return,
    };
    let existing: String = conn
        .query_row(
            "SELECT value FROM user_preferences WHERE key = 'main'",
            [],
            |row| row.get(0),
        )
        .unwrap_or_else(|_| "{}".to_string());
    let mut prefs: serde_json::Value =
        serde_json::from_str(&existing).unwrap_or_else(|_| serde_json::json!({}));
    prefs["telegramChatId"] = serde_json::json!(chat_id);
    if let Some(u) = username {
        prefs["telegramChatUsername"] = serde_json::json!(u);
    }
    if let Ok(json_str) = serde_json::to_string(&prefs) {
        let _ = conn.execute(
            "INSERT OR REPLACE INTO user_preferences (key, value) VALUES ('main', ?1)",
            rusqlite::params![json_str],
        );
    }
}

fn read_prefs_json() -> Option<serde_json::Value> {
    let guard = crate::database::get_connection();
    let conn = guard.as_ref()?;

    let json_str: String = conn
        .query_row(
            "SELECT value FROM user_preferences WHERE key = 'main'",
            [],
            |row| row.get(0),
        )
        .ok()?;

    serde_json::from_str(&json_str).ok()
}

// ── Text / filename helpers ───────────────────────────────────────────────────

/// Strip ```action ... ``` blocks from AI output.
#[allow(dead_code)]
fn strip_action_blocks(text: &str) -> String {
    let mut result = String::new();
    let mut remaining = text;
    let open_marker = "```action";
    let close_marker = "```";

    while let Some(start) = remaining.find(open_marker) {
        result.push_str(&remaining[..start]);
        let after_open = &remaining[start + open_marker.len()..];
        if let Some(close) = after_open.find(close_marker) {
            remaining = &after_open[close + close_marker.len()..];
        } else {
            remaining = "";
            break;
        }
    }
    result.push_str(remaining);
    result.trim().to_string()
}

/// Strip <think>...</think> blocks from qwen3 model output.
fn strip_think_blocks(text: &str) -> String {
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

/// Get or create a default project for tasks created via Telegram.
#[allow(dead_code)]
fn get_or_create_default_project() -> Option<String> {
    use crate::database;
    use rusqlite::params;

    // Try to get existing project
    let mut conn_guard = database::get_connection();
    let conn = conn_guard.as_mut()?;

    // First, try to find an existing project
    let result: Result<String, rusqlite::Error> =
        conn.query_row("SELECT id FROM projects LIMIT 1", [], |row| {
            row.get::<_, String>(0)
        });

    match result {
        Ok(project_id) => Some(project_id),
        Err(_) => {
            // No projects exist, create a default one
            let now = chrono::Utc::now().timestamp();
            let project_id = uuid::Uuid::new_v4().to_string();

            match conn.execute(
                "INSERT INTO projects (id, name, description, type, status, color, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
                params![
                    &project_id,
                    "Telegram Tasks",
                    "Default project for tasks created via Telegram bot",
                    "general",
                    "planning",
                    "#3b82f6",
                    now,
                ],
            ) {
                Ok(_) => {
                    println!("[TelegramBot] Created default project: {}", project_id);
                    Some(project_id)
                }
                Err(e) => {
                    eprintln!("[TelegramBot] Failed to create default project: {}", e);
                    None
                }
            }
        }
    }
}

/// Truncate a string to max_chars, returning the original if short enough.
fn truncate_str(s: &str, max_chars: usize) -> &str {
    // Delegates to the shared helper. The local copy compared a BYTE length
    // against a CHARACTER budget, so it cut Icelandic text short of the limit
    // it advertised — safe, but wrong, and a second opinion about the same rule.
    crate::text::truncate_chars(s, max_chars)
}

/// Sanitize a filename and ensure it has the correct extension.
/// Strips path separators, replaces unsafe chars, forces the given ext.
fn sanitize_filename(original: &str, ext: &str) -> String {
    // Strip directory separators
    let base = original
        .rsplit(|c| c == '/' || c == '\\')
        .next()
        .unwrap_or(original);

    // Get stem (name without last extension)
    let stem = if let Some(dot_pos) = base.rfind('.') {
        &base[..dot_pos]
    } else {
        base
    };

    // Keep alphanumeric, hyphens, underscores; replace anything else with underscore
    let safe_stem: String = stem
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();

    let safe_stem = if safe_stem.trim_matches('_').is_empty() {
        "document".to_string()
    } else {
        safe_stem
    };

    format!("{}.{}", safe_stem, ext)
}

#[cfg(test)]
mod catchup_outcome_tests {
    //! v3.79.23 checkpoint 2b-3A-sibling — Telegram Catch-Up OUTCOME HONESTY.
    //!
    //! `handle_photo_analysis` (the image path) and `handle_catchup_text` used to
    //! select their reply from `items_created.len()` ALONE, so a refused write was
    //! shown with a ✅ and "No actionable items were found", a partial result was
    //! shown as unqualified success, and a completed read claimed its content was
    //! not actionable. These tests drive the REAL shared formatter both handlers
    //! call, so the message contract is proven against production code — not a
    //! test-only duplicate.
    use super::{classify_catchup_result, format_catchup_result_message, CatchupResultOutcome};

    const REFUSED_SUMMARY: &str = "No items were created — 1 action not applied";
    const PARTIAL_SUMMARY: &str = "Created 1 task; 1 action not applied";

    // ── 1. Successful create: exact, evidence-backed count. ──────────────────
    #[test]
    fn successful_create_reports_the_exact_created_count() {
        let msg = format_catchup_result_message(Some(true), "Created 1 task", 1);
        assert!(msg.contains('✅'), "success presentation: {msg}");
        assert!(msg.contains("Created 1 task"), "summary preserved: {msg}");
        assert!(msg.contains("1 item(s) added to your notebook"), "{msg}");
        assert!(!msg.contains("No new items"), "{msg}");
    }

    #[test]
    fn a_multi_create_reports_the_exact_count() {
        let msg = format_catchup_result_message(Some(true), "Created 3 tasks", 3);
        assert!(msg.contains("3 item(s) added to your notebook"), "{msg}");
    }

    // ── 2. Refused create: warning, never "nothing actionable". ──────────────
    #[test]
    fn refused_create_is_a_warning_that_never_claims_nothing_was_actionable() {
        let msg = format_catchup_result_message(Some(false), REFUSED_SUMMARY, 0);
        assert!(msg.contains('⚠'), "warning presentation: {msg}");
        assert!(!msg.contains('✅'), "no success symbol on a refusal: {msg}");
        assert!(msg.contains(REFUSED_SUMMARY), "truthful summary preserved: {msg}");
        assert!(msg.contains("No new items were added"), "{msg}");
        // The original defect's exact false sentence must be gone.
        assert!(
            !msg.contains("No actionable items"),
            "must not claim nothing was actionable after a refusal: {msg}"
        );
        // And no creation may be claimed when nothing was created.
        assert!(
            !msg.contains("item(s) added to your notebook"),
            "no created claim: {msg}"
        );
    }

    // ── 3. Refused update: warning, refusal stays visible. ───────────────────
    #[test]
    fn refused_update_is_a_warning_and_keeps_the_refusal_visible() {
        let msg = format_catchup_result_message(Some(false), REFUSED_SUMMARY, 0);
        assert!(msg.contains('⚠'), "{msg}");
        assert!(!msg.contains('✅'), "{msg}");
        assert!(msg.contains("not applied"), "refusal remains visible: {msg}");
    }

    // ── 4. Successful read: no creation claim, no false no-action. ───────────
    #[test]
    fn successful_read_claims_no_creation_and_no_false_no_action() {
        let msg = format_catchup_result_message(Some(true), "2 tasks", 0);
        assert!(msg.contains('✅'), "{msg}");
        assert!(msg.contains("2 tasks"), "summary preserved: {msg}");
        assert!(msg.contains("No new items were added to your notebook"), "{msg}");
        assert!(
            !msg.contains("item(s) added to your notebook"),
            "no create claim: {msg}"
        );
        assert!(
            !msg.contains("No actionable items"),
            "no false no-action claim: {msg}"
        );
        assert!(!msg.contains('⚠'), "{msg}");
    }

    // ── 5. Successful update: the update summary is preserved. ───────────────
    #[test]
    fn successful_update_preserves_the_update_summary() {
        let summary = "No items created; 1 update applied";
        let msg = format_catchup_result_message(Some(true), summary, 0);
        assert!(msg.contains(summary), "update summary preserved: {msg}");
        assert!(msg.contains("No new items were added"), "{msg}");
        assert!(!msg.contains("Created "), "an update is never a creation: {msg}");
    }

    // ── 6. Genuine no-action result: truthful summary preserved. ─────────────
    #[test]
    fn genuine_no_action_keeps_the_truthful_summary() {
        let summary = "No actionable items found in the content.";
        let msg = format_catchup_result_message(Some(true), summary, 0);
        assert!(msg.contains(summary), "no-action summary preserved: {msg}");
        assert!(msg.contains("No new items were added"), "{msg}");
        assert!(!msg.contains('⚠'), "{msg}");
    }

    // ── 7. Partial: verified create + refused update. ────────────────────────
    #[test]
    fn partial_create_is_a_warning_with_the_exact_created_count() {
        let msg = format_catchup_result_message(Some(false), PARTIAL_SUMMARY, 1);
        assert!(msg.contains('⚠'), "partial is not unqualified success: {msg}");
        assert!(!msg.contains('✅'), "no success symbol on a partial result: {msg}");
        assert!(
            msg.contains("1 item(s) added to your notebook"),
            "exact created count: {msg}"
        );
        assert!(msg.contains(PARTIAL_SUMMARY), "failed actions preserved: {msg}");
        assert!(msg.contains("not applied"), "{msg}");
    }

    // ── 8. Mixed read + refused write: never presented as success. ───────────
    #[test]
    fn mixed_read_and_refused_write_is_not_presented_as_success() {
        let msg = format_catchup_result_message(Some(false), REFUSED_SUMMARY, 0);
        assert!(!msg.contains('✅'), "no success presentation: {msg}");
        assert!(msg.contains('⚠'), "{msg}");
    }

    // ── 9. Malformed / missing success: conservative, never a create. ────────
    #[test]
    fn missing_success_fails_conservatively_and_fabricates_nothing() {
        let msg = format_catchup_result_message(None, "Analysis complete.", 0);
        assert!(msg.contains('⚠'), "{msg}");
        assert!(!msg.contains('✅'), "never defaults to success: {msg}");
        assert!(msg.contains("could not confirm"), "{msg}");
        assert!(
            !msg.contains("item(s) added to your notebook"),
            "never fabricates a create: {msg}"
        );
    }

    #[test]
    fn malformed_success_with_a_reported_count_is_not_full_success() {
        let msg = format_catchup_result_message(None, "Created 2 tasks", 2);
        assert!(!msg.contains('✅'), "not full success: {msg}");
        assert!(msg.contains("could not be fully verified"), "{msg}");
        assert!(
            msg.contains("2 item(s)"),
            "the reported count is not hidden: {msg}"
        );
    }

    // ── Classification contract: `success` AND `items_created` together. ─────
    #[test]
    fn classification_uses_success_and_count_together() {
        assert_eq!(
            classify_catchup_result(Some(true), 2),
            CatchupResultOutcome::Created { count: 2 }
        );
        assert_eq!(
            classify_catchup_result(Some(true), 0),
            CatchupResultOutcome::CompletedWithoutCreate
        );
        assert_eq!(
            classify_catchup_result(Some(false), 0),
            CatchupResultOutcome::Failed
        );
        assert_eq!(
            classify_catchup_result(Some(false), 2),
            CatchupResultOutcome::Partial { count: 2 }
        );
        assert_eq!(
            classify_catchup_result(None, 0),
            CatchupResultOutcome::Unverifiable { count: 0 }
        );
        assert_eq!(
            classify_catchup_result(None, 2),
            CatchupResultOutcome::Unverifiable { count: 2 }
        );
    }

    // ── 10. Both handlers use ONE shared formatter. ──────────────────────────
    #[test]
    fn image_and_text_handlers_share_one_formatter() {
        let source = include_str!("telegram_bot.rs");
        let image_start = source
            .find("async fn handle_photo_analysis")
            .expect("image handler");
        let text_start = source
            .find("async fn handle_catchup_text")
            .expect("text handler");
        assert!(image_start < text_start, "image handler precedes the text handler");
        let image_body = &source[image_start..text_start];
        let after_text = source[text_start + 1..]
            .find("async fn ")
            .map(|i| text_start + 1 + i)
            .unwrap_or(source.len());
        let text_body = &source[text_start..after_text];

        for (label, body) in [("image", image_body), ("text", text_body)] {
            assert!(
                body.contains("format_catchup_result_message("),
                "{label} handler must call the shared formatter"
            );
            // Neither handler may build its own outcome message from the count.
            assert!(
                !body.contains("item(s) added to your notebook"),
                "{label} handler must not build the message itself"
            );
        }

        // The one formatter is defined exactly once. The needle is built by
        // concatenation so this test's own source cannot satisfy it.
        let def_needle = concat!("fn format_catchup_result", "_message(");
        assert_eq!(
            source.matches(def_needle).count(),
            1,
            "one shared formatter definition"
        );

        // The two false old branch sentences are gone, again built by
        // concatenation so this test does not contain the literal it forbids.
        let old_image = concat!("No actionable items were found in this ", "image");
        let old_text = concat!("No actionable items were found in the ", "text");
        assert!(!source.contains(old_image), "the false image no-action branch survived");
        assert!(!source.contains(old_text), "the false text no-action branch survived");
    }

    // ── 11. Presentation only: no dispatch, no provider, no mutation. ────────
    #[test]
    fn the_formatter_is_presentation_only() {
        let source = include_str!("telegram_bot.rs");
        let def_start = source
            .find(concat!("fn format_catchup_result", "_message("))
            .expect("formatter defined");
        let image_start = source
            .find("async fn handle_photo_analysis")
            .expect("image handler");
        let formatter_region = &source[def_start..image_start];
        for forbidden in [
            "send_message(",
            "execute_via_renderer",
            "reqwest",
            "tauri",
            concat!("execute_crud", "_action("),
        ] {
            assert!(
                !formatter_region.contains(forbidden),
                "the formatter must not contain `{forbidden}`"
            );
        }
    }

    // ── 12. A non-success outcome is never presented with a success symbol. ──
    #[test]
    fn a_non_success_outcome_is_never_presented_with_a_success_symbol() {
        // Exhaustive over the two "not a success" success values and the count
        // range that matters. This is the presentation half of "a refused write
        // remains refused": the refusal must never reach the user as a ✅.
        for count in 0..=3 {
            for (label, success) in [("false", Some(false)), ("missing", None)] {
                let msg = format_catchup_result_message(success, "summary", count);
                assert!(
                    !msg.contains('✅'),
                    "{label}/count={count} must not show ✅: {msg}"
                );
                assert!(
                    msg.contains('⚠'),
                    "{label}/count={count} must present a warning: {msg}"
                );
            }
        }
    }

    #[test]
    fn the_telegram_catchup_path_gains_no_write_authority() {
        // The presentation change mints and forwards NO authority. `source:
        // "catchup"` is informational, and nothing in this file may carry a
        // grant that could promote a Telegram model-origin write.
        let source = include_str!("telegram_bot.rs");
        for forbidden in [
            concat!("mutation", "Authority"),
            concat!("createChatMutation", "Authority"),
            concat!("write", "Envelope"),
            concat!("grantWrite", "Authority"),
        ] {
            assert!(
                !source.contains(forbidden),
                "telegram_bot.rs must not carry write authority (`{forbidden}`)"
            );
        }
    }
}
