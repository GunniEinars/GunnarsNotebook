$results = @()
for ($i = 1; $i -le 3; $i++) {
    $body = '{"model":"qwen3:4b","messages":[{"role":"system","content":"You are a helpful assistant.\n/no_think"},{"role":"user","content":"Explain what a variable is in programming, in 2 sentences."}],"max_tokens":80,"temperature":0.7,"stream":false}'
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    try {
        $resp = Invoke-RestMethod -Uri "http://127.0.0.1:8080/v1/chat/completions" -Method POST -ContentType "application/json" -Body $body -TimeoutSec 120
        $sw.Stop()
        $elapsed = [math]::Round($sw.Elapsed.TotalMilliseconds, 0)
        $promptMs = [math]::Round($resp.timings.prompt_ms, 0)
        $predictedMs = [math]::Round($resp.timings.predicted_ms, 0)
        $promptPerSec = [math]::Round($resp.timings.prompt_per_second, 1)
        $predictedPerSec = [math]::Round($resp.timings.predicted_per_second, 1)
        $totalTokens = $resp.usage.total_tokens
        $completionTokens = $resp.usage.completion_tokens
        $result = "Run $($i): $($elapsed)ms total | prompt: $($promptMs)ms ($($promptPerSec) t/s) | predict: $($predictedMs)ms ($($predictedPerSec) t/s) | tokens: $($totalTokens) (completion: $($completionTokens))"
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
