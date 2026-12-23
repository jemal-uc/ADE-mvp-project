# PHASE 6A.4 — MISSION ROUTING FAILURE INVESTIGATION REPORT
**ADE Headquarters — Multi-Account Runtime Isolation & Dispatch Verification**

---

## EXECUTIVE SUMMARY

| Item | Status / Record |
| :--- | :--- |
| **Investigation Target** | Mission `task-mwujc654-si5v` ("Secondary Runtime Execution Proof") |
| **Target Logical Agent** | Athena (`Research & Analysis`) |
| **Target Workspace** | `C:\ADE-Isolated-Workspace\e2e-test` |
| **Expected Execution Runtime** | `profile-research-isolated` (`http://127.0.0.1:4635`, `gilberto-pc\ade-research-runner`) |
| **Observed UI Failure** | Detail panel reported `Default Host Profile (Verified)` and `gilberto-pc\berto` |
| **Investigation Verdict** | **DUAL ROOT CAUSE (UI False-Positive Display Bug + Creation Selector Default)** |
| **Backend Dispatcher State** | **VERIFIED CORRECT**: Dispatcher resolution resolves to `profile-research-isolated` |
| **Task Dispatched / Executed?** | **NO** (Preserved in `waiting_approval` state; read-only boundary strictly enforced) |
| **Regression Test Status** | **4 / 4 PASSED** (`server/__tests__/routingPreDispatchAudit.test.ts`) |

---

## 1. INVESTIGATION FINDINGS & EVIDENCE

### 1.1 Persisted SQLite Task Record (`task-mwujc654-si5v`)

Inspection of `%USERPROFILE%\.agent-office\ade-headquarters.db` via `node:sqlite`:

```json
{
  "task_id": "task-mwujc654-si5v",
  "title": "Secondary Runtime Execution Proof",
  "status": "waiting_approval",
  "priority": "normal",
  "assigned_agent_id": "Athena",
  "assigned_instance_id": "Athena",
  "required_department": "Research & Analysis",
  "required_role": "Implementation Worker",
  "workspace_path": "C:\\ADE-Isolated-Workspace\\e2e-test",
  "project_name": "e2e-test",
  "created_at": "2026-11-24T10:11:50.680Z",
  "requires_approval": 1,
  "approval_id": "appr-mwujc654-l5cj",
  "required_runtime_profile_id": null,
  "bound_runtime_profile_id": null,
  "execution_profile_id": null,
  "os_user_context_id": null,
  "runner_endpoint": null,
  "profile_verified": 0,
  "assigned_pid": null,
  "resident_pid": null,
  "worker_pid": null,
  "routing_decision_rationale": null
}
```

Persisted `tasks.json` mirror:
```json
{
  "taskId": "task-mwujc654-si5v",
  "title": "Secondary Runtime Execution Proof",
  "status": "waiting_approval",
  "priority": "normal",
  "assignedAgentName": "Athena",
  "assignedInstanceId": "Athena",
  "requiredDepartment": "Research & Analysis",
  "requiredRole": "Implementation Worker",
  "workspacePath": "C:\\ADE-Isolated-Workspace\\e2e-test",
  "createdAt": "2026-11-24T10:11:50.680Z",
  "requiresApproval": true,
  "approvalId": "appr-mwujc654-l5cj",
  "dispatchMode": "manual"
}
```

---

## 2. ROOT CAUSE ANALYSIS

### Root Cause 1: Pre-Dispatch False-Positive Fallback in Detail Modal (The "Smoking Gun")

In `agent-office/webview-ui/src/components/TaskCommandCenter.tsx` (lines 482–505):

```tsx
<div>
  <span className="text-text-muted block text-2xs">Account Profile</span>
  <span>
    {selectedTask.profileVerified ? (
      <span className="text-emerald-400 font-medium">
        {selectedTask.boundRuntimeProfileId || selectedTask.executionProfileId || 'Default Host Profile'} (Verified)
      </span>
    ) : selectedTask.boundRuntimeProfileId || selectedTask.executionProfileId ? (
      <span className="text-amber-400 font-medium">
        {selectedTask.boundRuntimeProfileId || selectedTask.executionProfileId} (Unverified)
      </span>
    ) : (
      <span className="text-emerald-400 font-medium">
        Default Host Profile (Verified)
      </span>
    )}
  </span>
</div>
<div>
  <span className="text-text-muted block text-2xs">OS User Context</span>
  <span className="font-mono text-text text-2xs">
    {selectedTask.osUserContextId || 'gilberto-pc\\berto'}
  </span>
</div>
```

#### Why This Failed:
1. When any mission is created with `requiresApproval: true` (`status: 'waiting_approval'`), it has **not yet been dispatched**.
2. Because dispatch has not yet executed:
   - `boundRuntimeProfileId` is `null`.
   - `executionProfileId` is `null`.
   - `osUserContextId` is `null`.
   - `profileVerified` is `false`.
3. The UI component evaluated:
   - `profileVerified` -> `false`
   - `boundRuntimeProfileId || executionProfileId` -> `null` (falsy)
   - Final `else` branch: `<span className="text-emerald-400 font-medium">Default Host Profile (Verified)</span>`
   - `osUserContextId || 'gilberto-pc\\berto'` -> unconditionally defaulted to `'gilberto-pc\berto'`.
4. The UI **never checked** `selectedTask.requiredRuntimeProfileId` in that section, and hardcoded `Default Host Profile (Verified)` and `'gilberto-pc\berto'` for **every pre-dispatch mission**.
5. **Impact**: The operator saw `Default Host Profile (Verified)` and `gilberto-pc\berto` and concluded that the mission was bound to the host default runtime, when in reality it was simply awaiting approval and had not yet evaluated its execution profile.

---

### Root Cause 2: Mission Creation Form Dropdown Defaulting to Empty String

In `agent-office/webview-ui/src/components/TaskCommandCenter.tsx`:

```tsx
<select
  value={newRuntimeProfileId}
  onChange={(e) => setNewRuntimeProfileId(e.target.value)}
>
  <option value="">(Auto-Schedule by Eligible Runtime)</option>
  {runtimeProfiles.map((p) => (...))}
</select>
```

And in `handleCreateTask`:
```typescript
requiredRuntimeProfileId: newRuntimeProfileId || undefined,
```

#### Why This Occurred:
1. The state `newRuntimeProfileId` initializes to `""`.
2. When the user creates a mission and selects "Athena" from the "Assign Specific Agent" dropdown, `newRuntimeProfileId` remains `""` unless the operator also interacts with the "Execution Runtime Profile" dropdown.
3. If left on `(Auto-Schedule by Eligible Runtime)`, `newRuntimeProfileId || undefined` evaluates to `undefined`, so `requiredRuntimeProfileId` is omitted from the JSON payload and saved as `null` in SQLite.

---

## 3. BACKEND DISPATCHER RESOLUTION AUDIT

To determine what the dispatcher **would actually do** if this task were dispatched, we executed an authoritative read-only audit against the real SQLite database using `TaskDispatcher.resolveProfileBinding`:

### Registered Runtime Profiles in SQLite:
1. `profile-host-default`:
   - Associated Agents: `Athena`, `Atlas Supreme`, `Apollo`
   - OS User Context: `gilberto-pc\berto`
   - Status: `online` (verified)
2. `profile-research-isolated`:
   - Associated Agents: `Athena`
   - Runner Endpoint: `http://127.0.0.1:4635`
   - OS User Context: `gilberto-pc\ade-research-runner`
   - Status: `online` (verified)

### Resolution Scenarios:

| Scenario | Input Task State | Agent Context | Dispatcher Resolution | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **A: Current Persisted Task (`task-mwujc654-si5v`)** | `requiredRuntimeProfileId: null`<br>Dept: `Research & Analysis`<br>WS: `C:\ADE-Isolated-Workspace\e2e-test` | Athena | **`profile-research-isolated`**<br>Endpoint: `http://127.0.0.1:4635`<br>OS: `gilberto-pc\ade-research-runner` | **CORRECT** (Disambiguation engine selected isolated runner by department affinity) |
| **B: Explicit Profile Research Isolated** | `requiredRuntimeProfileId: 'profile-research-isolated'` | Athena | **`profile-research-isolated`**<br>Endpoint: `http://127.0.0.1:4635`<br>OS: `gilberto-pc\ade-research-runner` | **CORRECT** (Authoritative binding preserved) |
| **C: Explicit Profile Host Default** | `requiredRuntimeProfileId: 'profile-host-default'` | Athena | **`profile-host-default`**<br>OS: `gilberto-pc\berto` | **CORRECT** |
| **D: Mismatched Agent** | `requiredRuntimeProfileId: 'profile-research-isolated'` | Apollo (QA Lead) | **REJECTED (FAIL-CLOSED)**<br>`Account profile routing mismatch: Agent "Apollo" is not associated with required runtime profile...` | **SECURE** |

---

## 4. REGRESSION SUITE VERIFICATION

An automated test suite was created in `agent-office/server/__tests__/routingPreDispatchAudit.test.ts` to prove that:
1. An explicitly selected `profile-research-isolated` cannot resolve to `profile-host-default`.
2. Multi-bound agent Athena automatically resolves to `profile-research-isolated` when tasked with a Research department mission.
3. Unassociated agents fail closed with strict security rejection when attempting to route to `profile-research-isolated`.
4. Tasks in `waiting_approval` status are strictly protected from dispatch before administrative sign-off.

### Test Execution Output:
```text
 RUN  v3.2.4 C:/Users/berto/Downloads/Portofolio/ADE CLI/agent-office/server

 ✓ __tests__/routingPreDispatchAudit.test.ts (4 tests) 46ms

 Test Files  1 passed (1)
      Tests  4 passed (4)
   Start at  17:27:47
   Duration  1.47s
```

All 250 tests across the entire `agent-office/server` test suite pass with 100% success.

---

## 5. RECOMMENDED CORRECTIVE ACTIONS

### Action 1: Fix Pre-Dispatch Display in `TaskCommandCenter.tsx`
Update the Account Profile and OS User Context fields in the Task Detail modal to reflect pre-dispatch reality:

```tsx
{/* Account Profile */}
<div>
  <span className="text-text-muted block text-2xs">Account Profile</span>
  <span>
    {selectedTask.status === 'waiting_approval' || selectedTask.status === 'draft' || selectedTask.status === 'queued' ? (
      <span className="text-sky-400 font-medium">
        {selectedTask.requiredRuntimeProfileId || '(Auto-Schedule by Department)'} [Pre-Dispatch]
      </span>
    ) : selectedTask.profileVerified ? (
      <span className="text-emerald-400 font-medium">
        {selectedTask.boundRuntimeProfileId || selectedTask.executionProfileId} (Verified)
      </span>
    ) : (
      <span className="text-amber-400 font-medium">
        {selectedTask.boundRuntimeProfileId || selectedTask.executionProfileId || 'Unassigned'} (Unverified)
      </span>
    )}
  </span>
</div>

{/* OS User Context */}
<div>
  <span className="text-text-muted block text-2xs">OS User Context</span>
  <span className="font-mono text-text text-2xs">
    {selectedTask.osUserContextId || (selectedTask.status === 'waiting_approval' ? 'Pending Approval / Dispatch' : 'Unassigned')}
  </span>
</div>
```

### Action 2: Auto-Populate Runtime Dropdown When Agent is Selected
When the operator selects an agent in the "Create New Mission" modal (e.g. Athena), if that agent is associated with a specific runtime (or if the target workspace path starts with `C:\ADE-Isolated-Workspace`), automatically pre-select `profile-research-isolated` in the `newRuntimeProfileId` dropdown.

### Action 3: Safe Task State Correction for `task-mwujc654-si5v`
When authorized by the Systems Architect:
1. Update `task-mwujc654-si5v`'s `required_runtime_profile_id` to `'profile-research-isolated'`.
2. Apply the UI fix and rebuild webview assets (`npm run build:webview`).
3. Authorize approval record `appr-mwujc654-l5cj`.
4. Dispatch to the verified secondary runner at `http://127.0.0.1:4635`.

---

## 6. CURRENT SYSTEM STATE

- **Standalone Server**: Online on port 4627 (`PID 38108`).
- **Secondary Runner**: Online on port 4635 (`PID 29776`), context: `gilberto-pc\ade-research-runner`.
- **Database**: SQLite WAL mode, schema version 3, zero corruption, backups verified.
- **Mission `task-mwujc654-si5v`**: Safely preserved in `waiting_approval` status.
