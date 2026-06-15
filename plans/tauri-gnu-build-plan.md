# Tauri GNU Build Plan

## Overview

This plan outlines the steps to build the Gunnars Notebook Tauri application using the GNU toolchain (x86_64-pc-windows-gnu) and produce a working setup.exe installer.

## Current Status

- **Build Configuration**: Properly configured for GNU toolchain
- **Cargo.toml**: Release profile optimized (LTO, strip, opt-level 3)
- **tauri.conf.json**: NSIS bundler configured, WebView2 offline installer
- **Previous Build**: Completed successfully (~189MB installer)

## Build Architecture

```mermaid
flowchart TD
    A[Start Build] --> B[Set Environment]
    B --> C[Verify MSYS2 MingW64]
    C --> D[Verify Rust GNU Target]
    D --> E[Install npm Dependencies]
    E --> F[Build Frontend - Vite]
    F --> G[Build Tauri - Rust/GNU]
    G --> H[Generate NSIS Installer]
    H --> I[Output: setup.exe]
    
    subgraph Environment
        B --> B1[PATH = MSYS2/bin]
        B --> B2[CARGO_BUILD_TARGET = gnu]
        B --> B3[RUSTUP_TOOLCHAIN = gnu]
    end
    
    subgraph Verification
        C --> C1[gcc.exe exists]
        D --> D1[rustup target list]
    end
```

## Prerequisites Verification

### 1. MSYS2 MingW64 Toolchain
- **Location**: `C:\Users\goe\msys64\mingw64\bin`
- **Required Tools**: gcc, g++, ar, windres
- **Install Command**: `pacman -S mingw-w64-x86_64-toolchain`

### 2. Rust Toolchain
- **Target**: `x86_64-pc-windows-gnu`
- **Install Command**: `rustup target add x86_64-pc-windows-gnu`
- **Default Toolchain**: `stable-x86_64-pc-windows-gnu`

### 3. Node.js
- **Location**: `C:\Users\goe\nodejs`
- **Required for**: Vite frontend build

## Build Steps

### Step 1: Environment Setup
```powershell
# Set MSYS2 MingW64 path FIRST
$env:PATH = "C:\Users\goe\msys64\mingw64\bin;" + $env:PATH

# Set Rust target
$env:CARGO_BUILD_TARGET = "x86_64-pc-windows-gnu"
$env:RUSTUP_TOOLCHAIN = "stable-x86_64-pc-windows-gnu"

# Optional: Force GCC linker
$env:RUSTFLAGS = "-C linker=gcc"
```

### Step 2: Verify Prerequisites
```powershell
# Check GCC
gcc --version

# Check Rust target
rustup target list --installed

# Check Node.js
node --version
npm --version
```

### Step 3: Clean Previous Build (Optional)
```powershell
# Clean Rust build artifacts
cd src-tauri
cargo clean
cd ..

# Clean frontend build
Remove-Item -Recurse -Force dist/renderer -ErrorAction SilentlyContinue
```

### Step 4: Install/Update Dependencies
```powershell
# Update npm dependencies
npm install

# Update Tauri CLI if needed
npm install @tauri-apps/cli@latest
```

### Step 5: Build Frontend
```powershell
npm run build:renderer
```

### Step 6: Build Tauri Application
```powershell
npm run build:tauri -- --target x86_64-pc-windows-gnu
```

## Expected Output

| Output | Location |
|--------|----------|
| Executable | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` |
| NSIS Installer | `src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_0.1.0_x64-setup.exe` |

## Configuration Files

### .cargo/config.toml
```toml
[build]
target = "x86_64-pc-windows-gnu"

[target.x86_64-pc-windows-gnu]
linker = "gcc"
ar = "ar"
```

### tauri.conf.json (Key Settings)
```json
{
  "bundle": {
    "targets": ["nsis"],
    "resources": ["bin/WebView2Loader.dll"],
    "windows": {
      "webviewInstallMode": { "type": "offlineInstaller" },
      "nsis": {
        "languages": ["English"],
        "displayLanguageSelector": false
      }
    }
  }
}
```

### Cargo.toml (Release Profile)
```toml
[profile.release]
panic = "abort"
codegen-units = 1
lto = true
opt-level = 3
strip = true
```

## Troubleshooting

### Issue: `link.exe` not found
**Cause**: Build defaults to MSVC toolchain
**Fix**: 
```powershell
$env:RUSTFLAGS = "-C linker=gcc"
$env:PATH = "C:\Users\goe\msys64\mingw64\bin;" + $env:PATH
```

### Issue: `gcc` not found
**Cause**: MSYS2 not in PATH
**Fix**: Install MSYS2 MingW64 and add to PATH

### Issue: WebView2 errors
**Cause**: WebView2 not installed
**Fix**: Config uses `offlineInstaller` - WebView2 will be bundled

### Issue: Build warnings about unused functions
**Status**: These are warnings only, not errors. Build will still succeed.

## Post-Build Verification

1. Check installer exists at expected location
2. Verify installer size (~180-200MB expected)
3. Run installer on test machine
4. Verify application launches correctly
5. Test AI features (requires Ollama running)

## AI Features Note

The application uses **Ollama** as the AI backend. Users must:
1. Install Ollama: https://ollama.ai
2. Pull required models:
   ```powershell
   ollama pull qwen2.5:7b-instruct
   ollama pull qwen2.5:1.5b
   ollama pull nomic-embed-text
   ollama pull deepseek-ocr:latest
   ```

## Next Steps

1. Switch to Code mode to execute build commands
2. Run verification steps
3. Test the installer
4. Report results
