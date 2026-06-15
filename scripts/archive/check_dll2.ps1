# Better check using read-only first bytes
$exe = "src-tauri\target\x86_64-pc-windows-gnu\release\gunnars-notebook.exe"

$stream = [System.IO.File]::OpenRead($exe)
$buffer = New-Object byte[] 10000
$stream.Read($buffer, 0, 10000) | Out-Null
$stream.Close()

$str = [System.Text.Encoding]::ASCII.GetString($buffer)
if ($str -match "WebView2") {
    Write-Host "SUCCESS: WebView2Loader.dll appears to be embedded in release exe"
} else {
    Write-Host "WebView2Loader.dll not found in release exe"
}

# Also check NSIS installer
$installer = "src-tauri\target\x86_64-pc-windows-gnu\release\bundle\nsis\Gunnars Notebook_1.0.0_x64-setup.exe"
$stream2 = [System.IO.File]::OpenRead($installer)
$buffer2 = New-Object byte[] 10000
$stream2.Read($buffer2, 0, 10000) | Out-Null
$stream2.Close()

$str2 = [System.Text.Encoding]::ASCII.GetString($buffer2)
if ($str2 -match "WebView2") {
    Write-Host "SUCCESS: WebView2Loader.dll appears to be in NSIS installer"
} else {
    Write-Host "WebView2Loader.dll not found in NSIS installer"
}