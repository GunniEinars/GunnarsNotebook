/**
 * health_monitor.rs — Model and system health monitoring.
 *
 * Tracks:
 * - Ollama model availability
 * - API server health
 * - Database health
 */

use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri;

// ── Health State ────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SystemHealth {
    pub ollama_healthy: bool,
    pub database_healthy: bool,
    pub models: Vec<String>,
    pub uptime_seconds: u64,
    pub last_check: i64,
    pub requests_total: u64,
}

static START_TIME: Lazy<Instant> = Lazy::new(|| Instant::now());
static OLLAMA_HEALTHY: Lazy<AtomicBool> = Lazy::new(|| AtomicBool::new(false));
static DATABASE_HEALTHY: Lazy<AtomicBool> = Lazy::new(|| AtomicBool::new(false));

// ── Public API ───────────────────────────────────────────────────────────

/// Mark Ollama health status
pub fn set_ollama_healthy(healthy: bool) {
    OLLAMA_HEALTHY.store(healthy, Ordering::Relaxed);
}

/// Get current health status
pub fn get_health() -> SystemHealth {
    let uptime = START_TIME.elapsed().as_secs();
    let requests = 0; // Placeholder, since request counting is removed
    
    SystemHealth {
        ollama_healthy: OLLAMA_HEALTHY.load(Ordering::Relaxed),
        database_healthy: DATABASE_HEALTHY.load(Ordering::Relaxed),
        models: vec![], // Would be populated by periodic check
        uptime_seconds: uptime,
        last_check: chrono::Utc::now().timestamp(),
        requests_total: requests,
    }
}



// ── Health Check Functions ───────────────────────────────────────────────

/// Check Ollama availability
pub async fn check_ollama_health() -> bool {
    use crate::ollama_client::check_health;
    
    match check_health().await {
        Ok(status) => {
            set_ollama_healthy(status.healthy);
            status.healthy
        }
        Err(_) => {
            set_ollama_healthy(false);
            false
        }
    }
}

/// Check database availability
pub fn check_database_health() -> bool {
    let healthy = crate::database::health_check();
    DATABASE_HEALTHY.store(healthy, Ordering::Relaxed);
    healthy
}

/// Start periodic health monitoring (call once at startup)
pub fn start_health_monitor() {
    // Use tauri::async_runtime to spawn, which is guaranteed to be available
    // after the Tauri app has fully initialized
    tauri::async_runtime::spawn(async move {
        // Wait a moment for the runtime to fully initialize
        tokio::time::sleep(Duration::from_secs(2)).await;
        
        loop {
            // Check Ollama
            check_ollama_health().await;
            
            // Check database
            check_database_health();
            
            // Wait 5 minutes before next check
            tokio::time::sleep(Duration::from_secs(300)).await;
        }
    });
}