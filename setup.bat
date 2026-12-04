@echo off
REM First-time setup: installs backend and frontend dependencies.
cd /d "%~dp0backend"
if not exist .venv (
  echo Creating Python environment...
  python -m venv .venv || (echo Python not found. Install Python 3.14 first. & pause & exit /b 1)
)
echo Installing backend packages...
.venv\Scripts\python.exe -m pip install -q --upgrade pip
.venv\Scripts\python.exe -m pip install -q -r requirements.txt || (pause & exit /b 1)
cd /d "%~dp0frontend"
echo Installing frontend packages...
call npm install --no-fund --no-audit || (pause & exit /b 1)
echo.
echo Setup complete. Run start.bat to open CredFlow AI.
pause
