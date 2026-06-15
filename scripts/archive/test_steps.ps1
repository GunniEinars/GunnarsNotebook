Write-Output "=== STEP 1: Build for GNU target ==="
Set-Location "C:\Users\goe\Build\GunnarsNotebook\src-tauri"
$env:PATH = "C:\Users\goe\msys64\mingw64\bin;" + $env:PATH
cargo build --target x86_64-pc-windows-gnu 2>&1 | Select-Object -Last 10

Write-Output ""
Write-Output "=== STEP 2: Verify binary path ==="
$binPath = "C:\Users\goe\Build\GunnarsNotebook\src-tauri\target\x86_64-pc-windows-gnu\debug\gunnars-notebook.exe"
Write-Output "Binary exists: $(Test-Path $binPath)"
$binItem = Get-Item $binPath -ErrorAction SilentlyContinue
if ($binItem) {
    Write-Output "Binary size: $([math]::Round($binItem.Length / 1MB, 1)) MB"
    Write-Output "Binary modified: $($binItem.LastWriteTime)"
} else {
    Write-Output "Binary not found!"
}

Write-Output ""
Write-Output "=== STEP 3: Kill existing llama-server and old app ==="
Get-Process -Name "llama-server" -ErrorAction SilentlyContinue | Stop-Process -Force
Get-Process -Name "gunnars-notebook" -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2

Write-Output ""
Write-Output "=== STEP 4: Start the correct binary ==="
$proc = Start-Process -FilePath $binPath -PassThru
Write-Output "App started with PID: $($proc.Id)"
Write-Output "Waiting 30 seconds for app to initialize and start llama-server..."
Start-Sleep -Seconds 30

Write-Output ""
Write-Output "=== STEP 5: Check if llama-server was started ==="
$llamaProc = Get-Process -Name "llama-server" -ErrorAction SilentlyContinue
if ($llamaProc) {
    Write-Output "SUCCESS: llama-server IS running (PID: $($llamaProc.Id), started: $($llamaProc.StartTime))"
} else {
    Write-Output "FAILURE: llama-server is NOT running"
}

Write-Output ""
Write-Output "=== STEP 6: Check llama-server health ==="
try {
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:8080/health" -TimeoutSec 5
    Write-Output "llama-server health: $health"
} catch {
    Write-Output "llama-server not reachable: $_"
}

Write-Output ""
Write-Output "=== STEP 7: Test chat through the app's API server ==="
$body = '{"model":"qwen3:4b","messages":[{"role":"system","content":"You are helpful.\n/no_think"},{"role":"user","content":"Say hi in 5 words."}],"max_tokens":30,"temperature":0.7}'
try {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $resp = Invoke-RestMethod -Uri "http://127.0.0.1:9001/v1/chat/completions" -Method POST -ContentType "application/json" -Body $body -TimeoutSec 120
    $sw.Stop()
    Write-Output "SUCCESS: API server chat ($([math]::Round($sw.Elapsed.TotalMilliseconds))ms):"
    Write-Output "Content: $($resp.choices[0].message.content)"
} catch {
    Write-Output "FAILED: API server chat: $_"
}

Write-Output ""
Write-Output "=== STEP 8: Stop the app ==="
Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 3
$llamaStill = Get-Process -Name "llama-server" -ErrorAction SilentlyContinue
if ($llamaStill) {
    Write-Output "WARNING: llama-server still running after app exit (PID: $($llamaStill.Id))"
    Stop-Process -Id $llamaStill.Id -Force
} else {
    Write-Output "GOOD: llama-server was cleaned up on app exit"
}
