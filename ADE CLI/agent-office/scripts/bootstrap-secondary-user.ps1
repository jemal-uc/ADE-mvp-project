<#
.SYNOPSIS
    ADE Headquarters - Phase 6A.1: Secondary Windows User Bootstrap Helper (Hardened)
.DESCRIPTION
    Creates the dedicated local Windows user 'ade-research-runner' for true DPAPI and
    Credential Manager multi-account isolation.
    Applies strict, minimal NTFS permissions and stages isolated binaries in C:\ADE-Isolated-Workspace.
    MUST BE RUN FROM AN ELEVATED (ADMINISTRATOR) POWERSHELL CONSOLE.
#>

[CmdletBinding()]
param(
    [string]$Username = "ade-research-runner",
    [string]$FullName = "ADE Research Isolated Runner",
    [string]$Description = "ADE isolated research runner",
    [string]$SharedWorkspace = "C:\ADE-Isolated-Workspace"
)

Write-Host "======================================================================" -ForegroundColor Cyan
Write-Host " ADE HEADQUARTERS: HARDENED SECONDARY RUNNER BOOTSTRAP (PHASE 6A.1)   " -ForegroundColor Cyan
Write-Host "======================================================================" -ForegroundColor Cyan

# 1. Check Elevation (Administrator Privilege Required)
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Warning "This script requires Administrator privileges to manage local Windows user accounts and configure root ACLs."
    Write-Host "Please re-run this script in an elevated PowerShell terminal (Run as Administrator)." -ForegroundColor Red
    exit 1
}

# 2. Validate String Parameter Lengths Against Windows SAM Limits
# (Windows SAM restricts user comments to 48 characters, usernames to 20 characters)
if ($Username.Length -gt 20) {
    Write-Error "Username '$Username' exceeds maximum allowed Windows length of 20 characters ($($Username.Length) chars)."
    exit 1
}
if ($Description.Length -gt 48) {
    Write-Error "Description '$Description' exceeds maximum allowed Windows length of 48 characters ($($Description.Length) chars)."
    exit 1
}
if ($FullName.Length -gt 256) {
    Write-Error "FullName '$FullName' exceeds maximum allowed Windows length of 256 characters ($($FullName.Length) chars)."
    exit 1
}

# 3. Check or Create Local User (Idempotent: Never modifies existing accounts or passwords)
$existingUser = Get-LocalUser -Name $Username -ErrorAction SilentlyContinue
if ($existingUser) {
    Write-Host "[+] Local user '$Username' already exists. Skipping user creation." -ForegroundColor Green
    Write-Host "    SID: $($existingUser.SID)" -ForegroundColor DarkGray
    Write-Host "    Enabled: $($existingUser.Enabled)" -ForegroundColor DarkGray
} else {
    Write-Host "[*] Creating new isolated local user '$Username'..." -ForegroundColor Yellow
    $Password = Read-Host -AsSecureString "Enter a secure password for '$Username'"
    try {
        New-LocalUser -Name $Username `
                      -Password $Password `
                      -FullName $FullName `
                      -Description $Description `
                      -PasswordNeverExpires
        Add-LocalGroupMember -Group "Users" -Member $Username
        Write-Host "[+] Local user '$Username' created successfully." -ForegroundColor Green
    } catch {
        Write-Error "Failed to create local user: $_"
        exit 1
    }
}

# 4. Create Shared Isolated Workspace Directory Structure
$WorkspaceDirs = @(
    $SharedWorkspace,
    (Join-Path $SharedWorkspace "bin"),
    (Join-Path $SharedWorkspace "runner"),
    (Join-Path $SharedWorkspace "scratch"),
    (Join-Path $SharedWorkspace "tasks")
)

foreach ($dir in $WorkspaceDirs) {
    if (-not (Test-Path $dir)) {
        Write-Host "[*] Creating directory '$dir'..." -ForegroundColor Yellow
        New-Item -Path $dir -ItemType Directory -Force | Out-Null
    }
}

# 5. Configure Minimal NTFS ACL Permissions (Principle of Least Privilege)
Write-Host "[*] Applying explicit least-privilege NTFS ACLs on '$SharedWorkspace'..." -ForegroundColor Yellow
$acl = Get-Acl $SharedWorkspace

# Explicit rules: Administrators and host have FullControl; runner has Modify only
$ruleAdmin = New-Object System.Security.AccessControl.FileSystemAccessRule("BUILTIN\Administrators", "FullControl", "ContainerInherit,ObjectInherit", "None", "Allow")
$ruleHost = New-Object System.Security.AccessControl.FileSystemAccessRule("GILBERTO-PC\berto", "FullControl", "ContainerInherit,ObjectInherit", "None", "Allow")
$ruleRunner = New-Object System.Security.AccessControl.FileSystemAccessRule($Username, "Modify", "ContainerInherit,ObjectInherit", "None", "Allow")

$acl.SetAccessRule($ruleAdmin)
$acl.SetAccessRule($ruleHost)
$acl.SetAccessRule($ruleRunner)
Set-Acl -Path $SharedWorkspace -AclObject $acl
Write-Host "[+] Explicit ACLs applied: Administrators (FullControl), berto (FullControl), $Username (Modify)." -ForegroundColor Green

# 6. Stage Binaries & Runner Bundle (Decoupling Secondary User from C:\Users\berto)
$SourceAgy = "C:\Users\berto\AppData\Local\agy\bin\agy.exe"
$DestAgy = Join-Path $SharedWorkspace "bin\agy.exe"
if (Test-Path $SourceAgy) {
    if (-not (Test-Path $DestAgy)) {
        Write-Host "[*] Staging agy.exe into '$DestAgy' for isolated user access..." -ForegroundColor Yellow
        Copy-Item -Path $SourceAgy -Destination $DestAgy -Force
        Write-Host "[+] Staged agy.exe successfully." -ForegroundColor Green
    } else {
        Write-Host "[+] agy.exe already staged at '$DestAgy'." -ForegroundColor Green
    }
} else {
    Write-Warning "Source agy.exe not found at $SourceAgy. Manual installation in secondary account required."
}

$SourceRunner = "C:\Users\berto\Downloads\Portofolio\ADE CLI\agent-office\dist\runner\startRunner.js"
$DestRunner = Join-Path $SharedWorkspace "runner\startRunner.js"
if (Test-Path $SourceRunner) {
    Write-Host "[*] Staging runner daemon into '$DestRunner'..." -ForegroundColor Yellow
    Copy-Item -Path $SourceRunner -Destination $DestRunner -Force
    Write-Host "[+] Staged startRunner.js successfully." -ForegroundColor Green
}

# Copy launcher scripts into workspace for easy 1-click execution by secondary user
$SourceBat = "C:\Users\berto\Downloads\Portofolio\ADE CLI\agent-office\scripts\start-secondary-runner.bat"
$DestBatRunner = Join-Path $SharedWorkspace "runner\start-secondary-runner.bat"
$DestBatRoot = Join-Path $SharedWorkspace "start-secondary-runner.bat"
if (Test-Path $SourceBat) {
    Copy-Item -Path $SourceBat -Destination $DestBatRunner -Force
    Copy-Item -Path $SourceBat -Destination $DestBatRoot -Force
}

$SourcePs1 = "C:\Users\berto\Downloads\Portofolio\ADE CLI\agent-office\scripts\start-secondary-runner.ps1"
$DestPs1Runner = Join-Path $SharedWorkspace "runner\start-secondary-runner.ps1"
$DestPs1Root = Join-Path $SharedWorkspace "start-secondary-runner.ps1"
if (Test-Path $SourcePs1) {
    Copy-Item -Path $SourcePs1 -Destination $DestPs1Runner -Force
    Copy-Item -Path $SourcePs1 -Destination $DestPs1Root -Force
}

Write-Host ""
Write-Host "======================================================================" -ForegroundColor Cyan
Write-Host " NEXT STEPS FOR HUMAN OPERATOR:                                      " -ForegroundColor Cyan
Write-Host "======================================================================" -ForegroundColor Cyan
Write-Host "1. Press Win+L to lock, or use Start Menu to Switch User to '$Username'."
Write-Host "2. Log in with the password you just configured."
Write-Host "   (This initializes C:\Users\$Username and its isolated DPAPI master key)"
Write-Host "3. In that user session, open PowerShell or Terminal and run:"
Write-Host "   & '$DestAgy'"
Write-Host "   (Follow the on-screen browser prompt to sign in with your secondary Google account)"
Write-Host "4. Start the Agent Runner daemon by double-clicking or running:"
Write-Host "   & '$DestBatRoot'"
Write-Host "   (or: & '$DestBatRunner')"
Write-Host "======================================================================" -ForegroundColor Cyan
