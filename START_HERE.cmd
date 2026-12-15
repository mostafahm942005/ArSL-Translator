@echo off
setlocal
cd /d "%~dp0"
set "PYTHONUTF8=1"
call ensure_env.cmd
if errorlevel 1 goto :failed
if not exist ".venv\arsl-installed.txt" (
  ".venv\Scripts\python.exe" -m pip install -r requirements.txt
  if errorlevel 1 goto :failed
  echo installed> ".venv\arsl-installed.txt"
)
if not exist "models\ready.txt" goto :fetch
if not exist "models\hand_landmarker.task" goto :fetch
if exist "models\speech\model.bin" goto :train
:fetch
".venv\Scripts\python.exe" setup_models.py
if errorlevel 1 goto :failed
echo ready> "models\ready.txt"
:train
if exist "artifacts\current.txt" goto :run
if exist "%USERPROFILE%\Downloads\archive (1).zip" (
  echo Using the AASL archive in Downloads.
  ".venv\Scripts\python.exe" train.py "%USERPROFILE%\Downloads\archive (1).zip"
) else (
  ".venv\Scripts\python.exe" train.py
)
if errorlevel 1 goto :failed
:run
".venv\Scripts\python.exe" server.py
if errorlevel 1 goto :failed
exit /b 0
:failed
echo The step stopped. The error above explains what needs attention. You can run START_HERE.cmd again.
pause
exit /b 1
