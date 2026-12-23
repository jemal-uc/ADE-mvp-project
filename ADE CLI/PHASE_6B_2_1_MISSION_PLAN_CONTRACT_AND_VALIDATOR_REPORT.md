# Phase 6B.2.1 — Mission Plan Contract & Deterministic Plan Validator Implementation Report

## Executive Summary

Phase 6B.2.1 establishes the foundational planning contract, schema metadata, and deterministic validation engine for multi-agent mission orchestration in ADE Headquarters.

By formalizing the boundary between **cognitive planning** (Atlas Supreme's domain of reasoning and subtask decomposition) and **deterministic validation** (the system core's domain of graph theory, acyclicity verification, and capacity constraints), this implementation guarantees that no LLM hallucination, circular dependency, or malformed manifest can corrupt the orchestration lifecycle or mutate production SQLite records.

---

## 1. Architectural Boundary & Separation of Concerns

As mandated by Architecture Decision Record ADR-007 and the refined blueprint (`PHASE_6B_0_ARCHITECTURE_REVIEW_AND_REFINED_BLUEPRINT.md`):

| Concern | Cognitive Planning Agent (Atlas Supreme) | Deterministic Plan Validator (`PlanValidator.ts`) |
| :--- | :--- | :--- |
| **Mission Objective Analysis** | Ingests intent; reasons on required subtasks and capabilities. | Validates payload presence, schema types, and length bounds. |
| **Plan Proposal** | Generates candidate `MissionPlan` JSON document. | Treats plan as untrusted input; zero LLM calls during validation. |
| **Subtask Dependencies** | Expresses causal prerequisite graph (`dependencies`). | Enforces DAG acyclicity via Kahn's algorithm; isolates cycle paths. |
| **Execution Staging** | None (does not schedule). | Computes topological stages, parallel groups, and critical path. |
| **Agent Assignment** | Suggests `preferredAgentId` based on role/suitability. | Verifies against `AgentRepository`; verifies active status. |
| **Capability Matching** | Declares `requiredCapabilities` for subtasks. | Cross-validates keys against active `CapabilityRepository` rows. |
| **Execution Authority** | Zero direct database write authority; cannot dispatch. | Gated: plans must validate with zero errors before DAG ingestion. |

---

## 2. Strongly Typed MissionPlan Contract

The shared contract is implemented symmetrically in `shared/missionPlan.ts` and `webview-ui/src/missionPlan.ts`:

### 2.1 Core Types & Interfaces

```typescript
export const MISSION_PLAN_SCHEMA_VERSION = 1;

export type SubtaskRiskLevel = 'low' | 'medium' | 'high' | 'critical';

export interface SubtaskRetryPolicy {
  maxRetries: number;
  backoffMs: number;
}

export interface PlanningMetadata {
  plannerAgentId: string;
  plannerModel: string;
  plannedAt: string;
  planVersion: number;
  estimatedTotalDurationSec?: number;
  estimatedTotalTokens?: number;
  criticalPathDurationSec?: number;
  decompositionRationale?: string;
  [key: string]: unknown;
}

export interface MissionSubtask {
  subtaskId: string;
  title: string;
  objective: string;
  description: string;
  preferredAgentId?: string;
  requiredCapabilities: string[];
  estimatedDurationSec: number;
  dependencies: string[];
  approvalRequired: boolean;
  retryPolicy: SubtaskRetryPolicy;
  riskLevel: SubtaskRiskLevel;
  verificationCriteria: string[];
  expectedArtifacts?: string[];
}

export interface MissionPlan {
  planId: string;
  schemaVersion: number;
  missionTitle: string;
  objective: string;
  constraints: string[];
  workspace: string;
  requestedCapabilities: string[];
  subtasks: MissionSubtask[];
  dependencies?: MissionPlanDependencyEdge[];
  approvalRequirements: string[];
  expectedDeliverables: string[];
  planningMetadata: PlanningMetadata;
}
```

---

## 3. Deterministic Graph Validation & Analysis Engine

Located in `server/src/orchestration/PlanValidator.ts`, the validator implements pure mathematical and relational checks:

### 3.1 Verification Rules
1. **JSON Schema & Structure**: Enforces strict string non-emptiness, valid array shapes, valid risk levels (`'low'`, `'medium'`, `'high'`, `'critical'`), and positive finite durations.
2. **Subtask ID Uniqueness**: Rejects any plan containing duplicate `subtaskId` values (`DUPLICATE_SUBTASK_ID`).
3. **Reference Integrity**: Verifies that every dependency string exists in `subtasks` (`INVALID_DEPENDENCY_REF`).
4. **Self-Dependency Check**: Forbids $A \rightarrow A$ (`SELF_DEPENDENCY`).
5. **DAG Acyclicity via Kahn's Algorithm**:
   - Constructs in-degree counts $d_{\text{in}}(v)$ for all subtasks.
   - Enqueues nodes with $d_{\text{in}} = 0$ (Stage 0 candidates).
   - Iteratively drains queue, decrements successor in-degrees, and accumulates topological order.
   - If accumulated order count $< |V|$, a cycle is proven.
6. **Cycle Path Isolation**: Upon cycle detection, executes 3-color DFS to extract the exact directed cycle (e.g. `T1 -> T2 -> T3 -> T1`) to provide actionable self-correction feedback to Atlas Supreme.
7. **Stage & Parallel Execution Grouping**:
   - Groups tasks by depth $L(v) = \max_{(u, v) \in E} (L(u) + 1)$.
   - Each depth level forms a `TopologicalStage` representing tasks that can run in parallel.
8. **Critical Path Calculation**:
   - Forward pass calculates earliest completion time:
     $$T_{\text{finish}}(v) = T_{\text{duration}}(v) + \max_{u \in \text{deps}(v)} T_{\text{finish}}(u)$$
   - Backtracks from terminal node with maximum finish time to yield critical path sequence and total duration.
9. **Capacity & Constraint Checks**:
   - `maxSubtasks`: default 50 (enforced via `EXCESSIVE_SUBTASKS`).
   - `maxDelegationDepth`: default 5 (enforced via `EXCESSIVE_DEPTH`).
   - `maxParallelSubtasks`: default 8 (emits `HIGH_PARALLEL_CONCURRENCY` warning).
10. **Capability & Agent Cross-Validation**:
    - Queries active `CapabilityRepository` rows: flags any unknown capability key (`UNKNOWN_CAPABILITY`).
    - Queries `AgentRepository`: flags any unknown agent reference (`UNKNOWN_AGENT`).

---

## 4. Database Schema Version 7 Migration

Schema v7 (`dag_orchestration_metadata_v7`) extends the normalized relational database without creating duplicate task tables or breaking existing parent-child foreign keys.

### 4.1 Schema v7 DDL Extensions

```sql
-- Schema Migration 7: dag_orchestration_metadata_v7
ALTER TABLE tasks ADD COLUMN is_mission INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN plan_id TEXT;
ALTER TABLE tasks ADD COLUMN plan_schema_version INTEGER DEFAULT 1;
ALTER TABLE tasks ADD COLUMN dag_stage INTEGER DEFAULT 0;
ALTER TABLE tasks ADD COLUMN topological_depth INTEGER DEFAULT 0;
ALTER TABLE tasks ADD COLUMN dag_state TEXT DEFAULT 'planning';
ALTER TABLE tasks ADD COLUMN dag_manifest_json TEXT DEFAULT '{}';
ALTER TABLE tasks ADD COLUMN mission_budget_tokens INTEGER DEFAULT 100000;
ALTER TABLE tasks ADD COLUMN mission_deadline TEXT;

CREATE INDEX IF NOT EXISTS idx_tasks_is_mission ON tasks(is_mission);
CREATE INDEX IF NOT EXISTS idx_tasks_dag_state ON tasks(dag_state);
CREATE INDEX IF NOT EXISTS idx_tasks_plan_id ON tasks(plan_id);
```

### 4.2 Migration Verification & Evidence
- **Pre-Migration Backup Created & Verified**:
  - Path: `C:\Users\berto\.agent-office\backups\phase6b21-pre-migration-2026-11-24T16-09-04-647Z.db`
  - Size: 565,248 bytes
  - SQLite Integrity: `ok`
  - Foreign Key Violations: 0
  - Baseline Schema Version: 6
- **Live Production Database Upgraded**:
  - Path: `C:\Users\berto\.agent-office\ade-headquarters.db`
  - SQLite Integrity: `ok`
  - Foreign Key Violations: 0
  - Current Schema Version: 7
  - Preserved Historical Records:
    - `agents`: 4 (Atlas Supreme, Athena, Apollo, Goose)
    - `tasks`: 44
    - `executions`: 38
    - `task_approvals`: 10
    - `agent_capabilities`: 20
    - `skill_execution_history`: 0

---

## 5. Comprehensive Quality Gate & Test Evidence

### 5.1 Specialized PlanValidator Test Suite (`server/__tests__/planValidator.test.ts`)
20/20 test assertions passed covering:
- Linear DAG stage progression and critical path sum.
- Embarrassingly parallel DAGs with Stage 0 grouping.
- Diamond DAG branch duration comparison and critical path selection.
- Deterministic queue tie-breaking (alphabetical ordering).
- Direct 2-node circular dependency ($A \rightarrow B \rightarrow A$).
- Multi-node 3-task circular dependency ($T_1 \rightarrow T_2 \rightarrow T_3 \rightarrow T_1$).
- Self-dependency rejection ($A \rightarrow A$).
- Ghost / non-existent dependency reference rejection.
- Duplicate `subtaskId` detection.
- Empty subtasks rejection.
- Maximum subtask limit enforcement ($N > 50$).
- Maximum delegation depth enforcement ($D > 5$).
- High concurrency warning generation.
- Capability key cross-validation against seeded capabilities.
- Unknown capability key rejection (`UNKNOWN_CAPABILITY`).
- Canonical agent validation against `AgentRepository`.
- Unknown agent ID rejection (`UNKNOWN_AGENT`).
- Non-object, null, and malformed payload rejection.
- Missing required fields validation.
- Non-positive / invalid duration rejection.

### 5.2 Server & Webview Test Suites
- **Server Test Suites**: 22/22 test files passed; 328/328 assertions passing.
- **Webview Test Suites**: 2/2 tests passed.
- **Type Check (`check-types`)**: 0 TypeScript compilation errors.
- **Linter (`lint`)**: 0 ESLint warnings or errors.
- **Build (`npm run build`)**: 0 errors; built cleanly into `dist/standalone/server.js` (329.4kb).

### 5.3 Live System Verification
- Standalone Server running on `http://127.0.0.1:4627` (PID in task `task-6660`).
- Runner daemon running on `http://127.0.0.1:4635` (PID: 29776).
- Live query to `http://127.0.0.1:4627/api/agents` verified active canonical agent roster.

---

## 6. Next Phase Transition

Phase 6B.2.1 is complete. ADE Headquarters now possesses a versioned, verified contract and deterministic mathematical validator for mission DAGs.

The next stage will implement **Phase 6B.2.2 — Deterministic DAG Execution Engine**:
- Mapping validated `MissionPlan` graphs into transactional SQLite `tasks` and `task_dependencies` records.
- Deterministic state machine managing stage dispatch, parallel execution batches, and retry policies.
- Visual DAG rendering and execution status tracking in the Task Command Center.
