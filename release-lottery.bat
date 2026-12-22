@echo off
rem Build the shared lottery and API package into ftp/server.
setlocal
node "%~dp0scripts\release.mjs" lottery
set "RELEASE_EXIT=%ERRORLEVEL%"
endlocal & exit /b %RELEASE_EXIT%
