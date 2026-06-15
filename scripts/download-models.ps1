# Model Download Script for Verkis Project Management
# Downloads Phi-3.5-mini, Qwen2.5-14B, and Qwen2.5-7B GGUF models from Hugging Face

param(
    [string]$OutputDir = "./models"
)

$ProgressPreference = 'SilentlyContinue'

# Create output directory
New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null

# Model URLs from Hugging Face
$models = @(
    @{
        Name = "Phi-3.5-mini-instruct"
        Url = "https://huggingface.co/bartowski/Phi-3.5-mini-instruct-GGUF/resolve/main/Phi-3.5-mini-instruct-Q4_K_M.gguf"
        OutputFile = "$OutputDir/Phi-3.5-mini-instruct-Q4_K_M.gguf"
        Size = "~2.5 GB"
    },
    @{
        Name = "Qwen2.5-14B-Instruct"
        Url = "https://huggingface.co/bartowski/Qwen2.5-14B-Instruct-GGUF/resolve/main/Qwen2.5-14B-Instruct-Q3_K_M.gguf"
        OutputFile = "$OutputDir/Qwen2.5-14B-Instruct-Q3_K_M.gguf"
        Size = "~9.0 GB"
    },
    @{
        Name = "Qwen2.5-7B-Instruct"
        Url = "https://huggingface.co/bartowski/Qwen2.5-7B-Instruct-GGUF/resolve/main/Qwen2.5-7B-Instruct-Q5_K_M.gguf"
        OutputFile = "$OutputDir/Qwen2.5-7B-Instruct-Q5_K_M.gguf"
        Size = "~5.0 GB"
    }
)

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "Verkis AI Model Downloader" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "This script will download approximately 16.5 GB of AI models."
Write-Host "Output directory: $OutputDir"
Write-Host ""

$confirmation = Read-Host "Do you want to proceed? (y/n)"
if ($confirmation -ne 'y') {
    Write-Host "Download cancelled." -ForegroundColor Yellow
    exit 0
}

foreach ($model in $models) {
    Write-Host ""
    Write-Host "Downloading $($model.Name)..." -ForegroundColor Green
    Write-Host "  Size: $($model.Size)"
    Write-Host "  URL: $($model.Url)"
    Write-Host "  Output: $($model.OutputFile)"
    Write-Host ""
    
    try {
        # Check if file already exists
        if (Test-Path $model.OutputFile) {
            $fileSize = (Get-Item $model.OutputFile).Length / 1GB
            Write-Host "  File already exists ($([math]::Round($fileSize, 2)) GB). Skipping download." -ForegroundColor Yellow
            continue
        }
        
        # Download with progress
        Invoke-WebRequest -Uri $model.Url -OutFile $model.OutputFile -UseBasicParsing -MaximumRedirection 5
        
        $downloadedSize = (Get-Item $model.OutputFile).Length / 1GB
        Write-Host "  Downloaded successfully! ($([math]::Round($downloadedSize, 2)) GB)" -ForegroundColor Green
    }
    catch {
        Write-Host "  ERROR: Failed to download $($model.Name)" -ForegroundColor Red
        Write-Host "  $_" -ForegroundColor Red
        
        # Clean up partial download
        if (Test-Path $model.OutputFile) {
            Remove-Item $model.OutputFile -Force
        }
    }
}

Write-Host ""
Write-Host "========================================" -ForegroundColor Cyan
Write-Host "Download Summary" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan

# Check what we have
$downloadedModels = Get-ChildItem $OutputDir -Filter "*.gguf" | ForEach-Object {
    $sizeGB = $_.Length / 1GB
    [PSCustomObject]@{
        Name = $_.Name
        SizeGB = [math]::Round($sizeGB, 2)
    }
}

if ($downloadedModels.Count -eq 0) {
    Write-Host "No models downloaded. Please check your internet connection and try again." -ForegroundColor Red
    Write-Host ""
    Write-Host "Alternative: Download manually from:" -ForegroundColor Yellow
    Write-Host "  1. https://huggingface.co/bartowski/Phi-3.5-mini-instruct-GGUF" -ForegroundColor Yellow
    Write-Host "  2. https://huggingface.co/bartowski/Qwen2.5-14B-Instruct-GGUF" -ForegroundColor Yellow
    Write-Host "  3. https://huggingface.co/bartowski/Qwen2.5-7B-Instruct-GGUF" -ForegroundColor Yellow
    exit 1
}

$totalSize = ($downloadedModels | Measure-Object -Property SizeGB -Sum).Sum
Write-Host "Downloaded $($downloadedModels.Count) model(s):" -ForegroundColor Green
foreach ($model in $downloadedModels) {
    Write-Host "  - $($model.Name): $($model.SizeGB) GB" -ForegroundColor Green
}
Write-Host ""
Write-Host "Total size: $totalSize GB" -ForegroundColor Green
Write-Host ""
Write-Host "Models are ready for use with Verkis Project Management!" -ForegroundColor Green
