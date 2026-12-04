@echo off
REM Lets other computers on the OFFICE (Private) network open CredFlow AI on port 3000.
REM Run once. Windows asks for administrator permission.
net session >nul 2>&1 || (powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs" & exit /b)
powershell -NoProfile -Command ^
 "Remove-NetFirewallRule -DisplayName 'CredFlow AI (office network)' -ErrorAction SilentlyContinue; New-NetFirewallRule -DisplayName 'CredFlow AI (office network)' -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow -Profile Private | Out-Null; Write-Host 'Done: office computers can now open http://%COMPUTERNAME%:3000' -ForegroundColor Green"
pause
