@echo off
REM Tauri Dev Launcher with MSYS2 Toolchain
REM This script sets up the correct MSYS2 MinGW environment for building Tauri

echo ========================================
echo  Verkis PM - Tauri Dev Environment
echo ========================================
echo.

REM Set MSYS2 paths
set MSYS_PATH=C:\Users\goe\msys64\mingw64\bin
set RUSTFLAGS=-C linker=gcc

REM Add MSYS2 to PATH (at the front to override any other compilers)
set PATH=%MSYS_PATH%;%PATH%

echo Using gcc from: %MSYS_PATH%
echo.
gcc --version
echo.

cd /d "%~dp0"

echo Starting Tauri dev server...
echo (This may take a few minutes on first run)
echo.

npx @tauri-apps/cli@latest dev --target x86_64-pc-windows-gnu
