# Verkis PM - Full Dev Environment Startup Script (PowerShell)
# This script starts both the Vite dev server and the Electron app

$ErrorActionPreference = "Stop"

$NODE_PATH = "C:\Users\goe\nodejs"
$env:PATH = "$NODE_PATH;$env:PATH"

Write-Host "`n========================================" -ForegroundColor Cyan
Write-Host " Verkis PM - Full Dev Environment" -ForegroundColor Cyan
Write-Host "========================================`n" -ForegroundColor Cyan

Write-Host "This will start:"
Write-Host "  1. Vite dev server on http://localhost:5174"
Write-Host "  2. Electron app window`n"

Write-Host "Press Ctrl+C to stop both`n" -ForegroundColor Yellow

# Set working directory to the script's location
Set-Location $PSScriptRoot

# Check if npm is available
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    Write-Host "ERROR: npm not found!" -ForegroundColor Red
    if (Test-Path "$NODE_PATH\npm.cmd") {
        Write-Host "Found npm at $NODE_PATH, but it's not in the PATH."
    } else {
        Write-Host "Node.js not found at $NODE_PATH. Please check your installation." -ForegroundColor Red
        Read-Host "Press Enter to exit"
        exit 1
    }
}

# Kill any existing process on port 5174
Write-Host "Checking for existing processes on port 5174..."
$portProcess = Get-NetTCPConnection -LocalPort 5174 -State Listen -ErrorAction SilentlyContinue
if ($portProcess) {
    Write-Host "Found existing process PID: $($portProcess.OwningProcess), killing..." -ForegroundColor Yellow
    Stop-Process -Id $portProcess.OwningProcess -Force -ErrorAction SilentlyContinue
}

Write-Host "`nStarting development environment...`n" -ForegroundColor Green

# Run npm dev
npm run dev

Write-Host "`nDevelopment environment stopped."
Read-Host "Press Enter to exit"
