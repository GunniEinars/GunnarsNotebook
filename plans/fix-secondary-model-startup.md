# Fix Secondary Model Startup Issue

## Problem Summary

The secondary and tertiary models are not starting on-demand due to two issues:
1. **Model file name case sensitivity** - slight mismatch in filenames
2. **Unnecessary model copying** - models are being duplicated across multiple locations

## Current State

### Models Available in External Folder

All required models exist in `C:\Users\goe\Llama.cpp\models\`:

| Model Role | Expected Filename | Actual Filename | Status |
|------------|-------------------|-----------------|--------|
| Primary (Router) | `phi-3.5-mini-instruct-q4_k_m.gguf` | `phi-3.5-mini-instruct-q4_k_m.gguf` | ✅ Match |
| Secondary (Tools) | `Qwen2.5-14B-Instruct-Q3_K_M.gguf` | `Qwen2.5-14B-Instruct-Q3_K_M.gguf` | ✅ Match |
| Tertiary (Chat) | `Qwen2.5-7B-Instruct-Q5_K_M.gguf` | `Qwen2.5-7B-Instruct-Q5_K_M.gguf` | ✅ Match |

### Problem: Unnecessary Model Duplication

The current code copies models to multiple locations:
- `C:\Users\goe\AppData\Local\Verkis Project Management\models\`
- `C:\Users\goe\AppData\Roaming\com.verkis.projectmanagement\models\`

This wastes disk space (each model is 5-8GB) and causes confusion.

## Root Cause

The [`check_model_availability()`](src-tauri/src/llama_server.rs:659) function searches in this order:
1. AppData models directory (extracted/cached)
2. Relative models/ folder next to executable
3. External models folder (hardcoded path)

The issue is that when models are found in the external folder, they get **copied** to AppData instead of being used directly.

## Solution: Use External Models Folder Directly

### Architecture Change

```
┌─────────────────────────────────────────────────────────────────┐
│                    Model Discovery Flow                          │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│  1. Check user-configured models folder (from settings)          │
│     └─> C:\Users\goe\Llama.cpp\models\                          │
│                                                                  │
│  2. Check relative models/ folder next to exe                    │
│     └─> For portable installations                               │
│                                                                  │
│  3. Check AppData (only for bundled/extracted models)            │
│     └─> Only used if models were bundled with installer          │
│                                                                  │
│  NO COPYING - Use models in-place                                │
│                                                                  │
└─────────────────────────────────────────────────────────────────┘
```

## Files to Modify

### 1. [`src-tauri/src/llama_server.rs`](src-tauri/src/llama_server.rs)

#### Change 1: Update model discovery to prioritize external folder

In [`get_model_path()`](src-tauri/src/llama_server.rs:621), change the search order:

```rust
pub fn get_model_path(model_file: &str) -> Result<PathBuf, String> {
    // Priority 1: Check external models folder (user's Llama.cpp models)
    let external_paths = [
        PathBuf::from(r"C:\Users\goe\Llama.cpp\models"),
        dirs::home_dir().map(|h| h.join("Llama.cpp").join("models")).unwrap_or_default(),
    ];
    
    for external_dir in external_paths.iter() {
        if external_dir.exists() {
            // Try exact match first
            let exact_path = external_dir.join(model_file);
            if exact_path.exists() {
                return Ok(exact_path);  // Use directly, no copying!
            }
            
            // Try flexible matching
            if let Some(matched_file) = find_model_file_in_dir(external_dir, model_file) {
                return Ok(matched_file);  // Use directly, no copying!
            }
        }
    }
    
    // Priority 2: Check relative models/ folder (portable mode)
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            let relative_path = exe_dir.join("models").join(model_file);
            if relative_path.exists() {
                return Ok(relative_path);
            }
        }
    }
    
    // Priority 3: Check AppData (bundled models only)
    let paths = get_paths()?;
    let appdata_path = paths.models_dir.join(model_file);
    if appdata_path.exists() {
        return Ok(appdata_path);
    }
    
    Err(format!("Model not found: {}", model_file))
}
```

#### Change 2: Update [`check_model_availability()`](src-tauri/src/llama_server.rs:659)

Same logic - check external folder first, return path directly without copying.

#### Change 3: Remove model copying in [`extract_bundled_assets()`](src-tauri/src/llama_server.rs:164)

Only extract models if they don't exist in external folder.

### 2. [`src/renderer/lib/agentController.ts`](src/renderer/lib/agentController.ts)

Update agent names to match the actual model names for clarity:

```typescript
// Line 96-130: Update agent configurations
{
  name: 'Phi-3.5-Router',  // Keep as-is
  role: 'classifier',
  // ...
},
{
  name: 'Qwen2.5-7B-Chat',  // Keep as-is
  role: 'assistant',
  // ...
},
{
  name: 'Qwen2.5-14B-Reasoner',  // Keep as-is
  role: 'reasoner',
  // ...
},
{
  name: 'Qwen2.5-14B-Manager',  // Keep as-is
  role: 'manager',
  // ...
},
```

## Cleanup Steps

After the fix is applied, you can safely delete the duplicate model files:

1. Delete models from: `C:\Users\goe\AppData\Local\Verkis Project Management\models\`
2. Delete models from: `C:\Users\goe\AppData\Roaming\com.verkis.projectmanagement\models\`
3. Keep only: `C:\Users\goe\Llama.cpp\models\` (your single source of truth)

## Testing Plan

1. Apply the code changes
2. Delete duplicate model folders
3. Rebuild the application: `cargo build`
4. Run the application
5. Check logs at `AppData/Roaming/com.verkis.projectmanagement/logs/ai_init.log`
6. Verify:
   - Primary model starts on app launch
   - Secondary model starts when a tool-requiring action is triggered
   - Tertiary model starts for chat conversations
   - No new model copies are created

## Summary of Changes

| File | Change |
|------|--------|
| `llama_server.rs` | Prioritize external models folder, remove copying logic |
| `agentController.ts` | No changes needed - agent names already match |

## Benefits

1. **Single source of truth** - Models only in one location
2. **Saves disk space** - No duplicate 5-8GB files
3. **Faster startup** - No copying on first run
4. **Easier updates** - Update models in one place
