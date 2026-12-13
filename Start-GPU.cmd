@echo off
cd /d "%~dp0"
call npm.cmd run dev:gpu
if errorlevel 1 pause
