# AI Models for Verkis Project Management

This document describes the AI model setup for Verkis Project Management.

## Unified AI Architecture (Ollama)

The application has migrated from a complex multi-model `llama-cpp` setup to a unified, high-performance architecture powered by **Ollama**. This reduces RAM requirements, simplifies installation, and improves response reliability.

### 1. Primary Language Model (LLM)

A single powerful model handles all text-based AI tasks including general chat, complex reasoning, and tool execution.

| Model | Size | Purpose |
|-------|------|---------|
| **Qwen 2.5 (7B)** | ~4.7 GB | **Unified Assistant**: Chat, Reasoning, Tool Calls, JSON generation |

### 2. OCR & Document Analysis

Specialized vision and OCR capabilities are provided for notebook mode and document processing.

| Model | Purpose |
|-------|---------|
| **DeepSeek-OCR** | Specialized high-accuracy OCR for structured documents and tables |
| **Llava** | Multimodal vision model for analyzing photos, screenshots, and visual content |

---

## Setup & Requirements

### 1. Install Ollama
Download and install Ollama from [ollama.com](https://ollama.com).

### 2. Pull Required Models
Run the following commands in your terminal:
```bash
ollama pull qwen2.5:7b
ollama pull deepseek-ocr:latest
ollama pull llava:latest
```

### 3. Verification
The application will automatically detect Ollama if it's running. You can verify the status in **Settings > AI Diagnostics**.

---

## Development & Testing Rules

### 1. Native Tauri ONLY
**AI features WILL NOT WORK in the browser (`localhost:5173`).**
- The browser lacks access to the Rust backend and the local Ollama instance.
- Always use `npm run dev:tauri` to launch the application.

### 2. Performance Benefits
- **Fast-Path Routing**: Simple greetings and direct tool matches are handled by regex patterns, bypassing the AI for instant responses.
- **Warmup Logic**: The application automatically warms up the model on startup.
- **Persistent Memory**: Ollama is configured with a 30-minute `keep_alive` to ensure consecutive queries are processed instantly.

---

## Troubleshooting

### "Ollama not detected"
- Ensure Ollama is running (`ollama serve`).
- Check if `http://localhost:11434` is accessible in your browser.

### "Model not found"
- Verify you have pulled the models: `ollama list`.
- If the model names differ from the defaults, update them in the **Settings** page.

### "Gemini Fallback Active"
- If Ollama is offline or the local model fails, the app will automatically fall back to Google Gemini (if configured and not in Strict Local Mode).
- Check your internet connection and Gemini API key in settings.
