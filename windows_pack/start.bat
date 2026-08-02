@echo off
REM ============================================================
REM  MIKU COMPANION - launch
REM  Starts the backend and opens the Miku widget in a browser.
REM ============================================================
setlocal
cd /d "%~dp0"
title MIKU COMPANION

REM Resolve venv python
set "PY=.venv\Scripts\python.exe"
if not exist "%PY%" (
    echo  Setup has not been run yet. Launching setup.bat first...
    call setup.bat
    if not exist "%PY%" (
        echo  Setup did not finish. Please run setup.bat and fix any errors.
        pause
        exit /b 1
    )
)

REM Make bundled ffmpeg visible to the app
set "PATH=%CD%\bin;%PATH%"

REM Pick a free port (default 8100)
if not defined MIKU_PORT set "MIKU_PORT=8100"
set "LYTA_PORT=%MIKU_PORT%"

echo.
echo   ♪  Starting Miku on http://127.0.0.1:%MIKU_PORT% ...
echo      (keep this window open while you talk to her)
echo.

REM Open the widget after a short delay so the server is up
start "" /min cmd /c "timeout /t 4 /nobreak >nul & start http://127.0.0.1:%MIKU_PORT%"

"%PY%" lyta_server.py
pause
