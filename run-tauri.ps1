$MsysPath = "C:\Users\goe\msys64\mingw64\bin"
$NodePath = "C:\Users\goe\nodejs"
$LogFile = "C:\Users\goe\Build\GunnarsNotebook\tauri-run.log"

$env:PATH = "$MsysPath;$NodePath;" + $env:PATH
$env:LIBRARY_PATH = "$MsysPath\..\lib"
$env:CPATH = "$MsysPath\..\include"
$env:CARGO_BUILD_TARGET = "x86_64-pc-windows-gnu"
$env:RUSTFLAGS = "-C linker=$MsysPath\gcc.exe"

# Kill stale ports
foreach ($p in @(1420, 5173)) {
    $conn = Get-NetTCPConnection -LocalPort $p -ErrorAction SilentlyContinue
    if ($conn) {
        $pid2 = ($conn | Select-Object -First 1).OwningProcess
        Stop-Process -Id $pid2 -Force -ErrorAction SilentlyContinue
        Write-Host "Killed PID $pid2 on port $p"
    }
}

Set-Location "C:\Users\goe\Build\GunnarsNotebook"
"[$(Get-Date)] Starting tauri dev" | Out-File $LogFile -Encoding utf8

# Run and tee to log
npx tauri dev 2>&1 | Tee-Object -FilePath $LogFile -Append
