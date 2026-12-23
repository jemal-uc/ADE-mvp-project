<#
.SYNOPSIS
    Starts the ADE Headquarters Secondary Isolated Runner Daemon.
.DESCRIPTION
    Must be executed within the session of the secondary user (e.g., 'ade-research-runner').
    Operates completely out of C:\ADE-Isolated-Workspace to avoid permission issues with host user profile.
    Binds to 127.0.0.1:4635 and registers with Agent Office at 127.0.0.1:4627.
#>

$ErrorActionPreference = "Stop"

$Workspace = "C:\ADE-Isolated-Workspace"
$RunnerDist = Join-Path $Workspace "runner\startRunner.js"
$AgyBin = Join-Path $Workspace "bin\agy.exe"

# Deterministic Node.js detection
$NodeExe = "C:\Program Files\nodejs\node.exe"
if (-not (Test-Path $NodeExe)) {
    $Command = Get-Command node -ErrorAction SilentlyContinue
    if ($Command) {
        $NodeExe = $Command.Source
    } else {
        Write-Error "Machine-wide Node.js runtime not found. Checked 'C:\Program Files\nodejs\node.exe' and System PATH."
    }
}

if (-not (Test-Path $RunnerDist)) {
    Write-Error "Runner bundle not found at $RunnerDist. Please ensure bootstrap staged files properly."
}

if (-not (Test-Path $AgyBin)) {
    Write-Error "Isolated Antigravity CLI binary not found at $AgyBin."
}

Write-Host "======================================================================" -ForegroundColor Cyan
Write-Host " ADE HEADQUARTERS: LAUNCHING SECONDARY AGENT RUNNER DAEMON            " -ForegroundColor Cyan
Write-Host "======================================================================" -ForegroundColor Cyan
Write-Host "Running as User: $(whoami)" -ForegroundColor Green
Write-Host "Node Runtime:    $NodeExe" -ForegroundColor DarkGray
Write-Host "Workspace:       $Workspace" -ForegroundColor DarkGray
Write-Host "Executable:      $AgyBin" -ForegroundColor DarkGray
Write-Host "Connecting to Agent Office at http://127.0.0.1:4627" -ForegroundColor DarkGray

if (-not $env:ADE_RUNNER_TOKEN) {
    Write-Error "ADE_RUNNER_TOKEN environment variable is required."
}

Set-Location $Workspace

& $NodeExe $RunnerDist `
  --profile "profile-research-isolated" `
  --label "Secondary Isolated Runner (Research)" `
  --port 4635 `
  --token $env:ADE_RUNNER_TOKEN `
  --server "http://127.0.0.1:4627" `
  --executable $AgyBin `
  --workspace $Workspace `
  --workspace "$env:TEMP\ade-account-b"
