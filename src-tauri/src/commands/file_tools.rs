// ONE ATLAS professional file tools (2026-11-10)
//
// This module is the ONE execution boundary for producing a real file from an
// EXISTING project source: PDF, Word, Excel, PowerPoint and images.
//
// It is not an agent and it is not a second document store. The renderer
// chooses the tool; this boundary:
//   • resolves every source document through `document_source_in`, which proves
//     the document belongs to a Notebook linked to the requested project (the
//     caller supplies neither paths nor bytes);
//   • runs ONE bounded worker (a packaged `file-tools.exe` from the application
//     resources, or the same script under Python in development) with a fixed
//     argument list and a JSON payload on stdin — never a shell, never
//     interpolated text;
//   • enforces a wall-clock deadline, byte bounds and a fixed operation
//     allowlist;
//   • returns the verified bytes and the worker's structured facts; the
//     renderer files the output through the existing Notebook library and Work
//     Products services and reads it back.
//
// The worker never writes a source. Every edit operation copies the source into
// the worker's own temporary directory and modifies the copy.

use super::*;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use tauri::{command, Manager};

const MAX_SOURCES: usize = 12;
const MAX_PARAMS_BYTES: usize = 2 * 1024 * 1024;
const MAX_RETURN_BYTES: usize = 150 * 1024 * 1024;

/// Operations the renderer may request. Anything else is refused before a
/// process is started, so a compromised caller cannot turn this into a generic
/// script runner.
fn operation_profile(operation: &str) -> Option<(usize, Duration)> {
    // (minimum source count, wall-clock deadline)
    match operation {
        "pdf.inspect" => Some((1, Duration::from_secs(120))),
        "pdf.render" => Some((1, Duration::from_secs(120))),
        "pdf.annotate" => Some((1, Duration::from_secs(180))),
        "pdf.create" => Some((0, Duration::from_secs(180))),
        "pdf.merge" => Some((2, Duration::from_secs(180))),
        "pdf.extract_pages" => Some((1, Duration::from_secs(120))),
        "pdf.rotate" => Some((1, Duration::from_secs(120))),
        "pdf.compare" => Some((2, Duration::from_secs(180))),
        "docx.create" => Some((0, Duration::from_secs(300))),
        "docx.edit" => Some((1, Duration::from_secs(300))),
        "docx.to_pdf" => Some((1, Duration::from_secs(300))),
        "xlsx.create" => Some((0, Duration::from_secs(300))),
        "xlsx.edit" => Some((1, Duration::from_secs(300))),
        "pptx.create" => Some((0, Duration::from_secs(300))),
        "image.edit" => Some((1, Duration::from_secs(120))),
        "image.compare" => Some((2, Duration::from_secs(120))),
        "environment" => Some((0, Duration::from_secs(60))),
        _ => None,
    }
}

struct WorkerProgram {
    kind: &'static str,
    executable: PathBuf,
    script: Option<PathBuf>,
}

/// Candidate Python interpreters for the development fallback. The packaged
/// application uses the frozen worker and never needs Python at all; this list
/// exists so a developer build behaves identically without packaging first.
fn python_candidates() -> Vec<String> {
    let mut candidates: Vec<String> = Vec::new();
    for key in ["GUNNARS_FILE_PYTHON", "GUNNARS_PDF_PYTHON", "GUNNARS_PYTHON"] {
        if let Ok(configured) = std::env::var(key) {
            let trimmed = configured.trim();
            if !trimmed.is_empty() && !candidates.iter().any(|c| c == trimmed) {
                candidates.push(trimmed.to_string());
            }
        }
    }
    candidates.push(r"C:\Users\goe\AppData\Local\Microsoft\WindowsApps\python.exe".to_string());
    candidates.push("python".to_string());
    candidates.push("python3".to_string());
    candidates
}

fn bundled_worker(app: &tauri::AppHandle) -> Option<PathBuf> {
    let resource_dir = app.path().resource_dir().ok()?;
    let candidates = [
        resource_dir.join("resources").join("file-tools").join("file-tools.exe"),
        resource_dir.join("file-tools").join("file-tools.exe"),
    ];
    for candidate in candidates {
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

/// Stage the embedded worker source so the development fallback is byte-identical
/// to the reviewed script and cannot go missing from a checkout.
fn stage_python_worker(work_dir: &std::path::Path) -> Result<PathBuf, String> {
    let script_path = work_dir.join("file_tools.py");
    let script = include_str!("../../../scripts/files/file_tools.py");
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&script_path)
        .and_then(|mut file| file.write_all(script.as_bytes()))
        .map_err(|e| format!("Failed to stage the file worker: {}", e))?;
    Ok(script_path)
}

/// Locate a runnable worker. Packaged first; Python fallback second.
fn resolve_worker(
    app: &tauri::AppHandle,
    work_dir: &std::path::Path,
) -> Result<WorkerProgram, String> {
    if let Some(exe) = bundled_worker(app) {
        return Ok(WorkerProgram {
            kind: "bundled",
            executable: exe,
            script: None,
        });
    }
    let script = stage_python_worker(work_dir)?;
    for python in python_candidates() {
        // `Command::new` here resolves through the OS only when the program is
        // run; probe with a trivial version check so an absent interpreter is a
        // named unavailable candidate rather than a failed worker run.
        let probe = Command::new(&python)
            .arg("--version")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        if probe.map(|s| s.success()).unwrap_or(false) {
            return Ok(WorkerProgram {
                kind: "python",
                executable: PathBuf::from(python),
                script: Some(script),
            });
        }
    }
    Err(
        "The packaged file worker is not present and no Python 3 interpreter was found. \
         Reinstall the application, or set GUNNARS_FILE_PYTHON to a Python 3 executable."
            .to_string(),
    )
}

fn cleanup(work_dir: &std::path::Path) {
    let _ = std::fs::remove_dir_all(work_dir);
}

fn run_worker_process(
    program: &WorkerProgram,
    script: Option<&std::path::Path>,
    payload: &str,
    deadline: Duration,
) -> Result<(String, String), String> {
    use std::process::ExitStatus;
    let mut command = Command::new(&program.executable);
    if program.kind == "python" {
        if let Some(script_path) = script {
            command.arg(script_path);
        }
    }
    let mut child = command
        .env("PYTHONUTF8", "1")
        .env("PYTHONIOENCODING", "utf-8")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("The file worker could not start: {}", e))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(payload.as_bytes())
            .map_err(|e| format!("The file worker rejected its input: {}", e))?;
    }
    let deadline_at = Instant::now() + deadline;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if Instant::now() >= deadline_at {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!(
                        "The file worker did not finish within {} seconds; nothing was saved.",
                        deadline.as_secs()
                    ));
                }
                std::thread::sleep(Duration::from_millis(80));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("The file worker could not be supervised: {}", e));
            }
        }
    }
    let output = child
        .wait_with_output()
        .map_err(|e| format!("The file worker output could not be read: {}", e))?;
    if output.stdout.len() > MAX_RETURN_BYTES {
        return Err("The file worker produced an oversized response; nothing was saved.".to_string());
    }
    Ok((
        String::from_utf8_lossy(&output.stdout).to_string(),
        String::from_utf8_lossy(&output.stderr).to_string(),
    ))
}

fn parse_worker_result(stdout: &str, stderr: &str) -> Result<serde_json::Value, String> {
    let line = stdout
        .lines()
        .rev()
        .find(|line| line.trim_start().starts_with('{'))
        .unwrap_or("");
    if line.trim().is_empty() {
        let detail: String = stderr.chars().take(600).collect();
        return Err(if detail.trim().is_empty() {
            "The file worker returned no result; nothing was saved.".to_string()
        } else {
            format!("The file worker returned no result: {}. Nothing was saved.", detail.trim())
        });
    }
    serde_json::from_str(line.trim())
        .map_err(|e| format!("The file worker returned an unreadable result: {}. Nothing was saved.", e))
}

fn read_verified_files(
    work_dir: &std::path::Path,
    result: &mut serde_json::Value,
) -> Result<Vec<serde_json::Value>, String> {
    let mut verified = Vec::new();
    let root = std::fs::canonicalize(work_dir).map_err(|e| format!("Worker directory error: {}", e))?;
    let files = result
        .get("files")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    for file in files {
        let path = file
            .get("path")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if path.is_empty() {
            return Err("The file worker reported a file without a path.".to_string());
        }
        let canonical = std::fs::canonicalize(&path)
            .map_err(|_| "The file worker reported a file that does not exist.".to_string())?;
        if !canonical.starts_with(&root) {
            return Err("The file worker reported a file outside its directory; refused.".to_string());
        }
        let bytes = std::fs::read(&canonical).map_err(|e| format!("The produced file could not be read: {}", e))?;
        if bytes.is_empty() || bytes.len() > 120 * 1024 * 1024 {
            return Err("The produced file is empty or exceeds the safe bound.".to_string());
        }
        verified.push(serde_json::json!({
            "name": file.get("name").and_then(|v| v.as_str()).unwrap_or("output"),
            "bytes": bytes.len(),
            "sha256": file.get("sha256").and_then(|v| v.as_str()).unwrap_or(""),
            "mime": file.get("mime").and_then(|v| v.as_str()).unwrap_or("application/octet-stream"),
            "base64": BASE64.encode(&bytes),
        }));
    }
    Ok(verified)
}

/// The ONE worker runner shared by `file_tools_execute` (and available to a
/// narrow compatibility command). The caller has already authorized every
/// source and built the request.
fn execute_worker(
    app: &tauri::AppHandle,
    operation: &str,
    source_rows: Vec<serde_json::Value>,
    params: serde_json::Value,
    output_name: Option<String>,
) -> Result<serde_json::Value, String> {
    let (min_sources, deadline) = operation_profile(operation)
        .ok_or_else(|| format!("The file operation '{}' is not supported.", operation))?;
    if source_rows.len() < min_sources {
        return Ok(serde_json::json!({
            "ok": false,
            "code": "sources_required",
            "reason": "This file operation needs more authorized source documents.",
            "operation": operation,
        }));
    }
    if source_rows.len() > MAX_SOURCES {
        return Ok(serde_json::json!({
            "ok": false,
            "code": "sources_too_many",
            "reason": "At most 12 source documents may be used in one file operation.",
            "operation": operation,
        }));
    }
    let params_text = serde_json::to_string(&params).unwrap_or_default();
    if params_text.len() > MAX_PARAMS_BYTES {
        return Ok(serde_json::json!({
            "ok": false,
            "code": "params_too_large",
            "reason": "The file request is too large.",
            "operation": operation,
        }));
    }

    let work_dir = std::env::temp_dir().join(format!("gunnars-files-{}", Uuid::new_v4()));
    if let Err(e) = std::fs::create_dir_all(&work_dir) {
        return Err(format!("Failed to create the file worker directory: {}", e));
    }
    let program = match resolve_worker(app, &work_dir) {
        Ok(program) => program,
        Err(e) => {
            cleanup(&work_dir);
            return Ok(serde_json::json!({
                "ok": false,
                "code": "worker_unavailable",
                "reason": e,
                "operation": operation,
            }));
        }
    };
    let request = serde_json::json!({
        "operation": operation,
        "workDir": work_dir.to_string_lossy(),
        "sources": source_rows,
        "params": params,
        "outputName": output_name,
    });
    let payload = match serde_json::to_string(&request) {
        Ok(text) => text,
        Err(e) => {
            cleanup(&work_dir);
            return Err(format!("Failed to build the file worker request: {}", e));
        }
    };
    let script_path = program.script.clone();
    let (stdout, stderr) = match run_worker_process(&program, script_path.as_deref(), &payload, deadline) {
        Ok(pair) => pair,
        Err(e) => {
            cleanup(&work_dir);
            return Ok(serde_json::json!({
                "ok": false,
                "code": "worker_failed",
                "reason": e,
                "operation": operation,
            }));
        }
    };
    let mut result = match parse_worker_result(&stdout, &stderr) {
        Ok(value) => value,
        Err(e) => {
            cleanup(&work_dir);
            return Ok(serde_json::json!({
                "ok": false,
                "code": "worker_failed",
                "reason": e,
                "operation": operation,
            }));
        }
    };
    if result.get("ok").and_then(|v| v.as_bool()) == Some(true) {
        match read_verified_files(&work_dir, &mut result) {
            Ok(files) => {
                if let Some(map) = result.as_object_mut() {
                    map.insert("files".to_string(), serde_json::Value::Array(files));
                    map.insert(
                        "worker".to_string(),
                        serde_json::json!({
                            "kind": program.kind,
                            "packaged": program.kind == "bundled",
                        }),
                    );
                }
            }
            Err(e) => {
                cleanup(&work_dir);
                return Ok(serde_json::json!({
                    "ok": false,
                    "code": "verification_failed",
                    "reason": e,
                    "operation": operation,
                }));
            }
        }
    } else if let Some(map) = result.as_object_mut() {
        map.insert(
            "worker".to_string(),
            serde_json::json!({ "kind": program.kind, "packaged": program.kind == "bundled" }),
        );
    }
    cleanup(&work_dir);
    Ok(result)
}

/// Execute one professional file operation against authorized project sources.
///
/// Input: `{ operation, projectId, sourceDocumentIds: [string], params, outputName }`.
/// The renderer never supplies a filesystem path: each id is resolved through
/// the canonical Notebook source resolver, which proves project membership.
#[command]
pub async fn file_tools_execute(
    app: tauri::AppHandle,
    data: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let operation = data
        .get("operation")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if operation_profile(&operation).is_none() {
        return Ok(serde_json::json!({
            "ok": false,
            "code": "operation_unsupported",
            "reason": "That file operation is not supported.",
        }));
    }
    let project_id = data
        .get("projectId")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if project_id.is_empty() {
        return Ok(serde_json::json!({
            "ok": false,
            "code": "not_authorized",
            "reason": "A project is required; no file was processed.",
        }));
    }
    let ids: Vec<String> = data
        .get("sourceDocumentIds")
        .and_then(|v| v.as_array())
        .map(|rows| {
            rows.iter()
                .filter_map(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default();
    if ids.len() > MAX_SOURCES {
        return Ok(serde_json::json!({
            "ok": false,
            "code": "sources_too_many",
            "reason": "At most 12 source documents may be used in one file operation.",
        }));
    }

    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {}", e))
        .map(|d| crate::paths::resolve_data_dir(&d))?;
    let mut source_rows = Vec::new();
    for doc_id in &ids {
        let source = crate::commands::knowledge::document_source_in(&app_data, doc_id, &project_id)?;
        if source.get("found").and_then(|v| v.as_bool()) != Some(true) {
            return Ok(serde_json::json!({
                "ok": false,
                "code": source.get("code").and_then(|v| v.as_str()).unwrap_or("source_refused"),
                "reason": source
                    .get("reason")
                    .and_then(|v| v.as_str())
                    .unwrap_or("A source document does not belong to this project. No file was processed."),
            }));
        }
        let path = source.get("path").and_then(|v| v.as_str()).unwrap_or("").to_string();
        if path.is_empty() || !std::path::Path::new(&path).is_file() {
            return Ok(serde_json::json!({
                "ok": false,
                "code": "source_missing",
                "reason": "A source document is not available on disk. No file was processed.",
            }));
        }
        source_rows.push(serde_json::json!({
            "path": path,
            "name": source.get("name").cloned().unwrap_or(serde_json::Value::String("document".to_string())),
            "documentId": doc_id,
            "knowledgeBaseId": source.get("knowledgeBaseId").cloned().unwrap_or(serde_json::Value::Null),
            "sourceKind": source.get("sourceKind").cloned().unwrap_or(serde_json::Value::String("unknown".to_string())),
        }));
    }

    let params = data.get("params").cloned().unwrap_or_else(|| serde_json::json!({}));
    if !params.is_object() {
        return Ok(serde_json::json!({
            "ok": false,
            "code": "params_invalid",
            "reason": "The file request parameters must be an object.",
        }));
    }
    let output_name = data
        .get("outputName")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && s.chars().count() <= 160);

    execute_worker(&app, &operation, source_rows, params, output_name)
}

/// Report which worker/runtime is available, so the app can explain a refusal
/// before the user asks for a file. Read-only; starts no file operation.
#[command]
pub async fn file_tools_environment(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let packaged = bundled_worker(&app).is_some();
    let mut python: Option<String> = None;
    if !packaged {
        for candidate in python_candidates() {
            let probe = Command::new(&candidate)
                .arg("--version")
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
            if probe.map(|s| s.success()).unwrap_or(false) {
                python = Some(candidate);
                break;
            }
        }
    }
    let mut office = serde_json::json!({ "word": false, "excel": false, "powerpoint": false });
    if let Ok(result) = execute_worker(
        &app,
        "environment",
        Vec::new(),
        serde_json::json!({}),
        None,
    ) {
        if let Some(facts) = result.get("facts") {
            office = facts.get("office").cloned().unwrap_or(office);
        }
    }
    Ok(serde_json::json!({
        "ok": packaged || python.is_some(),
        "packaged": packaged,
        "python": python,
        "office": office,
        "code": if packaged || python.is_some() { "ready" } else { "worker_unavailable" },
        "reason": if packaged || python.is_some() {
            ""
        } else {
            "The packaged file worker is missing and no Python 3 interpreter was found."
        },
    }))
}
