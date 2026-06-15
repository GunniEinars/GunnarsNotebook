# Rebuild with dlltool fix - try using Windows native toolchain
$env:PATH = "C:\Users\goe\msys64\mingw64\bin;C:\Users\goe\msys64\usr\bin;C:\Windows\System32;C:\Windows;C:\Users\goe\nodejs;$env:PATH"

# Check dlltool
Write-Host "Checking for dlltool..."
$dlltool = Get-Command dlltool -ErrorAction SilentlyContinue
if ($dlltool) {
    Write-Host "Found: $($dlltool.Source)"
} else {
    Write-Host "NOT FOUND - need to add to PATH"
    # Check in MSYS2
    $searchPaths = @(
        "C:\Users\goe\msys64\mingw64\bin",
        "C:\Users\goe\msys64\usr\bin"
    )
    foreach ($p in $searchPaths) {
        $dlltoolPath = Get-ChildItem -Path $p -Filter "dlltool*" -ErrorAction SilentlyContinue
        if ($dlltoolPath) {
            Write-Host "Found in $p : $($dlltoolPath.Name)"
        }
    }
}

# Try manual cargo build
Set-Location "C:\Users\goe\Build\GunnarsNotebook\src-tauri"
Write-Host "`nRunning cargo build..."
cargo build --release --target x86_64-pc-windows-gnu 2>&1 | Select-Object -Last 100