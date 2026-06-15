
# Add MinGW to PATH (located in user's msys64 folder)
$env:PATH = "C:\Users\goe\msys64\mingw64\bin;" + $env:PATH
Write-Host "Added MinGW to PATH: C:\Users\goe\msys64\mingw64\bin"

# Ensure we use the GNU toolchain as requested
$env:CARGO_BUILD_TARGET = "x86_64-pc-windows-gnu"
Write-Host "Set CARGO_BUILD_TARGET to x86_64-pc-windows-gnu"

# Kill any process on port 5174
$port = 5174
Write-Host "Checking for processes on port $port..."
try {
    $processes = Get-NetTCPConnection -LocalPort $port -ErrorAction Stop | Select-Object -ExpandProperty OwningProcess -Unique
    foreach ($pid_val in $processes) {
        Write-Host "Found process with PID: $pid_val"
        try {
            Stop-Process -Id $pid_val -Force -ErrorAction Stop
            Write-Host "Process $pid_val terminated."
        } catch {
            Write-Host "Failed to terminate process $pid_val. Trying taskkill..."
            taskkill /F /PID $pid_val
        }
    }
} catch {
    Write-Host "No process found on port $port."
}

# Start the Tauri dev server
npm run dev:tauri
