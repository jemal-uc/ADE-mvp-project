@echo off
setlocal enabledelayedexpansion
title ADE Headquarters - Secondary Isolated Runner Daemon (Port 4635)

echo ======================================================================
echo  ADE HEADQUARTERS: SECONDARY AGENT RUNNER DAEMON
echo ======================================================================
echo User Context:   %USERNAME%
echo Target Profile: profile-research-isolated
echo Runner Port:    4635
echo Loopback URL:   http://127.0.0.1:4635
echo Agent Office:   http://127.0.0.1:4627
echo Workspace:      C:\ADE-Isolated-Workspace
echo Executable:     C:\ADE-Isolated-Workspace\bin\agy.exe
echo ======================================================================

:: Determine deterministic Node.js binary (Machine-wide installation)
set NODE_EXE=
if exist "C:\Program Files\nodejs\node.exe" (
    set "NODE_EXE=C:\Program Files\nodejs\node.exe"
) else (
    where node >nul 2>&1
    if !errorlevel! equ 0 (
        for /f "delims=" %%I in ('where node') do (
            if not defined NODE_EXE set "NODE_EXE=%%I"
        )
    )
)

if not defined NODE_EXE (
    echo [ERROR] Machine-wide Node.js runtime not found!
    echo Checked: C:\Program Files\nodejs\node.exe and System PATH.
    echo Please ensure Node.js is installed machine-wide before running.
    pause
    exit /b 1
)

echo Using Node runtime: "!NODE_EXE!"

:: Set working directory strictly to the isolated workspace
cd /d "C:\ADE-Isolated-Workspace"

:: Verify required runner bundle
if not exist "C:\ADE-Isolated-Workspace\runner\startRunner.js" (
    echo [ERROR] Runner bundle missing: C:\ADE-Isolated-Workspace\runner\startRunner.js
    pause
    exit /b 1
)

:: Verify isolated Antigravity CLI binary
if not exist "C:\ADE-Isolated-Workspace\bin\agy.exe" (
    echo [ERROR] Antigravity binary missing: C:\ADE-Isolated-Workspace\bin\agy.exe
    pause
    exit /b 1
)

:: Verify runner authentication token is configured in environment
if not defined ADE_RUNNER_TOKEN (
    echo [ERROR] ADE_RUNNER_TOKEN environment variable is required!
    pause
    exit /b 1
)

"!NODE_EXE!" "C:\ADE-Isolated-Workspace\runner\startRunner.js" ^
  --profile profile-research-isolated ^
  --label "Secondary Isolated Runner (Research)" ^
  --port 4635 ^
  --token "%ADE_RUNNER_TOKEN%" ^
  --server "http://127.0.0.1:4627" ^
  --executable "C:\ADE-Isolated-Workspace\bin\agy.exe" ^
  --workspace "C:\ADE-Isolated-Workspace" ^
  --workspace "%TEMP%\ade-account-b"

pause
