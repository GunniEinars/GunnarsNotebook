# Ollama Model Setup Script for GunnarsNotebook
# Run this script to pull the recommended models for CPU-optimized performance

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "GunnarsNotebook - Ollama Model Setup" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan
Write-Host ""

# Check if Ollama is running
Write-Host "Checking if Ollama is running..." -ForegroundColor Yellow
$ollamaCheck = ollama list 2>&1
if ($LASTEXITCODE -ne 0) {
    Write-Host "ERROR: Ollama is not running!" -ForegroundColor Red
    Write-Host "Please start Ollama first: ollama serve" -ForegroundColor Yellow
    exit 1
}

Write-Host "Ollama is running!" -ForegroundColor Green
Write-Host ""
Write-Host "Current models:" -ForegroundColor Cyan
ollama list
Write-Host ""

# Models to PULL (new)
$pullModels = @(
    @{ Name = "qwen2.5:7b-instruct"; Description = "Main assistant - chat, reasoning, summarization" },
    @{ Name = "qwen2.5:1.5b"; Description = "Fast tool router - instant intent classification" },
    @{ Name = "nomic-embed-text"; Description = "Semantic embeddings for search" },
    @{ Name = "deepseek-ocr:latest"; Description = "OCR text extraction from images" }
)

# Models to REMOVE (old/disABLED)
$removeModels = @(
    "llama3.2:3b",
    "llava:latest"
)

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "STEP 1: Pulling new models" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan

foreach ($model in $pullModels) {
    Write-Host ""
    Write-Host "Pulling $($model.Name)..." -ForegroundColor Yellow
    Write-Host "  Purpose: $($model.Description)"
    
    ollama pull $model.Name
    
    if ($LASTEXITCODE -eq 0) {
        Write-Host "  SUCCESS: $($model.Name) pulled!" -ForegroundColor Green
    } else {
        Write-Host "  WARNING: Failed to pull $($model.Name)" -ForegroundColor Red
    }
}

Write-Host ""
Write-Host "========================================" -ForegroundColor Cyan
Write-Host "STEP 2: Removing old models (optional)" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan

foreach ($model in $removeModels) {
    $exists = ollama list | Select-String -Pattern $model
    if ($exists) {
        Write-Host ""
        Write-Host "Removing $model..." -ForegroundColor Yellow
        ollama rm $model
        if ($LASTEXITCODE -eq 0) {
            Write-Host "  SUCCESS: $model removed!" -ForegroundColor Green
        }
    } else {
        Write-Host "  SKIP: $model not found" -ForegroundColor Gray
    }
}

Write-Host ""
Write-Host "========================================" -ForegroundColor Cyan
Write-Host "FINAL: Model list" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan
ollama list

Write-Host ""
Write-Host "Setup complete!" -ForegroundColor Green
Write-Host ""
Write-Host "Recommended models for GunnarsNotebook:" -ForegroundColor Cyan
Write-Host "  - qwen2.5:7b-instruct  (Main chat assistant)" -ForegroundColor White
Write-Host "  - qwen2.5:1.5b (Fast tool router)" -ForegroundColor White
Write-Host "  - nomic-embed-text    (Semantic search)" -ForegroundColor White
Write-Host "  - deepseek-ocr:latest (OCR text extraction)" -ForegroundColor White
Write-Host ""
