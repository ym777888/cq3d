@echo off
rem Build admin into ftp/admin; return a nonzero exit code on failure.
setlocal
node "%~dp0scripts\release.mjs" admin
set "RELEASE_EXIT=%ERRORLEVEL%"
endlocal & exit /b %RELEASE_EXIT%
