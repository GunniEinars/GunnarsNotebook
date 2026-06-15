# Tauri v2 IPC Permission Fix Plan

## Executive Summary

The application is experiencing three critical IPC permission errors that block core functionality:
1. `event.listen not allowed` - Blocking AI streaming
2. `knowledgebase_create not found` - Blocking project creation
3. `dialog.message not allowed` - Blocking dialog displays

## Root Cause Analysis

### Issue 1: Missing Command Registration

**Problem:** The `knowledgebase_create` command exists in [`commands.rs`](src-tauri/src/commands.rs:842) but is **NOT REGISTERED** in [`main.rs`](src-tauri/src/main.rs:63) invoke_handler.

**Evidence:**
```rust
// commands.rs line 842-843 - Command EXISTS
#[command]
pub fn knowledgebase_create(data: serde_json::Value) -> Result<KnowledgeBase, String> {

// main.rs lines 63-147 - Command NOT REGISTERED
.invoke_handler(tauri::generate_handler![
    // Project commands
    commands::project_create,
    commands::project_list,
    // ... many commands ...
    // BUT NO knowledgebase_create!
])
```

**Missing Commands:**
- `knowledgebase_create`
- `knowledgebase_list`
- `knowledgebase_list_documents`
- `knowledgebase_add_document`
- `knowledgebase_upload_file`
- `knowledgebase_delete`
- `knowledgebase_delete_document`
- `knowledgebase_query`
- `knowledgebase_generate_document`

### Issue 2: Empty Capabilities Configuration

**Problem:** Tauri v2 requires explicit capability permissions. The current [`capabilities.json`](src-tauri/gen/schemas/capabilities.json:1) is empty `{}`.

**Evidence:**
```
src-tauri/gen/schemas/capabilities.json contains only: {}
```

In Tauri v2, all IPC operations require explicit permission grants through capability files.

### Issue 3: Plugin Permissions Not Configured

**Problem:** Dialog plugin is initialized but lacks permission grants.

**Evidence in main.rs:**
```rust
.plugin(tauri_plugin_dialog::init())  // Plugin initialized
// But no capability permission for dialog:allow-message
```

## Solution Architecture

```mermaid
flowchart TD
    A[Current State] --> B{Three Issues}
    B --> C[Missing Command Registration]
    B --> D[Empty Capabilities]
    B --> E[Plugin Permissions]
    
    C --> F[Add knowledgebase commands to invoke_handler]
    D --> G[Create capabilities/default.json]
    E --> H[Add dialog and event permissions]
    
    F --> I[Rebuild Application]
    G --> I
    H --> I
    
    I --> J[Working Application]
```

## Implementation Plan

### Step 1: Create Capabilities Directory and File

Create `src-tauri/capabilities/default.json`:

```json
{
  "$schema": "https://tauri.app/v2/schemas/capability.schema.json",
  "identifier": "default",
  "description": "Default capabilities for Gunnars Notebook",
  "windows": ["main"],
  "permissions": [
    "core:event:default",
    "core:event:allow-listen",
    "core:event:allow-emit",
    "core:window:default",
    "core:window:allow-create",
    "core:window:allow-center",
    "core:window:allow-set-title",
    "core:window:allow-close",
    "core:window:allow-minimize",
    "core:window:allow-maximize",
    "dialog:default",
    "dialog:allow-message",
    "dialog:allow-ask",
    "dialog:allow-confirm",
    "dialog:allow-open",
    "dialog:allow-save",
    "fs:default",
    "fs:allow-read-text-file",
    "fs:allow-write-text-file",
    "fs:allow-exists",
    "fs:allow-mkdir",
    "fs:allow-remove",
    "fs:allow-read-dir",
    "shell:default",
    "shell:allow-open"
  ]
}
```

### Step 2: Register Missing Commands in main.rs

Add to `invoke_handler` in [`main.rs`](src-tauri/src/main.rs:63):

```rust
.invoke_handler(tauri::generate_handler![
    // ... existing commands ...
    
    // Knowledge Base commands - ADD THESE
    commands::knowledgebase_create,
    commands::knowledgebase_list,
    commands::knowledgebase_list_documents,
    commands::knowledgebase_add_document,
    commands::knowledgebase_upload_file,
    commands::knowledgebase_delete,
    commands::knowledgebase_delete_document,
    commands::knowledgebase_query,
    commands::knowledgebase_generate_document,
    
    // ... rest of commands ...
])
```

### Step 3: Update tauri.conf.json

Add capabilities reference to [`tauri.conf.json`](src-tauri/tauri.conf.json):

```json
{
  "$schema": "https://tauri.app/v2/schemas/tauri.schema.json",
  "identifier": "com.gunnar.notebook",
  "productName": "Gunnars Notebook",
  "version": "0.1.0",
  "build": { ... },
  "app": {
    "withGlobalTauri": true,
    "windows": [ ... ],
    "security": { ... }
  },
  "bundle": { ... },
  "plugins": {
    "dialog": {},
    "fs": {},
    "shell": {}
  }
}
```

## Files to Modify

| File | Action | Purpose |
|------|--------|---------|
| `src-tauri/capabilities/default.json` | CREATE | Define IPC permissions |
| `src-tauri/src/main.rs` | MODIFY | Register knowledgebase commands |
| `src-tauri/tauri.conf.json` | MODIFY | Add plugins section |

## Verification Steps

After implementing fixes:

1. **Rebuild Application:**
   ```powershell
   $env:PATH = "C:\Users\goe\msys64\mingw64\bin;" + $env:PATH
   npm run dev:tauri
   ```

2. **Test AI Chat:**
   - Open Tauri window
   - Navigate to AI chat
   - Send a message
   - Verify streaming response works

3. **Test Project Creation:**
   - Create new project
   - Verify no `knowledgebase_create not found` error

4. **Test Dialog:**
   - Trigger any dialog
   - Verify no `dialog.message not allowed` error

## Technical Context

### Tauri v2 Security Model

Tauri v2 uses a capability-based security model where:
- All IPC commands must be explicitly allowed
- Permissions are grouped into capability files
- Each capability file defines what operations are permitted
- The `default` capability applies to the main window

### Why Previous Fixes Didnt Work

The model claimed to fix issues but:
1. Only modified frontend code
2. Didnt address Tauri v2 backend permissions
3. Didnt register missing commands
4. Didnt create capability files

The fixes were cosmetic and didnt address the root cause: Tauri v2 IPC security requirements.

## Risk Assessment

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| Build fails after changes | Low | High | Test in dev mode first |
| Missing additional commands | Medium | Medium | Audit all channelMap entries |
| Permission still denied | Low | High | Verify capability file syntax |

## Next Steps

1. Switch to Code mode to implement changes
2. Create capabilities file
3. Modify main.rs
4. Rebuild and test
5. Report results
