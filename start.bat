@echo off
rem Self-heal: if this file gets marked "from the Internet" again
rem (re-downloaded / re-extracted / copied from another machine), drop the
rem zone tag on first run so the "unknown publisher" prompt never shows up.
del "%~f0:Zone.Identifier" >nul 2>nul
chcp 65001 >nul
setlocal EnableExtensions
title Local Gallery
cd /d "%~dp0"

set "PORT=8710"
set "LIB=%~1"

echo.
echo   ==============================================
echo      Local Gallery  .  local photo browser
echo   ==============================================
echo.

where node >nul 2>nul
if errorlevel 1 goto nonode
for /f "delims=" %%v in ('node -v') do set "NODEVER=%%v"
echo   [1/3] Node.js %NODEVER%  OK
echo         project : %CD%

if "%LIB%"=="" goto nolib
call :abs "%LIB%"
if errorlevel 1 exit /b 1
echo   [2/3] library : %LIB%   ^(from argument^)
goto ports

:nolib
if exist "config.json" (
  echo   [2/3] library : from config.json  ^(change it in the web UI^)
) else (
  echo   [2/3] library : not set yet - pick a folder in the web page
)
echo         tip     : drag a folder onto this .bat to use it this time only

:ports
echo   [3/3] free port %PORT% ...
call :killport "%PORT%"
echo         port %PORT% ready
echo.
echo   Browser opens  http://localhost:%PORT%
echo   Phone / tablet: open the LAN line printed below  ^(same WiFi^)
echo   Close this window to stop.  Only need the port back? Run stop.bat
echo.

rem --watch: server.js and lib modules restart automatically on save
if "%LIB%"=="" (
  node --watch server.js --port=%PORT%
) else (
  node --watch server.js --port=%PORT% --root="%LIB%"
)
set "RC=%ERRORLEVEL%"

echo.
if not "%RC%"=="0" (
  echo   [x] server exited with code %RC%
  echo       port busy    : node server.js --port=8711
  echo       bad library  : check "root" in config.json, or pick a folder in the web page
  echo       node missing : install the LTS build from https://nodejs.org
) else (
  echo   server stopped.
)
echo.
pause
exit /b %RC%

:killport
for /f "tokens=5" %%p in ('netstat -ano -p tcp ^| findstr /r /c:":%~1 " ^| findstr /i "LISTENING"') do (
  echo         - stop pid %%p
  taskkill /F /PID %%p /T >nul 2>nul
  if errorlevel 1 echo         cannot stop pid %%p - close its window or run as administrator
)
exit /b 0

:abs
rem pushd is a built-in: it accepts a trailing backslash; %CD% gives a clean path
pushd "%~1" 2>nul || goto badlib
set "LIB=%CD%"
popd
exit /b 0

:badlib
echo.
echo   [x] cannot open this folder: %~1
echo       1. check the path exists and the drive letter is right
echo       2. or drop the argument and pick the folder in the web page
echo.
pause
exit /b 1

:nonode
echo.
echo   [x] Node.js not found in PATH
echo       1. open https://nodejs.org and install the LTS build
echo       2. finish the installer, then double-click this file again
echo       3. check it with: node -v
echo.
pause
exit /b 1
