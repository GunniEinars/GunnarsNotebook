# Gunnars Notebook - High-Reliability Build Script
# Optimized for MSYS2/MinGW64 on Windows

$MsysPath = "C:\Users\goe\msys64\mingw64\bin"
$NodePath = "C:\Users\goe\nodejs"
$CargoPath = "C:\Users\goe\.cargo\bin"

Write-Host "`n--- Initializing Build Environment ---" -ForegroundColor Cyan

# 1. Environment Variable Setup
if (Test-Path $MsysPath) {
    # Add MSYS2 + Node + Cargo to the BEGINNING of the PATH. Cargo is pinned
    # explicitly (not left to the interactive PowerShell profile) so the build is
    # self-contained and works from ANY shell - non-interactive, CI, an agent, or a
    # scheduled task. Without it, `cargo metadata ... program not found` fails the
    # Tauri build cryptically when the profile hasn't added ~/.cargo/bin.
    $env:PATH = "$MsysPath;$NodePath;$CargoPath;" + $env:PATH
    $env:LIBRARY_PATH = "$MsysPath\..\lib"
    $env:CPATH = "$MsysPath\..\include"
    Write-Host "[OK] MSYS2 MingW64 tools added to PATH." -ForegroundColor Green
} else {
    Write-Host "[FAIL] MSYS2 not found at $MsysPath." -ForegroundColor Red
    exit 1
}

# Fail early with a clear message if the Rust toolchain isn't where we expect it
# (mirrors the MSYS2 guard above - beats a cryptic "cargo metadata: program not found").
if (-not (Test-Path $CargoPath)) {
    Write-Host "[WARN] Cargo not found at $CargoPath - relying on ambient PATH. If the build fails with 'cargo ... program not found', install rustup or fix this path." -ForegroundColor Yellow
}

# 2. Kill any stale processes
Write-Host "Checking for stale processes..." -ForegroundColor Cyan
# Kill the running Tauri app first - it holds WebView2Loader.dll locked
Get-Process -Name "gunnars-notebook" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
# Kill stale cargo/rustc processes that may hold artifact locks
Get-Process -Name "cargo","rustc","cc","gcc","ld" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 500

$StalePorts = @(1420, 5173, 5174, 5180, 5185, 5190, 6000)
foreach ($Port in $StalePorts) {
    try {
        $ProcId = (Get-NetTCPConnection -LocalPort $Port -ErrorAction SilentlyContinue).OwningProcess
        if ($ProcId) {
            Write-Host "Killing process $ProcId $ProcId on port $Port..." -ForegroundColor Yellow
            Stop-Process -Id $ProcId -Force -ErrorAction SilentlyContinue
        }
    } catch {}
}

# 3. Cleanup stale build locks (Fast cleanup)
Write-Host "Fast cleanup..." -ForegroundColor Cyan
if (Test-Path "src-tauri\target\debug\*.lock") {
    Remove-Item -Path "src-tauri\target\debug\*.lock" -Force -ErrorAction SilentlyContinue
}
if (Test-Path "node_modules\.vite") {
    Remove-Item -Path "node_modules\.vite" -Recurse -Force -ErrorAction SilentlyContinue
}

# 4. Version identity guard (P1-04)
# A binary whose version differs across package.json, the lockfiles,
# Cargo.toml, Cargo.lock and tauri.conf.json cannot be traced to one identity.
# Refuse before compiling rather than ship an ambiguous version.
Write-Host "Checking version consistency..." -ForegroundColor Cyan
node ./scripts/version-consistency.cjs
if ($LASTEXITCODE -ne 0) {
    Write-Host "[FAIL] Version owners disagree - refusing to build an ambiguous identity." -ForegroundColor Red
    exit 1
}

# 4b. Build the packaged professional file worker (2026-11-10)
# The installer must carry its own file-processing runtime. The app resolves
# resources/file-tools/file-tools.exe first and only falls back to Python in a
# development checkout.
Write-Host "Building professional file worker..." -ForegroundColor Cyan
powershell -NoProfile -ExecutionPolicy Bypass -File ./scripts/files/build_worker.ps1
if ($LASTEXITCODE -ne 0) {
    Write-Host "[FAIL] The packaged file worker could not be built; refusing to ship an incomplete installer." -ForegroundColor Red
    exit 1
}

# 5. Launch Tauri Build
Write-Host "Building Native App (Tauri)..." -ForegroundColor Cyan
Write-Host "Using MSYS2 toolchain for x86_64-pc-windows-gnu target." -ForegroundColor Gray

# Force cargo to use the GNU target (MSYS2/MinGW64 toolchain)
$env:CARGO_BUILD_TARGET = "x86_64-pc-windows-gnu"

npx --no-install tauri build --target x86_64-pc-windows-gnu

# The script's exit code must be the BUILD's exit code.
#
# Measured, not assumed: `powershell -File <script>.ps1` returns 0 when the
# script's LAST statement is a native command that exited non-zero (a two-line
# probe whose final command returned 7 surfaced as 0 to the caller). Since
# `npm run build:tauri` is exactly that -File invocation, a FAILED release build
# reported success to npm, to CI, to an agent and to a scheduled task - with the
# previous build's binary still sitting in target/, looking like the new one.
# Guard: buildScriptIntegrity.test.ts.
if ($null -eq $LASTEXITCODE) {
    # The build command never ran at all (npx or tauri not found). Absence of a
    # code is not success.
    Write-Host "[FAIL] The Tauri build did not run - no exit code was produced." -ForegroundColor Red
    exit 1
}
exit $LASTEXITCODE
