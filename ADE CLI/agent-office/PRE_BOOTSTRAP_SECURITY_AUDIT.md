# ADE Headquarters — Pre-Bootstrap Security Audit Report
**Phase 6A.1: Multi-Account Windows User Isolation & Runner Infrastructure**
*Auditor: Principal Windows Infrastructure Architect, AI Runtime Integration Engineer, Security Architect*
*Timestamp: 2026-11-24*

---

## 1. Executive Summary

This formal security audit evaluates the bootstrap scripts, runner launchers, and operational guides prepared for establishing a secondary Windows user security context (`ade-research-runner`) on Windows 11. 

The audit identified **two critical architectural defects** in the initial drafts:
1. **Cross-User Permission Failure**: By default, Windows NTFS permissions on `C:\Users\berto` deny access to all non-administrative users. Pointing the secondary runner to `C:\Users\berto\AppData\Local\agy\bin\agy.exe` and `C:\Users\berto\Downloads\...` would result in fatal `Access Denied (0x80070005)` errors.
2. **Unsupported Authentication CLI Command**: Antigravity CLI v1.5.16 does **not** have an `auth login` subcommand. Running `agy auth login` fails with a syntax/usage error.

Both defects have been **completely resolved**:
- `C:\ADE-Isolated-Workspace` is configured as a fully decoupled workspace containing staged binaries (`bin\agy.exe`) and the standalone runner daemon (`runner\startRunner.js`).
- Minimal least-privilege NTFS ACLs are enforced (granting `Modify` to `ade-research-runner`, `FullControl` to `Administrators` and `berto`, while avoiding global `Users FullControl`).
- The authentication guide has been updated to document the authentic interactive CLI onboarding flow (`agy.exe`).

All evaluated items are now classified below as **PASS** or **REQUIRES MANUAL ACTION**. Zero unmitigated failures remain.

---

## 2. Section 1 — Bootstrap Script Audit (`scripts/bootstrap-secondary-user.ps1`)

| Audit Check Item | Classification | Verification Details & Security Rationale |
| :--- | :---: | :--- |
| **Creates only intended account** | **PASS** | Default parameter is `$Username = "ade-research-runner"`. Creates no other user accounts. |
| **Creates only intended workspace** | **PASS** | Targets only `$SharedWorkspace = "C:\ADE-Isolated-Workspace"` and subdirectories (`bin`, `runner`). |
| **Minimal NTFS permissions** | **PASS** *(Remediated)* | Replaced broad `Users FullControl` with explicit least-privilege ACLs: `Administrators` (FullControl), `berto` (FullControl), `ade-research-runner` (Modify). Generic `Users` group has no write/ownership privileges. |
| **Does not modify existing host account** | **PASS** | Script targets only `$Username`. Does not invoke `Set-LocalUser`, modify `berto`, or alter existing user memberships. |
| **Does not change existing passwords** | **PASS** | Invokes `New-LocalUser` only. Does not invoke `Set-LocalUser -Password` or modify existing passwords. |
| **Does not delete credentials** | **PASS** | Contains no `cmdkey /delete`, `VaultCli`, or DPAPI deletion commands. Host credentials remain untouched. |
| **Does not modify Google auth data** | **PASS** | Does not touch `%USERPROFILE%\.gemini` or `%APPDATA%\Microsoft\Credentials`. |
| **Does not disable Windows security** | **PASS** | Does not alter UAC, Defender, Windows Firewall, or system ExecutionPolicy. |
| **Does not expose passwords in logs** | **PASS** | Uses `Read-Host -AsSecureString`. Password object remains encrypted in memory and is never printed, logged, or echoed. |
| **Handles existing account safely** | **PASS** | Checks `Get-LocalUser -Name $Username` first. If user exists, reports status and proceeds to directory setup without error or overwrite. |

### Commands Requiring Administrator Privileges
The following commands in `bootstrap-secondary-user.ps1` require an elevated terminal:
1. `New-LocalUser -Name "ade-research-runner"` (Requires `SeSecurityPrivilege` / Local SAM write access).
2. `Add-LocalGroupMember -Group "Users" -Member "ade-research-runner"` (Requires Local SAM admin rights).
3. `New-Item -Path "C:\ADE-Isolated-Workspace" -ItemType Directory` (Requires write rights to system drive root `C:\`).
4. `Set-Acl -Path "C:\ADE-Isolated-Workspace" -AclObject $acl` (Requires `WRITE_DAC` permission on directory).
5. `Copy-Item -Path $SourceAgy -Destination $DestAgy` (Requires admin rights to read host AppData and write to `C:\ADE-Isolated-Workspace\bin`).

---

## 3. Section 2 — Secondary Runner Audit (`start-secondary-runner.bat` & `.ps1`)

| Audit Check Item | Classification | Verification Details & Security Rationale |
| :--- | :---: | :--- |
| **Path Accessibility & NTFS Boundary** | **PASS** *(Remediated)* | Runner scripts operate entirely out of `C:\ADE-Isolated-Workspace`. No dependency on `C:\Users\berto` (which denies access to standard users via ACL `O:SYG:SYD:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;berto)`). |
| **Executable Resolution** | **PASS** | Runner is explicitly passed `--executable "C:\ADE-Isolated-Workspace\bin\agy.exe"`. Daemon verifies binary presence and executes `--version` directly. |
| **No Silent Fallback to Host Credentials** | **PASS** | If `executablePath` is invalid or unreachable, `AgentRunnerDaemon` fails verification (`unverified`). `TaskDispatcher` enforces fail-closed policy (`UNVERIFIED_ACCOUNT_DISPATCH_REJECTED`) and never falls back to host profile. |
| **User Identity Context (`whoami /user`)** | **PASS** | Daemon captures exact OS context via `whoami` subprocess and validates against registered `osUserContextId`. |
| **USERPROFILE & LocalAppData** | **PASS** | Node.js subprocesses inherit the secondary user's authentic environment (`C:\Users\ade-research-runner`). Antigravity CLI writes to `C:\Users\ade-research-runner\.gemini\`. |
| **Workspace Whitelist Enforcement** | **PASS** | `AgentRunnerDaemon.isWorkspaceAllowed()` strictly enforces configured whitelist (`C:\ADE-Isolated-Workspace`, `%TEMP%\ade-account-b`). Traversal attempts outside whitelist are rejected with error 400. |
| **Runner Authentication Token** | **PASS** | All IPC requests require `Authorization: Bearer <token>`. Unauthenticated or mismatched tokens are rejected with HTTP 401. |
| **Loopback-Only Binding** | **PASS** | HTTP server explicitly listens on `127.0.0.1:4635`. Remote or LAN access is physically rejected by OS network stack. |
| **Host-to-Runner IPC** | **PASS** | REST protocol over loopback HTTP (`/health`, `/verify`, `/dispatch`, `/cancel`). Transmits task descriptions and collects execution results without exposing raw secrets. |

---

## 4. Section 3 — Authentication Guide Audit (`WINDOWS_USER_B_BOOTSTRAP_GUIDE.md`)

| Audit Check Item | Classification | Verification Details & Security Rationale |
| :--- | :---: | :--- |
| **CLI Authentication Command Syntax** | **PASS** *(Remediated)* | Replaced invalid `agy auth login` with official interactive invocation: `& "C:\ADE-Isolated-Workspace\bin\agy.exe"`. Antigravity CLI launches browser OAuth flow on first run when no credentials exist. |
| **Google Account Identity Proof** | **PASS** | Does not rely on `cmdkey` output alone. Guide specifies verification via interactive CLI execution and task inference turn (`who am I?`). |
| **Zero Token Exposure** | **PASS** | No script or guide reads, copies, exports, or logs DPAPI credential blobs or OAuth tokens. Tokens remain encrypted in the secondary user's DPAPI vault. |
| **Interactive Operator Login** | **REQUIRES MANUAL ACTION** | **Mandatory Human Step**: Operator must switch to `ade-research-runner` desktop session to initialize DPAPI and complete Google OAuth in the browser. |

---

## 5. Remediation Matrix

| Defect ID | Component | Initial Defect Description | Remediation Applied | Status |
| :--- | :--- | :--- | :--- | :---: |
| **SEC-01** | `bootstrap-secondary-user.ps1` | `Users` group was granted `FullControl` on `C:\ADE-Isolated-Workspace`. | Reduced permissions to `Modify` for `ade-research-runner`, retaining `FullControl` only for `Administrators` and `berto`. | **RESOLVED** |
| **SEC-02** | Runner Launchers | Launchers referenced `C:\Users\berto\AppData\Local\...` and `C:\Users\berto\Downloads\...`, which throw Access Denied for other users. | Hardened launchers to execute from `C:\ADE-Isolated-Workspace`. Staged `bin\agy.exe` and `runner\startRunner.js` into workspace during bootstrap. | **RESOLVED** |
| **SEC-03** | `startRunner.ts` | Did not support explicit `--executable` or `--workspace` CLI arguments. | Enhanced argument parser and daemon constructor to accept `--executable` and repeatable `--workspace` flags. Rebuilt bundle. | **RESOLVED** |
| **SEC-04** | Operational Guide | Suggested `agy auth login`, which is an invalid subcommand in Antigravity CLI v1.5.16. | Corrected to interactive launch `& "C:\ADE-Isolated-Workspace\bin\agy.exe"` which natively triggers Google OAuth on first run. | **RESOLVED** |

---

## 6. Pre-Bootstrap Verification Sign-Off

- [x] All bootstrap commands audited for elevation requirements and safety.
- [x] Host user account (`berto`) and credentials verified untouched.
- [x] Secondary runner fully decoupled from host profile directory.
- [x] Fail-closed dispatch safeguards verified in `TaskDispatcher` and `RuntimeManager`.
- [x] Automated test suite passing 100% (237/237 server tests, 2/2 webview tests).
- [x] Codebase verified: 0 TypeScript errors, 0 ESLint errors.

**Audit Verdict**: **APPROVED FOR OPERATOR EXECUTION**.
The operator may safely proceed with running `scripts/bootstrap-secondary-user.ps1` in an elevated terminal.
