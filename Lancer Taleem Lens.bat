@echo off
title Taleem Lens
cd /d "%~dp0"

if not exist dist\index.html (
  echo Preparation de l'application, patientez...
  call npm run build
)

set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%LocalAppData%\Google\Chrome\Application\chrome.exe"

rem Serveur deja lance ? On ouvre seulement la fenetre.
netstat -ano | findstr ":4000 " | findstr LISTENING >nul
if %errorlevel%==0 goto open

start "Taleem Lens - serveur (ne pas fermer)" /min node server\index.js
timeout /t 2 /nobreak >nul

:open
if exist "%CHROME%" (
  start "" "%CHROME%" --app=http://localhost:4000/?v=%RANDOM% --window-size=1400,900
) else (
  start "" "http://localhost:4000/?v=%RANDOM%"
)
exit /b