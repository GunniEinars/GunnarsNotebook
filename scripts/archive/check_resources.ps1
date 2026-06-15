# Check for resources in release folder
Write-Host "=== Checking for WebView2Loader.dll in release ===" 
Write-Host ""

# Check release folder
$releasePath = "src-tauri\target\x86_64-pc-windows-gnu\release"
Write-Host "Release folder files:"
Get-ChildItem $releasePath | Select-Object Name, Length

Write-Host ""
Write-Host "Checking for resources folder..."
$resourcesPath = Join-Path $releasePath "resources"
if (Test-Path $resourcesPath) {
    Write-Host "Resources folder found!"
    Get-ChildItem $resourcesPath -Recurse | Select-Object FullName
} else {
    Write-Host "No resources folder found in release directory"
}

# Check if it's embedded in the exe via strings
Write-Host ""
Write-Host "Checking release exe for embedded WebView2Loader..."
$exePath = Join-Path $releasePath "gunnars-notebook.exe"
$output = strings $exePath | Select-String "WebView2Loader"
if ($output) {
    Write-Host "FOUND: WebView2Loader.dll appears to be embedded"
    $output | Select-Object -First 5
} else {
    Write-Host "Not found via strings"
}

# Check NSIS installer
Write-Host ""
Write-Host "=== Checking NSIS Installer ==="
$nsisPath = "src-tauri\target\x86_64-pc-windows-gnu\release\bundle\nsis\Gunnars Notebook_1.0.0_x64-setup.exe"
Write-Host "Installer size: $((Get-Item $nsisPath).Length) bytes"

# Try checking exe for embedded strings
$output2 = strings $nsisPath | Select-String "WebView2Loader"
if ($output2) {
    Write-Host "FOUND: WebView2Loader.dll is in the installer"
} else {
    Write-Host "Not found in installer via strings"
}