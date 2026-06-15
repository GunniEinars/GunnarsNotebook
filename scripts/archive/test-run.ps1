$env:RUST_BACKTRACE = "1"
$exePath = "C:\Users\goe\Build\GunnarsNotebook\src-tauri\target\x86_64-pc-windows-gnu\release\gunnars-notebook.exe"
$proc = Start-Process -FilePath $exePath -PassThru
Write-Host "Started process ID: $($proc.Id)"
Start-Sleep -Seconds 10
if (!$proc.HasExited) {
    Write-Host "Application is still running after 10 seconds"
    Stop-Process -Id $proc.Id -Force
    Write-Host "Process stopped"
} else {
    Write-Host "Application exited with code: $($proc.ExitCode)"
}
