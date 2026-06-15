# Continue the build from where it left off
$env:PATH = "C:\Users\goe\msys64\mingw64\bin;C:\Users\goe\nodejs;$env:PATH"

Set-Location "C:\Users\goe\Build\GunnarsNotebook\src-tauri"

Write-Host "Continuing cargo build..." -ForegroundColor Cyan

cargo build --release --target x86_64-pc-windows-gnu 2>&1 | Select-Object -Last 100