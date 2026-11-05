#![allow(unused_imports)]
use super::*;
use crate::database;
use chrono::{Datelike, Timelike};
use rusqlite::types::Null;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex};
use tauri::{command, Manager};
use uuid::Uuid;
use std::collections::VecDeque;

// ============================================================================
// FILE COMMANDS
// ============================================================================

// `file_analyze`, `file_read` and `file_save` were removed here (3.64.1).
//
// They were three-word passthroughs — `fs::read_to_string(path)` and
// `fs::write(path, content)` with no validation at all — registered as IPC
// commands, which in a Tauri app means "any script that reaches the webview can
// read and write any file the user can". Nothing in the application ever called
// them; they existed only as reachable surface. Anything that genuinely needs a
// file has a domain command with a real guard (an attached project folder, a
// library path, a chosen dialog result).

#[command]
pub async fn dialog_open_file(
    app: tauri::AppHandle,
    data: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    use tauri_plugin_dialog::DialogExt;

    // Extract parameters from data object
    let multiple = data
        .as_ref()
        .and_then(|d| d.get("multiSelections"))
        .or_else(|| data.as_ref().and_then(|d| d.get("multiple")))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);

    let filters = data
        .as_ref()
        .and_then(|d| d.get("filters"))
        .and_then(|f| f.as_array());

    let mut builder = app.dialog().file();

    // Add filters if provided
    if let Some(filter_list) = filters {
        for filter in filter_list {
            if let (Some(name), Some(exts)) = (
                filter.get("name").and_then(|n| n.as_str()),
                filter.get("extensions").and_then(|e| e.as_array()),
            ) {
                let extensions: Vec<&str> = exts.iter().filter_map(|e| e.as_str()).collect();
                builder = builder.add_filter(name, &extensions);
            }
        }
    }

    if multiple {
        let paths = builder.blocking_pick_files();
        match paths {
            Some(p) => Ok(serde_json::json!({
                "canceled": false,
                "filePaths": p.iter().map(|path| path.to_string()).collect::<Vec<String>>()
            })),
            None => Ok(serde_json::json!({"canceled": true, "filePaths": []})),
        }
    } else {
        let path = builder.blocking_pick_file();
        match path {
            Some(p) => Ok(serde_json::json!({
                "canceled": false,
                "filePaths": [p.to_string()]
            })),
            None => Ok(serde_json::json!({"canceled": true, "filePaths": []})),
        }
    }
}

#[command]
pub async fn dialog_parse_and_upload_file(
    app: tauri::AppHandle,
    data: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let kb_id = data
        .get("knowledgeBaseId")
        .or(data.get("knowledge_base_id"))
        .and_then(|v| v.as_str())
        .ok_or("Missing knowledgeBaseId")?;

    // Check if filePath is already provided - if so, use it directly without opening dialog
    let file_path = if let Some(path) = data.get("filePath").and_then(|v| v.as_str()) {
        println!(
            "[dialog_parse_and_upload_file] Using provided filePath: {}",
            path
        );
        path.to_string()
    } else {
        // No filePath provided, open file dialog
        use tauri_plugin_dialog::DialogExt;
        println!("[dialog_parse_and_upload_file] No filePath provided, opening file dialog");

        let path = app
            .dialog()
            .file()
            .add_filter(
                "Documents",
                &[
                    "txt", "md", "pdf", "doc", "docx", "xls", "xlsx", "png", "jpg", "jpeg",
                ],
            )
            .blocking_pick_file();

        match path {
            Some(p) => p.to_string(),
            None => return Ok(serde_json::json!({"success": false, "canceled": true})),
        }
    };

    let upload_data = serde_json::json!({
        "knowledgeBaseId": kb_id,
        "filePath": file_path
    });

    println!(
        "[dialog_parse_and_upload_file] Calling knowledgebase_upload_file with data: {:?}",
        upload_data
    );
    let doc = knowledgebase_upload_file(app, upload_data).await?;
    Ok(serde_json::json!({
        "success": true,
        "document": doc
    }))
}

// ========== Environment-aware path helpers ==========

/// Get the app identifier based on build mode
/// Dev builds use a separate identifier to isolate dev data from production
fn get_app_identifier() -> &'static str {
    if cfg!(debug_assertions) {
        "com.gunnar.notebook-dev"
    } else {
        "com.gunnar.notebook"
    }
}

/// Get the base data directory path based on environment
fn get_base_data_dir() -> std::path::PathBuf {
    let app_id = get_app_identifier();
    let app_data = std::env::var("APPDATA").unwrap_or_else(|_| ".".to_string());
    // Route through the ONE resolver: an isolated launch must resolve relative
    // app paths under the isolated root, never production `%APPDATA%`.
    crate::paths::resolve_data_dir(&std::path::PathBuf::from(app_data).join(app_id))
}

/// Resolve a relative path to an absolute path in the app data directory.
/// Rejects absolute paths and path traversal attempts for safety.
fn resolve_app_path(relative_path: &str) -> String {
    let base = get_base_data_dir();
    let p = std::path::Path::new(relative_path);
    // Reject absolute paths — all app file ops must be relative to data dir.
    //
    // `is_absolute()` alone is NOT enough on Windows: `\Users\x\Startup\a.bat`
    // is root-relative (is_absolute() == false) and `C:foo` is drive-relative
    // (also false), and `Path::join` REPLACES the base for both — so the check
    // below let either through whenever the target did not exist yet.
    let reject = |why: &str| -> String {
        println!("[resolve_app_path] Rejected {} path: {}", why, relative_path);
        base.join("rejected_path").to_string_lossy().to_string()
    };
    if p.is_absolute() {
        return reject("absolute");
    }
    for component in p.components() {
        match component {
            std::path::Component::ParentDir
            | std::path::Component::RootDir
            | std::path::Component::Prefix(_) => return reject("rooted or traversing"),
            _ => {}
        }
    }
    let joined = base.join(relative_path);
    // Normalize away any ".." components by checking the result stays inside base
    // Use canonicalize if the path exists, otherwise verify no ".." components
    if let Ok(canonical) = joined.canonicalize() {
        let base_canonical = base.canonicalize().unwrap_or_else(|_| base.clone());
        if !canonical.starts_with(&base_canonical) {
            println!(
                "[resolve_app_path] Path traversal rejected: {}",
                relative_path
            );
            return base.join("rejected_path").to_string_lossy().to_string();
        }
        return canonical.to_string_lossy().to_string();
    }
    // Path doesn't exist yet (new file) — check for ".." in components
    for component in p.components() {
        if matches!(component, std::path::Component::ParentDir) {
            println!(
                "[resolve_app_path] Path traversal rejected: {}",
                relative_path
            );
            return base.join("rejected_path").to_string_lossy().to_string();
        }
    }
    joined.to_string_lossy().to_string()
}

#[command]
pub async fn fs_read(path: String) -> Result<Vec<u8>, String> {
    use std::fs::File;
    use std::io::Read;

    // Use environment-aware path resolution
    let full_path = resolve_app_path(&path);

    println!("[fs_read] Reading file: {}", full_path);

    let mut file = File::open(&full_path).map_err(|e| {
        println!("[fs_read] Failed to open file: {}", e);
        format!("Failed to open file: {}", e)
    })?;

    let mut buffer = Vec::new();
    file.read_to_end(&mut buffer).map_err(|e| {
        println!("[fs_read] Failed to read file: {}", e);
        format!("Failed to read file: {}", e)
    })?;

    println!(
        "[fs_read] Successfully read {} bytes from {}",
        buffer.len(),
        path
    );
    Ok(buffer)
}

#[command]
pub async fn fs_write(path: String, data: Vec<u8>) -> Result<(), String> {
    use std::fs::File;
    use std::io::Write;

    // Use environment-aware path resolution
    let full_path = resolve_app_path(&path);

    println!("[fs_write] Writing file: {}", full_path);

    // Create parent directories if they don't exist
    if let Some(parent) = std::path::Path::new(&full_path).parent() {
        std::fs::create_dir_all(parent).map_err(|e| {
            println!("[fs_write] Failed to create directories: {}", e);
            format!("Failed to create directories: {}", e)
        })?;
    }

    let mut file = File::create(&full_path).map_err(|e| {
        println!("[fs_write] Failed to create file: {}", e);
        format!("Failed to create file: {}", e)
    })?;

    file.write_all(&data).map_err(|e| {
        println!("[fs_write] Failed to write data: {}", e);
        format!("Failed to write data: {}", e)
    })?;

    println!(
        "[fs_write] Successfully wrote {} bytes to {}",
        data.len(),
        path
    );
    Ok(())
}

/// List directory contents - returns array of file metadata objects
#[command]
pub async fn fs_list(path: String) -> Result<Vec<serde_json::Value>, String> {
    use std::fs;

    let full_path = resolve_app_path(&path);

    println!("[fs_list] Listing directory: {}", full_path);

    let mut entries = Vec::new();

    let dir = fs::read_dir(&full_path).map_err(|e| {
        println!("[fs_list] Failed to read directory: {}", e);
        format!("Failed to read directory: {}", e)
    })?;

    for entry in dir {
        let entry = entry.map_err(|e| format!("Failed to read entry: {}", e))?;
        let path = entry.path();
        let metadata = entry.metadata().map_err(|e| format!("Failed to read metadata: {}", e))?;

        let name = path.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_string();

        let entry_type = if metadata.is_dir() { "directory" } else { "file" };

        entries.push(serde_json::json!({
            "name": name,
            "type": entry_type,
            "size": metadata.len() as i64
        }));
    }

    println!("[fs_list] Found {} entries in {}", entries.len(), path);
    Ok(entries)
}

/// Delete a file or directory
#[command]
pub async fn fs_delete(path: String) -> Result<(), String> {
    use std::fs;

    let full_path = resolve_app_path(&path);

    println!("[fs_delete] Deleting: {}", full_path);

    let path_obj = std::path::Path::new(&full_path);

    if path_obj.exists() {
        if path_obj.is_dir() {
            fs::remove_dir_all(path_obj).map_err(|e| {
                println!("[fs_delete] Failed to delete directory: {}", e);
                format!("Failed to delete directory: {}", e)
            })?;
        } else {
            fs::remove_file(path_obj).map_err(|e| {
                println!("[fs_delete] Failed to delete file: {}", e);
                format!("Failed to delete file: {}", e)
            })?;
        }
    }

    println!("[fs_delete] Successfully deleted {}", path);
    Ok(())
}


// ============================================================================
// FOLDER PICKER DIALOG
// ============================================================================

/// Open a folder picker dialog and return the selected folder path
/// In Tauri v2, we use the AppHandle to access the dialog API
#[command]
pub async fn dialog_open_folder(
    app: tauri::AppHandle,
    _data: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    use tauri_plugin_dialog::DialogExt;

    let path = app.dialog().file().blocking_pick_folder();

    match path {
        Some(p) => Ok(serde_json::json!({
            "canceled": false,
            "folderPath": p.to_string()
        })),
        None => Ok(serde_json::json!({"canceled": true, "folderPath": ""})),
    }
}

// ============================================================================
// SYSTEM FILE OPERATIONS (with absolute paths from user-selected folders)
// Includes path sandboxing: operations outside the project's attached folder
// return a warning field instead of blocking.
// ============================================================================

/// Maximum file size allowed for system_fs_read (100 MB) to prevent OOM
const MAX_FILE_SIZE_BYTES: u64 = 100 * 1024 * 1024;

/// Validate that a path is inside the allowed root folder.
///
/// THE ROOT IS MANDATORY. It used to be optional — `if let Some(root)` — and the
/// model-directed folder tools passed `rootFolder || null` whenever the project
/// had no attached folder, so the guard vanished exactly when the caller was
/// least trusted: a slipped instruction in an ingested email could read
/// `C:\Users\…\.ssh\id_rsa`, write a file anywhere on disk, or `remove_dir_all`
/// an arbitrary directory. A caller with a legitimate file operation always has
/// a root (an attached project folder, or an app-chosen path); refusing without
/// one costs nothing a PM asked for and removes the whole-disk capability.
fn validate_path(path: &str, root_folder: Option<&str>) -> Result<(), String> {
    // Reject paths with `..` components (path traversal attempt)
    let path_normalized = path.replace('\\', "/");
    for component in path_normalized.split('/') {
        if component == ".." {
            return Err(format!("Path traversal rejected: \"{}\" contains '..' component", path));
        }
    }

    let root = root_folder
        .map(str::trim)
        .filter(|r| !r.is_empty())
        .ok_or_else(|| {
            "No folder is attached to this project, so file access is refused. \
             Attach a folder to the project first."
                .to_string()
        })?;

    // Canonicalize both paths for reliable comparison (resolves symlinks, .., etc.)
    let canonical_path = std::fs::canonicalize(path);
    let canonical_root = std::fs::canonicalize(root);

    match (canonical_path, canonical_root) {
        (Ok(cp), Ok(cr)) => {
            if !cp.starts_with(&cr) {
                return Err(format!(
                    "Path traversal rejected: \"{}\" is outside the allowed root folder \"{}\"",
                    path, root
                ));
            }
        }
        // If either path can't be canonicalized (e.g., doesn't exist yet for
        // writes), fall back to a string check that respects the SEPARATOR
        // boundary: the old `starts_with` accepted `C:\Work\Projects\x` as
        // inside `C:\Work\Project`, and `C:\Work\Project-evil\x` as inside
        // `C:\Work\Project`.
        _ => {
            let normalized_path = path.replace('\\', "/");
            let normalized_root = root.replace('\\', "/").trim_end_matches('/').to_string();
            let inside = normalized_path == normalized_root
                || normalized_path.starts_with(&format!("{}/", normalized_root));
            if !inside {
                return Err(format!(
                    "Path traversal rejected: \"{}\" is outside the allowed root folder \"{}\"",
                    path, root
                ));
            }
        }
    }
    Ok(())
}

/// Read any file on the system (requires user-selected folder path)
/// Returns JSON: { data: [...bytes], warning?: string }
#[command]
pub async fn system_fs_read(path: String, root_folder: Option<String>) -> Result<serde_json::Value, String> {
    use std::fs::File;
    use std::io::Read;

    println!("[system_fs_read] Reading file: {}", path);

    // Path traversal protection — hard reject if outside root_folder
    validate_path(&path, root_folder.as_deref())?;

    // File size check — reject files > 100MB to prevent OOM
    let metadata = std::fs::metadata(&path).map_err(|e| {
        format!("Failed to read file metadata: {}", e)
    })?;
    if metadata.len() > MAX_FILE_SIZE_BYTES {
        return Err(format!(
            "File too large ({} bytes, max {} bytes)",
            metadata.len(), MAX_FILE_SIZE_BYTES
        ));
    }

    let mut file = File::open(&path).map_err(|e| {
        println!("[system_fs_read] Failed to open file: {}", e);
        format!("Failed to open file: {}", e)
    })?;

    let mut buffer = Vec::new();
    file.read_to_end(&mut buffer).map_err(|e| {
        println!("[system_fs_read] Failed to read file: {}", e);
        format!("Failed to read file: {}", e)
    })?;

    println!("[system_fs_read] Successfully read {} bytes", buffer.len());

    Ok(serde_json::json!({
        "data": buffer
    }))
}

/// Read a text file on the system, returning content as a String.
/// Much more efficient than system_fs_read for text files (no byte-array serialization).
/// Returns JSON: { content: string, warning?: string }
#[command]
pub async fn system_fs_read_text(path: String, root_folder: Option<String>) -> Result<serde_json::Value, String> {
    println!("[system_fs_read_text] Reading text file: {}", path);

    // Path traversal protection — hard reject if outside root_folder
    validate_path(&path, root_folder.as_deref())?;

    let content = std::fs::read_to_string(&path).map_err(|e| {
        println!("[system_fs_read_text] Failed to read file: {}", e);
        format!("Failed to read file: {}", e)
    })?;

    println!("[system_fs_read_text] Successfully read {} chars", content.len());

    Ok(serde_json::json!({
        "content": content
    }))
}

/// Write to any file on the system (requires user-selected folder path)
#[command]
pub async fn system_fs_write(path: String, data: Vec<u8>, root_folder: Option<String>) -> Result<serde_json::Value, String> {
    use std::fs::File;
    use std::io::Write;

    println!("[system_fs_write] Writing file: {}", path);

    // Path traversal protection — hard reject if outside root_folder
    validate_path(&path, root_folder.as_deref())?;

    // Create parent directories if they don't exist
    if let Some(parent) = std::path::Path::new(&path).parent() {
        std::fs::create_dir_all(parent).map_err(|e| {
            println!("[system_fs_write] Failed to create directories: {}", e);
            format!("Failed to create directories: {}", e)
        })?;
    }

    let mut file = File::create(&path).map_err(|e| {
        println!("[system_fs_write] Failed to create file: {}", e);
        format!("Failed to create file: {}", e)
    })?;

    file.write_all(&data).map_err(|e| {
        println!("[system_fs_write] Failed to write data: {}", e);
        format!("Failed to write data: {}", e)
    })?;

    println!("[system_fs_write] Successfully wrote {} bytes", data.len());

    Ok(serde_json::json!({}))
}

/// Write text content to any file on the system (convenience wrapper)
#[command]
pub async fn system_fs_write_text(path: String, content: String, root_folder: Option<String>) -> Result<serde_json::Value, String> {
    println!("[system_fs_write_text] Writing text file: {}", path);

    // Path traversal protection — hard reject if outside root_folder
    validate_path(&path, root_folder.as_deref())?;

    // Create parent directories if they don't exist
    if let Some(parent) = std::path::Path::new(&path).parent() {
        std::fs::create_dir_all(parent).map_err(|e| {
            format!("Failed to create directories: {}", e)
        })?;
    }

    std::fs::write(&path, &content).map_err(|e| {
        println!("[system_fs_write_text] Failed to write file: {}", e);
        format!("Failed to write file: {}", e)
    })?;

    println!("[system_fs_write_text] Successfully wrote {} chars", content.len());

    Ok(serde_json::json!({}))
}

/// List any directory on the system (requires user-selected folder path)
/// Returns JSON: { entries: [...], warning?: string }
#[command]
pub async fn system_fs_list(path: String, root_folder: Option<String>) -> Result<serde_json::Value, String> {
    use std::fs;

    println!("[system_fs_list] Listing directory: {}", path);

    // Path traversal protection — hard reject if outside root_folder
    validate_path(&path, root_folder.as_deref())?;

    let mut entries = Vec::new();

    let dir = fs::read_dir(&path).map_err(|e| {
        println!("[system_fs_list] Failed to read directory: {}", e);
        format!("Failed to read directory: {}", e)
    })?;

    for entry in dir {
        let entry = entry.map_err(|e| format!("Failed to read entry: {}", e))?;
        let path = entry.path();
        let metadata = entry.metadata().map_err(|e| format!("Failed to read metadata: {}", e))?;

        let name = path.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_string();

        let entry_type = if metadata.is_dir() { "directory" } else { "file" };

        entries.push(serde_json::json!({
            "name": name,
            "type": entry_type,
            "size": metadata.len() as i64
        }));
    }

    println!("[system_fs_list] Found {} entries", entries.len());

    Ok(serde_json::json!({
        "entries": entries
    }))
}

/// Delete any file or directory on the system (requires user-selected folder path)
#[command]
pub async fn system_fs_delete(path: String, root_folder: Option<String>) -> Result<serde_json::Value, String> {
    use std::fs;

    println!("[system_fs_delete] Deleting: {}", path);

    // Path traversal protection — hard reject if outside root_folder
    validate_path(&path, root_folder.as_deref())?;

    let path_obj = std::path::Path::new(&path);

    if path_obj.exists() {
        if path_obj.is_dir() {
            fs::remove_dir_all(path_obj).map_err(|e| {
                println!("[system_fs_delete] Failed to delete directory: {}", e);
                format!("Failed to delete directory: {}", e)
            })?;
        } else {
            fs::remove_file(path_obj).map_err(|e| {
                println!("[system_fs_delete] Failed to delete file: {}", e);
                format!("Failed to delete file: {}", e)
            })?;
        }
    }

    println!("[system_fs_delete] Successfully deleted {}", path);

    Ok(serde_json::json!({}))
}

/// Create a directory on the system
#[command]
pub async fn system_fs_mkdir(path: String, root_folder: Option<String>) -> Result<serde_json::Value, String> {
    println!("[system_fs_mkdir] Creating directory: {}", path);

    // Path traversal protection — hard reject if outside root_folder
    validate_path(&path, root_folder.as_deref())?;

    std::fs::create_dir_all(&path).map_err(|e| {
        println!("[system_fs_mkdir] Failed to create directory: {}", e);
        format!("Failed to create directory: {}", e)
    })?;

    println!("[system_fs_mkdir] Successfully created directory");

    Ok(serde_json::json!({}))
}

/// Check if a file or directory exists. Returns { exists, isDirectory, size, warning? }.
#[command]
pub async fn system_fs_exists(path: String, root_folder: Option<String>) -> Result<serde_json::Value, String> {
    println!("[system_fs_exists] Checking path: {}", path);

    // Path traversal protection — hard reject if outside root_folder
    validate_path(&path, root_folder.as_deref())?;

    let path_obj = std::path::Path::new(&path);

    let result = if path_obj.exists() {
        let metadata = std::fs::metadata(&path).map_err(|e| format!("Failed to read metadata: {}", e))?;
        serde_json::json!({
            "exists": true,
            "isDirectory": metadata.is_dir(),
            "size": metadata.len() as i64
        })
    } else {
        serde_json::json!({
            "exists": false,
            "isDirectory": false,
            "size": 0i64
        })
    };

    Ok(result)
}

// `db_query` and `db_execute` were removed here (3.64.1).
//
// Raw SQL over IPC, with no validation and no caller: `database::query_json` /
// `execute_json` turned any string reaching the webview into arbitrary SQL
// against the application database — including the settings row that holds the
// provider keys. Rust code that needs SQL calls `database::execute` directly;
// the renderer's data access goes through the ~330 domain commands, each with
// its own guard.

#[command]
pub fn task_move(id: String, kanban_column: String, sort_order: i32) -> Result<bool, String> {
    database::execute(
        "UPDATE tasks SET kanban_column=?1, sort_order=?2, updated_at=?3 WHERE id=?4",
        &[
            &kanban_column,
            &sort_order,
            &chrono::Utc::now().timestamp_millis(),
            &id,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(true)
}


// ============================================================================
// BACKUP/EXPORT COMMANDS
// ============================================================================

/// Export the WHOLE database to a JSON backup file.
///
/// This used to hand-list what to save, and therefore omitted every register
/// the app exists to keep — see `crate::backup` for the full account. Coverage
/// is now derived from `sqlite_master`, so a table added by a future migration
/// is in the backup the day it is created.
#[command]
pub async fn export_backup(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    use tauri_plugin_dialog::DialogExt;

    // Build the envelope BEFORE opening the dialog, so a failure is reported
    // before the user has chosen a destination rather than after.
    let backup_data = {
        let guard = database::get_connection();
        let conn = guard.as_ref().ok_or("Database not initialized")?;
        crate::backup::collect(conn)?
    };

    let table_count = backup_data.get("tableCount").and_then(|v| v.as_u64()).unwrap_or(0);
    let row_count = backup_data.get("rowCount").and_then(|v| v.as_u64()).unwrap_or(0);

    let file_path = app
        .dialog()
        .file()
        .add_filter("JSON Backup", &["json"])
        .set_file_name(&format!(
            "gunnars-backup-{}.json",
            chrono::Utc::now().format("%Y%m%d-%H%M%S")
        ))
        .blocking_save_file();

    match file_path {
        Some(path) => {
            let path_str = path.to_string();

            // The ONE production writer (`backup::write_backup_file`): pretty
            // JSON to a `.part` file, flushed and renamed, so an interrupted
            // write cannot leave a truncated file where a good backup used to
            // be. The restore drill drives this exact function, not a copy of it.
            crate::backup::write_backup_file(&path_str, &backup_data)?;

            // Site photos and documents are real user content that no amount of
            // SQL recovers. They ride in a sibling folder rather than base64 in
            // the JSON, so neither writing nor reading a backup has to hold the
            // whole of it in memory.
            let files = match app.path().app_data_dir() {
                Ok(dir) => crate::backup::export_files(&crate::paths::resolve_data_dir(&dir), &path_str),
                Err(e) => {
                    let mut f = crate::backup::FileCopySummary::default();
                    f.errors.push(format!("could not locate the app data directory: {}", e));
                    f
                }
            };
            for e in &files.errors {
                eprintln!("[Backup] file copy problem — {}", e);
            }

            println!(
                "[Backup] Exported {} tables / {} rows + {} file(s) to: {}",
                table_count, row_count, files.files, path_str
            );

            // Record it. The toast that reports this is gone in five seconds,
            // and it carries the one fact that says whether the backup is any
            // good. A consequential outcome that exists only while you happen
            // to be looking is the transient cousin of a silent one.
            record_backup_event(
                "backup.lastExport",
                serde_json::json!({
                    "at": chrono::Utc::now().timestamp_millis(),
                    "path": path_str,
                    "tableCount": table_count,
                    "rowCount": row_count,
                    "fileCount": files.files,
                    "fileBytes": files.bytes,
                    "fileManifestEntries": files.manifest_entries,
                    "fileErrors": files.errors,
                }),
            );

            Ok(serde_json::json!({
                "success": true,
                "path": path_str,
                "tableCount": table_count,
                "rowCount": row_count,
                "fileCount": files.files,
                "fileBytes": files.bytes,
                "fileManifestEntries": files.manifest_entries,
                "fileErrors": files.errors,
                "filesPath": crate::backup::companion_dir(&path_str).to_string_lossy(),
                "rowCounts": backup_data.get("rowCounts").cloned().unwrap_or(serde_json::json!({})),
                "excluded": backup_data.get("excluded").cloned().unwrap_or(serde_json::json!({})),
            }))
        }
        None => Ok(serde_json::json!({ "success": false, "reason": "cancelled" })),
    }
}

/// Restore from a JSON backup file.
///
/// Accepts both envelope shapes: the v2 whole-database dump, and the legacy
/// v1.1 file that carried only projects, tasks, notes, events and time entries.
/// A backup already sitting on a user disk must not become unreadable because
/// the format improved.
///
/// A restore is additive and repeatable — an id that already exists is left
/// alone, so importing into a live database never overwrites work in progress.
#[command]
pub async fn import_backup(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    use tauri_plugin_dialog::DialogExt;

    let file_path = app
        .dialog()
        .file()
        .add_filter("JSON Backup", &["json"])
        .blocking_pick_file();

    let path_str = match file_path {
        Some(p) => p.to_string(),
        None => return Ok(serde_json::json!({ "success": false, "reason": "cancelled" })),
    };

    let data: serde_json::Value = crate::backup::read_backup_file(&path_str)?;

    if !crate::backup::is_v2(&data) {
        println!("[Backup] Legacy v1.1 envelope — using the pre-2.0 importer");
        return import_backup_legacy(&path_str, &data);
    }

    let backup_schema_version = data.get("schemaVersion").and_then(|v| v.as_i64());

    let (summary, dangling_references, current_schema_version) = {
        let guard = database::get_connection();
        let conn = guard.as_ref().ok_or("Database not initialized")?;

        // The ONE restore transaction: foreign keys are suspended for the
        // duration and restored on EVERY exit path (success, failure, unwind).
        // Doing this inline let a failed BEGIN/COMMIT return early with the
        // shared connection still enforcing nothing.
        let run = crate::backup::restore_with_foreign_keys(conn, &data)?;
        if run.dangling_references > 0 {
            eprintln!(
                "[Backup] {} restored row(s) reference a missing parent",
                run.dangling_references
            );
        }
        let schema: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap_or(0);
        (run.summary, run.dangling_references, schema)
    };

    // A different schema is not fatal (unknown tables/columns are reported and
    // older backups fill defaults) but it must not be presented as a clean
    // restore of the same version.
    let schema_mismatch = backup_schema_version.filter(|v| *v != current_schema_version);

    let per_table: serde_json::Map<String, serde_json::Value> = summary
        .tables
        .iter()
        .filter(|(_, ins, skp, fail)| *ins > 0 || *skp > 0 || *fail > 0)
        .map(|(t, ins, skp, fail)| {
            (
                t.clone(),
                serde_json::json!({ "imported": ins, "skipped": skp, "failed": fail }),
            )
        })
        .collect();

    // A rejected row is NOT "already present". Folding the two together is how a
    // restore reports a friendly number while having quietly lost data.
    for f in &summary.failures {
        eprintln!("[Backup] restore rejected rows — {}", f);
    }

    // Bring the documents and site photos back too. A missing companion folder
    // is reported rather than passed over — a restore that silently recovers
    // half the project is the failure this whole path exists to prevent.
    let files = match app.path().app_data_dir() {
        Ok(dir) => crate::backup::import_files(&crate::paths::resolve_data_dir(&dir), &path_str),
        Err(e) => {
            let mut f = crate::backup::FileCopySummary::default();
            f.errors.push(format!("could not locate the app data directory: {}", e));
            f
        }
    };
    for e in &files.errors {
        eprintln!("[Backup] file restore problem — {}", e);
    }

    // `success` means the restore transaction COMPLETED. Anything the restore
    // could not land is reported as `partial`, never folded into a clean
    // success — the same rule that keeps a rejected row from reading as
    // "already present".
    let partial = summary.failed > 0
        || !summary.missing_tables.is_empty()
        || !summary.ignored_columns.is_empty()
        || dangling_references > 0
        || !files.errors.is_empty()
        || !summary.credentials_need_reentry.is_empty()
        || schema_mismatch.is_some();

    println!(
        "[Backup] Import complete from: {} | {} imported, {} already present, {} REJECTED, {} file(s) restored",
        path_str, summary.inserted, summary.skipped, summary.failed, files.files
    );

    // A restore result is the single fact that says whether a recovery worked.
    // It must be readable after the fact, not only in the moment.
    record_backup_event(
        "backup.lastRestore",
        serde_json::json!({
            "at": chrono::Utc::now().timestamp_millis(),
            "path": path_str,
            "imported": summary.inserted,
            "skipped": summary.skipped,
            "failed": summary.failed,
            "failures": summary.failures,
            "partial": partial,
            "foreignKeyViolations": dangling_references,
            "fileCount": files.files,
            "fileErrors": files.errors,
            "fileManifestVerified": files.manifest_verified,
            "fileManifestEntries": files.manifest_entries,
            "fileManifestFailures": files.manifest_failures,
            "unknownTables": summary.missing_tables,
            "ignoredColumns": summary.ignored_columns,
            "backupSchemaVersion": backup_schema_version,
            "currentSchemaVersion": current_schema_version,
            "schemaMismatch": schema_mismatch,
            "credentialsNeedReentry": summary.credentials_need_reentry,
        }),
    );

    Ok(serde_json::json!({
        "success": true,
        "partial": partial,
        "format": "2.0",
        "imported": summary.inserted,
        "skipped": summary.skipped,
        "failed": summary.failed,
        "failures": summary.failures,
        "foreignKeyViolations": dangling_references,
        "fileCount": files.files,
        "fileErrors": files.errors,
        "fileManifestVerified": files.manifest_verified,
        "fileManifestEntries": files.manifest_entries,
        "fileManifestFailures": files.manifest_failures,
        "tables": per_table,
        "unknownTables": summary.missing_tables,
        "ignoredColumns": summary.ignored_columns,
        "backupSchemaVersion": backup_schema_version,
        "currentSchemaVersion": current_schema_version,
        "schemaMismatch": schema_mismatch,
        // Stage 2E (F6) — restoring the rest of the backup is never blocked
        // by this; a truthful "portable data is fine, these N credentials
        // need re-entry on this device" instead of an unqualified success.
        "credentialsNeedReentry": summary.credentials_need_reentry,
    }))
}

/// Store one backup/restore outcome in `app_state` so the panel can show it
/// later. Deliberately best-effort: failing to RECORD a successful backup must
/// never turn it into a reported failure.
fn record_backup_event(key: &str, value: serde_json::Value) {
    let json = serde_json::to_string(&value).unwrap_or_else(|_| "{}".to_string());
    if let Err(e) = crate::commands::app_state_set(key.to_string(), json) {
        eprintln!("[Backup] could not record {}: {}", key, e);
    }
}

// ---- Legacy (v1.1) import helpers ----------------------------------------
// Field accessors for the hand-listed envelope. Only import_backup_legacy
// uses these; the v2 path reads column names straight out of the file.
fn ib_str(v: &serde_json::Value, key: &str) -> Option<String> {
    v.get(key).and_then(|x| x.as_str()).map(|s| s.to_string())
}

fn ib_int(v: &serde_json::Value, key: &str) -> Option<i64> {
    v.get(key).and_then(|x| x.as_i64())
}

fn ib_float(v: &serde_json::Value, key: &str) -> Option<f64> {
    v.get(key).and_then(|x| x.as_f64())
}

fn ib_bool(v: &serde_json::Value, key: &str) -> i64 {
    match v.get(key) {
        Some(x) if x.is_boolean() => if x.as_bool().unwrap_or(false) { 1 } else { 0 },
        Some(x) if x.is_i64() => x.as_i64().unwrap_or(0).min(1).max(0),
        _ => 0,
    }
}

fn ib_arr(v: &serde_json::Value, key: &str) -> String {
    match v.get(key) {
        Some(x) if x.is_array() => serde_json::to_string(x).unwrap_or_else(|_| "[]".to_string()),
        Some(x) if x.is_string() => x.as_str().unwrap_or("[]").to_string(),
        _ => "[]".to_string(),
    }
}

fn ib_obj(v: &serde_json::Value, key: &str) -> String {
    match v.get(key) {
        Some(x) if x.is_object() => serde_json::to_string(x).unwrap_or_else(|_| "{}".to_string()),
        Some(x) if x.is_string() => x.as_str().unwrap_or("{}").to_string(),
        _ => "{}".to_string(),
    }
}

/// The pre-2.0 importer, kept so existing backup files still restore.
fn import_backup_legacy(
    path_str: &str,
    data: &serde_json::Value,
) -> Result<serde_json::Value, String> {
    let path_str = path_str.to_string();
    let data = data.clone();

    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let now = chrono::Utc::now().timestamp_millis();

    let mut imported = std::collections::HashMap::<&str, usize>::new();
    let mut skipped = std::collections::HashMap::<&str, usize>::new();

    // ---- projects ----
    {
        let mut imp = 0usize;
        let mut skp = 0usize;
        if let Some(arr) = data.get("projects").and_then(|v| v.as_array()) {
            for item in arr {
                let id = match ib_str(item, "id") { Some(v) => v, None => continue };
                let rows = conn.execute(
                    "INSERT OR IGNORE INTO projects
                        (id, name, description, type, status, start_date, end_date, budget, color, icon, metadata, created_at, updated_at)
                     VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
                    rusqlite::params![
                        id,
                        ib_str(item, "name").unwrap_or_default(),
                        ib_str(item, "description"),
                        ib_str(item, "type").unwrap_or_else(|| "general".to_string()),
                        ib_str(item, "status").unwrap_or_else(|| "planning".to_string()),
                        ib_int(item, "startDate"),
                        ib_int(item, "endDate"),
                        ib_float(item, "budget"),
                        ib_str(item, "color").unwrap_or_else(|| "#3b82f6".to_string()),
                        ib_str(item, "icon"),
                        ib_obj(item, "metadata"),
                        ib_int(item, "createdAt").unwrap_or(now),
                        ib_int(item, "updatedAt").unwrap_or(now),
                    ],
                ).unwrap_or(0);
                if rows > 0 { imp += 1; } else { skp += 1; }
            }
        }
        imported.insert("projects", imp);
        skipped.insert("projects", skp);
    }

    // ---- tasks ----
    {
        let mut imp = 0usize;
        let mut skp = 0usize;
        if let Some(arr) = data.get("tasks").and_then(|v| v.as_array()) {
            for item in arr {
                let id = match ib_str(item, "id") { Some(v) => v, None => continue };
                let rows = conn.execute(
                    "INSERT OR IGNORE INTO tasks
                        (id, project_id, title, description, status, priority, assignee,
                         estimated_hours, actual_hours, dependencies, tags, due_date,
                         start_date, kanban_column, sort_order, completed_at, created_at, updated_at, metadata)
                     VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19)",
                    rusqlite::params![
                        id,
                        ib_str(item, "projectId"),
                        ib_str(item, "title").unwrap_or_default(),
                        ib_str(item, "description"),
                        ib_str(item, "status").unwrap_or_else(|| "todo".to_string()),
                        ib_str(item, "priority").unwrap_or_else(|| "medium".to_string()),
                        ib_str(item, "assignee"),
                        ib_float(item, "estimatedHours"),
                        ib_float(item, "actualHours"),
                        ib_arr(item, "dependencies"),
                        ib_arr(item, "tags"),
                        ib_int(item, "dueDate"),
                        ib_int(item, "startDate"),
                        ib_str(item, "kanbanColumn").unwrap_or_else(|| "todo".to_string()),
                        ib_int(item, "sortOrder").unwrap_or(0),
                        ib_int(item, "completedAt"),
                        ib_int(item, "createdAt").unwrap_or(now),
                        ib_int(item, "updatedAt").unwrap_or(now),
                        ib_obj(item, "metadata"),
                    ],
                ).unwrap_or(0);
                if rows > 0 { imp += 1; } else { skp += 1; }
            }
        }
        imported.insert("tasks", imp);
        skipped.insert("tasks", skp);
    }

    // ---- notes ----
    {
        let mut imp = 0usize;
        let mut skp = 0usize;
        if let Some(arr) = data.get("notes").and_then(|v| v.as_array()) {
            for item in arr {
                let id = match ib_str(item, "id") { Some(v) => v, None => continue };
                let rows = conn.execute(
                    "INSERT OR IGNORE INTO notes
                        (id, project_id, title, content, plain_text, tags, linked_entities, is_pinned, created_at, updated_at)
                     VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
                    rusqlite::params![
                        id,
                        ib_str(item, "projectId"),
                        ib_str(item, "title").unwrap_or_default(),
                        ib_str(item, "content").unwrap_or_default(),
                        ib_str(item, "plainText"),
                        ib_arr(item, "tags"),
                        ib_arr(item, "linkedEntities"),
                        ib_bool(item, "isPinned"),
                        ib_int(item, "createdAt").unwrap_or(now),
                        ib_int(item, "updatedAt").unwrap_or(now),
                    ],
                ).unwrap_or(0);
                if rows > 0 { imp += 1; } else { skp += 1; }
            }
        }
        imported.insert("notes", imp);
        skipped.insert("notes", skp);
    }

    // ---- events ----
    {
        let mut imp = 0usize;
        let mut skp = 0usize;
        if let Some(arr) = data.get("events").and_then(|v| v.as_array()) {
            for item in arr {
                let id = match ib_str(item, "id") { Some(v) => v, None => continue };
                let rows = conn.execute(
                    "INSERT OR IGNORE INTO events
                        (id, project_id, task_id, title, description, type, start_date, end_date,
                         start_time, end_time, all_day, recurrence, attendees, location, color, created_at, updated_at)
                     VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17)",
                    rusqlite::params![
                        id,
                        ib_str(item, "projectId"),
                        ib_str(item, "taskId"),
                        ib_str(item, "title").unwrap_or_default(),
                        ib_str(item, "description"),
                        ib_str(item, "type").unwrap_or_else(|| "meeting".to_string()),
                        ib_int(item, "startDate"),
                        ib_int(item, "endDate"),
                        ib_int(item, "startTime"),
                        ib_int(item, "endTime"),
                        ib_bool(item, "allDay"),
                        ib_str(item, "recurrence"),
                        ib_arr(item, "attendees"),
                        ib_str(item, "location"),
                        ib_str(item, "color"),
                        ib_int(item, "createdAt").unwrap_or(now),
                        ib_int(item, "updatedAt").unwrap_or(now),
                    ],
                ).unwrap_or(0);
                if rows > 0 { imp += 1; } else { skp += 1; }
            }
        }
        imported.insert("events", imp);
        skipped.insert("events", skp);
    }

    // ---- time_entries ----
    {
        let mut imp = 0usize;
        let mut skp = 0usize;
        if let Some(arr) = data.get("timeEntries").and_then(|v| v.as_array()) {
            for item in arr {
                let id = match ib_str(item, "id") { Some(v) => v, None => continue };
                let rows = conn.execute(
                    "INSERT OR IGNORE INTO time_entries
                        (id, project_id, task_id, user_name, description, start_time, end_time,
                         duration_minutes, billable, hourly_rate, cost, created_at, updated_at)
                     VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
                    rusqlite::params![
                        id,
                        ib_str(item, "projectId"),
                        ib_str(item, "taskId"),
                        ib_str(item, "userName").unwrap_or_default(),
                        ib_str(item, "description").unwrap_or_default(),
                        ib_int(item, "startTime").unwrap_or(now),
                        ib_int(item, "endTime"),
                        ib_int(item, "durationMinutes").unwrap_or(0),
                        ib_bool(item, "billable"),
                        ib_float(item, "hourlyRate"),
                        ib_float(item, "cost").unwrap_or(0.0),
                        ib_int(item, "createdAt").unwrap_or(now),
                        ib_int(item, "updatedAt").unwrap_or(now),
                    ],
                ).unwrap_or(0);
                if rows > 0 { imp += 1; } else { skp += 1; }
            }
        }
        imported.insert("time_entries", imp);
        skipped.insert("time_entries", skp);
    }

    println!(
        "[Backup] Import complete from: {} | imported: {:?} | skipped: {:?}",
        path_str, imported, skipped
    );

    Ok(serde_json::json!({
        "success": true,
        "imported": {
            "projects":    imported.get("projects").unwrap_or(&0),
            "tasks":       imported.get("tasks").unwrap_or(&0),
            "notes":       imported.get("notes").unwrap_or(&0),
            "events":      imported.get("events").unwrap_or(&0),
            "timeEntries": imported.get("time_entries").unwrap_or(&0),
        },
        "skipped": {
            "projects":    skipped.get("projects").unwrap_or(&0),
            "tasks":       skipped.get("tasks").unwrap_or(&0),
            "notes":       skipped.get("notes").unwrap_or(&0),
            "events":      skipped.get("events").unwrap_or(&0),
            "timeEntries": skipped.get("time_entries").unwrap_or(&0),
        }
    }))
}


// ============================================================================
// DIAGNOSTIC TOOLS
// ============================================================================

/// Diagnostic info about job states
#[derive(Debug, Serialize, Deserialize, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct JobDiagnostics {
    pub total_jobs: i64,
    pub queued_count: i64,
    pub running_count: i64,
    pub completed_count: i64,
    pub failed_count: i64,
    pub paused_count: i64,
    pub recent_jobs: Vec<IngestJobView>,
}

/// Get diagnostic information about all ingest jobs
#[command]
pub fn get_job_diagnostics() -> Result<JobDiagnostics, String> {
    let guard = database::get_connection();
    let conn = guard
        .as_ref()
        .ok_or_else(|| "Database not initialized or locked".to_string())?;

    // Get counts by status
    let get_count = |status: &str| -> i64 {
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM ingest_jobs WHERE status = ?1",
                [status],
                |row| row.get(0),
            )
            .unwrap_or(0);
        count
    };

    let queued = get_count("queued");
    let running = get_count("running");
    let completed = get_count("completed");
    let failed = get_count("failed");
    let paused = get_count("paused");
    let total = queued + running + completed + failed + paused;

    // Get recent jobs
    let mut stmt = conn
        .prepare(
            "SELECT id, asset_id, job_type, status, progress, current_step, current_page, total_pages, retry_count, error, created_at
             FROM ingest_jobs ORDER BY created_at DESC LIMIT 10"
        )
        .map_err(|e| e.to_string())?;

    let jobs: Vec<IngestJobView> = stmt
        .query_map([], |row| {
            Ok(IngestJobView {
                id: row.get(0)?,
                asset_id: row.get(1)?,
                job_type: row.get::<_, String>(2)?.to_uppercase(),
                status: row.get::<_, String>(3)?.to_lowercase(),
                progress: row.get(4)?,
                current_step: row.get(5)?,
                current_page: row.get(6)?,
                total_pages: row.get(7)?,
                retry_count: row.get(8)?,
                error: row.get(9)?,
                created_at: row.get(10)?,
            })
        })
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();

    println!("[Diagnostics] Job stats: total={}, queued={}, running={}, completed={}, failed={}, paused={}", 
        total, queued, running, completed, failed, paused);

    Ok(JobDiagnostics {
        total_jobs: total,
        queued_count: queued,
        running_count: running,
        completed_count: completed,
        failed_count: failed,
        paused_count: paused,
        recent_jobs: jobs,
    })
}


// ============================================================================
// WEB SEARCH (DuckDuckGo Instant Answer API — no API key required)
// ============================================================================

/// Search the web via DuckDuckGo Instant Answer API.
/// Returns a formatted markdown string: abstract paragraph + up to 5 related topics.
#[command]
pub async fn web_search(query: String) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .user_agent("GunnarsNotebook/1.0")
        .build()
        .map_err(|e| format!("HTTP client error: {}", e))?;

    let resp: serde_json::Value = client
        .get("https://api.duckduckgo.com/")
        .query(&[
            ("q", query.as_str()),
            ("format", "json"),
            ("no_html", "1"),
            ("skip_disambig", "1"),
        ])
        .send()
        .await
        .map_err(|e| format!("Search request failed: {}", e))?
        .json()
        .await
        .map_err(|e| format!("Search response parse error: {}", e))?;

    let mut parts: Vec<String> = Vec::new();

    // Primary abstract
    if let Some(text) = resp["AbstractText"].as_str().filter(|s| !s.is_empty()) {
        let source = resp["AbstractSource"].as_str().unwrap_or("");
        let url = resp["AbstractURL"].as_str().unwrap_or("");
        if source.is_empty() {
            parts.push(text.to_string());
        } else {
            parts.push(format!("**{}:** {}", source, text));
        }
        if !url.is_empty() {
            parts.push(format!("Source: {}", url));
        }
    }

    // Related topics (up to 5)
    if let Some(topics) = resp["RelatedTopics"].as_array() {
        let related: Vec<String> = topics
            .iter()
            .filter_map(|t| {
                let text = t["Text"].as_str().filter(|s| !s.is_empty())?;
                let url = t["FirstURL"].as_str().unwrap_or("");
                if url.is_empty() {
                    Some(format!("• {}", text))
                } else {
                    Some(format!("• {} ({})", text, url))
                }
            })
            .take(5)
            .collect();
        if !related.is_empty() {
            if !parts.is_empty() {
                parts.push(String::new());
            }
            parts.push("**Related:**".to_string());
            parts.extend(related);
        }
    }

    if parts.is_empty() {
        Ok(format!("No results found for: {}", query))
    } else {
        Ok(parts.join("\n"))
    }
}


// ============================================================================
// PROJECT EXPORT (Markdown report saved to Downloads folder)
// ============================================================================

/// Generate a markdown project report and save it to the user's Downloads folder.
/// Returns { "path": "/absolute/path/to/ProjectName_YYYYMMDD.md" }
#[command]
pub fn project_export_doc(
    project_id: String,
    format: Option<String>,
    _template: Option<String>,
) -> Result<serde_json::Value, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    // ── Fetch project ──────────────────────────────────────────────────────
    let project: Project = conn
        .query_row(
            "SELECT * FROM projects WHERE id = ?1",
            [&project_id],
            |row| {
                Ok(Project {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    description: row.get(2)?,
                    project_type: row.get(3)?,
                    status: row.get(4)?,
                    start_date: row.get(5)?,
                    end_date: row.get(6)?,
                    budget: row.get(7)?,
                    color: row.get(8)?,
                    icon: row.get(9)?,
                    metadata: row
                        .get::<_, Option<String>>(10)?
                        .and_then(|s| serde_json::from_str(&s).ok()),
                    created_at: row.get(11)?,
                    updated_at: row.get(12)?,
                    project_nr: row.get::<_, String>(13).unwrap_or_default(),
                    lifecycle: row.get::<_, String>(14).unwrap_or_else(|_| "active".to_string()),
                    lifecycle_changed_at: row.get(15).unwrap_or(None),
                    lifecycle_changed_by: row.get::<_, String>(16).unwrap_or_default(),
                    lifecycle_note: row.get::<_, String>(17).unwrap_or_default(),
                })
            },
        )
        .map_err(|_| format!("Project '{}' not found", project_id))?;

    // ── Fetch tasks ────────────────────────────────────────────────────────
    let mut task_stmt = conn
        .prepare(
            "SELECT title, status, priority, due_date \
             FROM tasks WHERE project_id = ?1 ORDER BY sort_order ASC",
        )
        .map_err(|e| e.to_string())?;

    let tasks: Vec<(String, String, String, Option<i64>)> = task_stmt
        .query_map([&project_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, Option<i64>>(3)?,
            ))
        })
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();

    // ── Fetch notes (most recent 10) ───────────────────────────────────────
    let mut note_stmt = conn
        .prepare(
            "SELECT title, plain_text, created_at \
             FROM notes WHERE project_id = ?1 ORDER BY updated_at DESC LIMIT 10",
        )
        .map_err(|e| e.to_string())?;

    let notes: Vec<(String, String, i64)> = note_stmt
        .query_map([&project_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?.unwrap_or_default(),
                row.get::<_, i64>(2)?,
            ))
        })
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();

    // ── Build markdown report ──────────────────────────────────────────────
    let now = chrono::Utc::now();
    let mut md = format!(
        "# Project Report: {}\n\n**Generated:** {}\n\n",
        project.name,
        now.format("%Y-%m-%d %H:%M UTC")
    );

    md.push_str("## Overview\n\n");
    md.push_str(&format!("- **Type:** {}\n", project.project_type));
    md.push_str(&format!("- **Status:** {}\n", project.status));
    if !project.description.is_empty() {
        md.push_str(&format!("- **Description:** {}\n", project.description));
    }
    if let Some(budget) = project.budget {
        md.push_str(&format!("- **Budget:** ${:.2}\n", budget));
    }
    md.push('\n');

    // Tasks table
    if !tasks.is_empty() {
        md.push_str("## Tasks\n\n");
        md.push_str("| Title | Status | Priority | Due Date |\n");
        md.push_str("|-------|--------|----------|----------|\n");
        for (title, status, priority, due_ts) in &tasks {
            let due = due_ts
                .and_then(|ts| chrono::DateTime::from_timestamp(ts / 1000, 0))
                .map(|dt| dt.format("%Y-%m-%d").to_string())
                .unwrap_or_else(|| "—".to_string());
            md.push_str(&format!(
                "| {} | {} | {} | {} |\n",
                title, status, priority, due
            ));
        }
        md.push('\n');
    }

    // Notes
    if !notes.is_empty() {
        md.push_str("## Notes\n\n");
        for (title, text, _created) in &notes {
            md.push_str(&format!("### {}\n\n", title));
            if !text.is_empty() {
                let preview = if text.len() > 500 {
                    crate::text::truncate_chars(&text, 500)
                } else {
                    text.as_str()
                };
                md.push_str(preview);
                if text.len() > 500 {
                    md.push_str("\n\n*… (truncated)*");
                }
                md.push_str("\n\n");
            }
        }
    }

    // ── Save to Downloads folder ───────────────────────────────────────────
    let downloads = dirs::download_dir()
        .or_else(|| dirs::home_dir())
        .ok_or_else(|| "Could not resolve Downloads directory".to_string())?;

    let safe_name: String = project
        .name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let date_str = now.format("%Y%m%d").to_string();
    let _format_ext = format.as_deref().unwrap_or("md"); // always md for now
    let filename = format!("{}_{}.md", safe_name, date_str);
    let path = downloads.join(&filename);

    std::fs::write(&path, &md).map_err(|e| format!("Failed to write report: {}", e))?;

    let path_str = path.to_string_lossy().to_string();
    println!("[Commands] Project report exported: {}", path_str);

    Ok(serde_json::json!({ "path": path_str }))
}


// ============================================================================
// TRACE BUFFER - Persistent trace sink that survives renderer freeze
// ============================================================================


// Thread-safe ring buffer for trace events
static TRACE_BUFFER: std::sync::OnceLock<Mutex<VecDeque<TraceEvent>>> = std::sync::OnceLock::new();

const MAX_TRACE_EVENTS: usize = 200;

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct TraceEvent {
    pub timestamp: i64,
    pub request_id: String,
    pub checkpoint: String,
    pub elapsed_ms: u64,
    pub metadata: Option<serde_json::Value>,
}

impl TraceEvent {
    pub fn new(
        request_id: String,
        checkpoint: String,
        elapsed_ms: u64,
        metadata: Option<serde_json::Value>,
    ) -> Self {
        Self {
            timestamp: chrono::Utc::now().timestamp_millis(),
            request_id,
            checkpoint,
            elapsed_ms,
            metadata,
        }
    }
}

fn get_trace_buffer() -> &'static Mutex<VecDeque<TraceEvent>> {
    TRACE_BUFFER.get_or_init(|| Mutex::new(VecDeque::with_capacity(MAX_TRACE_EVENTS)))
}

/// Write a trace event to the persistent ring buffer.
/// This survives renderer freeze because it's stored in Rust backend memory.
#[command]
pub fn trace_write(
    request_id: String,
    checkpoint: String,
    elapsed_ms: u64,
    metadata: Option<serde_json::Value>,
) -> Result<(), String> {
    let buffer = get_trace_buffer();
    let mut guard = buffer.lock().map_err(|e| e.to_string())?;

    let event = TraceEvent::new(request_id.clone(), checkpoint.clone(), elapsed_ms, metadata);

    // Ring buffer behavior: remove oldest if at capacity
    if guard.len() >= MAX_TRACE_EVENTS {
        guard.pop_front();
    }
    guard.push_back(event);

    // Also print to stderr for debugging
    eprintln!(
        "[TRACE] {}: {} (+{}ms)",
        request_id.clone(),
        checkpoint.clone(),
        elapsed_ms
    );

    Ok(())
}

/// Dump the last N trace events for debugging.
/// Use this after a renderer freeze to see what checkpoint completed last.
#[command]
pub fn trace_dump(last_n: Option<usize>) -> Result<Vec<TraceEvent>, String> {
    let buffer = get_trace_buffer();
    let guard = buffer.lock().map_err(|e| e.to_string())?;

    let count = last_n.unwrap_or(MAX_TRACE_EVENTS).min(guard.len());

    Ok(guard.iter().rev().take(count).cloned().collect())
}

/// Clear all trace events.
#[command]
pub fn trace_clear() -> Result<(), String> {
    let buffer = get_trace_buffer();
    let mut guard = buffer.lock().map_err(|e| e.to_string())?;
    guard.clear();
    Ok(())
}

// ============================================================================
// OUTLOOK INBOX (the app's one inbound sense)
// ============================================================================

/// Read recent mail from classic Outlook and return it as structured JSON.
///
/// Until this existed, the ONLY way information entered Gunnars Notebook was a
/// human typing or pasting it. Atlas could reason across nine registers and
/// learn nothing on its own, which is the difference between an assistant that
/// answers questions about a project and one that notices things.
///
/// The script is embedded with `include_str!` rather than shipped as a resource:
/// it then behaves identically in `dev:tauri` and in the packaged build, cannot
/// go missing from an install, and needs no bundling configuration.
///
/// STRICTLY READ-ONLY. It never sends, moves, deletes or marks anything read —
/// reading can be retried safely, and everything else needs a human decision.
///
/// LOSSLESS PAGING: `since_ms`/`until_ms` bound an inclusive window, `max_items`
/// is the page size, and the returned JSON carries `truncated`/`complete` plus a
/// `(cursor_time_ms, cursor_entry_id)` continuation the caller feeds back in. A
/// page cap can therefore never skip mail; see `scripts/outlook_inbox.ps1`.
///
/// PROVIDER-SIDE SEARCH: `search_text` / `from_text` / `subject_text` filter the
/// same window walk (every word must appear in the relevant fields, case
/// insensitive). This is what answers "find the email about the drainage issue
/// from three months ago" when the message was never ingested, so no stored
/// record can match it. Read-only, and the caller ingests the result through the
/// SAME path as any other read — one ledger, one identity.
/// Folder scope (v3.67.0): `include_subfolders` walks the Inbox's descendant
/// folders, where Outlook rules file mail; `include_archive` adds any
/// top-level "Archive" folder a store exposes. Deleted Items and Junk are NEVER
/// included, whatever these say — they are siblings of the Inbox, not children,
/// so a walk that starts at the Inbox cannot reach them. Both default off: an
/// ordinary window read must not pay for a wider walk.
#[command]
pub fn outlook_fetch_inbox(
    hours_back: Option<i64>,
    since_ms: Option<i64>,
    until_ms: Option<i64>,
    max_items: Option<i64>,
    cursor_time_ms: Option<i64>,
    cursor_entry_id: Option<String>,
    max_scan: Option<i64>,
    unread_only: Option<bool>,
    search_text: Option<String>,
    from_text: Option<String>,
    subject_text: Option<String>,
    include_subfolders: Option<bool>,
    include_archive: Option<bool>,
) -> Result<serde_json::Value, String> {
    use std::io::Write;
    use std::process::{Command, Stdio};
    use std::sync::mpsc;
    use std::time::Duration;

    const SCRIPT: &str = include_str!("../../../scripts/outlook_inbox.ps1");

    // Write to a per-run temp file. `-Command -` via stdin would avoid the file,
    // but a script this size hits PowerShell's command-line parsing limits and
    // mangles the here-strings.
    //
    // The name carries a RANDOM component and the file is created with
    // `create_new`, so a local process cannot pre-plant this path (a junction or
    // a file we would then follow) or race-overwrite the script between our
    // write and the `-ExecutionPolicy Bypass` run. A predictable
    // `gn_outlook_inbox_<pid>.ps1` was creatable by anything running as the same
    // user before the app got there.
    let mut path = std::env::temp_dir();
    path.push(format!("gn_outlook_inbox_{}_{}.ps1", std::process::id(), uuid::Uuid::new_v4().simple()));
    {
        let mut f = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .map_err(|e| format!("Could not stage the Outlook script: {}", e))?;
        f.write_all(SCRIPT.as_bytes())
            .map_err(|e| format!("Could not stage the Outlook script: {}", e))?;
    }

    // Resolve PowerShell by ABSOLUTE path. The packaged app does not inherit a
    // shell PATH, so a bare "powershell.exe" fails with "program not found" —
    // verified against the real build before this was added.
    let ps_exe = {
        let sysroot = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".to_string());
        let candidates = [
            format!(r"{}\System32\WindowsPowerShell\v1.0\powershell.exe", sysroot),
            format!(r"{}\SysWOW64\WindowsPowerShell\v1.0\powershell.exe", sysroot),
        ];
        candidates
            .iter()
            .find(|c| std::path::Path::new(c).exists())
            .cloned()
            .unwrap_or_else(|| "powershell.exe".to_string())
    };

    let mut cmd = Command::new(&ps_exe);
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
    ])
    .arg(&path)
    .arg("-HoursBack")
    .arg(hours_back.unwrap_or(24).to_string())
    .arg("-MaxItems")
    .arg(max_items.unwrap_or(25).to_string())
    .arg("-MaxScan")
    .arg(max_scan.unwrap_or(50_000).to_string())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());

    // Explicit window bounds override HoursBack, and a continuation cursor
    // resumes a page chain exactly after the last returned message.
    if let Some(since) = since_ms {
        cmd.arg("-SinceMs").arg(since.to_string());
    }
    if let Some(until) = until_ms {
        cmd.arg("-UntilMs").arg(until.to_string());
    }
    if let Some(cursor_ms) = cursor_time_ms {
        cmd.arg("-CursorTimeMs").arg(cursor_ms.to_string());
    }
    if let Some(cursor_id) = cursor_entry_id.as_deref().filter(|s| !s.is_empty()) {
        cmd.arg("-CursorEntryId").arg(cursor_id);
    }

    if unread_only.unwrap_or(false) {
        cmd.arg("-UnreadOnly");
    }

    // Folder scope. Inbox-only remains the default; a caller that knows the mail
    // may have been filed asks for more. Deleted Items and Junk are excluded in
    // the script itself, not here.
    if include_subfolders.unwrap_or(false) {
        cmd.arg("-IncludeSubfolders");
    }
    if include_archive.unwrap_or(false) {
        cmd.arg("-IncludeArchive");
    }

    // Provider-side search filters — free text the MODEL chose, and the model
    // reads email, so these values are not trusted. Each is passed as ONE argv
    // element in PowerShell's `-Param:value` form, never as `-Param` `value`:
    // with `-File`, a separate argument that starts with `-` is parsed as a
    // parameter NAME, so a phrase such as "-IncludeArchive" or
    // "-FixturePath:C:\x.json" failed the whole read (measured). The colon form
    // binds the value verbatim whatever it contains — dashes, quotes, `$`, `;`,
    // Icelandic — and can never bind a different parameter.
    // Guard: `outlookReader.test.ts` → "free-text values bind verbatim".
    for (flag, value) in [
        ("-SearchText", search_text.as_deref()),
        ("-FromText", from_text.as_deref()),
        ("-SubjectText", subject_text.as_deref()),
    ] {
        if let Some(v) = value.map(str::trim).filter(|v| !v.is_empty()) {
            cmd.arg(format!("{}:{}", flag, v));
        }
    }

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW — no console flash
    }

    let child = cmd.spawn().map_err(|e| format!("Could not start PowerShell: {}", e))?;

    // A wedged Outlook COM call can block past the script's own bounds, and this
    // runs on a Tauri command thread — so wait with a ceiling rather than
    // letting a stuck mailbox hang the app.
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(child.wait_with_output());
    });

    let output = match rx.recv_timeout(Duration::from_secs(90)) {
        Ok(Ok(o)) => o,
        Ok(Err(e)) => {
            let _ = std::fs::remove_file(&path);
            return Err(format!("PowerShell failed: {}", e));
        }
        Err(_) => {
            let _ = std::fs::remove_file(&path);
            return Err(
                "Outlook did not respond within 90 seconds. It may be showing a prompt that nothing can see \
                 — open classic Outlook, clear any dialog, and try again."
                    .to_string(),
            );
        }
    };
    let _ = std::fs::remove_file(&path);

    let stdout = String::from_utf8_lossy(&output.stdout);
    let trimmed = stdout.trim();

    if trimmed.is_empty() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!(
            "The Outlook reader produced no output. {}",
            if stderr.trim().is_empty() { "No error was reported." } else { stderr.trim() }
        ));
    }

    // The script reports its own failures as `{ ok: false, reason }` and exits 0,
    // so the caller always gets a sentence it can show rather than an exit code.
    serde_json::from_str::<serde_json::Value>(trimmed)
        .map_err(|e| format!("Could not parse the Outlook reader's output ({}): {}", e, trimmed.chars().take(300).collect::<String>()))
}

// ============================================================================
// OUTLOOK CALENDAR (the forward-looking half of the inbound sense)
// ============================================================================

/// The calendar reader's test-only fixture seam.
///
/// It is honoured ONLY on an isolated data root (`paths::is_isolated()`). A
/// normal production root ignores `GNN_OUTLOOK_CALENDAR_FIXTURE` entirely and
/// takes the ordinary Outlook path. On an isolated root a configured fixture is
/// fail-closed: unreadable or malformed JSON is an error, never a silent
/// fallback to the real calendar.
fn calendar_fixture_response(
    fixture_var: Option<String>,
    isolated: bool,
) -> Result<Option<serde_json::Value>, String> {
    if !isolated {
        return Ok(None);
    }
    let Some(raw) = fixture_var else {
        return Ok(None);
    };
    let fixture = raw.trim();
    if fixture.is_empty() {
        return Ok(None);
    }
    let body = std::fs::read_to_string(fixture)
        .map_err(|e| format!("Could not read the calendar fixture: {}", e))?;
    let parsed: serde_json::Value = serde_json::from_str(&body)
        .map_err(|e| format!("The calendar fixture is not valid JSON: {}", e))?;
    Ok(Some(parsed))
}

/// Read upcoming meetings from classic Outlook and return them as structured JSON.
///
/// The companion to `outlook_fetch_inbox`: that one looks backward at mail
/// already arrived, this looks forward at meetings already scheduled, so a
/// project meeting can land on Dagatal before it happens rather than only
/// being reconstructed afterward from the minutes.
///
/// STRICTLY READ-ONLY, same guarantee as the inbox reader. A meeting marked
/// Private or Confidential is filtered out inside the script itself — it never
/// reaches this process at all.
///
/// PAGING: `max_items` is the page size for the forward window; the returned
/// JSON carries `truncated`/`complete` plus a
/// `(cursor_start_ms, cursor_entry_id, cursor_occurrence_start_ms)` continuation,
/// so a dense calendar — including several occurrences of one recurring series
/// that share an EntryID — is read whole rather than capped.
///
/// EXPLICIT WINDOW: `window_start_ms`/`window_end_ms` override the forward
/// `days_ahead` window when both are supplied. The autonomous watcher keeps its
/// forward window (nothing about its behaviour changes); the chat-facing calendar
/// sense needs bounded INTERVALS — "today so far", "yesterday", an explicit
/// range — and the underlying script has always accepted them. The renderer
/// resolves relative phrases to epoch bounds deterministically; this command
/// never interprets a date.
#[command]
pub fn outlook_fetch_calendar(
    days_ahead: Option<i64>,
    max_items: Option<i64>,
    cursor_start_ms: Option<i64>,
    // Third component of the reader's total order. A recurring occurrence can
    // share its start AND its series EntryID with a sibling; the original
    // occurrence start is what keeps the page boundary from skipping it.
    cursor_occurrence_start_ms: Option<i64>,
    cursor_entry_id: Option<String>,
    max_scan: Option<i64>,
    window_start_ms: Option<i64>,
    window_end_ms: Option<i64>,
) -> Result<serde_json::Value, String> {
    use std::io::Write;
    use std::process::{Command, Stdio};
    use std::sync::mpsc;
    use std::time::Duration;

    // TEST SEAM ONLY — the same boundary `GNN_ATTACHMENT_FIXTURE` uses, now
    // CONTAINED to an isolated data root. On an ordinary production launch the
    // variable is ignored and the real Outlook reader runs; only a native
    // harness with `GUNNARS_DATA_DIR` / `GUNNARS_DB_PATH` may use it. A
    // configured-but-unreadable fixture on an isolated root is an error, never
    // a silent fallback to the real mailbox.
    let fixture_var = std::env::var("GNN_OUTLOOK_CALENDAR_FIXTURE").ok();
    if let Some(value) = calendar_fixture_response(fixture_var, crate::paths::is_isolated())? {
        return Ok(value);
    }

    const SCRIPT: &str = include_str!("../../../scripts/outlook_calendar.ps1");

    let mut path = std::env::temp_dir();
    path.push(format!("gn_outlook_calendar_{}_{}.ps1", std::process::id(), uuid::Uuid::new_v4().simple()));
    {
        let mut f = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .map_err(|e| format!("Could not stage the Outlook script: {}", e))?;
        f.write_all(SCRIPT.as_bytes())
            .map_err(|e| format!("Could not stage the Outlook script: {}", e))?;
    }

    let ps_exe = {
        let sysroot = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".to_string());
        let candidates = [
            format!(r"{}\System32\WindowsPowerShell\v1.0\powershell.exe", sysroot),
            format!(r"{}\SysWOW64\WindowsPowerShell\v1.0\powershell.exe", sysroot),
        ];
        candidates
            .iter()
            .find(|c| std::path::Path::new(c).exists())
            .cloned()
            .unwrap_or_else(|| "powershell.exe".to_string())
    };

    let mut cmd = Command::new(&ps_exe);
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
    ])
    .arg(&path)
    .arg("-DaysAhead")
    .arg(days_ahead.unwrap_or(14).to_string())
    .arg("-MaxItems")
    .arg(max_items.unwrap_or(50).to_string())
    .arg("-MaxScan")
    .arg(max_scan.unwrap_or(5_000).to_string())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());

    if let Some(cursor_ms) = cursor_start_ms {
        cmd.arg("-CursorStartMs").arg(cursor_ms.to_string());
    }
    if let Some(occurrence_ms) = cursor_occurrence_start_ms {
        cmd.arg("-CursorOccurrenceStartMs").arg(occurrence_ms.to_string());
    }
    if let Some(cursor_id) = cursor_entry_id.as_deref().filter(|s| !s.is_empty()) {
        cmd.arg("-CursorEntryId").arg(cursor_id);
    }
    // Explicit bounded interval. Both bounds are required together: a lone start
    // with no end would silently mean "start here, run to the default forward
    // horizon", which is not the interval the caller asked for.
    if let (Some(start), Some(end)) = (window_start_ms, window_end_ms) {
        if end > start {
            cmd.arg("-WindowStartMs").arg(start.to_string());
            cmd.arg("-WindowEndMs").arg(end.to_string());
        }
    }

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW — no console flash
    }

    let child = cmd.spawn().map_err(|e| format!("Could not start PowerShell: {}", e))?;

    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(child.wait_with_output());
    });

    let output = match rx.recv_timeout(Duration::from_secs(90)) {
        Ok(Ok(o)) => o,
        Ok(Err(e)) => {
            let _ = std::fs::remove_file(&path);
            return Err(format!("PowerShell failed: {}", e));
        }
        Err(_) => {
            let _ = std::fs::remove_file(&path);
            return Err(
                "Outlook did not respond within 90 seconds. It may be showing a prompt that nothing can see \
                 — open classic Outlook, clear any dialog, and try again."
                    .to_string(),
            );
        }
    };
    let _ = std::fs::remove_file(&path);

    let stdout = String::from_utf8_lossy(&output.stdout);
    let trimmed = stdout.trim();

    if trimmed.is_empty() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!(
            "The Outlook calendar reader produced no output. {}",
            if stderr.trim().is_empty() { "No error was reported." } else { stderr.trim() }
        ));
    }

    serde_json::from_str::<serde_json::Value>(trimmed)
        .map_err(|e| format!("Could not parse the Outlook calendar reader's output ({}): {}", e, trimmed.chars().take(300).collect::<String>()))
}

/// Read-only diagnostic: `PRAGMA integrity_check` on the open database. Used by
/// the native graceful-quit gate to prove the database is intact after a clean
/// close. Never mutates.
#[command]
pub fn db_integrity_check() -> Result<serde_json::Value, String> {
    use crate::database;
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let result: String = conn
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    Ok(serde_json::json!({ "result": result }))
}

/// The active data root and whether this instance is isolated.
///
/// The renderer shows a visible ISOLATED / TEST DATA indicator from this, so an
/// operator can never mistake a test instance for production. Read-only.
#[command]
pub fn data_root_status(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    use tauri::Manager;
    let base = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let root = crate::paths::resolve_data_dir(&base);
    Ok(serde_json::json!({
        "root": root.to_string_lossy(),
        "isolated": crate::paths::is_isolated(),
        "label": crate::paths::isolation_label(),
    }))
}

#[cfg(test)]
mod calendar_fixture_tests {
    use super::calendar_fixture_response;
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT: AtomicU64 = AtomicU64::new(0);

    fn temp_path(label: &str) -> std::path::PathBuf {
        let mut path = std::env::temp_dir();
        path.push(format!(
            "gn_calendar_fixture_{}_{}_{}.json",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed),
            label
        ));
        path
    }

    fn fixture_file(label: &str, body: &str) -> std::path::PathBuf {
        let path = temp_path(label);
        std::fs::write(&path, body).expect("fixture write");
        path
    }

    #[test]
    fn a_normal_production_root_ignores_a_configured_calendar_fixture() {
        // Even a PERFECTLY READABLE fixture must not activate outside an
        // isolated root: the ordinary Outlook path is the only production path.
        let path = fixture_file("normal", r#"{"ok":true,"meetings":[]}"#);
        let got = calendar_fixture_response(Some(path.to_string_lossy().into_owned()), false)
            .expect("a normal root must not error on the variable");
        assert!(got.is_none(), "production must ignore the calendar fixture");
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn an_isolated_root_may_use_a_readable_calendar_fixture() {
        let path = fixture_file("isolated", r#"{"ok":true,"meetings":[],"complete":true}"#);
        let got = calendar_fixture_response(Some(path.to_string_lossy().into_owned()), true)
            .expect("isolated root accepts a readable fixture")
            .expect("the fixture must be returned");
        assert_eq!(got["ok"], true);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn an_isolated_root_fails_closed_on_an_unreadable_fixture() {
        let path = temp_path("missing");
        let err = calendar_fixture_response(Some(path.to_string_lossy().into_owned()), true)
            .expect_err("an unreadable fixture must fail closed");
        assert!(err.contains("Could not read the calendar fixture"), "got: {err}");
    }

    #[test]
    fn an_isolated_root_fails_closed_on_malformed_fixture_json() {
        let path = fixture_file("malformed", "{not json");
        let err = calendar_fixture_response(Some(path.to_string_lossy().into_owned()), true)
            .expect_err("malformed fixture JSON must fail closed");
        assert!(err.contains("not valid JSON"), "got: {err}");
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn an_isolated_root_ignores_a_blank_fixture_variable() {
        let got = calendar_fixture_response(Some("   ".to_string()), true).expect("blank is not an error");
        assert!(got.is_none());
    }

    #[test]
    fn the_command_gates_the_fixture_on_the_one_isolation_contract() {
        let src = include_str!("system.rs");
        assert!(
            src.contains("calendar_fixture_response(fixture_var, crate::paths::is_isolated())"),
            "outlook_fetch_calendar must gate the fixture on paths::is_isolated()"
        );
    }
}
