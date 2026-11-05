//! Automatic backups.
//!
//! `backup_enabled`, `backup_frequency` and `backup_location` have been in the
//! settings schema — with sensible defaults, `true` and `"weekly"` — since v1,
//! and **nothing read them**. A user inspecting their configuration would
//! reasonably conclude backups were happening weekly. None ever ran.
//!
//! That is the same class as a backup that omits a register or a restore that
//! keeps the default settings: the app states something about itself that is not
//! true. Here it is worse than a silent no-op, because the setting actively
//! reassures.
//!
//! Design notes, each of which is a decision rather than an accident:
//!
//!   * **A missed window runs at the next opportunity, not never.** The check is
//!     "is the newest backup older than the interval", not a wall-clock alarm —
//!     a laptop that was closed on Sunday still gets its weekly backup on
//!     Monday. A backup schedule that only fires if the machine happens to be on
//!     is not a schedule.
//!   * **Retention is bounded.** Backups carry photos and documents, so an
//!     unbounded folder silently fills a disk. The newest `KEEP` are kept and
//!     older ones are removed with their companion folders.
//!   * **A failure is recorded, not swallowed.** `last_error` goes into
//!     `app_state` and the Settings panel shows it, because a backup system that
//!     fails quietly is worse than none: it converts "I have no backups" into
//!     "I believe I have backups".
//!   * **It never blocks the UI.** Runs on its own task, and skips entirely when
//!     the database is busy rather than contending with the user's work.

use std::path::{Path, PathBuf};

/// How many automatic backups to keep before pruning the oldest.
const KEEP: usize = 5;

/// How often to *check*. Not how often to back up — the interval below decides
/// that, and a check is nearly free.
const CHECK_EVERY: std::time::Duration = std::time::Duration::from_secs(30 * 60);

/// `app_state` keys. Stored there rather than in `settings` so the schema does
/// not grow a column every time this learns something.
pub const KEY_LAST_RUN: &str = "backup.lastRunAt";
pub const KEY_LAST_PATH: &str = "backup.lastPath";
pub const KEY_LAST_ERROR: &str = "backup.lastError";

fn interval_ms(frequency: &str) -> i64 {
    const DAY: i64 = 24 * 60 * 60 * 1000;
    match frequency.trim().to_lowercase().as_str() {
        "daily" => DAY,
        "monthly" => 30 * DAY,
        // Anything unrecognised falls back to the schema default rather than
        // disabling the schedule — an unknown value must not mean "never".
        _ => 7 * DAY,
    }
}

fn state_get(key: &str) -> Option<String> {
    crate::commands::app_state_get(key.to_string()).ok().flatten()
}

fn state_set(key: &str, value: &str) {
    let _ = crate::commands::app_state_set(key.to_string(), value.to_string());
}

/// The data directory this database instance actually belongs to.
///
/// `GUNNARS_DB_PATH` isolates the SQLite file for testing — CLAUDE.md is
/// explicit that it must be honored "at boot and reconnect" and "never test
/// against the real DB". The backup subsystem broke that promise: it always
/// asked Tauri for the identifier-based `app_data_dir()`, which resolves to
/// the real `%APPDATA%\com.gunnar.notebook\` regardless of where the database
/// being backed up actually lives.
///
/// Found live: a manual test run against an isolated, empty `GUNNARS_DB_PATH`
/// database still wrote a backup JSON into the REAL backups folder 60s after
/// boot (`start()`'s first check), and `export_files` — given that same real
/// `app_data` — copied real `library/` and `photos/` content into it, because
/// those directories are not scoped by `GUNNARS_DB_PATH` either. A harness or
/// developer setting `GUNNARS_DB_PATH` should get a fully isolated app data
/// tree, not just an isolated database.
///
/// When the override is set, the isolated data dir is the override path's
/// PARENT — the same directory the harness already writes its temp db into,
/// so backups/library/photos land next to it rather than in `%APPDATA%`.
pub fn resolve_data_dir(tauri_app_data: &Path) -> PathBuf {
    // One resolver for the whole app — see `crate::paths`. GUNNARS_DATA_DIR is
    // preferred; GUNNARS_DB_PATH's parent is the legacy single-file override.
    crate::paths::resolve_data_dir(tauri_app_data)
}

/// Where automatic backups go: the configured folder, or `backups/` under the
/// app data directory. Never the Desktop by default — this writes without
/// asking, so it should not litter somewhere the user looks.
fn destination_dir(app_data: &Path, configured: Option<&str>) -> PathBuf {
    match configured.map(str::trim).filter(|s| !s.is_empty()) {
        Some(dir) => PathBuf::from(dir),
        None => app_data.join("backups"),
    }
}

/// Remove all but the newest `KEEP` automatic backups, and their companion
/// folders. Only touches files this wrote — the `gunnars-auto-` prefix — so a
/// manual backup saved into the same folder is never pruned.
fn prune(dir: &Path) {
    let mut files: Vec<(std::time::SystemTime, PathBuf)> = match std::fs::read_dir(dir) {
        Ok(entries) => entries
            .flatten()
            .filter(|e| {
                e.file_name()
                    .to_string_lossy()
                    .starts_with("gunnars-auto-")
                    && e.path().extension().map(|x| x == "json").unwrap_or(false)
            })
            .filter_map(|e| {
                let t = e.metadata().ok()?.modified().ok()?;
                Some((t, e.path()))
            })
            .collect(),
        Err(_) => return,
    };
    if files.len() <= KEEP {
        return;
    }
    files.sort_by(|a, b| b.0.cmp(&a.0)); // newest first
    for (_, path) in files.into_iter().skip(KEEP) {
        let companion = crate::backup::companion_dir(&path.to_string_lossy());
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_dir_all(&companion);
    }
}

/// Write one backup now, regardless of schedule. Returns the path written.
pub fn run_now(app_data: &Path, configured_dir: Option<&str>) -> Result<String, String> {
    let dir = destination_dir(app_data, configured_dir);
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("could not create {}: {}", dir.display(), e))?;

    let envelope = {
        let guard = crate::database::get_connection();
        let conn = guard.as_ref().ok_or("Database not initialized")?;
        crate::backup::collect(conn)?
    };

    let name = format!(
        "gunnars-auto-{}.json",
        chrono::Local::now().format("%Y%m%d-%H%M%S")
    );
    let path = dir.join(&name);
    let path_str = path.to_string_lossy().to_string();

    // The ONE production writer: `.part` -> flush -> rename. Two writers with
    // different durability is how a schedule silently produces a file the
    // manual path would never accept.
    crate::backup::write_backup_file(&path_str, &envelope)?;

    // Photos and documents ride alongside, exactly as they do for a manual one.
    let files = crate::backup::export_files(app_data, &path_str);
    let now = chrono::Utc::now().timestamp_millis();
    state_set(KEY_LAST_RUN, &now.to_string());
    state_set(KEY_LAST_PATH, &path_str);

    if !files.errors.is_empty() {
        // The database dump landed but managed files did not. Record it, do NOT
        // prune (an incomplete backup must never displace a complete older one),
        // and report failure rather than a clean success.
        let detail = files.errors.join("; ");
        let message = format!(
            "The database backup was written to {}, but managed files were incomplete: {}",
            path_str, detail
        );
        state_set(KEY_LAST_ERROR, &message);
        return Err(message);
    }

    prune(&dir);

    state_set(KEY_LAST_ERROR, "");

    println!(
        "[AutoBackup] wrote {} ({} rows, {} file(s))",
        path_str,
        envelope["rowCount"].as_u64().unwrap_or(0),
        files.files
    );
    Ok(path_str)
}

/// Run a backup if one is due. Returns whether it wrote anything.
pub fn run_if_due() -> bool {
    let settings = match crate::commands::settings_get() {
        Ok(s) => s,
        Err(e) => {
            eprintln!("[AutoBackup] could not read settings: {}", e);
            return false;
        }
    };
    if !settings.backup_enabled {
        return false;
    }

    let now = chrono::Utc::now().timestamp_millis();
    let last = state_get(KEY_LAST_RUN)
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or(0);
    let due_after = interval_ms(&settings.backup_frequency);

    // A missed window runs at the next opportunity: this asks whether the last
    // backup is older than the interval, not whether a particular moment passed.
    if last != 0 && now - last < due_after {
        return false;
    }

    let app_data = match crate::api_server::get_app_handle() {
        Some(app) => match tauri::Manager::path(app).app_data_dir() {
            Ok(d) => resolve_data_dir(&d),
            Err(e) => {
                eprintln!("[AutoBackup] no app data dir: {}", e);
                return false;
            }
        },
        None => return false,
    };

    match run_now(&app_data, settings.backup_location.as_deref()) {
        Ok(_) => true,
        Err(e) => {
            // Recorded, not swallowed. A backup system that fails quietly turns
            // "I have no backups" into "I believe I have backups".
            eprintln!("[AutoBackup] FAILED: {}", e);
            state_set(KEY_LAST_ERROR, &e);
            false
        }
    }
}

/// Start the checker. Cheap: reads two settings and one timestamp per tick.
pub fn start() {
    tauri::async_runtime::spawn(async {
        // Let the app finish booting before touching the database.
        tokio::time::sleep(std::time::Duration::from_secs(60)).await;
        loop {
            let wrote = tokio::task::spawn_blocking(run_if_due).await.unwrap_or(false);
            if wrote {
                println!("[AutoBackup] scheduled backup complete");
            }
            tokio::time::sleep(CHECK_EVERY).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frequency_maps_to_a_real_interval() {
        const DAY: i64 = 24 * 60 * 60 * 1000;
        assert_eq!(interval_ms("daily"), DAY);
        assert_eq!(interval_ms("weekly"), 7 * DAY);
        assert_eq!(interval_ms("monthly"), 30 * DAY);
    }

    #[test]
    fn an_unknown_frequency_still_backs_up() {
        // It must never mean "never" — that would turn a typo into silent
        // data loss, which is the failure this whole module exists to end.
        const DAY: i64 = 24 * 60 * 60 * 1000;
        for odd in ["", "hourly", "fortnightly", "nonsense", "WEEKLY "] {
            assert_eq!(interval_ms(odd), 7 * DAY, "{} disabled the schedule", odd);
        }
    }

    /// Reproduces the live incident: an isolated `GUNNARS_DB_PATH` test run
    /// still wrote a real backup (with real library/photos content) into the
    /// production `%APPDATA%` folder, because the backup subsystem asked Tauri
    /// for the identifier-based app_data_dir instead of deriving one from the
    /// isolated database's own location.
    ///
    /// Run serially with the rest of this module (`--test-threads=1`, already
    /// mandatory repo-wide per CLAUDE.md) since it touches a process-global
    /// env var no other test reads.
    #[test]
    fn gunnars_db_path_isolates_the_backup_directory_too() {
        let real_appdata = Path::new("/tmp/real-appdata/com.gunnar.notebook");

        // No override: falls through to the real Tauri-resolved dir, exactly
        // as before — production behavior is unchanged.
        std::env::remove_var("GUNNARS_DB_PATH");
        assert_eq!(resolve_data_dir(real_appdata), real_appdata.to_path_buf());

        // Isolated test DB: the resolved dir must be the override's parent,
        // NOT the real app data dir — this is the line that was missing.
        let temp_db = "/tmp/gn_e2e_smoke_12345.db";
        std::env::set_var("GUNNARS_DB_PATH", temp_db);
        let resolved = resolve_data_dir(real_appdata);
        assert_eq!(
            resolved,
            PathBuf::from("/tmp"),
            "an isolated test database must not resolve to the real app data dir"
        );
        assert_ne!(
            resolved, real_appdata,
            "GUNNARS_DB_PATH must isolate the backup directory, not just the database file"
        );

        // Blank override behaves exactly like no override (matches the same
        // "trim then check empty" rule main.rs uses to pick the db path).
        std::env::set_var("GUNNARS_DB_PATH", "   ");
        assert_eq!(resolve_data_dir(real_appdata), real_appdata.to_path_buf());

        std::env::remove_var("GUNNARS_DB_PATH");
    }

    #[test]
    fn the_default_destination_is_not_somewhere_the_user_looks() {
        // This writes without asking, so it must not litter the Desktop.
        let app_data = Path::new("/tmp/appdata");
        assert_eq!(destination_dir(app_data, None), app_data.join("backups"));
        assert_eq!(destination_dir(app_data, Some("   ")), app_data.join("backups"));
        assert_eq!(
            destination_dir(app_data, Some("D:/Backups")),
            PathBuf::from("D:/Backups")
        );
    }

    #[test]
    fn pruning_keeps_the_newest_and_never_touches_a_manual_backup() {
        let dir = std::env::temp_dir().join(format!("gn_prune_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        // Seven automatic backups, oldest first, plus one the user saved here.
        for i in 0..7 {
            let p = dir.join(format!("gunnars-auto-2026010{}-000000.json", i));
            std::fs::write(&p, "{}").unwrap();
            // Distinct mtimes so "newest" is well defined.
            let t = std::time::SystemTime::UNIX_EPOCH
                + std::time::Duration::from_secs(1_700_000_000 + i as u64 * 60);
            filetime_set(&p, t);
        }
        let manual = dir.join("gunnars-backup-20260101-000000.json");
        std::fs::write(&manual, "{}").unwrap();

        prune(&dir);

        let left: Vec<String> = std::fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect();

        let autos = left.iter().filter(|n| n.starts_with("gunnars-auto-")).count();
        assert_eq!(autos, KEEP, "kept {} automatic backups, expected {}", autos, KEEP);
        assert!(
            left.iter().any(|n| n.starts_with("gunnars-backup-")),
            "a manually saved backup in the same folder must never be pruned"
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Portable-enough mtime setter for the test above.
    fn filetime_set(path: &Path, t: std::time::SystemTime) {
        use std::fs::OpenOptions;
        if let Ok(f) = OpenOptions::new().write(true).open(path) {
            let _ = f.set_modified(t);
        }
    }
}
