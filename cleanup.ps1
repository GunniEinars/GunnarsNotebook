Write-Host "=== STOPPING APP ==="
Get-Process -Name "gunnars-notebook" -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 3
Get-Process -Name "llama-server" -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2

Write-Host ""
Write-Host "=== VERIFY PROCESSES STOPPED ==="
$gnb = Get-Process -Name "gunnars-notebook" -ErrorAction SilentlyContinue
$llama = Get-Process -Name "llama-server" -ErrorAction SilentlyContinue
if (-not $gnb -and -not $llama) {
    Write-Host "All processes stopped successfully"
} else {
    if ($gnb) { Write-Host "gunnars-notebook still running: PID $($gnb.Id)" }
    if ($llama) { Write-Host "llama-server still running: PID $($llama.Id)" }
}
