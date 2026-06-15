Start-Process -FilePath "ollama" -ArgumentList "serve" -WindowStyle Hidden
Write-Output "Waiting for Ollama to start..."
Start-Sleep -Seconds 5

try {
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 5
    Write-Output "Ollama is running. Models:"
    $health.models | ForEach-Object { Write-Output "  - $($_.name)" }
} catch {
    Write-Output "Ollama not reachable yet, waiting more..."
    Start-Sleep -Seconds 10
    try {
        $health = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 5
        Write-Output "Ollama is running. Models:"
        $health.models | ForEach-Object { Write-Output "  - $($_.name)" }
    } catch {
        Write-Output "Ollama still not reachable: $_"
    }
}

Write-Output ""
Write-Output "--- Benchmark: qwen3:4b chat completion ---"
$results = @()
for ($i = 1; $i -le 3; $i++) {
    $body = '{"model":"qwen3:4b-instruct-2507-q4_K_M","messages":[{"role":"system","content":"You are a helpful assistant."},{"role":"user","content":"Explain what a variable is in programming, in 2 sentences."}],"stream":false,"options":{"num_predict":80,"temperature":0.7},"think":false}'
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    try {
        $resp = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/chat" -Method POST -ContentType "application/json" -Body $body -TimeoutSec 180
        $sw.Stop()
        $elapsed = [math]::Round($sw.Elapsed.TotalMilliseconds, 0)
        $content = $resp.message.content
        $contentLen = $content.Length
        $result = "Run ${i}: ${elapsed}ms total | response length: ${contentLen} chars"
        Write-Output $result
        $results += $elapsed
    } catch {
        $sw.Stop()
        Write-Output "Run $i FAILED after $($sw.Elapsed.TotalMilliseconds)ms: $_"
    }
}
if ($results.Count -gt 0) {
    $avg = [math]::Round(($results | Measure-Object -Average).Average, 0)
    Write-Output ""
    Write-Output "Average total latency: ${avg}ms across $($results.Count) runs"
}
