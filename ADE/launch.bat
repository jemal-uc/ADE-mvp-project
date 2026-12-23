@echo off
setlocal enabledelayedexpansion

title ADE Multi-Agent Orchestrator Control Center

:MENU
cls
echo ================================================================
echo        ADE MULTI-AGENT DEVELOPMENT CONTROL CENTER
echo ================================================================
echo   OpenAI Codex (Orchestrator) + Google Antigravity (Worker)
echo ================================================================
echo.
echo   1. Launch Browser Web Dashboard (http://127.0.0.1:3000)
echo   2. Run Interactive CLI Orchestrator
echo   3. Run Orchestrator Acceptance Test Suite (10 Scenarios + Server)
echo   4. Exit
echo.
set /p CHOICE="Select an option [1-4]: "

if "%CHOICE%"=="1" goto LAUNCH_WEB
if "%CHOICE%"=="2" goto LAUNCH_CLI
if "%CHOICE%"=="3" goto RUN_TESTS
if "%CHOICE%"=="4" goto EXIT
goto MENU

:LAUNCH_WEB
cls
echo Starting ADE Orchestrator Web Server on http://127.0.0.1:3000 ...
start "" "http://127.0.0.1:3000"
node "%~dp0ade-orchestrator\bin\server.js" --port 3000
pause
goto MENU

:LAUNCH_CLI
cls
echo ================================================================
echo                 ADE CLI TASK EXECUTION
echo ================================================================
set /p WS_PATH="Enter target workspace path (relative to sandbox or absolute): "
set /p TASK_PROMPT="Enter task prompt: "
set /p TEST_CMD="Enter optional test command (press Enter to skip): "

if "%TEST_CMD%"=="" (
    node "%~dp0ade-orchestrator\bin\orchestrate.js" --workspace "%WS_PATH%" --task "%TASK_PROMPT%"
) else (
    node "%~dp0ade-orchestrator\bin\orchestrate.js" --workspace "%WS_PATH%" --task "%TASK_PROMPT%" --test-cmd "%TEST_CMD%"
)
echo.
pause
goto MENU

:RUN_TESTS
cls
echo Running ADE Orchestrator Acceptance Test Suite...
cd /d "%~dp0ade-orchestrator"
call npm test
call node test\test-server-api.js
echo.
pause
goto MENU

:EXIT
exit /b 0
