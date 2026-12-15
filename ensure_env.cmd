@echo off
setlocal
cd /d "%~dp0"
if exist ".venv\Scripts\python.exe" exit /b 0
set "CHECK=import sys,struct; sys.exit(0 if sys.version_info[:2]==(3,11) and struct.calcsize('P')==8 else 1)"
python -c "%CHECK%" >nul 2>&1
if not errorlevel 1 goto :use_python
py -3.11 -c "%CHECK%" >nul 2>&1
if not errorlevel 1 goto :use_launcher
echo Install 64-bit Python 3.11 for Windows and enable Add python.exe to PATH. Then open START_HERE.cmd again.
exit /b 1
:use_python
python -m venv .venv
exit /b %errorlevel%
:use_launcher
py -3.11 -m venv .venv
exit /b %errorlevel%
