@echo off
REM ============================================================
REM  MIKU COMPANION - Windows setup
REM  Installs Python deps, guides Ollama, downloads ffmpeg.
REM  Safe to re-run; it skips steps already done.
REM ============================================================
setlocal enabledelayedexpansion
cd /d "%~dp0"
title MIKU COMPANION Setup

echo.
echo  ===================================================
echo    ♪  MIKU COMPANION  -  first-time setup
echo  ===================================================
echo.

REM ---- 1. Python check --------------------------------------
where python >nul 2>nul
if errorlevel 1 (
    echo  [X] Python not found on PATH.
    echo      Install Python 3.11+ from https://www.python.org/downloads/
    echo      IMPORTANT: tick "Add python.exe to PATH" during install.
    echo.
    pause
    exit /b 1
)
echo  [OK] Python found:
python --version

REM ---- 2. Virtual environment -------------------------------
if not exist ".venv\Scripts\python.exe" (
    echo  [*] Creating virtual environment...
    python -m venv .venv
    if errorlevel 1 (
        echo  [X] Failed to create venv.
        pause & exit /b 1
    )
)
set "PY=.venv\Scripts\python.exe"
echo  [OK] Using venv python: %PY%

REM ---- 3. Python dependencies -------------------------------
echo  [*] Installing Python packages (this can take a few minutes)...
"%PY%" -m pip install --upgrade pip >nul
"%PY%" -m pip install -r requirements.txt
if errorlevel 1 (
    echo  [X] pip install failed. Check the messages above.
    pause & exit /b 1
)
echo  [OK] Python packages installed.

REM ---- 4. ffmpeg (bundled into bin\) ------------------------
if not exist "bin" mkdir bin
if not exist "bin\ffmpeg.exe" (
    echo  [*] Downloading ffmpeg (static build)...
    powershell -NoProfile -Command ^
        "try { Invoke-WebRequest -Uri 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip' -OutFile 'bin\ffmpeg.zip' -UseBasicParsing } catch { exit 1 }"
    if errorlevel 1 (
        echo  [!] ffmpeg download failed. Voice conversion may not work.
        echo      You can install ffmpeg manually and put ffmpeg.exe in the bin folder.
    ) else (
        echo  [*] Extracting ffmpeg.exe...
        powershell -NoProfile -Command ^
            "Expand-Archive -Path 'bin\ffmpeg.zip' -DestinationPath 'bin\_ff' -Force; Copy-Item -Path 'bin\_ff\*\bin\ffmpeg.exe' -Destination 'bin\ffmpeg.exe' -Force; Remove-Item -Recurse -Force 'bin\_ff','bin\ffmpeg.zip'"
        echo  [OK] ffmpeg ready at bin\ffmpeg.exe
    )
) else (
    echo  [OK] ffmpeg already present.
)

REM ---- 5. Ollama (the AI brain) ------------------------------
where ollama >nul 2>nul
if errorlevel 1 (
    echo.
    echo  [*] Ollama is NOT installed. Miku needs it to think.
    echo      1. Download from https://ollama.com/download/windows
    echo      2. Install it, then re-run this setup.
    echo.
    choice /C YN /M "Open the Ollama download page now?"
    if errorlevel 2 goto :no_ollama
    start https://ollama.com/download/windows
    echo  Re-run setup.bat after Ollama finishes installing.
    pause
    exit /b 0
)
echo  [OK] Ollama found.

REM ---- 6. Pull the language model ---------------------------
echo  [*] Pulling the language model (llama3.2) - one-time download...
ollama pull llama3.2
if errorlevel 1 (
    echo  [!] Model pull failed. Miku will retry on first chat.
) else (
    echo  [OK] Model ready.
)

:no_ollama
echo.
echo  ===================================================
echo    Setup complete!  Double-click  start.bat  to meet Miku.
echo  ===================================================
echo.
pause
