# Extract NSIS installer to check contents
Add-Type -AssemblyName System.IO.Compression.FileSystem

$installer = "src-tauri\target\x86_64-pc-windows-gnu\release\bundle\nsis\Gunnars Notebook_1.0.0_x64-setup.exe"
$tempDir = "temp_extract"

# Remove temp dir if exists
if (Test-Path $tempDir) {
    Remove-Item $tempDir -Recurse -Force
}

# Create temp dir
New-Item -ItemType Directory -Path $tempDir | Out-Null

Write-Host "Trying to extract NSIS installer..."

# NSIS is a self-extracting archive. Let's check if it's a valid zip first
try {
    $zip = [System.IO.Compression.ZipFile]::OpenRead($installer)
    Write-Host "File is a valid ZIP archive"
    $zip.Entries | ForEach-Object { Write-Host $_.FullName }
    $zip.Dispose()
} catch {
    Write-Host "Not a standard ZIP file: $_"
    Write-Host "This is likely an NSIS installer using LZMA compression"
    
    # Check file header
    $bytes = [System.IO.File]::ReadAllBytes($installer)
    $header = [System.Text.Encoding]::ASCII.GetString($bytes[0..10])
    Write-Host "File header: $header"
}