@echo off
REM Development Server for Verkis Project Management
REM Uses Node.js from C:\Users\goe\nodejs

set NODE_PATH=C:\Users\goe\nodejs
set PATH=%NODE_PATH%;%PATH%

echo.
echo ========================================
echo  Verkis PM - Development Server
echo ========================================
echo.

cd /d "%~dp0"

if "%1"=="" (
    echo Starting Vite dev server...
    echo Open http://localhost:5174 in your browser
    echo Press Ctrl+C to stop
    echo.
    call "%NODE_PATH%\npm.cmd" run dev:vite
) else if "%1"=="electron" (
    echo Starting full Electron development mode...
    echo.
    call "%NODE_PATH%\npm.cmd" run dev
) else if "%1"=="build" (
    echo Building for production...
    echo.
    call "%NODE_PATH%\npm.cmd" run build
) else if "%1"=="package" (
    echo Packaging application...
    echo.
    call "%NODE_PATH%\npm.cmd" run package
) else if "%1"=="install" (
    echo Installing dependencies...
    echo.
    call "%NODE_PATH%\npm.cmd" install
) else (
    echo Running: npm run %1
    echo.
    call "%NODE_PATH%\npm.cmd" run %1
)
