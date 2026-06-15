# Build Environment & Development Rules

> [!IMPORTANT]
> **STRICT TOOLCHAIN REQUIREMENT**: This project **ONLY** uses the GNU toolchain (`x86_64-pc-windows-gnu`). **DO NOT** use or switch to MSVC.

## 1. Environment Configuration

- **Node.js Location**: `C:\Users\goe\nodejs`
  - All commands must ensure this path is in the `PATH` environment variable.
- **Rust Toolchain**: `stable-x86_64-pc-windows-gnu`
  - Verify with: `rustc -vV` (host should be `x86_64-pc-windows-gnu`)
  - Target: `x86_64-pc-windows-gnu`
- **Compiler Toolchain (MinGW-w64)**:
  - Required: MSYS2 MinGW-w64 installed at `C:\Users\goe\msys64`.
  - Path: `C:\Users\goe\msys64\mingw64\bin`
  - **IMPORTANT**: If `windres` or `gcc` is not found, you must explicitly add this path to your session:
    `$env:PATH = "C:\Users\goe\msys64\mingw64\bin;" + $env:PATH`
  - Packages: `pacman -S --needed mingw-w64-x86_64-toolchain`
  - Core tools: `gcc`, `g++`, `ld`, `ar`, `make`, `windres`.
- **Cargo Configuration**:
  - Enforcement via `.cargo/config.toml`:
    ```toml
    [build]
    target = "x86_64-pc-windows-gnu"

    [target.x86_64-pc-windows-gnu]
    linker = "gcc"
    ```

## 2. Shell and Execution

- **Recommended Shell**: Git Bash (MINGW64) or MSYS2 MinGW64 shell.
- **Avoid**: PowerShell, CMD, or VS Developer Prompt (which triggers MSVC).
- **Launch Command**: `npx @tauri-apps/cli@latest dev`
- **Build Command**: `npx @tauri-apps/cli@latest build`

## 3. Development Mode (Full Stack Tauri)

- **FULL TAURI MODE**: The application is a full stack Tauri application. React is the frontend, and Rust is the backend.
- **Native Capabilities**: The application uses native OS features via the Tauri bridge.
- **Development Target**: Testing must be performed within the native Tauri window.
- **MOCK MODE WARNING**: Testing in the browser (`localhost:5173`) will trigger "Mock Mode". This is for UI testing ONLY. AI models, Ollama OCR, and local file system access **will not work** in the browser.
- **IPC Bridge**: Frontend uses `tauriAdapter.ts` to communicate with Rust backend.

## 4. AI Integration: Three-Model Bundled System

> [!NOTE]
> **SELF-CONTAINED**: The application bundles all AI components. End users install and run - no configuration needed.

### Architecture (3-Model System)

| Model | Role | Port | Size | Loading | Key Rules |
|-------|------|------|------|---------|-----------|
| **Phi-3.5-mini-instruct** | Router/Classifier | 8080 | ~2.4 GB | Always on | Hard schema, no prose, deterministic |
| **Qwen2.5-14B-Instruct** | Tools/Advanced | 8081 | ~7.3 GB | On-demand | Explicit tool schema, stop tokens, WAIT FOR TOOL RESULT |
| **Qwen2.5-7B-Instruct** | Chat/Conversation | 8082 | ~5.4 GB | On-demand | **NEVER calls tools** - conversation only |

### Critical Model Behavior Rules

1. **Router (Phi-3.5-mini)**: Classification only. Hard JSON schema output. No prose. Deterministic.
2. **Chat (Qwen2.5-7B)**: Conversation, explanation, clarification. **NEVER executes tools**.
3. **Tools (Qwen2.5-14B)**: All tool execution. Explicit schemas. Stop after JSON output.
4. **Image (SDXL/ComfyUI)**: Separate image generation pipeline on port 8188.

### Bundled Components

```
src-tauri/
├── bin/
│   ├── llama-server.exe      # Pre-compiled inference server
│   ├── ggml.dll              # Core GGML library
│   ├── ggml-base.dll         # GGML base operations
│   ├── llama.dll             # Llama.cpp library
│   ├── ggml-cpu-*.dll        # CPU-specific optimizations (14 variants)
│   ├── ggml-rpc.dll          # RPC support
│   ├── libomp140.x86_64.dll  # OpenMP runtime
│   ├── mtmd.dll              # Multi-modal support
│   └── WebView2Loader.dll    # WebView2 loader
└── resources/
    └── models/               # (Distributed separately - not in installer)
        ├── phi-3.5-mini-instruct-q4_k_m.gguf     # Router (2.4GB)
        ├── Qwen2.5-14B-Instruct-Q3_K_M.gguf      # Tools (7.3GB)
        └── Qwen2.5-7B-Instruct-Q5_K_M.gguf       # Chat (5.4GB)
```

> [!IMPORTANT]
> All DLLs and llama-server.exe **MUST** be from the same llama.cpp release. Version mismatches cause "procedure entry point not found" errors.

### Runtime Behavior

1. **App Start**: Extract bundled files to AppData (first run only)
2. **Phi-3.5 Server**: Starts automatically on port 8080
3. **Mistral Server**: Starts on-demand when complex tasks detected
4. **Memory Management**: Mistral auto-shuts down after 60s idle

### Installation Location (Runtime)

```
C:\Users\{user}\AppData\Roaming\com.verkis.projectmanagement\
├── database\verkis.db
├── bin\llama-server.exe
└── models\
    ├── phi-3.5-mini-instruct-q4_k_m.gguf     # Router
    ├── Qwen2.5-14B-Instruct-Q3_K_M.gguf      # Tools
    └── Qwen2.5-7B-Instruct-Q5_K_M.gguf       # Chat
```

### External Models Location (Development)

The application also checks for models in:
```
C:\Users\goe\Llama.cpp\models\
```

### System Requirements

| Requirement | Minimum | Recommended |
|-------------|---------|-------------|
| RAM | 16 GB | 32 GB |
| Disk Space | 20 GB | 25 GB |
| CPU | x64 with AVX2 | Modern Intel/AMD |

> **Note**: Total model size is ~15GB (Router 2.4GB + Tools 7.3GB + Chat 5.4GB). Only one non-router model runs at a time (auto-shutdown after 60s idle).

## 5. Build Output

- **Development**: `npx @tauri-apps/cli@latest dev` (hot reload)
- **Production**: `npx @tauri-apps/cli@latest build`
- **Output Location**: `src-tauri/target/release/` (executable)
- **Installer**: `src-tauri/target/release/bundle/` (MSI/NSIS installer)
- **Installer Size (without models)**: ~150-200 MB (includes llama-server.exe and DLLs)
- **Full Distribution Size**: ~6.5 GB (when models are included separately)

## 7. Build Optimization & Lessons Learned

- **Toolchain Locking**: Always ensure `.cargo/config.toml` specifies `target = "x86_64-pc-windows-gnu"`. Switching to MSVC will cause linker errors with the project's bundled dependencies.
- **WebView2 Bundling**: To ensure offline functionality, `webviewInstallMode` is set to `offlineInstaller` in `tauri.conf.json`. This embeds the runtime in the setup.exe.
- **Binary Size & Installer Limits**: 
    - Windows installer formats (NSIS/MSI) have a hard limit of **2GB** for the compressed bundle.
    - Since our AI models (Mistral 7B + Phi 3.5) exceed 6GB, they **CANNOT** be included in the `tauri.conf.json` `bundle.resources` list.
    - **Production builds must exclude large models** from the bundle and distribute them separately (e.g., in a `models/` folder alongside the installer).
- **External Model Resolution**: 
    - The `llama_server.rs` logic now automatically checks for models in an external `models/` folder relative to the executable if they are missing from the bundle.
    - This allows for "portable" model distribution without hitting installer size limits.
- **Linker Enforcement**:
    - If the build attempts to use `link.exe` (MSVC) despite configuration, override it by setting `$env:RUSTFLAGS = "-C linker=gcc"` in your shell before building.
- **AI Asset Mapping**: The `SECONDARY_MODEL_FILE` in `llama_server.rs` must exactly match the filename in `src-tauri/resources/models/` (case-sensitive). Corrected from `mistral-7b...` to `Mistral-7B...`.
- **MSYS2 Pathing**: If `gcc` is not found, ensure `C:\Users\goe\msys64\mingw64\bin` is at the front of your PATH before running `npm run build:tauri`.

## 8. Troubleshooting

- **Error: `link.exe` not found**: This happens when the build environment defaults to MSVC. Run the following in PowerShell:
  ```powershell
  $env:RUSTFLAGS = "-C linker=gcc"
  $env:PATH = "C:\Users\goe\msys64\mingw64\bin;" + $env:PATH
  npm run build:tauri -- --target x86_64-pc-windows-gnu
  ```
- **Error: `failed creating mmap` (Installer Size)**: This means the installer is too large (>2GB). Ensure `tauri.conf.json` does NOT include the `.gguf` files in `bundle.resources`.
- **Error: `resolve_resource` not found**: Ensure `tauri::Manager` trait is imported in the file.
- **Rustc mismatch**: If `rustc -vV` does not show `windows-gnu`, run:
  ```bash
  rustup default stable-x86_64-pc-windows-gnu
  ```
- **Clean builds**: For fresh builds: `cd src-tauri && cargo clean`.
- **Error: `procedure entry point ... could not be located`**: This means DLL version mismatch. All DLLs and llama-server.exe MUST be from the same llama.cpp release. Copy all files from the same build folder.
- **PowerShell window appearing on launch**: This is fixed in `llama_server.rs` using `creation_flags(0x08000000)` (CREATE_NO_WINDOW). Ensure the code includes this flag when spawning llama-server.exe.

## 9. Required PATH Configuration

For building, ensure these are in PATH (in order):
```
C:\Users\goe\.cargo\bin
C:\Users\goe\msys64\mingw64\bin
C:\Users\goe\nodejs
```

## 10. Model Download & Compression

### Development Mode
During development, models must be downloaded manually:

```bash
# Phi-3.5-mini (Q4_K_M quantization)
# https://huggingface.co/microsoft/Phi-3.5-mini-instruct-gguf

# Mistral-7B (Q4_K_M quantization)
# https://huggingface.co/TheBloke/Mistral-7B-Instruct-v0.3-GGUF

# llama-server.exe
# https://github.com/ggerganov/llama.cpp/releases
```

Place downloaded files in `src-tauri/bin/` and create a `models/` folder next to the executable.

### Production Model Compression

The application supports zstd-compressed model files (.pak) for smaller distribution:

```bash
# Compress models for production
npx ts-node scripts/compress-models.ts ./models ./src-tauri/resources
```

**Compression Details:**
- Uses zstd level 19 compression
- Typical results: 4GB GGUF → ~2.3GB .pak (~40% smaller)
- Generates SHA256 checksums for integrity validation
- Creates `model_checksums.txt` with hashes to copy into `llama_server.rs`

**Architecture:**
```
Production Installation:
  ├── MyApp.exe
  ├── resources/
  │   └── model.pak  ← Compressed (bundled or separate download)
  └── AppData/
      └── models/
          └── model.gguf  ← Extracted on first run (atomic + checksummed)
```

**File Flow:**
1. Compressed .pak files → bundled in installer OR distributed separately
2. First run → extracts to AppData with atomic operations (.tmp → rename)
3. Checksum validation → re-extract if corrupted
4. mmap loading → fast startup, no RAM duplication

## 11. Production Release Workflow (Standardized)

To ensure an error-free production build, follow this exact sequence:

1. **Verify Configs**:
   - `tauri.conf.json` -> `bundle.resources` should contain `bin/WebView2Loader.dll`:
      ```json
      "resources": [
        "bin/WebView2Loader.dll"
      ]
      ```
   - `Cargo.toml` -> `[profile.release]` should have `opt-level = 3`, `lto = true`, and `strip = true`.
2. **Set Environment**:
    ```powershell
    $env:RUSTFLAGS = "-C linker=gcc"
    $env:PATH = "C:\Users\goe\msys64\mingw64\bin;" + $env:PATH
    $env:CARGO_BUILD_TARGET = "x86_64-pc-windows-gnu"
    ```
3. **Execute Build**:
    ```powershell
    npm run build:tauri
    ```
4. **Post-Build Distribution**:
    - Locate the installer at `src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_0.1.0_x64-setup.exe`.
    - The installer is approximately 190 MB and includes WebView2 runtime.

## 12. Latest Build Status

**Last Successful Build:** 2026-02-19

| Artifact | Location | Size |
|----------|----------|------|
| NSIS Installer | `src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_0.1.0_x64-setup.exe` | ~190 MB |
| Executable | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` | ~11 MB |

**Build Environment:**
- GCC: 15.2.0 (MSYS2 MingW64)
- Rust: 1.92.0 (stable-x86_64-pc-windows-gnu)
- Node.js: v24.12.0
- Tauri CLI: 2.9.6

**Known Issues:**
- Warning about `__TAURI_BUNDLE_TYPE` variable - does not affect functionality, only impacts auto-updater feature

See `docs/BUILD_STATUS.md` for detailed build documentation.

