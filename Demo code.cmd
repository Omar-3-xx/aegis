@echo off
title AEGIS - demonstration authenticator code
cd /d "%~dp0"
:again
set /p ID=HR id of a demonstration account (for example DEMO-004): 
node scripts\demo-code.ts %ID%
echo.
goto again
