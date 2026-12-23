# ADE Headquarters — Real Windows Account Bootstrap Report
**Phase 6A.1: Authentication Audit & Local User Bootstrap Preparation**
*Timestamp: 2026-11-24*

---

## 1. Executive Summary

ADE Headquarters Phase 6A.1 establishes cryptographic and organizational isolation between multiple Google accounts on Windows 11. 

A thorough audit of the local system confirmed that Google Antigravity CLI (`agy.exe`) relies exclusively on Windows Data Protection API (DPAPI) and Windows Credential Manager under the target name `LegacyGeneric:target=gemini:antigravity`. 

Because DPAPI keys are bound to the Windows User SID, multiple worker processes executing under the primary account (`gilberto-pc\berto`) will **always** share the exact same Google credentials (`host-operator@example.com`). 

To achieve authentic isolation without mock simulations, an independent Windows security context (`ade-research-runner`) must be created. In strict compliance with security protocols, the system has **not** automatically modified or created local user accounts, but has prepared automated bootstrap scripts, launcher bundles, and fail-closed dispatch safeguards.

---

## 2. Phase 1 — Host User & Credential Audit

| Attribute | Host Execution Environment (User A) | Secondary Isolated Target (User B) |
| :--- | :--- | :--- |
| **Windows Username** | `gilberto-pc\berto` | `GILBERTO-PC\ade-research-runner` |
| **Windows User SID** | `S-1-5-21-2888991128-1713340394-1061009579-1001` | Dedicated unique SID (Post-bootstrap) |
| **Principal Source** | `MicrosoftAccount` (`host-operator@example.com`) | Local User Account |
| **Antigravity CLI Executable** | `C:\Users\berto\AppData\Local\agy\bin\agy.exe` (v1.5.16) | Shared or copied binary |
| **Credential Store** | `%APPDATA%\Microsoft\Credentials` (DPAPI User 1001) | Isolated `%APPDATA%\Microsoft\Credentials` (DPAPI User B) |
| **Credential Manager Target**| `LegacyGeneric:target=gemini:antigravity` | `LegacyGeneric:target=gemini:antigravity` (Independent) |
| **Authenticated Google ID** | `host-operator@example.com` | Secondary Google account (Interactive login) |
| **Runtime Profile ID** | `profile-host-default` | `profile-research-isolated` |
| **Runtime Status** | `online` (Verified via Credential Manager) | `offline` / `unavailable` (Fail-Closed) |

---

## 3. Local User Availability Check

Execution of `Get-LocalUser` on `gilberto-pc` revealed:
- `Administrator` (Built-in, Disabled)
- `berto` (Current host, Enabled)
- `CodexSandboxOffline` (Sandbox service account, Enabled, No profile directory)
- `CodexSandboxOnline` (Sandbox service account, Enabled, No profile directory)
- `DefaultAccount` / `Guest` / `WDAGUtilityAccount` / `WsiAccount` (Disabled/System)

**Result**: Dedicated account `ade-research-runner` is **not yet created**.

---

## 4. Prepared Artifacts & Infrastructure

The following assets have been authored and verified:

1. **Bootstrap Script (Elevated PowerShell)**:
   - Path: `agent-office/scripts/bootstrap-secondary-user.ps1`
   - Purpose: Verifies administrative elevation, prompts for secure password, creates `ade-research-runner`, configures shared workspace `C:\ADE-Isolated-Workspace`, and grants appropriate NTFS ACL permissions.

2. **Runner Launcher Scripts**:
   - Batch Path: `agent-office/scripts/start-secondary-runner.bat`
   - PowerShell Path: `agent-office/scripts/start-secondary-runner.ps1`
   - Purpose: Starts the daemon inside the secondary session on `127.0.0.1:4635` with token auth and auto-registers with Agent Office.

3. **Standalone Runner Bundle**:
   - Path: `agent-office/dist/runner/startRunner.js` (20.4 KB)
   - Built via esbuild with full Node.js 22+ support, eliminating external runtime build dependencies.

4. **Fail-Closed Verification**:
   - `GET /api/runtimes`: Correctly reports `profile-research-isolated` as `offline` / `unavailable` when the secondary runner is not running.
   - `POST /api/tasks`: Rejects dispatch to `profile-research-isolated` with `UNVERIFIED_ACCOUNT_DISPATCH_REJECTED` and prevents silent fallback to host credentials.

5. **Step-by-Step Operator Guide**:
   - Path: `agent-office/WINDOWS_USER_B_BOOTSTRAP_GUIDE.md`

---

## 5. Required Operator Actions to Complete Verification

1. **Run Elevated Bootstrap**:
   Execute `scripts\bootstrap-secondary-user.ps1` in an Administrator PowerShell window.
2. **Switch User & Login**:
   Switch to `ade-research-runner` to generate the Windows profile and DPAPI master key.
3. **Log in to Secondary Google Account**:
   Run `agy auth login` in that user session.
4. **Launch Runner Daemon**:
   Execute `scripts\start-secondary-runner.bat`.
5. **Resume in ADE Headquarters**:
   Agent Office will automatically detect and verify the runner, enabling dual-account execution tests.
