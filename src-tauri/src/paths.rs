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
/// Precedence:
///   1. a fully validated ACCEPTANCE root (the ONE authoritative decision) — it
///      is absolute, and the environment is NEVER consulted while it is active,
///      so a post-preflight `GUNNARS_DATA_DIR` / `GUNNARS_DB_PATH` change cannot
///      redirect any secondary writer to production;
///   2. `GUNNARS_DATA_DIR` (explicit root);
///   3. the parent of `GUNNARS_DB_PATH` (the pre-existing single-file isolation);
///   4. the real Tauri app data directory (unchanged production behaviour when
///      none of the above is set).
pub fn resolve_data_dir(tauri_app_data: &Path) -> PathBuf {
    resolve_data_dir_with(
        crate::acceptance::acceptance_startup_active(),
        crate::acceptance::validated_acceptance_root().as_deref(),
        tauri_app_data,
    )
}

/// The precedence decision, with the acceptance authority INJECTED so it is
/// deterministic and unit-testable without touching the process-global
/// [`crate::acceptance::ValidatedStartup`]. The public wrapper derives both
/// injected values from the SAME decision, so they cannot disagree:
/// `acceptance_startup_active()` is true exactly when the decision is a fully
/// validated `Acceptance{root}` (see `crate::acceptance`).
///
/// Fail-closed: an INCONSISTENT acceptance state (`acceptance_active` true with
/// no root) must never fall through to the environment or production APPDATA —
/// that fallback is precisely the redirect this resolver exists to prevent — so
/// it refuses outright. That state is unreachable by construction and is pinned
/// by `acceptance_active_without_a_root_fails_closed`.
fn resolve_data_dir_with(
    acceptance_active: bool,
    acceptance_root: Option<&Path>,
    tauri_app_data: &Path,
) -> PathBuf {
    if acceptance_active {
        return match acceptance_root {
            Some(root) => root.to_path_buf(),
            None => panic!(
                "resolve_data_dir: acceptance startup is active but no validated root \
                 is available — refusing to fall back to an environment or production \
                 root (fail closed)."
            ),
        };
    }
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

/// The SQLite file path. `GUNNARS_DB_PATH` still wins for a single-file override —
/// EXCEPT in a fully validated acceptance run, where the environment can no
/// longer redirect the database: the path is derived from the immutable validated
/// root (byte-identical to `acceptance::acceptance_db_path`).
pub fn resolve_db_path(tauri_app_data: &Path) -> PathBuf {
    resolve_db_path_with(
        crate::acceptance::acceptance_startup_active(),
        crate::acceptance::validated_acceptance_root().as_deref(),
        tauri_app_data,
    )
}

fn resolve_db_path_with(
    acceptance_active: bool,
    acceptance_root: Option<&Path>,
    tauri_app_data: &Path,
) -> PathBuf {
    if acceptance_active {
        // Acceptance: derive from the validated root; the environment cannot
        // redirect the database (preflight already refuses a co-present
        // GUNNARS_DB_PATH, and this makes the resolver itself authoritative too).
        return resolve_data_dir_with(true, acceptance_root, tauri_app_data)
            .join("database")
            .join("gunnars.db");
    }
    if let Some(db) = nonempty(ENV_DB_PATH) {
        return PathBuf::from(db);
    }
    resolve_data_dir_with(false, None, tauri_app_data)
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

    // ── ACCEPTANCE authority: immutable-root precedence (N3B-2A-R1) ─────────

    /// The validated acceptance root must win outright and the environment must
    /// be irrelevant: a post-preflight `GUNNARS_DATA_DIR` / `GUNNARS_DB_PATH`
    /// change (here pointed at PRODUCTION) cannot redirect any secondary writer.
    #[test]
    fn acceptance_root_ignores_a_malicious_environment_override() {
        let _g = ENV_LOCK.lock().unwrap();
        clear();
        let production_base = PathBuf::from(r"C:\Users\victim\AppData\Roaming\com.gunnar.notebook");
        // An attacker (or a late environment change) points the overrides at the
        // real production roots.
        std::env::set_var(
            ENV_DATA_DIR,
            r"C:\Users\victim\AppData\Roaming\com.gunnar.notebook",
        );
        std::env::set_var(
            ENV_DB_PATH,
            r"C:\Users\victim\AppData\Roaming\gunnars-notebook\gunnars.db",
        );
        let root = PathBuf::from(r"C:\Temp\gn-accept-1a2b3c");

        let got = resolve_data_dir_with(true, Some(&root), &production_base);
        assert_eq!(got, root, "the validated acceptance root must win outright");
        let shown = got.to_string_lossy().to_lowercase();
        assert!(
            !shown.contains("appdata") && !shown.contains("gunnars-notebook"),
            "an acceptance resolution must never fall back to production: {shown}"
        );

        // The database path is pinned to the root too — the env override is ignored.
        let db = resolve_db_path_with(true, Some(&root), &production_base);
        assert_eq!(db, root.join("database").join("gunnars.db"));
        let db_shown = db.to_string_lossy().to_lowercase();
        assert!(
            !db_shown.contains("appdata"),
            "the acceptance database path must never fall back to production: {db_shown}"
        );
        clear();
    }

    /// The acceptance root takes precedence over an ORDINARY isolated root as
    /// well (the ordinary `GUNNARS_DATA_DIR` value is not production, but it must
    /// still not override the validated acceptance root).
    #[test]
    fn acceptance_root_is_preferred_over_the_ordinary_isolated_root() {
        let _g = ENV_LOCK.lock().unwrap();
        clear();
        let base = PathBuf::from("/real/appdata");
        std::env::set_var(ENV_DATA_DIR, "/tmp/ordinary-isolated");
        let root = PathBuf::from(r"D:\acc\root");
        assert_eq!(resolve_data_dir_with(true, Some(&root), &base), root);
        assert_eq!(
            resolve_db_path_with(true, Some(&root), &base),
            root.join("database").join("gunnars.db")
        );
        clear();
    }

    /// NORMAL parity: with no acceptance decision the existing behaviour is
    /// unchanged — production default, and the ordinary isolated override still
    /// applies.
    #[test]
    fn ordinary_path_is_unchanged_when_no_acceptance_root_exists() {
        let _g = ENV_LOCK.lock().unwrap();
        clear();
        let base = PathBuf::from("/real/appdata");
        assert_eq!(resolve_data_dir_with(false, None, &base), base);
        assert_eq!(
            resolve_db_path_with(false, None, &base),
            base.join("database").join("gunnars.db")
        );
        std::env::set_var(ENV_DATA_DIR, "/tmp/ordinary-isolated");
        assert_eq!(
            resolve_data_dir_with(false, None, &base),
            PathBuf::from("/tmp/ordinary-isolated")
        );
        clear();
    }

    /// Fail-closed: an inconsistent acceptance state (active with no root) must
    /// refuse, never fall through to the environment or production APPDATA.
    /// Deliberately takes no `ENV_LOCK` and sets no environment variable — the
    /// refusal happens before the environment is ever consulted, so this test
    /// cannot poison the lock used by the environment-mutating tests.
    #[test]
    #[should_panic(expected = "fail closed")]
    fn acceptance_active_without_a_root_fails_closed() {
        let _ = resolve_data_dir_with(true, None, Path::new(r"C:\prod\base"));
    }

    /// Source guard: the public resolver must consult the ONE authoritative
    /// acceptance decision, and the acceptance module must NOT call back into the
    /// path resolver (no `paths.rs` ⇄ acceptance dependency cycle).
    #[test]
    fn resolver_consults_the_authoritative_decision_without_a_cycle() {
        let src = include_str!("paths.rs");
        let prod = src.split("#[cfg(test)]").next().unwrap_or("");
        let start = prod
            .find("pub fn resolve_data_dir")
            .expect("resolve_data_dir must exist");
        let with = prod
            .find("fn resolve_data_dir_with")
            .expect("the injected precedence helper must exist");
        let body = &prod[start..with];
        assert!(
            body.contains("acceptance_startup_active()"),
            "the resolver must gate on the authoritative acceptance decision"
        );
        assert!(
            body.contains("validated_acceptance_root()"),
            "the resolver must take the root from the validated acceptance decision"
        );
        // No cycle: the acceptance production module must not depend on paths.
        let acc = include_str!("acceptance.rs");
        let acc_prod = acc.split("#[cfg(test)]").next().unwrap_or("");
        for forbidden in [
            "crate::paths",
            "paths::resolve_data_dir(",
            "paths::resolve_db_path(",
        ] {
            assert!(
                !acc_prod.contains(forbidden),
                "acceptance production code must not depend on the path resolver \
                 ({forbidden}) — that would be a paths ⇄ acceptance cycle"
            );
        }
    }
}
