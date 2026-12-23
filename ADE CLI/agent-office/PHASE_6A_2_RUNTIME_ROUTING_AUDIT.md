# ADE Headquarters — Phase 6A.2: Runtime-Aware Scheduler Routing Audit
**Objective**: Deep read-only architectural audit of the task-routing pipeline to evaluate whether ADE Headquarters can reliably dispatch missions to `profile-research-isolated`.
**Auditor**: Principal Multi-Agent Systems Architect, AI Runtime Infrastructure Engineer, Windows Security Architect.
**Date**: 2026-11-24
**Verdict**: **PARTIAL (CRITICAL ROUTING GAP IN UI & SCHEDULER)**

---

## 1. Executive Summary

ADE Headquarters Phase 6A established an isolated runner daemon on Windows 11 (`gilberto-pc\ade-research-runner` on `http://127.0.0.1:4635`) and verified fail-closed dispatch security. 

However, a deep, end-to-end audit of the task-routing pipeline reveals that **it is currently impossible for a human operator or the automatic scheduler to dispatch a mission to `profile-research-isolated` through normal operational flows**. 

### Primary Findings:
1. **UI Layer**: The **Create New Mission** form in `TaskCommandCenter.tsx` completely lacks any field or selector for `requiredRuntimeProfileId`. The **Assign Specific Agent** dropdown relies solely on ephemeral sprite characters in `officeState.characters` (canvas sprites) rather than persistent database agents, and only passes `assignedInstanceId`.
2. **Scheduler Layer**: `findEligibleAgents()` in `taskManager.ts` scores candidates by Department, Role, Runtime Provider (e.g. `'antigravity'`), and Workload. It **completely ignores** runtime profiles, runner online status, and runtime verification status.
3. **Binding & Ambiguity Layer**: Athena is registered in SQLite as associated with **both** `profile-host-default` and `profile-research-isolated`. However, Athena's active OS process (PID 5916) reports `profile_label = "Account Production Alpha"`. Because `resolveProfileBinding()` matches on `agent.profileLabel` and never inspects `profile.associated_agent_ids`, **any task assigned to Athena automatically and unconditionally resolves to `profile-host-default` (Host Machine)**.
4. **Dispatcher Layer**: If (and only if) a task is created programmatically with `requiredRuntimeProfileId: "profile-research-isolated"`, `TaskDispatcher` successfully routes to `http://127.0.0.1:4635/dispatch`.
5. **Fail-Closed Security**: **PASS**. Security safeguards prevent cross-account leakage; an unverified secondary profile or an offline runner daemon rejects dispatch with `UNVERIFIED_ACCOUNT_DISPATCH_REJECTED` or `RUNNER_COMMUNICATION_FAILED` and never silently falls back to host credentials.

---

## 2. Architecture & End-to-End Routing Flow

```mermaid
flowchart TD
    subgraph UI ["1. UI Layer (TaskCommandCenter.tsx)"]
        A["User Opens Task Command Center"] --> B{"Assign Specific Agent Dropdown"}
        B -->|Only reads officeState.characters| C["Lists (Auto-Schedule) + Sprite Instances"]
        C --> D["User Submits Mission"]
        D -->|Payload: title, dept, role, priority, assignedInstanceId| E["POST /api/tasks (createTask)"]
        note1["GAP: requiredRuntimeProfileId is OMITTED"] -.-> D
    end

    subgraph TM ["2. Task Manager & Scheduler (taskManager.ts)"]
        E --> F["TaskManager.createTask()"]
        F --> G["Task queued: requiredRuntimeProfileId = undefined"]
        G --> H["TaskDispatcher.dispatchTask()"]
        H --> I{"Is agent assigned?"}
        I -->|No: Auto-Schedule| J["TaskManager.findEligibleAgents()"]
        J -->|Matches Dept, Role, Provider, Workload| K["Picks Athena (PID 5916)"]
        I -->|Yes: Manual| K
        note2["GAP: findEligibleAgents ignores runtime profiles"] -.-> J
    end

    subgraph TD ["3. Dispatcher & Profile Resolution (taskDispatcher.ts)"]
        K --> L["TaskDispatcher.resolveProfileBinding()"]
        L --> M{"Is task.requiredRuntimeProfileId set?"}
        M -->|No| N{"Inspect agent.profileLabel"}
        N -->|Label = 'Account Production Alpha'| O["Matches profile-host-default!"]
        note3["FLAW: Athena bound to BOTH profiles in DB, but profileLabel forces profile-host-default!"] -.-> N
        O --> P["Execution Profile: profile-host-default"]
        P --> Q["Host Subprocess Spawn: C:\\Users\\berto\\...\\agy.exe"]
    end

    subgraph Secondary ["4. Isolated Runner (Intended Path)"]
        M -->|If explicitly forced in API| R["profile-research-isolated"]
        R --> S["Loopback HTTP: http://127.0.0.1:4635/dispatch"]
        S --> T["Runner Daemon (gilberto-pc\\ade-research-runner)"]
        T --> U["Isolated Subprocess: C:\\ADE-Isolated-Workspace\\bin\\agy.exe"]
    end
```

---

## 3. Source File and Function References

| Subsystem | Source File | Line Numbers | Responsible Function / Component | Audit Role |
| :--- | :--- | :---: | :--- | :--- |
| **Webview UI** | `webview-ui/src/components/TaskCommandCenter.tsx` | 40–48 | Component state hooks | Form inputs (missing `requiredRuntimeProfileId`) |
| **Webview UI** | `webview-ui/src/components/TaskCommandCenter.tsx` | 50–63 | `availableAgents = useMemo(...)` | Populates agent dropdown from visual canvas sprites |
| **Webview UI** | `webview-ui/src/components/TaskCommandCenter.tsx` | 93–117 | `handleCreateTask()` | Emits `createTask` event without runtime profile |
| **Webview UI** | `webview-ui/src/components/TaskCommandCenter.tsx` | 708–723 | `<select>` JSX rendering | Renders `(Auto-Schedule by Scheduler)` and sprites |
| **Server API** | `standalone/server.ts` | 380–385, 2141–2146 | `createTask` request handler | Passes raw JSON to `taskManager.createTask()` |
| **Task Manager** | `server/src/taskManager.ts` | 234–335 | `createTask()` | Initializes `ADETask` record |
| **Scheduler** | `server/src/taskManager.ts` | 507–600 | `findEligibleAgents()` | Scoring algorithm (Department, Role, Provider, Workload) |
| **Dispatcher** | `server/src/taskDispatcher.ts` | 88–161 | `dispatchTask()` | Orchestrates candidate lookup and execution |
| **Dispatcher** | `server/src/taskDispatcher.ts` | 263–319 | `resolveProfileBinding()` | Resolves `profileId` and runner endpoint |
| **Dispatcher** | `server/src/taskDispatcher.ts` | 324–520 | `executeWorker()` | Evaluates profile and branches to host or runner |
| **Dispatcher** | `server/src/taskDispatcher.ts` | 735–843 | `dispatchToRunner()` | Sends HTTP POST `/dispatch` to loopback runner daemon |
| **Runner Daemon**| `server/src/runner/agentRunner.ts` | 205–395 | `executeTask()` | Spawns isolated `agy.exe` inside secondary user context |

---

## 4. Deep-Dive: Scheduler Candidate Selection Algorithm

The scheduling logic is implemented in `TaskManager.findEligibleAgents()` (`server/src/taskManager.ts:507-600`):

```ts
// server/src/taskManager.ts:524-597
for (const agent of availableAgents) {
  let score = 100;
  const reasons: string[] = [];
  let eligible = true;

  // 1. Availability check: Process must be running
  if (agent.processId <= 0) {
    eligible = false;
    score -= 100;
  }

  // 2. Department matching (+30 match, -40 mismatch)
  if (task.requiredDepartment) {
    if (agent.department.toLowerCase() === task.requiredDepartment.toLowerCase()) score += 30;
    else score -= 40;
  }

  // 3. Role matching (+25 match, -20 mismatch)
  if (task.requiredRole) {
    if (agent.role.toLowerCase() === task.requiredRole.toLowerCase()) score += 25;
    else score -= 20;
  }

  // 4. Runtime compatibility (+20 match, -80 mismatch)
  if (task.requiredRuntime) {
    if (agent.runtime.toLowerCase() === task.requiredRuntime.toLowerCase()) score += 20;
    else { eligible = false; score -= 80; }
  }

  // 5. Workload penalty (-15 per active task, +10 for zero workload)
  ...
  // 6. Workspace compatibility (+20 if paths match)
  ...
}
```

### Critical Scheduler Deficiencies:
1. **No Runtime Profile Awareness**: The algorithm compares `task.requiredRuntime` against `agent.runtime` (e.g. `'antigravity'`). It **does not check** `task.requiredRuntimeProfileId`.
2. **Ignores Database Profile Associations**: It does not query `runtime_profiles.associated_agent_ids`.
3. **No Runner Health Check**: It does not verify whether the candidate's runtime profile is `online` or `offline`.
4. **No Verification Check**: It does not verify whether the candidate's runtime profile has `verificationStatus === 'verified'`.

---

## 5. Duplicate Athena Binding Analysis

An inspection of the SQLite database (`%USERPROFILE%\.agent-office\ade-headquarters.db`) reveals:

```json
// SELECT runtime_profile_id, display_label, associated_agent_ids FROM runtime_profiles
[
  {
    "runtime_profile_id": "profile-host-default",
    "display_label": "Host Default (Account Production Alpha)",
    "associated_agent_ids": "[\"Atlas Supreme\",\"Athena\",\"Apollo\"]"
  },
  {
    "runtime_profile_id": "profile-research-isolated",
    "display_label": "Secondary Isolated Runner (Research)",
    "associated_agent_ids": "[\"Athena\"]"
  }
]
```

And in `agent_instances`:
```json
// SELECT instance_id, agent_id, process_id, profile_label FROM agent_instances WHERE agent_id = 'Athena'
{
  "instance_id": "ade-antigravity-5916-mwthvw32",
  "agent_id": "Athena",
  "process_id": 5916,
  "profile_label": "Account Production Alpha",
  "status": "active"
}
```

### The Conflict & Routing Failure:
1. In `RuntimeManagerModal.tsx`, Athena is displayed with badge tags under **both** profiles.
2. In `taskDispatcher.ts:275-288`, `resolveProfileBinding` executes:
   ```ts
   let profileId = task.requiredRuntimeProfileId || task.executionProfileId;
   if (!profileId && agent.profileLabel) {
     const needle = agent.profileLabel.trim().toLowerCase();
     const match = this.runtimeRepo.listProfiles().find(
       (p) =>
         p.runtimeProfileId.toLowerCase() === needle ||
         p.displayLabel.toLowerCase() === needle ||
         p.displayLabel.toLowerCase().includes(needle),
     );
     profileId = match ? match.runtimeProfileId : agent.profileLabel;
   }
   if (!profileId || profileId === 'host-default' || profileId === 'default') {
     profileId = 'profile-host-default';
   }
   ```
3. Because `task.requiredRuntimeProfileId` is never set by the UI, it falls back to `agent.profileLabel`.
4. `agent.profileLabel` is `"Account Production Alpha"`.
5. `"Account Production Alpha"` matches `profile-host-default`.
6. **Result**: Any task routed to Athena **always executes on `profile-host-default`**. The binding of Athena to `profile-research-isolated` in `associated_agent_ids` is **100% dormant and non-functional**.

---

## 6. Fail-Closed Security Analysis

| Security Scenario | Expected Behavior | Actual Behavior in Codebase | Security Status |
| :--- | :--- | :--- | :---: |
| **Secondary Mission dispatched with unverified profile** | Reject dispatch; do not execute. | `resolveProfileBinding` checks `profile.verificationStatus !== 'verified'`. Rejects with `UNVERIFIED_ACCOUNT_DISPATCH_REJECTED`. | **PASS (Fail-Closed)** |
| **Secondary Runner Daemon is Offline / Unreachable** | Fail task immediately; do not fall back to host. | `dispatchToRunner` catches HTTP/fetch errors, sets status to `failed` with rationale `RUNNER_COMMUNICATION_FAILED`. Host `spawn()` is not called. | **PASS (Fail-Closed)** |
| **Unregistered Runtime Profile ID** | Reject dispatch. | `resolveProfileBinding` returns `allowed: false`. Task marked `failed`. | **PASS (Fail-Closed)** |
| **Silent Host Credential Fallback** | Prohibited under all circumstances. | No fallback path exists inside `executeWorker` once `runnerEndpoint` is matched. If runner dispatch fails, task fails. | **PASS (Protected)** |
| **Cross-Account Leakage via UI defaults** | UI should never disguise host execution as isolated execution. | **VULNERABILITY**: UI task details show `executionProfileId: "profile-host-default"`, but user who assigned Athena may believe it ran on research profile. | **FAIL (UX Ambiguity)** |

---

## 7. Execution Evidence & Telemetry Persistence Audit

We audited which parameters are persisted across `ADETask`, `ADETaskExecution`, and SQLite `executions` / `execution_artifacts`:

| Audit Parameter | Persisted in `ADETask`? | Persisted in `ADETaskExecution`? | Persisted in SQLite `executions`? | Evidence Quality & Verification Method |
| :--- | :---: | :---: | :---: | :--- |
| **missionId / taskId** | **YES** (`taskId`) | **YES** (`taskId`) | **YES** (`task_id`) | Primary key. Verified. |
| **agentId** | **YES** (`agentId`) | **YES** (`agentId`) | **YES** (`agent_id`) | Logical agent identifier. Verified. |
| **runtimeProfileId** | **YES** (`boundRuntimeProfileId`) | **YES** (`boundRuntimeProfileId`) | **PARTIAL** (`execution_profile_id` only) | Persisted in memory and task record. |
| **runnerEndpoint** | **YES** (`routingDecisionRationale`) | **YES** (`runnerEndpoint`) | **NO** (Not in SQLite schema) | Persisted in memory; omitted from `executions` table. |
| **workerPid** | **YES** (`workerPid`) | **YES** (`workerPid`) | **YES** (`worker_pid`) | **Verified Process ID** returned by runner daemon. |
| **Windows User Context** | **NO** | **NO** | **NO** | **DEFECT**: `AgentRunnerDaemon` returns `osUserContextId`, but `taskDispatcher.ts` discards it! |
| **executionId** | **YES** (`currentExecutionId`) | **YES** (`executionId`) | **YES** (`execution_id`) | Unique per-run ID. Verified. |
| **exitCode** | **NO** (In history only) | **YES** (`exitCode`) | **YES** (`exit_code`) | Process exit code from subprocess. |
| **artifact paths** | **YES** (`artifacts: string[]`) | **YES** (`artifacts: string[]`) | **YES** (`artifact_path`) | Absolute file paths. |
| **artifact SHA256** | **NO** | **NO** | **PARTIAL** | **DEFECT**: Runner computes SHA256, but `taskDispatcher.ts:796` maps only `a.path`! |

---

## 8. Missing Functionality Matrix

| ID | Missing Component | Description & Operational Impact |
| :--- | :--- | :--- |
| **GAP-01** | **UI Profile Selector** | `TaskCommandCenter.tsx` has no dropdown or option to select `requiredRuntimeProfileId`. Operator cannot choose execution runtime. |
| **GAP-02** | **UI Agent Population** | Agent dropdown only inspects `officeState.characters` (visual floor sprites), ignoring registered database agents in `IdentityRegistry`. |
| **GAP-03** | **Scheduler Profile Awareness** | `TaskManager.findEligibleAgents` does not filter or score by `requiredRuntimeProfileId` or `associated_agent_ids`. |
| **GAP-04** | **Profile Binding Ambiguity** | `resolveProfileBinding` defaults to `agent.profileLabel`, completely ignoring `profile.associated_agent_ids`. Athena cannot route to research runner. |
| **GAP-05** | **Runner Context Persistence** | `result.osUserContextId` returned by secondary runner is not stored in `ADETaskExecution` or database. |
| **GAP-06** | **Artifact SHA256 Persistence** | `result.artifacts[].sha256` computed by runner is stripped during dispatcher mapping. |

---

## 9. Reproducible Test Cases

### Test Case 1: Standard UI Mission Creation Routing
- **Steps**: In Task Command Center, select Department "Research & Analysis", Role "Research Analyst", click Create Mission.
- **Expected by Operator**: Task runs on `profile-research-isolated` (`ade-research-runner`).
- **Actual Behavior**: Task is created without `requiredRuntimeProfileId`. Auto-schedule assigns Athena (`ade-antigravity-5916-mwthvw32`). Dispatcher inspects `agent.profileLabel` ("Account Production Alpha") $\rightarrow$ routes to `profile-host-default` $\rightarrow$ executes on host Windows user (`berto`).
- **Result**: **ROUTING FAILURE (Silent Host Execution)**.

### Test Case 2: Programmatic Dispatch with Explicit Profile Requirement
- **Steps**: POST `/api/tasks` with payload `{ title: "Test Isolated", requiredRuntimeProfileId: "profile-research-isolated", workspacePath: "C:\\ADE-Isolated-Workspace" }`. Dispatch task.
- **Expected Behavior**: Dispatcher identifies `runnerEndpoint: "http://127.0.0.1:4635"`. Calls `/dispatch` on runner.
- **Actual Behavior**: HTTP POST sent to `127.0.0.1:4635/dispatch`. Runner executes `C:\ADE-Isolated-Workspace\bin\agy.exe` under `gilberto-pc\ade-research-runner`.
- **Result**: **PASS (Backend pipeline works when profile is explicitly provided)**.

### Test Case 3: Offline Secondary Runner Fail-Closed Verification
- **Steps**: Stop secondary runner daemon on port 4635. Dispatch task with `requiredRuntimeProfileId: "profile-research-isolated"`.
- **Expected Behavior**: Task fails immediately; does not execute on host.
- **Actual Behavior**: Fetch fails with `ECONNREFUSED`. Task transitions to `status: 'failed'` with `routingDecisionRationale: 'RUNNER_COMMUNICATION_FAILED'`.
- **Result**: **PASS (Fail-Closed Security Verified)**.

---

## 10. Recommended Implementation Plan (Non-Destructive)

To resolve all identified gaps without breaking existing functionality, the following 4-step implementation plan is recommended:

### Step 1: Webview UI Enhancement (`TaskCommandCenter.tsx`)
1. Add `Runtime Profile` select dropdown to Create Mission form:
   - Option 1: `(Auto-Resolve by Agent Assignment)`
   - Option 2: `Host Default (Account Production Alpha)` (`profile-host-default`)
   - Option 3: `Secondary Isolated Runner (Research)` (`profile-research-isolated`)
   - Options dynamically populated from `GET /api/runtimes`.
2. Update `availableAgents` in `TaskCommandCenter.tsx` to read from registered agents API if `officeState.characters` is empty.
3. Include `requiredRuntimeProfileId: selectedProfileId || undefined` in `createTask` payload.

### Step 2: Runtime-Aware Scheduler (`taskManager.ts`)
1. Extend `findEligibleAgents(task, availableAgents, runtimeProfiles)`:
   - If `task.requiredRuntimeProfileId` is specified:
     - Check if candidate agent is in `targetProfile.associatedAgentIds`.
     - Reject or heavily penalize candidates not associated with the requested profile.
     - Verify `targetProfile.status === 'online'` and `targetProfile.verificationStatus === 'verified'`.
   - Add match reason: `Runtime profile match: profile-research-isolated (+50 pts)`.

### Step 3: Authoritative Profile Binding Disambiguation (`taskDispatcher.ts`)
1. Update `resolveProfileBinding()`:
   - If `task.requiredRuntimeProfileId` is present, it is authoritative.
   - If `!task.requiredRuntimeProfileId`:
     - If agent is associated with only ONE profile, use that profile.
     - If agent is associated with MULTIPLE profiles (like Athena):
       - If task department is "Research & Analysis", prioritize `profile-research-isolated`.
       - Otherwise, fall back to agent's resident `profileLabel`.
2. Store `result.osUserContextId` into `executionRecord.osUserContextId` and persist in database.
3. Preserve full artifact metadata objects (`{ path, name, sizeBytes, sha256 }`) instead of string paths.

### Step 4: Verification & Automated Regression Testing
1. Add integration tests verifying:
   - UI payload with `requiredRuntimeProfileId` dispatches to loopback runner.
   - Scheduler correctly filters candidates based on requested runtime profile.
   - Disambiguation rules for multi-bound agents like Athena.
   - Verified persistence of `osUserContextId` and `sha256`.

---

## 11. Final Verdict

| Layer | Audit Rating | Summary Assessment |
| :--- | :---: | :--- |
| **Mission Creation UI** | **FAIL** | Completely lacks runtime profile selection; agent dropdown is tied to canvas sprites. |
| **Scheduler Candidate Selection** | **FAIL** | Completely unaware of runtime profiles, runner online status, or verification state. |
| **Profile Resolution & Disambiguation** | **FAIL** | Duplicate Athena binding defaults to host profile; `associated_agent_ids` is ignored. |
| **Fail-Closed Security** | **PASS** | Authoritative rejection of unverified/offline profiles; zero host credential leakage. |
| **Telemetry & Evidence Persistence** | **PARTIAL** | Core execution IDs persisted; `osUserContextId` and artifact `sha256` are dropped. |
| **Overall System Verdict** | **PARTIAL** | **Secondary runner is operational and secure, but inaccessible via standard UI/Scheduler.** |
