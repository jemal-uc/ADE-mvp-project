# PHASE 6A.4.1 — PRE-DISPATCH ROUTING TRANSPARENCY & EXPLICIT PROFILE FIX REPORT
**ADE Headquarters — Agent Office Integration**

---

## EXECUTIVE SUMMARY

| Item | Status / Record |
| :--- | :--- |
| **Stage** | Phase 6A.4.1 — Pre-Dispatch Routing Transparency & Explicit Profile Fix |
| **Diagnostic Auto-Schedule Task** | `task-mwujc654-si5v` (Preserved in `waiting_approval` state, approval record intact) |
| **New Explicit Selection Task** | `task-mwukky3g-ez97` (`requiredRuntimeProfileId: 'profile-research-isolated'`) |
| **Server Routing Preview Endpoint** | `GET /api/tasks/:taskId/routing-preview` (Operational) |
| **Shared Centralized Routing Logic** | `shared/runtime.ts` -> `resolvePlannedRouting()` |
| **UI Mission Detail Separation** | **Completed**: Distinct Planned Routing Preview vs. Actual Execution Provenance panels |
| **Regression Test Results** | **7 / 7 PASSED** in `routingPreDispatchAudit.test.ts` (18 test files, 253 total server tests passing) |
| **Webview Build & Verification** | **Clean production build**: `index-CCwySPLB.js` (0 type errors, 0 lint warnings) |
| **Standalone Daemon State** | Active on port 4627 (`PID 4499`) |
| **Secondary Runner Daemon** | Online on port 4635 (`PID 29776`), OS User: `gilberto-pc\ade-research-runner` |

---

## 1. ROOT CAUSE & ARCHITECTURAL DEFICIENCIES RESOLVED

In Phase 6A.4, the investigation revealed that while the backend dispatcher's disambiguation logic correctly routed Athena in `Research & Analysis` to `profile-research-isolated`, the Mission Detail panel suffered from two critical architectural defects:

1. **Pre-Dispatch UI Fallback Defect (Monolithic Conflation)**:
   In `TaskCommandCenter.tsx`, the detail modal rendered Account Profile and OS User Context using a single fallback branch:
   ```tsx
   {selectedTask.boundRuntimeProfileId || selectedTask.executionProfileId || 'Default Host Profile'} (Verified)
   {selectedTask.osUserContextId || 'gilberto-pc\\berto'}
   ```
   For missions not yet dispatched (e.g. `waiting_approval`), `boundRuntimeProfileId` and `osUserContextId` are `null`. The UI unconditionally substituted `Default Host Profile (Verified)` and `'gilberto-pc\berto'`, fabricating a false success indicator that alarmed operators into believing the mission had already resolved to the host default runtime.

2. **Decoupled Pre-Dispatch Prediction**:
   The frontend had no access to the authoritative routing disambiguation logic before dispatch. An operator could not preview how an Auto-Schedule mission would route, nor could they inspect the decision rationale before clicking "Approve" or "Dispatch".

---

## 2. FILES CHANGED & IMPLEMENTATION ARCHITECTURE

### 2.1 Centralized Routing Engine: `agent-office/shared/runtime.ts`
Exported `PlannedRoutingPreview` contract and `resolvePlannedRouting()` function:
- Centralizes candidate profile discovery, department affinity rules, agent binding priority, verification checks, and fail-closed security gates into a single, shared, deterministic function.
- Used identically by backend `TaskDispatcher.resolveProfileBinding()`, the standalone server API `GET /api/tasks/:taskId/routing-preview`, and the client-side `TaskCommandCenter.tsx` preview component.

### 2.2 Task Dispatcher Alignment: `agent-office/server/src/taskDispatcher.ts`
- Refactored `TaskDispatcher.resolveProfileBinding()` to delegate directly to `resolvePlannedRouting()`.
- Added `routingRationale` capture and recorded it in `routingDecisionRationale` during task execution updates.

### 2.3 Standalone API Endpoint: `agent-office/standalone/server.ts`
- Added `GET /api/tasks/:taskId/routing-preview`:
  - Retrieves task record, matches agent identity, queries registered profiles from SQLite repository.
  - Invokes `resolvePlannedRouting(task, agent, profiles)`.
  - Returns structured routing preview with verification, availability, runner endpoint, and decision rationale.

### 2.4 Mission Detail & Modal Redesign: `agent-office/webview-ui/src/components/TaskCommandCenter.tsx`
Replaced the monolithic execution grid with two distinctly isolated and styled panels:

#### A. Planned Routing Preview (Pre-Dispatch Policy)
- **Selected Runtime (Operator Input)**: Displays explicit ID (e.g. `profile-research-isolated`) or `(Auto-Schedule by Eligible Runtime)`.
- **Predicted Target Runtime**: Shows exact predicted runtime ID and display label (e.g. `Secondary Isolated Runner (Research) (profile-research-isolated)`).
- **Routing Mode**: `Explicit Policy Pinning` vs. `Dynamic Affinity Resolution`.
- **Runtime Verification & State**: Real-time badge (e.g. `Verified [Online]`).
- **Routing Decision Rationale**: Detailed policy rationale (e.g. `Athena + Research & Analysis runtime affinity`).
- **Target Runner Endpoint & OS Context**: Displays predicted execution endpoint (`http://127.0.0.1:4635`) and predicted OS context (`gilberto-pc\ade-research-runner`).
- **Policy Gate Warnings**: Shows explicit fail-closed errors if unverified, offline, or mismatched.

#### B. Actual Execution Provenance (Physical Process Identity)
- **Pre-Dispatch Guard**: When no execution record exists (`!hasExecutionRecord`), renders:
  `Not Executed Yet` — *"This mission is awaiting administrative approval and dispatch. No worker process has been spawned, and no OS account context or credentials have been claimed."*
  Displays `Not spawned yet` and `Not claimed yet` for worker and OS context fields. **Never substitutes host credentials.**
- **Post-Dispatch State**: Once executed or running, displays actual worker PID, resident PID, execution ID, bound runtime profile ID, verified status, and actual OS user context.

#### C. Create New Mission Modal Enhancements
- Interactive helper indicator beneath the *Execution Runtime Profile* selector:
  - If a runtime profile is selected: `✓ Explicit Policy Pinning: Mission will be strictly bound to "<profileId>".`
  - If left empty: `Auto-Schedule: Scheduler will dynamically resolve to the optimal verified runtime at dispatch based on agent and department affinities.`

---

## 3. UI BEHAVIOR: BEFORE VS. AFTER

| UI State | Before Phase 6A.4.1 | After Phase 6A.4.1 |
| :--- | :--- | :--- |
| **Pre-Dispatch Task Account Profile** | Displayed misleading: `Default Host Profile (Verified)` in green | Distinct **Planned Routing Preview**: `Secondary Isolated Runner (Research) (profile-research-isolated)` with rationale `Athena + Research & Analysis runtime affinity` |
| **Pre-Dispatch OS User Context** | Displayed misleading: `gilberto-pc\berto` | **Actual Execution Provenance**: Displays `Not executed yet` / `Not claimed yet` |
| **Operator Visibility of Auto-Schedule** | Invisible; implied host assignment | Clearly marked as `(Auto-Schedule by Eligible Runtime)` with `Dynamic Affinity Resolution` |
| **Explicit Selection Indicator** | None; silent submission | Clearly marked as `Explicit Selection` with `Explicit Policy Pinning` |
| **Execution Accounting** | Conflated with pre-dispatch settings | Separate section that only populates when a genuine execution record exists |

---

## 4. API & PERSISTENCE VERIFICATION

### 4.1 Diagnostic Auto-Schedule Case: `task-mwujc654-si5v` (Preserved)

#### Query: `GET http://127.0.0.1:4627/api/tasks/task-mwujc654-si5v/routing-preview`
```json
{
  "ok": true,
  "preview": {
    "routingMode": "auto_schedule",
    "targetProfileDisplayLabel": "Secondary Isolated Runner (Research)",
    "predictedProfileId": "profile-research-isolated",
    "predictedProfileDisplayLabel": "Secondary Isolated Runner (Research)",
    "decisionRationale": "Athena + Research & Analysis runtime affinity",
    "isVerified": true,
    "isOnline": true,
    "verificationMethod": "windows-user-runner (gilberto-pc\\ade-research-runner)",
    "runnerEndpoint": "http://127.0.0.1:4635",
    "osUserContextId": "gilberto-pc\\ade-research-runner",
    "allowed": true
  }
}
```

#### Query: `GET http://127.0.0.1:4627/api/tasks/task-mwujc654-si5v`
```json
{
  "taskId": "task-mwujc654-si5v",
  "title": "Secondary Runtime Execution Proof",
  "status": "waiting_approval",
  "requiredRuntimeProfileId": null,
  "boundRuntimeProfileId": null,
  "osUserContextId": null
}
```

### 4.2 Explicit Selection Case: `task-mwukky3g-ez97` (Newly Created)

#### Creation Payload:
```json
{
  "title": "Explicit Secondary Runtime Verification Test",
  "description": "Verification of explicit profile-research-isolated selection, persistence, and pre-dispatch transparency",
  "requiredDepartment": "Research & Analysis",
  "requiredRole": "Implementation Worker",
  "priority": "normal",
  "assignedAgentName": "Athena",
  "assignedInstanceId": "Athena",
  "workspacePath": "C:\\ADE-Isolated-Workspace\\e2e-test",
  "requiresApproval": true,
  "requiredRuntimeProfileId": "profile-research-isolated"
}
```

#### Persisted SQLite Row in `ade-headquarters.db`:
```json
{
  "task_id": "task-mwukky3g-ez97",
  "title": "Explicit Secondary Runtime Verification Test",
  "status": "waiting_approval",
  "required_runtime_profile_id": "profile-research-isolated",
  "bound_runtime_profile_id": null,
  "os_user_context_id": null
}
```

#### Routing Preview: `GET http://127.0.0.1:4627/api/tasks/task-mwukky3g-ez97/routing-preview`
```json
{
  "ok": true,
  "preview": {
    "routingMode": "explicit",
    "targetProfileId": "profile-research-isolated",
    "targetProfileDisplayLabel": "Secondary Isolated Runner (Research)",
    "predictedProfileId": "profile-research-isolated",
    "predictedProfileDisplayLabel": "Secondary Isolated Runner (Research)",
    "decisionRationale": "Explicit operator selection: profile-research-isolated",
    "isVerified": true,
    "isOnline": true,
    "verificationMethod": "windows-user-runner (gilberto-pc\\ade-research-runner)",
    "runnerEndpoint": "http://127.0.0.1:4635",
    "osUserContextId": "gilberto-pc\\ade-research-runner",
    "allowed": true
  }
}
```

---

## 5. REGRESSION TEST RESULTS

### 5.1 Pre-Dispatch Audit Regression Suite (`server/__tests__/routingPreDispatchAudit.test.ts`)
```text
 RUN  v3.2.4 C:/Users/berto/Downloads/Portofolio/ADE CLI/agent-office/server

 ✓ __tests__/routingPreDispatchAudit.test.ts (7 tests) 414ms
   ✓ 1. A waiting_approval task with NULL boundRuntimeProfileId does not resolve to or claim actual Default Host Profile execution
   ✓ 2. A waiting_approval task does not display gilberto-pc\berto as an actual OS execution context before dispatch
   ✓ 3. Athena + Research Auto-Schedule shows the correct planned routing preview with profile-research-isolated and correct rationale
   ✓ 4. Explicit secondary profile selection is persisted in the createTask payload and SQLite
   ✓ 5. Explicit secondary profile cannot resolve to host default
   ✓ 6. Actual execution provenance appears only after an execution record exists
   ✓ 7. Missing or invalid routing information does not produce a misleading success indicator

 Test Files  1 passed (1)
      Tests  7 passed (7)
```

### 5.2 Server Test Suite Total
```text
 Test Files  18 passed (18)
      Tests  253 passed (253)
   Duration  14.14s
```

### 5.3 Webview Test Suite
```text
✔ asset-index.json is accessible without a subpath (base: /)
✔ asset-index.json is accessible with a subpath (base: /sub/)
ℹ pass 2, fail 0
```

### 5.4 TypeScript & Lint Verification
- `npm run check-types`: **0 errors** (tsc clean across extension and server test configurations).
- `npm run lint`: **0 errors, 0 warnings** (eslint clean across src, server, shared, and webview-ui).

---

## 6. FOUR DISTINCT RUNTIME STATES VERIFICATION

The acceptance condition states that an operator must be able to clearly distinguish four separate states:

| State | Location / Meaning | Value in `task-mwujc654-si5v` (Auto-Schedule) | Value in `task-mwukky3g-ez97` (Explicit) |
| :--- | :--- | :--- | :--- |
| **1. Selected Runtime** | What the operator chose in the creation modal | `(Auto-Schedule by Eligible Runtime)` | `profile-research-isolated` |
| **2. Predicted Runtime** | What the authoritative routing engine resolves based on policy/affinities | `profile-research-isolated` (`Secondary Isolated Runner (Research)`) | `profile-research-isolated` (`Secondary Isolated Runner (Research)`) |
| **3. Verified Runtime** | Verification status and method of the target profile | `Verified [Online]` (`windows-user-runner`) | `Verified [Online]` (`windows-user-runner`) |
| **4. Actual Runtime** | What was physically bound and used during process execution | `Not executed yet` (No worker spawned) | `Not executed yet` (No worker spawned) |

These four states are now rendered in separate, dedicated UI elements and can never be conflated.

---

## 7. REMAINING LIMITATIONS

1. **Pre-Dispatch Dynamic Re-evaluation**: If an operator changes the department or assigned agent of a task via inline edit, the routing preview updates on the next task fetch or modal open.
2. **Offline Runner Handling**: If the secondary runner daemon (`http://127.0.0.1:4635`) is terminated, the routing preview immediately updates its status to `⚠ Runner offline error: Profile ... endpoint is offline. Dispatch rejected by fail-closed policy.` Dispatch remains blocked until the runner daemon is restarted.

---

## 8. INSTRUCTIONS FOR THE NEXT REAL SECONDARY EXECUTION TEST

When authorized to execute the first genuine secondary runner mission:

1. **Verify Secondary Runner Daemon is Active**:
   ```powershell
   Invoke-RestMethod -Uri "http://127.0.0.1:4635/health"
   # Expected: status = "online", pid = 29776
   ```
2. **Inspect the Explicit Test Mission**:
   Open Dashboard at `http://127.0.0.1:4627`. Open Command Center and click `task-mwukky3g-ez97` ("Explicit Secondary Runtime Verification Test").
3. **Confirm Pre-Dispatch Transparency**:
   - Verify *Planned Routing Preview* displays `Secondary Isolated Runner (Research)` (`profile-research-isolated`).
   - Verify *Actual Execution Provenance* displays `Not executed yet`.
4. **Authorize Administrative Approval**:
   Click **Approve** on approval record `appr-mwukky3h-s5pu`.
5. **Dispatch Mission**:
   Click **Dispatch Now**. The task dispatcher will transmit the loopback IPC dispatch request to `http://127.0.0.1:4635/dispatch`.
6. **Verify Post-Execution Provenance**:
   - Status transitions to `completed`.
   - *Actual Execution Provenance* updates with Worker PID, execution ID, exit code `0`, and OS user context `gilberto-pc\ade-research-runner`.
