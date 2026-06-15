@echo off
REM ============================================================
REM  Verkis Project Management - GNU Build Script
REM  Uses MSYS2 MingW64 toolchain (no MSVC required)
REM ============================================================

setlocal enabledelayedexpansion

echo.
echo ========================================
echo  Verkis Project Management - Build
echo  Toolchain: x86_64-pc-windows-gnu
echo ========================================
echo.

REM ----------------------------------------------------------
REM  Step 0: Environment Setup
REM ----------------------------------------------------------
REM MSYS2 MingW64 toolchain (GCC, AR, etc.)
set "MSYS2_BIN=C:\Users\goe\msys64\mingw64\bin"
if not exist "%MSYS2_BIN%\gcc.exe" (
    echo ERROR: MSYS2 MingW64 GCC not found at %MSYS2_BIN%\gcc.exe
    echo.
    echo Install MSYS2 and run: pacman -S mingw-w64-x86_64-toolchain
    echo.
    pause
    exit /b 1
)

REM Prepend MSYS2 to PATH so gcc/ar are found first
set "PATH=%MSYS2_BIN%;%PATH%"

REM Set Rust target and toolchain
set "CARGO_BUILD_TARGET=x86_64-pc-windows-gnu"
set "RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu"

echo [OK] MSYS2 GCC: %MSYS2_BIN%\gcc.exe
echo [OK] Rust target: %CARGO_BUILD_TARGET%
echo.

REM ----------------------------------------------------------
REM  Step 1: Check prerequisites
REM ----------------------------------------------------------
where node >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo ERROR: Node.js not found in PATH!
    pause
    exit /b 1
)
echo [OK] Node.js found

where npm >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo ERROR: npm not found in PATH!
    pause
    exit /b 1
)
echo [OK] npm found

where rustc >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo ERROR: Rust not found in PATH!
    echo Install from https://rustup.rs/
    pause
    exit /b 1
)
echo [OK] Rust found

REM Verify GNU target is installed
rustup target list --installed 2>nul | findstr "x86_64-pc-windows-gnu" >nul
if %ERRORLEVEL% NEQ 0 (
    echo WARNING: GNU target not installed, adding it now...
    rustup target add x86_64-pc-windows-gnu
    if %ERRORLEVEL% NEQ 0 (
        echo ERROR: Failed to add GNU target
        pause
        exit /b 1
    )
)
echo [OK] GNU target installed
echo.

REM ----------------------------------------------------------
REM  Step 2: Install npm dependencies (if needed)
REM ----------------------------------------------------------
cd /d "%~dp0"

if not exist "node_modules" (
    echo Installing npm dependencies...
    call npm install
    if %ERRORLEVEL% NEQ 0 (
        echo ERROR: npm install failed!
        pause
        exit /b 1
    )
    echo [OK] Dependencies installed
) else (
    echo [OK] node_modules exists, skipping npm install
)
echo.

REM ----------------------------------------------------------
REM  Step 3: Build frontend (Vite)
REM ----------------------------------------------------------
echo Building frontend (Vite)...
call npm run build:renderer
if %ERRORLEVEL% NEQ 0 (
    echo.
    echo ERROR: Frontend build failed!
    echo Check TypeScript errors above.
    pause
    exit /b 1
)
echo [OK] Frontend built to dist/renderer/
echo.

REM ----------------------------------------------------------
REM  Step 4: Build Tauri application (Rust + bundle)
REM ----------------------------------------------------------
echo Building Tauri application (this may take a few minutes)...
echo Target: x86_64-pc-windows-gnu
echo.

call npx tauri build --target x86_64-pc-windows-gnu
if %ERRORLEVEL% NEQ 0 (
    echo.
    echo ERROR: Tauri build failed!
    echo.
    echo Common fixes:
    echo   1. Ensure MSYS2 MingW64 is installed: pacman -S mingw-w64-x86_64-toolchain
    echo   2. Ensure Rust GNU target is added: rustup target add x86_64-pc-windows-gnu
    echo   3. Check .cargo/config.toml has: [target.x86_64-pc-windows-gnu] linker = "gcc"
    echo.
    pause
    exit /b 1
)
echo.

REM ----------------------------------------------------------
REM  Step 5: Report success
REM ----------------------------------------------------------
echo ========================================
echo  BUILD SUCCESSFUL!
echo ========================================
echo.
echo Output locations:
echo   Binary:    src-tauri\target\x86_64-pc-windows-gnu\release\verkis-project-management.exe
echo   NSIS:      src-tauri\target\x86_64-pc-windows-gnu\release\bundle\nsis\
echo   MSI:       src-tauri\target\x86_64-pc-windows-gnu\release\bundle\msi\
echo.

pause
