# PowerShell script to run the development server
# This script tries to find npm in common locations

# Common npm installation paths on Windows
$npmPaths = @(
    "$env:APPDATA\npm\npm.cmd",
    "$env:ProgramFiles\nodejs\npm.cmd",
    "${env:ProgramFiles(x86)}\nodejs\npm.cmd",
    "$env:LOCALAPPDATA\Programs\nodejs\npm.cmd",
    "$env:USERPROFILE\AppData\Local\Programs\nodejs\npm.cmd",
    "C:\Program Files\nodejs\npm.cmd",
    "C:\nodejs\npm.cmd"
)

$npmFound = $null
foreach ($path in $npmPaths) {
    if (Test-Path $path) {
        $npmFound = $path
        Write-Host "Found npm at: $path" -ForegroundColor Green
        break
    }
}

if (-not $npmFound) {
    # Try to find npm using where command
    try {
        $npmFound = (Get-Command npm -ErrorAction SilentlyContinue).Source
        if ($npmFound) {
            Write-Host "Found npm via PATH: $npmFound" -ForegroundColor Green
        }
    } catch {
        # Ignore
    }
}

if (-not $npmFound) {
    Write-Host "ERROR: npm not found!" -ForegroundColor Red
    Write-Host ""
    Write-Host "Please install Node.js from https://nodejs.org/" -ForegroundColor Yellow
    Write-Host "Or add npm to your PATH environment variable." -ForegroundColor Yellow
    Write-Host ""
    Write-Host "Common solutions:" -ForegroundColor Cyan
    Write-Host "1. Restart your terminal after installing Node.js"
    Write-Host "2. Add Node.js to PATH: Settings > System > About > Advanced System Settings > Environment Variables"
    Write-Host "3. Or run this in a terminal where Node.js is available (like Git Bash or VS Code terminal)"
    exit 1
}

Write-Host ""
Write-Host "Starting development server..." -ForegroundColor Cyan
Write-Host "Press Ctrl+C to stop" -ForegroundColor Gray
Write-Host ""

# Change to the script directory
Set-Location $PSScriptRoot

# Run the command based on argument
$command = $args[0]
if (-not $command) {
    $command = "dev:vite"
}

& $npmFound run $command
