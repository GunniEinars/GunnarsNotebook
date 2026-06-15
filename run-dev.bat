@echo off
REM Development Server Launcher for Verkis Project Management
REM This script helps run the development server on Windows

echo.
echo ========================================
echo  Verkis Project Management - Dev Server
echo ========================================
echo.

REM Check if npm is available
where npm >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo ERROR: npm is not found in your PATH!
    echo.
    echo Please try one of these solutions:
    echo 1. Install Node.js from https://nodejs.org/
    echo 2. Restart your terminal after installing Node.js
    echo 3. Open VS Code's integrated terminal (it usually has correct PATH)
    echo 4. Use Git Bash instead of PowerShell
    echo.
    pause
    exit /b 1
)

REM Show npm version
echo Found npm version:
call npm --version

cd /d "%~dp0"

if "%1"=="" (
    echo.
    echo Starting Vite dev server on http://localhost:5174
    echo Press Ctrl+C to stop
    echo.
    call npm run dev:vite
) else (
    echo.
    echo Running: npm run %1
    echo.
    call npm run %1
)
