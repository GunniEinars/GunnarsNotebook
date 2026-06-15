$proc = Start-Process -FilePath "C:\Users\goe\AppData\Local\Gunnars Notebook\gunnars-notebook.exe" -PassThru
Write-Host "Started process ID: $($proc.Id)"
Write-Host "Waiting 20 seconds for startup..."
Start-Sleep -Seconds 20

Write-Host "`n--- Process check ---"
$app = Get-Process -Name "gunnars-notebook" -ErrorAction SilentlyContinue
if ($app) {
    $app | Select-Object Id, StartTime | Format-Table -AutoSize
} else {
    Write-Host "gunnars-notebook process NOT found"
}

$llama = Get-Process -Name "llama-server" -ErrorAction SilentlyContinue
if ($llama) {
    $llama | Select-Object Id, StartTime | Format-Table -AutoSize
} else {
    Write-Host "llama-server process NOT found (may not have started yet)"
}

Write-Host "`n--- Health checks ---"
try {
    $r = Invoke-WebRequest -Uri "http://127.0.0.1:9001/health" -UseBasicParsing -TimeoutSec 5
    Write-Host "API: $($r.Content)"
} catch {
    Write-Host "API: FAILED - $($_.Exception.Message)"
}

try {
    $r = Invoke-WebRequest -Uri "http://127.0.0.1:8080/health" -UseBasicParsing -TimeoutSec 5
    Write-Host "llama-server: $($r.Content)"
} catch {
    Write-Host "llama-server: FAILED - $($_.Exception.Message)"
}

Write-Host "`n--- Chat test ---"
$body = @{
    messages = @(@{ role = "user"; content = "Say 'test ok' and nothing else." })
    max_tokens = 50
} | ConvertTo-Json -Depth 5

try {
    $r = Invoke-WebRequest -Uri "http://127.0.0.1:9001/v1/chat/completions" -Method POST -Body $body -ContentType "application/json" -UseBasicParsing -TimeoutSec 120
    $result = $r.Content | ConvertFrom-Json
    Write-Host "Chat: $($result.choices[0].message.content)"
} catch {
    Write-Host "Chat: FAILED - $($_.Exception.Message)"
}
