// llama-server Manager - Process Lifecycle Management
//
// Manages the llama-server process lifecycle:
// - Start llama-server as child process (conditional on AI_BACKEND)
// - Health monitoring and auto-restart with bounded retries
// - Graceful shutdown (sync-safe for RunEvent::Exit)
// - Crash-loop protection
//
// Global lifecycle functions:
// - ensure_llama_server_started() — called from main.rs async context
// - shutdown_llama_server() — called from main.rs RunEvent::Exit (sync)

use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Mutex;
use tokio::time::sleep;

// Windows: suppress console window when spawning child processes.
// Without CREATE_NO_WINDOW, Windows allocates a visible console for every
// console-application child (like llama-server.exe), even with redirected I/O.
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

/// Default port for llama-server (must match the --port argument in start())
pub const LLAMA_SERVER_PORT: u16 = 8080;

/// Get the llama-server port. Used by commands.rs for streaming URL construction.
pub fn get_server_port() -> u16 {
    LLAMA_SERVER_PORT
}

/// Optimal `--threads` for CPU-only inference.
///
/// llama.cpp performs best at the number of PHYSICAL cores on a HOMOGENEOUS CPU —
/// going into hyperthreads/SMT reduces throughput through cache/port contention.
/// Modern Intel laptop parts are not homogeneous: this machine (Core Ultra 7 255U)
/// reports 12 physical cores that are really 2 P + 8 E + 2 low-power E. ggml splits
/// each layer evenly across threads and joins at a barrier, so the slowest core gates
/// every layer and the LP-E cores drag the whole batch down.
///
/// llama-bench, Qwen3.5-4B-Q4_K_M, this machine (pp512 / tg128 tok/s):
///   t=4  → 25.2 / 8.0     t=6  → 30.1 / 9.0     t=8  → 30.2 / 8.9
///   t=10 → 27.8 / 8.4     t=12 → 26.7 / 7.5   ← what `get_physical()` alone selected
/// Peak is 6-8; the naive "all physical cores" answer was 13% slower on prefill and
/// 17% slower on generation, and it also starved the UI and Ollama of cores.
///
/// Two thirds of physical cores lands on 8 here and stays sane elsewhere (4-core → 4,
/// 8-core → 5, 16-core → 10). Override with `GNN_LLAMA_THREADS` to re-tune on new
/// hardware — re-run `llama-bench -t 4,6,8,10,12` before changing this default.
fn optimal_thread_count() -> usize {
    if let Ok(v) = std::env::var("GNN_LLAMA_THREADS") {
        if let Ok(n) = v.trim().parse::<usize>() {
            if n >= 1 {
                return n.min(64);
            }
        }
    }
    (num_cpus::get_physical() * 2 / 3).clamp(4, 16)
}

/// Build the llama-server launch command.
///
/// Single source of truth for the launch arguments — start() and the auto-restart
/// path in monitor_health() previously duplicated this list and had already drifted.
///
/// Notes on the non-obvious flags:
/// - `--jinja` uses the GGUF's own chat template. Qwen3.5 ships a template that drives
///   tool-call formatting; the old `--chat-template chatml` override replaced it with
///   generic ChatML and silently broke tool calling.
/// - `--reasoning off` forces non-thinking mode. Qwen3.5 enables thinking in its
///   template by default, which costs 500-2000 extra tokens per turn — unaffordable
///   at CPU generation speeds. Override via GNN_REASONING for a deep-reasoning session.
///   The Settings toggle does NOT go through here: it flips thinking on per request via
///   `chat_template_kwargs`, so it needs no restart.
/// - `--reasoning-budget` hard-caps a think block. This is the only thing that bounds it —
///   the per-request `reasoning_budget` field is silently ignored by llama-server, and an
///   uncapped block was measured running 2,600+ tokens / 5 minutes without concluding.
/// - `--load-mode mmap` replaces the deprecated `--mlock`. mlock pinned the whole model
///   in RAM; on a 32GB machine that also runs Ollama's vision model this pushed the
///   system into swap. mmap lets the OS reclaim pages under pressure.
fn build_server_command(exe_path: &std::path::Path, model_path: &str) -> Command {
    let threads = optimal_thread_count().to_string();
    let reasoning = crate::constants::reasoning_mode();
    let reasoning_budget = crate::constants::reasoning_budget();
    println!(
        "[LlamaServerManager] Launching with --threads {}, --reasoning {}, --reasoning-budget {}",
        threads, reasoning, reasoning_budget
    );

    let mut command = Command::new(exe_path);
    command
        .arg("--model")
        .arg(model_path)
        .arg("--ctx-size")
        .arg("16384")
        .arg("--parallel")
        .arg("1")
        .arg("--host")
        .arg("127.0.0.1")
        .arg("--port")
        .arg("8080")
        .arg("--jinja")
        .arg("--reasoning")
        .arg(&reasoning)
        .arg("--reasoning-budget")
        .arg(&reasoning_budget)
        .arg("--reasoning-budget-message")
        .arg("Time is up. Stop reasoning and give the final answer now.")
        .arg("--threads")
        .arg(&threads)
        .arg("--batch-size")
        .arg("512")
        .arg("--ubatch-size")
        .arg("256")
        .arg("--load-mode")
        .arg("mmap")
        .arg("--slots")
        .arg("--metrics");

    // Prevent console window from appearing on Windows
    #[cfg(target_os = "windows")]
    command.creation_flags(CREATE_NO_WINDOW);

    command
}

// ============================================================================
// Global State — for app-wide lifecycle management
// ============================================================================

/// PID of the running llama-server process (-1 = not running).
/// Used for sync shutdown from RunEvent::Exit (which cannot use async).
static LLAMA_SERVER_PID: AtomicI32 = AtomicI32::new(-1);

/// Whether llama-server startup was attempted and succeeded.
static LLAMA_SERVER_STARTED: AtomicBool = AtomicBool::new(false);

/// Global LlamaServerManager instance (lazy-initialized on first start).
static LLAMA_MANAGER: once_cell::sync::Lazy<Mutex<Option<LlamaServerManager>>> =
    once_cell::sync::Lazy::new(|| Mutex::new(None));

// ============================================================================
// Public Lifecycle Functions
// ============================================================================

/// Start llama-server if the AI_BACKEND is configured for "llamacpp".
/// This is the main entry point called from main.rs setup.
///
/// Returns Ok(()) if llama-server is healthy, Err with details if not.
/// If llama-server was already started, returns Ok immediately.
pub async fn ensure_llama_server_started() -> Result<(), String> {
    // Skip if backend is not llamacpp
    if crate::constants::AI_BACKEND != "llamacpp" {
        println!("[LlamaServer] Backend is '{}', skipping llama-server startup", crate::constants::AI_BACKEND);
        return Ok(());
    }

    // Kill any orphaned llama-server from a previous session
    // (e.g., if the app was force-killed without normal shutdown)
    #[cfg(target_os = "windows")]
    {
        let _ = Command::new("taskkill")
            .args(["/F", "/IM", "llama-server.exe"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        // Brief pause to let the process fully exit
        sleep(Duration::from_millis(500)).await;
    }

    // Skip if already started
    if LLAMA_SERVER_STARTED.load(Ordering::Relaxed) {
        println!("[LlamaServer] Already started");
        return Ok(());
    }

    let model_path = crate::constants::default_gguf_model_path();
    println!("[LlamaServer] Starting llama-server with model: {:?}", model_path);

    let mut manager_guard = LLAMA_MANAGER.lock().await;

    // Double-check after acquiring lock
    if manager_guard.is_some() {
        println!("[LlamaServer] Already started (after lock)");
        return Ok(());
    }

    let manager = LlamaServerManager::new();
    manager.start(&model_path).await?;

    // Store PID for sync shutdown
    if let Some(ref child) = *manager.process_handle.lock().await {
        LLAMA_SERVER_PID.store(child.id() as i32, Ordering::Relaxed);
    }
    LLAMA_SERVER_STARTED.store(true, Ordering::Relaxed);

    *manager_guard = Some(manager);

    // Wait for health check (up to 60 seconds)
    println!("[LlamaServer] Waiting for llama-server to become healthy...");
    let start = std::time::Instant::now();
    let timeout = Duration::from_secs(60);

    loop {
        match crate::llama_client::check_health().await {
            Ok(health) if health.healthy => {
                let elapsed = start.elapsed();
                println!(
                    "[LlamaServer] llama-server is healthy after {:.1}s",
                    elapsed.as_secs_f64()
                );
                return Ok(());
            }
            _ => {
                if start.elapsed() > timeout {
                    let msg = format!(
                        "llama-server did not become healthy within 60s. Model loading may still be in progress."
                    );
                    println!("[LlamaServer] WARNING: {}", msg);
                    // Don't fail — the server might just be slow to load.
                    // The first few requests will retry and eventually succeed.
                    return Ok(());
                }
                sleep(Duration::from_secs(2)).await;
            }
        }
    }
}

/// Stop llama-server from async context.
#[allow(dead_code)] // Public API — used for manual shutdown from settings/debug
pub async fn stop_llama_server() -> Result<(), String> {
    let mut manager_guard = LLAMA_MANAGER.lock().await;

    if let Some(manager) = manager_guard.take() {
        manager.stop().await?;
    }

    LLAMA_SERVER_PID.store(-1, Ordering::Relaxed);
    LLAMA_SERVER_STARTED.store(false, Ordering::Relaxed);
    Ok(())
}

/// Shutdown llama-server from sync context (e.g., RunEvent::Exit).
/// Uses taskkill on Windows to kill by PID since we can't use async here.
pub fn shutdown_llama_server() {
    let pid = LLAMA_SERVER_PID.load(Ordering::Relaxed);
    if pid > 0 {
        println!("[LlamaServer] Shutting down llama-server (PID: {})", pid);
        let output = Command::new("taskkill")
            .args(["/F", "/PID", &pid.to_string()])
            .creation_flags(CREATE_NO_WINDOW)
            .output();

        match output {
            Ok(o) if o.status.success() => {
                println!("[LlamaServer] llama-server process killed successfully");
            }
            Ok(o) => {
                // taskkill ran but returned non-zero — process may already be dead
                let stderr = String::from_utf8_lossy(&o.stderr);
                println!("[LlamaServer] taskkill returned: {}", stderr.trim());
            }
            Err(e) => {
                eprintln!("[LlamaServer] Failed to run taskkill: {}", e);
            }
        }

        LLAMA_SERVER_PID.store(-1, Ordering::Relaxed);
        LLAMA_SERVER_STARTED.store(false, Ordering::Relaxed);
    }
}

/// Check if llama-server is currently running.
#[allow(dead_code)] // Public API — used for status checks
pub fn is_llama_server_running() -> bool {
    LLAMA_SERVER_STARTED.load(Ordering::Relaxed)
}

// ============================================================================
// LlamaServerManager — Internal Process Management
// ============================================================================

struct LlamaServerManager {
    process_handle: Arc<Mutex<Option<std::process::Child>>>,
    is_running: Arc<AtomicBool>,
    restart_count: Arc<Mutex<u32>>,
    max_restarts: u32,
    model_path: Arc<Mutex<String>>,
}

impl LlamaServerManager {
    fn new() -> Self {
        Self {
            process_handle: Arc::new(Mutex::new(None)),
            is_running: Arc::new(AtomicBool::new(false)),
            restart_count: Arc::new(Mutex::new(0)),
            max_restarts: 3, // Bounded retries
            model_path: Arc::new(Mutex::new(String::new())),
        }
    }

    async fn start(&self, model_path: &std::path::Path) -> Result<(), String> {
        let mut restart_count = self.restart_count.lock().await;
        if *restart_count >= self.max_restarts {
            return Err(format!(
                "Too many restart attempts ({}/{}). Manual intervention required.",
                restart_count, self.max_restarts
            ));
        }

        if self.is_running.load(Ordering::Relaxed) {
            return Ok(()); // Already running
        }

        // Verify the model file exists before starting
        if !model_path.exists() {
            return Err(format!(
                "GGUF model file not found: {:?}. Set GNN_GGUF_MODEL_PATH environment variable or place model in standard location.",
                model_path
            ));
        }

        println!(
            "[LlamaServerManager] Starting llama-server with model: {:?}",
            model_path
        );

        // Verify the llama-server executable exists
        let exe_path = crate::constants::llama_server_exe();
        if !exe_path.exists() {
            return Err(format!(
                "llama-server executable not found: {:?}. Set GNN_LLAMA_SERVER_EXE environment variable or place llama-server.exe in a standard location.",
                exe_path
            ));
        }

        let mut command = build_server_command(&exe_path, &model_path.display().to_string());

        // Redirect stdout/stderr to log files (NOT piped — piped without reading deadlocks on Windows)
        let app_id = if cfg!(debug_assertions) { "com.gunnar.notebook-dev" } else { "com.gunnar.notebook" };
        let app_base = std::path::PathBuf::from(std::env::var("APPDATA").unwrap_or_else(|_| ".".to_string())).join(app_id);
        let log_dir = crate::paths::resolve_data_dir(&app_base).join("logs");
        std::fs::create_dir_all(&log_dir).ok();
        let stdout_path = log_dir.join("llama-server-stdout.log");
        let stderr_path = log_dir.join("llama-server-stderr.log");

        match (std::fs::File::create(&stdout_path), std::fs::File::create(&stderr_path)) {
            (Ok(stdout_file), Ok(stderr_file)) => {
                command.stdout(Stdio::from(stdout_file));
                command.stderr(Stdio::from(stderr_file));
            }
            _ => {
                // Fallback: use null if log files can't be created
                command.stdout(Stdio::null());
                command.stderr(Stdio::null());
            }
        }

        match command.spawn() {
            Ok(child) => {
                println!("[LlamaServerManager] llama-server started (PID: {})", child.id());
                *self.process_handle.lock().await = Some(child);
                self.is_running.store(true, Ordering::Relaxed);

                // Store model path for auto-restart
                *self.model_path.lock().await = model_path.display().to_string();

                // Start health monitoring in background
                let manager = self.clone_for_monitoring();
                tokio::spawn(async move {
                    manager.monitor_health().await;
                });

                Ok(())
            }
            Err(e) => {
                *restart_count += 1;
                println!("[LlamaServerManager] Failed to start llama-server: {}", e);
                Err(format!("Failed to start llama-server: {}", e))
            }
        }
    }

    #[allow(dead_code)] // Used by stop_llama_server() which is public API
    async fn stop(&self) -> Result<(), String> {
        if !self.is_running.load(Ordering::Relaxed) {
            return Ok(());
        }

        println!("[LlamaServerManager] Stopping llama-server");

        if let Some(mut child) = self.process_handle.lock().await.take() {
            match child.kill() {
                Ok(_) => {
                    let _ = child.wait();
                    self.is_running.store(false, Ordering::Relaxed);
                    println!("[LlamaServerManager] llama-server stopped");
                    Ok(())
                }
                Err(e) => {
                    println!("[LlamaServerManager] Failed to kill llama-server: {}", e);
                    Err(format!("Failed to stop llama-server: {}", e))
                }
            }
        } else {
            Ok(())
        }
    }

    async fn monitor_health(&self) {
        loop {
            sleep(Duration::from_secs(10)).await;

            if !self.is_running.load(Ordering::Relaxed) {
                break; // Stop monitoring if we're supposed to be stopped
            }

            // Check if process is still alive
            let process_alive = {
                if let Some(ref mut child) = *self.process_handle.lock().await {
                    matches!(child.try_wait(), Ok(None)) // None means still running
                } else {
                    false
                }
            };

            if !process_alive {
                println!("[LlamaServerManager] llama-server process died, attempting restart");

                // Reset process handle
                *self.process_handle.lock().await = None;
                self.is_running.store(false, Ordering::Relaxed);
                LLAMA_SERVER_PID.store(-1, Ordering::Relaxed);
                LLAMA_SERVER_STARTED.store(false, Ordering::Relaxed);

                // Try to restart using stored model path
                let stored_path = self.model_path.lock().await.clone();
                if stored_path.is_empty() {
                    println!("[LlamaServerManager] No stored model path, cannot auto-restart. Manual restart required.");
                    break;
                }

                let mut restart_count = self.restart_count.lock().await;
                if *restart_count >= self.max_restarts {
                    println!(
                        "[LlamaServerManager] Max restart attempts reached ({}/{}). Stopping monitoring.",
                        restart_count, self.max_restarts
                    );
                    break;
                }

                println!(
                    "[LlamaServerManager] Attempting auto-restart with model: {} (attempt {}/{})",
                    stored_path,
                    *restart_count + 1,
                    self.max_restarts
                );

                let exe_path = crate::constants::llama_server_exe();
                let mut command = build_server_command(&exe_path, &stored_path);

                // Redirect to log files (NOT piped — piped without reading deadlocks on Windows)
                let app_id = if cfg!(debug_assertions) { "com.gunnar.notebook-dev" } else { "com.gunnar.notebook" };
                let app_base = std::path::PathBuf::from(std::env::var("APPDATA").unwrap_or_else(|_| ".".to_string())).join(app_id);
                let log_dir = crate::paths::resolve_data_dir(&app_base).join("logs");
                std::fs::create_dir_all(&log_dir).ok();
                let stdout_path = log_dir.join("llama-server-stdout-restart.log");
                let stderr_path = log_dir.join("llama-server-stderr-restart.log");

                match (std::fs::File::create(&stdout_path), std::fs::File::create(&stderr_path)) {
                    (Ok(stdout_file), Ok(stderr_file)) => {
                        command.stdout(Stdio::from(stdout_file));
                        command.stderr(Stdio::from(stderr_file));
                    }
                    _ => {
                        command.stdout(Stdio::null());
                        command.stderr(Stdio::null());
                    }
                }

                match command.spawn() {
                    Ok(child) => {
                        let new_pid = child.id();
                        println!("[LlamaServerManager] Auto-restart succeeded (PID: {})", new_pid);
                        *self.process_handle.lock().await = Some(child);
                        self.is_running.store(true, Ordering::Relaxed);
                        LLAMA_SERVER_PID.store(new_pid as i32, Ordering::Relaxed);
                        LLAMA_SERVER_STARTED.store(true, Ordering::Relaxed);
                        *restart_count += 1;
                        // Continue monitoring loop
                    }
                    Err(e) => {
                        *restart_count += 1;
                        println!("[LlamaServerManager] Auto-restart failed: {}", e);
                        break;
                    }
                }
                continue;
            }

            // Check health via HTTP
            match crate::llama_client::check_health().await {
                Ok(health) if health.healthy => {
                    // Healthy, continue monitoring
                }
                _ => {
                    println!(
                        "[LlamaServerManager] Health check failed, process may be unresponsive"
                    );
                    // Could implement more sophisticated recovery here
                }
            }
        }
    }

    fn clone_for_monitoring(&self) -> Self {
        Self {
            process_handle: Arc::clone(&self.process_handle),
            is_running: Arc::clone(&self.is_running),
            restart_count: Arc::clone(&self.restart_count),
            max_restarts: self.max_restarts,
            model_path: Arc::clone(&self.model_path),
        }
    }
}
