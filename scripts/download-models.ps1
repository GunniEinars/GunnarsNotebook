# Model Download Script for Verkis Project Management
# Downloads Phi-3.5-mini, Qwen2.5-14B, and Qwen2.5-7B GGUF models from Hugging Face
#
# LEGACY (pre-3.44 model names). The supported local main model today is
# Qwen3.5-4B-Q4_K_M.gguf from unsloth/Qwen3.5-4B-GGUF -- see MODELS_README.md
# section 1. Verify any downloaded model against the trusted hash with:
#   node scripts/verify-model.mjs

param(
    [string]$OutputDir = "./models",
    # Optional: the SHA256 you expect for the files. When given, a mismatch is a
    # hard failure and the file is removed. When omitted, the computed hash is
    # printed so it can be checked manually or pinned next time.
    [string]$ExpectedSha256 = ""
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

        # Model WEIGHTS are code as far as this app is concerned: llama.cpp loads
        # them straight into the process. There is no publisher checksum to pin
        # here, so the hash is COMPUTED and shown for the record, and a caller
        # who has a known-good hash can pass -ExpectedSha256 to make a mismatch
        # a hard failure. A silent 16 GB download with no verification at all is
        # the shape a swapped file would go unnoticed in.
        $hash = (Get-FileHash -Path $model.OutputFile -Algorithm SHA256).Hash
        Write-Host "  SHA256: $hash"
        if ($ExpectedSha256) {
            if ($hash -ne $ExpectedSha256.ToUpper()) {
                Write-Host "  ERROR: SHA256 does not match -ExpectedSha256. Removing the file." -ForegroundColor Red
                Remove-Item $model.OutputFile -Force
                throw "Checksum mismatch for $($model.Name)"
            }
            Write-Host "  Checksum verified against -ExpectedSha256." -ForegroundColor Green
        }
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
