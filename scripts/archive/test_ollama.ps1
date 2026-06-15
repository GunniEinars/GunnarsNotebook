# Kill orphaned llama-server from previous test
Get-Process -Name "llama-server" -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2

# Make sure Ollama is running
$ollamaRunning = Get-Process -Name "ollama" -ErrorAction SilentlyContinue
if (-not $ollamaRunning) {
    Write-Output "Starting Ollama..."
    Start-Process -FilePath "ollama" -ArgumentList "serve" -WindowStyle Hidden
    Start-Sleep -Seconds 5
}

# Verify Ollama is reachable
try {
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 5
    Write-Output "Ollama is healthy, $($health.models.Count) models available"
} catch {
    Write-Output "Ollama not reachable: $_"
}

# Kill any existing app process
Get-Process -Name "gunnars-notebook" -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2

# Build with current source (AI_BACKEND = "ollama")
Set-Location C:\Users\goe\Build\GunnarsNotebook\src-tauri
(Get-Item src\constants.rs).LastWriteTime = Get-Date
Write-Output "Building..."
cargo build --target x86_64-pc-windows-gnu 2>&1 | Select-Object -Last 5

# Start the app
$binPath = "C:\Users\goe\Build\GunnarsNotebook\src-tauri\target\x86_64-pc-windows-gnu\debug\gunnars-notebook.exe"
$proc = Start-Process -FilePath $binPath -PassThru
Write-Output "App started PID: $($proc.Id)"
Write-Output "Waiting 15 seconds..."
Start-Sleep -Seconds 15

# Verify llama-server is NOT running (should not start with ollama backend)
$llamaProc = Get-Process -Name "llama-server" -ErrorAction SilentlyContinue
if ($llamaProc) {
    Write-Output "ISSUE: llama-server is running (should not be with ollama backend)"
} else {
    Write-Output "GOOD: llama-server is NOT running (correct for ollama backend)"
}

# Test chat through API server (should route to Ollama)
$body = '{"model":"qwen3:4b-instruct-2507-q4_K_M","messages":[{"role":"system","content":"You are helpful."},{"role":"user","content":"Say hi briefly."}],"max_tokens":30,"temperature":0.7}'
try {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $resp = Invoke-RestMethod -Uri "http://127.0.0.1:9001/v1/chat/completions" -Method POST -ContentType "application/json" -Body $body -TimeoutSec 120
    $sw.Stop()
    Write-Output "ROLLBACK CHAT SUCCESS ($([math]::Round($sw.Elapsed.TotalMilliseconds))ms): $($resp.choices[0].message.content)"
} catch {
    Write-Output "ROLLBACK CHAT FAILED: $($_.Exception.Message)"
}

# Cleanup
Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
