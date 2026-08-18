/**
 * constants.rs — Application-wide constants.
 *
 * Centralizes hardcoded values for maintainability.
 */

use std::path::PathBuf;

/// Default AI model for foreground tasks (can be overridden via GNN_MODEL env var)
pub fn default_foreground_model() -> String {
    std::env::var("GNN_MODEL").unwrap_or_else(|_| "qwen3.5:4b".to_string())
}

/// Reasoning ("thinking") mode for the local main model: "off" | "on" | "auto".
///
/// Qwen3.5 enables thinking in its chat template by default. On CPU-only inference
/// a think block costs 500-2000 extra tokens before the answer starts, so the app
/// forces it OFF. Passed to llama-server as `--reasoning <mode>`.
///
/// GNN_REASONING=on changes the server-wide default (applied at next launch). The Settings
/// toggle (AiSettings.localThinking) instead opts in per request via
/// `chat_template_kwargs: {"enable_thinking": true}`, so it needs no restart. Either way the
/// block is bounded by reasoning_budget() — without that cap it does not reliably terminate.
pub fn reasoning_mode() -> String {
    match std::env::var("GNN_REASONING")
        .unwrap_or_else(|_| "off".to_string())
        .trim()
        .to_lowercase()
        .as_str()
    {
        "on" => "on".to_string(),
        "auto" => "auto".to_string(),
        _ => "off".to_string(),
    }
}

/// Hard token cap on a `<think>` block, passed to llama-server as `--reasoning-budget`.
///
/// Without a cap, thinking runs away: measured on this machine, "how many days overdue
/// is this RFI" generated 2,600+ reasoning tokens in 5 minutes and still had not reached
/// an answer before the client timed out. The per-request `reasoning_budget` field is
/// NOT honoured by llama-server (verified) — only this launch flag bounds it.
///
/// 512 tokens ≈ 60s of thinking at ~9 tok/s, then llama-server injects the
/// end-of-thinking tag and the model answers from what it has. Measured on that same RFI
/// question: 539 total tokens, 67s, correct answer (the non-thinking path got it wrong).
/// Override with GNN_REASONING_BUDGET; -1 is unrestricted and will hang interactive chat.
pub fn reasoning_budget() -> String {
    std::env::var("GNN_REASONING_BUDGET")
        .ok()
        .and_then(|v| v.trim().parse::<i32>().ok())
        .unwrap_or(512)
        .to_string()
}

/// Default embedding model (used for RAG / semantic search)
pub const EMBEDDING_MODEL: &str = "nomic-embed-text:latest";

/// API Server base URL
pub const API_SERVER_URL: &str = "http://127.0.0.1:9001";

/// AI Backend selection: "ollama" or "llamacpp"
/// "llamacpp" routes text inference through llama-server (port 8080, auto-started on launch).
/// Ollama is still used for embeddings and vision.
pub const AI_BACKEND: &str = "llamacpp";

/// Get the llama-server executable path.
/// Priority: GNN_LLAMA_SERVER_EXE env var > platform-specific default locations > ./llama-server.exe
pub fn llama_server_exe() -> PathBuf {
    // Check environment variable first
    if let Ok(path) = std::env::var("GNN_LLAMA_SERVER_EXE") {
        return PathBuf::from(path);
    }
    
    // Platform-specific default locations
    #[cfg(windows)]
    {
        // Try common Windows installation locations
        let local_app_data = std::env::var("LOCALAPPDATA").unwrap_or_else(|_| String::new());
        let app_data = std::env::var("APPDATA").unwrap_or_else(|_| String::new());
        
        let candidates = vec![
            // Environment variable style paths
            PathBuf::from(&local_app_data).join("llama.cpp").join("llama-server.exe"),
            PathBuf::from(&local_app_data).join("programs").join("llama.cpp").join("llama-server.exe"),
            PathBuf::from(&app_data).join("llama.cpp").join("llama-server.exe"),
            // User home directory (Windows HOME might not be set, try USERPROFILE)
            PathBuf::from(std::env::var("USERPROFILE").unwrap_or_else(|_| ".".to_string()))
                .join("llama.cpp").join("llama-server.exe"),
        ];
        
        for candidate in candidates {
            if candidate.exists() {
                return candidate;
            }
        }
    }
    
    #[cfg(unix)]
    {
        let candidates = vec![
            PathBuf::from("/usr/local/bin/llama-server"),
            PathBuf::from("/usr/bin/llama-server"),
            PathBuf::from(std::env::var("HOME").unwrap_or_else(|_| ".".to_string()))
                .join("llama.cpp").join("llama-server"),
        ];
        
        for candidate in candidates {
            if candidate.exists() {
                return candidate;
            }
        }
    }
    
    // Fallback to local directory
    PathBuf::from("llama-server.exe")
}

/// Get the default GGUF model path.
/// Priority: GNN_GGUF_MODEL_PATH env var > platform-specific defaults > ./models directory
/// 
/// Candidates are ordered newest-first. Q4_K_M is preferred over Q5_K_M for a marginal
/// quality gain that costs far too much here — llama-bench on this machine, 8 threads:
///   Q4_K_M  34.5 tok/s pp512 / 10.0 tg128
///   Q5_K_M  19.5 tok/s pp512 /  6.8 tg128   (-43% prefill, -32% generation)
/// Prefill drives time-to-first-token, so Q5 is not a defensible trade on CPU. The
/// Qwen3-4B / Qwen2.5-7B entries remain only as a fallback if the new GGUF is absent.
pub fn default_gguf_model_path() -> PathBuf {
    // Check environment variable first
    if let Ok(path) = std::env::var("GNN_GGUF_MODEL_PATH") {
        return PathBuf::from(path);
    }

    // %USERPROFILE%\Llama.cpp\models\ — primary install location on this machine
    if let Ok(userprofile) = std::env::var("USERPROFILE") {
        let llama_dir = PathBuf::from(&userprofile).join("Llama.cpp").join("models");
        let candidates = vec![
            llama_dir.join("Qwen3.5-4B-Q4_K_M.gguf"),
            llama_dir.join("Qwen3.5-4B-Q5_K_M.gguf"),
            // Legacy fallbacks — previous main models, kept so a missing new GGUF
            // degrades to a working app rather than a failed launch.
            llama_dir.join("Qwen3-4B-Q4_K_M.gguf"),
            llama_dir.join("qwen3-4b-instruct-2507-q4_k_m.gguf"),
            llama_dir.join("qwen3-4b-instruct-2507-q4_K_M.gguf"),
            llama_dir.join("qwen3-4b-q4.gguf"),
            llama_dir.join("Qwen2.5-7B-Instruct-Q5_K_M.gguf"),
        ];
        for candidate in candidates {
            if candidate.exists() {
                return candidate;
            }
        }
    }

    // %LOCALAPPDATA%\GunnarsNotebook\models\ — app data location
    if let Some(data_dir) = dirs::data_local_dir() {
        let candidates = vec![
            data_dir.join("GunnarsNotebook").join("models").join("Qwen3.5-4B-Q4_K_M.gguf"),
            data_dir.join("GunnarsNotebook").join("models").join("Qwen3.5-4B-Q5_K_M.gguf"),
            // Legacy fallbacks
            data_dir.join("GunnarsNotebook").join("models").join("qwen3-4b-instruct-2507-q4_k_m.gguf"),
            data_dir.join("GunnarsNotebook").join("models").join("qwen3-4b-instruct-2507-q4_K_M.gguf"),
            data_dir.join("GunnarsNotebook").join("models").join("qwen3-4b-q4.gguf"),
            data_dir.join("GunnarsNotebook").join("models").join("Qwen3-4B-Q4_K_M.gguf"),
            data_dir.join("llama.cpp").join("models").join("qwen3-4b-instruct-2507-q4_k_m.gguf"),
            data_dir.join("llama.cpp").join("models").join("qwen3-4b-q4.gguf"),
        ];
        for candidate in candidates {
            if candidate.exists() {
                return candidate;
            }
        }
    }

    // Fallback to local models directory
    PathBuf::from("models").join("Qwen3.5-4B-Q4_K_M.gguf")
}
