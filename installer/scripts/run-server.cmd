@echo off
rem Started by Windows at boot (scheduled task "Taleem Lens Server").
rem If the server ever stops, it is started again after 5 seconds.
set "ROOT=%~dp0.."
set "TALEEM_DATA=%ROOT%\data"
if not exist "%TALEEM_DATA%" mkdir "%TALEEM_DATA%"
:loop
rem keep the console log small (10 MB max)
for %%A in ("%TALEEM_DATA%\server-console.log") do if %%~zA GTR 10000000 move /y "%%~fA" "%%~fA.old" >nul
"%ROOT%\node\node.exe" "%ROOT%\app\server\index.js" >> "%TALEEM_DATA%\server-console.log" 2>&1
timeout /t 5 /nobreak >nul
goto loop
