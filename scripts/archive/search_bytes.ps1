# Search for WebView2 in binary files
$files = @(
    "src-tauri\target\x86_64-pc-windows-gnu\release\gunnars-notebook.exe",
    "src-tauri\target\x86_64-pc-windows-gnu\release\bundle\nsis\Gunnars Notebook_1.0.0_x64-setup.exe"
)

foreach ($f in $files) {
    if (Test-Path $f) {
        $bytes = [System.IO.File]::ReadAllBytes($f)
        $found = $false
        for ($i = 0; $i -lt $bytes.Length - 20; $i++) {
            $chunk = [System.Text.Encoding]::ASCII.GetString($bytes[$i..($i+20)])
            if ($chunk -match "WebView2Loader") {
                Write-Host "FOUND in $f at offset $i"
                $found = $true
                break
            }
        }
        if (-not $found) {
            Write-Host "Not found in $f"
        }
    }
}