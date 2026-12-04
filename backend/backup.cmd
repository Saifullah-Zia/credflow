@echo off
cd /d "%~dp0"
".venv\Scripts\python.exe" -m app.backup >> "..\backups\backup-log.txt" 2>&1
