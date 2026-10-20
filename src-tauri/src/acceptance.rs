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
//! Checkpoint N2A adds the Windows fixed-local-volume verification and the pure
//! Rust startup-suppression policy. Checkpoint N2B adds the ONE authoritative,
//! process-scoped validated startup decision (replacing the split marker/feature
//! re-derivation), the Windows volume IDENTITY verification, and the read-only
//! `acceptance_mode_status` command. The renderer startup suppression, the
//! synthetic ResultPanel fixture and the acceptance launch script are the later
//! N3A/N3B layers. N3B-2B1B (this checkpoint) implements the controlled startup
//! transition: a fully validated acceptance decision now PROCEEDS to the isolated
//! acceptance runtime when the development-only `acceptance` feature is
//! compiled, while every invalid or unvalidated configuration still refuses
//! before any normal startup side effect.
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
//! # ONE authoritative decision (N2B)
//!
//! The guard computes the COMPLETE validated preflight ONCE and records the
//! result in a process-scoped [`ValidatedStartup`] (`OnceLock`, set-once). Every
//! later consumer — the Rust startup subsystem policy, `.setup()`, the
//! window-focus handler and the read-only status command — reads THAT decision.
//! Nothing reconstructs "acceptance" from the marker, the feature flag, a
//! renderer-supplied value or any partial input: `ValidatedStartup::Acceptance`
//! has exactly one constructor and it requires a fully validated preflight.
//!
//! # The feature/marker matrix (strict, fail-closed)
//!
//! | `acceptance` feature | `GNN_ACCEPTANCE_MODE` | Outcome                                  |
//! |----------------------|-----------------------|------------------------------------------|
//! | off                  | unset                 | normal startup (unchanged)               |
//! | off                  | set (any value)       | refuse before startup                    |
//! | on                   | unset                 | refuse before startup                    |
//! | on                   | `1`                   | validate root, then PROCEED (N3B-2B1B)   |
//! | on                   | any other value       | refuse before startup                    |
//!
//! The `on` + `1` row may proceed ONLY after the FULL preflight has passed every
//! gate (existing empty isolated root, canonical local filesystem identity,
//! same-volume requirement, stable directory identity, no production overlap, no
//! conflicting environment), and the guard is followed by an independent root
//! continuity re-probe before any effectful startup work. Any earlier or weaker
//! state still refuses. In a build WITHOUT the feature the `N1_INCOMPLETE`
//! safety boundary remains: a supplied acceptance decision is refused and the
//! ordinary application is never started as an acceptance run.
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
use std::sync::OnceLock;

/// Marker enabling the acceptance capability. Exactly `1` is accepted.
pub const ENV_ACCEPTANCE_MODE: &str = "GNN_ACCEPTANCE_MODE";
/// The one required isolated data root.
pub const ENV_DATA_DIR: &str = "GUNNARS_DATA_DIR";
/// Refused when set in acceptance mode (N1 adopts a single-root policy).
pub const ENV_DB_PATH: &str = "GUNNARS_DB_PATH";
/// The only accepted marker value.
pub const ACCEPTANCE_MARKER_VALUE: &str = "1";
/// The N1 safety-stop label. Since N3B-2B1B it is no longer emitted on the
/// feature-on path; it is retained as the feature-off build's residual boundary
/// marker and named in the transition refusal reason.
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
    /// root valid, fixed local volume identity proven). Since N3B-2B1B this
    /// becomes a PROCEED decision when the `acceptance` feature is compiled; it
    /// is still refused otherwise.
    AcceptancePreflightValid {
        root: PathBuf,
        /// The proven volume identity of the canonical acceptance root, carried
        /// so a future use site can re-prove continuity (N3).
        identity: VolumeIdentity,
        /// The proven stable OS-handle identity of the canonical acceptance root
        /// directory (N3A), carried so a use site can re-prove continuity even
        /// against a same-volume substitution a volume-only check cannot see.
        stable: StableRootIdentity,
    },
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

/// The Windows drive-type classification of the VOLUME CONTAINING a path
/// (Checkpoint 2b-3B0-N2A).
///
/// Mirrors the `GetDriveTypeW` return values plus one explicit API-failure
/// state. It is deliberately a data enum so the acceptance decision is a pure
/// function of injected classifications and can be unit-tested without a real
/// volume; production fills it from the actual Windows API.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VolumeClassification {
    /// `DRIVE_FIXED` — a fixed local volume. The ONLY accepted type.
    Fixed,
    /// `DRIVE_REMOTE` — a network share or a mapped network drive. Refused.
    Remote,
    /// `DRIVE_REMOVABLE` — floppy, USB stick, SD card. Refused.
    Removable,
    /// `DRIVE_CDROM` — optical media. Refused.
    Cdrom,
    /// `DRIVE_RAMDISK` — a RAM disk. Refused.
    Ramdisk,
    /// `DRIVE_UNKNOWN` — the type could not be determined. Refused.
    Unknown,
    /// `DRIVE_NO_ROOT_DIR` — the root path is invalid. Refused.
    NoRootDir,
    /// The classification call failed, or the type was unrecognised. Refused.
    ApiFailure(String),
}

/// Classifies the containing volume of a path. A plain function pointer so it
/// can live in an owned, `Clone` facts struct AND be swapped for a deterministic
/// classifier in tests. Production injects [`classify_volume_of`].
pub type VolumeClassifier = fn(&Path) -> VolumeClassification;

/// A stable identity of the VOLUME CONTAINING a path (Checkpoint 2b-3B0-N2B).
///
/// `GetDriveTypeW` alone classifies a volume's *type*; it cannot tell two fixed
/// volumes apart, so a nested mount point inside the system TEMP root would pass
/// a type-only check. The volume GUID path
/// (`GetVolumeNameForVolumeMountPointW`) is Windows' unique per-volume identity
/// and the serial number (`GetVolumeInformationW`) is a second, independent
/// signal. Together they let the preflight prove that the acceptance root sits
/// on the SAME fixed local volume as the system TEMP root, and let a future use
/// site re-prove that the volume has not been substituted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VolumeIdentity {
    /// The volume mount point from `GetVolumePathNameW` (e.g. `C:\`).
    pub mount_point: PathBuf,
    /// The volume GUID path from `GetVolumeNameForVolumeMountPointW`
    /// (e.g. `\\?\Volume{...}\`) — Windows guarantees this is unique per volume.
    pub volume_guid: PathBuf,
    /// The volume serial number from `GetVolumeInformationW`.
    pub serial: u32,
    /// The `GetDriveTypeW` classification of the same volume.
    pub classification: VolumeClassification,
}

/// The outcome of probing a path's containing volume. Modelled as data (not an
/// `Option`) so every API failure is an explicit, refusable state.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VolumeProbe {
    /// The volume identity was established.
    Probed(VolumeIdentity),
    /// The probe failed for the stated reason. Always refused (fail closed).
    Failed(String),
}

/// Probes the containing volume of a path. A plain function pointer so the pure
/// preflight evaluation can be driven by injected, deterministic probes in
/// tests. Production injects [`probe_volume_identity`].
pub type VolumeProbeFn = fn(&Path) -> VolumeProbe;

/// A stable OS-handle identity of the acceptance root DIRECTORY (Checkpoint
/// 2b-3B0-N3A).
///
/// [`VolumeIdentity`] proves which VOLUME the root sits on, but two directories
/// on the SAME volume are indistinguishable to it — so a junction inside the
/// system TEMP root re-pointed (or the leaf replaced) to a different directory on
/// the same volume would pass a volume-only continuity check. This adds the
/// directory's own stable object identity, read from an OS handle:
///
///   * `file_index` — `GetFileInformationByHandle`'s `nFileIndexHigh:Low`, the
///     file system's per-volume unique id for the resolved directory (NTFS
///     assigns these; a re-pointed junction resolves to its target, so the index
///     follows the substitution);
///   * `handle_volume_serial` — the SAME call's `dwVolumeSerialNumber`, a second,
///     independent serial reading taken through the handle rather than by path.
///
/// The handle is opened FOLLOWING reparse points (no
/// `FILE_FLAG_OPEN_REPARSE_POINT`), so it reflects the directory the path
/// currently resolves to. That is the property a path-only re-check cannot
/// provide. The handle is closed immediately; holding it open for the process
/// lifetime (and operating relative to it) is a stronger, larger future step
/// recorded honestly rather than claimed (see `root_stable_identity_continues`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StableRootIdentity {
    /// The volume identity already proven by the N2B preflight.
    pub volume: VolumeIdentity,
    /// `nFileIndexHigh:Low` of the resolved root directory.
    pub file_index: u64,
    /// `dwVolumeSerialNumber` read from the same OS handle.
    pub handle_volume_serial: u32,
}

/// The outcome of probing a path's stable root-directory identity. Modelled as
/// data (not an `Option`) so every API failure is an explicit, refusable state.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StableIdentityProbe {
    /// The stable identity was established.
    Probed(StableRootIdentity),
    /// The probe failed for the stated reason. Always refused (fail closed).
    Failed(String),
}

/// Probes the stable root-directory identity of a path. A plain function pointer
/// so the pure preflight evaluation can be driven by injected, deterministic
/// probes in tests. Production injects [`probe_stable_root_identity`].
pub type StableIdentityProbeFn = fn(&Path) -> StableIdentityProbe;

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
    /// Classified volume type of the canonical TEMP root. Injected so the pure
    /// evaluation is deterministic and unit-testable; production fills it from
    /// the actual Windows API.
    pub temp_volume: VolumeClassification,
    /// Classifier for the containing volume of the CANONICAL acceptance root.
    /// Injected so the pure evaluation is deterministic and unit-testable;
    /// production injects [`classify_volume_of`].
    pub root_volume_classifier: VolumeClassifier,
    /// Full volume IDENTITY of the canonical TEMP root (N2B). Injected so the
    /// same-volume proof is deterministic and unit-testable; production fills it
    /// from [`probe_volume_identity`].
    pub temp_identity: VolumeProbe,
    /// Prober for the containing volume of the CANONICAL acceptance root (N2B).
    /// Production injects [`probe_volume_identity`].
    pub root_identity_probe: VolumeProbeFn,
    /// Prober for the STABLE OS-handle identity of the canonical acceptance root
    /// directory (N3A). Production injects [`probe_stable_root_identity`].
    pub root_stable_probe: StableIdentityProbeFn,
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
                    // N2A volume-TYPE gate: BOTH the system TEMP root and the
                    // canonical acceptance root must be a proven fixed local
                    // volume. A junction or mounted volume is followed to its
                    // real volume. Any API failure refuses.
                    let root_volume = (facts.root_volume_classifier)(&root);
                    if let Err(reason) = volume_safety_outcome(&facts.temp_volume, &root_volume) {
                        return PreflightOutcome::Refuse { reason };
                    }
                    // N2B volume-IDENTITY gate: the acceptance root must sit on
                    // the SAME volume as the system TEMP root, proven by the
                    // volume GUID path (and mount point). A nested or substituted
                    // mount point has a different volume identity and is refused,
                    // and any probe failure refuses.
                    let root_probe = (facts.root_identity_probe)(&root);
                    match volume_identity_safety_outcome(&facts.temp_identity, &root_probe) {
                        Ok(identity) => {
                            // N3A stable-identity gate: the root DIRECTORY's OS
                            // identity is captured now so a use site can detect a
                            // same-volume re-point/substitution a volume-only
                            // check cannot. Any probe failure refuses.
                            match (facts.root_stable_probe)(&root) {
                                StableIdentityProbe::Probed(stable) => {
                                    PreflightOutcome::AcceptancePreflightValid {
                                        root,
                                        identity,
                                        stable,
                                    }
                                }
                                StableIdentityProbe::Failed(reason) => {
                                    PreflightOutcome::Refuse {
                                        reason: format!(
                                            "acceptance root stable identity could not be \
                                             established ({reason}) — refusing acceptance \
                                             startup (fail closed)."
                                        ),
                                    }
                                }
                            }
                        }
                        Err(reason) => PreflightOutcome::Refuse { reason },
                    }
                }
                RootValidation::Invalid(reason) => PreflightOutcome::Refuse { reason },
            }
        }
    }
}

/// Map a preflight outcome to the process action. Since N3B-2B1B a fully valid
/// preflight PROCEEDS when the `acceptance` feature is compiled and is refused
/// otherwise. Kept as the pure outcome→action mapping used by the tests; the
/// guard acts on the SAME mapping via [`decision_from_outcome`].
pub fn startup_action(outcome: &PreflightOutcome) -> StartupAction {
    startup_action_for(&decision_from_outcome(outcome))
}

/// Map the authoritative decision to the process action. This is what the
/// pre-start guard actually acts on, so the guard, the subsystem policy and the
/// status command all derive from ONE decision.
///
/// N3B-2B1B — the controlled acceptance startup transition. A decision can only
/// be `Acceptance` when the FULL preflight passed (feature + exact marker +
/// validated isolated root + production non-overlap + fixed local same-volume
/// identity + stable directory identity). When the development-only `acceptance`
/// Cargo feature is compiled, that fully validated decision now PROCEEDS instead
/// of stopping at the N1 boundary. This arm changes the decision→action mapping
/// ONLY; it does not change how a validated `Acceptance` decision is produced.
///
/// The `else` is a build-level backstop, not a second authority: without the
/// feature the environment can never reach this arm (the guard refuses earlier)
/// and a synthetic decision is still refused, so no build without the feature
/// can start an acceptance runtime.
pub fn startup_action_for(decision: &ValidatedStartup) -> StartupAction {
    match decision {
        ValidatedStartup::Normal => StartupAction::Proceed,
        ValidatedStartup::Refused { reason } => StartupAction::Exit {
            code: REFUSE_EXIT_CODE,
            reason: reason.clone(),
        },
        // The ONLY arm whose action depends on the compiled feature. It reads no
        // environment variable: `cfg!(feature = "acceptance")` is fixed at compile
        // time and kept in step with `CARGO_FEATURE_ACCEPTANCE` by the drift test.
        ValidatedStartup::Acceptance { .. } => {
            if cfg!(feature = "acceptance") {
                StartupAction::Proceed
            } else {
                StartupAction::Exit {
                    code: REFUSE_EXIT_CODE,
                    reason: format!(
                        "acceptance startup requires the development-only `{}` \
                         Cargo feature — this build retains the {} pre-start \
                         refusal; refusing to proceed.",
                        CARGO_FEATURE_ACCEPTANCE, N1_INCOMPLETE
                    ),
                }
            }
        }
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
// Windows volume-type safety (N2A)
// ---------------------------------------------------------------------------

/// Reject every volume type except a proven fixed local volume. Fail-closed: an
/// API failure or an unrecognised type is a refusal, never a permissive default.
fn check_fixed_local_volume(c: &VolumeClassification) -> Result<(), String> {
    match c {
        VolumeClassification::Fixed => Ok(()),
        VolumeClassification::Remote => Err(
            "the containing volume is remote (a network share or mapped drive)".to_string(),
        ),
        VolumeClassification::Removable => {
            Err("the containing volume is removable".to_string())
        }
        VolumeClassification::Cdrom => {
            Err("the containing volume is optical (CD-ROM)".to_string())
        }
        VolumeClassification::Ramdisk => {
            Err("the containing volume is a RAM disk".to_string())
        }
        VolumeClassification::Unknown => {
            Err("the containing volume type is unknown".to_string())
        }
        VolumeClassification::NoRootDir => {
            Err("the containing volume has no root directory".to_string())
        }
        VolumeClassification::ApiFailure(e) => Err(format!(
            "the containing volume could not be classified ({e}) — refusing \
             acceptance startup (fail closed)"
        )),
    }
}

/// Pure volume-safety decision: BOTH the system TEMP root and the canonical
/// acceptance root must sit on a proven fixed local volume. Injected
/// classifications keep this deterministic and unit-testable.
pub fn volume_safety_outcome(
    temp: &VolumeClassification,
    root: &VolumeClassification,
) -> Result<(), String> {
    check_fixed_local_volume(temp).map_err(|e| {
        format!("system TEMP root is not on a proven fixed local volume: {e}.")
    })?;
    check_fixed_local_volume(root).map_err(|e| {
        format!("acceptance root is not on a proven fixed local volume: {e}.")
    })?;
    Ok(())
}

/// Require a probed volume to be a proven fixed local volume, returning its
/// identity. A failed probe is a refusal, never a permissive default.
fn check_fixed_local_probe<'a>(
    p: &'a VolumeProbe,
    which: &str,
) -> Result<&'a VolumeIdentity, String> {
    match p {
        VolumeProbe::Failed(e) => Err(format!(
            "the {which} volume identity could not be established ({e})"
        )),
        VolumeProbe::Probed(id) => {
            check_fixed_local_volume(&id.classification)
                .map_err(|e| format!("the {which} volume is not a proven fixed local volume: {e}"))?;
            Ok(id)
        }
    }
}

/// Case-insensitive equality of two canonical Windows volume paths (a volume
/// GUID path and a mount point are both case-insensitive strings on Windows).
fn volume_path_eq(a: &Path, b: &Path) -> bool {
    a.as_os_str()
        .to_string_lossy()
        .eq_ignore_ascii_case(&b.as_os_str().to_string_lossy())
}

/// Pure volume-IDENTITY decision (N2B): BOTH the system TEMP root and the
/// canonical acceptance root must be a proven fixed local volume AND must be the
/// SAME volume. The same-volume requirement is what a type-only check cannot
/// provide: a nested mount point inside TEMP resolves to a different volume GUID
/// and is refused. Returns the root's identity for storage in the authoritative
/// decision.
pub fn volume_identity_safety_outcome(
    temp: &VolumeProbe,
    root: &VolumeProbe,
) -> Result<VolumeIdentity, String> {
    let t = check_fixed_local_probe(temp, "system TEMP root")?;
    let r = check_fixed_local_probe(root, "acceptance root")?;
    if !volume_path_eq(&t.volume_guid, &r.volume_guid) {
        return Err(format!(
            "acceptance root is not on the same volume as the system TEMP root \
             (TEMP volume {:?}, root volume {:?}) — refusing acceptance startup \
             (a nested or substituted volume).",
            t.volume_guid, r.volume_guid
        ));
    }
    if !volume_path_eq(&t.mount_point, &r.mount_point) {
        return Err(format!(
            "acceptance root volume mount point ({:?}) differs from the system \
             TEMP mount point ({:?}) — refusing acceptance startup.",
            r.mount_point, t.mount_point
        ));
    }
    Ok(r.clone())
}

/// Confirm a previously-validated root volume is UNCHANGED at use time (N2B
/// design; wired by N3 when acceptance startup is permitted). Any difference, or
/// a failed re-probe, is a refusal — a validated root cannot be silently
/// replaced with an unrelated production location between preflight and use.
pub fn root_identity_continues(
    expected: &VolumeIdentity,
    current: &VolumeProbe,
) -> Result<(), String> {
    let cur = check_fixed_local_probe(current, "acceptance root")?;
    if !volume_path_eq(&expected.volume_guid, &cur.volume_guid) {
        return Err(format!(
            "acceptance root volume identity changed since validation \
             ({:?} → {:?}) — refusing to proceed.",
            expected.volume_guid, cur.volume_guid
        ));
    }
    if expected.serial != cur.serial {
        return Err(format!(
            "acceptance root volume serial changed since validation ({} → {}) \
             — refusing to proceed.",
            expected.serial, cur.serial
        ));
    }
    if !volume_path_eq(&expected.mount_point, &cur.mount_point) {
        return Err(format!(
            "acceptance root mount point changed since validation ({:?} → {:?}) \
             — refusing to proceed.",
            expected.mount_point, cur.mount_point
        ));
    }
    Ok(())
}

/// Confirm a previously-validated root's STABLE OS-handle identity is unchanged
/// at use time (Checkpoint 2b-3B0-N3A). Descends from
/// [`root_identity_continues`]: the volume-level continuity is checked first,
/// then the directory's own handle identity (`file_index` and the handle-read
/// volume serial).
///
/// This is what detects a substitution a volume-only check cannot see: a junction
/// inside the system TEMP root whose target is re-pointed to a DIFFERENT
/// directory on the SAME fixed volume, or the leaf directory replaced in place.
/// The re-probe opens a handle FOLLOWING reparse points, so it observes the
/// directory the path NOW resolves to.
///
/// HONEST LIMIT — the residual time-of-check/time-of-use window is narrower but
/// not eliminated: a substitution that lands after this re-probe and before the
/// eventual use would not be caught here. Closing it completely requires holding
/// the directory handle for the process lifetime and performing every write
/// relative to that handle, which is a larger change than this checkpoint. What
/// is claimed is exactly what is implemented: a stable OS-handle identity check
/// at adoption time, not race freedom. Any failure or difference is a refusal.
pub fn root_stable_identity_continues(
    expected: &StableRootIdentity,
    current: &StableIdentityProbe,
) -> Result<(), String> {
    match current {
        StableIdentityProbe::Failed(e) => Err(format!(
            "the acceptance root identity could not be re-established ({e}) — \
             refusing to proceed."
        )),
        StableIdentityProbe::Probed(cur) => {
            // Volume-level continuity first (reuses the N2B check unchanged).
            root_identity_continues(&expected.volume, &VolumeProbe::Probed(cur.volume.clone()))?;
            if expected.file_index != cur.file_index {
                return Err(format!(
                    "acceptance root directory identity changed since validation \
                     (file index {:#018x} → {:#018x}) — refusing to proceed.",
                    expected.file_index, cur.file_index
                ));
            }
            if expected.handle_volume_serial != cur.handle_volume_serial {
                return Err(format!(
                    "acceptance root handle volume serial changed since validation \
                     ({} → {}) — refusing to proceed.",
                    expected.handle_volume_serial, cur.handle_volume_serial
                ));
            }
            Ok(())
        }
    }
}

/// Classify the containing volume of `path` using the platform API.
///
/// On Windows this is `GetVolumePathNameW` (resolve the actual volume mount
/// point, so a junction or mounted volume is followed to its true volume)
/// followed by `GetDriveTypeW` (classify that volume). Any failure yields
/// [`VolumeClassification::ApiFailure`]; there is no fallback-to-allow. Volume
/// type is never inferred from drive-letter syntax.
pub fn classify_volume_of(path: &Path) -> VolumeClassification {
    #[cfg(windows)]
    {
        classify_volume_of_windows(path)
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        VolumeClassification::ApiFailure(
            "volume classification is only implemented on Windows".to_string(),
        )
    }
}

// Raw Win32 declarations. This adds NO Cargo dependency and NO manifest change:
// kernel32 is present on every Windows target and is already linked by Rust's
// standard library. Declared here (the approved acceptance module) so the
// checkpoints stay self-contained. `extern "system"` is the Win64 ABI.
#[cfg(windows)]
#[link(name = "kernel32")]
extern "system" {
    /// `GetVolumePathNameW` — the volume mount point containing the given path.
    fn GetVolumePathNameW(
        lpszFileName: *const u16,
        lpszVolumePathName: *mut u16,
        cchBufferLength: u32,
    ) -> i32;
    /// `GetDriveTypeW` — the drive/volume type of a root path.
    fn GetDriveTypeW(lpRootPathName: *const u16) -> u32;
    /// `GetVolumeNameForVolumeMountPointW` — the unique volume GUID path for a
    /// volume mount point. (There is no Windows API named
    /// `GetVolumeNameForVolumePathW`; this established call is the correct one.)
    fn GetVolumeNameForVolumeMountPointW(
        lpszVolumeMountPoint: *const u16,
        lpszVolumeName: *mut u16,
        cchBufferLength: u32,
    ) -> i32;
    /// `GetVolumeInformationW` — volume metadata, including the serial number.
    fn GetVolumeInformationW(
        lpRootPathName: *const u16,
        lpVolumeNameBuffer: *mut u16,
        nVolumeNameSize: u32,
        lpVolumeSerialNumber: *mut u32,
        lpMaximumComponentLength: *mut u32,
        lpFileSystemFlags: *mut u32,
        lpFileSystemNameBuffer: *mut u16,
        nFileSystemNameSize: u32,
    ) -> i32;
    /// `CreateFileW` — open a handle to the acceptance root DIRECTORY (N3A).
    fn CreateFileW(
        lpFileName: *const u16,
        dwDesiredAccess: u32,
        dwShareMode: u32,
        lpSecurityAttributes: *mut core::ffi::c_void,
        dwCreationDisposition: u32,
        dwFlagsAndAttributes: u32,
        hTemplateFile: *mut core::ffi::c_void,
    ) -> *mut core::ffi::c_void;
    /// `CloseHandle` — release the directory handle.
    fn CloseHandle(hObject: *mut core::ffi::c_void) -> i32;
    /// `GetFileInformationByHandle` — the directory's stable file index and the
    /// handle-read volume serial (N3A).
    fn GetFileInformationByHandle(
        hFile: *mut core::ffi::c_void,
        lpFileInformation: *mut ByHandleFileInformation,
    ) -> i32;
    /// `SetFileInformationByHandle` — used ONLY to mark the acceptance-created
    /// file for deletion ON ITS OWN HANDLE (N3B-2A). Deleting through the handle
    /// means cleanup can never follow an attacker-controlled pathname to a
    /// unrelated file.
    fn SetFileInformationByHandle(
        hFile: *mut core::ffi::c_void,
        FileInformationClass: i32,
        lpFileInformation: *mut core::ffi::c_void,
        dwBufferSize: u32,
    ) -> i32;
}

// N3B-2A — handle-relative file creation.
//
// The N3B-1 save path created the destination with a PATHNAME open
// (`std::fs::OpenOptions::open(&dest)`). Pinning the ROOT handle stopped the root
// directory itself being renamed or deleted, but the open still re-resolved every
// ancestor by name: a substitution of any directory above the root between the
// pin and the create could redirect the write. That residual
// time-of-check/time-of-use window is closed here by creating the file RELATIVE
// TO THE PINNED ROOT HANDLE, so the object manager resolves the leaf against the
// directory OBJECT, not against a re-walked pathname.
//
// The mechanism is `NtCreateFile` from ntdll with `OBJECT_ATTRIBUTES.RootDirectory`
// set to the pinned root handle and a bare relative leaf name. This is the same
// kernel primitive `CreateFileW` uses internally; user mode has no documented
// `CreateFileW`-equivalent that accepts a root directory handle, so this is the
// established handle-relative mechanism. Its contract is pinned below:
//
//   * `FileHandle` receives the new handle on success.
//   * `DesiredAccess` includes `GENERIC_WRITE` (to write), `DELETE` (so the
//     created file can be deleted on its own handle during cleanup), `SYNCHRONIZE`
//     (required by `FILE_SYNCHRONOUS_IO_NONALERT`) and `FILE_READ_ATTRIBUTES`.
//   * `CreateDisposition = FILE_CREATE` — this is what makes no-overwrite
//     OS-enforced: if the leaf already exists the call fails
//     `STATUS_OBJECT_NAME_COLLISION` and NO file is opened or truncated.
//   * `CreateOptions = FILE_NON_DIRECTORY_FILE | FILE_SYNCHRONOUS_IO_NONALERT` —
//     the object must be a file (never a directory) and the handle performs
//     synchronous I/O, which is what `std::fs::File` expects.
//   * The name buffer is a `UNICODE_STRING` whose `Length` is in BYTES (not
//     characters); the buffer is NUL-terminated by the caller for a valid
//     `MaximumLength`.
//   * Return is an `NTSTATUS`: `< 0` is failure. `STATUS_OBJECT_NAME_COLLISION`
//     is reported as the no-overwrite refusal; every other negative status is a
//     fail-closed refusal carrying the raw status. There is no fallback-to-allow.
//   * Handle lifetime: on success the returned pointer is immediately adopted by
//     `std::fs::File::from_raw_handle`, so the handle is closed exactly once (by
//     the `File`'s `Drop`). On failure no handle is produced and nothing is
//     created.
#[cfg(windows)]
#[link(name = "ntdll")]
extern "system" {
    /// `NtCreateFile` — the handle-relative create primitive. `RootDirectory` in
    /// the object attributes is what binds the create to the pinned root object.
    fn NtCreateFile(
        FileHandle: *mut *mut core::ffi::c_void,
        DesiredAccess: u32,
        ObjectAttributes: *mut ObjectAttributes,
        IoStatusBlock: *mut IoStatusBlock,
        AllocationSize: *mut i64,
        FileAttributes: u32,
        ShareAccess: u32,
        CreateDisposition: u32,
        CreateOptions: u32,
        EaBuffer: *mut core::ffi::c_void,
        EaLength: u32,
    ) -> i32;
}

/// `UNICODE_STRING` (winternl.h). `Length` and `MaximumLength` are in BYTES.
#[cfg(windows)]
#[repr(C)]
struct UnicodeString {
    length: u16,
    maximum_length: u16,
    buffer: *mut u16,
}

/// `OBJECT_ATTRIBUTES` (winternl.h). `RootDirectory` binds the relative
/// `ObjectName` lookup to a directory handle.
#[cfg(windows)]
#[repr(C)]
struct ObjectAttributes {
    length: u32,
    root_directory: *mut core::ffi::c_void,
    object_name: *mut UnicodeString,
    attributes: u32,
    security_descriptor: *mut core::ffi::c_void,
    security_quality_of_service: *mut core::ffi::c_void,
}

/// `IO_STATUS_BLOCK` (winternl.h). The status union is pointer-sized on Win64,
/// so the leading 8 bytes hold the status and `information` follows at offset 8.
#[cfg(windows)]
#[repr(C)]
struct IoStatusBlock {
    status: i32,
    information: usize,
}

/// `FILE_DISPOSITION_INFO` (winbase.h) — `{ BOOLEAN DeleteFile; }`. Used with
/// `SetFileInformationByHandle(FileDispositionInfo, ..)` to delete the created
/// file on its OWN handle.
#[cfg(windows)]
#[repr(C)]
struct FileDispositionInfo {
    delete_file: u8,
}

// Handle-relative create constants (winternl.h / ntifs.h).
#[cfg(windows)]
const OBJ_CASE_INSENSITIVE: u32 = 0x0000_0040;
#[cfg(windows)]
const FILE_CREATE: u32 = 0x0000_0002; // CreateDisposition: fail if it exists
#[cfg(windows)]
const FILE_NON_DIRECTORY_FILE: u32 = 0x0000_0040; // CreateOptions
#[cfg(windows)]
const FILE_SYNCHRONOUS_IO_NONALERT: u32 = 0x0000_0020; // CreateOptions
#[cfg(windows)]
const FILE_ATTRIBUTE_NORMAL: u32 = 0x0000_0080;
#[cfg(windows)]
const DELETE_ACCESS: u32 = 0x0001_0000;
#[cfg(windows)]
const SYNCHRONIZE_ACCESS: u32 = 0x0010_0000;
#[cfg(windows)]
const GENERIC_WRITE_ACCESS: u32 = 0x4000_0000;
#[cfg(windows)]
const STATUS_OBJECT_NAME_COLLISION: i32 = 0xC000_0035u32 as i32;
/// `FILE_INFO_BY_HANDLE_CLASS::FileDispositionInfo` (winbase.h). Distinct from
/// the Win32 `FILE_INFORMATION_CLASS` enum; this is the `SetFileInformationByHandle`
/// value.
#[cfg(windows)]
const FILE_DISPOSITION_INFO_CLASS: i32 = 4;
/// Directory rights required so the pinned root handle can be the `RootDirectory`
/// of a child create.
#[cfg(windows)]
const ROOT_PIN_ACCESS: u32 = FILE_READ_ATTRIBUTES
    | 0x0000_0002 // FILE_ADD_FILE
    | 0x0000_0020 // FILE_TRAVERSE
    | SYNCHRONIZE_ACCESS;

/// `BY_HANDLE_FILE_INFORMATION` (winbase.h), the POD layout
/// `GetFileInformationByHandle` writes. Declared here so the acceptance module
/// stays dependency-free.
#[cfg(windows)]
#[repr(C)]
struct ByHandleFileInformation {
    file_attributes: u32,
    creation_time: [u32; 2],
    last_access_time: [u32; 2],
    last_write_time: [u32; 2],
    volume_serial_number: u32,
    file_size_high: u32,
    file_size_low: u32,
    number_of_links: u32,
    file_index_high: u32,
    file_index_low: u32,
}

// Access/flags for opening a directory handle purely to read its identity. No
// write access is requested; the handle is opened FOLLOWING reparse points (no
// FILE_FLAG_OPEN_REPARSE_POINT) so it reflects the directory the path currently
// resolves to.
#[cfg(windows)]
const FILE_READ_ATTRIBUTES: u32 = 0x0000_0080;
#[cfg(windows)]
const FILE_SHARE_ALL: u32 = 0x0000_0007;
#[cfg(windows)]
const FILE_SHARE_READ: u32 = 0x0000_0001;
#[cfg(windows)]
const FILE_SHARE_WRITE: u32 = 0x0000_0002;
#[cfg(windows)]
const OPEN_EXISTING: u32 = 3;
#[cfg(windows)]
const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000;
#[cfg(windows)]
const INVALID_HANDLE_VALUE: isize = -1;

/// Resolve the volume mount point (NUL-terminated wide, WITHOUT a trailing NUL)
/// containing `path` via `GetVolumePathNameW`. Shared by the type-only and the
/// identity probes so both resolve the volume the same way.
#[cfg(windows)]
fn mount_point_wide(path: &Path) -> Result<Vec<u16>, String> {
    use std::os::windows::ffi::OsStrExt;

    let mut input: Vec<u16> = path.as_os_str().encode_wide().collect();
    if input.is_empty() {
        return Err("empty path".to_string());
    }
    input.push(0);

    // `cchBufferLength` is in wide characters. 32 KiB wide chars is well above
    // any MAX_PATH-derived volume mount point.
    let mut buffer = vec![0u16; 32_768];
    let rc = unsafe {
        GetVolumePathNameW(input.as_ptr(), buffer.as_mut_ptr(), buffer.len() as u32)
    };
    if rc == 0 {
        let err = std::io::Error::last_os_error();
        return Err(format!("GetVolumePathNameW failed for {path:?}: {err}"));
    }
    let nul = buffer.iter().position(|&c| c == 0).unwrap_or(buffer.len());
    Ok(buffer[..nul].to_vec())
}

#[cfg(windows)]
fn classify_volume_of_windows(path: &Path) -> VolumeClassification {
    let mount = match mount_point_wide(path) {
        Ok(m) => m,
        Err(e) => return VolumeClassification::ApiFailure(e),
    };
    let mut mount_nul = mount;
    mount_nul.push(0);
    let drive_type = unsafe { GetDriveTypeW(mount_nul.as_ptr()) };
    match drive_type {
        0 => VolumeClassification::Unknown,
        1 => VolumeClassification::NoRootDir,
        2 => VolumeClassification::Removable,
        3 => VolumeClassification::Fixed,
        4 => VolumeClassification::Remote,
        5 => VolumeClassification::Cdrom,
        6 => VolumeClassification::Ramdisk,
        other => {
            VolumeClassification::ApiFailure(format!("unrecognised drive type {other}"))
        }
    }
}

/// Probe the containing volume of `path` for its stable IDENTITY (N2B).
///
/// On Windows this resolves the volume mount point (`GetVolumePathNameW`), then
/// reads its unique volume GUID path (`GetVolumeNameForVolumeMountPointW`), its
/// serial number (`GetVolumeInformationW`) and its drive type (`GetDriveTypeW`).
/// Any failure yields [`VolumeProbe::Failed`]; there is no fallback-to-allow.
pub fn probe_volume_identity(path: &Path) -> VolumeProbe {
    #[cfg(windows)]
    {
        probe_volume_identity_windows(path)
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        VolumeProbe::Failed("volume identity is only implemented on Windows".to_string())
    }
}

#[cfg(windows)]
fn probe_volume_identity_windows(path: &Path) -> VolumeProbe {
    let mount = match mount_point_wide(path) {
        Ok(m) => m,
        Err(e) => return VolumeProbe::Failed(e),
    };
    let mount_point = PathBuf::from(String::from_utf16_lossy(&mount));

    let mut mount_nul = mount.clone();
    mount_nul.push(0);

    let classification = match unsafe { GetDriveTypeW(mount_nul.as_ptr()) } {
        0 => VolumeClassification::Unknown,
        1 => VolumeClassification::NoRootDir,
        2 => VolumeClassification::Removable,
        3 => VolumeClassification::Fixed,
        4 => VolumeClassification::Remote,
        5 => VolumeClassification::Cdrom,
        6 => VolumeClassification::Ramdisk,
        other => VolumeClassification::ApiFailure(format!("unrecognised drive type {other}")),
    };

    // Unique volume GUID path.
    let mut guid_buf = vec![0u16; 32_768];
    let rc = unsafe {
        GetVolumeNameForVolumeMountPointW(
            mount_nul.as_ptr(),
            guid_buf.as_mut_ptr(),
            guid_buf.len() as u32,
        )
    };
    if rc == 0 {
        return VolumeProbe::Failed(format!(
            "GetVolumeNameForVolumeMountPointW failed for {path:?}: {}",
            std::io::Error::last_os_error()
        ));
    }
    let guid_nul = guid_buf.iter().position(|&c| c == 0).unwrap_or(guid_buf.len());
    let volume_guid = PathBuf::from(String::from_utf16_lossy(&guid_buf[..guid_nul]));

    // Volume serial number (a second, independent identity signal).
    let mut serial: u32 = 0;
    let rc = unsafe {
        GetVolumeInformationW(
            mount_nul.as_ptr(),
            std::ptr::null_mut(),
            0,
            &mut serial as *mut u32,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            0,
        )
    };
    if rc == 0 {
        return VolumeProbe::Failed(format!(
            "GetVolumeInformationW failed for {path:?}: {}",
            std::io::Error::last_os_error()
        ));
    }

    VolumeProbe::Probed(VolumeIdentity {
        mount_point,
        volume_guid,
        serial,
        classification,
    })
}

/// Probe the STABLE OS-handle identity of the acceptance root directory (N3A).
///
/// On Windows this reuses [`probe_volume_identity_windows`] for the volume part,
/// then opens the directory with `CreateFileW` (following reparse points) and
/// reads its `GetFileInformationByHandle` identity: the file index and the
/// handle-read volume serial. Any failure yields [`StableIdentityProbe::Failed`];
/// there is no fallback-to-allow.
pub fn probe_stable_root_identity(path: &Path) -> StableIdentityProbe {
    #[cfg(windows)]
    {
        probe_stable_root_identity_windows(path)
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        StableIdentityProbe::Failed(
            "stable root identity is only implemented on Windows".to_string()
        )
    }
}

#[cfg(windows)]
fn probe_stable_root_identity_windows(path: &Path) -> StableIdentityProbe {
    use std::os::windows::ffi::OsStrExt;

    // The volume part of the identity (reused, unchanged).
    let volume = match probe_volume_identity_windows(path) {
        VolumeProbe::Probed(v) => v,
        VolumeProbe::Failed(e) => return StableIdentityProbe::Failed(e),
    };

    let mut wide: Vec<u16> = path.as_os_str().encode_wide().collect();
    if wide.is_empty() {
        return StableIdentityProbe::Failed("empty path".to_string());
    }
    wide.push(0);

    let handle = unsafe {
        CreateFileW(
            wide.as_ptr(),
            FILE_READ_ATTRIBUTES,
            FILE_SHARE_ALL,
            std::ptr::null_mut(),
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS,
            std::ptr::null_mut(),
        )
    };
    if handle as isize == INVALID_HANDLE_VALUE {
        return StableIdentityProbe::Failed(format!(
            "CreateFileW failed for {path:?}: {}",
            std::io::Error::last_os_error()
        ));
    }

    // SAFETY: `ByHandleFileInformation` is POD; zeroing is a valid initial state
    // and the API fills every field on success.
    let mut info: ByHandleFileInformation = unsafe { std::mem::zeroed() };
    let ok = unsafe { GetFileInformationByHandle(handle, &mut info) };
    let close_rc = unsafe { CloseHandle(handle) };
    if ok == 0 {
        return StableIdentityProbe::Failed(format!(
            "GetFileInformationByHandle failed for {path:?}: {}",
            std::io::Error::last_os_error()
        ));
    }
    if close_rc == 0 {
        return StableIdentityProbe::Failed(format!(
            "CloseHandle failed for {path:?}: {}",
            std::io::Error::last_os_error()
        ));
    }

    let file_index = ((info.file_index_high as u64) << 32) | (info.file_index_low as u64);
    StableIdentityProbe::Probed(StableRootIdentity {
        volume,
        file_index,
        handle_volume_serial: info.volume_serial_number,
    })
}

// ---------------------------------------------------------------------------
// Rust startup subsystem policy (N2A)
// ---------------------------------------------------------------------------

/// Which startup policy applies to the Rust side.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StartupMode {
    /// The ordinary application. Every subsystem starts exactly as before.
    NormalStartup,
    /// The isolated acceptance runtime. Every Rust startup side effect is
    /// suppressed. Before N3B-2B1B this mode was UNREACHABLE as a running
    /// application (the `N1_INCOMPLETE` pre-start guard refused startup); with the
    /// transition it is reachable only for a fully validated acceptance startup
    /// in a feature-on build, and every invalid configuration still refuses.
    AcceptanceIsolatedStartup,
}

/// A pure, explicit decision for each Rust startup subsystem. `true` means
/// "start it exactly as the ordinary application does".
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RustStartupPolicy {
    /// Start the app-managed local text server child process. Reachability of
    /// its host-wide process kill too (see `host_wide_process_kill_reachable`).
    pub start_local_text_server: bool,
    /// Run the model warm-up dispatch at startup (install check + warm).
    pub start_model_warmup_at_startup: bool,
    /// Run the model health check / warm-up when the window regains focus.
    pub start_model_warmup_on_focus: bool,
    /// Start the periodic health monitor.
    pub start_health_monitor: bool,
    /// Start the scheduled-backup worker.
    pub start_scheduled_backups: bool,
    /// Auto-start the outbound messaging bot.
    pub start_messaging_bot: bool,
    /// Start the background ingestion pipeline (OCR, embeddings, vision).
    pub start_ingest_pipeline: bool,
    /// Reset orphaned ingest jobs to `queued` (a database mutation).
    pub reset_orphaned_ingest_jobs: bool,
    /// Bind the local API listener.
    pub start_local_api_listener: bool,
}

/// Derive the startup policy. Normal mode preserves every existing behaviour;
/// acceptance mode suppresses every listed subsystem.
pub fn rust_startup_policy(mode: StartupMode) -> RustStartupPolicy {
    match mode {
        StartupMode::NormalStartup => RustStartupPolicy {
            start_local_text_server: true,
            start_model_warmup_at_startup: true,
            start_model_warmup_on_focus: true,
            start_health_monitor: true,
            start_scheduled_backups: true,
            start_messaging_bot: true,
            start_ingest_pipeline: true,
            reset_orphaned_ingest_jobs: true,
            start_local_api_listener: true,
        },
        StartupMode::AcceptanceIsolatedStartup => RustStartupPolicy {
            start_local_text_server: false,
            start_model_warmup_at_startup: false,
            start_model_warmup_on_focus: false,
            start_health_monitor: false,
            start_scheduled_backups: false,
            start_messaging_bot: false,
            start_ingest_pipeline: false,
            reset_orphaned_ingest_jobs: false,
            start_local_api_listener: false,
        },
    }
}

/// Whether the eventual startup policy could reach a HOST-WIDE process kill.
///
/// The only host-wide termination in the Rust surface is the unconditional
/// `taskkill /F /IM` performed inside the local text server's start path, so
/// reachability is exactly `start_local_text_server`. Suppressing that
/// subsystem removes the host-wide kill from the acceptance path entirely.
pub fn host_wide_process_kill_reachable(policy: &RustStartupPolicy) -> bool {
    policy.start_local_text_server
}

// ---------------------------------------------------------------------------
// The ONE authoritative, process-scoped validated startup decision (N2B)
// ---------------------------------------------------------------------------

/// The result of the COMPLETE validated preflight, recorded once for the whole
/// process. This is the single source of truth every later consumer reads.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ValidatedStartup {
    /// Ordinary application. Every subsystem starts.
    Normal,
    /// Fully validated isolated acceptance startup. Suppressed until N3; the
    /// identity is carried so a use site can re-prove continuity.
    Acceptance {
        root: PathBuf,
        identity: VolumeIdentity,
        /// Stable OS-handle identity of the root directory (N3A).
        stable: StableRootIdentity,
    },
    /// The preflight refused. The process must not proceed.
    Refused { reason: String },
}

/// Process-scoped, set-once store of the authoritative decision. `OnceLock`
/// makes the decision immutable after the first record: a later, different call
/// cannot change it, so a stale or incomplete later input can never activate
/// acceptance.
static VALIDATED_STARTUP: OnceLock<ValidatedStartup> = OnceLock::new();

/// The ONLY constructor of [`ValidatedStartup::Acceptance`]. It consumes a
/// PURE preflight outcome, so acceptance can only be established by the fully
/// validated `AcceptancePreflightValid` (feature + exact marker + isolated root
/// + canonical paths + production non-overlap + fixed local volume identity).
pub fn decision_from_outcome(outcome: &PreflightOutcome) -> ValidatedStartup {
    match outcome {
        PreflightOutcome::NormalStartup => ValidatedStartup::Normal,
        PreflightOutcome::Refuse { reason } => ValidatedStartup::Refused {
            reason: reason.clone(),
        },
        PreflightOutcome::AcceptancePreflightValid { root, identity, stable } => {
            ValidatedStartup::Acceptance {
                root: root.clone(),
                identity: identity.clone(),
                stable: stable.clone(),
            }
        }
    }
}

/// Record the authoritative decision from the complete preflight. Set-once: the
/// FIRST recorded decision is immutable for the process lifetime.
pub fn record_authoritative_startup(outcome: &PreflightOutcome) -> &'static ValidatedStartup {
    VALIDATED_STARTUP.get_or_init(|| decision_from_outcome(outcome))
}

/// The authoritative decision. Before any record the safe, non-acceptance
/// default is [`ValidatedStartup::Normal`]: an unresolved decision can never
/// manufacture acceptance. In a running process the standard library has always
/// recorded the decision first (it is the first statement of `main()`).
pub fn authoritative_startup() -> &'static ValidatedStartup {
    VALIDATED_STARTUP.get_or_init(|| ValidatedStartup::Normal)
}

/// Map the authoritative decision to the Rust subsystem policy mode. Only a
/// fully validated [`ValidatedStartup::Acceptance`] suppresses subsystems; a
/// `Refused` decision is never a running state and never acceptance.
pub fn startup_mode_for(decision: &ValidatedStartup) -> StartupMode {
    match decision {
        ValidatedStartup::Acceptance { .. } => StartupMode::AcceptanceIsolatedStartup,
        ValidatedStartup::Normal | ValidatedStartup::Refused { .. } => StartupMode::NormalStartup,
    }
}

/// The startup mode for the Rust subsystem policy, read from the ONE
/// authoritative validated decision — NEVER re-derived from the marker or the
/// feature flag. Before the guard records a decision the mode is `NormalStartup`.
pub fn native_startup_mode() -> StartupMode {
    startup_mode_for(authoritative_startup())
}

/// The ONE policy every Rust startup site reads, so `.setup()` and the
/// window-focus handler cannot disagree about the decision.
pub fn current_startup_policy() -> RustStartupPolicy {
    rust_startup_policy(native_startup_mode())
}

/// True only for a fully validated acceptance startup (`ValidatedStartup::
/// Acceptance`). Read from the ONE authoritative decision, so a marker, a
/// feature flag or any other re-derivation cannot report acceptance. Used to
/// select acceptance-only runtime wiring (single-instance suppression, the
/// isolated WebView2 profile and the validated data root). In an ordinary
/// production process this is `false`, so none of that wiring changes.
pub fn acceptance_startup_active() -> bool {
    acceptance_active_for(authoritative_startup())
}

/// Pure acceptance predicate for a decision. Kept separate so the wiring is
/// testable without touching the process-global store.
pub fn acceptance_active_for(decision: &ValidatedStartup) -> bool {
    matches!(decision, ValidatedStartup::Acceptance { .. })
}

/// The isolated data root, taken ONLY from the fully validated acceptance
/// decision. `None` in normal production (where the existing resolver is
/// unchanged) and `None` for a refusal (which is never a running state). This is
/// the ONE source of the acceptance root: it is never re-read from
/// `GUNNARS_DATA_DIR` after preflight, so the environment cannot substitute a
/// different path once the root has been validated.
pub fn validated_acceptance_root() -> Option<PathBuf> {
    acceptance_root_of(authoritative_startup())
}

/// Pure acceptance-root extraction for a decision.
pub fn acceptance_root_of(decision: &ValidatedStartup) -> Option<PathBuf> {
    match decision {
        ValidatedStartup::Acceptance { root, .. } => Some(root.clone()),
        _ => None,
    }
}

/// The acceptance WebView2 profile path, always derived from the validated
/// acceptance root (never a fresh environment read).
pub fn acceptance_webview_profile(root: &Path) -> PathBuf {
    root.join("webview2")
}

/// The acceptance database path, derived ONLY from the validated acceptance root
/// (N3B-2A). Never a fresh environment read, so a later change to `GUNNARS_DB_PATH`
/// or `GUNNARS_DATA_DIR` cannot redirect the database to production between
/// preflight and `.setup()`.
///
/// This is byte-identical to what `paths::resolve_db_path` produces when the
/// resolved data root is `root` and `GUNNARS_DB_PATH` is absent — which acceptance
/// preflight requires — but it re-derives from the immutable decision instead of
/// re-reading the environment.
pub fn acceptance_db_path(root: &Path) -> PathBuf {
    root.join("database").join("gunnars.db")
}

/// The acceptance log directory, derived ONLY from the validated acceptance root.
pub fn acceptance_logs_dir(root: &Path) -> PathBuf {
    root.join("logs")
}

/// N3B-2B4A — the acceptance-only, machine-parseable native Save outcome.
///
/// `knowledgebase_generate_document` takes its acceptance-only branch when a
/// fully validated acceptance root exists. That branch previously recorded
/// NOTHING machine-readable, so a Save could only be evidenced by screenshots
/// plus operator attestation (the exact N3B-2B3 limitation). This type carries
/// the outcome of the ONE acceptance write so the external runner can read a
/// fact authored by the Rust command itself out of the isolated acceptance app
/// log.
///
/// It is acceptance-only BY CONSTRUCTION: it is produced only from the
/// acceptance branch of that command and is recorded only into
/// `acceptance_logs_dir(root)` — the validated root. Ordinary production mode
/// never constructs it, so the production Save contract and production logging
/// are unchanged.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AcceptanceSaveOutcome {
    /// The native write COMPLETED. Constructed only AFTER a successful write, so
    /// it can never be recorded for a refusal or a cancellation.
    Saved { bytes: usize, dest: PathBuf },
    /// The operator cancelled the native Save dialog (nothing was written).
    Cancelled { bytes: usize },
    /// The acceptance write was REFUSED (nothing was written).
    Refused { bytes: usize, reason: String },
}

impl AcceptanceSaveOutcome {
    /// The stable classification word used in the event line.
    pub fn outcome_word(&self) -> &'static str {
        match self {
            AcceptanceSaveOutcome::Saved { .. } => "saved",
            AcceptanceSaveOutcome::Cancelled { .. } => "cancelled",
            AcceptanceSaveOutcome::Refused { .. } => "refused",
        }
    }

    /// Whether the native write completed. `true` ONLY for `Saved`.
    pub fn written(&self) -> bool {
        matches!(self, AcceptanceSaveOutcome::Saved { .. })
    }

    /// The number of document bytes handed to the writer (for correlation).
    pub fn bytes(&self) -> usize {
        match self {
            AcceptanceSaveOutcome::Saved { bytes, .. }
            | AcceptanceSaveOutcome::Cancelled { bytes }
            | AcceptanceSaveOutcome::Refused { bytes, .. } => *bytes,
        }
    }
}

/// Bound a refusal reason so the event line stays ONE parseable record.
///
/// Newlines/quotes are neutralised and the string is cut on a CHARACTER
/// boundary (never a byte offset — Icelandic text is two bytes per vowel) to a
/// fixed bound. This function is deliberately applied to the refusal reason
/// only; it is never applied to — and the event never contains — document
/// content, base64, the encryption salt, credentials or production information.
fn sanitize_event_reason(reason: &str) -> String {
    let bounded: String = reason
        .chars()
        .map(|c| match c {
            '\r' | '\n' | '\t' => ' ',
            '"' => '\'',
            other => other,
        })
        .take(200)
        .collect();
    bounded.trim().to_string()
}

/// The ONE machine-parseable acceptance Save event line (PURE).
///
/// Contract (stable; consumed by the external runner):
///   `GNN_ACCEPT_SAVE v1 outcome=<saved|cancelled|refused> written=<true|false>
///    bytes=<n> dest="<absolute path or empty>" reason="<bounded reason or empty>"`
///
/// `written=true` appears only for `saved`. No field ever carries document
/// content, base64, the salt, credentials or production data.
pub fn acceptance_save_event_line(outcome: &AcceptanceSaveOutcome) -> String {
    let dest = match outcome {
        AcceptanceSaveOutcome::Saved { dest, .. } => dest.to_string_lossy().to_string(),
        AcceptanceSaveOutcome::Cancelled { .. } | AcceptanceSaveOutcome::Refused { .. } => {
            String::new()
        }
    };
    let reason = match outcome {
        AcceptanceSaveOutcome::Refused { reason, .. } => sanitize_event_reason(reason),
        _ => String::new(),
    };
    // Neutralise any quote in the path so the quoted field stays parseable.
    let dest = dest.replace('"', "'");
    format!(
        "GNN_ACCEPT_SAVE v1 outcome={} written={} bytes={} dest=\"{}\" reason=\"{}\"",
        outcome.outcome_word(),
        outcome.written(),
        outcome.bytes(),
        dest,
        reason
    )
}

/// Record the acceptance Save outcome into the isolated acceptance app log
/// (`<root>/logs/app.log`). Acceptance-only: the caller passes the VALIDATED
/// acceptance root, and this is only ever invoked from the acceptance branch of
/// `knowledgebase_generate_document`.
///
/// Best-effort and side-effect-free for the caller: a logging failure never
/// changes the returned Save result and never aborts the write.
pub fn record_acceptance_save_outcome(root: &Path, outcome: &AcceptanceSaveOutcome) {
    use std::io::Write;
    let line = acceptance_save_event_line(outcome);
    let dir = acceptance_logs_dir(root);
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    let path = dir.join("app.log");
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
    {
        let ts = chrono::Local::now().format("%Y-%m-%d %H:%M:%S");
        let _ = writeln!(file, "[{}] {}", ts, line);
    }
}

/// Which WebView2 profile the startup code must select (Checkpoint 2b-3B0-N3A).
///
/// The acceptance profile and the ordinary isolated profile are DIFFERENT
/// decisions. The acceptance one is deliberately NOT conditional on the
/// environment: an inherited `WEBVIEW2_USER_DATA_FOLDER` could name the stable
/// application's production profile, so a conditional branch would let the
/// acceptance instance reuse its credentials and localStorage instead of an
/// empty, temporary profile.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WebviewProfileChoice {
    /// Ordinary non-isolated startup: leave the environment untouched.
    Leave,
    /// Ordinary isolated startup: set the isolated profile only when no explicit
    /// setting is inherited (unchanged pre-N3A behaviour).
    Isolated,
    /// A fully validated acceptance startup: ALWAYS set the profile derived from
    /// the validated root, overriding any inherited setting.
    Acceptance,
}

/// The ONE pure WebView2 profile-selection decision (Checkpoint 2b-3B0-N3A).
///
/// The acceptance branch is FIRST and UNCONDITIONAL: an inherited
/// `WEBVIEW2_USER_DATA_FOLDER` must never select the profile for a validated
/// acceptance run. The validated acceptance profile therefore takes precedence
/// over any inherited setting. The ordinary isolated and non-isolated branches
/// preserve the existing behaviour exactly (an explicit
/// `WEBVIEW2_USER_DATA_FOLDER` is still respected when NOT in acceptance mode).
pub fn webview_profile_choice(
    acceptance_active: bool,
    isolated: bool,
    inherited_profile_present: bool,
) -> WebviewProfileChoice {
    if acceptance_active {
        WebviewProfileChoice::Acceptance
    } else if isolated && !inherited_profile_present {
        WebviewProfileChoice::Isolated
    } else {
        WebviewProfileChoice::Leave
    }
}

/// Pure continuity action: given a validated decision and a stable-identity
/// prober, decide whether startup may proceed. Only a validated Acceptance
/// decision re-probes; a Normal decision proceeds untouched. Any difference, or
/// a failed re-probe, is a refusal (exit 78). Kept pure so it is unit-testable
/// with injected probes.
pub fn continuity_action(
    decision: &ValidatedStartup,
    probe: StableIdentityProbeFn,
) -> StartupAction {
    match decision {
        ValidatedStartup::Acceptance { root, stable, .. } => {
            match root_stable_identity_continues(stable, &probe(root)) {
                Ok(()) => StartupAction::Proceed,
                Err(reason) => StartupAction::Exit {
                    code: REFUSE_EXIT_CODE,
                    reason,
                },
            }
        }
        ValidatedStartup::Normal | ValidatedStartup::Refused { .. } => StartupAction::Proceed,
    }
}

/// Adopt the validated acceptance root and RE-PROVE its stable identity before
/// any effectful startup side effect (Checkpoint 2b-3B0-N3A integration).
///
/// This is the N3 wiring of [`root_identity_continues`] /
/// [`root_stable_identity_continues`]: it runs immediately after
/// [`enforce_prestart_guard`] in `main()`. Since N3B-2B1B a fully validated
/// acceptance startup PROCEEDS past the guard, so this check is now REACHABLE
/// and is the independent continuity proof for exactly that case: a root that
/// was substituted, re-pointed or made unverifiable after preflight exits with
/// the same pre-start refusal code, before the Tauri builder, the database or
/// any subsystem. On the ordinary path it is a no-op.
pub fn assert_validated_root_continuity() {
    match continuity_action(authoritative_startup(), probe_stable_root_identity) {
        StartupAction::Proceed => {}
        StartupAction::Exit { code, reason } => {
            eprintln!(
                "[Acceptance] REFUSED (exit {}): acceptance root continuity check failed: {}",
                code, reason
            );
            std::process::exit(code);
        }
    }
}


/// The read-only status shape returned to the renderer.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct AcceptanceModeStatus {
    /// True only for a fully validated acceptance startup.
    pub active: bool,
    /// `"normal"` or `"acceptance"`.
    pub mode: String,
}

/// Map the authoritative decision to the status shape. Only a validated
/// acceptance decision is active; a refusal is never reported as acceptance.
pub fn acceptance_mode_status_pure(decision: &ValidatedStartup) -> AcceptanceModeStatus {
    match decision {
        ValidatedStartup::Acceptance { .. } => AcceptanceModeStatus {
            active: true,
            mode: "acceptance".to_string(),
        },
        ValidatedStartup::Normal | ValidatedStartup::Refused { .. } => AcceptanceModeStatus {
            active: false,
            mode: "normal".to_string(),
        },
    }
}

/// Read-only native acceptance status. Takes NO argument — it cannot set the
/// mode, mint authority, set environment variables, start services, expose
/// credentials or alter any record. It reads only the authoritative decision.
#[tauri::command]
pub fn acceptance_mode_status() -> AcceptanceModeStatus {
    acceptance_mode_status_pure(authoritative_startup())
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

        // Classify the TEMP volume only when the acceptance path is active, so
        // the ordinary startup path performs no Windows API call at all.
        let temp_volume = match &temp_root {
            Some(t) => classify_volume_of(t),
            None => VolumeClassification::ApiFailure(
                "system TEMP root was not resolved".to_string(),
            ),
        };

        // N2B: probe the TEMP volume IDENTITY only when the acceptance path is
        // active, so the ordinary startup path performs no Windows API call.
        let temp_identity = match &temp_root {
            Some(t) => probe_volume_identity(t),
            None => VolumeProbe::Failed("system TEMP root was not resolved".to_string()),
        };

        PreflightFacts {
            feature_enabled,
            marker,
            data_dir,
            db_path,
            temp_root,
            production_roots,
            env_error,
            temp_volume,
            root_volume_classifier: classify_volume_of,
            temp_identity,
            root_identity_probe: probe_volume_identity,
            root_stable_probe: probe_stable_root_identity,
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
///
/// N2B: the guard computes the complete preflight ONCE, records the ONE
/// authoritative decision, and acts on THAT decision — so the startup policy and
/// the read-only status command later read exactly the decision this guard made.
pub fn enforce_prestart_guard() {
    let facts = PreflightFacts::from_process();
    let outcome = preflight(&facts);
    let decision = record_authoritative_startup(&outcome);
    match startup_action_for(decision) {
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

// ---------------------------------------------------------------------------
// N3B-1: compile-time acceptance-feature provenance probe
// ---------------------------------------------------------------------------
//
// The operator launcher must prove that the exact development binary it is about
// to run was built WITH the `acceptance` Cargo feature. A debug path and exit
// code 78 are NOT proof: a feature-off binary with the marker present also exits
// 78, and a directory name proves nothing about a build. This probe answers that
// question from `cfg(feature = "acceptance")` alone — never from an environment
// variable, never from a marker, never from a file — and it runs at the native
// pre-start boundary, BEFORE the guard and BEFORE any subsystem, so it cannot
// advance application startup or activate acceptance mode.
//
// The probe is a process-argument path, not a Tauri command: it adds no
// model-accessible IPC surface and no production command.

/// The ONLY process argument that requests the readiness probe.
pub const PREFLIGHT_PROBE_ARG: &str = "--gnn-acceptance-probe";

/// The prefix every probe answer shares, so a malformed variant is recognisable
/// and cannot be mistaken for a valid answer.
pub const PREFLIGHT_PROBE_TOKEN_PREFIX: &str = "GNN_ACCEPTANCE_PROBE v1";

/// Exit code when the probe ran and the feature IS compiled in.
const PROBE_EXIT_PRESENT: i32 = 0;
/// Exit code when the probe ran and the feature is ABSENT. Deliberately not 78.
const PROBE_EXIT_ABSENT: i32 = 3;
/// Exit code for a malformed probe invocation. Deliberately not 78.
const PROBE_EXIT_MALFORMED: i32 = 4;

/// How a process argument list stands to the probe.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProbeRequest {
    /// No probe argument: ordinary startup continues unchanged.
    None,
    /// Exactly the one probe argument: answer feature provenance.
    Exact,
    /// A probe-looking but malformed invocation: refuse.
    Malformed,
}

/// Classify the process arguments. `args` includes argv[0]. The probe activates
/// only when the EXACT single probe argument is present. Any other argument that
/// shares the probe prefix but is not the exact flag, or the exact flag mixed
/// with other arguments, is a MALFORMED request and is refused — the launcher
/// never accepts a malformed answer.
pub fn classify_probe_request<S: AsRef<str>>(args: &[S]) -> ProbeRequest {
    let mut exact = false;
    let mut prefix_only = false;
    let mut other = false;
    for (i, raw) in args.iter().enumerate() {
        if i == 0 {
            continue; // argv[0] is the program path, never a probe argument
        }
        let a = raw.as_ref();
        if a == PREFLIGHT_PROBE_ARG {
            exact = true;
        } else if a.to_ascii_lowercase().starts_with("--gnn-acceptance-probe") {
            prefix_only = true;
        } else {
            other = true;
        }
    }
    if exact && !prefix_only && !other {
        ProbeRequest::Exact
    } else if exact || prefix_only {
        ProbeRequest::Malformed
    } else {
        ProbeRequest::None
    }
}

/// The probe's single-line answer. Depends ONLY on the compile-time feature.
pub fn feature_probe_token(feature_enabled: bool) -> String {
    if feature_enabled {
        format!("{PREFLIGHT_PROBE_TOKEN_PREFIX} present")
    } else {
        format!("{PREFLIGHT_PROBE_TOKEN_PREFIX} absent")
    }
}

/// The malformed-request answer.
pub fn malformed_probe_token() -> String {
    format!("{PREFLIGHT_PROBE_TOKEN_PREFIX} malformed")
}

/// Run the pre-start provenance probe if (and only if) the exact argument is
/// present. Returns the process exit code to use, or `None` when this is not a
/// probe invocation (ordinary startup continues).
///
/// SAFETY: it reads no environment variable, opens no file, creates no directory,
/// starts no database/model/provider/WebView2/logger/watcher, does not enter the
/// Tauri builder and does not set an acceptance decision. Its stdout answer is
/// derived solely from `cfg!(feature = "acceptance")`.
pub fn run_prestart_feature_probe<S: AsRef<str>>(args: &[S]) -> Option<i32> {
    match classify_probe_request(args) {
        ProbeRequest::None => None,
        ProbeRequest::Exact => {
            let feature = cfg!(feature = "acceptance");
            emit_probe_line(&feature_probe_token(feature));
            Some(if feature { PROBE_EXIT_PRESENT } else { PROBE_EXIT_ABSENT })
        }
        ProbeRequest::Malformed => {
            emit_probe_line(&malformed_probe_token());
            Some(PROBE_EXIT_MALFORMED)
        }
    }
}

/// Emit one probe line to stdout and flush it. stdout only — never the log file,
/// which would create directories under a resolved data root.
fn emit_probe_line(line: &str) {
    use std::io::Write;
    let stdout = std::io::stdout();
    let mut lock = stdout.lock();
    let _ = writeln!(lock, "{line}");
    let _ = lock.flush();
}

// ---------------------------------------------------------------------------
// N3B-1: acceptance-only Save-destination confinement
// ---------------------------------------------------------------------------
//
// `knowledgebase_generate_document` takes its destination from the operating
// system Save dialog and then writes it. In an ordinary production run that is
// the existing contract and is unchanged. In a fully validated acceptance run
// the destination must be confined to the validated acceptance root, must never
// overwrite an existing file, and must not be able to be redirected outside the
// root by a reparse point. The authority for the root comes ONLY from the
// authoritative validated startup decision — never from a renderer argument, an
// environment variable or a localStorage value.

/// The stable root identity recorded by the validated preflight, if this process
/// is a fully validated acceptance startup. `None` in ordinary production.
pub fn validated_acceptance_stable_identity() -> Option<StableRootIdentity> {
    match authoritative_startup() {
        ValidatedStartup::Acceptance { stable, .. } => Some(stable.clone()),
        _ => None,
    }
}

/// True when the two paths resolve to the same directory (canonicalized). A
/// non-existent or unresolvable path is never equal.
fn canonical_eq_dir(a: &Path, b: &Path) -> bool {
    match (std::fs::canonicalize(a), std::fs::canonicalize(b)) {
        (Ok(ca), Ok(cb)) => ca == cb,
        _ => false,
    }
}

/// Validate that `chosen` is a confinement-safe destination INSIDE the validated
/// acceptance `root`: a DIRECT child file of that root, on a local drive, with no
/// traversal, no UNC/verbatim/device prefix and no nested subdirectory. Returns
/// the validated destination. This is the lexical + canonical path decision; the
/// object-level guarantee against parent substitution is provided by
/// [`write_acceptance_document`]'s held root handle.
///
/// `root` must be the canonical validated root.
pub fn acceptance_destination_is_confined(root: &Path, chosen: &Path) -> Result<PathBuf, String> {
    if !chosen.is_absolute() {
        return Err(format!(
            "acceptance save destination must be an absolute path, got {:?}.",
            chosen
        ));
    }
    if let Err(reason) = classify_input_path(chosen) {
        return Err(format!("{reason} got {:?}.", chosen));
    }
    let parent = chosen.parent().ok_or_else(|| {
        format!(
            "acceptance save destination has no parent directory: {:?}.",
            chosen
        )
    })?;
    if !canonical_eq_dir(parent, root) {
        return Err(format!(
            "acceptance save destination must be a file DIRECTLY inside the \
             validated acceptance root ({:?}); got {:?}.",
            root, chosen
        ));
    }
    let name = chosen
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| {
            format!(
                "acceptance save destination has no usable file name: {:?}.",
                chosen
            )
        })?;
    if name.trim().is_empty() || name == "." || name == ".." {
        return Err(format!(
            "acceptance save destination has an invalid file name: {:?}.",
            chosen
        ));
    }
    Ok(chosen.to_path_buf())
}

/// Open-and-hold handle that PINS the validated acceptance root directory.
///
/// The share mode deliberately omits `FILE_SHARE_DELETE`, so while this handle is
/// alive the root directory cannot be renamed or deleted — i.e. its identity
/// cannot be substituted out from under the save. The handle's own OS identity
/// (`nFileIndexHigh:Low` and the handle-read volume serial) is verified against
/// the value the validated preflight recorded, both before and after the write.
#[cfg(windows)]
struct RootPin {
    handle: *mut core::ffi::c_void,
}

#[cfg(windows)]
impl RootPin {
    fn open(root: &Path) -> Result<RootPin, String> {
        use std::os::windows::ffi::OsStrExt;
        let mut wide: Vec<u16> = root.as_os_str().encode_wide().collect();
        if wide.is_empty() {
            return Err("the validated acceptance root path is empty".to_string());
        }
        wide.push(0);
        // FILE_SHARE_READ | FILE_SHARE_WRITE, deliberately NOT FILE_SHARE_DELETE.
        // The access mask adds FILE_ADD_FILE/FILE_TRAVERSE so this SAME handle can
        // be the `RootDirectory` for the handle-relative child create below; the
        // identity read still only needs FILE_READ_ATTRIBUTES.
        let handle = unsafe {
            CreateFileW(
                wide.as_ptr(),
                ROOT_PIN_ACCESS,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                std::ptr::null_mut(),
                OPEN_EXISTING,
                FILE_FLAG_BACKUP_SEMANTICS,
                std::ptr::null_mut(),
            )
        };
        if handle as isize == INVALID_HANDLE_VALUE {
            return Err(format!(
                "the validated acceptance root could not be pinned (opened): {}",
                std::io::Error::last_os_error()
            ));
        }
        Ok(RootPin { handle })
    }

    fn identity(&self) -> Result<(u64, u32), String> {
        let mut info: ByHandleFileInformation = unsafe { std::mem::zeroed() };
        let ok = unsafe { GetFileInformationByHandle(self.handle, &mut info) };
        if ok == 0 {
            return Err(format!(
                "the pinned acceptance root identity could not be read: {}",
                std::io::Error::last_os_error()
            ));
        }
        let file_index = ((info.file_index_high as u64) << 32) | (info.file_index_low as u64);
        Ok((file_index, info.volume_serial_number))
    }

    fn verify_continuity(&self, expected: &StableRootIdentity) -> Result<(), String> {
        let (file_index, serial) = self.identity()?;
        if file_index != expected.file_index {
            return Err(format!(
                "acceptance root directory identity changed since validation \
                 (file index {:#018x} -> {:#018x}) — refusing the save.",
                expected.file_index, file_index
            ));
        }
        if serial != expected.handle_volume_serial {
            return Err(format!(
                "acceptance root handle volume serial changed since validation \
                 ({} -> {}) — refusing the save.",
                expected.handle_volume_serial, serial
            ));
        }
        Ok(())
    }

    /// The pinned root's OS handle, used as the `RootDirectory` for the
    /// handle-relative child create.
    fn handle(&self) -> *mut core::ffi::c_void {
        self.handle
    }
}

#[cfg(windows)]
impl Drop for RootPin {
    fn drop(&mut self) {
        if !self.handle.is_null() && self.handle as isize != INVALID_HANDLE_VALUE {
            unsafe {
                CloseHandle(self.handle);
            }
        }
    }
}

// The save path is Windows-only in this checkpoint (the whole acceptance harness
// is Windows-only). A non-Windows build refuses rather than guessing.
#[cfg(not(windows))]
struct RootPin;

#[cfg(not(windows))]
impl RootPin {
    fn open(_root: &Path) -> Result<RootPin, String> {
        Err("acceptance save is only implemented on Windows".to_string())
    }
    fn verify_continuity(&self, _expected: &StableRootIdentity) -> Result<(), String> {
        Err("acceptance save is only implemented on Windows".to_string())
    }
    fn handle(&self) -> *mut core::ffi::c_void {
        std::ptr::null_mut()
    }
}

/// Create `leaf_name` as a NEW direct child of the directory `root_handle`
/// refers to, RELATIVE TO THAT HANDLE (N3B-2A).
///
/// This is the object-bound create: the object manager resolves `leaf_name`
/// against the directory OBJECT the handle refers to, so renaming or substituting
/// any ANCESTOR of the root between the pin and the create cannot redirect the
/// write. `FILE_CREATE` makes no-overwrite OS-enforced: an existing leaf fails and
/// is never opened or truncated. `leaf_name` must be a bare name (no separators,
/// no `.`/`..`); the caller's confinement check already guarantees this and this
/// primitive refuses independently as defence in depth.
#[cfg(windows)]
fn create_new_child_relative_to_root(
    root_handle: *mut core::ffi::c_void,
    leaf_name: &str,
) -> Result<std::fs::File, String> {
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::io::FromRawHandle;

    if root_handle.is_null() || root_handle as isize == INVALID_HANDLE_VALUE {
        return Err(
            "acceptance save refused: the pinned root handle is not usable".to_string(),
        );
    }
    if leaf_name.is_empty() || leaf_name == "." || leaf_name == ".." {
        return Err(format!(
            "acceptance save refused: the file name {:?} is not usable",
            leaf_name
        ));
    }
    if leaf_name.contains(['\\', '/', ':']) {
        return Err(format!(
            "acceptance save refused: the file name {:?} must be a bare name with no \
             directory separators",
            leaf_name
        ));
    }

    let mut name: Vec<u16> = std::ffi::OsStr::new(leaf_name).encode_wide().collect();
    // `UNICODE_STRING::length`/`maximum_length` are in BYTES. The trailing NUL is
    // part of the buffer but excluded from `length`.
    let name_len_bytes = (name.len() * 2) as u16;
    name.push(0);
    let max_len_bytes = (name.len() * 2) as u16;

    let mut unicode = UnicodeString {
        length: name_len_bytes,
        maximum_length: max_len_bytes,
        buffer: name.as_mut_ptr(),
    };
    let mut attrs = ObjectAttributes {
        length: std::mem::size_of::<ObjectAttributes>() as u32,
        root_directory: root_handle,
        object_name: &mut unicode,
        attributes: OBJ_CASE_INSENSITIVE,
        security_descriptor: std::ptr::null_mut(),
        security_quality_of_service: std::ptr::null_mut(),
    };
    let mut io_status: IoStatusBlock = unsafe { std::mem::zeroed() };
    let mut out_handle: *mut core::ffi::c_void = std::ptr::null_mut();

    let status = unsafe {
        NtCreateFile(
            &mut out_handle,
            GENERIC_WRITE_ACCESS | DELETE_ACCESS | SYNCHRONIZE_ACCESS | FILE_READ_ATTRIBUTES,
            &mut attrs,
            &mut io_status,
            std::ptr::null_mut(),
            FILE_ATTRIBUTE_NORMAL,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            FILE_CREATE,
            FILE_NON_DIRECTORY_FILE | FILE_SYNCHRONOUS_IO_NONALERT,
            std::ptr::null_mut(),
            0,
        )
    };
    if status < 0 {
        if status == STATUS_OBJECT_NAME_COLLISION {
            return Err(
                "refusing to overwrite an existing file in the acceptance root (the file \
                 already exists)."
                    .to_string(),
            );
        }
        // Fail closed: every other negative NTSTATUS is a refusal carrying the raw
        // status. There is no fallback to a pathname open.
        return Err(format!(
            "failed to create the new acceptance file (NTSTATUS {status:#010X}); existing \
             files are never overwritten"
        ));
    }
    if out_handle.is_null() || out_handle as isize == INVALID_HANDLE_VALUE {
        return Err("NtCreateFile reported success but produced no usable handle".to_string());
    }
    // Adopt the handle immediately so its lifetime is owned by exactly one `File`.
    Ok(unsafe { std::fs::File::from_raw_handle(out_handle) })
}

/// Non-Windows stub: the acceptance harness is Windows-only. Refuses rather than
/// guessing.
#[cfg(not(windows))]
fn create_new_child_relative_to_root(
    _root_handle: *mut core::ffi::c_void,
    _leaf_name: &str,
) -> Result<std::fs::File, String> {
    Err("acceptance save is only implemented on Windows".to_string())
}

/// Delete the file behind `file`'s OWN handle (N3B-2A cleanup).
///
/// Cleanup must never re-resolve a pathname: a path-based `remove_file` could
/// follow an ancestor substitution and delete an unrelated file. This marks the
/// exact file object the handle refers to for deletion; the object is removed
/// when the last handle (`file`) closes. A failure to set the disposition is
/// reported, never silently ignored.
#[cfg(windows)]
fn delete_open_file_by_handle(file: &std::fs::File) -> Result<(), String> {
    use std::os::windows::io::AsRawHandle;
    let mut info = FileDispositionInfo { delete_file: 1 };
    let ok = unsafe {
        SetFileInformationByHandle(
            file.as_raw_handle() as *mut core::ffi::c_void,
            FILE_DISPOSITION_INFO_CLASS,
            &mut info as *mut FileDispositionInfo as *mut core::ffi::c_void,
            std::mem::size_of::<FileDispositionInfo>() as u32,
        )
    };
    if ok == 0 {
        return Err(format!(
            "could not delete the acceptance file on its own handle: {}",
            std::io::Error::last_os_error()
        ));
    }
    Ok(())
}

/// Non-Windows stub.
#[cfg(not(windows))]
fn delete_open_file_by_handle(_file: &std::fs::File) -> Result<(), String> {
    Err("acceptance save is only implemented on Windows".to_string())
}

/// Write the acceptance document with EXCLUSIVE create-new semantics, confined to
/// the validated acceptance root and bound to the pinned root OBJECT (N3B-2A).
///
/// Order of operations — no create/truncate/write happens before validation:
///   1. confine `chosen` to a direct child of `root` (path comparison);
///   2. refuse an already-existing destination with structured evidence;
///   3. open and identity-verify the root handle (pin against rename/delete);
///   4. create the file RELATIVE TO THAT HANDLE with `FILE_CREATE` and write;
///   5. flush, re-verify root continuity, and only then report success;
///   6. clean up ONLY the file this call created, deleted on its OWN handle.
///
/// The create is handle-relative (not a pathname open), so an ancestor rename or
/// junction substitution between the pin and the create cannot redirect the write.
pub fn write_acceptance_document(
    root: &Path,
    expected: &StableRootIdentity,
    chosen: &Path,
    bytes: &[u8],
) -> Result<PathBuf, String> {
    let dest = acceptance_destination_is_confined(root, chosen)?;

    // The bare leaf name the handle-relative create will use. It is taken from the
    // confined destination, so it is a direct child of the validated root by
    // construction.
    let leaf = dest
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| {
            format!(
                "acceptance save destination has no usable file name: {:?}.",
                dest
            )
        })?
        .to_string();

    // Structured refusal BEFORE any open: an existing destination (including a
    // reparse point) is never overwritten. `FILE_CREATE` enforces this atomically
    // below as well; this check exists so the refusal carries a clear reason and
    // so no create happens at all.
    match std::fs::symlink_metadata(&dest) {
        Ok(_) => {
            return Err(format!(
                "refusing to overwrite an existing file in the acceptance root: {:?}.",
                dest
            ))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => {
            return Err(format!(
                "the acceptance save destination could not be inspected ({e}): {:?}.",
                dest
            ))
        }
    }

    // Pin the root: a held handle with no FILE_SHARE_DELETE, verified against the
    // validated identity, so the root itself cannot be renamed, deleted or
    // substituted while the write is in flight.
    let pin = RootPin::open(root)?;
    pin.verify_continuity(expected)?;

    // Create the file RELATIVE TO THE PINNED ROOT HANDLE. This is the fix for the
    // ancestor-substitution race: the create is bound to the directory OBJECT, not
    // to a re-walked pathname, and `FILE_CREATE` enforces no-overwrite in the OS.
    let mut file = create_new_child_relative_to_root(pin.handle(), &leaf)?;

    let write_result = (|| -> Result<(), String> {
        use std::io::Write;
        file.write_all(bytes)
            .map_err(|e| format!("failed to write the acceptance file: {e}"))?;
        file.sync_all()
            .map_err(|e| format!("failed to flush the acceptance file: {e}"))?;
        Ok(())
    })();

    match write_result {
        Ok(()) => {
            // Re-verify the pinned root's identity before claiming success, so a
            // substitution is never reported as a successful save.
            if let Err(e) = pin.verify_continuity(expected) {
                let _ = delete_open_file_by_handle(&file);
                return Err(e);
            }
            Ok(dest)
        }
        Err(e) => {
            // Clean up ONLY the file this call created, deleted on its OWN handle
            // (never a path-based remove that could follow a redirected ancestor).
            let _ = delete_open_file_by_handle(&file);
            Err(e)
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
            // Deterministic injected classifications; individual tests override.
            temp_volume: VolumeClassification::Fixed,
            root_volume_classifier: classify_fixed,
            // N2B: a default fixed-local identity on ONE synthetic volume, so a
            // valid root passes the identity gate; individual tests override.
            temp_identity: probe_both_fixed_value(),
            root_identity_probe: probe_fixed,
            // N3A: a default stable identity matching `stable_identity()`, so a
            // valid root passes the stable gate; individual tests override.
            root_stable_probe: probe_stable_ok,
        }
    }

    // Injected volume classifiers for the pure tests. Each ignores its path so a
    // test can assert one decision in isolation; the real Windows API classifier
    // is exercised by the integration tests below.
    fn classify_fixed(_: &Path) -> VolumeClassification {
        VolumeClassification::Fixed
    }
    fn classify_remote(_: &Path) -> VolumeClassification {
        VolumeClassification::Remote
    }
    fn classify_removable(_: &Path) -> VolumeClassification {
        VolumeClassification::Removable
    }
    fn classify_cdrom(_: &Path) -> VolumeClassification {
        VolumeClassification::Cdrom
    }
    fn classify_ramdisk(_: &Path) -> VolumeClassification {
        VolumeClassification::Ramdisk
    }
    fn classify_unknown(_: &Path) -> VolumeClassification {
        VolumeClassification::Unknown
    }
    fn classify_no_root_dir(_: &Path) -> VolumeClassification {
        VolumeClassification::NoRootDir
    }
    fn classify_api_failure(_: &Path) -> VolumeClassification {
        VolumeClassification::ApiFailure("simulated API failure".to_string())
    }

    // ── N2B injected identity probes ───────────────────────────────────────
    // A synthetic fixed-local volume identity. The GUID string is deliberately
    // NOT a real volume GUID; it is only compared for equality by the pure
    // decision.
    fn fixed_identity() -> VolumeIdentity {
        VolumeIdentity {
            mount_point: PathBuf::from("C:\\"),
            volume_guid: PathBuf::from("\\\\?\\Volume{00000000-0000-0000-0000-000000000001}\\"),
            serial: 0xABCD_1234,
            classification: VolumeClassification::Fixed,
        }
    }
    fn probe_both_fixed_value() -> VolumeProbe {
        VolumeProbe::Probed(fixed_identity())
    }
    fn probe_fixed(_: &Path) -> VolumeProbe {
        VolumeProbe::Probed(fixed_identity())
    }
    fn probe_different_volume(_: &Path) -> VolumeProbe {
        VolumeProbe::Probed(VolumeIdentity {
            mount_point: PathBuf::from("D:\\"),
            volume_guid: PathBuf::from("\\\\?\\Volume{00000000-0000-0000-0000-000000000002}\\"),
            serial: 0x0000_0001,
            classification: VolumeClassification::Fixed,
        })
    }
    fn probe_different_mount_same_guid(_: &Path) -> VolumeProbe {
        VolumeProbe::Probed(VolumeIdentity {
            mount_point: PathBuf::from("C:\\mnt\\"),
            volume_guid: fixed_identity().volume_guid,
            serial: fixed_identity().serial,
            classification: VolumeClassification::Fixed,
        })
    }
    fn probe_remote(_: &Path) -> VolumeProbe {
        VolumeProbe::Probed(VolumeIdentity {
            mount_point: PathBuf::from("Z:\\"),
            volume_guid: PathBuf::from("\\\\?\\Volume{00000000-0000-0000-0000-000000000003}\\"),
            serial: 0x0000_0003,
            classification: VolumeClassification::Remote,
        })
    }
    fn probe_api_failure(_: &Path) -> VolumeProbe {
        VolumeProbe::Failed("simulated probe failure".to_string())
    }

    // ── N3A injected stable-identity probes ────────────────────────────────
    // A synthetic stable identity using the same synthetic fixed volume.
    fn stable_identity() -> StableRootIdentity {
        StableRootIdentity {
            volume: fixed_identity(),
            file_index: 0x0000_0000_1234_5678,
            handle_volume_serial: 0xABCD_1234,
        }
    }
    fn probe_stable_ok(_: &Path) -> StableIdentityProbe {
        StableIdentityProbe::Probed(stable_identity())
    }
    fn probe_stable_changed_index(_: &Path) -> StableIdentityProbe {
        StableIdentityProbe::Probed(StableRootIdentity {
            file_index: 0x0000_0000_8765_4321,
            ..stable_identity()
        })
    }
    fn probe_stable_changed_serial(_: &Path) -> StableIdentityProbe {
        StableIdentityProbe::Probed(StableRootIdentity {
            handle_volume_serial: 0x0000_0001,
            ..stable_identity()
        })
    }
    fn probe_stable_changed_volume(_: &Path) -> StableIdentityProbe {
        StableIdentityProbe::Probed(StableRootIdentity {
            volume: VolumeIdentity {
                mount_point: PathBuf::from("D:\\"),
                volume_guid: PathBuf::from(
                    "\\\\?\\Volume{00000000-0000-0000-0000-000000000002}\\",
                ),
                serial: 0x0000_0001,
                classification: VolumeClassification::Fixed,
            },
            ..stable_identity()
        })
    }
    fn probe_stable_failed(_: &Path) -> StableIdentityProbe {
        StableIdentityProbe::Failed("simulated stable probe failure".to_string())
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
            PreflightOutcome::AcceptancePreflightValid { root, .. } => {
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

    // -- 16. N3B-2B1B transition: a validated decision follows the feature gate -

    #[test]
    fn valid_preflight_decision_follows_the_compile_time_feature_gate() {
        let dir = unique_temp_dir("n1-stop");
        let facts = facts_for_root(&dir.to_string_lossy(), canonical_temp(), vec![]);
        let outcome = preflight(&facts);
        let action = startup_action(&outcome);

        #[cfg(feature = "acceptance")]
        assert_eq!(
            action,
            StartupAction::Proceed,
            "with the acceptance feature compiled, a fully validated preflight must proceed"
        );

        #[cfg(not(feature = "acceptance"))]
        match action {
            StartupAction::Exit { reason, code } => {
                assert_eq!(code, REFUSE_EXIT_CODE);
                assert!(
                    reason.contains(CARGO_FEATURE_ACCEPTANCE),
                    "the feature-off refusal must name the missing feature: {reason}"
                );
            }
            other => {
                panic!("without the feature a validated decision must refuse, got {other:?}")
            }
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
            temp_volume: VolumeClassification::Fixed,
            root_volume_classifier: classify_fixed,
            temp_identity: probe_both_fixed_value(),
            root_identity_probe: probe_fixed,
            root_stable_probe: probe_stable_ok,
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
            temp_volume: VolumeClassification::Fixed,
            root_volume_classifier: classify_fixed,
            temp_identity: probe_both_fixed_value(),
            root_identity_probe: probe_fixed,
            root_stable_probe: probe_stable_ok,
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

    // -- 20. No application services start before the guard ----------------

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

    // -- 21. Windows volume-type safety (N2A) ------------------------------

    #[test]
    fn volume_fixed_local_is_accepted_for_both_temp_and_root() {
        assert!(
            volume_safety_outcome(&VolumeClassification::Fixed, &VolumeClassification::Fixed)
                .is_ok(),
            "a fixed local volume must be accepted for TEMP and the acceptance root"
        );
    }

    #[test]
    fn volume_remote_is_refused_on_root_and_on_temp() {
        let root_err =
            volume_safety_outcome(&VolumeClassification::Fixed, &VolumeClassification::Remote)
                .expect_err("a remote acceptance-root volume must be refused");
        assert!(
            root_err.to_lowercase().contains("remote"),
            "reason: {root_err}"
        );
        let temp_err =
            volume_safety_outcome(&VolumeClassification::Remote, &VolumeClassification::Fixed)
                .expect_err("a remote TEMP volume must be refused");
        assert!(
            temp_err.to_lowercase().contains("temp"),
            "reason: {temp_err}"
        );
    }

    #[test]
    fn volume_removable_cdrom_ramdisk_unknown_and_no_root_are_refused() {
        for (cls, needle) in [
            (VolumeClassification::Removable, "removable"),
            (VolumeClassification::Cdrom, "optical"),
            (VolumeClassification::Ramdisk, "RAM disk"),
            (VolumeClassification::Unknown, "unknown"),
            (VolumeClassification::NoRootDir, "no root directory"),
        ] {
            let err = volume_safety_outcome(&VolumeClassification::Fixed, &cls)
                .expect_err("non-fixed volume must be refused");
            assert!(
                err.to_lowercase().contains(&needle.to_lowercase()),
                "refusal for {cls:?} should mention {needle:?}, got {err}"
            );
        }
    }

    #[test]
    fn volume_api_failure_is_refused_not_defaulted_to_allow() {
        let temp_err = volume_safety_outcome(
            &VolumeClassification::ApiFailure("boom".to_string()),
            &VolumeClassification::Fixed,
        )
        .expect_err("an API failure on TEMP must be refused");
        assert!(
            temp_err.to_lowercase().contains("could not be classified"),
            "reason: {temp_err}"
        );
        let root_err = volume_safety_outcome(
            &VolumeClassification::Fixed,
            &VolumeClassification::ApiFailure("boom".to_string()),
        )
        .expect_err("an API failure on the root must be refused");
        assert!(
            root_err.to_lowercase().contains("could not be classified"),
            "reason: {root_err}"
        );
    }

    #[test]
    fn preflight_accepts_root_on_fixed_volume() {
        let dir = unique_temp_dir("vol-fixed");
        let facts = facts_for_root(&dir.to_string_lossy(), canonical_temp(), vec![]);
        assert!(
            matches!(preflight(&facts), PreflightOutcome::AcceptancePreflightValid { .. }),
            "a fixed-volume root must pass the volume gate"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn preflight_refuses_remote_root_volume() {
        let dir = unique_temp_dir("vol-remote");
        let mut facts = facts_for_root(&dir.to_string_lossy(), canonical_temp(), vec![]);
        facts.root_volume_classifier = classify_remote;
        assert_invalid(&facts, "remote");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn preflight_refuses_api_failure_root_volume() {
        let dir = unique_temp_dir("vol-api");
        let mut facts = facts_for_root(&dir.to_string_lossy(), canonical_temp(), vec![]);
        facts.root_volume_classifier = classify_api_failure;
        assert_invalid(&facts, "could not be classified");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn preflight_refuses_remote_temp_volume() {
        let dir = unique_temp_dir("vol-temp-remote");
        let mut facts = facts_for_root(&dir.to_string_lossy(), canonical_temp(), vec![]);
        facts.temp_volume = VolumeClassification::Remote;
        assert_invalid(&facts, "TEMP root is not on a proven fixed local volume");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn preflight_refuses_non_fixed_root_volumes_by_injected_classification() {
        for clserc in [
            classify_removable as VolumeClassifier,
            classify_cdrom,
            classify_ramdisk,
            classify_unknown,
            classify_no_root_dir,
        ] {
            let dir = unique_temp_dir("vol-nonfixed");
            let mut facts = facts_for_root(&dir.to_string_lossy(), canonical_temp(), vec![]);
            facts.root_volume_classifier = clserc;
            assert_invalid(&facts, "proven fixed local volume");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    // -- 22. Real Windows API evidence (integration) -----------------------

    #[cfg(windows)]
    #[test]
    fn real_windows_api_classifies_system_temp_volume() {
        // Integration evidence: the REAL GetVolumePathNameW + GetDriveTypeW run
        // against the canonical system TEMP. On the supported dev machine this is
        // a fixed local volume. A non-fixed result is reported truthfully rather
        // than masked.
        let temp = canonical_temp();
        let cls = classify_volume_of(&temp);
        assert!(
            !matches!(cls, VolumeClassification::ApiFailure(_)),
            "the real Windows API must classify the system TEMP without failing; got {cls:?}"
        );
        assert_eq!(
            cls,
            VolumeClassification::Fixed,
            "system TEMP must be a fixed local volume on this machine; got {cls:?}"
        );
    }

    #[cfg(windows)]
    #[test]
    fn real_windows_api_empty_path_fails_closed() {
        // A path the API cannot resolve must become ApiFailure, never a permissive
        // default.
        match classify_volume_of(Path::new("")) {
            VolumeClassification::ApiFailure(_) => {}
            other => panic!("an empty path must classify as ApiFailure, got {other:?}"),
        }
    }

    #[cfg(windows)]
    #[test]
    fn real_windows_api_fixed_temp_satisfies_the_pure_decision() {
        let temp = canonical_temp();
        let cls = classify_volume_of(&temp);
        assert!(
            volume_safety_outcome(&cls, &cls).is_ok(),
            "the real TEMP classification {cls:?} must satisfy the fixed-local decision"
        );
    }

    // -- 23. Rust startup suppression policy (N2A) -------------------------

    #[test]
    fn normal_startup_policy_starts_every_subsystem() {
        let p = rust_startup_policy(StartupMode::NormalStartup);
        assert!(p.start_local_text_server);
        assert!(p.start_model_warmup_at_startup);
        assert!(p.start_model_warmup_on_focus);
        assert!(p.start_health_monitor);
        assert!(p.start_scheduled_backups);
        assert!(p.start_messaging_bot);
        assert!(p.start_ingest_pipeline);
        assert!(p.reset_orphaned_ingest_jobs);
        assert!(p.start_local_api_listener);
        assert!(host_wide_process_kill_reachable(&p));
    }

    #[test]
    fn acceptance_startup_policy_suppresses_every_subsystem() {
        let p = rust_startup_policy(StartupMode::AcceptanceIsolatedStartup);
        assert!(!p.start_local_text_server, "local text server must be suppressed");
        assert!(!p.start_model_warmup_at_startup, "startup warm-up must be suppressed");
        assert!(!p.start_model_warmup_on_focus, "focus warm-up must be suppressed");
        assert!(!p.start_health_monitor, "health monitor must be suppressed");
        assert!(!p.start_scheduled_backups, "scheduled backups must be suppressed");
        assert!(!p.start_messaging_bot, "messaging bot must be suppressed");
        assert!(!p.start_ingest_pipeline, "ingest pipeline must be suppressed");
        assert!(!p.reset_orphaned_ingest_jobs, "orphan ingest reset must be suppressed");
        assert!(!p.start_local_api_listener, "local API listener must be suppressed");
    }

    #[test]
    fn acceptance_policy_removes_host_wide_process_kill_reachability() {
        let p = rust_startup_policy(StartupMode::AcceptanceIsolatedStartup);
        assert!(
            !host_wide_process_kill_reachable(&p),
            "the host-wide process kill must be unreachable in acceptance mode"
        );
    }

    #[test]
    fn normal_and_acceptance_policies_are_distinct() {
        assert_ne!(
            rust_startup_policy(StartupMode::NormalStartup),
            rust_startup_policy(StartupMode::AcceptanceIsolatedStartup)
        );
    }

    #[test]
    fn validated_acceptance_startup_follows_the_feature_gate() {
        // A valid root on a fixed, same-volume identity is a FULLY validated
        // acceptance decision. Since N3B-2B1B the action depends on the compiled
        // feature: proceed with it, refuse without it.
        let dir = unique_temp_dir("n2a-nostart");
        let facts = facts_for_root(&dir.to_string_lossy(), canonical_temp(), vec![]);
        let action = startup_action(&preflight(&facts));

        #[cfg(feature = "acceptance")]
        assert_eq!(
            action,
            StartupAction::Proceed,
            "a fully validated acceptance decision must proceed in a feature-on build"
        );

        #[cfg(not(feature = "acceptance"))]
        match action {
            StartupAction::Exit { code, .. } => assert_eq!(code, REFUSE_EXIT_CODE),
            other => panic!(
                "a validated decision must still refuse in a feature-off build, got {other:?}"
            ),
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn native_startup_mode_is_normal_in_this_build() {
        // The default build has the feature off; the policy must be Normal and
        // therefore must not alter ordinary startup.
        #[cfg(not(feature = "acceptance"))]
        assert_eq!(native_startup_mode(), StartupMode::NormalStartup);
        // In an acceptance-feature test build with no marker set, the decision is
        // still Normal (ValidateRoot requires the exact marker).
        #[cfg(feature = "acceptance")]
        {
            if std::env::var(ENV_ACCEPTANCE_MODE).as_deref() != Ok(ACCEPTANCE_MARKER_VALUE) {
                assert_eq!(native_startup_mode(), StartupMode::NormalStartup);
            }
        }
    }

    #[test]
    fn main_rs_gates_every_startup_site_by_the_policy() {
        let main_src = include_str!("main.rs");
        assert!(
            main_src.contains("current_startup_policy"),
            "main.rs must read the ONE Rust startup policy (current_startup_policy)"
        );
        // N2B: setup() and the focus handler must use the SAME decision — a
        // single `current_startup_policy()` read — and must not each re-derive it
        // from the marker/feature.
        assert_eq!(
            main_src.matches("acceptance::current_startup_policy()").count(),
            2,
            "both the setup() site and the window-focus site must read the SAME \
             current_startup_policy() decision"
        );
        assert!(
            !main_src.contains("acceptance::native_startup_mode()"),
            "main.rs must not re-derive the mode; it reads current_startup_policy()"
        );
        assert!(
            !main_src.contains("acceptance::rust_startup_policy("),
            "main.rs must not rebuild the policy per site"
        );
        for field in [
            "start_local_text_server",
            "start_model_warmup_at_startup",
            "start_model_warmup_on_focus",
            "start_health_monitor",
            "start_scheduled_backups",
            "start_messaging_bot",
            "start_ingest_pipeline",
            "reset_orphaned_ingest_jobs",
            "start_local_api_listener",
        ] {
            assert!(
                main_src.contains(field),
                "main.rs must gate a startup call site with the policy field `{field}`"
            );
        }
    }

    // -- 24. N2B: ONE authoritative validated startup decision ----------------

    #[test]
    fn marker_only_cannot_establish_acceptance() {
        // Feature ON + exact marker + NO isolated root: the preflight refuses, so
        // the decision can never be Acceptance. A marker-only query (the old
        // `native_startup_mode`) must not authorise acceptance suppression.
        let mut facts = facts_for_root("", canonical_temp(), vec![]);
        facts.marker = Some(ACCEPTANCE_MARKER_VALUE.to_string());
        let decision = decision_from_outcome(&preflight(&facts));
        assert_eq!(startup_mode_for(&decision), StartupMode::NormalStartup);
        assert!(
            !matches!(decision, ValidatedStartup::Acceptance { .. }),
            "a marker alone must not establish acceptance"
        );
        // Same for an invalid root and a malformed marker.
        let dir = unique_temp_dir("n2b-marker-only");
        let valid = facts_for_root(&dir.to_string_lossy(), canonical_temp(), vec![]);
        let mut malformed = valid.clone();
        malformed.marker = Some("true".to_string());
        assert!(!matches!(
            decision_from_outcome(&preflight(&malformed)),
            ValidatedStartup::Acceptance { .. }
        ));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn validated_preflight_establishes_trusted_acceptance_decision() {
        let dir = unique_temp_dir("n2b-valid");
        let facts = facts_for_root(&dir.to_string_lossy(), canonical_temp(), vec![]);
        let outcome = preflight(&facts);
        let decision = decision_from_outcome(&outcome);
        match &decision {
            ValidatedStartup::Acceptance { root, identity, stable } => {
                assert_eq!(root, &canonical_of(&dir));
                assert_eq!(identity.classification, VolumeClassification::Fixed);
                assert!(!identity.volume_guid.as_os_str().is_empty());
                // N3A: the stable directory identity is carried alongside the
                // volume identity in the validated decision.
                assert_eq!(stable.file_index, stable_identity().file_index);
                assert_eq!(stable.volume.volume_guid, identity.volume_guid);
            }
            other => panic!("expected a validated acceptance decision, got {other:?}"),
        }
        assert_eq!(
            startup_mode_for(&decision),
            StartupMode::AcceptanceIsolatedStartup,
            "a fully validated preflight must select acceptance suppression"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn invalid_preflight_cannot_establish_acceptance_decision() {
        // Missing root, non-empty root, production-root overlap, and a remote
        // root volume must ALL produce a refusal decision, never acceptance.
        let missing = {
            let mut f = facts_for_root("", canonical_temp(), vec![]);
            f.marker = Some(ACCEPTANCE_MARKER_VALUE.to_string());
            f
        };
        let different_volume = {
            let dir = unique_temp_dir("n2b-bad-vol");
            let mut f = facts_for_root(&dir.to_string_lossy(), canonical_temp(), vec![]);
            f.root_identity_probe = probe_different_volume;
            f
        };
        let remote = {
            let dir = unique_temp_dir("n2b-bad-remote");
            let mut f = facts_for_root(&dir.to_string_lossy(), canonical_temp(), vec![]);
            f.temp_identity = probe_remote(&PathBuf::from("Z:\\"));
            f
        };
        for facts in [missing, different_volume, remote] {
            let decision = decision_from_outcome(&preflight(&facts));
            assert!(
                !matches!(decision, ValidatedStartup::Acceptance { .. }),
                "an invalid preflight must not establish acceptance: {decision:?}"
            );
            assert_eq!(startup_mode_for(&decision), StartupMode::NormalStartup);
        }
    }

    #[test]
    fn authoritative_decision_is_set_once_and_immutable() {
        // First record wins. A later, different record cannot change it, so a
        // stale/incomplete later input can never activate acceptance.
        let first = record_authoritative_startup(&PreflightOutcome::NormalStartup);
        assert_eq!(first, &ValidatedStartup::Normal);
        let dir = unique_temp_dir("n2b-setonce");
        let valid = facts_for_root(&dir.to_string_lossy(), canonical_temp(), vec![]);
        let later = record_authoritative_startup(&preflight(&valid));
        assert_eq!(
            later,
            &ValidatedStartup::Normal,
            "the first recorded decision must be immutable for the process lifetime"
        );
        assert_eq!(authoritative_startup(), &ValidatedStartup::Normal);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn native_startup_mode_reads_the_stored_decision_not_the_marker() {
        let src = include_str!("acceptance.rs");
        let prod = src.split("#[cfg(test)]").next().unwrap_or("");
        // Extract the body of the mode-selection function and prove it no longer
        // consults the marker or the feature flag.
        let start = prod
            .find("pub fn native_startup_mode")
            .expect("native_startup_mode must exist");
        let rest = &prod[start..];
        let end = rest[1..].find("\npub fn ").map(|i| i + 1).unwrap_or(rest.len());
        let body = &rest[..end];
        assert!(
            body.contains("authoritative_startup()"),
            "native_startup_mode must read the authoritative stored decision"
        );
        assert!(
            !body.contains("std::env::var") && !body.contains("cfg!(feature"),
            "native_startup_mode must not re-derive from the marker or the feature flag"
        );
    }

    // -- 25. N2B: Windows volume identity ------------------------------------

    #[test]
    fn volume_identity_same_fixed_volume_is_accepted() {
        let id = volume_identity_safety_outcome(&probe_both_fixed_value(), &probe_both_fixed_value())
            .expect("the same fixed local volume must be accepted");
        assert_eq!(id.classification, VolumeClassification::Fixed);
    }

    #[test]
    fn volume_identity_mismatch_is_refused() {
        let err = volume_identity_safety_outcome(&probe_both_fixed_value(), &probe_different_volume(&PathBuf::from("D:\\")))
            .expect_err("a different volume GUID must be refused");
        assert!(
            err.to_lowercase().contains("same volume"),
            "reason: {err}"
        );
    }

    #[test]
    fn volume_identity_mount_point_change_is_refused() {
        let err = volume_identity_safety_outcome(
            &probe_both_fixed_value(),
            &probe_different_mount_same_guid(&PathBuf::from("C:\\mnt\\")),
        )
        .expect_err("a different mount point must be refused");
        assert!(err.to_lowercase().contains("mount point"), "reason: {err}");
    }

    #[test]
    fn volume_identity_api_failure_is_refused_not_defaulted_to_allow() {
        let err = volume_identity_safety_outcome(&probe_both_fixed_value(), &probe_api_failure(&PathBuf::from("C:\\")))
            .expect_err("a failed identity probe must be refused");
        assert!(err.to_lowercase().contains("could not be established"), "reason: {err}");
        let err2 = volume_identity_safety_outcome(&probe_api_failure(&PathBuf::from("C:\\")), &probe_both_fixed_value())
            .expect_err("a failed TEMP identity probe must be refused");
        assert!(err2.to_lowercase().contains("could not be established"), "reason: {err2}");
    }

    #[test]
    fn volume_identity_remote_root_is_refused() {
        let err = volume_identity_safety_outcome(&probe_both_fixed_value(), &probe_remote(&PathBuf::from("Z:\\")))
            .expect_err("a remote root volume must be refused");
        assert!(err.to_lowercase().contains("fixed local volume"), "reason: {err}");
    }

    #[test]
    fn preflight_refuses_a_different_root_volume_identity() {
        let dir = unique_temp_dir("n2b-diff-vol");
        let mut facts = facts_for_root(&dir.to_string_lossy(), canonical_temp(), vec![]);
        // Classification gate passes; the identity gate must refuse.
        facts.root_identity_probe = probe_different_volume;
        assert_invalid(&facts, "same volume");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn root_identity_continuity_is_enforced() {
        let expected = fixed_identity();
        assert!(root_identity_continues(&expected, &probe_both_fixed_value()).is_ok());
        let changed = probe_different_volume(&PathBuf::from("D:\\"));
        assert!(
            root_identity_continues(&expected, &changed)
                .expect_err("a changed volume must be refused")
                .to_lowercase()
                .contains("changed"),
        );
        let failed = probe_api_failure(&PathBuf::from("C:\\"));
        assert!(root_identity_continues(&expected, &failed).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn real_windows_api_probes_temp_volume_identity() {
        let temp = canonical_temp();
        match probe_volume_identity(&temp) {
            VolumeProbe::Probed(id) => {
                assert_eq!(id.classification, VolumeClassification::Fixed);
                assert!(
                    id.volume_guid.as_os_str().to_string_lossy().starts_with("\\\\?\\Volume"),
                    "the volume GUID path must be the \\\\?\\Volume form, got {:?}",
                    id.volume_guid
                );
                assert!(!id.mount_point.as_os_str().is_empty());
                // The real desktop TEMP satisfies the identity decision against
                // itself (the same volume).
                assert!(
                    volume_identity_safety_outcome(
                        &VolumeProbe::Probed(id.clone()),
                        &VolumeProbe::Probed(id)
                    )
                    .is_ok()
                );
            }
            VolumeProbe::Failed(e) => panic!("the real Windows API must probe the TEMP volume: {e}"),
        }
    }

    // -- 25b. N3A: stable OS-handle root identity + continuity wiring --------

    #[test]
    fn stable_identity_same_value_is_accepted() {
        let expected = stable_identity();
        assert!(root_stable_identity_continues(&expected, &probe_stable_ok(&PathBuf::from("C:\\"))).is_ok());
    }

    #[test]
    fn stable_identity_changed_file_index_is_refused() {
        let expected = stable_identity();
        let err = root_stable_identity_continues(
            &expected,
            &probe_stable_changed_index(&PathBuf::from("C:\\")),
        )
        .expect_err("a changed directory file index must be refused");
        assert!(err.to_lowercase().contains("directory identity changed"), "reason: {err}");
    }

    #[test]
    fn stable_identity_changed_handle_serial_is_refused() {
        let expected = stable_identity();
        let err = root_stable_identity_continues(
            &expected,
            &probe_stable_changed_serial(&PathBuf::from("C:\\")),
        )
        .expect_err("a changed handle volume serial must be refused");
        assert!(err.to_lowercase().contains("serial changed"), "reason: {err}");
    }

    #[test]
    fn stable_identity_changed_volume_is_refused() {
        let expected = stable_identity();
        let err = root_stable_identity_continues(
            &expected,
            &probe_stable_changed_volume(&PathBuf::from("C:\\")),
        )
        .expect_err("a changed volume identity must be refused");
        assert!(err.to_lowercase().contains("volume identity changed"), "reason: {err}");
    }

    #[test]
    fn stable_identity_probe_failure_is_refused_not_defaulted_to_allow() {
        let expected = stable_identity();
        let err = root_stable_identity_continues(&expected, &probe_stable_failed(&PathBuf::from("C:\\")))
            .expect_err("a failed stable re-probe must be refused");
        assert!(err.to_lowercase().contains("could not be re-established"), "reason: {err}");
    }

    #[test]
    fn preflight_refuses_when_stable_probe_fails() {
        let dir = unique_temp_dir("n3a-stable-fail");
        let mut facts = facts_for_root(&dir.to_string_lossy(), canonical_temp(), vec![]);
        facts.root_stable_probe = probe_stable_failed;
        assert_invalid(&facts, "stable identity could not be established");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn preflight_carries_the_stable_identity_in_the_validated_decision() {
        let dir = unique_temp_dir("n3a-stable-carried");
        let facts = facts_for_root(&dir.to_string_lossy(), canonical_temp(), vec![]);
        let decision = decision_from_outcome(&preflight(&facts));
        match decision {
            ValidatedStartup::Acceptance { stable, .. } => {
                assert_eq!(stable.file_index, stable_identity().file_index);
            }
            other => panic!("expected acceptance, got {other:?}"),
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn continuity_action_proceeds_only_when_the_root_is_unchanged() {
        let dir = unique_temp_dir("n3a-continuity");
        let facts = facts_for_root(&dir.to_string_lossy(), canonical_temp(), vec![]);
        let decision = decision_from_outcome(&preflight(&facts));

        // Unchanged stable identity: proceed.
        assert_eq!(continuity_action(&decision, probe_stable_ok), StartupAction::Proceed);
        // Changed directory identity: refuse with the pre-start code.
        match continuity_action(&decision, probe_stable_changed_index) {
            StartupAction::Exit { code, .. } => assert_eq!(code, REFUSE_EXIT_CODE),
            other => panic!("a changed root must refuse, got {other:?}"),
        }
        // Failed re-probe: refuse.
        match continuity_action(&decision, probe_stable_failed) {
            StartupAction::Exit { code, .. } => assert_eq!(code, REFUSE_EXIT_CODE),
            other => panic!("a failed re-probe must refuse, got {other:?}"),
        }
        // A Normal decision is a no-op even if the probe would fail.
        assert_eq!(
            continuity_action(&ValidatedStartup::Normal, probe_stable_failed),
            StartupAction::Proceed
        );
        assert_eq!(
            continuity_action(
                &ValidatedStartup::Refused { reason: "x".to_string() },
                probe_stable_failed
            ),
            StartupAction::Proceed
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn acceptance_root_and_activity_read_only_the_validated_decision() {
        let dir = unique_temp_dir("n3a-root-source");
        let facts = facts_for_root(&dir.to_string_lossy(), canonical_temp(), vec![]);
        let decision = decision_from_outcome(&preflight(&facts));
        assert!(acceptance_active_for(&decision));
        assert_eq!(acceptance_root_of(&decision), Some(canonical_of(&dir)));
        // Normal and Refused never yield a root or activity.
        assert!(!acceptance_active_for(&ValidatedStartup::Normal));
        assert_eq!(acceptance_root_of(&ValidatedStartup::Normal), None);
        let refused = ValidatedStartup::Refused { reason: "x".to_string() };
        assert!(!acceptance_active_for(&refused));
        assert_eq!(acceptance_root_of(&refused), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn continuity_wiring_uses_the_validated_decision() {
        let src = include_str!("acceptance.rs");
        let prod = src.split("#[cfg(test)]").next().unwrap_or("");
        // The integration is wired from the authoritative decision, not the env.
        // Since N3B-2B1B it is REACHABLE (a validated startup proceeds past the
        // guard), so the re-probe must still read only the validated decision.
        assert!(prod.contains("pub fn assert_validated_root_continuity()"));
        assert!(prod.contains("continuity_action(authoritative_startup(), probe_stable_root_identity)"));
        // No environment re-interpretation on the continuity path.
        let start = prod
            .find("pub fn continuity_action(")
            .expect("continuity_action must exist");
        let rest = &prod[start..];
        let end = rest[1..].find("\npub fn ").map(|i| i + 1).unwrap_or(rest.len());
        let body = &rest[..end];
        assert!(!body.contains("std::env::var"));
        assert!(!body.contains("GUNNARS_DATA_DIR"));
    }

    #[test]
    fn stable_probe_declares_no_write_access_and_no_host_wide_kill() {
        let src = include_str!("acceptance.rs");
        let prod = src.split("#[cfg(test)]").next().unwrap_or("");
        // The directory IDENTITY probe opens read-attributes-only. Scope this to
        // the probe function itself: N3B-2A adds a separate WRITE path
        // (`create_new_child_relative_to_root`) to this module, so a blanket
        // "no write access anywhere" assertion would now be false and misleading.
        let start = prod
            .find("fn probe_stable_root_identity_windows")
            .expect("the stable probe must exist");
        let rest = &prod[start..];
        let end = rest[1..].find("\n}").map(|i| i + 1).unwrap_or(rest.len());
        let body = &rest[..end];
        assert!(body.contains("FILE_READ_ATTRIBUTES"));
        assert!(
            !body.contains("GENERIC_WRITE") && !body.contains("DELETE"),
            "the directory identity probe must request no write/delete access"
        );
        assert!(
            !body.contains("NtCreateFile"),
            "the directory identity probe must not create anything"
        );
        // The module never spawns a process, so it cannot reach a host-wide
        // process kill by any construct (not merely by a token a doc comment may
        // legitimately mention — `host_wide_process_kill_reachable` asserts the
        // policy property directly).
        assert!(!prod.contains("std::process::Command"));
    }

    // -- 26. N2B: read-only status command -----------------------------------

    #[test]
    fn acceptance_mode_status_reads_the_trusted_decision() {
        let acc = ValidatedStartup::Acceptance {
            root: PathBuf::from("C:\\Temp\\gn"),
            identity: fixed_identity(),
            stable: stable_identity(),
        };
        let s = acceptance_mode_status_pure(&acc);
        assert_eq!(s.active, true);
        assert_eq!(s.mode, "acceptance");
        let n = acceptance_mode_status_pure(&ValidatedStartup::Normal);
        assert_eq!((n.active, n.mode.as_str()), (false, "normal"));
        // A refusal is never reported as acceptance.
        let r = acceptance_mode_status_pure(&ValidatedStartup::Refused {
            reason: "x".to_string(),
        });
        assert_eq!((r.active, r.mode.as_str()), (false, "normal"));

        // Source: the command reads the authoritative decision, not the env.
        let src = include_str!("acceptance.rs");
        let prod = src.split("#[cfg(test)]").next().unwrap_or("");
        let start = prod
            .find("pub fn acceptance_mode_status()")
            .expect("the command must exist");
        let rest = &prod[start..];
        let end = rest[1..].find("\n}").map(|i| i + 2).unwrap_or(rest.len());
        let body = &rest[..end];
        assert!(body.contains("authoritative_startup()"));
        assert!(!body.contains("std::env::var"));
    }

    #[test]
    fn normal_production_status_is_inactive() {
        // The guard has not run in the unit-test process, so the store holds the
        // safe Normal default and the status is inactive.
        let s = acceptance_mode_status();
        assert!(!s.active);
        assert_eq!(s.mode, "normal");
    }

    #[test]
    fn status_command_takes_no_argument_and_cannot_set_mode() {
        let src = include_str!("acceptance.rs");
        let prod = src.split("#[cfg(test)]").next().unwrap_or("");
        assert!(
            prod.contains("pub fn acceptance_mode_status() -> AcceptanceModeStatus"),
            "the status command must take NO argument"
        );
        // No setter/mutator may exist for the authoritative decision other than
        // the single set-once recorder.
        assert!(
            !prod.contains("fn set_acceptance_mode") && !prod.contains("fn activate_acceptance"),
            "there must be no mode-setting entry point"
        );
    }

    #[test]
    fn a_validated_acceptance_decision_follows_the_feature_gate() {
        let dir = unique_temp_dir("n2b-n1");
        let facts = facts_for_root(&dir.to_string_lossy(), canonical_temp(), vec![]);
        let decision = decision_from_outcome(&preflight(&facts));
        assert!(matches!(decision, ValidatedStartup::Acceptance { .. }));

        #[cfg(feature = "acceptance")]
        assert_eq!(
            startup_action_for(&decision),
            StartupAction::Proceed,
            "with the feature compiled a validated acceptance decision must proceed"
        );

        #[cfg(not(feature = "acceptance"))]
        match startup_action_for(&decision) {
            StartupAction::Exit { code, reason } => {
                assert_eq!(code, REFUSE_EXIT_CODE);
                assert!(reason.contains(CARGO_FEATURE_ACCEPTANCE), "reason: {reason}");
            }
            other => {
                panic!("without the feature a validated decision must refuse, got {other:?}")
            }
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A SYNTHETIC `ValidatedStartup::Acceptance` — constructed directly, never via
    /// the preflight — must NOT bypass the guard in a feature-off build. No
    /// environment input can reach this arm without the feature; the test proves
    /// the `cfg!` backstop, not a reachable production path.
    #[cfg(not(feature = "acceptance"))]
    #[test]
    fn synthetic_acceptance_decision_cannot_bypass_the_guard_without_the_feature() {
        let decision = ValidatedStartup::Acceptance {
            root: PathBuf::from("C:\\Temp\\gn-synthetic"),
            identity: fixed_identity(),
            stable: stable_identity(),
        };
        match startup_action_for(&decision) {
            StartupAction::Exit { code, reason } => {
                assert_eq!(code, REFUSE_EXIT_CODE);
                assert!(reason.contains(CARGO_FEATURE_ACCEPTANCE), "reason: {reason}");
            }
            other => panic!(
                "a synthetic acceptance decision must not proceed without the feature, got {other:?}"
            ),
        }
    }

    /// The mirror in a feature-on build: a synthetic `Acceptance` decision (which a
    /// real process can only obtain through the full preflight) proceeds — proving
    /// the arm's positive branch is feature-gated.
    #[cfg(feature = "acceptance")]
    #[test]
    fn synthetic_acceptance_decision_proceeds_with_the_feature() {
        let decision = ValidatedStartup::Acceptance {
            root: PathBuf::from("C:\\Temp\\gn-synthetic"),
            identity: fixed_identity(),
            stable: stable_identity(),
        };
        assert_eq!(startup_action_for(&decision), StartupAction::Proceed);
    }

    #[test]
    fn startup_action_for_reads_no_environment_and_uses_one_feature_gate() {
        let src = include_str!("acceptance.rs");
        let prod = src.split("#[cfg(test)]").next().unwrap_or("");
        let start = prod
            .find("pub fn startup_action_for")
            .expect("startup_action_for must exist");
        let rest = &prod[start..];
        // Bound to this function's own top-level closing brace (`\n}\n`), not the
        // next `pub fn`, so the FOLLOWING function's doc comment is not included.
        let end = rest[1..].find("\n}\n").map(|i| i + 2).unwrap_or(rest.len());
        let body = &rest[..end];
        assert!(
            !body.contains("std::env")
                && !body.contains("GNN_ACCEPTANCE_MODE")
                && !body.contains("GUNNARS_"),
            "startup_action_for must add no environment read or marker/root variable"
        );
        // The compiled feature is the ONLY build-dependent input to this mapping.
        assert!(
            body.contains("cfg!(feature = \"acceptance\")"),
            "the acceptance arm must gate on the compile-time feature"
        );
    }

    /// Proof of the UNIQUE authoritative Acceptance decision path: production code
    /// constructs `ValidatedStartup::Acceptance { .. }` in exactly ONE place, and
    /// that place is inside `decision_from_outcome`, whose only input is a fully
    /// validated `PreflightOutcome::AcceptancePreflightValid`.
    #[test]
    fn validated_acceptance_has_exactly_one_production_constructor() {
        let src = include_str!("acceptance.rs");
        let prod = src.split("#[cfg(test)]").next().unwrap_or("").replace("\r\n", "\n");
        let fn_start = prod
            .find("pub fn decision_from_outcome")
            .expect("decision_from_outcome must exist");
        let after = &prod[fn_start..];
        let next_fn = after[1..].find("\npub fn ").map(|i| i + 1).unwrap_or(after.len());
        let body = &after[..next_fn];
        assert_eq!(
            body.matches("ValidatedStartup::Acceptance {\n").count(),
            1,
            "decision_from_outcome must be the ONLY production constructor of ValidatedStartup::Acceptance"
        );
        assert_eq!(
            prod.matches("ValidatedStartup::Acceptance {\n").count(),
            1,
            "no second production constructor of ValidatedStartup::Acceptance may exist"
        );
    }

    #[test]
    fn current_startup_policy_is_normal_without_a_recorded_decision() {
        let p = current_startup_policy();
        assert_eq!(p, rust_startup_policy(StartupMode::NormalStartup));
    }

    #[test]
    fn release_exclusion_remains_effective_for_n2b() {
        // The secondary compile_error! guard must survive N2B unchanged.
        let src = include_str!("acceptance.rs");
        let prod = src.split("#[cfg(test)]").next().unwrap_or("");
        assert!(prod.contains("compile_error!"));
        assert!(prod.contains("not(debug_assertions)"));
        let build = include_str!("../build.rs");
        assert!(build.contains("CARGO_FEATURE_ACCEPTANCE"));
    }

    // -- 27. N2B: WebView2 profile isolation CONFIGURATION -------------------
    // This is a deterministic CONFIG check (source + tauri.conf.json), NOT a
    // runtime observation of the WebView2 profile identity. N2B does not launch
    // the app, so real profile identity is established at N3. What is proven here
    // is that the isolated-root env-var mechanism is applied before the webview
    // is created and that no Tauri window config overrides it.

    #[test]
    fn webview2_profile_isolated_before_builder_and_not_overridden_by_config() {
        let main_src = include_str!("main.rs");
        let env_idx = main_src
            .find("WEBVIEW2_USER_DATA_FOLDER")
            .expect("main.rs must set the WebView2 profile env var when isolated");
        let builder_idx = main_src
            .find("tauri::Builder::default()")
            .expect("main.rs must build the Tauri app");
        assert!(
            env_idx < builder_idx,
            "the WebView2 profile must be set before the Tauri builder creates the webview"
        );
        let conf = include_str!("../tauri.conf.json");
        assert!(
            !conf.contains("dataDirectory"),
            "tauri.conf.json must not set a window dataDirectory — it would override \
             WEBVIEW2_USER_DATA_FOLDER and defeat root isolation"
        );
    }

    // -- 27a. N3A: WebView2 profile precedence (the inherited-override defect) ---

    #[test]
    fn acceptance_webview_profile_is_derived_from_the_validated_root() {
        // The profile path is always the validated root's `webview2` child.
        assert_eq!(
            acceptance_webview_profile(Path::new("C:\\Temp\\gn-accept")),
            PathBuf::from("C:\\Temp\\gn-accept").join("webview2")
        );
        let main_src = include_str!("main.rs");
        assert!(
            main_src.contains("acceptance::acceptance_webview_profile"),
            "the acceptance WebView2 profile must be derived from the validated root"
        );
        // The pre-correction combined condition honoured an inherited setting in
        // acceptance mode; it must be gone.
        assert!(
            !main_src.contains("(paths::is_isolated() || acceptance_active)"),
            "the old condition (which let an inherited profile win in acceptance mode) must be removed"
        );
    }

    /// The security defect corrected here: an inherited `WEBVIEW2_USER_DATA_FOLDER`
    /// was honoured (`if ... && var.is_err()`), so an acceptance process started
    /// with the production profile path set would reuse the stable application's
    /// WebView2 profile (credentials + localStorage) instead of an isolated one.
    ///
    /// NON-VACUITY: against the pre-correction behaviour an acceptance launch with
    /// an inherited value produced "leave the environment untouched", i.e.
    /// `Leave`. Every case below asserts `Acceptance`, so this test fails on the
    /// old behaviour for `(true, *, true)`.
    #[test]
    fn inherited_webview_profile_cannot_override_a_validated_acceptance_root() {
        for isolated in [false, true] {
            for inherited in [false, true] {
                assert_eq!(
                    webview_profile_choice(true, isolated, inherited),
                    WebviewProfileChoice::Acceptance,
                    "a validated acceptance startup must select the validated \
                     profile regardless of an inherited WEBVIEW2_USER_DATA_FOLDER \
                     (isolated={isolated}, inherited={inherited})"
                );
            }
        }
        // Ordinary path parity: an explicit setting is still respected when NOT
        // in acceptance mode, and a non-isolated process does nothing.
        assert_eq!(
            webview_profile_choice(false, true, false),
            WebviewProfileChoice::Isolated
        );
        assert_eq!(
            webview_profile_choice(false, true, true),
            WebviewProfileChoice::Leave
        );
        assert_eq!(
            webview_profile_choice(false, false, true),
            WebviewProfileChoice::Leave
        );
        assert_eq!(
            webview_profile_choice(false, false, false),
            WebviewProfileChoice::Leave
        );
    }

    #[test]
    fn single_instance_plugin_is_gated_by_the_validated_decision() {
        let main_src = include_str!("main.rs");
        // The decision gate exists and the plugin init still exists ...
        assert!(main_src.contains("acceptance::acceptance_startup_active()"));
        assert!(main_src.contains("tauri_plugin_single_instance::init"));
        // ... and the registration is inside the acceptance-inactive branch. Prove
        // by ordering: the gate appears before the plugin init.
        let gate = main_src
            .find("if !acceptance::acceptance_startup_active()")
            .expect("the single-instance registration must be gated by the validated decision");
        let init = main_src
            .find("tauri_plugin_single_instance::init")
            .expect("the single-instance plugin must still be registered on the normal path");
        assert!(gate < init, "the acceptance gate must guard the plugin registration");
    }

    #[test]
    fn guard_precedes_the_single_instance_plugin_registration() {
        // The guard runs before the builder. A validated (feature-on) acceptance
        // startup proceeds past the guard but is STILL gated away from the plugin
        // by `if !acceptance_startup_active()`; a refusing startup never reaches
        // the builder at all. Either way an acceptance process never registers the
        // plugin, and the guard precedes both the plugin init and the builder.
        let main_src = include_str!("main.rs");
        let guard = "acceptance::enforce_prestart_guard()";
        let guard_idx = main_src.find(guard).expect("the guard is called");
        let init_idx = main_src
            .find("tauri_plugin_single_instance::init")
            .expect("the plugin init exists");
        assert!(guard_idx < init_idx);
    }

    #[test]
    fn acceptance_policy_neither_enables_test_provider_nor_changes_authority() {
        let src = include_str!("acceptance.rs");
        let prod = src.split("#[cfg(test)]").next().unwrap_or("");
        // The test-provider override is a SEPARATE, isolated mechanism; the
        // acceptance policy must not touch it.
        assert!(
            !prod.contains("GUNNARS_TEST_PROVIDER"),
            "acceptance must not enable or reference the test-provider override"
        );
        // Mutation authority is renderer-owned; the acceptance module must not
        // reference it.
        for forbidden in ["checkWriteAuthority", "writeEnvelope", "writePredicate"] {
            assert!(
                !prod.contains(forbidden),
                "acceptance must not touch mutation authority ({forbidden})"
            );
        }
    }

    #[test]
    fn acceptance_policy_production_code_names_no_effectful_subsystem_strings() {
        // Complements `evaluation_references_no_credentials_or_subsystems`: the
        // new policy uses neutral field names, so the acceptance production
        // module still contains no lower-case effectful subsystem identifiers.
        let src = include_str!("acceptance.rs");
        let prod = src.split("#[cfg(test)]").next().unwrap_or("");
        for forbidden in ["ollama", "telegram", "llama_server", "ingest_worker"] {
            assert!(
                !prod.contains(forbidden),
                "acceptance production code must not name {forbidden:?}"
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

    // ── 27b. N3B-1: compile-time feature-provenance probe ───────────────────

    #[test]
    fn feature_probe_present_reports_capability() {
        assert_eq!(feature_probe_token(true), "GNN_ACCEPTANCE_PROBE v1 present");
    }

    #[test]
    fn feature_probe_absent_cannot_report_capability() {
        let absent = feature_probe_token(false);
        assert_eq!(absent, "GNN_ACCEPTANCE_PROBE v1 absent");
        assert_ne!(absent, feature_probe_token(true));
    }

    #[test]
    fn malformed_probe_token_is_distinct_from_both_answers() {
        let m = malformed_probe_token();
        assert_eq!(m, "GNN_ACCEPTANCE_PROBE v1 malformed");
        assert_ne!(m, feature_probe_token(true));
        assert_ne!(m, feature_probe_token(false));
    }

    #[test]
    fn probe_classification_accepts_only_the_exact_argument() {
        let exe = "gunnars-notebook.exe".to_string();
        assert_eq!(classify_probe_request(&[exe.clone()]), ProbeRequest::None);
        assert_eq!(
            classify_probe_request(&[exe.clone(), PREFLIGHT_PROBE_ARG.to_string()]),
            ProbeRequest::Exact
        );
        for bad in [
            "--gnn-acceptance-probe=1",
            "--gnn-acceptance-probex",
            "--GNN-ACCEPTANCE-PROBE",
        ] {
            assert_eq!(
                classify_probe_request(&[exe.clone(), bad.to_string()]),
                ProbeRequest::Malformed,
                "{bad} must be malformed"
            );
        }
        assert_eq!(
            classify_probe_request(&[
                exe,
                PREFLIGHT_PROBE_ARG.to_string(),
                "--other".to_string()
            ]),
            ProbeRequest::Malformed
        );
    }

    #[test]
    fn probe_run_returns_none_for_a_normal_launch() {
        assert_eq!(run_prestart_feature_probe(&["exe"]), None);
    }

    #[test]
    fn probe_exit_codes_are_not_the_n1_guard_code() {
        assert_ne!(PROBE_EXIT_PRESENT, REFUSE_EXIT_CODE);
        assert_ne!(PROBE_EXIT_ABSENT, REFUSE_EXIT_CODE);
        assert_ne!(PROBE_EXIT_MALFORMED, REFUSE_EXIT_CODE);
    }

    #[test]
    fn feature_probe_answer_depends_only_on_the_compile_time_feature() {
        let src = include_str!("acceptance.rs");
        let prod = src.split("#[cfg(test)]").next().unwrap_or("");
        let start = prod
            .find("pub fn feature_probe_token")
            .expect("feature_probe_token must exist");
        let rest = &prod[start..];
        let end = rest[1..].find("\npub fn ").map(|i| i + 1).unwrap_or(rest.len());
        let body = &rest[..end];
        assert!(
            body.contains("feature_enabled"),
            "the token must depend on the feature flag"
        );
        assert!(
            !body.contains("std::env") && !body.contains("cfg!(feature"),
            "the pure token builder must not consult the environment"
        );
    }

    #[test]
    fn probe_runner_uses_no_subsystem_or_state_and_runs_before_the_guard() {
        let src = include_str!("acceptance.rs");
        let prod = src.split("#[cfg(test)]").next().unwrap_or("");
        let start = prod
            .find("pub fn run_prestart_feature_probe")
            .expect("the probe runner must exist");
        let rest = &prod[start..];
        let end = rest[1..]
            .find("\nfn emit_probe_line")
            .map(|i| i + 1)
            .unwrap_or(rest.len());
        let body = &rest[..end];
        for forbidden in [
            "std::env",
            "std::fs::",
            "Builder",
            "init_database",
            "log_msg",
            "record_authoritative_startup",
            "set_var",
        ] {
            assert!(
                !body.contains(forbidden),
                "the probe runner must not reference {forbidden:?}"
            );
        }
        let main_src = include_str!("main.rs");
        let probe_idx = main_src
            .find("acceptance::run_prestart_feature_probe")
            .expect("main.rs must request the probe");
        let guard_idx = main_src
            .find("acceptance::enforce_prestart_guard()")
            .expect("the guard must exist");
        let builder_idx = main_src
            .find("tauri::Builder::default()")
            .expect("the builder must exist");
        assert!(probe_idx < guard_idx, "the probe must run before the guard");
        assert!(
            probe_idx < builder_idx,
            "the probe must never reach the Tauri builder"
        );
    }

    #[test]
    fn launcher_provenance_gate_is_sound() {
        // The operator launcher proves the compile-time feature by requiring the
        // EXACT feature-present token AND probe exit 0 — a debug path and exit 78
        // are not feature proof. It re-hashes the binary immediately before launch
        // (executable-replacement mitigation) and still pins the acceptance marker.
        let script = include_str!("../../scripts/acceptance/native-document-acceptance.ps1");
        assert!(script.contains("GNN_ACCEPTANCE_PROBE v1 present"));
        assert!(
            script.contains("$probeCode -ne 0 -or $probeLine -ne $ExpectedProbeToken"),
            "the launcher must require the exact present token and probe exit 0"
        );
        assert!(
            script.contains("if ($LaunchHash -ne $BinaryHash)"),
            "the launcher must re-hash before launch (executable-replacement mitigation)"
        );
        assert!(
            script.contains("$psi.EnvironmentVariables['GNN_ACCEPTANCE_MODE'] = '1'"),
            "the launcher must still pin the acceptance marker"
        );
    }

    // ── 27c. N3B-1: acceptance Save-destination confinement ─────────────────

    /// A fresh empty test directory and its canonical form — always a controlled
    /// temp location, never a real project directory.
    fn fresh_root(tag: &str) -> (PathBuf, PathBuf) {
        let dir = unique_temp_dir(tag);
        let root = canonical_of(&dir);
        (dir, root)
    }

    /// The REAL OS-handle stable identity of an existing test directory.
    #[cfg(windows)]
    fn real_identity(dir: &Path) -> StableRootIdentity {
        match probe_stable_root_identity(dir) {
            StableIdentityProbe::Probed(id) => id,
            StableIdentityProbe::Failed(e) => panic!("stable identity probe failed: {e}"),
        }
    }

    #[test]
    fn acceptance_confines_a_direct_child() {
        let (dir, root) = fresh_root("n3b-child");
        // The chosen path is what the OS Save dialog returns: an ordinary,
        // non-verbatim path whose parent is the (canonical) root.
        let dest = dir.join("a.md");
        assert_eq!(acceptance_destination_is_confined(&root, &dest).unwrap(), dest);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn acceptance_rejects_outside_nested_and_the_root_itself() {
        let (dir, root) = fresh_root("n3b-outside");
        let sibling = dir
            .parent()
            .unwrap()
            .join(format!("gn-out-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&sibling).unwrap();
        assert!(
            acceptance_destination_is_confined(&root, &sibling.join("a.md")).is_err(),
            "a destination outside the root must be refused"
        );
        let nested = dir.join("sub");
        std::fs::create_dir_all(&nested).unwrap();
        assert!(
            acceptance_destination_is_confined(&root, &nested.join("a.md")).is_err(),
            "a nested subdirectory must be refused"
        );
        assert!(
            acceptance_destination_is_confined(&root, &root).is_err(),
            "the root itself is not a file destination"
        );
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&sibling);
    }

    #[test]
    fn acceptance_rejects_unc_device_and_verbatim_prefixes() {
        let (dir, root) = fresh_root("n3b-prefix");
        for raw in [
            r"\\server\share\a.md",
            r"\\.\C:\Temp\a.md",
            r"\\?\C:\Temp\a.md",
        ] {
            assert!(
                acceptance_destination_is_confined(&root, Path::new(raw)).is_err(),
                "{raw} must be refused"
            );
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn acceptance_rejects_traversal() {
        let (dir, root) = fresh_root("n3b-traversal");
        let raw = format!("{}\\..\\escape.md", root.to_string_lossy());
        assert!(acceptance_destination_is_confined(&root, Path::new(&raw)).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(windows)]
    #[test]
    fn acceptance_refuses_a_junction_escape() {
        let (dir, root) = fresh_root("n3b-junc-root");
        let outside = unique_temp_dir("n3b-junc-outside");
        let link = dir.join("link");
        if !try_create_junction(&link, &outside) {
            eprintln!(
                "[acceptance-test] SKIP acceptance_refuses_a_junction_escape: mklink /J unavailable"
            );
            let _ = std::fs::remove_dir_all(&dir);
            let _ = std::fs::remove_dir_all(&outside);
            return;
        }
        assert!(
            acceptance_destination_is_confined(&root, &link.join("a.md")).is_err(),
            "a junction escape must be refused"
        );
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&outside);
    }

    #[cfg(windows)]
    #[test]
    fn acceptance_write_creates_a_new_file_with_contents() {
        let (dir, root) = fresh_root("n3b-write-ok");
        let id = real_identity(&root);
        let dest = dir.join("out.md");
        let written = write_acceptance_document(&root, &id, &dest, b"hello").expect("write");
        assert_eq!(written, dest);
        assert_eq!(std::fs::read(&dest).unwrap(), b"hello");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(windows)]
    #[test]
    fn acceptance_write_refuses_an_existing_file_and_never_overwrites() {
        let (dir, root) = fresh_root("n3b-write-exists");
        let id = real_identity(&root);
        let dest = dir.join("out.md");
        std::fs::write(&dest, b"original").unwrap();
        let err = write_acceptance_document(&root, &id, &dest, b"new")
            .expect_err("an existing destination must be refused");
        assert!(err.to_lowercase().contains("overwrite"), "reason: {err}");
        assert_eq!(std::fs::read(&dest).unwrap(), b"original");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(windows)]
    #[test]
    fn acceptance_write_outside_the_root_makes_no_file() {
        let (dir, root) = fresh_root("n3b-write-out");
        let id = real_identity(&root);
        let outside = unique_temp_dir("n3b-write-out-target");
        let dest = outside.join("out.md");
        let err = write_acceptance_document(&root, &id, &dest, b"x").expect_err("must refuse");
        assert!(!dest.exists(), "no file may be created outside the root");
        assert!(!err.is_empty());
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&outside);
    }

    #[cfg(windows)]
    #[test]
    fn acceptance_write_refuses_a_changed_root_identity_without_writing() {
        let (dir, root) = fresh_root("n3b-write-ident");
        let mut id = real_identity(&root);
        id.file_index ^= 0xFFFF_FFFF;
        let dest = dir.join("out.md");
        let err = write_acceptance_document(&root, &id, &dest, b"x")
            .expect_err("a changed root identity must be refused");
        assert!(
            err.to_lowercase().contains("identity changed"),
            "reason: {err}"
        );
        assert!(!dest.exists(), "no file may be created when the identity check fails");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(windows)]
    #[test]
    fn acceptance_write_refuses_a_changed_handle_serial_without_writing() {
        let (dir, root) = fresh_root("n3b-write-serial");
        let mut id = real_identity(&root);
        id.handle_volume_serial = id.handle_volume_serial.wrapping_add(1);
        let dest = dir.join("out.md");
        let err = write_acceptance_document(&root, &id, &dest, b"x").expect_err("must refuse");
        assert!(
            err.to_lowercase().contains("serial changed"),
            "reason: {err}"
        );
        assert!(!dest.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn acceptance_write_is_handle_relative_with_handle_based_cleanup() {
        let src = include_str!("acceptance.rs");
        let prod = src.split("#[cfg(test)]").next().unwrap_or("");
        let start = prod
            .find("pub fn write_acceptance_document")
            .expect("write_acceptance_document must exist");
        let rest = &prod[start..];
        let end = rest[1..].find("\n}").map(|i| i + 2).unwrap_or(rest.len());
        let body = &rest[..end];
        assert!(
            body.contains("create_new_child_relative_to_root"),
            "the acceptance create must be RELATIVE TO THE PINNED ROOT HANDLE"
        );
        assert!(
            body.contains("delete_open_file_by_handle"),
            "cleanup must delete on the created file's OWN handle"
        );
        assert!(
            !body.contains("std::fs::write("),
            "the acceptance write must not use std::fs::write"
        );
        assert!(
            !body.contains("OpenOptions"),
            "the acceptance create must not be a pathname open"
        );
        assert!(
            !body.contains("remove_file"),
            "cleanup must never be a path-based remove (an ancestor substitution \
             could redirect it)"
        );
        // The primitive itself must fail-closed with FILE_CREATE (no overwrite).
        let pstart = prod
            .find("fn create_new_child_relative_to_root")
            .expect("the create primitive must exist");
        let prest = &prod[pstart..];
        let pend = prest[1..].find("\n}").map(|i| i + 1).unwrap_or(prest.len());
        let pbody = &prest[..pend];
        assert!(pbody.contains("NtCreateFile"));
        assert!(pbody.contains("FILE_CREATE"));
        assert!(pbody.contains("object_name"));
    }

    #[test]
    fn acceptance_root_accessors_do_not_fall_back_to_production() {
        assert!(acceptance_root_of(authoritative_startup()).is_none());
        assert!(validated_acceptance_stable_identity().is_none());
    }

    #[test]
    fn acceptance_write_source_reads_no_environment() {
        let src = include_str!("acceptance.rs");
        let prod = src.split("#[cfg(test)]").next().unwrap_or("");
        for fname in [
            "pub fn acceptance_destination_is_confined",
            "pub fn write_acceptance_document",
        ] {
            let start = prod.find(fname).unwrap_or_else(|| panic!("{fname} must exist"));
            let rest = &prod[start..];
            let end = rest[1..].find("\n}").map(|i| i + 2).unwrap_or(rest.len());
            let body = &rest[..end];
            assert!(
                !body.contains("std::env") && !body.contains("GUNNARS_DATA_DIR"),
                "{fname} must not re-derive a root from the environment"
            );
        }
    }

    // ── N3B-2A: acceptance path authority (database + logs) ─────────────────

    #[test]
    fn acceptance_db_and_log_paths_are_derived_from_the_root_only() {
        let root = PathBuf::from(r"C:\Temp\gn-accept");
        assert_eq!(
            acceptance_db_path(&root),
            root.join("database").join("gunnars.db")
        );
        assert_eq!(acceptance_logs_dir(&root), root.join("logs"));

        // Neither helper may consult the environment.
        let src = include_str!("acceptance.rs");
        let prod = src.split("#[cfg(test)]").next().unwrap_or("");
        for fname in ["pub fn acceptance_db_path", "pub fn acceptance_logs_dir"] {
            let start = prod.find(fname).unwrap_or_else(|| panic!("{fname} must exist"));
            let rest = &prod[start..];
            let end = rest[1..].find("\n}").map(|i| i + 1).unwrap_or(rest.len());
            let body = &rest[..end];
            assert!(!body.contains("std::env"), "{fname} must not read the environment");
        }
    }

    #[test]
    fn acceptance_setup_uses_isolated_db_and_log_paths_from_the_validated_root() {
        // Source-grounded: `.setup()` must derive the database path (and logs) from
        // the immutable validated root, and only fall back to the ordinary
        // resolver when there is no acceptance decision. A renderer cannot select
        // the path — `.setup()` receives no path argument.
        let main_src = include_str!("main.rs");
        assert!(
            main_src.contains("acceptance::acceptance_db_path"),
            "the acceptance database path must come from the validated root"
        );
        assert!(
            main_src.contains("acceptance::acceptance_logs_dir"),
            "the acceptance log path must come from the validated root"
        );
        let ac = main_src
            .find("acceptance::acceptance_db_path")
            .expect("acceptance db path helper is used");
        let ordinary = main_src
            .find("paths::resolve_db_path(&data_dir)")
            .expect("the ordinary resolver is still present for the None branch");
        assert!(
            ac < ordinary,
            "the acceptance branch must precede the ordinary resolver"
        );
        // The ordinary resolver must still be reachable ONLY as the None branch of
        // a match on `validated_acceptance_root()` — never unconditionally.
        let guard = main_src
            .find("acceptance::validated_acceptance_root()")
            .expect("the validated root must gate the db path");
        assert!(guard < ac, "the validated root must gate the acceptance db path");
    }

    // ── N3B-2A: handle-relative create / handle-based cleanup ───────────────

    /// A directory handle opened for child creation. `share_delete` adds
    /// FILE_SHARE_DELETE so a test can rename the directory out from under the
    /// handle — the substitution the primitive must survive.
    #[cfg(windows)]
    fn open_dir_for_create(root: &Path, share_delete: bool) -> *mut core::ffi::c_void {
        use std::os::windows::ffi::OsStrExt;
        let mut wide: Vec<u16> = root.as_os_str().encode_wide().collect();
        wide.push(0);
        let share = if share_delete {
            FILE_SHARE_ALL
        } else {
            FILE_SHARE_READ | FILE_SHARE_WRITE
        };
        let h = unsafe {
            CreateFileW(
                wide.as_ptr(),
                ROOT_PIN_ACCESS,
                share,
                std::ptr::null_mut(),
                OPEN_EXISTING,
                FILE_FLAG_BACKUP_SEMANTICS,
                std::ptr::null_mut(),
            )
        };
        assert!(
            h as isize != INVALID_HANDLE_VALUE,
            "could not open the test directory"
        );
        h
    }

    #[cfg(windows)]
    #[test]
    fn handle_relative_create_binds_to_the_directory_object_not_a_pathname() {
        let outer = unique_temp_dir("n3b2a-bind");
        let root = outer.join("root");
        std::fs::create_dir_all(&root).unwrap();
        let root_canon = canonical_of(&root);

        let h = open_dir_for_create(&root_canon, true);

        // Substitute the PATHNAME: rename the directory the handle refers to, then
        // recreate the old path as a fresh, empty decoy. A pathname-based create
        // would land in the decoy; a handle-relative create follows the OBJECT.
        let moved = outer.join("root-moved");
        std::fs::rename(&root, &moved).expect("rename the directory the handle refers to");
        std::fs::create_dir_all(&root).expect("recreate the decoy pathname");

        use std::io::Write;
        let mut f = create_new_child_relative_to_root(h, "out.md")
            .expect("the handle-relative create must succeed");
        f.write_all(b"bound").unwrap();
        f.sync_all().unwrap();
        drop(f);

        assert!(
            moved.join("out.md").exists(),
            "the file must be created in the directory the HANDLE refers to"
        );
        assert!(
            !root.join("out.md").exists(),
            "a pathname substitution must NOT redirect the create into the decoy"
        );

        unsafe {
            CloseHandle(h);
        }
        let _ = std::fs::remove_dir_all(&outer);
    }

    #[cfg(windows)]
    #[test]
    fn handle_relative_create_refuses_an_existing_leaf_without_overwriting() {
        let (dir, root) = fresh_root("n3b2a-dup");
        std::fs::write(dir.join("dup.md"), b"original").unwrap();
        let h = open_dir_for_create(&root, false);

        // A DIFFERENT leaf succeeds (the mechanism works) ...
        let f = create_new_child_relative_to_root(h, "first.md").expect("first create");
        drop(f);
        // ... and the EXISTING leaf is refused by the OS (FILE_CREATE), not merely
        // by a pre-check, with the original bytes untouched.
        let err = create_new_child_relative_to_root(h, "dup.md")
            .expect_err("FILE_CREATE must refuse an existing leaf");
        assert!(err.to_lowercase().contains("overwrite"), "reason: {err}");
        assert_eq!(std::fs::read(dir.join("dup.md")).unwrap(), b"original");

        unsafe {
            CloseHandle(h);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(windows)]
    #[test]
    fn handle_relative_create_refuses_a_leaf_with_separators() {
        let (dir, root) = fresh_root("n3b2a-sep");
        let h = open_dir_for_create(&root, false);
        for bad in ["sub\\evil.md", "a/b.md", "con:evil"] {
            assert!(
                create_new_child_relative_to_root(h, bad).is_err(),
                "{bad} must be refused by the primitive"
            );
        }
        assert!(!dir.join("evil.md").exists());
        unsafe {
            CloseHandle(h);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(windows)]
    #[test]
    fn delete_open_file_by_handle_removes_only_the_owned_file() {
        let (dir, root) = fresh_root("n3b2a-del");
        std::fs::write(dir.join("keep.md"), b"keep").unwrap();
        let h = open_dir_for_create(&root, false);
        use std::io::Write;
        let mut f = create_new_child_relative_to_root(h, "owned.md").expect("create");
        f.write_all(b"owned").unwrap();
        assert!(dir.join("owned.md").exists());

        delete_open_file_by_handle(&f).expect("mark the owned file for deletion");
        drop(f); // closing the last handle completes the deletion

        assert!(
            !dir.join("owned.md").exists(),
            "the owned file must be gone after its handle closes"
        );
        assert_eq!(
            std::fs::read(dir.join("keep.md")).unwrap(),
            b"keep",
            "an unrelated file in the same directory must be untouched"
        );

        unsafe {
            CloseHandle(h);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    // ── N3B-2A: PowerShell lint coverage of the acceptance launcher ─────────

    #[cfg(windows)]
    fn powershell_exe() -> Option<PathBuf> {
        if let Ok(root) = std::env::var("SystemRoot") {
            let p = Path::new(&root)
                .join("System32")
                .join("WindowsPowerShell")
                .join("v1.0")
                .join("powershell.exe");
            if p.exists() {
                return Some(p);
            }
        }
        let p = PathBuf::from("powershell.exe");
        Some(p)
    }

    #[cfg(windows)]
    fn repo_root() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .expect("the crate lives in <repo>/src-tauri")
            .to_path_buf()
    }

    #[test]
    fn ps1_lint_gate_includes_the_acceptance_launcher_by_filename() {
        // Source-level inclusion proof (deterministic, no subprocess).
        let gate = include_str!("../../scripts/check-ps1.ps1");
        assert!(
            gate.contains("scripts\\acceptance"),
            "the lint gate must scan scripts/acceptance"
        );
        assert!(gate.contains("ParseFile("), "the gate must PARSE, never execute");

        // End-to-end: run the REAL gate and require the launcher's full path in
        // the output, so inclusion is proven by filename, not by a total count.
        #[cfg(windows)]
        {
            let repo = repo_root();
            let gate_path = repo.join("scripts").join("check-ps1.ps1");
            let launcher = repo
                .join("scripts")
                .join("acceptance")
                .join("native-document-acceptance.ps1");
            assert!(launcher.exists(), "the acceptance launcher must exist");
            let exe = match powershell_exe() {
                Some(e) => e,
                None => return,
            };
            let out = std::process::Command::new(&exe)
                .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"])
                .arg(&gate_path)
                .current_dir(&repo)
                .output();
            let out = match out {
                Ok(o) => o,
                Err(e) => {
                    eprintln!("[n3b2a] SKIP ps1 lint run: {e}");
                    return;
                }
            };
            let stdout = String::from_utf8_lossy(&out.stdout);
            assert!(out.status.success(), "the default lint gate must pass:\n{stdout}");
            assert!(
                stdout.contains("native-document-acceptance.ps1"),
                "the acceptance launcher must be named in the gate output; got:\n{stdout}"
            );
        }
    }

    #[test]
    fn ps1_lint_gate_rejects_a_malformed_fixture_without_executing_it() {
        #[cfg(windows)]
        {
            let repo = repo_root();
            let gate_path = repo.join("scripts").join("check-ps1.ps1");
            let exe = match powershell_exe() {
                Some(e) => e,
                None => return,
            };

            let dir = std::env::temp_dir().join(format!("gn-pslint-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&dir).unwrap();
            let marker = dir.join("executed.marker");
            let fixture = dir.join("malformed-fixture.ps1");
            // Line 1 is a valid side effect; line 2 is an UNTERMINATED string (a
            // genuine parse error). If the gate EXECUTED the file the marker would
            // appear; it must not, and the gate must still reject the file.
            let body = format!(
                "Set-Content -LiteralPath '{}' -Value 'executed'\n$broken = \"unterminated\n",
                marker.to_string_lossy()
            );
            std::fs::write(&fixture, body).unwrap();

            let out = std::process::Command::new(&exe)
                .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"])
                .arg(&gate_path)
                .arg("-AdditionalPath")
                .arg(&dir)
                .current_dir(&repo)
                .output();
            let out = match out {
                Ok(o) => o,
                Err(e) => {
                    eprintln!("[n3b2a] SKIP ps1 lint run: {e}");
                    let _ = std::fs::remove_dir_all(&dir);
                    return;
                }
            };
            let stdout = String::from_utf8_lossy(&out.stdout);
            assert!(
                !out.status.success(),
                "a malformed fixture must fail the gate; stdout:\n{stdout}"
            );
            assert!(
                stdout.contains("malformed-fixture.ps1"),
                "the gate must name the failing fixture; got:\n{stdout}"
            );
            assert!(
                !marker.exists(),
                "the gate must NOT execute the fixture (the marker must not exist)"
            );

            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    // ====================================================================
    // N3B-2B4A - acceptance-only machine-readable Save outcome event
    // ====================================================================

    /// Extract a `key=value` / `key="value"` field from an event line.
    fn event_field(line: &str, key: &str) -> String {
        let needle = format!("{key}=");
        let pos = line.find(&needle).expect("key present");
        let rest = &line[pos + needle.len()..];
        if rest.starts_with('"') {
            let end = rest[1..].find('"').expect("closing quote");
            rest[1..1 + end].to_string()
        } else {
            rest.split(' ').next().unwrap_or("").to_string()
        }
    }

    #[test]
    fn save_event_saved_records_the_completed_write() {
        let dest = PathBuf::from(r"C:\temp\gn-accept\gn-save-acceptance.md");
        let line = acceptance_save_event_line(&AcceptanceSaveOutcome::Saved {
            bytes: 545,
            dest: dest.clone(),
        });
        assert!(
            line.starts_with("GNN_ACCEPT_SAVE v1 "),
            "stable prefix required; got {line}"
        );
        assert_eq!(event_field(&line, "outcome"), "saved");
        assert_eq!(event_field(&line, "written"), "true");
        assert_eq!(event_field(&line, "bytes"), "545");
        assert_eq!(event_field(&line, "dest"), dest.to_string_lossy().to_string());
        assert_eq!(event_field(&line, "reason"), "");
    }

    #[test]
    fn save_event_cancelled_or_refused_is_never_a_written_success() {
        // Negative control: a cancellation and a refusal must NEVER be
        // classified as a completed write.
        let cancelled = AcceptanceSaveOutcome::Cancelled { bytes: 545 };
        let refused = AcceptanceSaveOutcome::Refused {
            bytes: 545,
            reason: "refusing to overwrite an existing file".to_string(),
        };
        assert!(!cancelled.written());
        assert!(!refused.written());
        for o in [&cancelled, &refused] {
            let line = acceptance_save_event_line(o);
            assert_eq!(event_field(&line, "written"), "false");
            assert!(
                !line.contains("written=true"),
                "a non-save must never carry written=true: {line}"
            );
        }
        assert_eq!(
            event_field(&acceptance_save_event_line(&refused), "outcome"),
            "refused"
        );
        assert_eq!(
            event_field(&acceptance_save_event_line(&cancelled), "outcome"),
            "cancelled"
        );
    }

    #[test]
    fn save_event_reason_is_bounded_and_single_line() {
        let reason = format!("line1\nline2\"quote\" {}", "x".repeat(400));
        let line = acceptance_save_event_line(&AcceptanceSaveOutcome::Refused {
            bytes: 1,
            reason,
        });
        assert_eq!(line.matches('\n').count(), 0, "one record, no newlines");
        let reason_field = event_field(&line, "reason");
        assert!(!reason_field.contains('"'));
        assert!(
            reason_field.chars().count() <= 200,
            "reason must be bounded; got {}",
            reason_field.chars().count()
        );
    }

    #[test]
    fn save_event_exposes_only_the_documented_correlation_keys() {
        // The event must carry exactly the documented keys and no
        // content-bearing field; it must never carry base64/document bytes.
        let line = acceptance_save_event_line(&AcceptanceSaveOutcome::Saved {
            bytes: 12,
            dest: PathBuf::from("C:/x/a.md"),
        });
        for forbidden in ["base64", "content=", "salt", "credential", "api_key"] {
            assert!(
                !line.contains(forbidden),
                "event must not carry {forbidden}: {line}"
            );
        }
        for key in ["outcome", "written", "bytes", "dest", "reason"] {
            assert!(
                line.contains(&format!("{key}=")),
                "expected key {key} in {line}"
            );
        }
    }

    #[test]
    fn save_event_records_only_into_the_acceptance_log() {
        // The recorder writes ONLY <root>/logs/app.log; a REFUSAL recorded on
        // disk must not read as a success.
        let root = unique_temp_dir("save-event");
        let outcome = AcceptanceSaveOutcome::Refused {
            bytes: 7,
            reason: "refused for test".to_string(),
        };
        record_acceptance_save_outcome(&root, &outcome);
        let log = acceptance_logs_dir(&root).join("app.log");
        assert!(log.exists(), "app.log must exist under the acceptance root");
        let body = std::fs::read_to_string(&log).unwrap();
        assert!(body.contains("GNN_ACCEPT_SAVE v1 outcome=refused written=false"));
        assert!(
            !body.contains("written=true"),
            "a refused write must never be logged as written=true"
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn save_event_instrumentation_is_confined_to_the_acceptance_branch() {
        // Negative control: the NORMAL production Save branch must contain no
        // acceptance diagnostic, and the instrumentation must be reachable only
        // through the acceptance branch.
        let src = include_str!("commands/knowledge.rs");
        let normal_idx = src
            .find("// NORMAL: the existing production Save contract, unchanged.")
            .expect("normal branch marker present");
        let normal_tail = &src[normal_idx..];
        let normal_end = normal_tail.find("None => {").unwrap_or(normal_tail.len());
        let normal_branch = &normal_tail[..normal_end];
        assert!(
            !normal_branch.contains("GNN_ACCEPT_SAVE")
                && !normal_branch.contains("record_acceptance_save_outcome"),
            "the production Save branch must add no acceptance diagnostic"
        );
        assert!(src.contains("if let Some(root) = acceptance_root {"));
        assert!(src.contains("crate::acceptance::AcceptanceSaveOutcome::Saved"));
        assert!(src.contains("crate::acceptance::AcceptanceSaveOutcome::Cancelled"));
    }
}
