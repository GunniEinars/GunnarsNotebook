# AI Model Architecture: Multi-Model Tiered System (Ollama)

## Overview

Gunnars Notebook uses a **multi-model architecture** powered by **Ollama**. Instead of bundling large GGUF files, the application connects to a local Ollama instance which manages model downloading, loading, and inference.

**Status**: PRODUCTION READY

---

## Architecture Diagram

```
┌─────────────────────────────────────────────────────────────────────────┐
│                        Gunnars Notebook                                 │
├─────────────────────────────────────────────────────────────────────────┤
│  React Frontend (Tauri WebView)                                         │
│      │                                                                   │
│      │ IPC (invoke)                                                     │
│      ▼                                                                   │
│  Rust Backend (Tauri)                                                   │
│      │                                                                   │
│      ├──► ollama_client.rs (Client)                                    │
│      │         │                                                         │
│      │         └──► HTTP Request (localhost:11434) ─────────────────┐    │
│      │                                                              │    │
│      ├──► database.rs (SQLite)                                      │    │
│      │                                                              │    │
│      └──► Vision/OCR Logic ─────────────────────────────────────────┤    │
│                                                                     ▼    │
│                                                                  Ollama  │
│                                                                 (Service)│
└─────────────────────────────────────────────────────────────────────────┘
```

---

## The Model Tier (Managed by Ollama)

### 1. Router: qwen2.5:1.5b
- **Purpose**: Fast intent classification, routing, simple extraction.
- **Latency**: < 500ms
- **VRAM**: ~1GB

### 2. Worker: qwen3:4b
- **Purpose**: General agent tasks (80% of workload), document processing.
- **Latency**: ~1000ms
- **VRAM**: ~3GB

### 3. Vision: qwen3-vl:4b
- **Purpose**: OCR, image analysis, diagram interpretation.
- **Latency**: ~1500ms
- **VRAM**: ~4GB

### 4. Heavy: qwen2.5:7b-instruct
- **Purpose**: Deep synthesis, complex reasoning, final polish.
- **Latency**: ~3000ms
- **VRAM**: ~6GB

### 5. Embedding: nomic-embed-text
- **Purpose**: Vector search for Knowledge Base (RAG).
- **Latency**: < 200ms
- **VRAM**: ~0.5GB

---

## Installation Strategy

### Mode: External Ollama (Recommended)

**Use Case**: User already has Ollama or installs it separately.
**Installer Size**: ~50 MB (binaries only)

**Setup Steps**:
1. Install Ollama from [ollama.com](https://ollama.com).
2. Run `setup.exe` (Gunnars Notebook).
3. On first launch, the app checks for Ollama.
4. If models are missing, the app guides the user or auto-pulls them (future feature).
5. Manual pull command:
   ```powershell
   ollama pull qwen2.5:1.5b
   ollama pull qwen3:4b
   ollama pull qwen3-vl:4b
   ollama pull qwen2.5:7b-instruct
   ollama pull nomic-embed-text
   ```

**Model Discovery**:
- Managed entirely by Ollama service registry.
