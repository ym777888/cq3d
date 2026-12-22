@echo off
rem Build server into ftp/server; return a nonzero exit code on failure.
setlocal
node "%~dp0scripts\release.mjs" server
set "RELEASE_EXIT=%ERRORLEVEL%"
endlocal & exit /b %RELEASE_EXIT%
