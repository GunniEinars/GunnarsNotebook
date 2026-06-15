$oldUninstall = "C:\Users\goe\AppData\Local\Gunnars Notebook\uninstall.exe"
if (Test-Path $oldUninstall) {
    Start-Process -FilePath $oldUninstall -ArgumentList "/S" -Wait
    Write-Host "Old version uninstalled"
} else {
    Write-Host "No old uninstall.exe found, skipping uninstall"
}

Start-Sleep -Seconds 3

$installer = "C:\Users\goe\Build\GunnarsNotebook\src-tauri\target\x86_64-pc-windows-gnu\release\bundle\nsis\Gunnars Notebook_1.0.1_x64-setup.exe"
Start-Process -FilePath $installer -ArgumentList "/S" -Wait
Write-Host "New version installed"

Write-Host "`n--- Installed files ---"
Get-ChildItem -Path "C:\Users\goe\AppData\Local\Gunnars Notebook" -File | Select-Object Name, Length | Format-Table -AutoSize
