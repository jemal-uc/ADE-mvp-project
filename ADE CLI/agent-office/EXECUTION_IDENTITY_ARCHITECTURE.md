# ADE Headquarters: Execution Identity & Account Isolation Architecture

**Phase**: 3.2  
**Status**: Implemented & Verified  
**Audience**: Principal Architects, Security Engineers, AI Infrastructure Specialists  
**Last Updated**: 2026-11-24  

---

## 1. Executive Summary

In Phase 3.1, ADE Headquarters verified end-to-end task execution by spawning real Antigravity CLI (`agy.exe`) workers. However, Phase 3.1 revealed two critical architectural hazards:
1. **PID Conflation**: The long-running resident IDE process PID (`residentPid`) was presented in telemetry alongside the transient spawned CLI execution process PID (`workerPid`), creating confusion regarding process boundaries and resource consumption.
2. **Account Leakage Hazard**: Agent identities in the virtual office display simulated department profiles (e.g., `Account B`, `Account C`), while the underlying host runtime (`agy.exe`) is bound to a single active Google OAuth login session. Silently executing a task assigned to "Account B" using Account A's credentials constitutes a severe security and compliance violation.

Phase 3.2 establishes a hardened **Execution Identity & Account Isolation Architecture** that decouples resident processes from execution workers, transparently models profile capabilities, enforces least privilege, and guarantees that unsupported cross-account dispatch is rejected with zero credential leakage.

---

## 2. Core Identity Separation Model

ADE Headquarters explicitly decouples the following execution identity concepts:

```
+-------------------------------------------------------------------------------+
|                             LOGICAL IDENTITY                                  |
|                                                                               |
|  agentId: "Atlas Supreme" (Persistent logical persona / team role)            |
|  instanceId: "ade-antigravity-2556-mwthvw2y" (Registered discovery instance)  |
+-------------------------------------------------------------------------------+
                                      |
         +----------------------------+----------------------------+
         |                                                         |
         v                                                         v
+------------------------------------+   +------------------------------------+
|        RESIDENT ENVIRONMENT        |   |         EXECUTION WORKER           |
|                                    |   |                                    |
|  residentPid: 2556                 |   |  workerPid: 20488                  |
|  Role: Antigravity IDE daemon      |   |  Role: Ephemeral CLI turn worker   |
|  Lifecycle: Long-running desktop   |   |  Lifecycle: Dispatched per task    |
|  Monitored by: WMI process polling |   |  Monitored by: TaskDispatcher      |
|  Desk Status: Seated in Office     |   |  Exit: Closed upon task completion |
+------------------------------------+   +------------------------------------+
                                      |
                                      v
+-------------------------------------------------------------------------------+
|                             EXECUTION ATTEMPT                                 |
|                                                                               |
|  executionId: "exec-mwu5finm-cvub" (Unique UUID per run attempt)             |
|  executionProfileId: "Account Production Alpha" (Requested profile target)    |
|  profileVerified: true | false (Verified by runtime credential check)         |
|  durationMs: 7444 (Accurate runtime duration, decoupled from resident uptime) |
+-------------------------------------------------------------------------------+
```

### 2.1 Identity Definition Contract

| Field | Type | Description |
|---|---|---|
| `agentId` | `string` | The persistent logical persona name (e.g. "Atlas Supreme", "Athena"). |
| `instanceId` | `string` | Stable instance identifier assigned by the ADE discovery engine (e.g. `ade-antigravity-2556-mwthvw2y`). |
| `residentPid` | `number` | Process ID of the resident Antigravity IDE / parent daemon seated at a virtual desk. Never conflated with execution PIDs. |
| `workerPid` | `number` | Process ID of the spawned CLI child process (`agy.exe`) actively executing the assigned task turn. |
| `currentExecutionId` | `string` | Unique identifier generated for the active or latest dispatch attempt. |
| `executionProfileId` | `string` | Profile identifier or display label associated with the execution target. |
| `profileVerified` | `boolean` | `true` if and only if the profile is backed by verified active host runtime credentials; `false` if unverified. |
| `executionHistory` | `ADETaskExecution[]` | Immutable audit log of all execution attempts for the task. |

---

## 3. Multi-Account Execution Binding & Limitations

### 3.1 Investigation of Antigravity CLI Profile Mechanics

An in-depth investigation of Antigravity CLI (`agy.exe` v1.5.14) on Windows revealed the following operational realities:

1. **Host-Level Singleton Authentication**:
   - `agy.exe` stores authentication state globally in `%LOCALAPPDATA%\Google\Antigravity` and the user profile directory.
   - Authentication tokens are tied to the host's active Google OAuth session (`installation_id`, `antigravity_state.pbtxt`, Windows DPAPI credential vault).
   - There are **no command-line flags** (such as `--profile`, `--account`, or `--auth-token`) allowing per-turn selection of different Google accounts during a single CLI command execution.
2. **Discovery Profiles vs. OS Credentials**:
   - The `profileLabel` field in `ADEAgentIdentity` (e.g., `Account B`, `Account C`, `Account Personal`) represents logical role categorization and metadata derived from agent configuration.
   - These labels do not represent independent OS-level credentials or isolated OAuth profiles.
3. **Security Hazard of Implicit Execution**:
   - If a user assigns a task to `Athena [Account B]` expecting it to execute under Account B, but `agy.exe` executes under the default `Account Production Alpha` profile, data from Account A could be accessed or committed under the wrong identity.

### 3.2 Enforcement Policy: Explicit Profile Verification

To maintain security integrity and avoid false assurances:
- **Verified Host Profiles**: Tasks targeting the active host profile (`Account Production Alpha`, `host-default`, `default`, `Account A`) are marked `profileVerified: true` and permitted to execute.
- **Unverified Secondary Profiles**: Tasks targeting secondary or unverified accounts (`Account B`, `Account C`, `personal`, etc.) are explicitly blocked at the dispatch layer:
  ```typescript
  if (!isVerified) {
    const errorMsg = `Account profile isolation error: Profile "${requestedProfile}" cannot be verified or bound independently in current runtime environment. Silently executing under host default profile is rejected by security policy.`;
    taskManager.updateTask(taskId, {
      status: 'failed',
      profileVerified: false,
      errorSummary: errorMsg,
    });
    return { success: false, message: errorMsg };
  }
  ```
- **Zero Fake Claims**: The UI badge clearly distinguishes `(Verified)` in emerald from `(Unverified)` in amber, transparently educating operators on runtime capabilities.

---

## 4. Execution Accounting & Audit History

Every execution attempt is captured as an immutable `ADETaskExecution` record within the task's `executionHistory` array:

```typescript
export interface ADETaskExecution {
  executionId: string;
  taskId: string;
  agentId?: string;
  instanceId?: string;
  residentPid?: number;
  workerPid?: number;
  executionProfileId: string;
  profileVerified: boolean;
  runtime: AgentRuntime;
  workspacePath: string;
  startedAt: string;
  completedAt?: string;
  durationMs?: number;
  exitCode?: number;
  status: 'running' | 'completed' | 'failed' | 'cancelled' | 'timed_out';
  resultSummary?: string;
  errorSummary?: string;
  artifacts: string[];
  executionCommand?: string;
}
```

### 4.1 Duration Calculation Decoupling
- **Resident Process Uptime**: Reflects how long the IDE process has been running on the Windows host (hours or days).
- **Execution Duration**: Calculated strictly as `Math.max(0, new Date(completedAt).getTime() - new Date(startedAt).getTime())` for the specific CLI execution turn (typically 5–15 seconds).
- `durationMs` is persisted on both the individual execution record and the root `task.durationMs` attribute for immediate UI inspection.

---

## 5. UI Integration in Task Detail Drawer

The Task Detail Drawer (`TaskCommandCenter.tsx`) renders the decoupled identity architecture:

1. **Execution Identity Grid**:
   - **Logical Agent**: Displays persistent persona name (`Atlas Supreme`).
   - **Resident Process**: Displays `PID 2556` with an "IDE Daemon" indicator.
   - **Execution Worker**: Displays `PID 20488` (or "Idle / Exited" when inactive).
   - **Runtime Provider**: Displays runtime engine (`antigravity`).
   - **Account Profile**: Displays profile ID with a `(Verified)` or `(Unverified)` status pill.
   - **Current Execution ID**: Displays unique run UUID.
   - **Workspace Directory**: Displays validated absolute path.
2. **Audit History Table**:
   - Tabular history of all historical runs for the task showing `Execution ID`, `Worker PID`, `Status`, `Duration`, and `Artifacts`.

---

## 6. Verification Status

| Dimension | Verification Target | Test Method | Result |
|---|---|---|---|
| **Identity Separation** | `residentPid` (2556) != `workerPid` (20488) | Real CLI dispatch test | **PASS** |
| **Profile Isolation** | Reject `Account B` dispatch requests | REST API dispatch test | **PASS** (Blocked) |
| **Verified Profile** | Permit `Account Production Alpha` | REST API dispatch test | **PASS** (Dispatched) |
| **Duration Tracking** | Decoupled turn duration calculation | Real execution timing | **PASS** (7444 ms) |
| **Audit Log** | Persistent historical execution records | Multi-run task inspection | **PASS** |
