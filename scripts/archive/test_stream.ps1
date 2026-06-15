Write-Output "=== STREAMING TEST ==="
$sw = [System.Diagnostics.Stopwatch]::StartNew()
$result = curl.exe -s -X POST "http://127.0.0.1:8080/v1/chat/completions" -H "Content-Type: application/json" -d "@C:\Users\goe\Build\GunnarsNotebook\test_stream_body.json" --max-time 60
$sw.Stop()
Write-Output "STREAMING ($([math]::Round($sw.Elapsed.TotalMilliseconds))ms):"
Write-Output $result

Write-Output ""
Write-Output "=== NON-STREAMING TEST ==="
$sw2 = [System.Diagnostics.Stopwatch]::StartNew()
$result2 = curl.exe -s -X POST "http://127.0.0.1:8080/v1/chat/completions" -H "Content-Type: application/json" -d "@C:\Users\goe\Build\GunnarsNotebook\test_nostream_body.json" --max-time 60
$sw2.Stop()
Write-Output "NON-STREAMING ($([math]::Round($sw2.Elapsed.TotalMilliseconds))ms):"
Write-Output $result2
