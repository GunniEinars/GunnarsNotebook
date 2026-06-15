$installerPath = "C:\Users\goe\Build\GunnarsNotebook\src-tauri\target\x86_64-pc-windows-gnu\release\bundle\nsis\Gunnars Notebook_1.0.1_x64-setup.exe"
if (Test-Path $installerPath) {
    $item = Get-Item $installerPath
    Write-Host "Installer found: $($item.FullName)"
    Write-Host "Size: $($item.Length) bytes ($([math]::Round($item.Length / 1MB, 2)) MB)"
    Write-Host "Last modified: $($item.LastWriteTime)"
} else {
    Write-Host "Installer NOT found at expected path"
    Get-ChildItem -Path "C:\Users\goe\Build\GunnarsNotebook\src-tauri\target" -Recurse -Filter "*setup.exe" | Select-Object FullName, Length
}

Write-Host "`n--- NSIS WebView2Loader check ---"
$nsiFile = Get-ChildItem -Path "C:\Users\goe\Build\GunnarsNotebook\src-tauri\target\x86_64-pc-windows-gnu\release\nsis" -Filter "*.nsi" -Recurse | Select-Object -First 1
if ($nsiFile) {
    Write-Host "NSIS script: $($nsiFile.FullName)"
    Select-String -Path $nsiFile.FullName -Pattern "WebView2Loader" | ForEach-Object { Write-Host "$($_.LineNumber): $($_.Line.Trim())" }
} else {
    Write-Host "No NSIS script found"
}

Write-Host "`n--- Release binaries and DLLs ---"
Get-ChildItem -Path "C:\Users\goe\Build\GunnarsNotebook\src-tauri\target\x86_64-pc-windows-gnu\release" -File | Where-Object { $_.Name -like "*.dll" -or $_.Name -like "*.exe" } | Select-Object Name, Length | Format-Table -AutoSize
