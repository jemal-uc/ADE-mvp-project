param(
  [Parameter(Mandatory=$true)]
  [string]$Action
)

Add-Type -AssemblyName System.Security

$inputData = [Console]::In.ReadToEnd()
if ([string]::IsNullOrWhiteSpace($inputData)) {
  exit 1
}

$bytes = [Convert]::FromBase64String($inputData.Trim())

if ($Action -eq "protect") {
  $protected = [System.Security.Cryptography.ProtectedData]::Protect(
    $bytes,
    $null,
    [System.Security.Cryptography.DataProtectionScope]::CurrentUser
  )
  [Console]::Out.Write([Convert]::ToBase64String($protected))
} elseif ($Action -eq "unprotect") {
  $unprotected = [System.Security.Cryptography.ProtectedData]::Unprotect(
    $bytes,
    $null,
    [System.Security.Cryptography.DataProtectionScope]::CurrentUser
  )
  [Console]::Out.Write([Convert]::ToBase64String($unprotected))
} else {
  exit 2
}
