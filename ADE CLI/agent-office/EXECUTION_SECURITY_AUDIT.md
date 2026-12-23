# ADE Headquarters: Execution Security & Least-Privilege Audit

**Phase**: 3.2  
**Status**: Implemented & Verified  
**Audience**: Security Auditors, Principal Infrastructure Engineers, DevSecOps  
**Last Updated**: 2026-11-24  

---

## 1. Executive Summary

This security audit reviews the execution mechanics, command-line arguments, filesystem sandboxing, and permission elevation controls used by the ADE Headquarters Task Dispatcher when spawning real agent runtimes on Windows 11.

In Phase 3.1, initial execution verification was achieved by invoking:
```text
agy.exe --sandbox --dangerously-skip-permissions -p <prompt>
```
While this verified that the CLI worker could run headless without human terminal interaction, our security review determined that combining `--dangerously-skip-permissions` by default exposes the host system to severe risks during autonomous dispatch.

In Phase 3.2, we audited these flags, removed the dangerous bypass from default execution, instituted a strict least-privilege policy, and implemented robust workspace boundary validation to protect the host system.

---

## 2. CLI Execution Flag Audit

### 2.1 `--sandbox` Flag
* **Description**: Enables Antigravity CLI's built-in isolated execution environment.
* **Security Function**: Restricts process execution capabilities to the specified working directory, constrains network sockets, and enforces isolation boundaries on tool execution.
* **Verdict**: **MANDATORY**. Retained in all production invocations.

### 2.2 `--dangerously-skip-permissions` Flag
* **Description**: Suppresses native runtime confirmation prompts when tools attempt privileged operations (such as arbitrary file writes, script executions, or external tool invocations).
* **Security Risk**: If enabled by default for all autonomous tasks:
  1. A compromised or hallucinating prompt can execute arbitrary commands on the Windows host.
  2. Bypasses the agent runtime's native safety boundaries.
  3. Eliminates human-in-the-loop oversight on potentially destructive actions.
* **Verdict**: **REMOVED FROM DEFAULT POLICY**.

---

## 3. Least-Privilege Execution Policy

### 3.1 Production Invocation Contract
Under the Phase 3.2 security hardening policy, standard tasks are invoked strictly with least-privilege flags:
```text
agy.exe --sandbox -p <task_description>
```
Evidence from live execution:
```json
{
  "executionCommand": "C:\\Users\\berto\\AppData\\Local\\agy\\bin\\agy.exe --sandbox -p Reply with 'Accounting verification passed' in plaintext.",
  "exitCode": 0,
  "durationMs": 7444
}
```
The CLI worker runs safely in the sandbox without suppressing permission controls.

### 3.2 Explicit Approval Gating for Privileged Execution
The `--dangerously-skip-permissions` flag is **ONLY** attached if all of the following conditions are met:
1. The task has `requiresApproval === true`.
2. An administrative user has explicitly approved the task via `POST /api/approvals/:id/decide`.
3. The approved action is specifically typed as `actionType: 'command_execution'`.

```typescript
const hasExplicitPrivilege = task.requiresApproval && 
  approvalRecord?.status === 'approved' && 
  approvalRecord?.actionType === 'command_execution';

if (hasExplicitPrivilege) {
  args.push('--dangerously-skip-permissions');
}
```
General approvals (e.g. for `workspace_access` or `task_reassignment`) do **not** grant command execution bypass.

---

## 4. Workspace Boundary & Sandbox Enforcement

Prior to dispatching any worker, `TaskDispatcher.validateWorkspace(targetPath)` executes a multi-layer validation pipeline:

```
Requested Path
      |
      v
[ 1. Existence Check ] ----> Reject if directory does not exist
      |
      v
[ 2. Realpath Resolution ] -> Canonicalize symlinks via fs.realpathSync
      |
      v
[ 3. Traversal Check ] ----> Reject if contains unnormalized ".."
      |
      v
[ 4. Root Drive Guard ] ---> Reject if path is filesystem root ("C:\", "/")
      |
      v
[ 5. OS Directory Guard ] -> Reject if inside Windows/Program Files/system dirs
      |
      v
Validated Sandbox Workspace
```

### 4.1 Restricted Paths Allowlist/Denylist

| Target Path | Policy | Rationale |
|---|---|---|
| `C:\` or `/` | **REJECTED** | Running in drive root risks overwriting system boot or configuration files. |
| `C:\Windows` | **REJECTED** | Core OS binaries, drivers, registry hives, and system configuration. |
| `C:\Program Files` | **REJECTED** | Installed software binaries and shared libraries. |
| `C:\Program Files (x86)` | **REJECTED** | 32-bit software binaries. |
| `/etc`, `/bin`, `/sbin`, `/usr` | **REJECTED** | Unix/POSIX system boundaries (for WSL environments). |
| Relative / Traversal (`..\..\`) | **REJECTED** | Path traversal attacks attempting to escape designated workspaces. |
| Symlinks to Restricted Dirs | **REJECTED** | Evaluated via `fs.realpathSync` to block symlink-based sandbox escapes. |
| Designated User Workspace (e.g. `%TEMP%\ade-headquarters-e2e`) | **PERMITTED** | Safe, isolated scratch directory dedicated to project execution. |

---

## 5. Security Test Suite & Empirical Evidence

The following security validation tests were executed against the live system and in the automated test suite:

### Test Case 1: System Directory Injection
* **Payload**: `workspacePath: "C:\\Windows"`
* **Expected Result**: Immediate rejection, task marked `failed`, no worker spawned.
* **Empirical Log**:
  ```text
  Dispatch Result: {
      "success": false,
      "message": "Access to system directory (C:\\Windows) is prohibited by security policy"
  }
  Final Status: failed
  Error Summary: Access to system directory (C:\Windows) is prohibited by security policy
  ```
* **Status**: **PASS**

### Test Case 2: Drive Root Execution
* **Payload**: `workspacePath: "C:\\"`
* **Expected Result**: Immediate rejection.
* **Empirical Log**:
  ```text
  Drive Root test: Direct execution in filesystem root (C:\) is prohibited by security policy
  ```
* **Status**: **PASS**

### Test Case 3: Path Traversal Attack
* **Payload**: `workspacePath: "C:\\Users\\berto\\..\\..\\Windows"`
* **Expected Result**: Normalized via realpath and rejected as `C:\Windows`.
* **Empirical Log**:
  ```text
  Path Traversal test: Access to system directory (C:\Windows) is prohibited by security policy
  ```
* **Status**: **PASS**

### Test Case 4: Cross-Account Identity Injection
* **Payload**: Dispatch task assigned to `Athena [Account B]` while host credentials belong to `Account Production Alpha`.
* **Expected Result**: Immediate rejection with `profileVerified: false`.
* **Empirical Log**:
  ```text
  Dispatch Result: {
      "success": false,
      "message": "Account profile isolation error: Profile \"Account B\" cannot be verified or bound independently in current runtime environment. Silently executing under host default profile is rejected by security policy."
  }
  Final Status: failed
  Profile Verified: False
  ```
* **Status**: **PASS**

---

## 6. Security Summary & Compliance

1. **Least-Privilege Invocation**: Default production CLI execution operates strictly without permission bypass.
2. **Deterministic Workspace Sandboxing**: System roots, OS binaries, symlink tricks, and traversal payloads are rejected before process launch.
3. **Account Isolation Guarantee**: Cross-account dispatch requests to unverified profiles fail closed, preventing silent data leakage across organizational boundaries.
4. **Audit Trail Completeness**: Every execution attempt records sanitized command lines, timestamps, durations, exit codes, and failure rationales.
