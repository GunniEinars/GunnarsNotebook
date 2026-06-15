$results = @()

# Step 1: Clean environment
Get-Process -Name "gunnars-notebook" -ErrorAction SilentlyContinue | Stop-Process -Force
Get-Process -Name "llama-server" -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 3
$results += "STEP 0: Clean environment - done"

# Step 2: Build fresh GNU binary
Set-Location C:\Users\goe\Build\GunnarsNotebook\src-tauri
$buildOutput = cargo build --target x86_64-pc-windows-gnu 2>&1 | Select-Object -Last 3
$results += "STEP 1: Build: $($buildOutput -join ' | ')"

# Step 3: Start the app
$binPath = "C:\Users\goe\Build\GunnarsNotebook\src-tauri\target\x86_64-pc-windows-gnu\debug\gunnars-notebook.exe"
$proc = Start-Process -FilePath $binPath -PassThru
$results += "STEP 2: App started PID=$($proc.Id)"

# Wait for llama-server model loading
$results += "STEP 3: Waiting 70s for model loading..."
Start-Sleep -Seconds 70

# Step 4: Check llama-server process
$llamaProc = Get-Process -Name "llama-server" -ErrorAction SilentlyContinue
if ($llamaProc) { $results += "STEP 4: llama-server RUNNING (PID=$($llamaProc.Id))" } else { $results += "STEP 4: llama-server NOT RUNNING - FAIL" }

# Step 5: Check llama-server health
try { $h = Invoke-RestMethod -Uri "http://127.0.0.1:8080/health" -TimeoutSec 5; $results += "STEP 5: llama-server health=$($h.status)" } catch { $results += "STEP 5: llama-server NOT REACHABLE - $_" }

# Step 6: Check API server
try { $ah = Invoke-RestMethod -Uri "http://127.0.0.1:9001/health" -TimeoutSec 5; $results += "STEP 6: API server health=$($ah.status)" } catch { $results += "STEP 6: API server NOT REACHABLE - $_" }

# Step 7: Check Ollama
try { Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 5 | Out-Null; $results += "STEP 7: Ollama RUNNING" } catch { $results += "STEP 7: Ollama NOT RUNNING" }

# Step 8: Test main text path via API server (llama.cpp)
$body1 = '{"model":"qwen3:4b","messages":[{"role":"system","content":"You are helpful.\n/no_think"},{"role":"user","content":"What is the capital of France?"}],"max_tokens":30,"temperature":0.7}'
try {
    $sw1 = [System.Diagnostics.Stopwatch]::StartNew()
    $r1 = Invoke-RestMethod -Uri "http://127.0.0.1:9001/v1/chat/completions" -Method POST -ContentType "application/json" -Body $body1 -TimeoutSec 120
    $sw1.Stop()
    $results += "STEP 8: MAIN TEXT ($([math]::Round($sw1.Elapsed.TotalMilliseconds))ms): $($r1.choices[0].message.content)"
} catch { $results += "STEP 8: MAIN TEXT FAILED - $_" }

# Step 9: Test notebook path via API server
$body2 = '{"model":"qwen3:4b","messages":[{"role":"system","content":"Summarize briefly.\n/no_think"},{"role":"user","content":"The meeting was productive and we agreed on next steps."}],"max_tokens":50,"temperature":0.7}'
try {
    $sw2 = [System.Diagnostics.Stopwatch]::StartNew()
    $r2 = Invoke-RestMethod -Uri "http://127.0.0.1:9001/v1/notebook/chat/completions" -Method POST -ContentType "application/json" -Body $body2 -TimeoutSec 120
    $sw2.Stop()
    $results += "STEP 9: NOTEBOOK ($([math]::Round($sw2.Elapsed.TotalMilliseconds))ms): $($r2.choices[0].message.content)"
} catch { $results += "STEP 9: NOTEBOOK FAILED - $_" }

# Step 10: Test direct llama-server (bypass API server)
$body3 = '{"model":"qwen3:4b","messages":[{"role":"system","content":"Be brief.\n/no_think"},{"role":"user","content":"2+2=?"}],"max_tokens":20,"temperature":0.7}'
try {
    $sw3 = [System.Diagnostics.Stopwatch]::StartNew()
    $r3 = Invoke-RestMethod -Uri "http://127.0.0.1:8080/v1/chat/completions" -Method POST -ContentType "application/json" -Body $body3 -TimeoutSec 120
    $sw3.Stop()
    $results += "STEP 10: DIRECT LLAMA ($([math]::Round($sw3.Elapsed.TotalMilliseconds))ms): $($r3.choices[0].message.content)"
} catch { $results += "STEP 10: DIRECT LLAMA FAILED - $_" }

# Step 11: Test streaming
$streamBody = '{"model":"qwen3:4b","messages":[{"role":"user","content":"Count 1 to 3."}],"max_tokens":20,"temperature":0.7,"stream":true}'
try {
    $sw4 = [System.Diagnostics.Stopwatch]::StartNew()
    $r4 = Invoke-WebRequest -Uri "http://127.0.0.1:8080/v1/chat/completions" -Method POST -ContentType "application/json" -Body $streamBody -TimeoutSec 60
    $sw4.Stop()
    $chunkCount = ($r4.Content -split "`n" | Where-Object { $_ -match "data: " }).Count
    $results += "STEP 11: STREAMING ($([math]::Round($sw4.Elapsed.TotalMilliseconds))ms): $chunkCount SSE chunks"
} catch { $results += "STEP 11: STREAMING FAILED - $_" }

# Step 12: Test embeddings via Ollama
$embBody = '{"model":"nomic-embed-text:latest","input":"semantic search test query"}'
try {
    $sw5 = [System.Diagnostics.Stopwatch]::StartNew()
    $r5 = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/embed" -Method POST -ContentType "application/json" -Body $embBody -TimeoutSec 30
    $sw5.Stop()
    $results += "STEP 12: EMBEDDINGS ($([math]::Round($sw5.Elapsed.TotalMilliseconds))ms): $($r5.embeddings[0].Count)-dim vector"
} catch { $results += "STEP 12: EMBEDDINGS FAILED - $_" }

# Step 13: Test slots endpoint
try {
    $slots = Invoke-RestMethod -Uri "http://127.0.0.1:8080/slots" -TimeoutSec 5
    $results += "STEP 13: SLOTS: $($slots.Count) slot(s), state=$($slots[0].state)"
} catch { $results += "STEP 13: SLOTS FAILED - $_" }

# Step 14: App log check (last 10 lines)
$devLog = "$env:APPDATA\com.gunnar.notebook-dev\logs\app.log"
$prodLog = "$env:APPDATA\com.gunnar.notebook\logs\app.log"
$logPath = if (Test-Path $devLog) { $devLog } elseif (Test-Path $prodLog) { $prodLog } else { $null }
if ($logPath) {
    $lastLines = Get-Content $logPath -Tail 10
    $results += "STEP 14: APP LOG (last 10 lines):"
    foreach ($line in $lastLines) { $results += "  $line" }
} else { $results += "STEP 14: No app log found" }

# Step 15: Shutdown test — stop app, check cleanup
Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 5
$llamaAfter = Get-Process -Name "llama-server" -ErrorAction SilentlyContinue
if ($llamaAfter) {
    $results += "STEP 15: WARNING - llama-server still running after exit (PID=$($llamaAfter.Id))"
    Stop-Process -Id $llamaAfter.Id -Force
} else {
    $results += "STEP 15: llama-server cleaned up on app exit"
}

# Return all results
$results | ForEach-Object { Write-Output $_ }
