/**
 * constants.rs — Application-wide constants.
 *
 * Centralizes hardcoded values for maintainability.
 */

use std::path::PathBuf;

/// Default AI model for foreground tasks (can be overridden via GNN_MODEL env var)
pub fn default_foreground_model() -> String {
    std::env::var("GNN_MODEL").unwrap_or_else(|_| "qwen3:4b-instruct-2507-q4_K_M".to_string())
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
/// GGUF filenames typically follow the pattern:
/// - qwen3-4b-instruct-2507-q4_k_m.gguf (Ollama-exported)
/// - qwen3-4b-q4.gguf (generic q4_K_M quantized)
pub fn default_gguf_model_path() -> PathBuf {
    // Check environment variable first
    if let Ok(path) = std::env::var("GNN_GGUF_MODEL_PATH") {
        return PathBuf::from(path);
    }
    
    // %USERPROFILE%\Llama.cpp\models\ — primary install location on this machine
    if let Ok(userprofile) = std::env::var("USERPROFILE") {
        let llama_dir = PathBuf::from(&userprofile).join("Llama.cpp").join("models");
        let candidates = vec![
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
    PathBuf::from("models").join("qwen3-4b-instruct-2507-q4_k_m.gguf")
}
