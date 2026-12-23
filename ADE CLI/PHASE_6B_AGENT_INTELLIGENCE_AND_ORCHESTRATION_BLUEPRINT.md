# PHASE 6B — AGENT INTELLIGENCE & ORCHESTRATION BLUEPRINT
## Architecture, Data Model, and Phased Implementation Strategy for Autonomous Multi-Agent Collaboration

> [!IMPORTANT]
> **SUPERSEDED / REFINED BY PHASE 6B.0 ARCHITECTURAL SPECIFICATION:**
> This original Phase 6B design blueprint has undergone rigorous architectural design review in Phase 6B.0. For the authoritative, production-governed architecture specification—including cognitive vs. deterministic boundaries, two-tier runtime adapters, sequential database migration (Schema v5 & v6), calibrated adaptive workload scoring, organizational memory ACLs, and fault-tolerance procedures—please refer to:
> [PHASE_6B_0_ARCHITECTURE_REVIEW_AND_REFINED_BLUEPRINT.md](file:///c:/Users/berto/Downloads/Portofolio/ADE%20CLI/PHASE_6B_0_ARCHITECTURE_REVIEW_AND_REFINED_BLUEPRINT.md).

- **Project:** ADE Headquarters — Multi-Agent AI Orchestration Platform
- **Document Version:** 1.0.0
- **Target Schema Version:** 5 (Extending Schema v4 without breaking changes)
- **Author:** Atlas Supreme (Chief AI Architect) & Antigravity Engineering
- **Date:** November 24, 2026
- **Status:** **APPROVED ARCHITECTURAL BLUEPRINT (PLANNING ONLY)**

---

## 1. Executive Summary

ADE Headquarters has successfully completed **Phases 1 through 6A.6.2**, delivering a hardened, verified production-grade foundation:
1. **Persistent Canonical Agent Identity:** Authoritative logical entities (`Atlas Supreme`, `Athena`, `Apollo`, and `Goose`) anchored in SQLite Schema v4 with stable office seats, palettes, and presence state management.
2. **Multi-Account Runtime Isolation:** Operational loopback IPC execution across the Host Antigravity runtime (`profile-host-default`) and the secondary isolated Windows runtime (`profile-research-isolated` running under `gilberto-pc\ade-research-runner` on port 4635 with NTFS least-privilege workspace boundaries).
3. **Execution Provenance & Relational Integrity:** Complete auditability across 44 tasks, 38 executions, and 10 approvals with 0 foreign-key violations and a 100% passing QA test suite (260/260 server tests, 14/14 regression tests).

However, **agent orchestration and collaborative problem-solving currently remain human-in-the-loop and reactive**:
- Missions must be manually decomposed by the operator into discrete tasks.
- Candidate assignment relies on static string matching (`department`, `role`, `runtime`) rather than fine-grained skills, demonstrated competency, or historical execution metrics.
- Collaboration structures (Message Bus, Task Handoffs, Shared Memory, Peer Reviews) exist in database tables and UI views but are not autonomously driven by agents during execution.
- Atlas Supreme acts as an individual execution worker rather than an autonomous master planner and orchestration coordinator.

**Phase 6B** transforms ADE Headquarters from a **reactive task execution platform** into an **autonomous, intelligent, collaborative multi-agent problem-solving organization**. This blueprint defines the architectural design, formal data contracts, execution workflows, performance metrics, memory tiers, and a five-stage implementation roadmap to achieve cognitive multi-agent orchestration while preserving strict fail-closed security and human governance.

---

## 2. Current-State Architecture Assessment

An exhaustive empirical inspection of the ADE Headquarters repository was conducted across all 13 core architectural capabilities:

| # | Architecture Capability | Current Classification | Primary Source Files & Functions | Tables & Data Entities | APIs & Communication | UI Components |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | **Persistent Agent Identity Registry** | **Implemented & Verified** | `server/src/identityRegistry.ts`<br>`server/src/db/repositories.ts` (`AgentRepository`) | `agents`<br>`agent_instances` | `GET /api/identities`<br>`GET /api/agents`<br>`POST /api/agents/register` | `webview-ui/src/components/AgentRoster.tsx`<br>`agentDisplay.ts` |
| **2** | **Four Canonical Agents** | **Implemented & Verified** | `server/src/db/schema.ts` (`SCHEMA_V4_SQL`)<br>`standalone/server.ts` (`initCanonicalAgents`) | `agents` (`Atlas Supreme`, `Athena`, `Apollo`, `Goose`) | `GET /api/identities` | Canvas furniture seats `seat-1` through `seat-4` |
| **3** | **Virtual Office & Live Presence** | **Implemented & Verified** | `standalone/server.ts` (`scanAndBroadcast`)<br>`webview-ui/src/office/engine/officeState.ts` | Process state machine (`working`, `standby`, `waiting`, `blocked`, `offline`) | `/api/events` (SSE stream)<br>`agentCreated`<br>`agentStatus` | `OfficeCanvas.tsx`<br>`App.tsx`<br>`BottomToolbar.tsx` |
| **4** | **Runtime Manager & Isolated Runner** | **Implemented & Verified** | `runner/src/index.ts`<br>`server/src/standalone/startRunner.ts`<br>`server/src/db/repositories.ts` (`RuntimeRepository`) | `runtime_profiles` | `GET /api/runtimes`<br>`POST /api/runtimes/verify`<br>IPC `http://127.0.0.1:4635` | `RuntimeManager.tsx` |
| **5** | **Task Command Center** | **Implemented & Verified** | `server/src/taskManager.ts`<br>`server/src/taskDispatcher.ts` | `tasks`<br>`executions` | `GET /api/tasks`<br>`POST /api/tasks`<br>`POST /api/tasks/:id/dispatch` | `TaskCommandCenter.tsx` (Kanban board & routing preview) |
| **6** | **Task Dispatcher & Scheduler** | **Implemented & Verified** | `server/src/taskManager.ts` (`findCandidatesForTask`)<br>`server/src/taskDispatcher.ts` | `tasks.assigned_agent_id`<br>`tasks.assigned_instance_id` | `POST /api/tasks/:id/dispatch` | Scheduling preview in `TaskCommandCenter.tsx` |
| **7** | **Task Lifecycle & Approvals** | **Implemented & Verified** | `server/src/taskManager.ts` (`createApprovalRecord`)<br>`server/src/db/repositories.ts` | `task_approvals`<br>`tasks.requires_approval` | `GET /api/approvals`<br>`POST /api/approvals/:id/decide` | `ApprovalInbox.tsx` |
| **8** | **Agent Message Bus** | **Implemented but Partially Verified** | `server/src/collaborationManager.ts`<br>`shared/collaboration.ts` (`AgentMessage`) | `messages`<br>`message_artifact_refs` | `GET /api/collaboration/messages`<br>`POST /api/collaboration/messages` | `CollaborationCenter.tsx` (Messages tab) |
| **9** | **Task Handoffs** | **Implemented but Partially Verified** | `server/src/collaborationManager.ts`<br>`shared/collaboration.ts` (`TaskHandoff`) | `handoffs`<br>`handoff_artifact_paths`<br>`handoff_constraints` | `GET /api/collaboration/handoffs`<br>`POST /api/collaboration/handoffs` | `CollaborationCenter.tsx` (Handoffs tab) |
| **10** | **Shared Memory** | **Implemented but Partially Verified** | `server/src/db/repositories.ts` (`MemoryRepository`)<br>`shared/collaboration.ts` (`SharedMemory`) | `memories`<br>`memory_tags` | `GET /api/collaboration/memory`<br>`POST /api/collaboration/memory` | `CollaborationCenter.tsx` (Memory tab) |
| **11** | **Peer Review** | **Implemented but Partially Verified** | `server/src/db/repositories.ts` (`ReviewRepository`)<br>`shared/collaboration.ts` (`AgentReview`) | `reviews`<br>`review_findings`<br>`review_artifact_refs` | `GET /api/collaboration/reviews`<br>`POST /api/collaboration/reviews` | `CollaborationCenter.tsx` (Reviews tab) |
| **12** | **Dependency DAG** | **Partially Implemented** | `server/src/db/schema.ts` (`task_dependencies`)<br>`server/src/taskManager.ts` (`createSubtask`) | `task_dependencies`<br>`tasks.parent_task_id`<br>`tasks.subtask_ids` | `GET /api/collaboration/graph` | `CollaborationCenter.tsx` (Graph tab) |
| **13** | **Historical Intelligence Center** | **Implemented & Verified** | `server/src/db/analyticsEngine.ts`<br>`server/src/db/repositories.ts` (`TelemetryRepository`) | `telemetry_events`<br>`audit_events` | `GET /api/analytics/overview`<br>`GET /api/analytics/agents`<br>`GET /api/analytics/departments` | `HistoricalIntelligenceCenter.tsx` |

---

## 3. Verified Existing Capabilities

The following architectural foundations have been rigorously tested and verified:
1. **Deterministic Multi-Process Discovery:** The Windows process scanner (`listWindowsAgentProcesses`) filters out scanner subshells, parent processes, shell wrappers, and Electron GUI windows (`Antigravity.exe`), eliminating identity mutation and sprite ghosting.
2. **Schema v4 Relational Engine:** SQLite WAL mode with synchronous transactions, strict foreign keys, and migration tracking. Baseline seeding guarantees the existence of Atlas Supreme, Athena, Apollo, and Goose.
3. **Dual-Profile Dispatch Routing:** The Task Dispatcher successfully directs tasks to either `profile-host-default` or `profile-research-isolated` based on user selection or department affinity, verified through loopback HTTP dispatch.
4. **Administrative Governance:** Tasks requiring human oversight pause in `waiting_approval` status, logging an approval record in `task_approvals` before any OS worker process is spawned.
5. **Collaboration Data Contracts:** Well-formed interfaces for `AgentMessage`, `TaskHandoff`, `SharedMemory`, and `AgentReview` with sanitization functions that redact secrets and tokens before database persistence.

---

## 4. Gap Analysis

Despite the solid infrastructure, significant operational gaps separate the current state from true autonomous multi-agent intelligence:

```mermaid
flowchart TD
    subgraph CURRENT_STATE["Current State: Manual & Coarse-Grained"]
        M1[User Manually Creates Single Task] --> M2[Linear Score Matching: Dept + Role]
        M2 --> M3[Dispatch Single CLI Worker]
        M3 --> M4[Worker Exits -> Task Complete]
        M4 --> M5[Human Inspects Output Manually]
    end

    subgraph GAP["Identified Architectural Gaps"]
        G1["No Mission Decomposition / DAG Engine"]
        G2["No Skill/Competency Registry (Only static role string)"]
        G3["No Autonomous Message Bus / Handoff Triggers"]
        G4["No Empirical Performance Scoring in Scheduler"]
        G5["No Semantic Knowledge Retrieval / Memory Injection"]
        G6["No Automated Peer Review & Verification Loop"]
    end

    subgraph TARGET_STATE["Phase 6B Target State: Autonomous Cognitive Swarm"]
        T1[User Submits High-Level Mission] --> T2[Atlas Supreme Decomposes into Topological DAG]
        T2 --> T3[Adaptive Workload Matcher Evaluates Skills & Track Record]
        T3 --> T4[Parallel / Sequential Dispatch across Runtime Profiles]
        T4 --> T5[Agents Autonomous Handoffs & Shared Memory Sync]
        T5 --> T6[Apollo / Peer Review Gate: Findings & Revisions]
        T6 --> T7[Atlas Synthesizes Multi-Agent Deliverable Report]
    end

    CURRENT_STATE -.-> GAP -.-> TARGET_STATE
```

### Detailed Gap Matrix

| Architectural Area | Current Reality | Phase 6B Target Requirement | Deficit Severity |
| :--- | :--- | :--- | :---: |
| **Mission Orchestration** | Users must manually break problems into subtasks. No master planner exists. | **Atlas Supreme** analyzes mission objectives, constructs an executable dependency DAG, and orchestrates end-to-end execution. | **CRITICAL** |
| **Capability Matching** | Scheduler checks static equality of `department` and `role`. | Granular skill registry tracking specific proficiencies (e.g. `ast-refactoring`, `threat-modeling`, `statistical-evaluation`) with confidence tiers. | **HIGH** |
| **Workload Intelligence** | Scheduler applies static `-15` load penalty. No complexity or latency weighting. | Multi-factor workload scoring combining queue depth, task complexity, agent historical latency, failure rate, and runtime health. | **HIGH** |
| **Autonomous Collaboration** | Collaboration records are populated manually or via test scripts. Agents do not communicate. | Agents autonomously post progress updates, execute structured handoffs, and query shared team knowledge during execution. | **CRITICAL** |
| **Review & Quality Assurance** | Review table exists, but reviews do not block task completion or trigger automated revisions. | Apollo or assigned reviewers evaluate deliverables against acceptance criteria, returning structured findings that trigger automated rework. | **HIGH** |
| **Memory & Context Retrieval** | Memories are flat text strings in SQLite; no context is injected into agent prompts. | Layered memory architecture (Private, Team, Project, Global) with lexical/semantic indexing and automated prompt context injection. | **MEDIUM** |
| **Runtime Portability** | Dispatcher hardcodes specific command flags for `agy.exe`. Goose runtime is offline. | Standardized Runtime Adapter Interface supporting diverse execution backends (Host Antigravity, Isolated Runner, Goose CLI). | **HIGH** |

---

## 5. Target Architecture

The Phase 6B architecture establishes ADE Headquarters as a layered, modular, cognitive multi-agent orchestration operating system:

```mermaid
graph TB
    subgraph PRESENTATION["Presentation Layer (Webview & Canvas UI)"]
        UI_CANVAS["Virtual Office Canvas<br>(Interactive Pixel Art & Desks)"]
        UI_ROSTER["AI Team Roster<br>(Presence & Live Workloads)"]
        UI_MISSIONS["Mission Command Center<br>(DAG Viewer & Mission Planner)"]
        UI_COLLAB["Collaboration Center<br>(Bus, Handoffs, Memories, Reviews)"]
        UI_INTEL["Intelligence Center<br>(Performance & Quality Analytics)"]
    end

    subgraph ORCHESTRATION["Cognitive Orchestration Layer (Atlas Supreme)"]
        PLANNER["Mission Decomposition & DAG Generator"]
        DAG_ENGINE["Topological DAG Execution Engine"]
        WORKLOAD_ROUTER["Adaptive Workload & Capability Matcher"]
        COLLAB_COORDINATOR["Autonomous Collaboration & Review Coordinator"]
        SYNTHESIZER["Deliverable Aggregator & Report Synthesizer"]
    end

    subgraph KNOWLEDGE["Memory & Intelligence Layer"]
        CAP_REGISTRY["Agent Capability & Skill Registry"]
        PERF_ANALYTICS["Historical Performance Intelligence"]
        LAYERED_MEMORY["Layered Knowledge Base<br>(Private · Team · Project · Global)"]
        AUDIT_LOGGER["Compliance & Provenance Audit Logger"]
    end

    subgraph RUNTIME_ABSTRACTION["Unified Runtime Execution Layer"]
        ADAPTER_MGR["Runtime Adapter Manager"]
        SEC_GATE["Fail-Closed Security & Approval Gate"]
        HOST_ADAPTER["Host Antigravity Adapter<br>(profile-host-default · Port 4627)"]
        ISOLATED_ADAPTER["Secondary Isolated Adapter<br>(profile-research-isolated · Port 4635)"]
        GOOSE_ADAPTER["Goose Runtime Adapter<br>(profile-goose-local · Port 4636)"]
    end

    PRESENTATION --> ORCHESTRATION
    ORCHESTRATION --> KNOWLEDGE
    ORCHESTRATION --> RUNTIME_ABSTRACTION
    RUNTIME_ABSTRACTION --> PRESENTATION
```

---

## 6. Agent Capability & Skill Registry

### 6.1 Logical Capability Model
Every canonical agent possesses a formal capability profile registered in the database, keyed by stable canonical `agent_id` (never by volatile OS PID).

```mermaid
classDiagram
    class AgentCapabilityProfile {
        +string agentId
        +string primaryRole
        +string department
        +SkillDefinition[] skills
        +TaskCategory[] supportedCategories
        +ToolIntegration[] supportedTools
        +string[] compatibleRuntimeProfiles
        +InputOutputContract ioContract
        +ResourceConstraints constraints
        +float overallCompetencyRating
        +string lastEvaluatedAt
    }

    class SkillDefinition {
        +string skillId
        +string name
        +string category
        +SkillProficiency proficiencyLevel
        +float confidenceScore
        +int verifiedExecutionCount
        +int successfulExecutions
        +string[] prerequisites
    }

    class InputOutputContract {
        +string[] expectedInputFormats
        +string[] generatedOutputArtifacts
        +boolean requiresWorkspaceAccess
        +boolean producesReviewableArtifacts
    }

    AgentCapabilityProfile *-- SkillDefinition
    AgentCapabilityProfile *-- InputOutputContract
```

### 6.2 Declared vs. Empirically Demonstrated Capabilities
The system enforces a strict distinction between:
- **Declared Capabilities:** Baseline competencies seeded into the database or updated via configuration (e.g. "Athena is capable of statistical research"). Initial confidence score: `0.50`.
- **Empirically Demonstrated Capabilities:** Competencies updated dynamically based on real task executions, peer-review acceptance rates, and verifiable artifact outputs.
  $$\text{Confidence Score} = \frac{\text{Successful Executions}}{\text{Total Executions}} \times \left(1 - \frac{1}{\sqrt{N + 1}}\right) \times \text{Peer Review Acceptance Rate}$$
  *Where $N$ is the sample size of completed tasks in that skill category.*

### 6.3 Canonical Agent Capability Profiles

| Agent | Core Specialization | Top Competencies | Supported Task Categories | Runtime Affinity | Output Deliverables |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Atlas Supreme** | Chief AI Architect & Master Orchestrator | Mission Decomposition, DAG Generation, Conflict Resolution, Synthesis | `orchestration`, `architecture_design`, `system_synthesis`, `governance` | `profile-host-default` (Host) | Mission Plans, DAG Manifests, Architectural RFCs, Synthesis Reports |
| **Athena** | Research Analyst & Evidence Synthesizer | Literature Search, Data Analysis, Threat Research, Empirical Verification | `research`, `data_analysis`, `literature_review`, `benchmark_audit` | `profile-research-isolated` (Isolated) | Research Briefs, Benchmark Tables, Empirical Findings, Reference Artifacts |
| **Apollo** | Security Auditor & Quality Gatekeeper | Security Auditing, Vulnerability Assessment, Code Review, Compliance | `security_audit`, `code_review`, `compliance_verification`, `provenance_audit` | `profile-host-default` or `profile-research-isolated` | Review Verdicts, Severity Findings, Audit Logs, Hardening Recommendations |
| **Goose** | Autonomous Engineering & Code Refactoring | Implementation, Test Automation, Bug Fixing, AST Refactoring | `code_implementation`, `unit_testing`, `refactoring`, `automation_scripts` | `profile-goose-local` or `profile-host-default` | Source Code Diffs, Unit Tests, CI/CD Scripts, Implementation Pull Requests |

---

## 7. Intelligent Mission Orchestration (Atlas Supreme)

### 7.1 End-to-End Orchestration Workflow
Atlas Supreme manages the end-to-end execution of user missions through a 14-step deterministic lifecycle:

```mermaid
sequenceDiagram
    autonumber
    actor Operator as Operator (User)
    participant Atlas as Atlas Supreme (Orchestrator)
    participant Registry as Capability & Registry
    participant DAG as DAG Engine
    participant Dispatcher as Task Dispatcher
    participant Worker as Specialized Agent (Athena / Goose)
    participant Auditor as Apollo (Security Reviewer)

    Operator->>Atlas: Submit Mission Goal & Constraints
    Atlas->>Atlas: Analyze Objectives, Feasibility & Complexity
    Atlas->>DAG: Decompose Mission into Subtask DAG
    Atlas->>Registry: Query Agent Capabilities & Availability
    Atlas->>DAG: Bind Tasks to Optimal Agents & Runtimes
    
    alt Mission Involves High-Risk Operation
        Atlas->>Operator: Request Human Mission Approval
        Operator->>Atlas: Approve Execution Plan
    end

    loop For Each Topological Stage in DAG
        DAG->>Dispatcher: Dispatch Ready Tasks (Sequential / Parallel)
        Dispatcher->>Worker: Execute Workload over Loopback IPC
        Worker->>Atlas: Emit Progress & Stage Artifacts
        Worker->>Atlas: Signal Task Completion with Output
        Atlas->>Auditor: Trigger Peer Review Request
        Auditor->>Atlas: Return Verdict & Findings (Approved / Needs Revision)
        
        opt If Needs Revision
            Atlas->>Worker: Dispatch Revision Subtask with Findings
            Worker->>Atlas: Resubmit Revised Artifacts
        end
    end

    Atlas->>Atlas: Aggregate Outputs & Verify Criteria
    Atlas->>Operator: Deliver Final Synthesis Report & Artifacts
```

### 7.2 Decision Rules: Delegation vs. Direct Execution
Atlas Supreme evaluates whether to execute directly or delegate:
- **Execute Directly:**
  - Fast architectural queries, high-level summaries, task status inquiries.
  - Simple coordination tasks requiring $< 1$ tool call and zero file modifications.
  - Emergency cancellations and mission pause operations.
- **Delegate to Specialized Agents:**
  - Any task involving $> 50$ lines of code modification $\rightarrow$ Delegate to **Goose**.
  - Any empirical research, data gathering, or external literature queries $\rightarrow$ Delegate to **Athena**.
  - Any security audit, permission elevation, or peer review $\rightarrow$ Delegate to **Apollo**.
  - Any task requiring execution in an isolated filesystem $\rightarrow$ Delegate to **Athena** on `profile-research-isolated`.

### 7.3 Guardrails & Execution Limits
To prevent runaway execution and resource exhaustion:
- **Max Delegation Depth:** $3$ levels (`Mission` $\rightarrow$ `Task` $\rightarrow$ `Subtask` $\rightarrow$ `Sub-subtask`).
- **Max Concurrency:** $5$ active parallel execution processes globally across all runners.
- **Max Peer Review Cycles:** $2$ revision attempts per task before escalating to `blocked` (requiring human intervention).
- **Execution Timeout:** $120$ seconds default per task execution (configurable up to $600$s for complex builds).
- **Cycle Detection:** Strict topological DAG validation prevents circular task dependencies.

---

## 8. Adaptive Workload Intelligence

### 8.1 Candidate Scoring Engine
When the scheduler assigns an agent to a task in automatic mode, candidate scores are computed using an enhanced multi-dimensional formula:

$$\text{Final Score} = S_{\text{capability}} + S_{\text{track\_record}} + S_{\text{runtime}} + S_{\text{workload}} + S_{\text{workspace}}$$

Where:
1. **Capability Alignment ($S_{\text{capability}} \in [0, 40]$):**
   - Exact Skill Match with High Proficiency: $+40$
   - Role & Department Match: $+25$
   - Partial Skill Overlap: $+15$
   - Category Incompatible: $-100$ (Disqualifies candidate)
2. **Historical Track Record ($S_{\text{track\_record}} \in [-20, +25]$):**
   - Success Rate $\ge 90\%$ on similar tasks: $+25$
   - Success Rate $70\% - 89\%$: $+10$
   - High Retry/Failure Rate ($> 30\%$): $-20$
3. **Runtime Association & Health ($S_{\text{runtime}} \in [-100, +20]$):**
   - Verified Online Runtime matching task requirement: $+20$
   - Runtime Profile Unverified: $-100$ (Hard Disqualification)
   - Runtime Profile Offline: $-100$ (Hard Disqualification)
4. **Workload & Queue Penalty ($S_{\text{workload}} \in [-30, +10]$):**
   - Idle ($0$ running tasks): $+10$
   - Active Workload Penalty: $-15 \times \text{Running Tasks}$
   - Saturated Agent ($\ge 3$ tasks): $-50$
5. **Workspace Alignment ($S_{\text{workspace}} \in [0, +15]$):**
   - Matching local workspace directory: $+15$

### 8.2 Hard Security Constraints (Non-Negotiable)
The scheduler enforces hard security gates that **override any workload score**:
1. Tasks flagged with `required_runtime_profile_id: 'profile-research-isolated'` **cannot** be assigned to an agent bound to `profile-host-default`.
2. Offline or unverified runners are **strictly ineligible**; tasks remain `queued` rather than failing closed.
3. Tasks requiring credential isolation must execute in workspaces with verified NTFS ACL isolation.

---

## 9. Agent Performance Intelligence

The Performance Intelligence Engine provides objective, empirical measurement of agent efficiency and deliverable quality across 12 dimensions:

```mermaid
xychart-beta
    title "Agent Performance Benchmarks (Success Rate vs Acceptance Rate %)"
    x-axis ["Atlas Supreme", "Athena", "Apollo", "Goose"]
    y-axis "Percentage" 0 --> 100
    bar [94, 91, 96, 85]
    line [96, 89, 98, 81]
```

### Performance Metrics Taxonomy

| Dimension | Metric Name | Definition & Formula | Data Source |
| :--- | :--- | :--- | :--- |
| **1. Reliability** | Task Completion Rate | $\frac{\text{Completed Tasks}}{\text{Assigned Tasks}} \times 100$ | `tasks` table |
| **2. Efficiency** | First-Attempt Success Rate | Tasks completed with $0$ retries divided by total completed tasks | `executions` table |
| **3. Latency** | Mean Execution Duration | Average elapsed execution time in milliseconds | `executions.duration_ms` |
| **4. Fault Tolerance** | Retry Ratio | Total retries incurred divided by total dispatches | `tasks.retry_count` |
| **5. Stability** | Execution Failure Rate | $\frac{\text{Failed Executions}}{\text{Total Executions}} \times 100$ | `executions.status` |
| **6. Quality** | Peer Review Acceptance Rate | Percentage of submitted tasks receiving `approved` on first review | `reviews.verdict` |
| **7. Rework** | Mean Revision Count | Average number of revision cycles required per deliverable | `reviews` count per task |
| **8. Auditability** | Provenance Completeness | Percentage of executions with complete context, PID, and hashes | `executions.os_user_context_id` |
| **9. Collaboration** | Handoff Effectiveness | Handoff acceptance rate without clarification rejection | `handoffs.status` |
| **10. Concurrency** | Saturated Execution Index | Peak concurrent tasks sustained without failure degradation | `activeWorkers` telemetry |
| **11. Tool Efficacy** | Tool Error Frequency | Ratio of failed CLI commands to total tool dispatches | Process exit codes |
| **12. Economy** | Token / Resource Footprint | Estimated token usage and CPU ticks per completed deliverable | Process CPU ticks & logs |

---

## 10. Multi-Agent Collaboration Architecture

Phase 6B transitions collaboration from passive database storage to an **active execution protocol**:

```mermaid
flowchart LR
    subgraph SENDER["Source Agent (e.g. Athena)"]
        W1[Conduct Research] --> H_CREATE[Create Task Handoff]
        H_CREATE --> M_POST[Post Bus Message: task_handoff]
    end

    subgraph BUS["Central Collaboration Bus"]
        M_POST --> BUS_DISPATCH{Bus Router}
        BUS_DISPATCH --> NOTIFY[Notify Recipient via Event Stream]
    end

    subgraph RECEIVER["Destination Agent (e.g. Goose)"]
        NOTIFY --> H_ACCEPT[Accept Handoff & Mount Context]
        H_ACCEPT --> W2[Implement Code]
        W2 --> R_REQUEST[Submit Peer Review Request]
    end

    subgraph REVIEWER["Auditor Agent (e.g. Apollo)"]
        R_REQUEST --> AUDIT_EVAL[Evaluate Deliverable & Artifacts]
        AUDIT_EVAL --> VERDICT{Verdict?}
        VERDICT -->|Approved| APPROVED[Signal Task Verified]
        VERDICT -->|Needs Revision| REVISE[Post Review Findings back to Goose]
    end

    REVISE -.-> W2
```

### Collaboration Safeguards
1. **Correlation IDs:** Every message, handoff, and review carries a `conversationId` and `correlationId` linking it to the parent root mission.
2. **Circular Handoff Guard:** A handoff cannot target an agent already present in the task's delegation chain.
3. **Deadlock Prevention:** If a review request is not answered within $180$ seconds, the coordinator escalates the task to the operator.
4. **Secret Redaction:** `sanitizeCollaborationPayload()` strips environment variables, API keys, and bearer tokens before payload dispatch.

---

## 11. Memory & Knowledge Architecture

### 11.1 Layered Memory Hierarchy
The knowledge architecture operates across six discrete scopes with clear access controls and lifetime policies:

```mermaid
graph TD
    GLOBAL["1. Global Organizational Memory<br>(Permanent standards, security policies, global architectural rules)"]
    PROJECT["2. Project Memory<br>(Repo-specific patterns, shared schemas, project conventions)"]
    TEAM["3. Team / Department Memory<br>(Domain knowledge, test strategies, specialized workflows)"]
    EPISODIC["4. Episodic Execution Memory<br>(Past task outputs, previous debugging trajectories, error fixes)"]
    PRIVATE["5. Agent-Private Memory<br>(Agent-specific scratchpads, local working hypotheses)"]
    SEMANTIC["6. Semantic Retrieval Index<br>(Vector / lexical search over verified artifact deliverables)"]

    GLOBAL --> PROJECT
    PROJECT --> TEAM
    TEAM --> EPISODIC
    EPISODIC --> PRIVATE
    SEMANTIC -.-> EPISODIC
```

### 11.2 Memory Governance & Fact Verification
- **Hypothesis vs. Verified Fact:** Every memory record maintains `isHypothesis: boolean`. An assertion generated by an LLM is flagged as a hypothesis until verified by empirical execution or peer review.
- **Access Control & Privacy:** Isolated runner tasks cannot read project memories from unrelated host projects. Cross-project memory sharing requires administrative approval.
- **Automated Prompt Context Injection:** When a task is dispatched, the top-3 most relevant approved memories matching the task's `department`, `tags`, and title keywords are automatically injected into the agent's runner brief.

---

## 12. Unified Runtime Execution

The system abstracts physical execution environments behind a standardized **Runtime Adapter Interface**:

```mermaid
classDiagram
    class IRuntimeAdapter {
        <<interface>>
        +string runtimeProfileId
        +string provider
        +Promise~boolean~ verify()
        +Promise~ExecutionResult~ dispatchTask(task: ADETask)
        +Promise~boolean~ cancelTask(taskId: string)
        +Promise~RuntimeHealthReport~ getHealth()
    }

    class HostAntigravityAdapter {
        +string runnerEndpoint
        +dispatchTask(task)
    }

    class SecondaryIsolatedAdapter {
        +string runnerEndpoint
        +string authToken
        +dispatchTask(task)
    }

    class GooseCliAdapter {
        +string binaryPath
        +dispatchTask(task)
    }

    IRuntimeAdapter <|.. HostAntigravityAdapter
    IRuntimeAdapter <|.. SecondaryIsolatedAdapter
    IRuntimeAdapter <|.. GooseCliAdapter
```

### Runtime Adapter Specifications
1. **Host Antigravity Adapter (`profile-host-default`):**
   - Connects to host agent runner on `http://127.0.0.1:4627`.
   - Execution context: `gilberto-pc\berto`.
   - Workspace: Host repository root.
2. **Secondary Isolated Adapter (`profile-research-isolated`):**
   - Connects to isolated daemon on `http://127.0.0.1:4635`.
   - Execution context: `gilberto-pc\ade-research-runner`.
   - Workspace: `C:\ADE-Isolated-Workspace`.
   - Communication: Loopback HTTP IPC with pre-shared bearer token.
3. **Goose Adapter (`profile-goose-local`):**
   - Connects to local Goose execution service on `http://127.0.0.1:4636`.
   - Standard input/output format wrapping Goose tool calls into ADE task executions.

---

## 13. Human Oversight & Governance

### 13.1 Tiered Operational Risk Model
All automated actions are categorized into four operational risk tiers:

| Risk Tier | Operations Included | Governance Requirement | Fallback on Rejection |
| :---: | :--- | :--- | :--- |
| **Tier 1: Read-Only** | Code search, log reading, status queries, read-only research | Fully Autonomous (Auto-Approved) | N/A |
| **Tier 2: Controlled Modification** | Modifying scratch files, running test suites, creating draft branches | Autonomous within isolated workspace | Task cancelled; changes reverted |
| **Tier 3: Consequential Actions** | Modifying core production files, dispatching external network requests | **Human Approval Required** (`waiting_approval`) | Task aborted; operator notified |
| **Tier 4: High-Impact / Critical** | Deleting databases, altering runtime ACLs, credential access | **Two-Factor Administrative Confirmation** | Action blocked immediately; audit alert logged |

---

## 14. Database and API Design

### 14.1 Proposed Schema Additions (Schema Version 5)
Schema v5 extends Schema v4 without breaking existing tables:

```sql
-- ============================================================================
-- 10. AGENT CAPABILITY REGISTRY & SKILLS (Phase 6B.1)
-- ============================================================================

CREATE TABLE IF NOT EXISTS agent_capabilities (
  agent_id TEXT PRIMARY KEY REFERENCES agents(agent_id) ON UPDATE CASCADE ON DELETE CASCADE,
  supported_categories TEXT NOT NULL DEFAULT '[]', -- JSON array of strings
  supported_tools TEXT NOT NULL DEFAULT '[]',      -- JSON array of strings
  competency_rating REAL NOT NULL DEFAULT 1.0,
  last_evaluated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS agent_skills (
  skill_id TEXT NOT NULL,
  agent_id TEXT NOT NULL REFERENCES agents(agent_id) ON UPDATE CASCADE ON DELETE CASCADE,
  skill_name TEXT NOT NULL,
  proficiency_level TEXT NOT NULL DEFAULT 'intermediate', -- beginner, intermediate, advanced, expert
  confidence_score REAL NOT NULL DEFAULT 0.50,
  verified_executions INTEGER NOT NULL DEFAULT 0,
  successful_executions INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (skill_id, agent_id)
);

-- ============================================================================
-- 11. MISSION ORCHESTRATION & DAG PLANS (Phase 6B.2)
-- ============================================================================

CREATE TABLE IF NOT EXISTS missions (
  mission_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  objective TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'planning', -- planning, scheduled, executing, reviewing, completed, failed
  lead_agent_id TEXT NOT NULL DEFAULT 'Atlas Supreme' REFERENCES agents(agent_id),
  dag_manifest_json TEXT NOT NULL DEFAULT '{}',
  total_tasks INTEGER NOT NULL DEFAULT 0,
  completed_tasks INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT
);

-- Add mission_id foreign key reference to tasks table
ALTER TABLE tasks ADD COLUMN mission_id TEXT REFERENCES missions(mission_id) ON UPDATE CASCADE;
```

### 14.2 Proposed API Contracts

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/capabilities` | Lists all agent capability profiles, skills, and confidence scores. |
| `POST` | `/api/capabilities/:agentId/skills` | Registers or updates a skill definition for an agent. |
| `POST` | `/api/missions` | Submits a high-level mission objective to Atlas Supreme for decomposition. |
| `GET` | `/api/missions/:id` | Returns complete mission status, DAG manifest, and subtask progress. |
| `POST` | `/api/missions/:id/plan` | Triggers Atlas Supreme to generate or regenerate the dependency DAG. |
| `POST` | `/api/missions/:id/execute` | Approves and starts the autonomous topological execution of the mission. |
| `GET` | `/api/missions/:id/dag` | Returns the real-time visual DAG execution graph nodes and edges. |

---

## 15. UI/UX Architecture

The Virtual Office webview (`webview-ui`) will be enhanced with three coordinated interfaces:
1. **Interactive Mission Planner & DAG Viewer (`MissionPlannerModal.tsx`):**
   - Visual interactive SVG graph displaying dependency nodes, active stages, and topological execution status.
   - Real-time color-coded nodes: `Pending` (Grey), `Running` (Blue), `Reviewing` (Amber), `Completed` (Emerald), `Failed` (Rose).
2. **AI Team Capability Drawer (`CapabilityDrawer.tsx`):**
   - Accessible by clicking any seated character on canvas.
   - Displays declared skills, empirical confidence badges, verified success count, and recent review scores.
3. **Collaboration Stream Overlay (`LiveCollaborationTicker.tsx`):**
   - Non-intrusive floating event ticker at the bottom-left of the canvas.
   - Renders live agent handoff events, review verdicts, and memory synchronizations in real time.

---

## 16. Phased Implementation Roadmap

Phase 6B is organized into five independently testable subphases ordered by architectural dependency:

```mermaid
gantt
    title Phase 6B Implementation Roadmap
    dateFormat  YYYY-MM-DD
    section 6B.1 Capability Registry
    Schema v5 & Skill Models           :a1, 2026-11-25, 2d
    Skill Evaluator & Unit Tests       :a2, after a1, 2d
    section 6B.2 Mission DAG Engine
    Atlas Supreme Planner Engine       :b1, after a2, 3d
    Topological Execution Scheduler    :b2, after b1, 2d
    section 6B.3 Autonomous Collab
    Autonomous Message & Handoff Loop  :c1, after b2, 3d
    Apollo Review & Revision Gate      :c2, after c1, 2d
    section 6B.4 Layered Memory
    Context Retrieval & Injection      :d1, after c2, 2d
    Fact Verification & Governance     :d2, after d1, 2d
    section 6B.5 Performance & Closure
    Adaptive Workload & Self-Healing   :e1, after d2, 2d
    Final QA & Full E2E Swarm Proof    :e2, after e1, 3d
```

### Subphase Breakdown

#### Phase 6B.1: Dynamic Capability & Skill Registry
- **Objective:** Establish fine-grained skill definitions and empirical track-record evaluation.
- **Deliverables:** Schema v5 migration (`agent_capabilities`, `agent_skills`), `CapabilityRepository`, enhanced candidate matching in `taskManager.ts`.
- **Exit Criteria:** `npm run test:server` passing; capability registry test suite passing.

#### Phase 6B.2: Autonomous Mission Decomposition & Topological DAG Orchestration
- **Objective:** Enable Atlas Supreme to decompose user missions into dependency DAGs and schedule multi-stage execution.
- **Deliverables:** `missions` table, `MissionPlanner`, `DagExecutionEngine`, `MissionCommandCenter.tsx`.
- **Exit Criteria:** End-to-end mission planning test passing; topological sequential and parallel execution verified.

#### Phase 6B.3: Autonomous Collaboration Pipeline & Peer Review Gates
- **Objective:** Automate agent-to-agent communication, handoffs, and verification cycles.
- **Deliverables:** Autonomous bus dispatch, automated handoff acceptance, Apollo review gate with automated rework loop.
- **Exit Criteria:** Simulated 3-agent collaboration test (Athena research $\rightarrow$ Goose implementation $\rightarrow$ Apollo review) passing without human intervention.

#### Phase 6B.4: Layered Memory & Semantic Knowledge Retrieval
- **Objective:** Provide automated context injection and verified fact governance.
- **Deliverables:** Memory search engine, prompt context injector, hypothesis verification pipeline.
- **Exit Criteria:** Memory injection integration test verified; cross-project data leakage prevention tests passing.

#### Phase 6B.5: Performance Intelligence, Self-Healing & Final Closure
- **Objective:** Implement adaptive learning from past execution metrics, automatic worker recovery, and final system sign-off.
- **Deliverables:** Adaptive candidate scoring based on empirical metrics, worker timeout recovery, performance dashboard updates.
- **Exit Criteria:** Full project test suite passing with 0 failures; comprehensive acceptance report.

---

## 17. Testing Strategy

Every Phase 6B capability will be governed by a multi-layered verification harness:
1. **Isolated Unit Tests (`vitest`):** Every repository, planner function, and scoring algorithm tested against in-memory SQLite instances.
2. **Topological Invariant Tests:** Cycle detection, diamond-dependency resolution, and partial failure handling verified using graph assertion suites.
3. **Simulated Multi-Agent Integration Tests:** Mock worker execution validating message bus flow, handoff state transitions, and revision requests without real LLM token expenditure.
4. **End-to-End Real Execution Proof:** One carefully controlled real multi-agent mission verifying Atlas planning $\rightarrow$ Athena research on secondary runner $\rightarrow$ Apollo audit on host runner.

---

## 18. Security Model

Phase 6B maintains strict adherence to ADE Headquarters' security boundaries:
1. **Fail-Closed Isolation:** If an agent's required runtime is unreachable, the task halts in `queued` status. No fallback to unisolated environments is permitted.
2. **NTFS ACL Boundary:** The secondary runner account (`gilberto-pc\ade-research-runner`) remains strictly barred from reading or modifying host user profiles or credentials.
3. **Sanitized Payload Protocol:** Secret tokens, API keys, and environment variables are scrubbed from messages, memory, and handoffs before storage or broadcast.
4. **Immutable Provenance:** Every task execution records the exact Windows user context, runner endpoint, and process ID in SQLite for non-repudiable auditability.

---

## 19. Risks and Mitigations

| Risk | Impact | Likelihood | Mitigation Strategy |
| :--- | :---: | :---: | :--- |
| **Runaway Agent Delegation Loops** | High | Low | Enforce strict max delegation depth ($3$) and cycle detection in DAG planner. |
| **Infinite Revision Cycles in Review** | Medium | Medium | Cap peer review rework attempts to $2$; escalate to human operator on second failure. |
| **Secondary Runner Timeout / Stalling** | Medium | Low | Enforce bounded execution timeouts ($120$s default) with deterministic process termination. |
| **Context Window Bloat in Runners** | Medium | Medium | Inject only top-3 relevant memory summaries ($< 500$ tokens total) into agent briefs. |
| **Data Pollution from Ephemeral PIDs** | High | Low | Enforce canonical `agent_id` keys strictly; reject any PID-suffixed candidate names. |

---

## 20. Final Architectural Recommendations

1. **Proceed with Phased Implementation:** Execute Phase 6B in discrete, testable stages starting with **Phase 6B.1 (Capability Registry)**. Do not attempt monolithic deployment.
2. **Preserve Deterministic Schema Migration:** Maintain the safe SQLite migration pattern established in Phases 5 through 6A.6.2, always backing up `%USERPROFILE%\.agent-office\ade-headquarters.db` prior to schema modifications.
3. **Keep Atlas Supreme Focused on Orchestration:** Atlas Supreme should prioritize mission planning, scheduling, review coordination, and synthesis, delegating code execution to Goose and research to Athena.
4. **Maintain Fail-Closed Security:** Never compromise isolated runner boundaries or bypass approval requirements for consequential operations.
