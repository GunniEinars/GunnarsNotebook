# Gunnars Notebook - Environment Diagnostic Script
# Verifies build tools, paths, and AI models for admin-restrained environments

Write-Host "--- Gunnars Notebook Environment Diagnostic ---" -ForegroundColor Cyan

$Success = $true

# 1. Check Project Path for special characters (Tauri/windres limitation)
$CurrentPath = Get-Location
if ($CurrentPath -like "*&*") {
    Write-Host "[FAIL] Project path contains an ampersand (&). This will break the Windows resource compiler." -ForegroundColor Red
    Write-Host "       Please move the project to a path like C:\Projects\GunnarsNotebook" -ForegroundColor Gray
    $Success = $false
} else {
    Write-Host "[OK] Project path is safe for Windows builds." -ForegroundColor Green
}

# 2. Check Node.js path (as specified in PROJECT_RULES.md)
$NodePath = "C:\Users\goe\nodejs"
if (Test-Path $NodePath) {
    Write-Host "[OK] Node.js found at $NodePath" -ForegroundColor Green
} else {
    Write-Host "[WARN] Node.js not found at $NodePath. Ensure it is in your PATH." -ForegroundColor Yellow
}

# 3. Check MSYS2 / MinGW64 (Critical for x86_64-pc-windows-gnu target)
$MsysPath = "C:\Users\goe\msys64\mingw64\bin"
if (Test-Path $MsysPath) {
    Write-Host "[OK] MSYS2 MingW64 found at $MsysPath" -ForegroundColor Green
    if ($env:PATH -notlike "*$MsysPath*") {
        Write-Host "[WARN] $MsysPath is NOT in your PATH. Rust builds may fail to find the GCC linker." -ForegroundColor Yellow
    }
} else {
    Write-Host "[FAIL] MSYS2 MingW64 not found at $MsysPath. Required for GNU toolchain builds." -ForegroundColor Red
    $Success = $false
}

# 4. Check Ollama Models
Write-Host "Checking Ollama models..." -ForegroundColor Cyan
try {
    $Models = ollama list
    $RequiredModels = @("qwen2.5:1.5b", "qwen3:4b", "qwen3-vl:4b", "qwen2.5:7b-instruct", "nomic-embed-text")
    
    foreach ($Model in $RequiredModels) {
        if ($Models -match $Model) {
            Write-Host "[OK] Model found: $Model" -ForegroundColor Green
        } else {
            Write-Host "[MISSING] Model not found: $Model (Run: ollama pull $Model)" -ForegroundColor Red
            $Success = $false
        }
    }
} catch {
    Write-Host "[FAIL] Could not communicate with Ollama. Is it running?" -ForegroundColor Red
    $Success = $false
}

Write-Host "`n--- Diagnostic Summary ---" -ForegroundColor Cyan
if ($Success) {
    Write-Host "System is ready for launch!" -ForegroundColor Green -BackgroundColor Black
} else {
    Write-Host "System has critical issues. Please fix the [FAIL] items above before building." -ForegroundColor Red
}

Write-Host "`nPress any key to exit..."
$null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
