Write-Output "=== STEP 1: Build for GNU target ==="
cd C:\Users\goe\Build\GunnarsNotebook\src-tauri
cargo build --target x86_64-pc-windows-gnu 2>&1 | Select-Object -Last 5

Write-Output ""
Write-Output "=== STEP 2: Kill existing processes ==="
Get-Process -Name "gunnars-notebook" -ErrorAction SilentlyContinue | Stop-Process -Force
Get-Process -Name "llama-server" -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 3
Write-Output "Processes killed, waited 3s"

Write-Output ""
Write-Output "=== STEP 3: Start the app ==="
$binPath = "C:\Users\goe\Build\GunnarsNotebook\src-tauri\target\x86_64-pc-windows-gnu\debug\gunnars-notebook.exe"
$proc = Start-Process -FilePath $binPath -PassThru
Write-Output "App started PID: $($proc.Id)"
Write-Output "Waiting 60 seconds for llama-server model loading..."
Start-Sleep -Seconds 60
Write-Output "Done waiting."

Write-Output ""
Write-Output "=== STEP 4: Check if llama-server is running ==="
$llamaProc = Get-Process -Name "llama-server" -ErrorAction SilentlyContinue
if ($llamaProc) { Write-Output "SUCCESS: llama-server IS running (PID: $($llamaProc.Id))" } else { Write-Output "FAILURE: llama-server NOT running" }

Write-Output ""
Write-Output "=== STEP 5: Check llama-server health ==="
try { $h = Invoke-RestMethod -Uri "http://127.0.0.1:8080/health" -TimeoutSec 5; Write-Output "llama-server health: $($h.status)" } catch { Write-Output "llama-server not reachable: $_" }

Write-Output ""
Write-Output "=== STEP 6: Test chat through API server ==="
$body = '{"model":"qwen3:4b","messages":[{"role":"system","content":"You are helpful.\n/no_think"},{"role":"user","content":"Say hi in 5 words."}],"max_tokens":30,"temperature":0.7}'
try {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $resp = Invoke-RestMethod -Uri "http://127.0.0.1:9001/v1/chat/completions" -Method POST -ContentType "application/json" -Body $body -TimeoutSec 120
    $sw.Stop()
    $ms = [math]::Round($sw.Elapsed.TotalMilliseconds)
    Write-Output "CHAT via API server (${ms}ms): $($resp.choices[0].message.content)"
} catch { Write-Output "CHAT FAILED: $($_.Exception.Message)" }

Write-Output ""
Write-Output "=== STEP 7: Test direct llama-server chat ==="
$body2 = '{"model":"qwen3:4b","messages":[{"role":"system","content":"You are helpful.\n/no_think"},{"role":"user","content":"What is 2+2?"}],"max_tokens":20,"temperature":0.7,"stream":false}'
try {
    $sw2 = [System.Diagnostics.Stopwatch]::StartNew()
    $resp2 = Invoke-RestMethod -Uri "http://127.0.0.1:8080/v1/chat/completions" -Method POST -ContentType "application/json" -Body $body2 -TimeoutSec 120
    $sw2.Stop()
    $ms2 = [math]::Round($sw2.Elapsed.TotalMilliseconds)
    Write-Output "CHAT direct llama-server (${ms2}ms): $($resp2.choices[0].message.content)"
} catch { Write-Output "DIRECT CHAT FAILED: $($_.Exception.Message)" }

Write-Output ""
Write-Output "=== STEP 8: Test streaming via curl ==="
curl.exe -s -N -X POST http://127.0.0.1:8080/v1/chat/completions -H "Content-Type: application/json" -d "{\"model\":\"qwen3:4b\",\"messages\":[{\"role\":\"user\",\"content\":\"Count 1 to 3.\"}],\"max_tokens\":20,\"stream\":true}" 2>&1 | Select-Object -First 8

Write-Output ""
Write-Output "=== STEP 9: Test Ollama availability ==="
try { $oh = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 5; Write-Output "Ollama healthy: $($oh.models.Count) models" } catch { Write-Output "Ollama not reachable: $_" }

Write-Output ""
Write-Output "=== STEP 10: Test embeddings through Ollama ==="
$embBody = '{"model":"nomic-embed-text:latest","input":"test embedding query"}'
try {
    $sw3 = [System.Diagnostics.Stopwatch]::StartNew()
    $embResp = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/embed" -Method POST -ContentType "application/json" -Body $embBody -TimeoutSec 30
    $sw3.Stop()
    $ms3 = [math]::Round($sw3.Elapsed.TotalMilliseconds)
    Write-Output "EMBEDDINGS (${ms3}ms): $($embResp.embeddings[0].Count)-dim vector"
} catch { Write-Output "EMBEDDINGS FAILED: $($_.Exception.Message)" }
