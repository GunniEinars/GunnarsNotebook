@echo off
set TMP=C:\Users\goe\Build\GunnarsNotebook\tmp
set TEMP=C:\Users\goe\Build\GunnarsNotebook\tmp
set PATH=C:\Users\goe\msys64\mingw64\bin;C:\Users\goe\msys64\usr\bin;C:\Users\goe\nodejs;%PATH%
set RUSTFLAGS=-C linker=gcc
set CARGO_BUILD_TARGET=x86_64-pc-windows-gnu
set RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu
cd C:\Users\goe\Build\GunnarsNotebook
mkdir tmp 2>nul
copy src-tauri\WebView2Loader.dll src-tauri\target\x86_64-pc-windows-gnu\release\
npm run build:tauri -- --target x86_64-pc-windows-gnu