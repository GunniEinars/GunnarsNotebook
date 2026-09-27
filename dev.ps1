# Gunnars Notebook - High-Reliability Launch Script
# Optimized for MSYS2/MinGW64 on Windows

$MsysPath = "C:\Users\goe\msys64\mingw64\bin"
$NodePath = "C:\Users\goe\nodejs"
$CargoPath = "C:\Users\goe\.cargo\bin"

Write-Host "`n--- Initializing Build Environment ---" -ForegroundColor Cyan

# 1. Environment Variable Setup
if (Test-Path $MsysPath) {
    # Add MSYS2 + Node + Cargo to the BEGINNING of the PATH. Cargo is pinned
    # explicitly (not left to the interactive PowerShell profile) so dev launches are
    # self-contained and work from ANY shell - non-interactive, CI, an agent, or a
    # scheduled task. Without it, `cargo metadata ... program not found` fails the
    # Tauri dev launch cryptically when the profile has not added ~/.cargo/bin.
    $env:PATH = "$MsysPath;$NodePath;$CargoPath;" + $env:PATH
    $env:LIBRARY_PATH = "$MsysPath\..\lib"
    $env:CPATH = "$MsysPath\..\include"
    Write-Host "[OK] MSYS2 MingW64 tools added to PATH." -ForegroundColor Green
} else {
    Write-Host "[FAIL] MSYS2 not found at $MsysPath." -ForegroundColor Red
    exit 1
}

# Fail early with a clear message if the Rust toolchain is not where we expect it
# (mirrors the MSYS2 guard above - beats a cryptic "cargo metadata: program not found").
if (-not (Test-Path $CargoPath)) {
    Write-Host "[WARN] Cargo not found at $CargoPath - relying on ambient PATH. If the launch fails with 'cargo ... program not found', install rustup or fix this path." -ForegroundColor Yellow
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

# 4. Launch Tauri
Write-Host "Launching Native Window (Tauri)..." -ForegroundColor Cyan
Write-Host "Using localhost:1420 and MSYS2 toolchain." -ForegroundColor Gray

# Force cargo to use the correct target
$env:CARGO_BUILD_TARGET = "x86_64-pc-windows-gnu"

npx --no-install tauri dev

# Same rule as build.ps1: `powershell -File` reports 0 when a script ends on a
# failing native command, so `npm run dev:tauri` would report success when the
# dev server never came up. Guard: buildScriptIntegrity.test.ts.
if ($null -eq $LASTEXITCODE) {
    Write-Host "[FAIL] The Tauri dev server did not run - no exit code was produced." -ForegroundColor Red
    exit 1
}
exit $LASTEXITCODE
