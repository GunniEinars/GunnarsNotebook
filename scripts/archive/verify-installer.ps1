$ErrorActionPreference = "Continue"

Write-Host "=== 1. NSIS Bundle Directory ==="
Get-ChildItem -Path "C:\Users\goe\Build\GunnarsNotebook\src-tauri\target\x86_64-pc-windows-gnu\release\bundle\nsis" -Recurse | Select-Object FullName, Length | Format-List

Write-Host "=== 2. All Bundle Files ==="
Get-ChildItem -Path "C:\Users\goe\Build\GunnarsNotebook\src-tauri\target\x86_64-pc-windows-gnu\release\bundle" -Recurse -File | Select-Object FullName, Length | Format-List

Write-Host "=== 3. Release DLLs and EXEs ==="
Get-ChildItem -Path "C:\Users\goe\Build\GunnarsNotebook\src-tauri\target\x86_64-pc-windows-gnu\release" -File | Where-Object { $_.Name -like "*.dll" -or $_.Name -like "*.exe" } | Select-Object Name, Length | Format-Table -AutoSize

Write-Host "=== 3b. Deps DLLs and EXEs ==="
Get-ChildItem -Path "C:\Users\goe\Build\GunnarsNotebook\src-tauri\target\x86_64-pc-windows-gnu\release\deps" -File | Where-Object { $_.Name -like "*.dll" -or $_.Name -like "*.exe" } | Select-Object Name, Length | Format-Table -AutoSize

Write-Host "=== 3c. NSIS build directory ==="
Get-ChildItem -Path "C:\Users\goe\Build\GunnarsNotebook\src-tauri\target\x86_64-pc-windows-gnu\release\nsis" -Recurse | Select-Object FullName, Length | Format-List

Write-Host "=== 4. Launching release binary ==="
$env:PATH = "C:\Users\goe\msys64\mingw64\bin;C:\Users\goe\nodejs;" + $env:PATH
$proc = Start-Process -FilePath "C:\Users\goe\Build\GunnarsNotebook\src-tauri\target\x86_64-pc-windows-gnu\release\gunnars-notebook.exe" -PassThru
Write-Host "Process ID: $($proc.Id)"

Write-Host "=== 5. Waiting 5 seconds, then checking process ==="
Start-Sleep -Seconds 5
$appProc = Get-Process -Name "gunnars-notebook" -ErrorAction SilentlyContinue
if ($appProc) {
    Write-Host "Process running: Id=$($appProc.Id), StartTime=$($appProc.StartTime)"
} else {
    Write-Host "Process NOT running - may have crashed"
}

Write-Host "=== 6. Checking llama-server ==="
$llamaProc = Get-Process -Name "llama-server" -ErrorAction SilentlyContinue
if ($llamaProc) {
    Write-Host "llama-server running: Id=$($llamaProc.Id), StartTime=$($llamaProc.StartTime)"
} else {
    Write-Host "llama-server NOT running"
}

Write-Host "=== 7. Testing API server health (10s wait) ==="
Start-Sleep -Seconds 10
try {
    $response = Invoke-WebRequest -Uri "http://127.0.0.1:9001/health" -UseBasicParsing -TimeoutSec 5
    Write-Host "API server health: $($response.Content)"
} catch {
    Write-Host "API server not responding: $_"
}

Write-Host "=== 8. Testing llama-server health ==="
try {
    $response = Invoke-WebRequest -Uri "http://127.0.0.1:8080/health" -UseBasicParsing -TimeoutSec 5
    Write-Host "llama-server health: $($response.Content)"
} catch {
    Write-Host "llama-server not responding: $_"
}

Write-Host "=== 9. Testing Ollama health ==="
try {
    $response = Invoke-WebRequest -Uri "http://127.0.0.1:11434/api/tags" -UseBasicParsing -TimeoutSec 5
    Write-Host "Ollama is running"
} catch {
    Write-Host "Ollama not responding: $_"
}

Write-Host "=== 10. Testing llama-server chat completion ==="
$body = @{
    model = "qwen3:4b"
    messages = @(
        @{
            role = "user"
            content = "Say hello in one word."
        }
    )
    max_tokens = 50
    temperature = 0.3
    stream = $false
} | ConvertTo-Json -Depth 5

try {
    $response = Invoke-WebRequest -Uri "http://127.0.0.1:8080/v1/chat/completions" -Method POST -Body $body -ContentType "application/json" -UseBasicParsing -TimeoutSec 120
    $result = $response.Content | ConvertFrom-Json
    Write-Host "Chat response: $($result.choices[0].message.content)"
} catch {
    Write-Host "Chat completion failed: $_"
}

Write-Host "=== 11. Testing API server chat endpoint ==="
$body2 = @{
    messages = @(
        @{
            role = "user"
            content = "Say hello in one word."
        }
    )
    max_tokens = 50
} | ConvertTo-Json -Depth 5

try {
    $response = Invoke-WebRequest -Uri "http://127.0.0.1:9001/v1/chat/completions" -Method POST -Body $body2 -ContentType "application/json" -UseBasicParsing -TimeoutSec 120
    $result = $response.Content | ConvertFrom-Json
    Write-Host "API chat response: $($result.choices[0].message.content)"
} catch {
    Write-Host "API chat completion failed: $_"
}

Write-Host "=== 12. Cleanup ==="
Get-Process -Name "gunnars-notebook" -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2
Get-Process -Name "llama-server" -ErrorAction SilentlyContinue | Stop-Process -Force
Write-Host "Cleanup complete"
