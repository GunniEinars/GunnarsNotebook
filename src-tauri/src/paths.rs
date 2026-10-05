//! One resolver for every mutable, app-owned path.
//!
//! `GUNNARS_DATA_DIR` (preferred) or `GUNNARS_DB_PATH` make an instance fully
//! self-contained: the SQLite database and its WAL/SHM, the WebView2 profile
//! (and therefore localStorage), the document library, photos, generated
//! documents, caches and backups all derive from ONE root. With neither set,
//! every path is byte-identical to the production default.
//!
//! Nothing that writes to disk should call `app_data_dir()` directly — it must
//! go through here, so a test launch cannot touch production state. This is
//! enforced by `pathsGuard.test.ts` (a source guard) and the unit tests below.

use std::path::{Path, PathBuf};

pub const ENV_DATA_DIR: &str = "GUNNARS_DATA_DIR";
pub const ENV_DB_PATH: &str = "GUNNARS_DB_PATH";

fn nonempty(var: &str) -> Option<String> {
    std::env::var(var)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

/// The data root every mutable path derives from.
///
/// Precedence: `GUNNARS_DATA_DIR` (explicit root) → the parent of
/// `GUNNARS_DB_PATH` (the pre-existing single-file isolation) → the real Tauri
/// app data directory (unchanged production behaviour when neither is set).
pub fn resolve_data_dir(tauri_app_data: &Path) -> PathBuf {
    if let Some(dir) = nonempty(ENV_DATA_DIR) {
        return PathBuf::from(dir);
    }
    if let Some(db) = nonempty(ENV_DB_PATH) {
        if let Some(parent) = Path::new(&db).parent() {
            if !parent.as_os_str().is_empty() {
                return parent.to_path_buf();
            }
        }
    }
    tauri_app_data.to_path_buf()
}

/// The SQLite file path. `GUNNARS_DB_PATH` still wins for a single-file override.
pub fn resolve_db_path(tauri_app_data: &Path) -> PathBuf {
    if let Some(db) = nonempty(ENV_DB_PATH) {
        return PathBuf::from(db);
    }
    resolve_data_dir(tauri_app_data)
        .join("database")
        .join("gunnars.db")
}

/// Is this instance running against an alternate root? Used for the visible
/// ISOLATED / TEST DATA indicator, so an operator can never mistake a test
/// instance for production.
pub fn is_isolated() -> bool {
    nonempty(ENV_DATA_DIR).is_some() || nonempty(ENV_DB_PATH).is_some()
}

/// A short, visible label for an isolated instance (`""` when production).
pub fn isolation_label() -> &'static str {
    if nonempty(ENV_DATA_DIR).is_some() {
        "ISOLATED — GUNNARS_DATA_DIR"
    } else if nonempty(ENV_DB_PATH).is_some() {
        "ISOLATED — GUNNARS_DB_PATH"
    } else {
        ""
    }
}

/// The WebView2 user-data folder. Setting `WEBVIEW2_USER_DATA_FOLDER` before the
/// webview is created redirects the profile — and therefore localStorage — to
/// the isolated root, so a test launch cannot read or write production state.
pub fn webview_data_dir(tauri_app_data: &Path) -> PathBuf {
    resolve_data_dir(tauri_app_data).join("webview2")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    // Environment variables are process-global; serialise every test in this
    // module so one test's override cannot leak into another.
    static ENV_LOCK: Mutex<()> = Mutex::new(());

    fn clear() {
        std::env::remove_var(ENV_DATA_DIR);
        std::env::remove_var(ENV_DB_PATH);
    }

    #[test]
    fn production_default_is_the_tauri_dir() {
        let _g = ENV_LOCK.lock().unwrap();
        clear();
        let base = PathBuf::from("/real/appdata");
        assert_eq!(resolve_data_dir(&base), base);
        assert_eq!(resolve_db_path(&base), base.join("database").join("gunnars.db"));
        assert!(!is_isolated());
        assert_eq!(isolation_label(), "");
        clear();
    }

    #[test]
    fn data_dir_overrides_everything() {
        let _g = ENV_LOCK.lock().unwrap();
        clear();
        let base = PathBuf::from("/real/appdata");
        std::env::set_var(ENV_DATA_DIR, "/tmp/gn-isolated");
        assert_eq!(resolve_data_dir(&base), PathBuf::from("/tmp/gn-isolated"));
        assert_eq!(
            resolve_db_path(&base),
            PathBuf::from("/tmp/gn-isolated").join("database").join("gunnars.db")
        );
        assert!(is_isolated());
        assert_eq!(isolation_label(), "ISOLATED — GUNNARS_DATA_DIR");
        clear();
    }

    #[test]
    fn db_path_parent_is_the_root_when_data_dir_is_absent() {
        let _g = ENV_LOCK.lock().unwrap();
        clear();
        let base = PathBuf::from("/real/appdata");
        std::env::set_var(ENV_DB_PATH, "/tmp/gn-db/gunnars.db");
        assert_eq!(resolve_data_dir(&base), PathBuf::from("/tmp/gn-db"));
        assert_eq!(resolve_db_path(&base), PathBuf::from("/tmp/gn-db/gunnars.db"));
        assert!(is_isolated());
        clear();
    }

    #[test]
    fn blank_values_are_ignored() {
        let _g = ENV_LOCK.lock().unwrap();
        clear();
        let base = PathBuf::from("/real/appdata");
        std::env::set_var(ENV_DATA_DIR, "   ");
        std::env::set_var(ENV_DB_PATH, "");
        assert_eq!(resolve_data_dir(&base), base);
        assert!(!is_isolated());
        clear();
    }
}
