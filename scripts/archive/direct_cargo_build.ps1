# Direct Cargo Build Script
$ErrorActionPreference = "Stop"

# Set environment for MSYS2 MinGW64
$env:MSYSTEM = "MINGW64"
$env:PATH = "C:\Users\goe\msys64\mingw64\bin;C:\Users\goe\msys64\usr\bin;$env:PATH"

Write-Host "Building Tauri release with x86_64-pc-windows-gnu target..." -ForegroundColor Cyan

# Build cargo in src-tauri directory
cargo build --release --target x86_64-pc-windows-gnu

Write-Host "Build exit code: $LASTEXITCODE" -ForegroundColor Yellow