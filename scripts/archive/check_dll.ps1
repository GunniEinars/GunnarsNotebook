# Check what's inside the NSIS installer
$installer = "src-tauri\target\x86_64-pc-windows-gnu\release\bundle\nsis\Gunnars Notebook_1.0.0_x64-setup.exe"

# Use 7-Zip if available via direct path
$sevenZip = "C:\Program Files\7-Zip\7z.exe"
if (Test-Path $sevenZip) {
    Write-Host "Using 7-Zip..."
    & $sevenZip l $installer | Select-String "WebView2"
} else {
    # Try via cabextract or other methods
    Write-Host "Checking installer size: $((Get-Item $installer).Length) bytes"
    
    # Check release folder for resource files
    Write-Host "`nRelease folder DLLs:"
    Get-ChildItem "src-tauri\target\x86_64-pc-windows-gnu\release" -Filter "*.dll" | Select-Object Name
}

# Check if resources are embedded in the release exe
Write-Host "`nChecking if release exe has resources as data..."
$exe = "src-tauri\target\x86_64-pc-windows-gnu\release\gunnars-notebook.exe"
if (Test-Path $exe) {
    $content = Get-Content $exe -Raw -Encoding Byte -TotalCount 10000
    $str = [System.Text.Encoding]::ASCII.GetString($content)
    if ($str -match "WebView2") {
        Write-Host "WebView2Loader.dll appears to be embedded in release exe"
    } else {
        Write-Host "WebView2Loader.dll not found in release exe header"
    }
}