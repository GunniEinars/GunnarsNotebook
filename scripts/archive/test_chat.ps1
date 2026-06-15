Write-Host "=== CHAT COMPLETION TEST (via app API on port 9001) ==="
$body = @{
    messages = @(
        @{
            role = "user"
            content = "What is 2+2? Answer with just the number."
        }
    )
    max_tokens = 50
} | ConvertTo-Json -Depth 5

try {
    $response = Invoke-WebRequest -Uri "http://127.0.0.1:9001/v1/chat/completions" -Method POST -Body $body -ContentType "application/json" -UseBasicParsing -TimeoutSec 120
    $result = $response.Content | ConvertFrom-Json
    Write-Host "Chat response: $($result.choices[0].message.content)"
    Write-Host "Model: $($result.model)"
    Write-Host "Usage: prompt_tokens=$($result.usage.prompt_tokens), completion_tokens=$($result.usage.completion_tokens)"
} catch {
    Write-Host "Chat failed: $_"
}

Write-Host ""
Write-Host "=== EMBEDDINGS TEST (via Ollama on port 11434) ==="
$embedBody = @{
    model = "nomic-embed-text:latest"
    input = @("test embedding query")
} | ConvertTo-Json -Depth 5

try {
    $response = Invoke-WebRequest -Uri "http://127.0.0.1:11434/api/embed" -Method POST -Body $embedBody -ContentType "application/json" -UseBasicParsing -TimeoutSec 30
    $result = $response.Content | ConvertFrom-Json
    Write-Host "Embeddings: model=$($result.model)"
    Write-Host "Embedding dimensions: $($result.embeddings[0].Count)"
    Write-Host "First 5 values: $($result.embeddings[0][0..4] -join ', ')"
} catch {
    Write-Host "Embeddings failed: $_"
}
