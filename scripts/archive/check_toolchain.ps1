# Check toolchain and MSYS2
Write-Host "=== PATH (MSYS/MinGW) ==="
$env:PATH -split ';' | Where-Object { $_ -like '*msys*' -or $_ -like '*mingw*' }

Write-Host "`n=== GCC Location ==="
Get-Command gcc -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source

Write-Host "`n=== GCC Version ==="
gcc --version 2>&1 | Select-Object -First 2

Write-Host "`n=== Rustup ==="
rustup show active-toolchain 2>&1

Write-Host "`n=== Cargo config ==="
Get-Content ".cargo/config.toml" -ErrorAction SilentlyContinue
