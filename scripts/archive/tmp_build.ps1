cd C:\Users\goe\Build\GunnarsNotebook\src-tauri

# Touch source files to force recompile
(Get-Item src\constants.rs).LastWriteTime = Get-Date
(Get-Item src\llama_server_manager.rs).LastWriteTime = Get-Date
(Get-Item src\main.rs).LastWriteTime = Get-Date

# Build for GNU target
Write-Output "Starting cargo build..."
$output = cargo build --target x86_64-pc-windows-gnu 2>&1
$exitCode = $LASTEXITCODE
Write-Output "Build exit code: $exitCode"
$output | Select-Object -Last 15

# Check binary
$binPath = "C:\Users\goe\Build\GunnarsNotebook\src-tauri\target\x86_64-pc-windows-gnu\debug\gunnars-notebook.exe"
if (Test-Path $binPath) {
    $item = Get-Item $binPath
    $sizeMB = [math]::Round($item.Length / 1MB, 1)
    Write-Output "Binary: $sizeMB MB, modified $($item.LastWriteTime)"
} else {
    Write-Output "Binary NOT found"
}
