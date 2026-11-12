// Gunnars Notebook - Tauri Backend
// Full-stack application with Ollama AI backend

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod acceptance;
mod api_server;
mod b3_contract;
mod backup;
mod cache;
mod commands;
mod constants;
mod database;
mod encryption;
mod health_monitor;
mod inference_backend;
mod ingest_worker;
mod llama_client;
mod llama_server_manager;
mod ollama_client;
mod openrouter_client;
mod paths;
mod reminders;
mod renderer_bridge;
mod scheduled_backup;
mod telegram_bot;
mod test_provider;
mod text;
mod vision_pipeline;

use crate::encryption::initialize as init_encryption;
use crate::health_monitor::start_health_monitor;
use crate::reminders::ReminderManager;

use std::fs::OpenOptions;
use std::io::Write;
use std::path::PathBuf;
use tauri::{Emitter, Manager};

/// Get the log file content
#[tauri::command]
fn get_log_content() -> Result<String, String> {
    let log_file = logs_dir().join("app.log");

    std::fs::read_to_string(&log_file)
        .map_err(|e| format!("Could not read log file: {}", e))
}

/// `%APPDATA%/{identifier}` — the base every mutable path resolves from.
fn base_app_dir() -> PathBuf {
    let app_id = get_app_identifier();
    let app_data = std::env::var("APPDATA").unwrap_or_else(|_| ".".to_string());
    PathBuf::from(app_data).join(app_id)
}

/// The log directory under the RESOLVED data root.
///
/// Logs are mutable app state: an isolated launch (`GUNNARS_DATA_DIR` /
/// `GUNNARS_DB_PATH`) must write them under the isolated root, exactly like the
/// database and the library. Writing them to production `%APPDATA%` was the one
/// whole-data-root isolation leak the native gate caught.
fn logs_dir() -> PathBuf {
    // Checkpoint 2b-3B0-N3A — once a fully validated acceptance root exists it is
    // authoritative for every mutable path (the root is never re-read from the
    // environment after preflight), so even logs cannot land in production.
    // N3B-2A: the `logs` child now comes from the shared `acceptance_logs_dir`
    // helper (same value) so there is ONE definition of the acceptance log path.
    // `None` in ordinary production keeps the existing resolver byte-identical.
    if let Some(root) = acceptance::validated_acceptance_root() {
        return acceptance::acceptance_logs_dir(&root);
    }
    crate::paths::resolve_data_dir(&base_app_dir()).join("logs")
}

/// Write a log message - to console in dev, to file in production
fn log_msg(message: &str) {
    // In debug mode, print to console
    if cfg!(debug_assertions) {
        println!("{}", message);
    }
    
    // Always write to log file (under the resolved data root — see `logs_dir`)
    let log_dir = logs_dir();
    std::fs::create_dir_all(&log_dir).ok();
    
    let log_file = log_dir.join("app.log");
    if let Ok(mut file) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_file)
    {
        let timestamp = chrono::Local::now().format("%Y-%m-%d %H:%M:%S");
        writeln!(file, "[{}] {}", timestamp, message).ok();
    }
}

/// A supported, clean application shutdown (v3.79.20).
///
/// Stops the app-managed llama.cpp child and closes the database cleanly before
/// asking the app to exit. `RunEvent::Exit` performs the same steps
/// idempotently for the window-close path, so both a real Quit control and
/// closing the only window terminate cleanly. Renderer-side watchers, the
/// autonomous loop and polling end with the WebView/process; no Rust-side
/// resource outlives this call.
#[tauri::command]
fn quit_application(app: tauri::AppHandle) {
    log_msg("[Tauri] Quit requested — shutting down cleanly");
    llama_server_manager::shutdown_llama_server();
    database::close_connections();
    app.exit(0);
}

/// Get the app identifier based on build mode
/// Dev builds use a separate identifier to isolate dev data from production
fn get_app_identifier() -> &'static str {
    if cfg!(debug_assertions) {
        "com.gunnar.notebook-dev"
    } else {
        "com.gunnar.notebook"
    }
}

/// Get the data directory path based on environment
/// Dev: %APPDATA%/com.gunnar.notebook-dev/
/// Prod: %APPDATA%/com.gunnar.notebook/
fn get_data_dir() -> PathBuf {
    // Checkpoint 2b-3B0-N3A — the acceptance root comes ONLY from the fully
    // validated preflight decision and is never re-read from the environment, so
    // a second `GUNNARS_DATA_DIR` interpretation cannot substitute a different
    // path. `None` in ordinary production keeps this function byte-identical.
    if let Some(root) = acceptance::validated_acceptance_root() {
        return root;
    }

    let app_id = get_app_identifier();
    let app_data = std::env::var("APPDATA").unwrap_or_else(|_| ".".to_string());
    let base = PathBuf::from(app_data).join(app_id);

    // One resolver for every mutable path. GUNNARS_DATA_DIR (preferred) or
    // GUNNARS_DB_PATH redirect the WHOLE data root — database, library, photos,
    // caches, backups — not just the database file, so a test launch cannot
    // touch production state. With neither set this is byte-identical to the
    // production default.
    let data_dir = paths::resolve_data_dir(&base);

    if paths::is_isolated() {
        log_msg(&format!(
            "[Tauri] ISOLATED INSTANCE — {} → {:?}",
            paths::isolation_label(),
            data_dir
        ));
    } else if cfg!(debug_assertions) {
        log_msg("[Tauri] Running in DEV mode - using dev data directory");
        log_msg(&format!("[Tauri] Dev app ID: {}", app_id));
    } else {
        log_msg("[Tauri] Running in PRODUCTION mode");
    }

    data_dir
}

fn main() {
    // Checkpoint 2b-3B0-N3B-1 — compile-time acceptance-feature provenance probe.
    //
    // Runs immediately, before the pre-start guard and before ANY subsystem. It
    // reads no environment variable, opens no file, starts no database/model/
    // provider/WebView2/logger/watcher, and never enters the Tauri builder or sets
    // an acceptance decision. It answers ONLY when the exact probe argument is
    // present, then exits with a code distinct from the pre-start refusal code (78),
    // so the operator launcher can prove a development binary really was built
    // WITH the `acceptance` feature. With no probe argument this is a no-op and
    // ordinary startup is unchanged.
    if let Some(code) = acceptance::run_prestart_feature_probe(&std::env::args().collect::<Vec<_>>()) {
        std::process::exit(code);
    }

    // Checkpoint 2b-3B0-N1 — fail-closed acceptance pre-start guard.
    //
    // This MUST be the first statement in `main()`: it runs before the first log
    // write (which creates directories under the resolved data root), before the
    // WebView2 profile configuration, before the Tauri builder, before
    // single-instance registration and before `.setup()` and every background
    // subsystem. It refuses (exit 78) when the acceptance marker is present in any
    // incompatible configuration. Since N3B-2B1B a FULLY validated acceptance
    // preflight PROCEEDS to the isolated acceptance runtime when the
    // development-only `acceptance` feature is compiled, and is still refused
    // otherwise. On the ordinary path (no feature, no marker) it proceeds without
    // touching the filesystem.
    acceptance::enforce_prestart_guard();

    // Checkpoint 2b-3B0-N3A — root-continuity integration.
    //
    // Immediately after the guard, before any effectful startup work, re-prove
    // the accepted root's stable OS-handle identity against the value the fully
    // validated preflight recorded. A changed or unverifiable root exits with the
    // same pre-start refusal code, before the WebView2 profile, the Tauri builder,
    // the database or any subsystem. Since N3B-2B1B a validated feature-on startup
    // proceeds past the guard, so this line is REACHABLE and is the independent
    // continuity proof for exactly that case. On the ordinary path the decision is
    // Normal and this is a no-op.
    acceptance::assert_validated_root_continuity();

    // Enhanced startup logging
    log_msg("=== Gunnars Notebook Starting ===");
    log_msg(&format!("Version: {}", env!("CARGO_PKG_VERSION")));
    log_msg(&format!("App identifier: {}", get_app_identifier()));
    log_msg(&format!("Data directory: {:?}", get_data_dir()));

    // Isolate the WebView2 profile — and therefore localStorage and every other
    // browser-stored value — when an alternate root is configured. This must be
    // set before the webview is created; WebView2 reads it once at environment
    // creation.
    //
    // Checkpoint 2b-3B0-N3A — in acceptance mode the profile is derived from the
    // SAME validated acceptance root as the data root (never from renderer input
    // and never from a fresh environment read), and it ALWAYS wins: an inherited
    // `WEBVIEW2_USER_DATA_FOLDER` must never select the profile, because it could
    // point at the stable application's production profile (credential /
    // localStorage reuse). The `webview_profile_choice` decision below encodes
    // that precedence. On the ordinary path the existing behaviour is unchanged —
    // an explicit setting is still respected outside acceptance mode.
    let acceptance_active = acceptance::acceptance_startup_active();
    let inherited_webview_profile = std::env::var("WEBVIEW2_USER_DATA_FOLDER").is_ok();
    match acceptance::webview_profile_choice(
        acceptance_active,
        paths::is_isolated(),
        inherited_webview_profile,
    ) {
        acceptance::WebviewProfileChoice::Acceptance => {
            let wv = acceptance::acceptance_webview_profile(&get_data_dir());
            std::fs::create_dir_all(&wv).ok();
            std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", &wv);
            log_msg(&format!(
                "[Tauri] WebView2 profile isolated to {:?} (acceptance — inherited override not honoured)",
                wv
            ));
        }
        acceptance::WebviewProfileChoice::Isolated => {
            let wv = paths::webview_data_dir(&get_data_dir());
            std::fs::create_dir_all(&wv).ok();
            std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", &wv);
            log_msg(&format!("[Tauri] WebView2 profile isolated to {:?}", wv));
        }
        acceptance::WebviewProfileChoice::Leave => {}
    }
    
    // Set up panic hook for better crash diagnostics
    std::panic::set_hook(Box::new(|panic_info| {
        let msg = if let Some(s) = panic_info.payload().downcast_ref::<&str>() {
            s.to_string()
        } else if let Some(s) = panic_info.payload().downcast_ref::<String>() {
            s.clone()
        } else {
            "Unknown panic".to_string()
        };
        
        let location = if let Some(loc) = panic_info.location() {
            format!("{}:{}:{}", loc.file(), loc.line(), loc.column())
        } else {
            "unknown location".to_string()
        };
        
        log_msg(&format!("[PANIC] {} at {}", msg, location));
        eprintln!("[PANIC] {} at {}", msg, location);
    }));

    // Checkpoint 2b-3B0-N3A — acceptance single-instance isolation.
    //
    // The plugin's Windows mutex name is derived UNCONDITIONALLY from
    // tauri.conf.json's identifier (confirmed against the crate's
    // platform_impl/windows.rs), and there is no public API to override it. So an
    // acceptance process that registered the plugin would share the stable
    // application's singleton identity and could focus, be redirected into, or
    // otherwise interact with the running production app. When the ONE
    // authoritative decision is a fully validated Acceptance startup the plugin
    // is therefore NOT registered: the acceptance process creates no singleton
    // identity and cannot touch the stable app. In an ordinary process
    // `acceptance_startup_active()` is false and registration is byte-identical
    // to before (the plugin remains the FIRST plugin, as its ordering requires).
    // Since N3B-2B1B a validated feature-on acceptance startup reaches this point
    // with the decision = Acceptance, so the skip branch is live for exactly that
    // process and dormant for every ordinary one.
    let mut builder = tauri::Builder::default();
    if !acceptance::acceptance_startup_active() {
        // Stage 2D (N8) — MUST be the first plugin registered: Tauri runs
        // plugins in registration order, and this one's whole job is to
        // detect a second launch and exit that process BEFORE any later
        // plugin or .setup() code runs. Every dangerous singleton resource
        // in this file — database::init_database (migrations), the
        // llama-server child process, the API server on :9001, the
        // Telegram bot, the ingest worker — lives inside .setup() below,
        // so a losing second instance never reaches any of them; it never
        // gets a window, and therefore the renderer-side systems
        // (Atlas's autonomous loop, the scheduled-intent runner, the
        // working set) never start either, since none of those can exist
        // without a renderer.
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            log_msg(&format!(
                "[Tauri] A second launch was attempted (args={:?}, cwd={:?}) — focusing the existing window instead of starting a second instance",
                argv, cwd
            ));
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }));
    }

    // N3B-2B1A — acceptance-only plugin suppression.
    //
    // The `dialog` plugin is the ONLY Tauri plugin the acceptance fixture needs:
    // the eventual real Save dialog is opened by `knowledgebase_generate_document`
    // through `tauri_plugin_dialog::DialogExt` (see `commands/knowledge.rs`). The
    // other three plugins are registered in an ordinary process. On the Rust side no
    // `FsExt`, `ShellExt` or `NotificationExt` is used anywhere in this tree, but the
    // renderer DOES use the `notification` plugin in NORMAL:
    // `src/renderer/lib/autonomousAgent/osToast.ts` dynamically imports
    // `@tauri-apps/plugin-notification` (`isPermissionGranted`, `requestPermission`,
    // `sendNotification`) to raise the 'nearby' presence-tier OS toast — so the
    // notification plugin stays registered and available in NORMAL. Acceptance
    // suppresses `notification`, `fs` and `shell` as a containment precaution; the
    // `dialog` plugin described above stays registered in BOTH modes because the
    // native Save goes through it. Each of the three suppressed plugins still
    // installs a webview `js_init_script`:
    //   * `notification` replaces `window.Notification` and is the ONE plugin that
    //     can register/emit under the INSTALLED application's OS notification
    //     identity — its `show()` sets the AppUserModelID from `config().identifier`,
    //     the same `com.gunnar.notebook` as the stable app (`desktop.rs`);
    //   * `shell` attaches a document-wide `click` listener that can hand `_blank`
    //     links to the OS default application;
    //   * `fs` manages an in-memory ACL scope.
    // In a fully validated Acceptance startup they are therefore NOT registered, so
    // the acceptance process installs no avoidable webview-global overrides and
    // cannot touch the stable application's notification identity. In an ordinary
    // process `acceptance_startup_active()` is false and the plugin set — ordering
    // included — is byte-identical to before. Since N3B-2B1B a validated feature-on
    // acceptance startup reaches this point with the decision = Acceptance, so the
    // suppression is live for exactly that process.
    builder = builder.plugin(tauri_plugin_dialog::init());
    if !acceptance::acceptance_startup_active() {
        builder = builder
            .plugin(tauri_plugin_fs::init())
            .plugin(tauri_plugin_shell::init())
            .plugin(tauri_plugin_notification::init());
    }

    builder
        .manage(ReminderManager::new())
        .setup(|app| {
            // Initialize encryption module for API key protection.
            //
            // N3B-2A: in a fully validated acceptance run the encryption salt is
            // resolved from the immutable validated acceptance root (see
            // `encryption::resolve_salt_path`), never from the environment, so a
            // test can never read or create the production salt / adopt the
            // production encryption identity. If that isolated key location cannot
            // be established, `initialize()` refuses and startup stops here rather
            // than continuing with an unknown key. In ordinary production
            // `initialize()` does not error (a salt-write failure only warns), so
            // this branch is acceptance-only and normal startup is unchanged.
            if let Err(e) = init_encryption() {
                log_msg(&format!(
                    "[Tauri] FATAL: encryption initialization refused: {}",
                    e
                ));
                eprintln!("[Tauri] FATAL: encryption initialization refused: {}", e);
                return Err(e.into());
            }

            // Checkpoint 2b-3B0-N2B — the Rust startup-suppression policy is read
            // from the ONE authoritative validated startup decision recorded by
            // the pre-start guard, never re-derived from the marker here. Since
            // N3B-2B1B a fully validated, feature-on acceptance startup proceeds
            // past the guard, so `.setup()` reads the acceptance (fully suppressed)
            // policy; every ordinary process reads the Normal policy unchanged.
            let startup_policy = acceptance::current_startup_policy();
            
            // Start health monitoring for Ollama and database
            if startup_policy.start_health_monitor {
                start_health_monitor();
            }
            
            // Use environment-aware data directory (dev vs prod)
            let data_dir = get_data_dir();
            
            std::fs::create_dir_all(&data_dir).ok();

            // Initialize database. The path comes from ONE authority: in a fully
            // validated acceptance run it is derived from the immutable validated
            // acceptance root (N3B-2A), so a later change to `GUNNARS_DATA_DIR` /
            // `GUNNARS_DB_PATH` cannot redirect the database to production between
            // preflight and here. In ordinary production it is the existing
            // resolver, byte-identical.
            let db_path = match acceptance::validated_acceptance_root() {
                Some(root) => acceptance::acceptance_db_path(&root),
                None => paths::resolve_db_path(&data_dir),
            };
            std::fs::create_dir_all(db_path.parent().unwrap()).ok();

            database::init_database(&db_path.to_string_lossy())
                .expect("Failed to initialize database");

            log_msg(&format!("[Tauri] Database initialized at: {:?}", db_path));

            // Check Ollama status and warm up the default model.
            // A11/N2A: the installation check AND the warm-up dispatch are gated
            // so acceptance startup performs no Ollama request and no warm-up.
            if startup_policy.start_model_warmup_at_startup {
                log_msg("[Tauri] Checking Ollama status...");
                match ollama_client::check_installation() {
                    Ok(true) => {
                        log_msg("[Tauri] Ollama is running and ready");

                        // Pre-warm the main model in the background (non-blocking)
                        // This loads the model into memory and keeps it resident with keep_alive=-1
                        // Ensures subsequent requests have fast TTF (<1s) instead of 30-40s cold load
                        tauri::async_runtime::spawn(async {
                            let warm_result = commands::warm_model(&crate::constants::default_foreground_model()).await;
                            if warm_result.is_err() {
                                println!("[Tauri] Note: Background model warmup failed, but app continues");
                            }
                        });
                    }
                    Ok(false) => {
                        // Ollama serves ONLY vision, OCR and embeddings — the main text model
                        // runs on llama-server (see AI_BACKEND). Do not tell the user to pull
                        // the main model here; it is a GGUF, not an Ollama tag.
                        log_msg("[Tauri] Ollama is not running - vision, OCR and embeddings will be unavailable");
                        log_msg("[Tauri] To enable them:");
                        log_msg("[Tauri]   1. Start Ollama: ollama serve");
                        log_msg("[Tauri]   2. Pull specialists: ollama pull qwen3-vl:4b-instruct && ollama pull nomic-embed-text:latest");
                    }
                    Err(e) => {
                        log_msg(&format!("[Tauri] Warning: Could not check Ollama status: {}", e));
                    }
                }
            } else {
                log_msg("[Tauri] Acceptance startup — model warm-up suppressed");
            }

            // Automatic backups. backup_enabled/backup_frequency have been in the
            // settings schema since v1 with nothing reading them.
            //
            // Started OUTSIDE the `AI_BACKEND == "llamacpp"` branch it used to sit
            // in: whether the local text model runs on llama-server or Ollama has
            // nothing to do with whether the user's data gets backed up, and on an
            // `AI_BACKEND=ollama` install the scheduled backup never ran at all —
            // while Settings showed a schedule and a last-run time.
            //
            // A11 (v3.79.21): suppressed entirely under the isolated test-provider
            // mode — a copied production database can carry a backup_location
            // pointing at a real folder, and a test must not write there.
            // N2A: also suppressed under the acceptance startup policy.
            if !startup_policy.start_scheduled_backups {
                log_msg("[Tauri] Acceptance startup — scheduled backup suppressed");
            } else if test_provider::suppresses_external_side_effects() {
                log_msg("[Tauri] Test-provider mode active — scheduled backup suppressed");
            } else {
                scheduled_backup::start();
            }

            // Start llama-server if AI_BACKEND is "llamacpp".
            // N2A: suppressed under the acceptance startup policy. The start path
            // no longer performs any host-wide process termination (it detects a
            // port conflict and degrades gracefully rather than killing an
            // unowned listener); this gate still removes the whole local text
            // server subsystem from the acceptance path.
            if startup_policy.start_local_text_server && crate::constants::AI_BACKEND == "llamacpp" {
                log_msg("[Tauri] AI backend is llama.cpp — starting llama-server");
                log_msg(&format!("[Tauri]   exe: {:?}", crate::constants::llama_server_exe()));
                log_msg(&format!("[Tauri]   model: {:?}", crate::constants::default_gguf_model_path()));
                tauri::async_runtime::spawn(async move {
                    match llama_server_manager::ensure_llama_server_started().await {
                        Ok(_) => {
                            println!("[Tauri] llama-server started and healthy");
                        }
                        Err(e) => {
                            eprintln!("[Tauri] Failed to start llama-server: {}", e);
                            eprintln!("[Tauri] Text AI features may not work. Check llama-server logs.");
                        }
                    }
                });
            }

            log_msg(&format!("[Tauri] App initialized. Data dir: {:?}", data_dir));

            // Explicitly show the main window and ensure it has focus
            if let Some(window) = app.get_webview_window("main") {
                window.show().ok();
                window.set_focus().ok();
            }

            // Start the local API server on localhost:9001
            // This allows local tools to use Gunnars Notebook as a backend.
            // Use tauri::async_runtime::spawn — setup() is synchronous, tokio reactor isn't active yet
            // N2A: suppressed under the acceptance startup policy — acceptance must
            // not bind an API listener or expose a request-time inference surface.
            if startup_policy.start_local_api_listener {
                let app_handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    api_server::start(app_handle).await;
                });
                log_msg("[Tauri] API server starting on http://127.0.0.1:9001");
            } else {
                log_msg("[Tauri] Acceptance startup — API server suppressed");
            }

            // Reset any jobs that were left in 'running' state from a previous session.
            // These are orphaned — the ingest thread was killed when the app closed and
            // they will never complete. Mark them as 'queued' so they retry this session.
            // N2A: this is a database mutation performed independently of the worker
            // start, so it is gated too.
            if startup_policy.reset_orphaned_ingest_jobs {
                let now_ms = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_millis() as i64;
                let _ = database::execute(
                    "UPDATE ingest_jobs SET status = 'queued', error = NULL, updated_at = ?1 WHERE status = 'running'",
                    &[&now_ms],
                );
                log_msg("[Tauri] Orphaned ingest jobs reset to queued");
            }

            // Start the ingest worker for CEO + Librarian architecture
            // This handles background PDF OCR, image vision analysis, and embedding generation
            // N2A: suppressed under the acceptance startup policy.
            if startup_policy.start_ingest_pipeline {
                let app_handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    ingest_worker::start_worker(app_handle).await;
                });
                log_msg("[Tauri] Ingest worker started for background processing");
            } else {
                log_msg("[Tauri] Acceptance startup — ingest worker suppressed");
            }

            // Start Telegram bot if a token is stored in user_preferences.
            //
            // A11 (v3.79.21): NOT under the isolated test-provider mode. A copied
            // production database carries the real bot token, chat id and
            // allowlist, so a test instance would poll the REAL bot and could push
            // to the user's phone. The override is the supported test path; when it
            // is active, outbound integrations are off by default.
            // N2A: also suppressed under the acceptance startup policy — no bot
            // auto-start and no outbound polling.
            if !startup_policy.start_messaging_bot {
                log_msg("[Tauri] Acceptance startup — Telegram auto-start suppressed");
            } else if test_provider::suppresses_external_side_effects() {
                log_msg("[Tauri] Test-provider mode active — Telegram auto-start suppressed");
            } else {
                let data_dir_for_telegram = data_dir.clone();
                tauri::async_runtime::spawn(async move {
                    telegram_bot::auto_start_if_configured(data_dir_for_telegram).await;
                });
                log_msg("[Tauri] Telegram bot checking for stored configuration...");
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // Project commands
            commands::project_create,
            commands::project_list,
            commands::project_get,
            commands::project_update,
            commands::project_lifecycle_set,
            commands::project_delete,
            commands::project_summarize,
            commands::project_link_knowledge_base,
            commands::project_unlink_knowledge_base,
            commands::project_get_linked_knowledge_bases,
            // Task commands
            commands::task_create,
            commands::task_create_batch,
            commands::task_list,
            commands::task_get,
            commands::task_update,
            commands::task_delete,
            commands::task_move,
            commands::task_store_attachments,
            commands::task_delete_attachment,
            commands::task_open_attachment,
            // Note commands
            commands::note_create,
            commands::note_list,
            commands::note_get,
            commands::note_update,
            commands::note_delete,
            commands::note_search,
            // Calendar commands
            commands::event_create,
            commands::event_list,
            commands::event_get,
            commands::event_update,
            commands::event_delete,
            // Settings commands
            commands::settings_get,
            commands::settings_update,
            commands::ai_get_project_context,
            commands::ai_ollama_request,
            commands::ai_chat,
            commands::ollama_health_check,
            commands::llamacpp_health_check,
            commands::api_health_check,
            // Search commands
            commands::search_global,
            // File commands: `file_analyze`/`file_read`/`file_save` and the
            // low-level `db_query`/`db_execute` are deliberately NOT registered.
            // They were unvalidated passthroughs with no caller — see the note in
            // `commands/system.rs`. Re-adding one puts arbitrary file and SQL
            // access behind nothing but webview reachability.
            // System commands
            commands::get_app_info,
            commands::open_external_url,
            // Embedding generation and persistence commands (HP-1)
            commands::generate_embeddings,
            commands::embedding_upsert_batch,
            commands::embedding_get_by_source,
            commands::embedding_get_all,
            commands::embedding_delete_by_source,
            commands::embedding_clear_all,
            commands::embedding_track_access,
            // Note embedding incremental update (Phase 6B)
            commands::note_update_embedding,
            // Conversation persistence commands (HP-4)
            commands::conversation_save,
            commands::conversation_load,
            commands::conversation_list,
            commands::conversation_delete,
            // Project brief persistence
            commands::project_brief_save,
            commands::project_brief_load,
            // AI streaming command (HP-2)
            commands::ai_stream_chat,
            // B2 reliability closeout — terminate the provider stream itself,
            // not only the frontend listener.
            commands::ai_stream_cancel,
            // Backup/Export commands
            commands::export_backup,
            // One-assistant bridge: Rust hands tool calls to the renderer
            // executor so Telegram gets the same guards as in-app chat.
            renderer_bridge::renderer_tool_result,
            renderer_bridge::set_tool_catalog,
            // Stage 4 — the ONE claim verifier, called by the Telegram/Notebook
            // API surface so a model reply cannot present an unverified change.
            renderer_bridge::renderer_claim_verify_result,
            // v3.79.20 — the renderer's reply to one headless operator turn.
            renderer_bridge::renderer_turn_result,
            // Site photos — records moved out of localStorage in v27 so they
            // are in the backup and visible outside the renderer.
            commands::site_photo_sync,
            commands::site_photo_list,
            // Renderer records that had no table and were in no backup.
            commands::app_state_set,
            commands::app_state_get,
            commands::backup_status,
            commands::backup_run_now,
            commands::import_backup,
            // Knowledge Base commands
            commands::knowledgebase_create,
            commands::knowledgebase_list,
            commands::knowledgebase_update,
            commands::knowledgebase_list_documents,
            commands::knowledgebase_add_document,
            commands::knowledgebase_update_document,
            commands::knowledgebase_upload_file,
            commands::knowledgebase_delete,
            commands::knowledgebase_delete_document,
            commands::knowledgebase_query,
            commands::knowledgebase_generate_document,
            commands::knowledgebase_write_library_file,
            commands::knowledgebase_list_library_files,
            // 3.79.0 — visual evidence: the ONE canonical resolver for Notebook
            // visual sources and the source project-membership check.
            commands::knowledgebase_resolve_visual_source,
            commands::knowledgebase_document_scope,
            commands::knowledgebase_document_source,
            commands::knowledgebase_open_document_source,
            // 2026-11-10 — the ONE bounded professional file worker. The
            // renderer chooses the tool; this command resolves every
            // project-linked source, runs the packaged/embedded worker and
            // returns verified bytes, facts and checks.
            commands::file_tools_execute,
            commands::file_tools_environment,
            // Time Tracking commands (Phase 1.2)
            commands::time_entry_create,
            commands::time_entry_list,
            commands::time_entry_update,
            commands::time_entry_delete,
            commands::time_summary,
            // Dialog commands
            commands::dialog_open_file,
            commands::dialog_parse_and_upload_file,
            // User preferences
            commands::user_preferences_get,
            commands::user_preferences_save,
            // Ref tree cache (document structural analysis)
            commands::ref_tree_save,
            commands::ref_tree_load,
            commands::ref_tree_delete,
            commands::knowledgebase_get_document_content,
            // Background job system (navigation-resilient extractions)
            commands::job_create,
            commands::job_get,
            commands::job_list,
            // AI telemetry (Phase 6)
            commands::ai_telemetry_append,
            commands::ai_telemetry_stats,
            // CEO + Librarian Architecture (Phase 1-2)
            // Asset management
            commands::asset_create,
            commands::asset_get,
            commands::asset_list,
            commands::asset_update_status,
            commands::asset_delete,
            // Ingest job management
            commands::ingest_job_create,
            commands::ingest_job_get,
            commands::ingest_job_list,
            commands::ingest_job_cancel,
            commands::get_job_diagnostics,
            // 3.79.21 — image re-analysis: discover assets that would benefit and
            // re-run vision on the ORIGINAL asset with the current provider.
            commands::vision_reanalysis_candidates,
            commands::vision_reanalyze,
            commands::vision_analysis_history,
            // Doc notes (Notebook memory)
            commands::doc_notes_get,
            commands::doc_notes_save,
            commands::doc_notes_delete,
            // Search pre-processed content
            commands::chunk_search,
            commands::knowledgebase_semantic_search,
            // Telegram Bot commands
            commands::telegram_get_status,
            commands::telegram_test_token,
            commands::telegram_start,
            commands::telegram_stop,
            commands::telegram_send_push,
            commands::telegram_get_push_target,
            commands::telegram_send_approval_request,
            commands::telegram_drain_approval_results,
            // Reminder commands (24-hour window compliant)
            reminders::create_reminder,
            reminders::get_user_reminders,
            reminders::cancel_reminder,
            reminders::can_send_to_user,
            reminders::record_user_message,
            reminders::get_due_reminders,
            reminders::mark_reminder_sent,
            reminders::get_all_pending_reminders,
            reminders::cleanup_reminders,
            // Finance Row commands (Project Control)
            commands::finance_row_create,
            commands::finance_row_list,
            commands::finance_row_get,
            commands::finance_row_update,
            commands::finance_row_delete,
            commands::finance_row_get_summary,
            // Deliverable commands (Afurðir Production)
            commands::deliverable_create,
            commands::deliverable_list,
            commands::deliverable_get,
            commands::deliverable_update,
            commands::deliverable_delete,
            commands::deliverable_get_summary,
            // Risk Register commands
            commands::risk_create,
            commands::risk_list,
            commands::risk_update,
            commands::risk_delete,
            // Submittal Register commands
            commands::submittal_create,
            commands::submittal_list,
            commands::submittal_update,
            commands::submittal_delete,
            // Procurement (tendering) register commands (schema v22)
            commands::procurement_package_create,
            commands::procurement_package_list,
            commands::procurement_package_get,
            commands::procurement_package_update,
            commands::procurement_package_delete,
            commands::procurement_bidder_create,
            commands::procurement_bidder_list,
            commands::procurement_bidder_get,
            commands::procurement_bidder_update,
            commands::procurement_bidder_delete,
            // Design coordination (Samræming) register commands (schema v23)
            commands::coordination_milestone_create,
            commands::coordination_milestone_list,
            commands::coordination_milestone_get,
            commands::coordination_milestone_update,
            commands::coordination_milestone_delete,
            commands::coordination_interface_create,
            commands::coordination_interface_list,
            commands::coordination_interface_get,
            commands::coordination_interface_update,
            commands::coordination_interface_delete,
            commands::coordination_readiness_upsert,
            commands::coordination_readiness_list,
            // Deferred intents + entity links (schema v25)
            commands::scheduled_intent_create,
            commands::scheduled_intent_list,
            commands::scheduled_intent_due,
            commands::scheduled_intent_claim,
            commands::scheduled_intent_begin_delivery,
            commands::scheduled_intent_release,
            commands::scheduled_intent_release_stale_claims,
            commands::scheduled_intent_recover_stale_deliveries,
            commands::scheduled_intent_resolve,
            commands::scheduled_intent_reschedule,
            commands::scheduled_intent_update_mission,
            // Delivery 7 — the Atlas Activity ledger (one writer, append-oriented).
            commands::atlas_activity_create,
            commands::atlas_activity_list,
            commands::atlas_activity_attention_count,
            commands::atlas_activity_mark_seen,
            commands::atlas_activity_acknowledge,
            commands::atlas_activity_resolve_by_source,
            // Delivery 9 — durable Mission action proposals (approval-gated writes).
            commands::atlas_proposal_create,
            commands::atlas_proposal_get,
            commands::atlas_proposal_list,
            commands::atlas_proposal_claim,
            commands::atlas_proposal_mark_applied,
            commands::atlas_proposal_mark_failed,
            commands::atlas_proposal_deny,
            commands::atlas_proposal_defer,
            commands::atlas_proposal_restore,
            commands::atlas_proposal_expire,
            commands::atlas_proposal_expire_for_commitment,
            // B3 v1 — meeting-proposal storage (P-8a) and pending-source
            // reconciliation (P-12). NOT model tools: no catalogue entry, no
            // autonomous whitelist, no Telegram/JARVIS/Playbook integration.
            commands::atlas_meeting_proposal_upsert,
            commands::atlas_meeting_proposal_list,
            commands::atlas_meeting_proposal_reconcile,
            commands::atlas_meeting_proposal_claim,
            commands::atlas_meeting_proposal_dispatch,
            commands::atlas_meeting_proposal_expire,
            commands::atlas_meeting_proposal_fail,
            commands::atlas_meeting_proposal_outcome,
            commands::atlas_meeting_proposal_recover,
            // Live Communications Intelligence — the communications ledger
            // (read-only external source, exactly-once by provider identity).
            commands::communication_upsert,
            commands::communication_get,
            commands::communication_list,
            commands::communication_search,
            commands::communication_pending_analysis,
            commands::communication_thread,
            commands::communication_update,
            commands::scheduled_intent_set_status,
            commands::scheduled_intent_delete,
            commands::entity_link_create,
            commands::entity_link_list,
            commands::entity_link_delete,
            // Assistant memory (schema v39) — open loops and project aliases.
            commands::assistant_open_loop_upsert,
            // Stage 6 — durable user assertions (schema v41). The ONE explicit
            // home for a durable user claim; NO system/model origin, and
            // promotion preserves semantics rather than upgrading them.
            commands::assertion_create,
            commands::assertion_get,
            commands::assertion_get_by_dedupe,
            commands::assertion_list,
            commands::assertion_retract,
            commands::assistant_open_loop_get,
            commands::assistant_open_loop_list,
            commands::assistant_open_loop_update,
            commands::assistant_alias_upsert,
            commands::assistant_alias_list,
            // The active data root + isolation state, for the visible indicator.
            commands::data_root_status,
            // A11 (v3.79.21) isolated test-provider override (refused on prod root)
            test_provider::system_test_provider_config,
            test_provider::system_test_provider_status,
            // v3.79.20 — read-only integrity diagnostic for the native quit gate.
            commands::db_integrity_check,
            commands::outlook_fetch_inbox,
            commands::outlook_fetch_calendar,
            // Phase 4 — read ONE attachment of ONE project email. The app
            // resolves the Outlook identity from the ledger; the API carries
            // no path and accepts no EntryID.
            commands::outlook_read_attachment,
            // Phase 3.77 — the visual reader's backend seam and its ONE
            // transport: the app owns which server answers visual reads (local
            // Ollama in production), and Rust owns the socket (the WebView
            // origin cannot reach a default Ollama — measured CORS 403).
            commands::vision_backend_info,
            commands::vision_read,
            // Project artifacts (schema v40) — durable authored work products
            // with structured blocks and recoverable revisions.
            commands::artifact_list,
            commands::artifact_get,
            commands::artifact_create,
            commands::artifact_update,
            commands::artifact_autosave,
            commands::artifact_revision_list,
            commands::artifact_revision_get,
            commands::artifact_revision_restore,
            commands::artifact_publish_commit,
            commands::artifact_publication_list,
            commands::artifact_publication_export,
            commands::artifact_set_status,
            commands::artifact_delete,
            // Contact Registry commands (schema v17)
            commands::contact_create,
            commands::contact_list,
            commands::contact_get,
            commands::contact_update,
            commands::contact_delete,
            commands::contact_extract_from_registers,
            // RFI (Request for Information) commands
            commands::rfi_create,
            commands::rfi_list,
            commands::get_rfi_list,
            commands::rfi_get,
            commands::rfi_update,
            commands::rfi_delete,
            commands::rfi_backfill_numbers,
            // Transmittal Register commands (schema v18 — proper table)
            commands::transmittal_create,
            commands::transmittal_list,
            commands::transmittal_get,
            commands::transmittal_update,
            commands::transmittal_delete,
            // Email Intelligence commands (schema v19 — proper table)
            commands::email_intel_create,
            commands::email_intel_list,
            commands::email_intel_get,
            commands::email_intel_update,
            commands::email_intel_delete,
            // Atlas Memory commands (schema v20 — proper table)
            commands::atlas_memory_create,
            commands::atlas_memory_list,
            commands::atlas_memory_get,
            commands::atlas_memory_update,
            commands::atlas_memory_delete,
            // Meeting Minutes commands (schema v21 — proper table)
            commands::meeting_minutes_create,
            commands::meeting_minutes_list,
            commands::meeting_minutes_get,
            commands::meeting_minutes_update,
            commands::meeting_minutes_delete,
            // Change Order commands
            commands::co_list,
            commands::co_get,
            commands::co_create,
            commands::co_update,
            commands::co_delete,
            // Cost Estimate commands
            commands::cost_estimate_create,
            commands::cost_estimate_list,
            commands::cost_estimate_get,
            commands::cost_estimate_update,
            commands::cost_estimate_delete,
            commands::cost_estimate_save_to_notebook,
            // Analytics commands
            commands::analytics_create,
            commands::analytics_list,
            commands::analytics_get,
            commands::analytics_calculate_variance,
            // Performance metrics commands
            commands::performance_metric_create,
            commands::performance_metric_list,
            commands::performance_metric_analytics,
            commands::performance_metric_health_check,
            // AI Performance monitoring commands
            commands::ai_performance_create,
            commands::ai_performance_list,
            commands::ai_performance_analytics,
            commands::available_models_list,
            commands::model_health_check,
            // Utility commands
            commands::web_search,
            commands::project_export_doc,
            // Trace commands (for diagnosing renderer freeze)
            commands::trace_write,
            commands::trace_dump,
            commands::trace_clear,
            // Meeting Intelligence commands
            commands::meeting_intelligence_save,
            commands::meeting_intelligence_load,
            // File system commands
            commands::fs_read,
            commands::fs_write,
            commands::fs_list,
            commands::fs_delete,
            // Folder picker and system file operations
            commands::dialog_open_folder,
            commands::system_fs_read,
            commands::system_fs_read_text,
            commands::system_fs_write,
            commands::system_fs_write_text,
            commands::system_fs_list,
            commands::system_fs_delete,
            commands::system_fs_mkdir,
            commands::system_fs_exists,
            // Log viewer command
            get_log_content,
            // v3.79.20 — a supported, clean quit control.
            quit_application,
            // Checkpoint 2b-3B0-N2B — read-only native acceptance status. Takes
            // no argument; reads only the authoritative validated startup
            // decision. In normal production builds it reports inactive.
            acceptance::acceptance_mode_status,
            // AI Operations Log commands (Phase 1)
            commands::ai_op_log_append,
            commands::ai_op_log_list,
            commands::ai_op_log_get_recent,
            commands::ai_op_log_undo,
            // Scaffold Session commands (Multi-Doc Synthesis Pipeline)
            commands::scaffold_create_session,
            commands::scaffold_get_session,
            commands::scaffold_list_sessions,
            commands::scaffold_update_session,
            commands::scaffold_discard_session,
            commands::scaffold_save_template,
            commands::scaffold_list_templates,
            // Autonomous Agent action log (SQLite persistence)
            commands::agent_log_add,
            commands::agent_log_list,
            commands::agent_log_clear,
            // Autonomous Agent approval queue (SQLite persistence)
            commands::agent_approval_save,
            commands::agent_approval_list,
            commands::agent_approval_delete,
            // Agent feedback / learning loop
            commands::agent_feedback_add,
            commands::agent_feedback_list,
            // Agent Questions (Atlas asks user)
            commands::agent_question_save,
            commands::agent_question_list_pending,
            commands::agent_question_answer,
            commands::agent_question_list_answered,
            commands::agent_question_mark_executed,
            // Workflow Rules (custom automation rules)
            commands::rule_create,
            commands::rule_list,
            commands::rule_update,
            commands::rule_delete,
            commands::rule_toggle,
            commands::rule_record_trigger,
            // File content extraction (base64 path — for web drag-and-drop without native path)
            commands::extract_file_content_base64,
            // Discipline hours tracking (Tímayfirlit)
            commands::discipline_list,
            commands::discipline_create,
            commands::discipline_update,
            commands::discipline_delete,
            commands::discipline_monthly_plan_list,
            commands::discipline_monthly_plan_upsert,
            commands::discipline_monthly_actuals_list,
            commands::discipline_monthly_actuals_upsert,
            commands::discipline_monthly_actuals_delete,
            commands::discipline_get_summary,
            commands::project_health_history_record,
            commands::project_health_history_get,
            commands::ai_text_chat_blocking,
            // Offline JARVIS read-only local-worker transport. These commands
            // verify the configured loopback runtime and the expected model
            // identity, never call cloud/Ollama, and never write anything.
            commands::jarvis_local_worker_status,
            commands::jarvis_local_worker_chat,
            commands::jarvis_local_worker_cancel,
        ])
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::Focused(focused) => {
                // Presence: tell the renderer whenever the window gains or loses focus,
                // so it can decide whether Atlas talks in-app, via an OS toast, or Telegram.
                let _ = window.emit("window-focus-changed", serde_json::json!({ "focused": *focused }));

                if *focused {
                    // Window regained focus - check model health after potential sleep/wake.
                    // N2B: read the ONE authoritative startup policy, so the focus
                    // handler cannot disagree with `.setup()` about the decision.
                    let policy = acceptance::current_startup_policy();
                    if policy.start_model_warmup_on_focus {
                        log_msg("[Tauri] Window focused - checking model health after potential sleep/wake");
                        let _app_handle = window.app_handle().clone();
                        tauri::async_runtime::spawn(async move {
                            let healthy = health_monitor::check_ollama_health().await;
                            if !healthy {
                                log_msg("[Tauri] Model health check failed after focus - attempting re-warm");
                                // Try to warm the model again
                                let _ = commands::warm_model(&crate::constants::default_foreground_model()).await;
                            }
                        });
                    }
                }
            }
            _ => {}
        })
        .build(tauri::generate_context!())
        .unwrap_or_else(|e| {
            log_msg(&format!("[Tauri] FATAL: Failed to build application: {}", e));
            eprintln!("[Tauri] FATAL: Failed to build application: {}", e);
            std::process::exit(1);
        })
        .run(|_app_handle, event| match event {
            tauri::RunEvent::Exit => {
                log_msg("[Tauri] Application exiting...");
                // Shutdown llama-server if running (sync-safe)
                llama_server_manager::shutdown_llama_server();
                // Close SQLite through its own clean-close path so the WAL is
                // checkpointed and `-wal`/`-shm` are removed by the normal
                // mechanism, rather than left to process teardown. Idempotent
                // with `quit_application`.
                database::close_connections();
                // Ollama runs as external service, no cleanup needed
                // API server stops when app process exits
            }
            _ => (),
        });
}
