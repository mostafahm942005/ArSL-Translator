@echo off
setlocal
cd /d "%~dp0"
set "PYTHONUTF8=1"
call ensure_env.cmd
if errorlevel 1 goto :error
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 goto :error
".venv\Scripts\python.exe" setup_models.py
if errorlevel 1 goto :error
echo Setup complete. Open 02_TRAIN.cmd next.
pause
exit /b 0
:error
echo Setup stopped. Read the error above. Use 64-bit Python 3.11 and an internet connection for setup.
pause
exit /b 1
