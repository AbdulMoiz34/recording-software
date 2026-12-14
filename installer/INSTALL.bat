@echo off
title LQA Recorder - Installation
rem Installs or updates LQA Recorder on this laptop. Recordings and settings are kept on update.

net session >nul 2>&1
if %errorlevel% neq 0 (
  echo Asking Windows for administrator rights...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install.ps1" -Source "%~dp0."
echo.
pause
