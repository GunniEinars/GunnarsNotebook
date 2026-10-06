//! Isolated test-provider override (v3.79.21, A11).
//!
//! Lets a SUPPORTED test instance drive the real application against a real
//! provider credential without editing the database or settings:
//!
//! ```text
//! GUNNARS_TEST_PROVIDER=gemini|openrouter|deepseek|openai-compatible
//! GUNNARS_TEST_PROVIDER_KEY=<secret>
//! GUNNARS_TEST_PROVIDER_MODEL=<model id>   (optional)
//! ```
//!
//! Contract:
//!   * honoured ONLY on an isolated data root (`paths::is_isolated()`), and
//!     REFUSED outright on the production root — never silently accepted;
//!   * memory-only: never written to the database or settings;
//!   * the key is never logged (only a boolean "has key");
//!   * while active, external side effects (Telegram polling, scheduled
//!     backups) are SUPPRESSED by default in `main.rs`.

use serde::Serialize;

const ENV_PROVIDER: &str = "GUNNARS_TEST_PROVIDER";
const ENV_KEY: &str = "GUNNARS_TEST_PROVIDER_KEY";
const ENV_MODEL: &str = "GUNNARS_TEST_PROVIDER_MODEL";

const KNOWN_PROVIDERS: &[&str] = &["gemini", "openrouter", "deepseek", "openai-compatible"];

fn nonempty(var: &str) -> Option<String> {
    std::env::var(var)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TestProviderOverride {
    pub provider: String,
    pub key: String,
    pub model: Option<String>,
}

/// The active override, or `None`.
///
/// Returns `None` — and logs, without ever including the key — when the override
/// is requested on a PRODUCTION root, or names an unknown provider, or carries no
/// credential.
pub fn active() -> Option<TestProviderOverride> {
    let provider = nonempty(ENV_PROVIDER)?;

    if !KNOWN_PROVIDERS.contains(&provider.as_str()) {
        eprintln!(
            "[TestProvider] {}={:?} is not a known provider (one of {:?}) — ignoring",
            ENV_PROVIDER, provider, KNOWN_PROVIDERS
        );
        return None;
    }

    if !crate::paths::is_isolated() {
        eprintln!(
            "[TestProvider] REFUSED: {} is set but this is the PRODUCTION data root. \
             The test-provider override is only honoured on an isolated root \
             (GUNNARS_DATA_DIR or GUNNARS_DB_PATH).",
            ENV_PROVIDER
        );
        return None;
    }

    let key = match nonempty(ENV_KEY) {
        Some(k) => k,
        None => {
            eprintln!(
                "[TestProvider] {}={:?} has no {} — override has no credential and is inactive",
                ENV_PROVIDER, provider, ENV_KEY
            );
            return None;
        }
    };

    Some(TestProviderOverride {
        provider,
        key,
        model: nonempty(ENV_MODEL),
    })
}

/// Should external side effects (Telegram polling, scheduled backups) be
/// suppressed? True exactly when the supported isolated test-provider mode is
/// active, so an isolated test instance cannot disturb the real world by default.
pub fn suppresses_external_side_effects() -> bool {
    active().is_some()
}

/// Non-secret status for the renderer's visible indicator.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TestProviderStatus {
    pub active: bool,
    pub provider: Option<String>,
    pub model: Option<String>,
    pub has_key: bool,
}

pub fn status() -> TestProviderStatus {
    match active() {
        Some(o) => TestProviderStatus {
            active: true,
            provider: Some(o.provider),
            model: o.model,
            has_key: !o.key.is_empty(),
        },
        None => TestProviderStatus {
            active: false,
            provider: None,
            model: None,
            has_key: false,
        },
    }
}

/// The renderer-side override contract: returns the credential ONLY when the
/// isolated test-provider mode is active. Never served on a production root.
/// This is deliberately separate from `data_root_status` so the banner payload
/// carries no secret.
#[tauri::command]
pub fn system_test_provider_config() -> Result<serde_json::Value, String> {
    match active() {
        Some(o) => Ok(serde_json::json!({
            "active": true,
            "provider": o.provider,
            "model": o.model,
            "apiKey": o.key,
        })),
        None => Ok(serde_json::json!({ "active": false })),
    }
}

/// Non-secret status command for the visible indicator.
#[tauri::command]
pub fn system_test_provider_status() -> Result<TestProviderStatus, String> {
    Ok(status())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    // Environment variables are process-global; serialise this module's tests.
    static ENV_LOCK: Mutex<()> = Mutex::new(());

    fn clear() {
        std::env::remove_var(ENV_PROVIDER);
        std::env::remove_var(ENV_KEY);
        std::env::remove_var(ENV_MODEL);
        std::env::remove_var(crate::paths::ENV_DATA_DIR);
        std::env::remove_var(crate::paths::ENV_DB_PATH);
    }

    #[test]
    fn inactive_without_env() {
        let _g = ENV_LOCK.lock().unwrap();
        clear();
        assert!(active().is_none());
        assert!(!suppresses_external_side_effects());
        clear();
    }

    #[test]
    fn refuses_on_the_production_root() {
        let _g = ENV_LOCK.lock().unwrap();
        clear();
        std::env::set_var(ENV_PROVIDER, "gemini");
        std::env::set_var(ENV_KEY, "AIza-secret");
        // No isolation env → production root → refused.
        assert!(active().is_none(), "must refuse on the production root");
        clear();
    }

    #[test]
    fn active_on_an_isolated_root_and_suppresses_side_effects() {
        let _g = ENV_LOCK.lock().unwrap();
        clear();
        std::env::set_var(crate::paths::ENV_DATA_DIR, "/tmp/gn-isolated-test");
        std::env::set_var(ENV_PROVIDER, "gemini");
        std::env::set_var(ENV_KEY, "AIza-secret");
        std::env::set_var(ENV_MODEL, "gemini-3.1-flash-lite");
        let o = active().expect("active on an isolated root");
        assert_eq!(o.provider, "gemini");
        assert_eq!(o.model.as_deref(), Some("gemini-3.1-flash-lite"));
        assert!(suppresses_external_side_effects());
        // The status never carries the key.
        let s = status();
        assert!(s.active && s.has_key);
        assert!(!serde_json::to_string(&s).unwrap().contains("AIza"));
        clear();
    }

    #[test]
    fn unknown_provider_is_ignored_even_when_isolated() {
        let _g = ENV_LOCK.lock().unwrap();
        clear();
        std::env::set_var(crate::paths::ENV_DATA_DIR, "/tmp/gn-isolated-test");
        std::env::set_var(ENV_PROVIDER, "not-a-provider");
        std::env::set_var(ENV_KEY, "x");
        assert!(active().is_none());
        clear();
    }

    #[test]
    fn a_missing_key_leaves_the_override_inactive() {
        let _g = ENV_LOCK.lock().unwrap();
        clear();
        std::env::set_var(crate::paths::ENV_DATA_DIR, "/tmp/gn-isolated-test");
        std::env::set_var(ENV_PROVIDER, "gemini");
        assert!(active().is_none());
        clear();
    }
}
