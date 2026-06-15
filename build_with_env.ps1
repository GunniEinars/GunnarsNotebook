# Build with proper MSYS2 environment
$MsysPath = "C:\Users\goe\msys64\mingw64\bin"
$NodePath = "C:\Users\goe\nodejs"

# Add MSYS2 to PATH
$env:PATH = "$MsysPath;$NodePath;" + $env:PATH

Write-Host "PATH now includes: $MsysPath" -ForegroundColor Cyan
Write-Host "GCC location:" -ForegroundColor Cyan
Get-Command gcc | Select-Object -ExpandProperty Source

# Build
Set-Location "C:\Users\goe\Build\GunnarsNotebook\src-tauri"
cargo build --release 2>&1
