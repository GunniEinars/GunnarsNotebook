# Kill any existing processes on port 1420
Write-Host "=== Killing stale processes ===" -ForegroundColor Yellow

$processes = @("node", "cargo", "gunnars-notebook", "Webview2", "msedgewebview2")
foreach ($p in $processes) {
    $found = Get-Process -Name $p -ErrorAction SilentlyContinue
    if ($found) {
        Write-Host "  Killing $p..." -ForegroundColor Cyan
        $found | Stop-Process -Force -ErrorAction SilentlyContinue
    }
}

# Wait for ports to free up
Write-Host "  Waiting 3 seconds for ports to clear..." -ForegroundColor Cyan
Start-Sleep -Seconds 3

# Verify port 1420 is free
$port = Get-NetTCPConnection -LocalPort 1420 -ErrorAction SilentlyContinue
if ($port) {
    Write-Host "  WARNING: Port 1420 still in use by PID $($port.OwningProcess)" -ForegroundColor Red
    Stop-Process -Id $port.OwningProcess -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 2
}

Write-Host "  Port 1420 is free" -ForegroundColor Green

# Set PATH for MSYS2
$env:PATH = "C:\Users\goe\msys64\mingw64\bin;" + $env:PATH

# Start the dev server
Write-Host "`n=== Starting Tauri Dev Server ===" -ForegroundColor Green
npm run dev:tauri
