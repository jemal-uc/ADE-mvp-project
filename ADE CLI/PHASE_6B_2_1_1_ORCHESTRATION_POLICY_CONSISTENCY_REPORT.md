# Phase 6B.2.1.1 — Orchestration Policy Consistency Audit Report

**Status:** COMPLETE  
**Auditor Role:** Principal Software Architect, Distributed Systems Engineer & Security Auditor  
**Scope:** Read-Only Architectural Consistency Audit of ADE Headquarters  
**Authoritative Specifications:**
- [PHASE_6B_0_ARCHITECTURE_REVIEW_AND_REFINED_BLUEPRINT.md](file:///c:/Users/berto/Downloads/Portofolio/ADE%20CLI/PHASE_6B_0_ARCHITECTURE_REVIEW_AND_REFINED_BLUEPRINT.md)
- [PHASE_6B_2_1_MISSION_PLAN_CONTRACT_AND_VALIDATOR_REPORT.md](file:///c:/Users/berto/Downloads/Portofolio/ADE%20CLI/PHASE_6B_2_1_MISSION_PLAN_CONTRACT_AND_VALIDATOR_REPORT.md)
- [shared/missionPlan.ts](file:///c:/Users/berto/Downloads/Portofolio/ADE%20CLI/agent-office/shared/missionPlan.ts)
- [webview-ui/src/missionPlan.ts](file:///c:/Users/berto/Downloads/Portofolio/ADE%20CLI/agent-office/webview-ui/src/missionPlan.ts)
- [server/src/orchestration/PlanValidator.ts](file:///c:/Users/berto/Downloads/Portofolio/ADE%20CLI/agent-office/server/src/orchestration/PlanValidator.ts)
- [server/src/db/schema.ts](file:///c:/Users/berto/Downloads/Portofolio/ADE%20CLI/agent-office/server/src/db/schema.ts)
- [server/src/db/database.ts](file:///c:/Users/berto/Downloads/Portofolio/ADE%20CLI/agent-office/server/src/db/database.ts)
- [server/src/taskManager.ts](file:///c:/Users/berto/Downloads/Portofolio/ADE%20CLI/agent-office/server/src/taskManager.ts)
- [server/src/taskDispatcher.ts](file:///c:/Users/berto/Downloads/Portofolio/ADE%20CLI/agent-office/server/src/taskDispatcher.ts)
- [server/src/collaborationManager.ts](file:///c:/Users/berto/Downloads/Portofolio/ADE%20CLI/agent-office/server/src/collaborationManager.ts)

---

## 1. Executive Summary

A comprehensive, strictly read-only architectural consistency audit was conducted on ADE Headquarters to verify all orchestration policies, capacity constraints, budget/deadline mechanisms, approval trust boundaries, and schema integrity before beginning **Phase 6B.2.2 (Deterministic DAG Execution Engine)**.

### Summary of Findings
- **Total Findings:** 8
- **BLOCKER:** 1 (Delegation Depth and Subtask Limit Policy Contradiction)
- **HIGH:** 3 (Approval Manifest Hash TOCTOU Vulnerability, Unenforced Budget/Deadline Storage, Non-Propagating Child Cancellation)
- **MEDIUM:** 3 (Missing Retry Backoff Execution, Duplicated Webview Contract Drift Risk, Unmapped Schema v7 Domain Fields)
- **LOW:** 1 (Permissive Schema Version Check & Additional Properties Tolerance)

### Overall Readiness Decision
**CONDITIONAL PASS (BLOCKED on Policy Alignment):**  
Phase 6B.2.2 implementation must not proceed until the **Delegation Depth and Child Task Limit Contradiction (F-001)** is formally resolved. If the DAG execution engine attempts to instantiate a validated 15-subtask DAG with depth 4 using legacy `TaskManager.createSubtask()`, the transaction will immediately abort due to legacy Phase 3 hard-coded limits (`MAX_CHILD_TASKS = 10`, `MAX_DELEGATION_DEPTH = 3`).

---

## 2. Architecture and Source Inspection Scope

The audit inspected all components that govern task lifecycles, graph validation, runtime dispatch, and database persistence:

```mermaid
flowchart TD
    MP["MissionPlan JSON (Untrusted Planner Output)"] --> PV["PlanValidator.ts (Phase 6B.2.1)<br>maxSubtasks: 50 · maxDelegationDepth: 5 · maxParallel: 8"]
    PV --> AP["TaskApproval / Governance<br>(task_approvals table)"]
    AP --> TM["TaskManager.ts (Legacy Phase 3 Limits)<br>MAX_CHILD_TASKS: 10 · MAX_DELEGATION_DEPTH: 3"]
    TM --> TD["TaskDispatcher.ts<br>maxConcurrency: 5 · workerTimeout: 120s"]
    TD --> AR["AgentRunner.ts (Loopback Daemon)<br>OS Process Spawn · Timeout: 120s"]
    TM --> DB["SQLite: tasks table (Schema v7)<br>is_mission, plan_id, dag_stage, topological_depth, dag_manifest_json"]
```

---

## 3. Audit 1 — Delegation Depth Consistency Matrix

### 3.1 Trace Analysis

| Component | Source File & Line | Enforced Maximum Depth | Enforced Maximum Subtasks | Scope & Definition of Depth |
| :--- | :--- | :---: | :---: | :--- |
| **`TASK_DELEGATION_LIMITS`** | `shared/task.ts`:238-243 | **3** | **10** | Legacy hierarchical tree depth from root task (`parent_task_id`). |
| **`TaskManager`** | `server/src/taskManager.ts`:754, 760 | **3** | **10** | Rejects `currentDepth >= 3` and `parent.subtaskIds.length >= 10`. |
| **`validateTask()`** | `shared/task.ts`:282-288 | **3** | **10** | Validates `delegationDepth <= 3` and `subtaskIds.length <= 10`. |
| **`PlanValidator`** | `server/src/orchestration/PlanValidator.ts`:29-30, 465 | **5** | **50** | Acyclic graph topological distance (longest dependency path). |
| **`TaskHandoff`** | `server/src/collaborationManager.ts`:368-378 | **None** | **None** | Reassigns `currentTaskId` directly; no hop counter or depth limit. |
| **`TaskDispatcher`** | `server/src/taskDispatcher.ts` | **Agnostic** | **Agnostic** | Dispatches tasks from queue; does not inspect or mutate depth. |
| **Refined Blueprint** | `PHASE_6B_0_...md`:27, 471 | **5** (proposed) | **50** (proposed) | Proposes DAG metadata; does not reconcile legacy Phase 3 limits. |

### 3.2 Audit Questions Answered

1. **What is the actual maximum delegation depth in each component?**  
   - `shared/task.ts` & `TaskManager`: Max depth is **3**. Max child subtasks is **10**.
   - `PlanValidator`: Max depth is **5**. Max subtasks is **50**.
   - `TaskHandoff`: Unbounded (**$\infty$**).
2. **Are the depth counters measuring the same concept?**  
   - **NO.** `TaskManager.delegationDepth` measures **hierarchical parent-child tree depth** (`parent_task_id`). `PlanValidator.subtaskDepths` measures **topological dependency stage distance** in a DAG ($L(v) = \max_{(u, v) \in E} (L(u) + 1)$).
3. **Can a valid MissionPlan exceed a downstream component's limit?**  
   - **YES (Confirmed Defect).** A `MissionPlan` with 25 subtasks and topological depth 4 is completely valid in `PlanValidator` (`maxSubtasks = 50`, `maxDelegationDepth = 5`), but will be rejected with an unhandled exception by `TaskManager.createSubtask()`:
     - Throws `Child task limit reached: parent "..." already has 10 subtasks` once the 11th subtask is attached.
     - Throws `Delegation depth limit reached: maximum allowed depth is 3` if subtasks are chained in `delegationDepth`.
4. **Can a mission enter an infinite or excessive delegation chain?**  
   - Within `PlanValidator`: Impossible. Kahn's algorithm mathematically prevents cycles.
   - Within `TaskManager`: Hard-capped at 3.
   - Within `CollaborationManager` (`TaskHandoff`): **YES.** If agents initiate handoffs repeatedly ($A \rightarrow B \rightarrow A \rightarrow B$), there is no hop counter or cycle detection.

---

## 4. Audit 2 — Parallelism and Concurrency Matrix

### 4.1 Concurrency Boundary Comparison

```mermaid
flowchart LR
    subgraph PlanValidator [PlanValidator: Graph Topology]
        L1["maxParallelSubtasks: 8 (Guideline)<br>Emits warning if Stage Width > 8"]
        L2["Permits up to 50 subtasks in Stage 0"]
    end

    subgraph TaskManager [TaskManager: Hierarchy Limit]
        L3["MAX_CHILD_TASKS: 10 per parent<br>MAX_CONCURRENT_DISPATCH: 5"]
    end

    subgraph TaskDispatcher [TaskDispatcher: Physical Worker Pool]
        L4["maxConcurrency: 5 (Hard Process Ceiling)<br>Queues slot > 5"]
    end

    subgraph AgentRunner [AgentRunner: Process Execution]
        L5["Spawns OS Child Processes<br>Tracks activeExecutions Map"]
    end

    PlanValidator --> TaskManager --> TaskDispatcher --> AgentRunner
```

### 4.2 Concurrency Concept Definitions & Compatibility

| Concurrency Concept | Component | Enforced Value | Enforcement Mechanism |
| :--- | :--- | :---: | :--- |
| **Max Subtasks in a DAG Stage** | `PlanValidator.ts` | **8** (suggested) / **50** (hard) | Line 474 emits `HIGH_PARALLEL_CONCURRENCY` warning if $> 8$; hard error if $> 50$. |
| **Max Eligible Subtasks** | DAG Engine (Phase 6B.2.2) | **Unbounded** (up to stage width) | All subtasks whose dependencies have `completed` become eligible concurrently. |
| **Max Simultaneously Executing Tasks** | `taskDispatcher.ts` | **5** | Line 134 checks `activeWorkers.size >= maxConcurrency`; sets excess tasks to `status: 'queued'`. |
| **Max Active Worker OS Processes** | `taskDispatcher.ts` & `agentRunner.ts` | **5** | Hard bounded by `activeWorkers.size <= 5`. Each active worker maps to 1 OS process (`workerPid`). |

### 4.3 Compatibility Verdict
**COMPATIBLE WITH EXPLICIT QUEUE BUFFERING:**  
The limits are compatible if the DAG Execution Engine understands that a stage with 8 subtasks will not execute 8 processes simultaneously. `TaskDispatcher` will execute the first 5 in parallel, while the remaining 3 remain `queued` until worker slots release. The DAG engine must not block waiting for all 8 tasks to run simultaneously.

---

## 5. Audit 3 — Token Budget and Deadline Enforcement Matrix

### 5.1 Enforcement Status Matrix

| Property | Schema / Contract Column | Enforcement Status | Evidence in Codebase |
| :--- | :--- | :---: | :--- |
| **`mission_budget_tokens`** | `tasks.mission_budget_tokens` | **`STORED_ONLY`** | Column added in Schema v7 (`DEFAULT 100000`). Zero read or enforcement logic in `TaskDispatcher`, `TaskManager`, or `PlanValidator`. |
| **`mission_deadline`** | `tasks.mission_deadline` | **`STORED_ONLY`** | Column added in Schema v7 (`TEXT`). Zero validation before dispatch and zero timeout daemon checking deadline expiry. |
| **`worker_execution_timeout`** | `ActiveWorker.timer` | **`ENFORCED`** | Hard-enforced in `taskDispatcher.ts`:654 (`workerTimeoutMs = 120000`). Kills process with `SIGTERM` / `SIGKILL`. |
| **`runner_execution_timeout`** | `agentRunner.ts:297` | **`ENFORCED`** | Hard-enforced in loopback runner (`timeoutMs = 120000`). Kills child process with `SIGTERM`. |
| **`subtask_retry_limit`** | `tasks.max_retries` | **`ENFORCED`** | Hard-enforced in `taskDispatcher.ts`:772 capping retries at `maxRetries || 3`. |
| **`subtask_retry_backoff`** | `MissionSubtask.retryPolicy.backoffMs` | **`NOT_IMPLEMENTED`** | Contract defines `backoffMs`, but `taskDispatcher.ts`:774 requeues and triggers dispatch immediately with **zero delay**. |
| **`mission_cancellation_propagation`**| `taskDispatcher.ts:1023` | **`NOT_IMPLEMENTED`** | `cancelTask(taskId)` cancels only `taskId`. Active child subtask OS processes are **not killed**. |

### 5.2 Critical Risks
1. **Budget Overrun:** Retried subtasks continue consuming LLM tokens because token consumption is neither tracked nor bounded against `mission_budget_tokens`.
2. **Zombie Child Workers:** Cancelling a mission leaves running child subtask processes alive on runner daemons until their individual 120s timeouts elapse.

---

## 6. Audit 4 — Plan Immutability and Approval Integrity Analysis

### 6.1 Lifecycle Trace: Generated $\rightarrow$ Approved $\rightarrow$ Dispatched

```mermaid
sequenceDiagram
    participant Atlas as Atlas Supreme
    participant PV as PlanValidator
    participant Admin as Operator (Approval)
    participant TM as TaskManager
    participant TD as TaskDispatcher

    Atlas->>PV: Submits MissionPlan JSON
    PV->>PV: validate(plan) -> Valid
    Atlas->>TM: Creates Task (status: waiting_approval)
    Admin->>TM: decideApproval(approvalId, 'approved')
    Note over TM: Task status -> 'queued'.<br>NO HASH STORED. NO MANIFEST SNAPSHOT.
    Note over TM,TD: VULNERABILITY WINDOW (TOCTOU):<br>Any API call can PATCH task or dag_manifest_json.
    TD->>TD: dispatchTask(taskId)
    Note over TD: Checks status !== 'waiting_approval'.<br>DOES NOT REVALIDATE PLAN.<br>DOES NOT CHECK HASH.
    TD->>TD: Executes Mutated Subtasks
```

### 6.2 Time-of-Check to Time-of-Use (TOCTOU) Analysis

1. **Is the exact approved plan persisted?**  
   - Partial. `tasks.dag_manifest_json` stores a JSON string, but `task_approvals` stores only `actionDetails` (a text string), with no snapshot or reference to the manifest.
2. **Can subtask definitions or dependencies change after approval?**  
   - **YES.** `TaskManager.updateTask(taskId, updates)` allows arbitrary modification of `executionCommand`, `requiredCapabilities`, and `subtaskIds` after approval has been granted.
3. **Is the approved plan bound to a cryptographic hash?**  
   - **NO.** There is no SHA-256 hash or immutable content digest in `ADETaskApproval` or `tasks`.
4. **Does dispatch revalidate the plan?**  
   - **NO.** `TaskDispatcher.dispatchTask()` only checks if the task is blocked by incomplete dependencies or if `status === 'waiting_approval'`. It never invokes `PlanValidator.validate()`.
5. **Can task metadata be edited independently of the approved manifest?**  
   - **YES.** `tasks` columns can be updated via REST API while `dag_manifest_json` remains unchanged.
6. **Can a retry or recovery process alter the approved execution graph?**  
   - **YES.** When an execution fails, recovery logic proposing revisions could mutate subtask commands or dependencies without re-entering the `waiting_approval` state.

---

## 7. Audit 5 — Contract and Schema Integrity

### 7.1 Contract Comparison: Shared vs. Webview

- **Shared:** `shared/missionPlan.ts` (132 lines).
- **Webview:** `webview-ui/src/missionPlan.ts` (122 lines).
- **Parity:** All 12 primary types (`MissionPlan`, `MissionSubtask`, `PlanningMetadata`, `SubtaskRetryPolicy`, `TopologicalStage`, `CriticalPathInfo`, `GraphAnalysisResult`, `PlanValidationResult`, `ValidationError`, `ValidationWarning`, `SubtaskRiskLevel`, `MissionPlanDependencyEdge`) are **field-for-field identical**.
- **Difference:** `shared/missionPlan.ts` defines `PlanValidatorOptions` (lines 125-132), which is omitted in webview.
- **Drift Risk:** Because `webview-ui/src/missionPlan.ts` duplicates type definitions rather than re-exporting from `shared/missionPlan.ts`, any future contract changes will desynchronize unless dual-edited.

### 7.2 Schema v7 Verification & Mapping Gaps

1. **Are schema versions explicitly checked?**  
   - `PlanValidator.ts`: Line 84 checks `raw.schemaVersion >= 1`, allowing arbitrary future versions (e.g. `999`). It does not assert `raw.schemaVersion === MISSION_PLAN_SCHEMA_VERSION`.
2. **Are unknown fields rejected?**  
   - `PlanValidator.ts` does not enforce strict key filtering. Extra properties injected into subtasks or root objects are tolerated.
3. **Is persisted `dag_manifest_json` validated when loaded?**  
   - **NO.** `TaskRepository` does not yet map or read `dag_manifest_json`.
4. **Can existing non-mission tasks be affected by schema defaults?**  
   - `is_mission` defaults to `0` for all existing tasks.
   - **Caveat:** `dag_state` defaults to `'planning'`. Any future query filtering by `dag_state` must strictly filter `WHERE is_mission = 1 AND dag_state = ...` to avoid matching legacy tasks.
5. **Migration Rollback Strategy:**  
   - Automated down-migrations do not exist.
   - Rollback recovery relies on the pre-migration backup:  
     `C:\Users\berto\.agent-office\backups\phase6b21-pre-migration-2026-11-24T16-09-04-647Z.db` (565,248 bytes).

---

## 8. Findings Register

| Finding ID | Severity | Category | Title | Exact Source Evidence | Why It Matters | Recommended Resolution | Blocks Phase 6B.2.2? |
| :--- | :---: | :---: | :--- | :--- | :--- | :--- | :---: |
| **F-001** | **BLOCKER** | Architecture | Delegation Depth & Child Task Limits Contradiction | `shared/task.ts:239-240`<br>`taskManager.ts:754, 760`<br>`PlanValidator.ts:29-30` | Valid plans with depth 4-5 or 11-50 subtasks will crash `TaskManager.createSubtask()`. | Update `TASK_DELEGATION_LIMITS` or decouple DAG subtask creation from legacy delegation limits. | **YES** |
| **F-002** | **HIGH** | Security | Approval TOCTOU & Missing Manifest Hash Binding | `taskManager.ts:793-814`<br>`taskDispatcher.ts:110`<br>`shared/task.ts:182` | Manifest can be tampered with after approval; dispatch does not revalidate or verify hash. | Bind `dag_manifest_hash` (SHA-256) to `task_approvals`; revalidate at dispatch. | **NO** (Fix before prod) |
| **F-003** | **HIGH** | Resilience | Unenforced Token Budget and Deadline Columns | `schema.ts:650-651`<br>`taskDispatcher.ts:133-140` | Columns are stored in DB but have zero enforcement logic; runaway missions cannot be stopped. | Implement deadline pre-check and token aggregation in DAG engine. | **NO** (Fix in 6B.2.2) |
| **F-004** | **HIGH** | Reliability | Cancellation Non-Propagation to Child Workers | `taskDispatcher.ts:1023-1070` | Cancelling a mission leaves child OS processes running on runner daemons until 120s timeout. | Recursive cancellation of all child task IDs and OS processes in `cancelTask`. | **NO** (Fix in 6B.2.2) |
| **F-005** | **MEDIUM** | Performance | Missing Retry Backoff in Task Dispatcher | `taskDispatcher.ts:772-778`<br>`missionPlan.ts:14` | Subtasks retry immediately without honoring `retryPolicy.backoffMs`, causing rapid exhaustion. | Add `setTimeout` delayed queue insertion for retry attempts using `backoffMs`. | **NO** (Fix in 6B.2.2) |
| **F-006** | **MEDIUM** | Maintainability| Duplicated Webview MissionPlan Contract | `webview-ui/src/missionPlan.ts:1`<br>`shared/missionPlan.ts:1` | Duplicate type definitions create silent drift risk between backend and webview UI. | Re-export shared types or configure vite path alias `@shared/missionPlan`. | **NO** (Technical debt) |
| **F-007** | **MEDIUM** | Data Integrity | Unmapped Schema v7 Columns in ADETask Domain Model | `shared/task.ts:25-101`<br>`repositories.ts:260-290` | `ADETask` lacks DAG fields (`is_mission`, `dag_stage`, etc.); `TaskRepository` drops them on upsert. | Add optional DAG fields to `ADETask` and map in `TaskRepository.upsertTask()`. | **NO** (Step 1 of 6B.2.2) |
| **F-008** | **LOW** | Robustness | Permissive Schema Version & Additional Properties | `PlanValidator.ts:84, 18` | `raw.schemaVersion >= 1` accepts future incompatible versions; unknown fields not rejected. | Enforce `schemaVersion === MISSION_PLAN_SCHEMA_VERSION`; flag unknown root fields. | **NO** (Quality Polish) |

---

## 9. Phase 6B.2.2 Readiness Decision

### Readiness Verdict: **CONDITIONAL PASS**

Phase 6B.2.2 is **architecturally feasible and sound**, but **BLOCKED from direct execution** until **Finding F-001** is reconciled in the data model and task manager.

### Key Preconditions for Phase 6B.2.2:
1. **Reconcile Delegation vs. DAG Stage Depth:**
   - Define whether `tasks.delegation_depth` remains reserved for agent delegation hierarchy (e.g. Atlas $\rightarrow$ Athena), while `tasks.dag_stage` / `tasks.topological_depth` governs DAG execution order.
   - Update `TASK_DELEGATION_LIMITS` or create a specialized `TaskManager.createMissionSubtasks(missionTaskId, subtasks)` method that bypasses the single-parent limit of 10 subtasks.
2. **Implement Manifest Hashing:**
   - Compute SHA-256 of `dag_manifest_json` and bind to `task_approvals.action_details` or a dedicated `manifest_sha256` column to prevent TOCTOU tampering.
3. **Extend `ADETask` and `TaskRepository`:**
   - Add Schema v7 fields to the domain model so subtask persistence does not drop DAG metadata.

---

## 10. Recommended Remediation Sequence

```mermaid
flowchart TD
    Step1["Step 1: Domain & Policy Alignment (Pre-6B.2.2)<br>• Update TASK_DELEGATION_LIMITS / subtask limits<br>• Add DAG fields to ADETask & TaskRepository<br>• Strict schemaVersion check in PlanValidator"]
    Step2["Step 2: DAG Execution Engine Implementation (Phase 6B.2.2)<br>• DagExecutionEngine.ts: transactional DAG ingestion<br>• Topological stage dispatcher with maxConcurrency 5<br>• Respect retryPolicy.backoffMs delay"]
    Step3["Step 3: Governance & Security Hardening<br>• SHA-256 hash binding in task_approvals<br>• Pre-dispatch manifest revalidation<br>• Recursive cancellation propagation for child workers"]
    Step4["Step 4: Budget & Deadline Watchdog<br>• Mission deadline pre-check in dispatcher<br>• Accumulated token tracking against mission_budget_tokens"]

    Step1 --> Step2 --> Step3 --> Step4
```

---

## 11. Audit Certification

This audit was conducted strictly in read-only mode without modifying production databases, source files, or background service configurations.

- **Verified Database:** `C:\Users\berto\.agent-office\ade-headquarters.db` (Schema v7, Integrity `ok`, 0 FK errors).
- **Verified Backups:** `C:\Users\berto\.agent-office\backups\phase6b21-pre-migration-2026-11-24T16-09-04-647Z.db`.
- **Verified Services:** Standalone server on `127.0.0.1:4627` (PID task `task-6660`), isolated runner daemon on `127.0.0.1:4635` (PID: 29776).
