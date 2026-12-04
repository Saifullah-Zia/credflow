@echo off
REM Starts CredFlow AI for this PC and the office network.
REM   Backend  (API):  only this PC          -> http://127.0.0.1:8000
REM   Frontend (app):  this PC + office LAN  -> http://localhost:3000  or  http://%COMPUTERNAME%:3000
cd /d "%~dp0"
start "CredFlow backend" cmd /k "cd /d %~dp0backend && .venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000"
start "CredFlow frontend" cmd /k "cd /d %~dp0frontend && echo Preparing the app (about 20 seconds)... && call npm run build && npx next start -H 0.0.0.0 -p 3000"
echo.
echo CredFlow AI is starting. Keep the two black windows open.
echo On this PC:            http://localhost:3000
echo From other office PCs: http://%COMPUTERNAME%:3000
for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /c:"IPv4"') do for /f "tokens=*" %%b in ("%%a") do echo   or:                   http://%%b:3000
timeout /t 35 /nobreak >nul
start http://localhost:3000
