# Kill any existing instances
Get-Process -Name "gunnars-notebook" -ErrorAction SilentlyContinue | Stop-Process -Force
Get-Process -Name "llama-server" -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2

# Launch the installed app
Write-Host "=== LAUNCHING INSTALLED APP ==="
$proc = Start-Process -FilePath "C:\Users\goe\AppData\Local\Gunnars Notebook\gunnars-notebook.exe" -PassThru
Write-Host "Process ID: $($proc.Id)"
Write-Host "Process Path: $($proc.Path)"
