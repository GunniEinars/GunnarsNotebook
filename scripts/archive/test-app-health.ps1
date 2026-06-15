Get-Process -Name "gunnars-notebook" -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2

$binPath = "C:\Users\goe\Build\GunnarsNotebook\src-tauri\target\x86_64-pc-windows-gnu\debug\gunnars-notebook.exe"
$proc = Start-Process -FilePath $binPath -PassThru
Write-Output "App started PID: $($proc.Id)"
Write-Output "Waiting 15 seconds..."
Start-Sleep -Seconds 15

try {
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:9001/health" -TimeoutSec 5
    Write-Output "API server healthy: $($health.status)"
} catch {
    Write-Output "API server not reachable: $_"
}

try {
    $ollama = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 5
    Write-Output "Ollama healthy: $($ollama.models.Count) models"
} catch {
    Write-Output "Ollama not reachable: $_"
}

Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
