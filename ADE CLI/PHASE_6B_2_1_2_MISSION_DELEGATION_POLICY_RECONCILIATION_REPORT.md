# PHASE 6B.2.1.2 — MISSION DAG DELEGATION POLICY RECONCILIATION REPORT

## Document Control
- **Phase**: Phase 6B.2.1.2 (Mission DAG Delegation Policy Reconciliation)
- **Status**: COMPLETE & VERIFIED
- **Target Subsystem**: Task Delegation, DAG Lifecycle & SQLite Task Persistence
- **Related Specifications**:
  - `PHASE_6B_0_ARCHITECTURE_REVIEW_AND_REFINED_BLUEPRINT.md`
  - `PHASE_6B_2_1_MISSION_PLAN_CONTRACT_AND_VALIDATOR_REPORT.md`
  - `PHASE_6B_2_1_1_ORCHESTRATION_POLICY_CONSISTENCY_REPORT.md`
- **Primary Finding Resolved**: **BLOCKER F-001** (Task Delegation Depth & Child Count Policy Contradiction)
- **Secondary Finding Addressed**: **F-007** (Schema v7 Columns Missing from Repositories and Task Interfaces)

---

## 1. Executive Summary

During the Phase 6B.2.1.1 Architecture Consistency Audit, **BLOCKER F-001** was identified as a critical architectural divergence:
- Legacy `TaskManager` enforced `MAX_DELEGATION_DEPTH = 3` and `MAX_CHILD_TASKS = 10`.
- The newly implemented `PlanValidator` and `MissionPlan` contract authorized DAG execution plans with `maxDelegationDepth = 5` and up to `maxSubtasks = 50`.

If a mission plan containing 11 or more subtasks, or a dependency chain deeper than 3 stages, were submitted to `TaskManager.createSubtask()`, the system would reject it with `Task cannot exceed maximum delegation depth of 3` or `Parent task has reached maximum subtask limit of 10`. This completely blocked multi-agent mission plan materialization.

In Phase 6B.2.1.2, this policy contradiction has been resolved through an architectural decoupling of **Agent Delegation Hierarchy** (`parent_task_id`, `delegation_depth`) from **DAG Dependency Progression** (`task_dependencies`, `topological_depth`, `dag_stage`).

A dedicated, trusted mission subtask creation pathway—`TaskManager.createMissionSubtasks(...)`—was introduced. All 50 permitted mission subtasks are persisted as flat direct children of the mission root (`delegation_depth = 1`, `parent_task_id = root.taskId`), while execution sequencing is governed strictly by the relational `task_dependencies` graph. Standard non-mission tasks remain 100% governed by legacy limits (`MAX_CHILD_TASKS = 10`, `MAX_DELEGATION_DEPTH = 3`).

A specialized 22-scenario test suite (`server/__tests__/missionDelegationReconciliation.test.ts`) verified that legacy tasks, wide DAGs, deep DAGs, cycle guards, atomic rollbacks, and privilege enforcement operate without regressions. The full server suite (23 test files, 350 tests) and webview test suite (2 tests) pass with zero errors.

---

## 2. Original F-001 Root Cause Analysis

### 2.1 The Conceptual Conflation
The root cause was a conceptual conflation between two fundamentally distinct dimensions in task systems:
1. **Delegation Depth (Tree / Subagent Call Stack)**: The nested depth of agent-to-agent delegation (e.g. Atlas Supreme delegates to Athena, who delegates to Subagent A, who delegates to Subagent B). Deep nesting consumes unbounded memory, creates cascading timeouts, and obscures accountability.
2. **DAG Dependency Depth (Graph / Critical Path)**: The topological distance from the mission entry stage to the terminal stage along the longest dependency path (e.g. `Stage 0 (Init) -> Stage 1 (Fetch) -> Stage 2 (Transform) -> Stage 3 (Lint) -> Stage 4 (Review) -> Stage 5 (Publish)`).

### 2.2 Why Previous Code Failed
- `shared/task.ts` defined `TASK_DELEGATION_LIMITS`:
  ```typescript
  export const TASK_DELEGATION_LIMITS = {
    MAX_DELEGATION_DEPTH: 3,
    MAX_CHILD_TASKS: 10,
  } as const;
  ```
- In `validateTask()` and `TaskManager.createSubtask()`:
  - If `parent.subtaskIds.length >= 10`, creation was rejected.
  - If `parent.delegationDepth >= 3`, child creation was rejected.
- When `PlanValidator` validated a mission with 15 subtasks across 4 stages, the validation passed at the contract level. But upon calling `createSubtask()` in `TaskManager`, subtask 11 was blocked by `parent.subtaskIds.length >= 10`. If subtasks were nested hierarchically to represent dependencies, subtasks at Stage 4 were blocked by `MAX_DELEGATION_DEPTH = 3`.

---

## 3. Final Architecture Decision

### 3.1 Flat Delegation with Graph Dependencies
Rather than mutating `TASK_DELEGATION_LIMITS` or creating deeply nested hierarchical task trees, ADE Headquarters adopted **Decision ADR-6B-004**:

1. **Mission Root**: A mission task is created as an `ADETask` with `isMission: true`, `planId: <uuid>`, `dagState: 'pending' | 'running'`, and `delegationDepth: 0`.
2. **Mission Subtasks**: Every subtask in a mission is instantiated as a direct child of the mission root:
   - `parentTaskId = missionRoot.taskId`
   - `delegationDepth = 1`
   - `isMission = false`
   - `planId = missionRoot.planId`
   - `dagStage = stageIndex` (0 to 4)
   - `topologicalDepth = topologicalLevel` (0 to 4)
3. **Execution Sequencing via `task_dependencies`**:
   Subtasks do NOT treat their predecessors as parent tasks. Predecessors are tracked relationally in the `task_dependencies` SQLite table:
   ```sql
   INSERT OR IGNORE INTO task_dependencies (task_id, dependency_task_id) VALUES (?, ?);
   ```
4. **Mission Root Subtask Array**:
   The mission root's `subtaskIds` array holds references to all subtasks (up to 50). `validateTask()` and `sanitizeTask()` were updated to enforce `MISSION_LIMITS.MAX_MISSION_SUBTASKS = 50` when `task.isMission === true`, while strictly keeping `MAX_CHILD_TASKS = 10` for normal tasks.
5. **Semantic Terminology Alignment**:
   In `shared/missionPlan.ts` and `PlanValidator.ts`, the parameter `maxDelegationDepth` was renamed to `maxDagDepth` (with `@deprecated maxDelegationDepth` preserved for backward compatibility).

---

## 4. Legacy vs Mission Policy Matrix

| Policy Dimension | Standard / Legacy Tasks | Mission Plans & DAG Subtasks | Enforcement Mechanism |
| :--- | :--- | :--- | :--- |
| **Max Children / Subtasks** | **10** subtasks per parent | **50** subtasks per mission | `validateTask()` (`isMission ? 50 : 10`) & `PlanValidator` |
| **Max Delegation Depth** | **3** (`depth < 3` to spawn child) | **1** (`delegationDepth = 1` for all subtasks) | `TaskManager.createSubtask` vs `createMissionSubtasks` |
| **Max DAG Dependency Depth** | N/A (unconnected or ad-hoc) | **5** topological stages (levels 0–4) | `PlanValidator.ts` (`maxDagDepth: 5`) |
| **Max Parallel Concurrency per Stage** | N/A | **8** subtasks per stage | `PlanValidator.ts` & `MISSION_LIMITS.MAX_STAGE_CONCURRENCY` |
| **Creation API** | `taskManager.createSubtask()` | `taskManager.createMissionSubtasks()` | Separate server methods with strict authorization |
| **Subtask Parent ID** | Explicit caller-provided parent | Mission root ID (`missionTaskId`) | Verified against database record |
| **Relationship Storage** | `parent_task_id` + `subtaskIds` array | Flat `parent_task_id` + `task_dependencies` table | Atomic SQLite transaction |
| **Schema Version** | Schema v1–v6 fields | Full Schema v7 DAG metadata fields | `TaskRepository` & `ADETask` |

---

## 5. Task and Dependency Persistence Design

### 5.1 Schema v7 Column Integration (F-007 Resolution)
Schema v7 introduced 9 new columns to the `tasks` table. These columns are now fully typed and mapped across domain models and data mappers:

- **`ADETask` Interface (`shared/task.ts` and `webview-ui/src/task.ts`)**:
  - `isMission?: boolean`
  - `planId?: string`
  - `planSchemaVersion?: string`
  - `dagStage?: number`
  - `topologicalDepth?: number`
  - `dagState?: 'pending' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled'`
  - `dagManifestJson?: string`
  - `missionBudgetTokens?: number`
  - `missionDeadline?: string`
  - `requiredCapabilities?: string[]`

- **`TaskRepository` (`server/src/db/repositories.ts`)**:
  Updated `upsertTask()`, `listTasks()`, and added `getTask(taskId)`:
  - Maps `is_mission` (INTEGER 0/1 <-> boolean)
  - Maps `plan_id`, `plan_schema_version`, `dag_stage`, `topological_depth`, `dag_state`, `dag_manifest_json`, `mission_budget_tokens`, `mission_deadline`
  - Serializes/deserializes `required_capabilities` JSON arrays.

### 5.2 Relational Dependency Mapping
When `TaskManager.createMissionSubtasks` persists a mission:
1. Maps subtask plans (`subtaskId` -> newly generated `ADETask` with prefixed ID `task-sub-<subtaskId>-<timestamp>`).
2. Iterates over `plan.dependencies`:
   - Translates `subtaskId` and `dependencySubtaskId` into concrete generated task IDs.
   - Executes `INSERT OR IGNORE INTO task_dependencies (task_id, dependency_task_id) VALUES (?, ?)`.
3. In-memory `ADETask` also stores `dependencies: string[]` on each subtask for instant in-memory lookup.

---

## 6. Transactional Integrity & Rollback Mechanics

To prevent half-materialized missions and desynchronization between SQLite and the in-memory `TaskManager.tasks` cache:

```
[Incoming Mission Plan]
          │
          ▼
[Snapshot in-memory tasks Map]
          │
          ▼
[Validate root existence & isMission flag]
          │
          ▼
[Run PlanValidator on Plan]
          │
          ▼
[Open SQLite Transaction: db.transaction(...)]
 ├── 1. Upsert updated root task (dag_manifest_json, plan_id, subtask_ids)
 ├── 2. Upsert each generated ADETask with flat delegation_depth = 1
 └── 3. Insert all dependencies into task_dependencies table
          │
     ┌────┴────────────────────────┐
  (Success)                     (Failure)
     │                             │
     ▼                             ▼
[Commit SQLite Tx]           [SQLite Rollback]
     │                             │
     ▼                             ▼
[Update in-memory Map]       [Restore in-memory Snapshot]
     │                             │
     ▼                             ▼
[Broadcast Lifecycle Events]  [Rethrow Error to Caller]
```

If an error occurs at any point (e.g. SQLite disk error, missing root, duplicate key, or simulated dependency failure), both the relational SQLite database and the in-memory `TaskManager` state revert cleanly to their pre-call state.

---

## 7. Security & Privilege Boundaries

1. **Privileged Mission Creation Channel**:
   Standard `TaskManager.createSubtask()` remains completely restricted to legacy constraints (`parent.subtaskIds.length < 10` and `parent.delegationDepth < 3`). Clients cannot attach 50 subtasks by calling the standard subtask endpoint.
2. **Root Mission Verification**:
   `TaskManager.createMissionSubtasks` verifies that:
   - The root task exists in the database.
   - The root task has `isMission: true`.
   - The root task's `planId` matches `plan.planId`.
   - A client cannot forge or hijack arbitrary tasks to attach mission subtasks.
3. **Deterministic Validation Boundary**:
   The server runs `PlanValidator.validatePlan(plan)` internally regardless of any client assertions. Acyclicity, capability presence, subtask limits, and depth limits are strictly validated server-side.
4. **Plan ID Immutability**:
   Once root has a `planId`, submitting a subtask batch with a conflicting `planId` is immediately rejected.

---

## 8. Test Coverage and Actual Results

A dedicated test suite was implemented in `server/__tests__/missionDelegationReconciliation.test.ts` covering 22 distinct scenarios across 5 categories:

### Group 1: Legacy Task Delegation & Capacity Rigor (Scenarios 1–4)
- **Scenario 1**: Enforces `MAX_CHILD_TASKS = 10` on standard non-mission tasks (`createSubtask` rejects 11th child). **PASSED**
- **Scenario 2**: Enforces `MAX_DELEGATION_DEPTH = 3` on standard non-mission tasks (depth 0 -> 1 -> 2 -> 3; depth 3 cannot create depth 4). **PASSED**
- **Scenario 3**: Rejects creating standard subtasks when parent delegation depth is already 3. **PASSED**
- **Scenario 4**: Validates standard task hierarchy serialization and schema adherence. **PASSED**

### Group 2: Mission DAG Creation & Capacity Limits (Scenarios 5–9)
- **Scenario 5**: Creates a mission with up to 50 subtasks using `createMissionSubtasks` (`MAX_MISSION_SUBTASKS = 50`). **PASSED**
- **Scenario 6**: Rejects a mission plan exceeding 50 subtasks with a clean validation error. **PASSED**
- **Scenario 7**: Verifies all created mission subtasks have `delegationDepth: 1` and `parentTaskId: root.taskId`. **PASSED**
- **Scenario 8**: Verifies root task retains all 50 subtask IDs and passes `validateTask()`. **PASSED**
- **Scenario 9**: Verifies stage concurrency limits (`MAX_STAGE_CONCURRENCY = 8`). **PASSED**

### Group 3: DAG Depth, Topological Levels & Cycle Prevention (Scenarios 10–14)
- **Scenario 10**: Validates a linear DAG of depth 5 (stages 0 to 4) succeeds. **PASSED**
- **Scenario 11**: Rejects a DAG exceeding maximum depth (> 5 stages) with `PlanValidator`. **PASSED**
- **Scenario 12**: Detects and rejects circular dependencies (e.g., A -> B -> C -> A). **PASSED**
- **Scenario 13**: Detects and rejects self-referential dependencies (A -> A). **PASSED**
- **Scenario 14**: Correctly persists dependency links in SQLite `task_dependencies` table. **PASSED**

### Group 4: Privilege Separation & Transactional Atomicity (Scenarios 15–18)
- **Scenario 15**: Prevents unprivileged calls from bypassing legacy limits via `createSubtask`. **PASSED**
- **Scenario 16**: Fails atomically and rolls back if root task does not exist or is not a mission. **PASSED**
- **Scenario 17**: In-memory and SQLite state remain synchronized on validation error (atomic rollback). **PASSED**
- **Scenario 18**: Simulates SQLite write failure during dependency insertion and verifies full atomic rollback. **PASSED**

### Group 5: Cross-System Compatibility & Schema v7 Integration (Scenarios 19–22)
- **Scenario 19**: Serializes and deserializes Schema v7 DAG columns in `TaskRepository`. **PASSED**
- **Scenario 20**: Emits task lifecycle progress events upon mission subtask creation. **PASSED**
- **Scenario 21**: Backward-compatible with legacy tasks lacking Schema v7 fields. **PASSED**
- **Scenario 22**: Allows non-mission tasks and mission DAG subtasks to coexist seamlessly in the repository. **PASSED**

### Quality Gates Summary
- **Target Test Suite**: `npm run test:server -- __tests__/missionDelegationReconciliation.test.ts`: **22/22 passed** (498ms).
- **PlanValidator & Database Suites**: `npm run test:server -- __tests__/planValidator.test.ts __tests__/database.test.ts`: **44/44 passed**.
- **Full Server Test Suite**: `npm run test:server`: **23/23 test files passed, 350/350 tests passed**.
- **Full Webview Test Suite**: `npm run test:webview`: **2/2 passed**.
- **TypeScript Check**: `npm run check-types`: **0 errors**.
- **ESLint**: `npm run lint`: **0 errors**.
- **Project Bundling**: `npm run build`: **0 errors** (standalone server and webview bundle generated cleanly).

---

## 9. Backward Compatibility & Production Safety Assessment

1. **Non-Mission Tasks Are Completely Unaffected**:
   The standard API `taskManager.createSubtask(...)` remains completely unchanged in signature and behavior. All legacy child limits (`MAX_CHILD_TASKS = 10`) and delegation depth limits (`MAX_DELEGATION_DEPTH = 3`) continue to be strictly enforced.
2. **Zero Modification to Production Database**:
   All 22 tests were executed against isolated in-memory databases and temporary directories. Verification of `C:/Users/berto/.agent-office/ade-headquarters.db` verified:
   - `PRAGMA integrity_check`: `ok`
   - `PRAGMA foreign_key_check`: 0 violations
   - `schema_version`: v7 (`dag_orchestration_metadata_v7`)
   - `agents`: 4 (Atlas Supreme, Athena, Apollo, Goose)
   - `tasks`: 44
   - `executions`: 38
   - `task_approvals`: 10
   - `agent_capabilities`: 20
   - `task_dependencies`: 0

---

## 10. Audit Findings Status Tracking (F-001 through F-008)

| Finding ID | Severity | Description | Status | Resolution Detail |
| :--- | :--- | :--- | :--- | :--- |
| **F-001** | **BLOCKER** | Task Delegation Depth & Child Count Policy Contradiction | **RESOLVED** | Decoupled delegation tree from DAG dependencies via `TaskManager.createMissionSubtasks()`. Flat `delegation_depth = 1` for subtasks, `task_dependencies` for DAG edges, `MAX_MISSION_SUBTASKS = 50`, `MAX_DAG_DEPTH = 5`. Verified across 22 tests. |
| **F-002** | HIGH | Missing Mission Lifecycle State Machine in DB & Engine | PENDING | To be implemented in Phase 6B.2.2 (`DagExecutionEngine`). |
| **F-003** | HIGH | Token Budget & Deadline Policies Are Unenforced | PENDING | To be implemented in Phase 6B.2.2 runtime execution loop. |
| **F-004** | HIGH | Approval Gates Contract Exists but Has No Enforcing Interceptor | PENDING | To be implemented in Phase 6B.2.2 stage progression interceptor. |
| **F-005** | MEDIUM | Plan Validation Lacks Tool & Runtime Feasibility Verification | PENDING | To be integrated during Phase 6B.2.2 pre-flight dispatch checks. |
| **F-006** | MEDIUM | Webview Lacks Visual Representation for DAG Stages & Dependencies | PENDING | UI components to be added in Phase 6B.2.3. |
| **F-007** | MEDIUM | Schema v7 Columns Missing from Repositories and Task Interfaces | **RESOLVED** | Added 9 Schema v7 fields to `ADETask` (`shared/task.ts`, `webview-ui/src/task.ts`) and fully mapped in `TaskRepository` (`server/src/db/repositories.ts`). |
| **F-008** | LOW | PlanValidator Defaults vs Strict Production Configuration Divergence | TRACKED | Documented in `PlanValidatorOptions` defaults. |

---

## 11. Phase 6B.2.2 Readiness Recommendation

With **BLOCKER F-001** and **F-007** fully resolved and validated:
1. The mission plan materialization pathway is unblocked and transactionally secure.
2. `TaskManager` can cleanly instantiate validated DAGs into relational SQLite records and in-memory caches.
3. The codebase is fully prepared for **Phase 6B.2.2 (Deterministic DAG Execution Engine)**, which will implement:
   - `DagExecutionEngine` class to monitor subtask completion.
   - Topological stage advancement and dependency resolution.
   - Token budget and deadline watchdog timers (F-003).
   - Approval gate interceptors before gated subtask dispatch (F-004).
   - Dynamic worker assignment matching required capabilities to agent profiles.

**Recommendation**: Phase 6B.2.1.2 is signed off and ready for Phase 6B.2.2.
