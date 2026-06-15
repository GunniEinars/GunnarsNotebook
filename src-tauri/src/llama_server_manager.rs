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
/// llama.cpp performs best at the number of PHYSICAL cores — going into
/// hyperthreads/SMT typically REDUCES throughput due to cache/port contention.
/// The previous hardcoded `--threads 8` oversubscribed 4/6-core machines (slower)
/// and underutilized 12/16-core machines (left performance on the table).
/// Detect physical cores at runtime; clamp to a sane [4, 32] range.
/// Override with the `GNN_LLAMA_THREADS` env var if needed.
fn optimal_thread_count() -> usize {
    if let Ok(v) = std::env::var("GNN_LLAMA_THREADS") {
        if let Ok(n) = v.trim().parse::<usize>() {
            if n >= 1 {
                return n.min(64);
            }
        }
    }
    num_cpus::get_physical().clamp(4, 32)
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

        // Conservative baseline launch command.
        // --threads = physical cores (CPU-optimal); --mlock pins the always-resident
        // model in RAM so the OS cannot page it to disk when Ollama loads the vision
        // model under memory pressure (best-effort on Windows, non-fatal if denied).
        let threads = optimal_thread_count().to_string();
        println!("[LlamaServerManager] Launching with --threads {} (physical cores)", threads);
        let mut command = Command::new(&exe_path);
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
            .arg("--chat-template")
            .arg("chatml")
            .arg("--threads")
            .arg(&threads)
            .arg("--batch-size")
            .arg("512")
            .arg("--ubatch-size")
            .arg("256")
            .arg("--mlock")
            .arg("--slots")
            .arg("--metrics");

        // Prevent console window from appearing on Windows
        #[cfg(target_os = "windows")]
        command.creation_flags(CREATE_NO_WINDOW);

        // Redirect stdout/stderr to log files (NOT piped — piped without reading deadlocks on Windows)
        let app_data = std::env::var("APPDATA").unwrap_or_else(|_| ".".to_string());
        let log_dir = std::path::PathBuf::from(app_data)
            .join("com.gunnar.notebook")
            .join("logs");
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
                let threads = optimal_thread_count().to_string();
                let mut command = Command::new(&exe_path);
                command
                    .arg("--model")
                    .arg(&stored_path)
                    .arg("--ctx-size")
                    .arg("16384")
                    .arg("--parallel")
                    .arg("1")
                    .arg("--host")
                    .arg("127.0.0.1")
                    .arg("--port")
                    .arg("8080")
                    .arg("--chat-template")
                    .arg("chatml")
                    .arg("--threads")
                    .arg(&threads)
                    .arg("--batch-size")
                    .arg("512")
                    .arg("--ubatch-size")
                    .arg("256")
                    .arg("--mlock")
                    .arg("--slots")
                    .arg("--metrics");

                // Prevent console window from appearing on Windows
                #[cfg(target_os = "windows")]
                command.creation_flags(CREATE_NO_WINDOW);

                // Redirect to log files (NOT piped — piped without reading deadlocks on Windows)
                let app_data = std::env::var("APPDATA").unwrap_or_else(|_| ".".to_string());
                let log_dir = std::path::PathBuf::from(app_data)
                    .join("com.gunnar.notebook")
                    .join("logs");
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
