Start-Sleep -Seconds 15

Write-Host "=== PROCESS CHECK ==="
$gnb = Get-Process -Name "gunnars-notebook" -ErrorAction SilentlyContinue
if ($gnb) {
    $gnb | Format-Table Id, StartTime, Path -AutoSize
} else {
    Write-Host "gunnars-notebook process NOT running"
}

$llama = Get-Process -Name "llama-server" -ErrorAction SilentlyContinue
if ($llama) {
    $llama | Format-Table Id, StartTime, Path -AutoSize
} else {
    Write-Host "llama-server process NOT running"
}

Write-Host ""
Write-Host "=== API SERVER HEALTH (port 9001) ==="
try {
    $response = Invoke-WebRequest -Uri "http://127.0.0.1:9001/health" -UseBasicParsing -TimeoutSec 5
    Write-Host "Status: $($response.StatusCode)"
    Write-Host "Content: $($response.Content)"
} catch {
    Write-Host "API Server not responding: $_"
}

Write-Host ""
Write-Host "=== LLAMA-SERVER HEALTH (port 8080) ==="
try {
    $response = Invoke-WebRequest -Uri "http://127.0.0.1:8080/health" -UseBasicParsing -TimeoutSec 5
    Write-Host "Status: $($response.StatusCode)"
    Write-Host "Content: $($response.Content)"
} catch {
    Write-Host "llama-server not responding: $_"
}

Write-Host ""
Write-Host "=== OLLAMA HEALTH (port 11434) ==="
try {
    $response = Invoke-WebRequest -Uri "http://127.0.0.1:11434/api/tags" -UseBasicParsing -TimeoutSec 5
    Write-Host "Status: $($response.StatusCode)"
    $json = $response.Content | ConvertFrom-Json
    Write-Host "Models available: $($json.models.Count)"
    foreach ($m in $json.models) {
        Write-Host "  - $($m.name) ($($m.size / 1GB -as [int]) GB)"
    }
} catch {
    Write-Host "Ollama not responding: $_"
}
