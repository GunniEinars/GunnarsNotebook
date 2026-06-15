@echo off
REM Start both Vite dev server and Electron app
REM This script uses Node.js from C:\Users\goe\nodejs

set NODE_PATH=C:\Users\goe\nodejs
set PATH=%NODE_PATH%;%PATH%

echo.
echo ========================================
echo  Verkis PM - Full Dev Environment
echo ========================================
echo.
echo This will start:
echo   1. Vite dev server on http://localhost:5174
echo   2. Electron app window
echo.
echo Press Ctrl+C to stop both
echo.

cd /d "%~dp0"

REM Check if npm is available
where npm >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo ERROR: npm not found!
    echo.
    call "%NODE_PATH%\npm.cmd" --version >nul 2>&1
    if %ERRORLEVEL% NEQ 0 (
        echo Node.js not found at %NODE_PATH%
        echo Please check your Node.js installation.
        pause
        exit /b 1
    )
)

REM Kill any existing process on port 5174
echo Checking for existing processes on port 5174...
for /f "tokens=5" %%a in ('netstat -aon 2^>nul ^| findstr :5174 ^| findstr LISTENING') do (
    echo Found existing process PID: %%a, killing...
    taskkill /F /PID %%a >nul 2>&1
)

echo.
echo Starting development environment...
echo.

call "%NODE_PATH%\npm.cmd" run dev

echo.
pause
