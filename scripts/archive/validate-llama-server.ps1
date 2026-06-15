Write-Output "=== STEP 1: Verify files exist ==="
Test-Path "C:\Users\goe\llama.cpp\llama-server.exe"
Test-Path "C:\Users\goe\Llama.cpp\models\Qwen3-4B-Q4_K_M.gguf"

Write-Output "=== STEP 2: Kill any existing llama-server ==="
Get-Process -Name "llama-server" -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2

Write-Output "=== STEP 3: Start llama-server ==="
$proc = Start-Process -FilePath "C:\Users\goe\llama.cpp\llama-server.exe" -ArgumentList "--model","C:\Users\goe\Llama.cpp\models\Qwen3-4B-Q4_K_M.gguf","--ctx-size","16384","--parallel","1","--host","127.0.0.1","--port","8080","--chat-template","chatml","--threads","8","--batch-size","512","--ubatch-size","256","--slots","--metrics" -PassThru -NoNewWindow -RedirectStandardOutput "C:\Users\goe\llama-server-stdout.log" -RedirectStandardError "C:\Users\goe\llama-server-stderr.log"
Write-Output "llama-server PID: $($proc.Id)"

Write-Output "=== STEP 4: Wait for server health ==="
$maxWait = 60
$waited = 0
$healthy = $false
while ($waited -lt $maxWait) {
    Start-Sleep -Seconds 3
    $waited += 3
    try {
        $response = Invoke-WebRequest -Uri "http://127.0.0.1:8080/health" -TimeoutSec 5 -ErrorAction Stop
        $content = $response.Content
        Write-Output "Health check after ${waited}s: $content"
        if ($content -match '"ok"') {
            $healthy = $true
            break
        }
    } catch {
        Write-Output "Health check after ${waited}s: not ready yet"
    }
}
if (-not $healthy) {
    Write-Output "FAILED: llama-server did not become healthy within ${maxWait}s"
    Get-Content "C:\Users\goe\llama-server-stderr.log" -ErrorAction SilentlyContinue | Select-Object -Last 30
} else {
    Write-Output "SUCCESS: llama-server is healthy after ${waited}s"
}

if ($healthy) {
    Write-Output "=== STEP 5: Chat completion request ==="
    $body = @{
        model = "qwen3:4b"
        messages = @(
            @{ role = "system"; content = "You are a helpful assistant. /no_think" }
            @{ role = "user"; content = "Say hello in one sentence." }
        )
        max_tokens = 50
        temperature = 0.7
        stream = $false
    } | ConvertTo-Json -Depth 5

    $chatStart = Get-Date
    $chatResponse = Invoke-WebRequest -Uri "http://127.0.0.1:8080/v1/chat/completions" -Method POST -ContentType "application/json" -Body $body -TimeoutSec 120
    $chatEnd = Get-Date
    $chatDuration = ($chatEnd - $chatStart).TotalSeconds

    Write-Output "Chat completion response (took ${chatDuration}s):"
    $chatResponse.Content | ConvertFrom-Json | ConvertTo-Json -Depth 5

    Write-Output "=== STEP 6: Streaming request ==="
    $streamBody = @{
        model = "qwen3:4b"
        messages = @(
            @{ role = "system"; content = "You are a helpful assistant. /no_think" }
            @{ role = "user"; content = "Count from 1 to 5." }
        )
        max_tokens = 100
        temperature = 0.7
        stream = $true
    } | ConvertTo-Json -Depth 5

    $streamStart = Get-Date
    try {
        $streamResponse = Invoke-WebRequest -Uri "http://127.0.0.1:8080/v1/chat/completions" -Method POST -ContentType "application/json" -Body $streamBody -TimeoutSec 120
        $streamEnd = Get-Date
        $streamDuration = ($streamEnd - $streamStart).TotalSeconds
        Write-Output "Streaming response (took ${streamDuration}s):"
        $streamResponse.Content.Substring(0, [Math]::Min(500, $streamResponse.Content.Length))
    } catch {
        Write-Output "Streaming test failed: $_"
    }
}

Write-Output "=== STEP 7: Server stderr log ==="
Get-Content "C:\Users\goe\llama-server-stderr.log" -ErrorAction SilentlyContinue | Select-Object -Last 15
