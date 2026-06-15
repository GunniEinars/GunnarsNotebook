$ports = @(1420, 5173, 5174, 5180, 5185, 5190, 6000, 9001)
foreach ($p in $ports) {
    $conn = Get-NetTCPConnection -LocalPort $p -ErrorAction SilentlyContinue
    if ($conn) {
        $pid = ($conn | Select-Object -First 1).OwningProcess
        Write-Host "Killing PID $pid on port $p"
        Stop-Process -Id $pid -Force -ErrorAction SilentlyContinue
    }
}
Write-Host "All stale ports cleared."
