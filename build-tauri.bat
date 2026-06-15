@echo off
REM Build script - call VS Developer Command Prompt

echo Starting Visual Studio Developer Command Prompt...
call "C:\Program Files\Microsoft Visual Studio\2022\Community\Common7\Tools\VsDevCmd.bat" -arch=amd64

echo.
echo Running Tauri build...
cd /d C:\Users\goe\Build\GunnarsNotebook
npm run build:tauri

pause
