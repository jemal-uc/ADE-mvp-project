# PHASE 6B.0 — ARCHITECTURE DESIGN REVIEW & REFINED BLUEPRINT
## Rigorous Architectural Governance, Deterministic Orchestration Boundaries, and Calibrated Multi-Agent Intelligence Blueprint

- **Project:** ADE Headquarters — Multi-Agent AI Orchestration Platform
- **Source Document Reviewed:** `PHASE_6B_AGENT_INTELLIGENCE_AND_ORCHESTRATION_BLUEPRINT.md`
- **Document Version:** 2.0.0-REFINED
- **Current Database Schema Version:** 6 (`capability_evidence_governance_v6`)
- **Target Schema Sequence:** Schema v5 (Capabilities & Skills) $\rightarrow$ Schema v6 (Capability Evidence Governance) $\rightarrow$ Schema v7 (Native DAG Metadata Extensions)
- **Author:** Atlas Supreme (Chief AI Architect) & Antigravity Engineering Review Board
- **Date:** November 24, 2026
- **Status:** **APPROVED ARCHITECTURAL SPECIFICATION & REFINED IMPLEMENTATION BLUEPRINT**

---

## 1. Original Blueprint Review

The initial blueprint (`PHASE_6B_AGENT_INTELLIGENCE_AND_ORCHESTRATION_BLUEPRINT.md`) established an inspiring and comprehensive vision for transforming ADE Headquarters from a single-task execution harness into a collaborative multi-agent platform. 

### Positive Architectural Strengths Preserved
1. **Empirical Grounding:** The blueprint correctly inventoried existing repository foundations (Canonical identities: Atlas Supreme, Athena, Apollo, Goose; Runtime isolation: `profile-host-default` vs `profile-research-isolated` on port 4635; Relational Schema v4 with 0 foreign key violations).
2. **Commitment to Cognitive Autonomy:** It recognized that true swarming requires decomposing high-level mission goals, managing structured task handoffs, and conducting peer reviews before deliverable sign-off.
3. **Structured Collaboration Contracts:** It leveraged the shared TypeScript contracts (`AgentMessage`, `TaskHandoff`, `SharedMemory`, `AgentReview`) established in Phase 4.

### Critical Deficiencies Identified in Design Review
1. **Conflation of Cognitive Planning and Deterministic Control:** The original design assigned both reasoning/planning and deterministic state execution to Atlas Supreme. Giving an LLM direct ownership of DAG state transitions, retries, concurrency bounds, and security checks creates severe failure modes (hallucinated task completions, cyclic dependencies, bypassed security policies).
2. **Premature Runtime Classification:** The blueprint proposed `profile-goose-local` on port 4636 as an existing runtime adapter. In reality, Goose is only detected via process scanning; no verified loopback daemon, authentication handshake, or execution wrapper exists for Goose.
3. **Unnecessary Entity Duplication (Schema Drift):** The blueprint proposed a separate `missions` table that largely duplicated the existing `tasks` table, ignoring that the current schema already supports parent-child task hierarchies (`parent_task_id`, `delegation_depth`, `subtask_ids`) and relational dependencies (`task_dependencies`).
4. **Arbitrary Workload Scoring Weights:** Magic scoring coefficients ($+40, +25, -15$) were presented as final formulas without calibration methodology, shadow evaluation, or historical backtesting.
5. **Permissive Memory Context Injection:** The proposal to inject the "top-3 memories" into agent prompts lacked sensitivity classification, project-level access control, and fact-vs-hypothesis boundary enforcement, risking cross-project context contamination.
6. **Incomplete Failure & Recovery Semantics:** The blueprint lacked deterministic recovery mechanisms for planner hallucinations, runner disconnects, partial DAG execution, and conflicting agent findings.

---

## 2. Design Gaps and Architectural Risks

```mermaid
graph TD
    subgraph RISKS["Identified Architectural Vulnerabilities"]
        R1["Risk 1: Cognitive Agency Bypass<br>LLM hallucinating task completion or skipping security approval"]
        R2["Risk 2: Unverified Runtime Assumption<br>Treating Goose port 4636 as functional before building daemon"]
        R3["Risk 3: Relational Schema Duplication<br>Creating missions table when tasks table already supports hierarchies"]
        R4["Risk 4: Context Contamination<br>Injecting cross-project memories without strict workspace boundary"]
        R5["Risk 5: Cascade DAG Deadlock<br>One failing subtask blocking entire mission with no recovery path"]
    end

    subgraph REFINEMENTS["Refined Architectural Countermeasures"]
        C1["Strict Separation: Atlas Proposes, Deterministic Engine Enforces"]
        C2["Two-Tier Runtime Model: Verified Operational vs Candidate Prototype"]
        C3["Native Schema Extension: Augment tasks table in Schema v5 & v6"]
        C4["Project-Bounded Memory ACL & Fact/Hypothesis Governance"]
        C5["Fault-Tolerant DAG State Machine with Topological Recovery"]
    end

    R1 --> C1
    R2 --> C2
    R3 --> C3
    R4 --> C4
    R5 --> C5
```

---

## 3. Revised Target Architecture

The refined architecture introduces an unbreachable boundary between **Cognitive Reasoning** (LLM prompt-driven synthesis) and **Deterministic Orchestration** (state-machine-driven execution, security enforcement, and relational consistency):

```mermaid
graph TB
    subgraph PRESENTATION["Presentation Layer (Webview & Canvas UI)"]
        UI_CANVAS["Virtual Office Canvas & Desk Seating"]
        UI_ROSTER["AI Team Roster & Presence"]
        UI_COMMAND["Task Command Center & DAG Mission Board"]
        UI_COLLAB["Collaboration Center (Messages · Handoffs · Reviews)"]
        UI_INTEL["Historical Intelligence Center"]
    end

    subgraph COGNITIVE["Cognitive Layer (LLM Reasoning Agents)"]
        ATLAS_PLANNER["Atlas Supreme<br>(Mission Decomposition & Deliverable Synthesis)"]
        ATHENA_WORKER["Athena<br>(Isolated Deep Research & Empirical Analysis)"]
        APOLLO_AUDITOR["Apollo<br>(Independent Security & Peer Review Verification)"]
        GOOSE_WORKER["Goose<br>(Implementation & Refactoring Specialist)"]
    end

    subgraph DETERMINISTIC["Deterministic Orchestration Engine (Core Backend)"]
        PLAN_VALIDATOR["JSON Schema & Topological Invariant Validator"]
        DAG_CONTROLLER["DAG State Machine & Dependency Resolver"]
        SCHEDULER_GATE["Eligibility Gatekeeper & Baseline Scheduler"]
        CONCURRENCY_MGR["Bounded Concurrency & Timeout Monitor (Max 5, 120s)"]
        GOVERNANCE_GATE["Administrative Approval Inbox & Risk Classifier"]
        IDEMPOTENCY_ENGINE["Dispatch Idempotency & Provenance Logger"]
    end

    subgraph KNOWLEDGE["Memory & Intelligence Layer"]
        CAP_REGISTRY["Agent Capability & Skill Registry (Schema v5)"]
        MEMORY_STORE["Governed Layered Memory (Project-Bounded ACL)"]
        ANALYTICS_STORE["Historical Analytics & Calibration Engine"]
    end

    subgraph RUNTIME_TIERS["Runtime Execution Abstraction"]
        subgraph OPERATIONAL["Tier 1: Formally Verified Operational Runtimes"]
            HOST_RUNNER["Host Antigravity Runner<br>(profile-host-default · Port 4627)"]
            ISOLATED_RUNNER["Secondary Isolated Antigravity Runner<br>(profile-research-isolated · Port 4635)"]
        end
        subgraph CANDIDATE["Tier 2: Candidate Runtime (Prototype Track)"]
            GOOSE_RUNNER["Goose Daemon Candidate<br>(Requires Loopback Daemon & Verification)"]
        end
    end

    PRESENTATION --> DETERMINISTIC
    DETERMINISTIC <--> COGNITIVE
    DETERMINISTIC --> KNOWLEDGE
    DETERMINISTIC --> OPERATIONAL
    DETERMINISTIC -.-> CANDIDATE
```

---

## 4. Deterministic Orchestration Boundary (Atlas Supreme vs. Orchestration Engine)

### 4.1 Strict Responsibility Matrix

| Responsibility Domain | Cognitive Planning Agent (Atlas Supreme) | Deterministic Orchestration Engine (System Core) |
| :--- | :--- | :--- |
| **Mission Objective Analysis** | **OWNS:** Interprets natural language intent, scope, and technical complexity. | **READ-ONLY:** Ingests user input payload, validates payload size and auth. |
| **Task Decomposition** | **PROPOSES:** Generates subtask DAG as a structured JSON plan document. | **VALIDATES:** Enforces strict JSON Schema; verifies acyclicity via Kahn's algorithm. |
| **Agent Assignment** | **RECOMMENDS:** Suggests candidate agent based on prompt reasoning. | **ENFORCES:** Evaluates hard eligibility rules (online, verified runtime, ACLs). Overrides invalid suggestions. |
| **DAG State Transitions** | **CANNOT ALTER:** Has zero direct write access to task status. | **OWNS:** Deterministically moves tasks: `pending` $\rightarrow$ `ready` $\rightarrow$ `dispatched` $\rightarrow$ `running` $\rightarrow$ `reviewing` $\rightarrow$ `completed`. |
| **Execution & Concurrency** | **CANNOT SPAWN:** Cannot spawn OS processes directly. | **OWNS:** Manages worker pool (max 5 parallel processes), enforces timeouts ($120$s default), tracks OS PIDs. |
| **Retries & Recovery** | **PROPOSES REVISION:** Generates rework instructions based on review findings. | **OWNS:** Increments `retry_count`, caps revisions at $2$, halts execution if budget exceeded. |
| **Security & Approvals** | **PROMPTS:** Indicates when an action may require approval. | **ENFORCES:** Transitions task to `waiting_approval`, logs to `task_approvals`, gates worker execution. |
| **Deliverable Synthesis** | **OWNS:** Summarizes outputs into a coherent human-readable executive report. | **ARCHIVES:** Persists report and artifact SHA-256 hashes to `execution_artifacts`. |

### 4.2 Recovery from Planner Failures
When Atlas Supreme fails during cognitive planning:
1. **Malformed JSON / Schema Violation:** The Plan Validator catches the syntax/schema error, constructs an error diagnostic string, and sends it back to Atlas in a single self-correction turn (max 1 retry).
2. **Cyclic Graph Generation:** If a cycle is detected, the engine rejects the manifest and requests a topological planar graph.
3. **Repeated Planner Failure:** If Atlas fails twice, the engine falls back to **Operator Assisted Planning Mode**: presents the raw mission to the operator in the Task Command Center to create tasks manually.

---

## 5. Verified versus Proposed Runtime Adapters

To maintain production integrity, runtime backends are strictly tiered:

### 5.1 Tier 1: Formally Verified Operational Runtimes

| Runtime Profile ID | Provider | Operating User Context | Endpoint | Workspace Boundary | Verification Evidence |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `profile-host-default` | `antigravity` | `gilberto-pc\berto` | `http://127.0.0.1:4627` | Host project directory | Phase 1–5 live executions; `agy.exe` PID 28940 active. |
| `profile-research-isolated` | `antigravity` | `gilberto-pc\ade-research-runner` | `http://127.0.0.1:4635` | `C:\ADE-Isolated-Workspace` | Phase 6A.4 end-to-end verified LLM mission execution (`task-mwukky3g-ez97`); NTFS ACL verified. |

### 5.2 Tier 2: Candidate Runtime (Goose Integration Roadmap)
Goose is currently classified as an **Unverified Candidate**. Before Goose can receive dispatched missions:
- [ ] **Prerequisite 1: Standalone Runner Daemon:** A background loopback HTTP daemon (`agentRunner.ts` instance) must be implemented for Goose, running under a dedicated port.
- [ ] **Prerequisite 2: Loopback IPC Contract:** The runner must implement `/verify`, `/dispatch`, `/cancel`, and `/health` matching the ADE Runner Protocol.
- [ ] **Prerequisite 3: Headless Execution Protocol:** A deterministic wrapper for `goose.exe` or `node ... goose.js` that executes commands in headless mode without hanging on interactive TUI prompts.
- [ ] **Prerequisite 4: Automated Verification Test:** A dedicated test suite in `server/__tests__/gooseRunner.test.ts` passing automated health checks and task execution.

*Policy: The scheduler must never route tasks to Goose until Prerequisites 1–4 are formally closed.*

---

## 6. Sequential Database Migration Plan

Rather than creating duplicate tables or jumping versions, migrations follow a strict sequential path:

```mermaid
flowchart LR
    V4[Schema v4: Current Stable<br>4 Canonical Agents · Seating · Baseline Seeds] --> V5[Schema v5: Capability Registry<br>agent_capabilities · skill_execution_history]
    V5 --> V6[Schema v6: Governance & Evidence Hardening<br>RESTRICT FK · lifecycle_state · idempotency · review_id]
    V6 --> V7[Schema v7: Native DAG Metadata<br>tasks table DAG extensions · No duplicate missions table]
```

### 6.1 Schema Version 5: Agent Capability & Skill Registry (`capabilities_and_skills_v5`)
Adds fine-grained competency tracking without touching task execution tables (Implemented in Phase 6B.1).

### 6.2 Schema Version 6: Capability Evidence Governance & Hardening (`capability_evidence_governance_v6`)
Remediates trust-boundary and data retention vulnerabilities identified in Phase 6B.1.1:
1. Replaces unsafe `ON DELETE CASCADE` on `skill_execution_history(capability_id)` with `ON DELETE RESTRICT` to preserve historical evidence.
2. Introduces `lifecycle_state` (`active`, `archived`, `deprecated`), `archived_at`, and `archive_reason` columns to `agent_capabilities`.
3. Adds `review_id` foreign key referencing `reviews(review_id)`.
4. Adds unique index on `idempotency_key` across `(capability_id, task_id, execution_id, evidence_source)` to prevent replay attacks.
5. Adds `created_by` audit column.

### 6.3 Schema Version 7: Native DAG Metadata Extensions (`dag_orchestration_metadata_v7`)
Extends the existing relational schema for multi-stage mission DAGs (Phase 6B.2):
```sql
-- Extend existing tasks table with DAG orchestration metadata
ALTER TABLE tasks ADD COLUMN is_mission INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN dag_state TEXT DEFAULT 'planning'; -- planning, scheduled, executing, reviewing, completed, failed
ALTER TABLE tasks ADD COLUMN dag_manifest_json TEXT DEFAULT '{}';
ALTER TABLE tasks ADD COLUMN mission_budget_tokens INTEGER DEFAULT 100000;
ALTER TABLE tasks ADD COLUMN mission_deadline TEXT;

CREATE INDEX IF NOT EXISTS idx_tasks_is_mission ON tasks(is_mission);
CREATE INDEX IF NOT EXISTS idx_tasks_dag_state ON tasks(dag_state);
```
*Architectural Advantage: All existing task APIs (`GET /api/tasks`, `POST /api/tasks/:id/dispatch`), Kanban UI boards, and historical intelligence metrics instantly work with multi-stage missions without code duplication.*

---

## 7. Adaptive Workload Intelligence: Calibration Methodology

To avoid relying on arbitrary magic numbers, adaptive workload scoring is introduced through a **six-stage empirical calibration methodology**:

```mermaid
flowchart TD
    S1["Stage 1: Hard Gatekeeper<br>(Security, Online Status, ACLs -> -Infinity if failed)"]
    S2["Stage 2: Deterministic Baseline Scheduler<br>(Current verified logic in taskManager.ts)"]
    S3["Stage 3: Shadow-Scoring Mode<br>(Compute candidate scores in telemetry without altering dispatch)"]
    S4["Stage 4: Historical Backtesting<br>(Replay 44 tasks & 38 executions through scoring model)"]
    S5["Stage 5: Coefficient Calibration<br>(Adjust weights based on observed latency & success correlations)"]
    S6["Stage 6: Controlled Production Activation<br>(Feature-flagged activation with instant fallback)"]

    S1 --> S2 --> S3 --> S4 --> S5 --> S6
```

### 7.1 Hard Eligibility Gate (Evaluated First)
```typescript
if (!targetRuntimeProfile || targetRuntimeProfile.status !== 'online') {
  return { eligible: false, score: -Infinity, reason: 'Target runtime profile is offline' };
}
if (targetRuntimeProfile.verificationStatus !== 'verified') {
  return { eligible: false, score: -Infinity, reason: 'Target runtime profile is unverified' };
}
if (task.requiredRuntime && agent.runtime !== task.requiredRuntime) {
  return { eligible: false, score: -Infinity, reason: 'Runtime provider mismatch' };
}
```

### 7.2 Calibrated Scoring Formula
Once eligible, candidate suitability is scored across normalized $[0, 1]$ sub-indices:
$$\text{Candidate Score} = w_1 \cdot C_{\text{skill}} + w_2 \cdot T_{\text{track}} + w_3 \cdot A_{\text{avail}} + w_4 \cdot W_{\text{workspace}}$$
- Initial Weights (Pre-Calibration): $w_1 = 0.35, w_2 = 0.25, w_3 = 0.25, w_4 = 0.15$
- Normalized Range: $\text{Score} \in [0.0, 1.0]$
- Calibration Criteria: Replay historical task data to ensure that Atlas Supreme wins architectural tasks, Athena wins research tasks, Apollo wins security tasks, and Goose wins implementation tasks.

---

## 8. Organizational Memory Governance Model

### 8.1 Six-Tier Governed Hierarchy

```mermaid
classDiagram
    class MemoryEntity {
        +string memoryId
        +MemoryScope scope
        +string ownerAgentId
        +string department
        +string workspacePath
        +SensitivityClassification sensitivity
        +boolean isHypothesis
        +float confidenceScore
        +string verifiedByAgentId
        +string expiresAt
        +int version
        +string[] tags
    }

    class MemoryScope {
        <<enumeration>>
        AGENT_PRIVATE
        TEAM
        PROJECT
        GLOBAL
        EPISODIC
        SEMANTIC
    }

    class SensitivityClassification {
        <<enumeration>>
        PUBLIC
        INTERNAL
        CONFIDENTIAL
        RESTRICTED
    }

    MemoryEntity *-- MemoryScope
    MemoryEntity *-- SensitivityClassification
```

### 8.2 Strict Access Control & Context Injection Guardrails
1. **Workspace Boundary Enforcement:** When task $T$ is executing in workspace $W$, the memory retrieval query strictly restricts project memories:
   $$\text{WHERE } (\text{scope} = \text{'global'}) \lor (\text{scope} = \text{'project'} \land \text{workspace\_path} = W) \lor (\text{scope} = \text{'team'} \land \text{department} = T.\text{department})$$
   *Cross-project memory retrieval is mathematically impossible under this SQL constraint.*
2. **Fact vs. Hypothesis Gate:** Memories where `is_hypothesis = 1` are **never** injected into execution briefs unless the task explicitly requests hypothesis validation.
3. **Context Injection Budget:** Total injected context is strictly bounded to $\le 500$ tokens (concise summaries of at most 3 relevant memories) to prevent context window bloat in runner processes.

---

## 9. Performance Evaluation Methodology

The Performance Intelligence Engine evaluates agents using empirical, non-simplistic indicators:

```mermaid
graph LR
    subgraph OBSERVABLE["Observed Deterministic Metrics (Hard Evidence)"]
        O1["Process Exit Code == 0"]
        O2["Execution Duration (ms)"]
        O3["Retry Count (0 to 3)"]
        O4["Artifact Presence & Size"]
        O5["CPU Ticks & Memory Footprint"]
    end

    subgraph QUALITY["Quality & Review Metrics (Verified Evaluation)"]
        Q1["First-Pass Review Approval Rate"]
        Q2["Finding Severity Counts (Crit/High/Med/Low)"]
        Q3["Revision Round-Trips (0, 1, 2)"]
        Q4["Operator Acceptance / Rejection"]
    end

    subgraph CONFIDENCE["Statistical Confidence Thresholds"]
        C1["N < 5: Provisional (No Ranking Displayed)"]
        C2["5 <= N < 15: Low Confidence (Warning Pill)"]
        C3["N >= 15: Established Capability Rating"]
    end

    OBSERVABLE --> CONFIDENCE
    QUALITY --> CONFIDENCE
```

### Anti-Simplification Rules
- **No Global Leaderboards:** Agents are never ranked on a single global "best agent" number. Performance is strictly displayed per task category (e.g. "Athena in Research" vs "Goose in Coding").
- **Sample Size Requirement:** Minimum sample size of $N \ge 10$ verified tasks is required before performance coefficients influence the scheduler.

---

## 10. Fault Tolerance & Recovery Architecture

The system provides deterministic, automated recovery across nine specific operational failure modes:

| Failure Mode | Detection Mechanism | Automated Recovery Procedure | Fallback if Unresolved |
| :--- | :--- | :--- | :--- |
| **1. Atlas Planner Failure** | Plan Validator schema rejection or JSON parse exception. | Re-prompt Atlas Supreme with the exact JSON validation errors (max 1 retry). | Fall back to Operator-Assisted Manual Decomposition in Task Command Center. |
| **2. Invalid DAG (Cycle Detected)** | Tarjan's / Kahn's algorithm detects circular dependency. | Reject manifest; identify cyclic edge in error diagnostic back to Atlas. | Flatten to sequential pipeline or prompt operator. |
| **3. Agent Execution Timeout** | Dispatcher timer exceeds worker timeout ($120$s default). | Issue tree-kill to worker PID; record `failed` execution; clean up locks. | If `retry_count < max_retries`, re-dispatch with exponential backoff; else mark task `failed`. |
| **4. Secondary Runner Disconnect** | Heartbeat missed ($> 30$s) or HTTP 502/ECONNREFUSED on port 4635. | Mark runtime profile `offline`; pause all assigned tasks in `queued`. | **Fail Closed:** Strictly refuse fallback to unisolated host. Alert operator via UI toast. |
| **5. Partial Task Failure in DAG** | Node $K$ fails after max retries; downstream nodes blocked. | DAG Engine halts downstream branch; keeps independent parallel branches executing. | Prompt operator to inspect Node $K$ error logs, override status, or re-run. |
| **6. Conflicting Agent Outputs** | Athena research findings contradict Goose implementation specs. | Dispatch reconciliation task to Apollo to assess evidential support. | Present divergence in Mission Detail for human operator adjudication. |
| **7. Peer-Review Rejection** | Apollo returns verdict `needs_revision` with structured findings. | DAG Engine creates child revision task for author agent with findings injected. | Max 2 revision attempts. If second review fails, escalate task to `blocked` for human review. |
| **8. Memory Retrieval Failure** | SQLite memory query times out or returns empty. | Dispatch proceeds with baseline instructions (empty memory context). | Log warning to telemetry; never block execution for missing context. |
| **9. Database Persistence Failure** | SQLite returns `SQLITE_BUSY` or `SQLITE_LOCKED`. | Execute transaction with exponential backoff (100ms, 250ms, 500ms, 1000ms). | Escalate to administrator; trigger WAL checkpoint. |

### Dispatch Idempotency Protection
Every dispatch generates a deterministic `idempotency_key = SHA256(taskId + retryCount + runnerEndpoint)`. The dispatcher checks active executions before spawning processes, guaranteeing that no worker can be duplicated due to UI double-clicks or scheduler polling races.

---

## 11. Revised Phased Implementation Roadmap

```mermaid
gantt
    title Revised Phase 6B Implementation Roadmap
    dateFormat  YYYY-MM-DD
    section 6B.1 Capability Registry
    Schema v5 (agent_capabilities, skills) :a1, 2026-11-25, 2d
    Schema v6 (Evidence Governance & Hardening) :a2, after a1, 1d
    section 6B.2 Deterministic DAG Engine
    Schema v7 (Native tasks DAG metadata)  :b1, after a2, 2d
    Plan Validator & Topological Scheduler  :b2, after b1, 3d
    Mission Command Center UI              :b3, after b2, 2d
    section 6B.3 Autonomous Collaboration
    Automated Bus Dispatch & Handoffs      :c1, after b3, 3d
    Apollo Review Gate & Revision Loop     :c2, after c1, 2d
    section 6B.4 Governed Layered Memory
    Project-Bounded Memory ACL & Store     :d1, after c2, 2d
    Context Injection & Fact Governance    :d2, after d1, 2d
    section 6B.5 Calibrated Intelligence
    Shadow-Scoring Mode & Calibration      :e1, after d2, 3d
    Full E2E Swarm Demonstration & Sign-Off:e2, after e1, 2d
```

### Detailed Subphase Deliverables & Observable Acceptance Criteria

#### Phase 6B.1 — Dynamic Agent Capability & Skill Registry (Schema v5 & v6)
- **Prerequisites:** Phase 6A.6.2 complete (Schema v4 clean, 260 server tests passing).
- **Existing Reused:** `agents` table, `IdentityRegistry.ts`, `findCandidatesForTask()`.
- **Delivered Components:** `agent_capabilities` and `skill_execution_history` tables (Schema v5 & v6), `CapabilityRepository.ts`, `mutationAuthorization.ts`, `AgentDetailDrawer.tsx` skills UI.
- **Acceptance Criteria:**
  - `npm run check-types` and `npm run lint` pass with 0 errors.
  - Baseline skills seeded for all 4 canonical agents.
  - All 15 evidence governance adversarial tests and 16 mutation authorization tests pass.
  - Hard capability-based candidate filtering integrated into deterministic scheduler.

#### Phase 6B.2 — Deterministic DAG Engine & Mission Decomposition (Schema v7)
- **Prerequisites:** Phase 6B.1 complete and hardened (Schema v6 clean, 291 server tests passing).
- **Existing Reused:** `tasks` table (with native Schema v7 DAG extensions), `task_dependencies` table, `TaskDispatcher.ts`, Phase 6B.1 `CapabilityRepository.ts` candidate matching (no duplicate scheduler).
- **New Components:** `PlanValidator.ts` (JSON Schema & acyclicity via Kahn's algorithm), `DagExecutionEngine.ts`, `TaskCommandCenter.tsx` visual DAG board.
- **Acceptance Criteria:**
  - Multi-stage DAG executes sequentially and in parallel without duplicate processes.
  - Cyclic DAG is rejected with diagnostic error.
  - Topological invariants verified in `server/__tests__/dagEngine.test.ts`.
  - Reuses Phase 6B.1 capability registry for agent subtask eligibility.

#### Phase 6B.3 — Autonomous Multi-Agent Collaboration & Review Pipeline
- **Prerequisites:** Phase 6B.2 passing.
- **Existing Reused:** `messages`, `handoffs`, `reviews` tables, `CollaborationCenter.tsx`.
- **New Components:** `CollaborationCoordinator.ts`, automated handoff dispatcher, Apollo review gate.
- **Acceptance Criteria:**
  - 3-agent autonomous workflow completes: Athena produces research $\rightarrow$ handoff to Goose $\rightarrow$ Apollo reviews $\rightarrow$ Atlas aggregates.
  - Rework loop verified when Apollo returns `needs_revision`.

#### Phase 6B.4 — Governed Layered Memory & Context Injection
- **Prerequisites:** Phase 6B.3 passing.
- **Existing Reused:** `memories`, `memory_tags` tables, `MemoryRepository.ts`.
- **New Components:** Project-bounded memory ACL, context injector, hypothesis verification pipeline.
- **Acceptance Criteria:**
  - Injected prompt context strictly bounded to $\le 500$ tokens.
  - Tests prove 0 cross-project memory leakage across isolated workspaces.

#### Phase 6B.5 — Calibrated Workload Intelligence, Performance & Final Closure
- **Prerequisites:** Phases 6B.1–6B.4 passing.
- **Existing Reused:** `analyticsEngine.ts`, `HistoricalIntelligenceCenter.tsx`.
- **New Components:** Shadow scoring harness, empirical weight calibration, self-healing timeout recovery.
- **Acceptance Criteria:**
  - 100% test pass rate across entire project test suite.
  - Live end-to-end multi-agent demonstration successfully verified.

---

## 12. Architecture Decision Records (ADRs)

### ADR-001: Separation of Cognitive Planning from Deterministic Orchestration
- **Status:** **ACCEPTED**
- **Context:** Giving Atlas Supreme (an LLM) direct write access to task states, process dispatching, and retry counters introduces risks of hallucinated state transitions and bypassed governance.
- **Decision:** Atlas Supreme acts strictly as a cognitive reasoning and planning agent that proposes plans. A deterministic Orchestration Engine owns the state machine, validates graph invariants, manages processes, and enforces security.
- **Consequence:** Eliminates runtime state corruption and guarantees strict adherence to concurrency limits and security gates.

### ADR-002: Native Task Hierarchy Extension vs. Duplicate Mission Table
- **Status:** **ACCEPTED**
- **Context:** The original blueprint proposed a separate `missions` table that duplicated 80% of `tasks` columns.
- **Decision:** Model missions natively as root tasks (`is_mission = 1`, `parent_task_id IS NULL`), subtasks as child tasks, and dependencies using existing `task_dependencies`.
- **Consequence:** Avoids schema duplication; all existing task APIs, Kanban boards, and analytics immediately support multi-stage missions.

### ADR-003: Phased Runtime Adapter Verification (Antigravity First, Goose as Candidate)
- **Status:** **ACCEPTED**
- **Context:** Host Antigravity and Secondary Isolated Antigravity (`127.0.0.1:4635`) are fully verified. Goose on port 4636 was proposed without a verified daemon.
- **Decision:** Maintain a two-tier runtime classification. Only Tier 1 runtimes receive production dispatch. Goose integration is gated behind explicit daemon and test prerequisites.
- **Consequence:** Prevents dispatch failures caused by non-existent loopback endpoints.

### ADR-004: Empirical Shadow-Calibration Strategy for Adaptive Workload Scoring
- **Status:** **ACCEPTED**
- **Context:** Arbitrary scoring weights can lead to unpredictable or pathological scheduling decisions.
- **Decision:** Implement adaptive scoring through a 6-stage calibration process: hard gatekeeper $\rightarrow$ baseline scheduler $\rightarrow$ shadow scoring $\rightarrow$ backtesting $\rightarrow$ tuning $\rightarrow$ production activation.
- **Consequence:** Ensures scheduling changes are backed by historical evidence and maintain security overrides.

### ADR-005: Project-Bounded Memory Governance and Context Injection Guardrails
- **Status:** **ACCEPTED**
- **Context:** Unrestricted memory retrieval risks leaking confidential project data into unrelated runner contexts.
- **Decision:** Restrict automated prompt context injection to project-bounded queries ($\le 500$ tokens) with strict sensitivity classification and exclusion of unverified hypotheses.
- **Consequence:** Guarantees data privacy between projects while providing agents with relevant working knowledge.

### ADR-006: Server-Derived Evidence Ingestion & Immutable Lifecycle Governance
- **Status:** **ACCEPTED**
- **Context:** Phase 6B.1.1 security audit identified that unvalidated client evidence ingestion and `ON DELETE CASCADE` on capabilities introduce evidence forgery and historical data destruction risks.
- **Decision:** 
  1. Only server-side execution paths (`TaskDispatcher.ts` and `CollaborationManager.ts`) can create trusted execution or peer-review evidence.
  2. Mandate relational cross-validation against `executions`, `tasks`, and `reviews` tables before inserting evidence.
  3. Change `skill_execution_history(capability_id)` foreign key constraint to `ON DELETE RESTRICT` and introduce `lifecycle_state` (`active`, `archived`, `deprecated`) to `agent_capabilities`.
  4. Enforce idempotency via deterministic unique index on `(capability_id, task_id, execution_id, evidence_source)`.
  5. Prevent direct client mutation of `verificationState` via `PATCH` payloads.
- **Consequence:** Guarantees tamper-proof evidence provenance and permanent retention of historical performance telemetry.

### ADR-007: Sequential Migration Roadmap Reconciliation (Schema v5 -> v6 -> v7)
- **Status:** **ACCEPTED**
- **Context:** The original Phase 6B blueprint reserved Schema v6 for Task DAG metadata extensions. During Phase 6B.1.2, addressing critical capability evidence security vulnerabilities (RESTRICT foreign keys, unique idempotency deduplication, and lifecycle state columns) necessitated a dedicated database migration (`capability_evidence_governance_v6`), creating a roadmap numbering conflict.
- **Decision:** Formally re-sequence the database migration roadmap:
  1. **Schema v5:** `capabilities_and_skills_v5` — Initial Capability & Skill Registry DDL and baseline seeds.
  2. **Schema v6:** `capability_evidence_governance_v6` — Evidence integrity hardening, `ON DELETE RESTRICT`, unique idempotency key, review tracking, and capability lifecycle states (`active`, `archived`, `deprecated`).
  3. **Schema v7:** `dag_orchestration_metadata_v7` — Native Task DAG metadata extensions (`is_mission`, `plan_schema_version`, `dag_stage`, `topological_depth`), reserved strictly for Phase 6B.2 implementation.
- **Consequence:** Completely decouples capability evidence governance from mission DAG orchestration metadata, avoids schema version collisions, and preserves an exact, unbroken migration audit trail across production and test databases.

---

## 13. Final Recommendations

1. **Adopt Refined Blueprint as Baseline:** Officially adopt `PHASE_6B_0_ARCHITECTURE_REVIEW_AND_REFINED_BLUEPRINT.md` as the authoritative blueprint for Phase 6B implementation.
2. **Begin Implementation with Phase 6B.1:** Start with the Dynamic Capability & Skill Registry (Schema v5), which lays the foundation for intelligent candidate matching without disrupting existing task flows.
3. **Preserve Operational Runtimes:** Keep the existing host Agent Office and secondary runner (`127.0.0.1:4635`) running without restarts during Phase 6B.1 development.
