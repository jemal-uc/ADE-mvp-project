[CmdletBinding()]
param(
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$RemainingArgs
)

$scriptPath = Join-Path $PSScriptRoot "ade-orchestrator\bin\orchestrate.js"
& node $scriptPath @RemainingArgs
exit $LASTEXITCODE
