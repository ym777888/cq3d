@echo off
rem Build client into ftp/client; return a nonzero exit code on failure.
setlocal
node "%~dp0scripts\release.mjs" client
set "RELEASE_EXIT=%ERRORLEVEL%"
endlocal & exit /b %RELEASE_EXIT%
