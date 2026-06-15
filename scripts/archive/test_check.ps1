Write-Output "=== Process Check ==="
$procs = Get-Process | Where-Object { $_.ProcessName -match "llama|ollama|server" }
if ($procs) {
    foreach ($p in $procs) {
        Write-Output "PID: $($p.Id) Name: $($p.ProcessName) Path: $($p.Path)"
    }
} else {
    Write-Output "No llama/ollama/server processes found."
}

Write-Output "`n=== Port Check ==="
$connections = Get-NetTCPConnection -LocalPort 8080 -ErrorAction SilentlyContinue
if ($connections) {
    foreach ($c in $connections) {
        Write-Output "LocalPort: $($c.LocalPort) State: $($c.State) OwningProcess: $($c.OwningProcess)"
    }
} else {
    Write-Output "Port 8080 not in use."
}

Write-Output "`n=== Ollama Check ==="
try {
    $r = Invoke-WebRequest -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 5
    Write-Output "Ollama running on 11434"
    Write-Output $r.Content.Substring(0, [Math]::Min(300, $r.Content.Length))
} catch {
    Write-Output "Ollama not on 11434: $($_.Exception.InnerException.Message)"
}
