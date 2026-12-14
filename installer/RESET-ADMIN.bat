@echo off
title LQA Recorder - Reset an administrator password
rem Use only if every administrator password is lost. Run on the admin laptop.

net session >nul 2>&1
if %errorlevel% neq 0 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

echo.
echo  Reset an administrator password (the account is created if it does not exist).
echo.
set /p TL_USER=  Username:
powershell -NoProfile -Command "$p = Read-Host '  New password (at least 8 characters, letters and digits only)' -AsSecureString; [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($p))" > "%TEMP%\tl_pw.txt"
set /p TL_PASS=<"%TEMP%\tl_pw.txt"
del "%TEMP%\tl_pw.txt" >nul 2>&1

schtasks /End /TN "LQA Recorder Server" >nul 2>&1
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.ExecutablePath -like '%~dp0*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }; Get-CimInstance Win32_Process -Filter \"Name='cmd.exe'\" | Where-Object { $_.CommandLine -like '*run-server.cmd*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
set "LQA_DATA=%~dp0data"
"%~dp0node\node.exe" "%~dp0app\server\reset-admin.js" "%TL_USER%" "%TL_PASS%"
set TL_PASS=
schtasks /Run /TN "LQA Recorder Server" >nul 2>&1
echo.
echo  LQA Recorder restarts. Sign in with the new password.
pause
