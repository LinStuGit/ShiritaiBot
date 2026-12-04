@echo off
setlocal DisableDelayedExpansion
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install.ps1" %*
set "installStatus=%errorlevel%"
if not "%installStatus%"=="0" if "%~1"=="" pause
exit /b %installStatus%
