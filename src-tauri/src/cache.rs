/**
 * cache.rs — Cache interface (simplified)
 *
 * Minimal interface to avoid linking issues. Caching disabled for production stability.
 */

// ── Public API ─────────────────────────────────────────────────────────────

/// Invalidate cache for a specific key (no-op - cache disabled)
#[allow(dead_code)]
pub fn invalidate(_key: &str) {
    // Cache functionality removed to avoid linking issues with lru crate
}

/// Invalidate settings cache (call after settings update)
pub fn invalidate_settings() {
    // No-op
}
