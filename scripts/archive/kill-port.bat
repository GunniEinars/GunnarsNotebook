@echo off
REM Kill process using port 5174

echo Searching for process using port 5174...
echo.

for /f "tokens=5" %%a in ('netstat -aon ^| findstr :5174 ^| findstr LISTENING') do (
    echo Found process PID: %%a
    echo Killing process...
    taskkill /F /PID %%a
    echo.
    echo Process killed successfully!
    goto :done
)

echo No process found using port 5174
echo.

:done
pause
