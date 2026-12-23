<#
.SYNOPSIS
    ADE Multi-Agent Orchestrator Control Center Launcher
.DESCRIPTION
    Unified launcher for Browser Web Dashboard, CLI orchestrator, and test suites.
.PARAMETER Mode
    Execution mode: 'Web', 'CLI', 'Test', or 'Menu' (default: 'Menu').
.PARAMETER Port
    HTTP Port for Web Server (default: 3000).
.PARAMETER Workspace
    Target workspace path for CLI execution.
.PARAMETER Task
    Task instruction prompt for CLI execution.
.PARAMETER TestCmd
    Optional verification test command for CLI execution.
#>

[CmdletBinding()]
param(
    [ValidateSet("Menu", "Web", "CLI", "Test")]
    [string]$Mode = "Menu",
    [int]$Port = 3000,
    [string]$Workspace,
    [string]$Task,
    [string]$TestCmd
)

$adeRoot = $PSScriptRoot
$orchestratorDir = Join-Path $adeRoot "ade-orchestrator"
$serverScript = Join-Path $orchestratorDir "bin\server.js"
$cliScript = Join-Path $orchestratorDir "bin\orchestrate.js"

function Start-WebDashboard {
    Write-Host "`nStarting ADE Orchestrator Web Dashboard..." -ForegroundColor Cyan
    $url = "http://127.0.0.1:$Port"
    Start-Process $url
    & node $serverScript --port $Port
}

function Start-CliTask {
    param([string]$ws, [string]$t, [string]$tc)

    if (-not $ws) {
        $ws = Read-Host "Enter target workspace path"
    }
    if (-not $t) {
        $t = Read-Host "Enter task instruction prompt"
    }

    $argsList = @("--workspace", $ws, "--task", $t)
    if ($tc) {
        $argsList += @("--test-cmd", $tc)
    }

    & node $cliScript @argsList
}

function Run-AllTests {
    Write-Host "`nRunning ADE Orchestrator Test Suites..." -ForegroundColor Cyan
    Push-Location $orchestratorDir
    try {
        & npm test
        & node test/test-server-api.js
    }
    finally {
        Pop-Location
    }
}

if ($Mode -eq "Web") {
    Start-WebDashboard
    exit $LASTEXITCODE
}
elseif ($Mode -eq "CLI") {
    Start-CliTask -ws $Workspace -t $Task -tc $TestCmd
    exit $LASTEXITCODE
}
elseif ($Mode -eq "Test") {
    Run-AllTests
    exit $LASTEXITCODE
}

# Interactive Menu
while ($true) {
    Clear-Host
    Write-Host "================================================================" -ForegroundColor Cyan
    Write-Host "       ADE MULTI-AGENT DEVELOPMENT CONTROL CENTER (POWERSHELL)   " -ForegroundColor White
    Write-Host "================================================================" -ForegroundColor Cyan
    Write-Host "  Primary Orchestrator: OpenAI Codex CLI" -ForegroundColor Gray
    Write-Host "  Implementation Worker: Google Antigravity CLI" -ForegroundColor Gray
    Write-Host "  Local Loopback Bound: 127.0.0.1:$Port" -ForegroundColor Gray
    Write-Host "================================================================" -ForegroundColor Cyan
    Write-Host ""
    Write-Host "  1. Launch Browser Web Dashboard (http://127.0.0.1:$Port)" -ForegroundColor Yellow
    Write-Host "  2. Run CLI Orchestration Task" -ForegroundColor Yellow
    Write-Host "  3. Run Full Test Suite (Acceptance Scenarios + Server API)" -ForegroundColor Yellow
    Write-Host "  4. Exit" -ForegroundColor Yellow
    Write-Host ""

    $choice = Read-Host "Select an option [1-4]"

    switch ($choice) {
        "1" {
            Start-WebDashboard
            Read-Host "`nPress Enter to return to menu..."
        }
        "2" {
            Start-CliTask
            Read-Host "`nPress Enter to return to menu..."
        }
        "3" {
            Run-AllTests
            Read-Host "`nPress Enter to return to menu..."
        }
        "4" {
            exit 0
        }
    }
}
