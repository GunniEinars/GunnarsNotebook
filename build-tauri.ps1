$env:PATH = "C:\Users\goe\msys64\mingw64\bin;C:\Users\goe\msys64\usr\bin;" + $env:PATH
$env:RUST_BACKTRACE = "1"
Set-Location "C:\Users\goe\Build\GunnarsNotebook"
npm run build:tauri
