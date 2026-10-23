@echo off
REM ============================================================
REM Script Batch: Executar configurador PuTTY
REM ============================================================

echo.
echo Iniciando PowerShell...
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0configurar-putty.ps1"

pause
