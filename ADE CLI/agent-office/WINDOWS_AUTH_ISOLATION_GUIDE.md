# Windows Authentication Isolation & Agent Runner Setup Guide
**Document Version:** 1.0.0  
**Target OS:** Windows 11 / Windows Server  
**Audience:** Systems Engineers, Infrastructure Administrators, ADE Operators  

---

## 1. Overview & Security Principles

On Windows, user credentials for Google services and CLI tools are encrypted using the Windows Data Protection API (DPAPI) and stored in the **Windows Credential Manager**. DPAPI ties master cryptographic keys to the specific **Windows User Security Identifier (SID)**.

Because of this OS architecture:
- Multiple command prompts running under the **same** Windows user account share the exact same Credential Manager targets.
- Setting environment variables or flags within one user session cannot isolate personal Google OAuth subscriptions.
- **Genuine multi-account isolation requires executing workers under a separate Windows user context.**

This guide details how to create an isolated Windows user account for secondary agent execution and run the `AgentRunnerDaemon` service cleanly.

---

## 2. Setting Up an Isolated Windows User

> [!IMPORTANT]
> Administrative privileges (`Run as Administrator`) are required to create local Windows accounts.

### Step 2.1: Create Dedicated Local User Account
Open administrative PowerShell:
```powershell
# Create dedicated local user account for isolated research runner
$Username = "ade-research-runner"
$Password = (ConvertTo-SecureString "P@ssw0rdSecureADE2026!" -AsPlainText -Force)
New-LocalUser -Name $Username -Password $Password -Description "ADE Headquarters Isolated Runner Account" -PasswordNeverExpires

# Add user to standard Users group (DO NOT make this user an Administrator)
Add-LocalGroupMember -Group "Users" -Member $Username
```

### Step 2.2: Prepare Isolated Workspace Directory
Create a dedicated scratch directory with ACLs restricted to the runner user and administrators:
```powershell
$WorkspaceDir = "C:\ADE-Isolated-Workspace"
New-Item -Path $WorkspaceDir -ItemType Directory -Force

# Grant full control to runner user, deny others
icacls $WorkspaceDir /grant "ade-research-runner:(OI)(CI)F" /inheritance:r
icacls $WorkspaceDir /grant "Administrators:(OI)(CI)F"
icacls $WorkspaceDir /grant "SYSTEM:(OI)(CI)F"
```

---

## 3. Authenticating the Secondary Account

To populate the Windows Credential Manager under the secondary user context:

### Step 3.1: Launch a Process as the Isolated User
```powershell
# Launch an interactive PowerShell session as the runner user
Start-Process powershell -Credential (Get-Credential) -ArgumentList "-NoExit", "-Command", "cd C:\ADE-Isolated-Workspace"
```
*(Enter credentials for `ade-research-runner` when prompted)*

### Step 3.2: Complete Google Authentication for Secondary Profile
In the spawned user session:
```powershell
# Verify running context
whoami
# Output: gilberto-pc\ade-research-runner

# Authenticate Antigravity CLI under this isolated user
agy auth login
# Follow browser prompts to authenticate the secondary Google subscription account
```

### Step 3.3: Verify Isolated Credential Target
```powershell
cmdkey /list | Select-String "antigravity"
# Confirms target LegacyGeneric:target=gemini:antigravity exists within this user's DPAPI store
```

---

## 4. Running the Agent Runner Daemon

The Agent Runner Daemon executes within the secondary user's context and listens on local loopback (`127.0.0.1:4630`).

### Step 4.1: Starting Manually in User Session
From the `ade-research-runner` user session:
```powershell
cd "C:\Users\berto\Downloads\Portofolio\ADE CLI\agent-office"
$env:ADE_RUNNER_AUTH_TOKEN = "runner-secret-key-alpha-99"
npx tsx server/src/runner/startRunner.ts --profile profile-research-isolated --port 4630 --server http://127.0.0.1:4627
```

### Step 4.2: Configuring as a Windows Scheduled Task (Automatic Startup)
To ensure the runner daemon runs continuously in the background upon system boot:
```powershell
$Action = New-ScheduledTaskAction -Execute "node.exe" -Argument "dist/standalone/runner.js" -WorkingDirectory "C:\Users\berto\Downloads\Portofolio\ADE CLI\agent-office"
$Trigger = New-ScheduledTaskTrigger -AtStartup
$Principal = New-ScheduledTaskPrincipal -UserId "gilberto-pc\ade-research-runner" -LogonType ServiceAccount
Register-ScheduledTask -TaskName "ADE-Research-Runner-Daemon" -Action $Action -Trigger $Trigger -Principal $Principal
```

---

## 5. Verification & Security Validation

1. **Ping Health Endpoint:**
   ```powershell
   Invoke-RestMethod -Uri "http://127.0.0.1:4630/health"
   # Output displays: osUserContextId: gilberto-pc\ade-research-runner, status: online
   ```
2. **Context Verification:**
   ```powershell
   Invoke-RestMethod -Uri "http://127.0.0.1:4630/verify" -Method Post -Headers @{ Authorization = "Bearer runner-secret-key-alpha-99" }
   ```
3. **Dispatch a Task from Agent Office:**
   Create a mission in Agent Office targeting `profile-research-isolated`.
   The task will automatically route to `127.0.0.1:4630`, execute under `gilberto-pc\ade-research-runner`, produce artifacts in `C:\ADE-Isolated-Workspace`, and complete with full cryptographic accounting.
