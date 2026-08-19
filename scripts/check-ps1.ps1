# Syntax + encoding gate for this repo's PowerShell scripts.
#
# Why this exists: build.ps1 stopped parsing for several commits without anyone
# noticing. Windows PowerShell 5.1 reads a BOM-less .ps1 as ANSI, not UTF-8, so a
# UTF-8 em-dash (E2 80 94) decodes to three CP1252 characters ending in 0x94 -
# U+201D, a right double quotation mark. PowerShell accepts that as a string
# delimiter, so an em-dash inside a quoted string terminates it early and swallows
# the rest of the block. In a comment it is only mojibake; in a string it is fatal.
#
# Two checks per file:
#   1. It parses (PowerShell AST parser - the real thing, not a regex).
#   2. It is pure ASCII unless it carries a UTF-8 BOM.
#
# Run: npm run lint:ps1

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

$files = @()
$files += Get-ChildItem -Path $root -Filter *.ps1 -File
$files += Get-ChildItem -Path (Join-Path $root 'scripts') -Filter *.ps1 -File -ErrorAction SilentlyContinue

$failures = 0

foreach ($f in $files) {
    $errs = $null
    $null = [System.Management.Automation.Language.Parser]::ParseFile($f.FullName, [ref]$null, [ref]$errs)
    if ($errs -and $errs.Count -gt 0) {
        Write-Host "[FAIL] $($f.Name): $($errs[0].Message)" -ForegroundColor Red
        $failures++
        continue
    }

    $bytes = [System.IO.File]::ReadAllBytes($f.FullName)
    $hasBom = $bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF
    if (-not $hasBom) {
        $nonAscii = @($bytes | Where-Object { $_ -gt 127 }).Count
        if ($nonAscii -gt 0) {
            Write-Host "[FAIL] $($f.Name): $nonAscii non-ASCII byte(s) in a BOM-less script - PowerShell 5.1 will read these as ANSI. Use ASCII, or save with a UTF-8 BOM." -ForegroundColor Red
            $failures++
        }
    }
}

if ($failures -gt 0) {
    Write-Host "`n$failures PowerShell script(s) failed the gate." -ForegroundColor Red
    exit 1
}

Write-Host "[OK] $($files.Count) PowerShell script(s) parse clean and are encoding-safe." -ForegroundColor Green
