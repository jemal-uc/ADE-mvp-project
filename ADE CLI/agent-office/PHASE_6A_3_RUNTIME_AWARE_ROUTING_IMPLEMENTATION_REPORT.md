# ADE HEADQUARTERS — PHASE 6A.3 IMPLEMENTATION REPORT
# RUNTIME-AWARE MISSION ROUTING & EXECUTION PROVENANCE ARCHITECTURE

**Status**: IMPLEMENTED & ACCEPTED  
**Date**: November 24, 2026  
**Parent Workspace**: `C:\Users\berto\Downloads\Portofolio\ADE CLI`  
**Agent Office Root**: `C:\Users\berto\Downloads\Portofolio\ADE CLI\agent-office`  
**Shared Isolated Workspace**: `C:\ADE-Isolated-Workspace`  
**Primary Database**: `%USERPROFILE%\.agent-office\ade-headquarters.db`  
**Dashboard Endpoint**: `http://127.0.0.1:4627`  
**Secondary Runner Endpoint**: `http://127.0.0.1:4635`  

---

## 1. Executive Summary

Phase 6A.3 successfully transitions ADE Headquarters from audit findings into an operational, production-grade **Runtime-Aware Mission Routing & Provenance Architecture**. 

Prior to Phase 6A.3, the Task Command Center lacked runtime selection controls, the scheduler ignored runtime profile associations, duplicate agent bindings (such as Athena registered under both host and isolated contexts) were ambiguously collapsed into the host default profile, and execution provenance metadata was stripped before persistent storage.

With Phase 6A.3, ADE Headquarters now enforces:
1. **Dynamic Runtime Profile Selection in UI**: The Task Command Center provides a dynamic runtime selector populated from `/api/runtimes`, featuring visual health badges (`✓ Online`, `⚠ Unverified`, `✗ Offline`) and client-side disabling of insecure runtimes.
2. **Runtime-Aware Scheduling & Disambiguation**: The scheduler's `findEligibleAgents` algorithm matches candidate agents against required runtime profiles, calculates department affinity bonuses (routing `Research & Analysis` tasks to `profile-research-isolated`), and disqualifies agents bound to incompatible or unverified profiles.
3. **Strict Dispatcher Profile Resolution**: Precedence order is strictly enforced (`task.requiredRuntimeProfileId` > single candidate profile > department affinity > `profile-host-default`). Any attempt to dispatch an unverified profile, an offline runner, or a mismatched agent fails closed immediately.
4. **End-to-End Execution Provenance**: Full execution provenance is persisted across SQLite tables (`executions`, `tasks`, `execution_artifacts`), capturing `bound_runtime_profile_id`, `runner_endpoint`, `os_user_context_id`, `worker_pid`, and artifact SHA-256 integrity hashes.
5. **Zero Breaking Changes**: All 246 server tests and 2 webview tests pass (248/248), with 0 TypeScript errors and 0 ESLint warnings.

---

## 2. Architecture & Implementation Breakdown

### 2.1 Shared Data Contracts & Types

* **[shared/task.ts](file:///C:/Users/berto/Downloads/Portofolio/ADE%20CLI/agent-office/shared/task.ts)**:
  * Enhanced `ADETask` with `osUserContextId` and `runnerEndpoint`.
  * Enhanced `ADETaskExecution` with `missionId`, `osUserContextId`, `boundRuntimeProfileId`, `runnerEndpoint`, and `artifactDetails?: Array<{ path: string; name: string; sizeBytes?: number; sha256?: string }>`.
  * Updated `sanitizeTask()` and `sanitizeExecution()` to preserve Phase 6A and 6A.3 provenance fields without truncation.
* **[shared/identity.ts](file:///C:/Users/berto/Downloads/Portofolio/ADE%20CLI/agent-office/shared/identity.ts)**:
  * Added `runtimeProfileId?: string` to `ADEAgentIdentity`.
  * Updated `sanitizeIdentity()` to preserve registered runtime profile bindings.
* **[webview-ui/src/task.ts](file:///C:/Users/berto/Downloads/Portofolio/ADE%20CLI/agent-office/webview-ui/src/task.ts)**:
  * Synchronized the browser mirror contract to support `boundRuntimeProfileId`, `osUserContextId`, `runnerEndpoint`, and artifact details.

---

### 2.2 Database Schema Migration v3 (`runtime_routing_and_provenance_v3`)

* **[server/src/db/schema.ts](file:///C:/Users/berto/Downloads/Portofolio/ADE%20CLI/agent-office/server/src/db/schema.ts)**:
  * Bumped `SCHEMA_VERSION` from 2 to 3.
  * Updated `INITIAL_SCHEMA_SQL` to natively declare provenance columns on fresh installations:
    * `agent_instances`: added `runtime_profile_id TEXT`.
    * `tasks`: added `os_user_context_id TEXT, runner_endpoint TEXT`.
    * `executions`: added `bound_runtime_profile_id TEXT, runner_endpoint TEXT, os_user_context_id TEXT, mission_id TEXT`.
* **[server/src/db/database.ts](file:///C:/Users/berto/Downloads/Portofolio/ADE%20CLI/agent-office/server/src/db/database.ts)**:
  * Implemented atomic migration step 3 in `runMigrations()` with safe `ALTER TABLE` statements.
  * Recorded migration record `runtime_routing_and_provenance_v3` in `schema_migrations`.
* **[server/src/db/repositories.ts](file:///C:/Users/berto/Downloads/Portofolio/ADE%20CLI/agent-office/server/src/db/repositories.ts)**:
  * `TaskRepository.upsertTask()`: persists `os_user_context_id` and `runner_endpoint`.
  * `TaskRepository.upsertExecution()`: persists `bound_runtime_profile_id`, `runner_endpoint`, `os_user_context_id`, and `mission_id`.
  * `TaskRepository.upsertExecution()` artifact ingestion: records individual artifact file size (`size_bytes`) and cryptographic SHA-256 hash (`sha256`) into `execution_artifacts`.
  * `TaskRepository.listTasks()`: joins execution artifacts with SHA-256 and maps execution provenance into the returned data structures.
  * `AgentRepository.upsertInstance()` & `listInstances()`: persists and retrieves `runtime_profile_id`.

---

### 2.3 Runtime-Aware Scheduler (`TaskManager.findEligibleAgents`)

* **[server/src/taskManager.ts](file:///C:/Users/berto/Downloads/Portofolio/ADE%20CLI/agent-office/server/src/taskManager.ts)**:
  * Updated `findEligibleAgents(task, availableAgents, runtimeProfiles)` to evaluate profile compatibility:
    1. **Explicit Profile Selection**: When `task.requiredRuntimeProfileId` is present:
       * Disqualifies candidate agents that are not in `targetProfile.associatedAgentIds` or whose `agent.runtimeProfileId` differs.
       * Awards a +35 point match bonus when candidate is verified and associated.
       * Disqualifies candidate agents if the required profile is unverified or offline.
    2. **Auto-Schedule Disambiguation**: When no profile is specified:
       * Inspects active, verified, online runtime profiles associated with candidate agents.
       * Resolves multi-bound agents (e.g. Athena in `profile-host-default` vs `profile-research-isolated`) via department affinity (+20 point bonus for `Research & Analysis` tasks targeting `profile-research-isolated`).
       * Applies a penalty (-30 points) if an agent is only associated with unverified or offline profiles.

---

### 2.4 Strict Dispatcher Resolution & Provenance Ingestion

* **[server/src/taskDispatcher.ts](file:///C:/Users/berto/Downloads/Portofolio/ADE%20CLI/agent-office/server/src/taskDispatcher.ts)**:
  * **Strict Profile Precedence**:
    1. Explicit task profile (`task.requiredRuntimeProfileId`).
    2. Explicit agent profile (`agent.runtimeProfileId`).
    3. Multi-profile candidate resolution with department affinity.
    4. Profile label matching (`agent.profileLabel`).
    5. Fallback to `profile-host-default`.
  * **Fail-Closed Verification Gates**:
    * If requested profile is not registered in SQLite: fails closed (`Account profile isolation error: Profile ... is not registered`).
    * If requested profile is unverified: fails closed (`Account profile isolation error: Profile ... is in status ...`).
    * If requested profile runner endpoint is offline: fails closed (`Runner endpoint offline error: Profile ... endpoint ... is offline`).
    * If assigned agent is not associated with the requested profile: fails closed (`Account profile routing mismatch: Agent ... is not associated with required runtime profile ...`).
  * **Provenance Persistence**:
    * `dispatchToRunner()` records `result.workerPid`, `result.osUserContextId`, `profileBinding.runnerEndpoint`, `profileBinding.profileId`, and SHA-256 artifact details.
    * Local worker process execution calculates SHA-256 hashes and file sizes for generated artifacts via Node.js `crypto` and captures the local Windows security context.

---

### 2.5 Task Command Center Webview UI

* **[webview-ui/src/components/TaskCommandCenter.tsx](file:///C:/Users/berto/Downloads/Portofolio/ADE%20CLI/agent-office/webview-ui/src/components/TaskCommandCenter.tsx)**:
  * Added dynamic fetch to `/api/runtimes` on modal opening.
  * Added **Execution Runtime Profile** dropdown to the Create New Mission modal:
    * Option 1: `(Auto-Schedule by Eligible Runtime)` (value `""`).
    * Dynamic options: Profile label + status badge (`✓ Online`, `⚠ Unverified`, `✗ Offline`).
    * Client-side security enforcement: Unverified and offline options are visually dimmed and HTML disabled.
  * Enriched agent selection: merges active visual canvas agents with registered agents from runtime profiles, preventing blank agent lists.
  * Enhanced Mission Detail modal: Displays `Account Profile` (verified/unverified badge), `OS User Context`, `Runner Endpoint`, and `Routing Decision Rationale`.

---

## 3. Automated Verification & Test Results

### 3.1 Test Suite Breakdown

A new dedicated test suite was implemented in **[server/__tests__/runtimeRouting.test.ts](file:///C:/Users/berto/Downloads/Portofolio/ADE%20CLI/agent-office/server/__tests__/runtimeRouting.test.ts)** containing 9 integration and unit tests:
1. `applies schema v3 migration runtime_routing_and_provenance_v3` (PASSED)
2. `persists execution provenance fields including bound profile, endpoint, and os context` (PASSED)
3. `matches and scores candidate when requiredRuntimeProfileId matches profile association` (PASSED)
4. `rejects all candidates if requested runtime profile is unverified or offline` (PASSED)
5. `disambiguates multi-bound Athena using department affinity in auto-schedule mode` (PASSED)
6. `rejects dispatch if explicit runtime profile is unverified (fail-closed)` (PASSED)
7. `rejects dispatch if agent is not associated with the requested runtime profile` (PASSED)
8. `rejects dispatch if target runner daemon endpoint is offline` (PASSED)
9. `dispatches task to isolated runner and records full execution provenance in task and history` (PASSED)

### 3.2 Full Test Suite Results

```text
✓ webview-ui tests: 2 passed (2 total)
✓ server tests: 246 passed (246 total)
  Total: 248 / 248 tests passing (100%)
✓ Type check (tsc --noEmit): 0 errors
✓ Lint (eslint): 0 errors
✓ Webview production build: SUCCESS (vite v8.0.3)
✓ Standalone server bundle: SUCCESS (esbuild dist/standalone/server.js)
✓ Runner daemon bundle: SUCCESS (esbuild dist/runner/startRunner.js)
```

---

## 4. Operator Verification Guide

Operators can verify the runtime-aware routing system live on the standalone dashboard:

### Step 1: Start Agent Office Standalone Server
```powershell
cd "C:\Users\berto\Downloads\Portofolio\ADE CLI\agent-office"
node dist/standalone/server.js
```
Confirm listening on `http://127.0.0.1:4627`.

### Step 2: Start Secondary Isolated Runner Daemon (Under Berto or ade-research-runner)
```powershell
cd "C:\ADE-Isolated-Workspace\runner"
.\start-secondary-runner.bat
```
Confirm listening on `http://127.0.0.1:4635`.

### Step 3: Verify Profile Registration in UI
1. Open `http://127.0.0.1:4627` in your browser.
2. Click **🛡️ Runtimes** on the bottom toolbar.
3. Confirm both `profile-host-default` (`gilberto-pc\berto`) and `profile-research-isolated` (`gilberto-pc\ade-research-runner`) are listed with `Online` and `Verified` status badges.

### Step 4: Dispatch Mission to Secondary Isolated Runner
1. Click **📋 Missions** on the bottom toolbar.
2. Click **+ New Mission**.
3. Fill in Title: `"Validate Isolated Research Environment"`.
4. Fill in Prompt: `"Verify independent execution context and SHA-256 provenance"`.
5. Under **Execution Runtime Profile**, select:
   `Secondary Isolated Runner (Research) [✓ Online]`.
6. Under **Assign Specific Agent**, select `Athena`.
7. Click **Create & Launch Mission**.
8. Click on the newly created mission card:
   * Verify **Account Profile** indicates `Secondary Isolated Runner (Research) (Verified)`.
   * Verify **OS User Context** displays `gilberto-pc\ade-research-runner`.
   * Verify **Runner Endpoint** displays `http://127.0.0.1:4635`.
   * Verify **Execution Accounting** history contains worker PID and generated artifacts with SHA-256 integrity hashes.

---

## 5. Security & Isolation Compliance

| Requirement | Audit Finding | Phase 6A.3 Implementation |
|---|---|---|
| Explicit Runtime Profile UI Selection | Missing | Fully implemented via dynamic `/api/runtimes` selector |
| Scheduler Profile Association | Missing | Implemented in `TaskManager.findEligibleAgents()` |
| Duplicate Agent Disambiguation | Collapsed to Host | Resolved via explicit binding & department affinity |
| Fail-Closed Boundary Policy | Partial | Rejects unverified, offline, and mismatched agents |
| Execution Provenance in SQLite | Stripped | Persisted in `executions`, `tasks`, and `execution_artifacts` with SHA-256 |
| Windows Credential Security | Preserved | Zero credential copying; isolated NTFS workspaces maintained |
