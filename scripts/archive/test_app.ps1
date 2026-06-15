# Kill any existing processes
Get-Process -Name "gunnars-notebook" -ErrorAction SilentlyContinue | Stop-Process -Force
Get-Process -Name "llama-server" -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 3

# Start the app
$binPath = "C:\Users\goe\Build\GunnarsNotebook\src-tauri\target\x86_64-pc-windows-gnu\debug\gunnars-notebook.exe"
$proc = Start-Process -FilePath $binPath -PassThru
Write-Output "App started with PID: $($proc.Id)"
Write-Output "Waiting 45 seconds for app + llama-server startup..."
Start-Sleep -Seconds 45

# Check if llama-server was started
$llamaProc = Get-Process -Name "llama-server" -ErrorAction SilentlyContinue
if ($llamaProc) {
    Write-Output "SUCCESS: llama-server IS running (PID: $($llamaProc.Id))"
} else {
    Write-Output "FAILURE: llama-server is NOT running"
}

# Check llama-server health
try {
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:8080/health" -TimeoutSec 5
    Write-Output "llama-server health: $($health | ConvertTo-Json)"
} catch {
    Write-Output "llama-server not reachable: $_"
}

# Test app API server
try {
    $apiHealth = Invoke-RestMethod -Uri "http://127.0.0.1:9001/health" -TimeoutSec 5
    Write-Output "API server health: $($apiHealth | ConvertTo-Json -Depth 3)"
} catch {
    Write-Output "API server not reachable: $_"
}

# Test chat through the app
$body = '{"model":"qwen3:4b","messages":[{"role":"system","content":"You are helpful.\n/no_think"},{"role":"user","content":"Say hi in 5 words."}],"max_tokens":30,"temperature":0.7}'
try {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $resp = Invoke-RestMethod -Uri "http://127.0.0.1:9001/v1/chat/completions" -Method POST -ContentType "application/json" -Body $body -TimeoutSec 120
    $sw.Stop()
    Write-Output "CHAT SUCCESS ($([math]::Round($sw.Elapsed.TotalMilliseconds))ms): $($resp.choices[0].message.content)"
} catch {
    Write-Output "CHAT FAILED: $_"
}

# Cleanup
Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 3
$llamaStill = Get-Process -Name "llama-server" -ErrorAction SilentlyContinue
if ($llamaStill) {
    Write-Output "WARNING: llama-server still running after app exit (PID: $($llamaStill.Id))"
    Stop-Process -Id $llamaStill.Id -Force
} else {
    Write-Output "GOOD: llama-server cleaned up on app exit"
}
