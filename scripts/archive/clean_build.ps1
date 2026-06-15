# Clean Build Script for Gunnars Notebook
# Removes stale build artifacts and rebuilds the application

$ErrorActionPreference = "Continue"

# Ensure MSYS2 environment is set up properly
$env:MSYSTEM = "MINGW64"
$env:CHERE_INVOKING = "1"
$env:PATH = "C:\Users\goe\msys64\mingw64\bin;C:\Users\goe\msys64\usr\bin;$env:PATH"

Write-Host "=== Starting Clean Build ===" -ForegroundColor Cyan
Write-Host "Build environment: MSYS2 MINGW64" -ForegroundColor Gray

# Step 1: Kill stale processes
Write-Host "[1/6] Killing stale processes..." -ForegroundColor Yellow
$processes = @("gunnars-notebook", "node", "cargo", "vite")
foreach ($proc in $processes) {
    Get-Process -Name $proc -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
}
Start-Sleep -Seconds 2

# Step 2: Clean build artifacts - remove ALL target directories
Write-Host "[2/6] Cleaning build artifacts..." -ForegroundColor Yellow

$cleanPaths = @(
    "src-tauri\target",
    "src-tauri\gen",
    "dist"
)

foreach ($path in $cleanPaths) {
    if (Test-Path $path) {
        Write-Host "  Removing: $path"
        Remove-Item -Path $path -Recurse -Force -ErrorAction SilentlyContinue
    }
}

# Step 3: Ensure npm dependencies are installed
Write-Host "[3/6] Ensuring npm dependencies..." -ForegroundColor Yellow
npm ci

# Step 4: Build frontend
Write-Host "[4/6] Building frontend..." -ForegroundColor Yellow
npm run build:renderer

if ($LASTEXITCODE -ne 0) {
    Write-Host "ERROR: Frontend build failed!" -ForegroundColor Red
    exit 1
}

# Step 5: Build Tauri release using cargo directly with correct target
Write-Host "[5/6] Building Tauri release..." -ForegroundColor Yellow

# Run cargo build with release profile and explicit target
Set-Location "C:\Users\goe\Build\GunnarsNotebook\src-tauri"
cargo build --release --target x86_64-pc-windows-gnu

if ($LASTEXITCODE -ne 0) {
    Write-Host "ERROR: Cargo build failed!" -ForegroundColor Red
    Set-Location "C:\Users\goe\Build\GunnarsNotebook"
    exit 1
}

Set-Location "C:\Users\goe\Build\GunnarsNotebook"

# Step 6: Verify output
Write-Host "[6/6] Verifying build output..." -ForegroundColor Yellow

$exePath = "src-tauri\target\x86_64-pc-windows-gnu\release\gunnars-notebook.exe"
$installerPath = "src-tauri\target\x86_64-pc-windows-gnu\release\bundle\nsis"

if (Test-Path $exePath) {
    $size = (Get-Item $exePath).Length / 1MB
    Write-Host "SUCCESS: Release binary created at $exePath ($([math]::Round($size, 2)) MB)" -ForegroundColor Green
} else {
    Write-Host "WARNING: Release binary not found at $exePath" -ForegroundColor Yellow
}

$installerFiles = Get-ChildItem -Path $installerPath -Filter "*.exe" -ErrorAction SilentlyContinue
if ($installerFiles) {
    foreach ($file in $installerFiles) {
        $size = $file.Length / 1MB
        Write-Host "SUCCESS: Installer created: $($file.Name) ($([math]::Round($size, 2)) MB)" -ForegroundColor Green
    }
} else {
    Write-Host "WARNING: No installer files found in $installerPath" -ForegroundColor Yellow
}

Write-Host ""
Write-Host "=== Build Complete ===" -ForegroundColor Cyan