# WebView2Loader.dll Fix Plan

## Problem Analysis

### Current State
The NSIS installer is including WebView2Loader.dll but installing it to the WRONG location:
- **Current install location**: `$INSTDIR\bin\WebView2Loader.dll`
- **Required location**: `$INSTDIR\WebView2Loader.dll` (same directory as the executable)

### Root Cause
The `tauri.conf.json` configuration specifies:
```json
"resources": ["bin/WebView2Loader.dll"]
```

This path tells Tauri to:
1. Find the file at `src-tauri/bin/WebView2Loader.dll` ✓
2. Install it to `bin/` subdirectory relative to install root ✗

### Why This Breaks
When the Tauri application starts, it looks for WebView2Loader.dll in the SAME directory as the executable. The WebView2 COM library requires this DLL to be adjacent to the .exe file to initialize the Edge WebView2 runtime.

## Solution

### Step 1: Move the DLL
Move `src-tauri/bin/WebView2Loader.dll` → `src-tauri/WebView2Loader.dll`

### Step 2: Update Configuration
Change `tauri.conf.json`:
```json
"resources": ["WebView2Loader.dll"]
```

This will:
1. Find the file at `src-tauri/WebView2Loader.dll`
2. Install it to the root directory (same as the executable)

### Step 3: Rebuild
Run a fresh production build with the corrected configuration.

## Verification

After rebuild, verify the NSIS script shows:
```nsis
File /a "/oname=WebView2Loader.dll" "C:\...\src-tauri\WebView2Loader.dll"
```

NOT:
```nsis
File /a "/oname=bin\WebView2Loader.dll" "..."
```

## Expected Result

The installed application structure will be:
```
C:\Program Files\Gunnars Notebook\
├── gunnars-notebook.exe
├── WebView2Loader.dll    ← Correct location
└── ...
```

## Technical Background

WebView2Loader.dll is part of the Microsoft Edge WebView2 SDK. It serves as the bootstrap loader that:
1. Detects if WebView2 Runtime is installed
2. Loads the appropriate WebView2 binaries
3. Initializes the webview environment

Without this DLL in the correct location, the application cannot render its UI and will fail to start.
