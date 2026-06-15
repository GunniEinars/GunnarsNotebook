# Step 1: Check release binary
$releaseBin = "C:\Users\goe\Build\GunnarsNotebook\src-tauri\target\x86_64-pc-windows-gnu\release\gunnars-notebook.exe"
if (Test-Path $releaseBin) {
    $item = Get-Item $releaseBin
    Write-Output "Release binary: $([math]::Round($item.Length / 1MB, 1)) MB"
} else {
    Write-Output "Release binary NOT found"
}

# Step 2: Kill any existing processes
Get-Process -Name "gunnars-notebook" -ErrorAction SilentlyContinue | Stop-Process -Force
Get-Process -Name "llama-server" -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 3

# Step 3: Start the release binary
$proc = Start-Process -FilePath $releaseBin -PassThru
Write-Output "Release app started PID=$($proc.Id)"
Write-Output "Waiting 70 seconds for model loading..."
Start-Sleep -Seconds 70

# Step 4: Check llama-server
$llamaProc = Get-Process -Name "llama-server" -ErrorAction SilentlyContinue
if ($llamaProc) { Write-Output "llama-server RUNNING (PID=$($llamaProc.Id))" } else { Write-Output "llama-server NOT RUNNING" }

# Step 5: Check llama-server health
try { $h = Invoke-RestMethod -Uri "http://127.0.0.1:8080/health" -TimeoutSec 5; Write-Output "llama-server health=$($h.status)" } catch { Write-Output "llama-server NOT REACHABLE" }

# Step 6: Check API server
try { $ah = Invoke-RestMethod -Uri "http://127.0.0.1:9001/health" -TimeoutSec 5; Write-Output "API server health=$($ah.status)" } catch { Write-Output "API server NOT REACHABLE" }

# Step 7: Test chat through API server
$body = '{"model":"qwen3:4b","messages":[{"role":"system","content":"Be brief.\n/no_think"},{"role":"user","content":"What is 5+3?"}],"max_tokens":20,"temperature":0.7}'
try {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $r = Invoke-RestMethod -Uri "http://127.0.0.1:9001/v1/chat/completions" -Method POST -ContentType "application/json" -Body $body -TimeoutSec 120
    $sw.Stop()
    Write-Output "RELEASE CHAT ($([math]::Round($sw.Elapsed.TotalMilliseconds))ms): $($r.choices[0].message.content)"
} catch { Write-Output "RELEASE CHAT FAILED: $_" }

# Step 8: Check Ollama still works
try { Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 5 | Out-Null; Write-Output "Ollama: RUNNING" } catch { Write-Output "Ollama: NOT RUNNING" }

# Cleanup
Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 3
Get-Process -Name "llama-server" -ErrorAction SilentlyContinue | Stop-Process -Force
