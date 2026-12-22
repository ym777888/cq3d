@echo off
rem Optional first argument: development (default) or production.
setlocal
node "%~dp0scripts\start.mjs" client "%~1"
set "START_EXIT=%ERRORLEVEL%"
endlocal & exit /b %START_EXIT%
