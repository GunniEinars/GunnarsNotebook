//! Development-only acceptance capability — FOUNDATION ONLY
//! (Checkpoint 2b-3B0-N1).
//!
//! # Why this module exists
//!
//! The acceptance infrastructure is a future native harness that drives the real
//! application inside a fully isolated runtime. This checkpoint (N1) establishes
//! ONLY the safe foundation:
//!
//!   * a Cargo feature (`acceptance`), non-default and dependency-free;
//!   * a strong build-profile release exclusion (`build.rs` + a secondary
//!     `compile_error!`);
//!   * an explicit operator opt-in (`GNN_ACCEPTANCE_MODE=1`);
//!   * restrictive isolated-data-root validation (must be a fresh, empty
//!     directory strictly inside the system TEMP root);
//!   * a fail-closed pre-start guard.
//!
//! The Rust subsystem suppression, the renderer suppression, the
//! `acceptance_mode_status` IPC command, the synthetic ResultPanel fixture, the
//! acceptance launch script and native GUI execution are deliberately NOT
//! implemented here — they are N2/N3.
//!
//! # The invariant this module enforces
//!
//! When the acceptance marker is present, NO normal startup side effect may run
//! before this module decides whether the process must refuse to start. The
//! guard is therefore the FIRST statement of `main()` — before the first log
//! write (which would create directories under the resolved data root), before
//! the WebView2 profile configuration, before the Tauri builder, before
//! single-instance registration and before `.setup()`.
//!
//! # The feature/marker matrix (strict, fail-closed)
//!
//! | `acceptance` feature | `GNN_ACCEPTANCE_MODE` | Outcome                                  |
//! |----------------------|-----------------------|------------------------------------------|
//! | off                  | unset                 | normal startup (unchanged)               |
//! | off                  | set (any value)       | refuse before startup                    |
//! | on                   | unset                 | refuse before startup                    |
//! | on                   | `1`                   | validate root, then refuse `N1_INCOMPLETE`|
//! | on                   | any other value       | refuse before startup                    |
//!
//! `N1_INCOMPLETE` is intentional: a valid isolated root is still not permission
//! to start an incompletely isolated application. Until N2/N3 exist, no
//! acceptance executable may proceed to normal application startup.
//!
//! # Why the module is compiled in every build
//!
//! The marker refusal (`off` + marker present) must work in an ordinary
//! production build, so the module cannot be feature-gated away. The
//! development-only property is enforced instead by: the non-default feature,
//! the build-time release guard, the `compile_error!`, and the matrix above.
//! On the normal path (`off` + unset) the module reads three environment
//! variables, resolves no paths and performs no I/O.

use std::path::{Component, Path, PathBuf, Prefix};

/// Marker enabling the acceptance capability. Exactly `1` is accepted.
pub const ENV_ACCEPTANCE_MODE: &str = "GNN_ACCEPTANCE_MODE";
/// The one required isolated data root.
pub const ENV_DATA_DIR: &str = "GUNNARS_DATA_DIR";
/// Refused when set in acceptance mode (N1 adopts a single-root policy).
pub const ENV_DB_PATH: &str = "GUNNARS_DB_PATH";
/// The only accepted marker value.
pub const ACCEPTANCE_MARKER_VALUE: &str = "1";
/// The explicit N1 safety stop.
pub const N1_INCOMPLETE: &str = "N1_INCOMPLETE";
/// Compile-time name of the Cargo feature.
pub const CARGO_FEATURE_ACCEPTANCE: &str = "acceptance";

/// Exit code used for every pre-start refusal (sysexits EX_CONFIG).
const REFUSE_EXIT_CODE: i32 = 78;

/// Production application identifiers — mirror `tauri.conf.json`
/// (`identifier`) and `get_app_identifier()` in `main.rs`. A drift guard in the
/// tests pins both sources.
const PROD_IDENTIFIERS: &[&str] = &["com.gunnar.notebook", "com.gunnar.notebook-dev"];

// Secondary release defence. The PRIMARY guard is build-time (`build.rs`,
// PROFILE-based) because `debug_assertions` can be enabled in a customized
// release profile. This one catches the standard release profile, where debug
// assertions are off.
#[cfg(all(feature = "acceptance", not(debug_assertions)))]
compile_error!(
    "checkpoint 2b-3B0-N1: the `acceptance` Cargo feature is development-only \
     and must never be compiled in a release profile. Rebuild without \
     `--features acceptance`."
);

/// The result of the PURE preflight evaluation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PreflightOutcome {
    /// Ordinary application startup. Nothing acceptance-related is configured.
    NormalStartup,
    /// The launch must be refused before any normal startup side effect.
    Refuse { reason: String },
    /// Acceptance prerequisites are satisfied (feature on, marker `1`, isolated
    /// root valid). During N1 this still becomes a refusal.
    AcceptancePreflightValid { root: PathBuf },
}

/// What the process must actually do.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StartupAction {
    Proceed,
    Exit { code: i32, reason: String },
}

/// The pure feature/marker decision, taken before any path work.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ModeDecision {
    Normal,
    Refuse(String),
    ValidateRoot,
}

/// The result of isolated-root validation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RootValidation {
    Valid(PathBuf),
    Invalid(String),
}

/// Inputs to the pure preflight. Gathered once from the process environment and
/// the filesystem; injected here so the evaluation itself is deterministic and
/// unit-testable without mutating the process environment.
#[derive(Debug, Clone)]
pub struct PreflightFacts {
    /// `cfg!(feature = "acceptance")`.
    pub feature_enabled: bool,
    /// `GNN_ACCEPTANCE_MODE`, present if the variable is set at all (even empty).
    pub marker: Option<String>,
    /// `GUNNARS_DATA_DIR` raw value.
    pub data_dir: Option<String>,
    /// `GUNNARS_DB_PATH` raw value.
    pub db_path: Option<String>,
    /// Canonical system TEMP root, resolved only when the acceptance path is
    /// active.
    pub temp_root: Option<PathBuf>,
    /// Canonical production application-data roots.
    pub production_roots: Vec<PathBuf>,
    /// Set when TEMP or the production roots could not be identified. Any
    /// failure here refuses acceptance startup (fail closed).
    pub env_error: Option<String>,
}

/// Inputs to the pure root validator. All path inputs must be canonical
/// (component-consistent) so comparisons are done by whole path components,
/// never by raw string prefixes.
pub struct RootValidationInput<'a> {
    pub raw_data_dir: Option<&'a str>,
    pub raw_db_path: Option<&'a str>,
    pub temp_root: &'a Path,
    pub production_roots: &'a [PathBuf],
}

// ---------------------------------------------------------------------------
// Pure decisions
// ---------------------------------------------------------------------------

/// The feature/marker matrix. This is the earliest decision and never touches
/// the filesystem.
pub fn decide_mode(feature_enabled: bool, marker: Option<&str>) -> ModeDecision {
    match (feature_enabled, marker) {
        // Ordinary production/dev startup — unchanged.
        (false, None) => ModeDecision::Normal,
        // A launcher built without the feature must not silently start the
        // ordinary application.
        (false, Some(_)) => ModeDecision::Refuse(format!(
            "{} is set but this executable was built WITHOUT the `{}` Cargo \
             feature — refusing to start the ordinary application. Rebuild with \
             `--features {}` or unset the marker.",
            ENV_ACCEPTANCE_MODE, CARGO_FEATURE_ACCEPTANCE, CARGO_FEATURE_ACCEPTANCE
        )),
        // A special acceptance executable must not silently run ordinary
        // development initialization.
        (true, None) => ModeDecision::Refuse(format!(
            "this executable was built WITH the `{}` Cargo feature but \
             {}={} is not set — refusing to start ordinary development \
             initialization.",
            CARGO_FEATURE_ACCEPTANCE, ENV_ACCEPTANCE_MODE, ACCEPTANCE_MARKER_VALUE
        )),
        (true, Some(ACCEPTANCE_MARKER_VALUE)) => ModeDecision::ValidateRoot,
        // Present but not exactly `1`.
        (true, Some(other)) => ModeDecision::Refuse(format!(
            "{} must be exactly `{}` (got {:?}) — refusing to start.",
            ENV_ACCEPTANCE_MODE, ACCEPTANCE_MARKER_VALUE, other
        )),
    }
}

/// Evaluate the pure preflight. Does not launch services, kill processes, open
/// databases, invoke models, contact providers, read credentials or write
/// anything.
pub fn preflight(facts: &PreflightFacts) -> PreflightOutcome {
    match decide_mode(facts.feature_enabled, facts.marker.as_deref()) {
        ModeDecision::Normal => PreflightOutcome::NormalStartup,
        ModeDecision::Refuse(reason) => PreflightOutcome::Refuse { reason },
        ModeDecision::ValidateRoot => {
            // The isolated root must be validated against canonical TEMP and
            // production roots. If those could not be identified we fail closed.
            if let Some(err) = &facts.env_error {
                return PreflightOutcome::Refuse { reason: err.clone() };
            }
            let temp_root = match &facts.temp_root {
                Some(t) => t,
                None => {
                    return PreflightOutcome::Refuse {
                        reason: "system TEMP root could not be resolved — refusing \
                                 acceptance startup (fail closed)."
                            .to_string(),
                    }
                }
            };
            let input = RootValidationInput {
                raw_data_dir: facts.data_dir.as_deref(),
                raw_db_path: facts.db_path.as_deref(),
                temp_root,
                production_roots: &facts.production_roots,
            };
            match validate_isolated_root(&input) {
                RootValidation::Valid(root) => {
                    PreflightOutcome::AcceptancePreflightValid { root }
                }
                RootValidation::Invalid(reason) => PreflightOutcome::Refuse { reason },
            }
        }
    }
}

/// Map a preflight outcome to the process action. During N1 a valid preflight
/// STILL stops with `N1_INCOMPLETE`.
pub fn startup_action(outcome: &PreflightOutcome) -> StartupAction {
    match outcome {
        PreflightOutcome::NormalStartup => StartupAction::Proceed,
        PreflightOutcome::Refuse { reason } => StartupAction::Exit {
            code: REFUSE_EXIT_CODE,
            reason: reason.clone(),
        },
        PreflightOutcome::AcceptancePreflightValid { root } => StartupAction::Exit {
            code: REFUSE_EXIT_CODE,
            reason: format!(
                "{} — isolated root accepted ({:?}) but the acceptance runtime is \
                 not yet implemented. Refusing, before any normal startup side \
                 effect, to start the ordinary application. This is a deliberate \
                 N1 safety boundary; it will be lifted only by N2/N3.",
                N1_INCOMPLETE, root
            ),
        },
    }
}

// ---------------------------------------------------------------------------
// Root validation
// ---------------------------------------------------------------------------

/// Validate the isolated data root. Fail-closed: every ambiguity is a refusal.
///
/// Contract enforced here:
///   * the root is driven by `GUNNARS_DATA_DIR` and nothing else;
///   * `GUNNARS_DB_PATH` must not be set (N1 refuses the two-root shape);
///   * the path must be an absolute local drive path (no relative path, no
///     UNC/verbatim/device prefix, no `.`/`..` components);
///   * the leaf must already exist, be a directory, and be EMPTY (a fresh
///     directory created expressly for this run);
///   * the canonical leaf (symlinks/junctions/reparse points fully resolved)
///     must be a STRICT descendant of the canonical system TEMP root — TEMP
///     itself is rejected;
///   * the canonical leaf must not equal, contain, or be contained by any
///     production application-data root;
///   * all comparisons are component-wise on canonical paths.
///
/// The TEMP-descendant rule is the primary containment guarantee. It excludes,
/// by construction, the production roots, the repository, the installed
/// application directory, the Windows system directories, Downloads, Documents,
/// the Desktop and any pre-existing user project location, because none of those
/// live under the user TEMP root. The explicit production-root checks below add
/// defence in depth against a fabricated or unusual layout.
pub fn validate_isolated_root(input: &RootValidationInput) -> RootValidation {
    // 1. Single-root policy: GUNNARS_DB_PATH must not be co-present.
    if let Some(db) = input.raw_db_path {
        if !db.trim().is_empty() {
            return invalid(format!(
                "{} must not be set in acceptance mode — N1 refuses the two-root \
                 (data-dir + db-path) configuration and requires exactly one \
                 isolated root via {}.",
                ENV_DB_PATH, ENV_DATA_DIR
            ));
        }
    }

    // 2. GUNNARS_DATA_DIR is required.
    let raw = match input.raw_data_dir {
        Some(v) if !v.trim().is_empty() => v,
        _ => {
            return invalid(format!(
                "{} is not set — acceptance requires an explicit isolated root.",
                ENV_DATA_DIR
            ))
        }
    };

    let proposed = Path::new(raw);

    // 3. Absolute local-drive path only; reject relative, UNC, verbatim,
    //    device and traversal forms.
    if !proposed.is_absolute() {
        return invalid(format!(
            "acceptance root must be an absolute path, got {:?}.",
            raw
        ));
    }
    if let Err(reason) = classify_input_path(proposed) {
        return invalid(format!("{reason} got {:?}.", raw));
    }

    // 4. The leaf must already exist and canonicalize (resolving symlinks,
    //    junctions and other reparse points). A non-existent destination is
    //    refused: N1 requires an existing, explicitly created leaf so the
    //    resolved identity is known, never guessed.
    let canonical = match std::fs::canonicalize(proposed) {
        Ok(p) => p,
        Err(e) => {
            return invalid(format!(
                "acceptance root does not exist or cannot be resolved \
                 (acceptance requires an existing, empty directory created \
                 expressly for this run): {:?} ({e}).",
                raw
            ))
        }
    };

    // 5. Defensive: the resolved identity must still be a local drive path.
    if !path_is_local_disk(&canonical) {
        return invalid(format!(
            "acceptance root resolves to a non-local path: {:?}.",
            canonical
        ));
    }

    // 6. Must be a directory.
    if !canonical.is_dir() {
        return invalid(format!(
            "acceptance root must be a directory: {:?}.",
            canonical
        ));
    }

    // 7. Must be a STRICT descendant of the canonical TEMP root.
    let temp = input.temp_root;
    if canonical == temp {
        return invalid(format!(
            "acceptance root must not be the system TEMP root itself: {:?}.",
            temp
        ));
    }
    if !canonical.starts_with(temp) {
        return invalid(format!(
            "acceptance root must be a subdirectory of the system TEMP root \
             ({:?}), got {:?}.",
            temp, canonical
        ));
    }

    // 8. Production-root overlaps (equality, descendant, or ancestor).
    for prod in input.production_roots {
        if &canonical == prod {
            return invalid(format!(
                "acceptance root must not be a production application-data root \
                 ({:?}).",
                prod
            ));
        }
        if canonical.starts_with(prod) {
            return invalid(format!(
                "acceptance root must not be nested inside a production \
                 application-data root ({:?}).",
                prod
            ));
        }
        if prod.starts_with(&canonical) {
            return invalid(format!(
                "acceptance root must not contain a production application-data \
                 root ({:?}).",
                prod
            ));
        }
    }

    // 9. The leaf must be empty (freshly created for this run).
    match std::fs::read_dir(&canonical) {
        Ok(mut entries) => {
            if entries.next().is_some() {
                return invalid(format!(
                    "acceptance root must be empty (freshly created for this run): \
                     {:?}.",
                    canonical
                ));
            }
        }
        Err(e) => {
            return invalid(format!(
                "acceptance root could not be read: {:?} ({e}).",
                canonical
            ))
        }
    }

    RootValidation::Valid(canonical)
}

/// Reject non-local and traversal forms in the raw input path.
fn classify_input_path(proposed: &Path) -> Result<(), String> {
    let mut saw_prefix = false;
    for comp in proposed.components() {
        match comp {
            Component::Prefix(pref) => {
                saw_prefix = true;
                // Only a plain local drive (`C:\`) is accepted. UNC, verbatim
                // (`\\?\`) and device namespace prefixes are refused.
                if !matches!(pref.kind(), Prefix::Disk(_)) {
                    return Err(
                        "acceptance root must be a local drive path (UNC, verbatim \
                         and device-namespace paths are not allowed);"
                            .to_string(),
                    );
                }
            }
            Component::ParentDir => {
                return Err(
                    "acceptance root must not contain `..` traversal components;".to_string(),
                );
            }
            Component::CurDir => {
                return Err("acceptance root must not contain `.` components;".to_string());
            }
            Component::RootDir | Component::Normal(_) => {}
        }
    }
    if !saw_prefix {
        return Err("acceptance root must be an absolute local drive path;".to_string());
    }
    Ok(())
}

/// A canonical Windows path is local when its prefix is a disk path — either
/// `Disk` (as supplied) or `VerbatimDisk` (what `canonicalize` returns). UNC and
/// other namespaces are not local.
fn path_is_local_disk(p: &Path) -> bool {
    match p.components().next() {
        Some(Component::Prefix(pref)) => {
            matches!(pref.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_))
        }
        _ => false,
    }
}

fn invalid(reason: impl Into<String>) -> RootValidation {
    RootValidation::Invalid(reason.into())
}

// ---------------------------------------------------------------------------
// Process-environment gathering + startup enforcement
// ---------------------------------------------------------------------------

impl PreflightFacts {
    /// Gather facts from the process environment. Filesystem roots are resolved
    /// only when the acceptance path is actually active, so the ordinary startup
    /// path performs no canonicalization.
    pub fn from_process() -> PreflightFacts {
        // `cfg!(feature = ..)` requires a literal; it must stay in step with
        // `CARGO_FEATURE_ACCEPTANCE` (asserted by a drift test).
        let feature_enabled = cfg!(feature = "acceptance");
        let marker = std::env::var(ENV_ACCEPTANCE_MODE).ok();
        let data_dir = std::env::var(ENV_DATA_DIR).ok();
        let db_path = std::env::var(ENV_DB_PATH).ok();

        let need_roots =
            matches!(decide_mode(feature_enabled, marker.as_deref()), ModeDecision::ValidateRoot);

        let (temp_root, production_roots, env_error) = if need_roots {
            resolve_roots()
        } else {
            (None, Vec::new(), None)
        };

        PreflightFacts {
            feature_enabled,
            marker,
            data_dir,
            db_path,
            temp_root,
            production_roots,
            env_error,
        }
    }
}

/// Resolve the canonical TEMP root and the canonical production application-data
/// roots. Returns an `env_error` (which refuses acceptance startup) when either
/// cannot be identified, so the guard fails closed.
fn resolve_roots() -> (Option<PathBuf>, Vec<PathBuf>, Option<String>) {
    // --- TEMP root ---
    let temp_raw = std::env::var("TEMP")
        .ok()
        .or_else(|| std::env::var("TMP").ok())
        .filter(|v| !v.trim().is_empty());
    let temp_root = match temp_raw {
        Some(t) => match std::fs::canonicalize(&t) {
            Ok(c) if c.is_dir() => Some(c),
            Ok(_) => {
                return (None, Vec::new(), Some(
                    "system TEMP root is not a directory — refusing acceptance \
                     startup (fail closed)."
                        .to_string(),
                ))
            }
            Err(e) => {
                return (None, Vec::new(), Some(format!(
                    "system TEMP root could not be resolved ({e}) — refusing \
                     acceptance startup (fail closed)."
                )))
            }
        },
        None => {
            return (None, Vec::new(), Some(
                "system TEMP/TMP environment variable is not set — refusing \
                 acceptance startup (fail closed)."
                    .to_string(),
            ))
        }
    };

    // --- production roots ---
    // Actual production root: %APPDATA%\{identifier} (see main.rs). The
    // %LOCALAPPDATA% variants are included defensively. A missing %APPDATA% is a
    // refusal: production root identity cannot be established.
    let appdata = std::env::var("APPDATA").ok().filter(|v| !v.trim().is_empty());
    if appdata.is_none() {
        return (temp_root, Vec::new(), Some(
            "%APPDATA% is not set — production application roots cannot be \
             identified; refusing acceptance startup (fail closed)."
                .to_string(),
        ));
    }

    let mut production_roots = Vec::new();
    for base_env in ["APPDATA", "LOCALAPPDATA"] {
        if let Ok(base) = std::env::var(base_env) {
            if base.trim().is_empty() {
                continue;
            }
            if let Ok(base_canonical) = std::fs::canonicalize(&base) {
                for id in PROD_IDENTIFIERS {
                    production_roots.push(base_canonical.join(id));
                }
            }
        }
    }

    (temp_root, production_roots, None)
}

/// The pre-start guard. MUST be the first statement of `main()`. On any refusal
/// it writes a diagnostic to stderr and exits WITHOUT touching a log file, the
/// database, the WebView2 profile or any Tauri subsystem.
pub fn enforce_prestart_guard() {
    let facts = PreflightFacts::from_process();
    match startup_action(&preflight(&facts)) {
        StartupAction::Proceed => {}
        StartupAction::Exit { code, reason } => {
            // Deliberately NOT `log_msg`: that writes under the resolved data
            // root, which is exactly the side effect this guard exists to
            // prevent. stderr only.
            eprintln!(
                "[Acceptance] REFUSED (exit {}): {}",
                code,
                reason
            );
            std::process::exit(code);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // These tests never mutate the process environment: every input is injected
    // through `PreflightFacts` / `RootValidationInput`, so there is no race with
    // the environment-mutating tests in `paths.rs` / `test_provider.rs`.

    fn canonical_temp() -> PathBuf {
        std::fs::canonicalize(std::env::temp_dir()).expect("canonicalize TEMP")
    }

    /// A fresh, empty, uniquely named directory under the real TEMP root.
    fn unique_temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "gn-accept-{}-{}",
            tag,
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).expect("create test dir");
        dir
    }

    /// Canonical form of an existing test directory (matches what `resolve_roots`
    /// produces in production).
    fn canonical_of(p: &Path) -> PathBuf {
        std::fs::canonicalize(p).expect("canonicalize test dir")
    }

    fn facts_for_root(root: &str, temp: PathBuf, prod: Vec<PathBuf>) -> PreflightFacts {
        PreflightFacts {
            feature_enabled: true,
            marker: Some(ACCEPTANCE_MARKER_VALUE.to_string()),
            data_dir: Some(root.to_string()),
            db_path: None,
            temp_root: Some(temp),
            production_roots: prod,
            env_error: None,
        }
    }

    fn assert_invalid(facts: &PreflightFacts, needle: &str) {
        match preflight(facts) {
            PreflightOutcome::Refuse { reason } => {
                assert!(
                    reason.to_lowercase().contains(&needle.to_lowercase()),
                    "refusal reason {:?} did not contain {:?}",
                    reason,
                    needle
                );
            }
            other => panic!("expected refusal containing {needle:?}, got {other:?}"),
        }
    }

    // -- 1. Feature/marker matrix ------------------------------------------

    #[test]
    fn matrix_no_feature_no_marker_is_normal() {
        assert_eq!(decide_mode(false, None), ModeDecision::Normal);
    }

    #[test]
    fn matrix_no_feature_with_marker_refuses() {
        match decide_mode(false, Some("1")) {
            ModeDecision::Refuse(r) => assert!(r.contains("WITHOUT")),
            other => panic!("expected refuse, got {other:?}"),
        }
    }

    #[test]
    fn matrix_feature_no_marker_refuses() {
        match decide_mode(true, None) {
            ModeDecision::Refuse(r) => assert!(r.contains("not set")),
            other => panic!("expected refuse, got {other:?}"),
        }
    }

    #[test]
    fn matrix_feature_valid_marker_validates_root() {
        assert_eq!(decide_mode(true, Some("1")), ModeDecision::ValidateRoot);
    }

    #[test]
    fn matrix_feature_malformed_marker_refuses() {
        for bad in ["0", "true", " 1", "1 ", "yes", ""] {
            match decide_mode(true, Some(bad)) {
                ModeDecision::Refuse(r) => assert!(r.contains("exactly")),
                other => panic!("marker {bad:?} should refuse, got {other:?}"),
            }
        }
    }

    // -- 2. Exact marker requirement ---------------------------------------

    #[test]
    fn exact_marker_required() {
        assert_eq!(decide_mode(true, Some("1")), ModeDecision::ValidateRoot);
        for bad in ["01", "+1", "1.0", "ONE", "true"] {
            assert!(
                matches!(decide_mode(true, Some(bad)), ModeDecision::Refuse(_)),
                "marker {bad:?} must be refused"
            );
        }
    }

    // -- 3. Missing isolated root ------------------------------------------

    #[test]
    fn missing_isolated_root_is_refused() {
        let facts = facts_for_root("", canonical_temp(), vec![]);
        assert_invalid(&facts, "GUNNARS_DATA_DIR is not set");
    }

    // -- 4. Root equal to a production root --------------------------------

    #[test]
    fn root_equal_to_production_root_is_refused() {
        let prod = unique_temp_dir("prod-eq");
        let facts = facts_for_root(
            &prod.to_string_lossy(),
            canonical_temp(),
            vec![canonical_of(&prod)],
        );
        assert_invalid(&facts, "production application-data root");
        let _ = std::fs::remove_dir_all(&prod);
    }

    // -- 5. Root nested inside a production root ---------------------------

    #[test]
    fn root_nested_inside_production_root_is_refused() {
        let prod = unique_temp_dir("prod-nest");
        let nested = prod.join("child");
        std::fs::create_dir_all(&nested).unwrap();
        let facts = facts_for_root(
            &nested.to_string_lossy(),
            canonical_temp(),
            vec![canonical_of(&prod)],
        );
        assert_invalid(&facts, "nested inside a production");
        let _ = std::fs::remove_dir_all(&prod);
    }

    // -- 6. Root containing a production root ------------------------------

    #[test]
    fn root_containing_production_root_is_refused() {
        let container = unique_temp_dir("prod-contain");
        let prod = container.join("inside");
        std::fs::create_dir_all(&prod).unwrap();
        let facts = facts_for_root(
            &container.to_string_lossy(),
            canonical_temp(),
            vec![canonical_of(&prod)],
        );
        assert_invalid(&facts, "contain a production");
        let _ = std::fs::remove_dir_all(&container);
    }

    // -- 7. Root equal to TEMP ---------------------------------------------

    #[test]
    fn root_equal_to_temp_is_refused() {
        let temp = canonical_temp();
        // Use the ordinary (non-verbatim) TEMP form, as a launcher would, so the
        // refusal is the TEMP-equality rule rather than the verbatim-prefix rule.
        let raw = std::env::temp_dir().to_string_lossy().into_owned();
        let facts = facts_for_root(&raw, temp.clone(), vec![]);
        assert_invalid(&facts, "TEMP root itself");
    }

    // -- 8. Valid fresh empty directory ------------------------------------

    #[test]
    fn valid_fresh_empty_dir_under_temp_is_accepted() {
        let dir = unique_temp_dir("valid");
        let facts = facts_for_root(&dir.to_string_lossy(), canonical_temp(), vec![]);
        match preflight(&facts) {
            PreflightOutcome::AcceptancePreflightValid { root } => {
                assert!(root.is_absolute());
                assert_eq!(root, canonical_of(&dir));
            }
            other => panic!("expected valid preflight, got {other:?}"),
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    // -- 9. Malformed relative path ----------------------------------------

    #[test]
    fn relative_path_is_refused() {
        let facts = facts_for_root("relative\\path", canonical_temp(), vec![]);
        assert_invalid(&facts, "absolute path");
    }

    // -- 10. Traversal ------------------------------------------------------

    #[test]
    fn traversal_is_refused() {
        let raw = format!("{}\\..\\evil", std::env::temp_dir().to_string_lossy());
        let facts = facts_for_root(&raw, canonical_temp(), vec![]);
        assert_invalid(&facts, "traversal");
    }

    // -- 11. Case-equivalent comparisons -----------------------------------

    #[test]
    fn case_equivalent_valid_root_is_accepted() {
        let dir = unique_temp_dir("case-valid");
        let upper = dir.to_string_lossy().to_uppercase();
        let facts = facts_for_root(&upper, canonical_temp(), vec![]);
        assert!(
            matches!(preflight(&facts), PreflightOutcome::AcceptancePreflightValid { .. }),
            "an upper-cased path to a real temp dir must canonicalize and be accepted"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn case_equivalent_production_root_is_refused() {
        let prod = unique_temp_dir("case-prod");
        let upper = prod.to_string_lossy().to_uppercase();
        let facts = facts_for_root(&upper, canonical_temp(), vec![canonical_of(&prod)]);
        assert_invalid(&facts, "production application-data root");
        let _ = std::fs::remove_dir_all(&prod);
    }

    // -- 12. Symlink / junction alias --------------------------------------

    #[cfg(windows)]
    fn try_create_junction(link: &Path, target: &Path) -> bool {
        let out = std::process::Command::new("cmd")
            .arg("/C")
            .arg("mklink")
            .arg("/J")
            .arg(link)
            .arg(target)
            .output();
        matches!(out, Ok(o) if o.status.success())
    }

    #[cfg(windows)]
    #[test]
    fn junction_alias_outside_temp_is_refused() {
        // A junction whose RAW path is under TEMP but whose TARGET is outside it
        // must be rejected, because canonicalize resolves the reparse point.
        let target = unique_temp_dir("junc-target-parent");
        // Move the target OUTSIDE temp by using a sibling of TEMP: TEMP's parent.
        let outside = std::env::temp_dir()
            .parent()
            .map(|p| p.to_path_buf())
            .unwrap_or_else(|| std::env::temp_dir());
        let real_target = outside.join(format!("gn-accept-outside-{}", uuid::Uuid::new_v4()));
        if std::fs::create_dir_all(&real_target).is_err() {
            let _ = std::fs::remove_dir_all(&target);
            return;
        }
        let link = std::env::temp_dir().join(format!("gn-accept-junc-{}", uuid::Uuid::new_v4()));
        if !try_create_junction(&link, &real_target) {
            // Junction creation unavailable in this environment; recorded as a
            // limitation rather than a false pass.
            eprintln!(
                "[acceptance-test] SKIP junction_alias_outside_temp_is_refused: \
                 mklink /J unavailable"
            );
            let _ = std::fs::remove_dir_all(&target);
            let _ = std::fs::remove_dir_all(&real_target);
            return;
        }
        let facts = facts_for_root(&link.to_string_lossy(), canonical_temp(), vec![]);
        assert_invalid(&facts, "subdirectory of the system TEMP root");
        let _ = std::fs::remove_dir_all(&link);
        let _ = std::fs::remove_dir_all(&target);
        let _ = std::fs::remove_dir_all(&real_target);
    }

    // -- 13. UNC / network --------------------------------------------------

    #[test]
    fn unc_path_is_refused() {
        let facts = facts_for_root(r"\\server\share\gn-accept", canonical_temp(), vec![]);
        assert_invalid(&facts, "local drive path");
    }

    // -- 14. GUNNARS_DB_PATH conflict --------------------------------------

    #[test]
    fn db_path_conflict_is_refused() {
        let dir = unique_temp_dir("db-conflict");
        let mut facts = facts_for_root(&dir.to_string_lossy(), canonical_temp(), vec![]);
        facts.db_path = Some(r"C:\somewhere\gunnars.db".to_string());
        assert_invalid(&facts, "GUNNARS_DB_PATH must not be set");
        let _ = std::fs::remove_dir_all(&dir);
    }

    // -- 15. No credentials / effectful subsystems in evaluation -----------

    #[test]
    fn evaluation_references_no_credentials_or_subsystems() {
        let src = include_str!("acceptance.rs");
        let prod = src.split("#[cfg(test)]").next().unwrap_or("");
        for forbidden in [
            "GUNNARS_TEST_PROVIDER",
            "API_KEY",
            "settings_get",
            "init_database",
            "reqwest",
            "telegram",
            "llama_server",
            "ingest_worker",
            "Outlook",
            "ollama",
        ] {
            assert!(
                !prod.contains(forbidden),
                "acceptance production code must not reference {forbidden:?}"
            );
        }
    }

    // -- 16. Feature+marker+valid-root still refuses during N1 -------------

    #[test]
    fn valid_preflight_still_refuses_during_n1() {
        let dir = unique_temp_dir("n1-stop");
        let facts = facts_for_root(&dir.to_string_lossy(), canonical_temp(), vec![]);
        let outcome = preflight(&facts);
        match startup_action(&outcome) {
            StartupAction::Exit { reason, code } => {
                assert!(reason.contains(N1_INCOMPLETE), "reason: {reason}");
                assert_eq!(code, REFUSE_EXIT_CODE);
            }
            other => panic!("N1 must never proceed, got {other:?}"),
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    // -- 17. Normal startup remains unchanged ------------------------------

    #[test]
    fn normal_startup_is_unchanged() {
        let facts = PreflightFacts {
            feature_enabled: false,
            marker: None,
            data_dir: None,
            db_path: None,
            temp_root: None,
            production_roots: vec![],
            env_error: None,
        };
        assert_eq!(preflight(&facts), PreflightOutcome::NormalStartup);
        assert_eq!(startup_action(&PreflightOutcome::NormalStartup), StartupAction::Proceed);
    }

    #[test]
    fn no_feature_with_marker_refuses_via_preflight() {
        let facts = PreflightFacts {
            feature_enabled: false,
            marker: Some("1".to_string()),
            data_dir: None,
            db_path: None,
            temp_root: None,
            production_roots: vec![],
            env_error: None,
        };
        match startup_action(&preflight(&facts)) {
            StartupAction::Exit { .. } => {}
            other => panic!("marker on a no-feature build must refuse, got {other:?}"),
        }
    }

    #[test]
    fn env_error_refuses_fail_closed() {
        let dir = unique_temp_dir("env-error");
        let mut facts = facts_for_root(&dir.to_string_lossy(), canonical_temp(), vec![]);
        facts.env_error = Some("APPDATA missing".to_string());
        assert_invalid(&facts, "APPDATA missing");
        let _ = std::fs::remove_dir_all(&dir);
    }

    // -- 18. Build-profile release exclusion -------------------------------

    #[test]
    fn release_exclusion_guards_are_present() {
        let build = include_str!("../build.rs");
        assert!(
            build.contains("CARGO_FEATURE_ACCEPTANCE"),
            "build.rs must gate on CARGO_FEATURE_ACCEPTANCE"
        );
        assert!(build.contains("PROFILE"), "build.rs must consult PROFILE");
        assert!(
            build.contains("tauri_build::build()"),
            "build.rs must still invoke the Tauri build hook"
        );

        let acceptance = include_str!("acceptance.rs");
        let prod = acceptance.split("#[cfg(test)]").next().unwrap_or("");
        assert!(
            prod.contains("compile_error!"),
            "acceptance.rs must carry the secondary compile_error! release guard"
        );
        assert!(
            prod.contains("not(debug_assertions)"),
            "the compile_error! guard must be gated on not(debug_assertions)"
        );
    }

    // -- 19. Existing Tauri build hook remains operational -----------------

    #[test]
    fn tauri_build_hook_is_intact() {
        let build = include_str!("../build.rs");
        assert!(
            build.contains("fn main()"),
            "build.rs must define main()"
        );
        assert!(
            build.contains("tauri_build::build()"),
            "tauri_build::build() must remain the build hook"
        );
        // The windres PATH injection must be preserved.
        assert!(
            build.contains("mingw_bin"),
            "the existing windres PATH injection must be preserved"
        );
    }

    // -- 20. No application services start during N1 refusal ---------------

    #[test]
    fn guard_runs_before_any_startup_side_effect() {
        let main_src = include_str!("main.rs");
        let guard = "acceptance::enforce_prestart_guard()";
        let guard_idx = main_src
            .find(guard)
            .expect("main.rs must call the pre-start guard");

        // The guard must appear before the first startup log write and before the
        // Tauri builder — i.e. before any effectful subsystem.
        for later in [
            "=== Gunnars Notebook Starting ===",
            "tauri::Builder::default()",
            "tauri_plugin_single_instance::init",
            "database::init_database",
            "llama_server_manager::ensure_llama_server_started",
            "api_server::start",
            "telegram_bot::auto_start_if_configured",
        ] {
            let idx = main_src
                .find(later)
                .unwrap_or_else(|| panic!("expected {later:?} in main.rs"));
            assert!(
                guard_idx < idx,
                "the acceptance guard must run before {later:?}"
            );
        }

        // It must be the FIRST statement of main(): after the `fn main()` header,
        // the guard is the first non-comment, non-`let` line.
        let fn_main = main_src.find("fn main()").expect("fn main() present");
        let body = &main_src[fn_main..guard_idx];
        for forbidden in ["log_msg(", "std::fs::", "std::env::set_var"] {
            assert!(
                !body.contains(forbidden),
                "nothing effectful ({forbidden:?}) may run before the guard inside main()"
            );
        }
    }

    // -- Drift guards -------------------------------------------------------

    #[test]
    fn production_identifiers_match_config_and_main() {
        let conf = include_str!("../tauri.conf.json");
        assert!(
            conf.contains("\"identifier\": \"com.gunnar.notebook\""),
            "tauri.conf.json identifier must match PROD_IDENTIFIERS"
        );
        let main_src = include_str!("main.rs");
        assert!(
            main_src.contains("com.gunnar.notebook-dev"),
            "main.rs dev identifier must match PROD_IDENTIFIERS"
        );
        assert_eq!(PROD_IDENTIFIERS, &["com.gunnar.notebook", "com.gunnar.notebook-dev"]);
        // Keep the literal in `cfg!(feature = "acceptance")` in step with the
        // named constant.
        assert_eq!(CARGO_FEATURE_ACCEPTANCE, "acceptance");
    }
}
