# Production build script — Tauri installer with MSVC toolchain
$MsysPath = "C:\Users\goe\msys64\mingw64\bin"
$NodePath = "C:\Users\goe\nodejs"

Write-Host "=== Gunnars Notebook Production Build ===" -ForegroundColor Cyan

# Environment setup for MSVC
$env:PATH = "$NodePath;" + $env:PATH


Write-Host "[BUILD] Setting up MSVC environment..." -ForegroundColor Cyan
Write-Host "[BUILD] Using MSVC toolchain" -ForegroundColor Gray
Write-Host "[BUILD] Target: default (msvc)" -ForegroundColor Gray

# Step 1: Clean previous builds
Write-Host "[BUILD] Cleaning previous builds..." -ForegroundColor Yellow

$srcTauri = "C:\Users\goe\Build\GunnarsNotebook\src-tauri"
$targetPaths = @(
    "$srcTauri\target\release",
    "$srcTauri\target\debug",
    "$srcTauri\gen"
)

foreach ($path in $targetPaths) {
    if (Test-Path $path) {
        Remove-Item -Path $path -Recurse -Force -ErrorAction SilentlyContinue
    }
}

# Step 1b: Ensure WebView2Loader.dll is available for resource bundling
# The DLL exists in src-tauri root; copy it to where tauri.conf.json expects it
$wv2Source = "$srcTauri\WebView2Loader.dll"
$wv2DestDir = "$srcTauri\target\release"
if (-not (Test-Path $wv2DestDir)) {
    New-Item -ItemType Directory -Path $wv2DestDir -Force | Out-Null
}
if (Test-Path $wv2Source) {
    Copy-Item -Path $wv2Source -Destination $wv2DestDir -Force
    Write-Host "[BUILD] Copied WebView2Loader.dll to release folder" -ForegroundColor Gray
}

# Step 2: Build frontend
Write-Host "[BUILD] Building frontend..." -ForegroundColor Yellow
Set-Location "C:\Users\goe\Build\GunnarsNotebook"
npm run build:renderer

if ($LASTEXITCODE -ne 0) {
    Write-Host "ERROR: Frontend build failed!" -ForegroundColor Red
    exit 1
}

# Step 3: Build Tauri
Write-Host "[BUILD] Starting Tauri build for x86_64-pc-windows-gnu..." -ForegroundColor Green

# Use explicit target
npm run build:tauri

if ($LASTEXITCODE -ne 0) {
    Write-Host "ERROR: Tauri build failed!" -ForegroundColor Red
    exit 1
}

# Step 4: Verify output
Write-Host "[BUILD] Verifying output..." -ForegroundColor Yellow

$releaseExe = "$srcTauri\target\release\gunnars-notebook.exe"

if (Test-Path $releaseExe) {
    $size = [math]::Round((Get-Item $releaseExe).Length / 1MB, 2)
    Write-Host "SUCCESS: Release binary: $releaseExe ($size MB)" -ForegroundColor Green
} else {
    # Try alternate path
    $altExe = "$srcTauri\target\release\gunnars-notebook.exe"
    if (Test-Path $altExe) {
        $size = [math]::Round((Get-Item $altExe).Length / 1MB, 2)
        Write-Host "SUCCESS: Release binary (alt): $altExe ($size MB)" -ForegroundColor Green
    } else {
        Write-Host "WARNING: Release binary not found" -ForegroundColor Yellow
    }
}

# Check for installer
$nsisPath = "$srcTauri\target\release\bundle\nsis"
if (Test-Path $nsisPath) {
    $installers = Get-ChildItem -Path $nsisPath -Filter "*.exe"
    foreach ($installer in $installers) {
        $size = [math]::Round($installer.Length / 1MB, 2)
        Write-Host "INSTALLER: $($installer.Name) ($size MB)" -ForegroundColor Green
    }
}

Write-Host ""
Write-Host "=== Build Complete ===" -ForegroundColor Cyan
