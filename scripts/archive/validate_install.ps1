Write-Host "=== REGISTRY CHECK ==="
$regEntries = Get-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*" -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like "*Gunnar*" }
if ($regEntries) {
    $regEntries | Format-List DisplayName, InstallLocation, UninstallString, DisplayVersion, Publisher, InstallDate
} else {
    Write-Host "No HKCU entry found"
}

$regEntries2 = Get-ItemProperty -Path "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*" -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like "*Gunnar*" }
if ($regEntries2) {
    $regEntries2 | Format-List DisplayName, InstallLocation, UninstallString, DisplayVersion, Publisher, InstallDate
} else {
    Write-Host "No HKLM entry found"
}

Write-Host ""
Write-Host "=== START MENU SHORTCUT ==="
$lnk = "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Gunnars Notebook.lnk"
if (Test-Path $lnk) {
    Write-Host "Shortcut found: $lnk"
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($lnk)
    Write-Host "  Target: $($shortcut.TargetPath)"
    Write-Host "  WorkingDir: $($shortcut.WorkingDirectory)"
    Write-Host "  IconLocation: $($shortcut.IconLocation)"
} else {
    Write-Host "No Start Menu shortcut found"
}

Write-Host ""
Write-Host "=== INSTALLED FILES ==="
Get-ChildItem "C:\Users\goe\AppData\Local\Gunnars Notebook" -Recurse -File | Format-Table FullName, Length -AutoSize

Write-Host ""
Write-Host "=== APP DATA DIRECTORY ==="
$appData = "$env:LOCALAPPDATA\com.gunnar.notebook"
if (Test-Path $appData) {
    Get-ChildItem $appData -Recurse -File | Format-Table FullName, Length -AutoSize
} else {
    Write-Host "No app data directory at $appData"
}

Write-Host ""
Write-Host "=== FILE VERSION INFO ==="
$exe = "C:\Users\goe\AppData\Local\Gunnars Notebook\gunnars-notebook.exe"
if (Test-Path $exe) {
    $vi = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($exe)
    Write-Host "File Version: $($vi.FileVersion)"
    Write-Host "Product Version: $($vi.ProductVersion)"
    Write-Host "Product Name: $($vi.ProductName)"
    Write-Host "Company Name: $($vi.CompanyName)"
    Write-Host "Original Filename: $($vi.OriginalFilename)"
    Write-Host "File Description: $($vi.FileDescription)"
}
