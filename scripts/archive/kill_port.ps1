
$port = 5174
Write-Host "Checking for processes on port $port..."
try {
    $processes = Get-NetTCPConnection -LocalPort $port -ErrorAction Stop | Select-Object -ExpandProperty OwningProcess -Unique
    foreach ($pid in $processes) {
        Write-Host "Found process with PID: $pid"
        try {
            Stop-Process -Id $pid -Force -ErrorAction Stop
            Write-Host "Process $pid terminated."
        } catch {
            Write-Host "Failed to terminate process $pid: $_"
        }
    }
} catch {
    Write-Host "No process found on port $port."
}
