# Search common install paths
$possiblePaths = @(
    "$env:LOCALAPPDATA\Gunnars Notebook",
    "$env:LOCALAPPDATA\Programs\Gunnars Notebook",
    "$env:APPDATA\Gunnars Notebook",
    "$env:ProgramFiles\Gunnars Notebook",
    "${env:ProgramFiles(x86)}\Gunnars Notebook"
)

Write-Host "=== Checking common install paths ==="
foreach ($p in $possiblePaths) {
    if (Test-Path $p) {
        Write-Host "FOUND: $p"
        Get-ChildItem $p -Recurse -File | Select-Object FullName, Length
    } else {
        Write-Host "NOT FOUND: $p"
    }
}

Write-Host ""
Write-Host "=== Broader search in LOCALAPPDATA ==="
Get-ChildItem -Path $env:LOCALAPPDATA -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -like "*Gunnar*" -or $_.Name -like "*notebook*" } | Select-Object FullName

Write-Host ""
Write-Host "=== Search in Program Files ==="
Get-ChildItem -Path "C:\Program Files","C:\Program Files (x86)" -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -like "*Gunnar*" -or $_.Name -like "*notebook*" } | Select-Object FullName

Write-Host ""
Write-Host "=== Check Start Menu shortcuts ==="
Get-ChildItem -Path "$env:APPDATA\Microsoft\Windows\Start Menu\Programs" -Recurse -ErrorAction SilentlyContinue | Where-Object { $_.Name -like "*Gunnar*" -or $_.Name -like "*notebook*" } | Select-Object FullName
Get-ChildItem -Path "$env:PROGRAMDATA\Microsoft\Windows\Start Menu\Programs" -Recurse -ErrorAction SilentlyContinue | Where-Object { $_.Name -like "*Gunnar*" -or $_.Name -like "*notebook*" } | Select-Object FullName

Write-Host ""
Write-Host "=== Check registry for uninstall entry ==="
Get-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*" -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like "*Gunnar*" } | Select-Object DisplayName, InstallLocation, UninstallString, DisplayVersion
Get-ItemProperty -Path "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*" -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like "*Gunnar*" } | Select-Object DisplayName, InstallLocation, UninstallString, DisplayVersion
