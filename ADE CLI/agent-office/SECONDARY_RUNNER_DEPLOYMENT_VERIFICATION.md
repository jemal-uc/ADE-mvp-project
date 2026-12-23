# ADE Headquarters — Secondary Runner Deployment Verification
**Phase 6A.1: Deployment Path & Runtime File Verification**
*Timestamp: 2026-11-24*
*Target Secondary Account: `ade-research-runner`*
*Shared Runtime Directory: `C:\ADE-Isolated-Workspace`*

---

## 1. Executive Summary

This verification audit confirms that all deployment-path dependencies for the secondary runner (`ade-research-runner`) are fully resolved and staged inside `C:\ADE-Isolated-Workspace`. 

The runner environment is **100% decoupled from the host user's profile** (`C:\Users\berto`). It executes machine-wide Node.js (`C:\Program Files\nodejs\node.exe` v24.15.0), operates out of an isolated workspace, and contains dedicated launchers, configurations, and binaries. No credential files, OAuth tokens, or DPAPI master keys have been copied or shared.

---

## 2. Section 1 — Launcher Accessibility Audit

### The Cross-User Permission Challenge
On Windows 11, `C:\Users\berto` is protected by NTFS permissions granting access only to `SYSTEM`, `Administrators`, and `berto`. Non-administrative accounts (such as `ade-research-runner`) receive `Access Denied (0x80070005)` if referencing files under `C:\Users\berto`.

### Remediated Architecture
All runner dependencies and launchers have been staged directly inside `C:\ADE-Isolated-Workspace`. The secondary user never reads or executes any file from Berto's private profile.

The following launchers are active and verified:
1. **Runner Subdirectory Launcher**:
   `C:\ADE-Isolated-Workspace\runner\start-secondary-runner.bat`
   `C:\ADE-Isolated-Workspace\runner\start-secondary-runner.ps1`
2. **Root Workspace Shortcut**:
   `C:\ADE-Isolated-Workspace\start-secondary-runner.bat`
   `C:\ADE-Isolated-Workspace\start-secondary-runner.ps1`
3. **Runner Configuration**:
   `C:\ADE-Isolated-Workspace\runner\runner-config.json`

---

## 3. Section 2 — Node.js Runtime Verification

An exhaustive audit of the Windows system environment confirmed that Node.js is accessible machine-wide:

1. **Deterministic Executable Path**:
   `C:\Program Files\nodejs\node.exe`
2. **Installed Version**:
   `v24.15.0` (Node.js 64-bit runtime with built-in `node:sqlite`)
3. **System Environment PATH**:
   Querying `HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Environment` confirmed that `C:\Program Files\nodejs\;` is registered in the Machine-Wide System PATH, automatically inherited by all new Windows users upon creation.
4. **NTFS File Permissions on `node.exe`**:
   - `NT AUTHORITY\Authenticated Users`: `Allow ReadAndExecute, Synchronize`
   - `BUILTIN\Users`: `Allow ReadAndExecute, Synchronize`
   - `NT AUTHORITY\SYSTEM` & `BUILTIN\Administrators`: `Allow FullControl`
   *Result*: Any standard user (including `ade-research-runner`) has full read and execute permissions.
5. **Deterministic Detection in Launchers**:
   Both `start-secondary-runner.bat` and `start-secondary-runner.ps1` explicitly check `C:\Program Files\nodejs\node.exe` first, falling back to `where node` via PATH. They do **not** rely on host NVM, user AppData, or altering `USERPROFILE`.

---

## 4. Section 3 — Staged Runtime Files Verification Table

All required runtime files were staged and tested via an automated verification probe (`scratch/verify_staged_deployment.ps1`):

| Verification Check | Target Path / Resource | Expected State | Actual Result | Status |
| :--- | :--- | :---: | :---: | :---: |
| **Workspace Directory** | `C:\ADE-Isolated-Workspace` | Directory exists | `True` | **PASS** |
| **Write & Read Access** | `C:\ADE-Isolated-Workspace\scratch\` | Create, read, and delete file | `True` | **PASS** |
| **Node.js Runtime** | `C:\Program Files\nodejs\node.exe` | Executes and reports version | `v24.15.0` | **PASS** |
| **Antigravity CLI Binary** | `C:\ADE-Isolated-Workspace\bin\agy.exe` | Executes and reports version | `1.5.16` | **PASS** |
| **Runner Daemon Bundle** | `C:\ADE-Isolated-Workspace\runner\startRunner.js` | Built standalone bundle | `20,935 bytes` | **PASS** |
| **Runner BAT Launcher** | `C:\ADE-Isolated-Workspace\runner\start-secondary-runner.bat` | Exists and executable | `True` | **PASS** |
| **Runner PS1 Launcher** | `C:\ADE-Isolated-Workspace\runner\start-secondary-runner.ps1` | Exists and executable | `True` | **PASS** |
| **Root BAT Launcher** | `C:\ADE-Isolated-Workspace\start-secondary-runner.bat` | Exists and executable | `True` | **PASS** |
| **Root PS1 Launcher** | `C:\ADE-Isolated-Workspace\start-secondary-runner.ps1` | Exists and executable | `True` | **PASS** |
| **Runner Config JSON** | `C:\ADE-Isolated-Workspace\runner\runner-config.json` | Valid configuration JSON | `True` | **PASS** |
| **Zero Credential Exposure** | `C:\ADE-Isolated-Workspace` (All recursive) | 0 OAuth/DPAPI files | `0 files found` | **PASS** |

---

## 5. Section 4 — Final Operator Execution Guide

The operational guide [WINDOWS_USER_B_BOOTSTRAP_GUIDE.md](file:///C:/Users/berto/Downloads/Portofolio/ADE%20CLI/agent-office/WINDOWS_USER_B_BOOTSTRAP_GUIDE.md) has been updated with exact, verified commands:

### Step 1: Create Account & Set ACLs (Run as Administrator in PowerShell)
```powershell
& "C:\Users\berto\Downloads\Portofolio\ADE CLI\agent-office\scripts\bootstrap-secondary-user.ps1"
```

### Step 2: Switch User & Initial Login
- Press `Win + L` $\rightarrow$ Switch User $\rightarrow$ Log in as **`ade-research-runner`**.
- This initializes `C:\Users\ade-research-runner\` and generates its unique DPAPI master key.

### Step 3: Interactive Secondary Google Authentication
Inside the `ade-research-runner` desktop session, open PowerShell or Terminal and run:
```cmd
"C:\ADE-Isolated-Workspace\bin\agy.exe"
```
- Sign in with your secondary Google account in the browser that opens.
- Exit the CLI session (`/exit` or `Ctrl+D Ctrl+D`).

### Step 4: Launch Secondary Runner Daemon
Inside the `ade-research-runner` desktop session, run:
```cmd
"C:\ADE-Isolated-Workspace\runner\start-secondary-runner.bat"
```
*(or double-click `"C:\ADE-Isolated-Workspace\start-secondary-runner.bat"`)*

---

## 6. Pre-Execution Sign-Off

All deployment-path and runtime dependencies are verified. The administrator bootstrap script is ready for operator execution.
