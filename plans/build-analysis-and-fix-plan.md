# Build Analysis and Fix Plan

## Executive Summary

This document outlines the issues identified in the GunnarsNotebook Tauri application and the fixes applied.

## Issues Identified

### 1. Model Name Mismatch (FIXED)
**Problem:** The backend `ollama_client.rs` used `qwen2.5:7b` while the frontend expected `qwen2.5:7b-instruct`.

**Fix:** Updated `src-tauri/src/ollama_client.rs`:
```rust
pub const DEFAULT_MODEL: &str = "qwen2.5:7b-instruct";
pub const TOOL_MODEL: &str = "qwen2.5:1.5b";
```

### 2. Health Check Model Detection (FIXED)
**Problem:** Health check was looking for wrong model patterns.

**Fix:** Updated `src/renderer/lib/ollamaService.ts` to check for correct models:
- `qwen2.5:7b-instruct` (main chat)
- `qwen2.5:1.5b` (tool router)

### 3. IPC Channel Mapping Issues (FIXED)
**Problem:** Several IPC channels were not properly mapped in `tauriAdapter.ts`.

**Fix:** Added explicit mappings:
- `'ai_stream_chat': 'ai_stream_chat'` for streaming
- Conversation commands mapped to correct backend commands

### 4. Settings Update IPC Issue (FIXED)
**Problem:** Settings data was not being wrapped correctly for the Rust backend.

**Fix:** Added special handling for settings commands in `tauriAdapter.ts`:
```typescript
const isSettings = command.includes('settings_');
if (isSettings) {
    args = { data: dataObj };
}
```

### 5. Parameter Name Conversion (FIXED)
**Problem:** CamelCase parameters from frontend weren't being converted to snake_case for Rust backend.

**Fix:** Added mappings in `tauriAdapter.ts`:
```typescript
if (args.systemPrompt) { args.system_prompt = args.systemPrompt; }
if (args.streamId) { args.stream_id = args.streamId; }
```

### 6. Error Message Showing Wrong Model (FIXED)
**Problem:** ChatInterface error message showed `qwen2.5:7b` instead of correct models.

**Fix:** Updated error message to show:
- `qwen2.5:7b-instruct` (main chat)
- `qwen2.5:1.5b` (fast routing)

## Required Ollama Models

Run these commands to install the required models:
```bash
ollama pull qwen2.5:7b-instruct
ollama pull qwen2.5:1.5b
ollama pull nomic-embed-text
ollama pull deepseek-ocr:latest
```

Or run the setup script:
```powershell
.\scripts\setup-ollama-models.ps1
```

## Architecture Overview

### Model Configuration
| Model Role | Model Name | Purpose |
|------------|------------|---------|
| Main Assistant | qwen2.5:7b-instruct | General chat, reasoning, summarization |
| Tool Router | qwen2.5:1.5b | Fast intent classification (<1s) |
| Embeddings | nomic-embed-text | Semantic search |
| OCR | deepseek-ocr:latest | Text extraction from images |

### IPC Flow
```
Frontend (React) 
    → window.electron.invoke('channel:name', data)
    → tauriAdapter.ts (transforms channel name and parameters)
    → Tauri invoke('command_name', args)
    → Rust backend (commands.rs)
    → Database or Ollama API
```

### Key Files Modified
1. `src-tauri/src/ollama_client.rs` - Model constants
2. `src/renderer/lib/tauriAdapter.ts` - IPC channel mapping and parameter conversion
3. `src/renderer/lib/ollamaService.ts` - Health check patterns
4. `src/renderer/components/ai/ChatInterface.tsx` - Error messages

## Testing Checklist

1. **Settings Page**
   - [ ] Dark mode toggle saves correctly
   - [ ] Theme persists after app restart

2. **AI Chat**
   - [ ] Chat interface loads without errors
   - [ ] Messages send and receive responses
   - [ ] Streaming responses work correctly

3. **Ollama Integration**
   - [ ] Health check shows correct models
   - [ ] Model warmup succeeds
   - [ ] Both models (7b-instruct and 1.5b) are recognized

## Development Commands

```bash
# Start development server (Tauri window)
npm run dev:tauri

# Build for production
npm run build:tauri

# Check TypeScript errors
npx tsc --noEmit

# Check Ollama status
ollama list
```

## Notes

- **NEVER** test AI features in browser (localhost:5173) - always use Tauri window
- The application requires Ollama to be running locally on port 11434
- Admin restrictions mean tools are installed in user directory (`C:\Users\goe`)
