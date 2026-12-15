@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Run 01_SETUP.cmd first.
  pause
  exit /b 1
)
".venv\Scripts\python.exe" train.py
if errorlevel 1 (
  echo Training stopped. Keep the artifacts folder and run this step again after correcting the error.
) else (
  echo Training complete. Open 03_START.cmd next.
)
pause
