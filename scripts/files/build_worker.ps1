# Build the ONE ATLAS professional file worker for Windows.
#
# This is a release build input: the resulting folder is copied by Tauri into
# the installer as a resource, and the app resolves it before any Python
# fallback. Keep this file pure ASCII (PowerShell 5.1 reads BOM-less scripts as
# ANSI; a UTF-8 dash inside a quoted string breaks parsing).
#
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts/files/build_worker.ps1
param(
    [string]$Python = $env:GUNNARS_FILE_PYTHON,
    [switch]$Force
)

$ErrorActionPreference = 'Stop'
$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Spec = Join-Path $PSScriptRoot 'file_tools.spec'
$Dist = Join-Path $Repo 'src-tauri\resources'
$Work = Join-Path $Repo 'src-tauri\target\pyinstaller-file-tools'
$Target = Join-Path $Dist 'file-tools'
$Exe = Join-Path $Target 'file-tools.exe'

if (-not $Python -or $Python.Trim() -eq '') {
    $Candidates = @(
        (Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps\python.exe'),
        'python',
        'python3'
    )
    foreach ($Candidate in $Candidates) {
        if ($Candidate -eq 'python' -or $Candidate -eq 'python3') {
            $Python = $Candidate
            break
        }
        if (Test-Path -LiteralPath $Candidate) {
            $Python = $Candidate
            break
        }
    }
}

Write-Host "[file-worker] Python: $Python"

$Check = & $Python -c "import PyInstaller, fitz, PIL, docx, openpyxl, pptx, win32com; print('ok')" 2>&1
if ($LASTEXITCODE -ne 0) {
    Write-Host "[file-worker] FAIL - required Python packages are missing." -ForegroundColor Red
    Write-Host $Check
    Write-Host "Install with: python -m pip install pyinstaller pymupdf pillow python-docx openpyxl python-pptx pywin32"
    exit 1
}

$NeedBuild = $Force.IsPresent
if (-not $NeedBuild) {
    if (-not (Test-Path -LiteralPath $Exe)) {
        $NeedBuild = $true
    } else {
        $ScriptTime = (Get-Item -LiteralPath (Join-Path $PSScriptRoot 'file_tools.py')).LastWriteTimeUtc
        $ExeTime = (Get-Item -LiteralPath $Exe).LastWriteTimeUtc
        if ($ScriptTime -gt $ExeTime) { $NeedBuild = $true }
    }
}

if (-not $NeedBuild) {
    Write-Host "[file-worker] Up to date: $Exe"
    exit 0
}

if (Test-Path -LiteralPath $Target) {
    Remove-Item -LiteralPath $Target -Recurse -Force
}
if (Test-Path -LiteralPath $Work) {
    Remove-Item -LiteralPath $Work -Recurse -Force
}

Write-Host "[file-worker] Building (PyInstaller onedir)..."
& $Python -m PyInstaller --noconfirm --clean --distpath $Dist --workpath $Work $Spec
if ($LASTEXITCODE -ne 0) {
    Write-Host "[file-worker] FAIL - PyInstaller exited $LASTEXITCODE" -ForegroundColor Red
    exit 1
}

if (-not (Test-Path -LiteralPath $Exe)) {
    Write-Host "[file-worker] FAIL - expected executable not produced: $Exe" -ForegroundColor Red
    exit 1
}

$Size = (Get-Item -LiteralPath $Exe).Length
Write-Host "[file-worker] OK - $Exe ($Size bytes)"
exit 0
