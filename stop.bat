@echo off
rem Self-heal: if this file gets marked "from the Internet" again
rem (re-downloaded / re-extracted / copied from another machine), drop the
rem zone tag on first run so the "unknown publisher" prompt never shows up.
del "%~f0:Zone.Identifier" >nul 2>nul
chcp 65001 >nul
setlocal EnableExtensions EnableDelayedExpansion
title Local Gallery - stop
cd /d "%~dp0"

set "PORT=%~1"
if "%PORT%"=="" set "PORT=8710"

echo.
echo   ==============================================
echo      stop Local Gallery  -  port %PORT%
echo   ==============================================
echo.

set "FOUND=0"
set "FAILED=0"
for /f "tokens=5" %%p in ('netstat -ano -p tcp ^| findstr /r /c:":%PORT% " ^| findstr /i "LISTENING"') do (
  echo   - stop pid %%p
  taskkill /F /PID %%p /T >nul 2>nul
  if errorlevel 1 (set "FAILED=1") else (set "FOUND=1")
)

if "%FAILED%"=="1" goto failed
if "%FOUND%"=="1" goto released
echo   nothing is listening on port %PORT%.
echo   another port?  stop.bat 8711
goto end

:released
echo   port %PORT% released.
goto end

:failed
echo   could not stop it - taskkill was refused.
echo   close that program window manually, or run this file as administrator.
goto end

:end
echo.
pause
exit /b 0
