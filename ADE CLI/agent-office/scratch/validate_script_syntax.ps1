$ErrorActionPreference = "Stop"

$filePath = "C:\Users\berto\Downloads\Portofolio\ADE CLI\agent-office\scripts\bootstrap-secondary-user.ps1"
$errors = $null
$tokens = $null

$ast = [System.Management.Automation.Language.Parser]::ParseFile($filePath, [ref]$tokens, [ref]$errors)

Write-Host "File Audited: $filePath"
if ($errors.Count -eq 0) {
    Write-Host "Syntax Validation: PASSED (0 errors)" -ForegroundColor Green
} else {
    Write-Host "Syntax Validation: FAILED ($($errors.Count) errors)" -ForegroundColor Red
    $errors | ForEach-Object {
        Write-Host "Line $($_.Extent.StartLineNumber): $($_.Message)" -ForegroundColor Red
    }
}

# Parameter Length Static Check
$testDesc = "ADE isolated research runner"
Write-Host "Description String: '$testDesc'"
Write-Host "Description Length: $($testDesc.Length) characters (Limit: 48) -> $(if ($testDesc.Length -le 48) { 'VALID' } else { 'INVALID' })"

$testUser = "ade-research-runner"
Write-Host "Username String: '$testUser'"
Write-Host "Username Length: $($testUser.Length) characters (Limit: 20) -> $(if ($testUser.Length -le 20) { 'VALID' } else { 'INVALID' })"
