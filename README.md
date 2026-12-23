# ADE Headquarters MVP — Multi-Agent AI Orchestration Platform

> **ARCHIVAL & DISCONTINUATION NOTICE (December 2026)**
>
> Development of the **ADE Headquarters MVP** project has been **officially discontinued / paused** due to local storage constraints and Antigravity runtime usage restrictions.
>
> This repository (`ade-mvp-final`) preserves the complete, recoverable source code, database schemas and migrations (v1–v7), shared contracts, automated test suites, setup scripts, security audits, and Phase 6A/6B/10 architecture documentation representing the exact final verified development state.

---

## 1. Project Purpose & Overview

**ADE (Autonomous Development Environment) Headquarters** is a local-first, governance-enforced multi-agent orchestration platform and visual command center for Windows 11. It bridges interactive agent visualization, persistent relational agent identities, multi-account OS-level credential isolation, empirical capability tracking, human-in-the-loop approval gates, and deterministic mission plan validation.

The repository unifies the two core subsystems built during the ADE MVP lifecycle:

1. **`ADE CLI/` & `ADE CLI/agent-office/` (ADE Headquarters & Agent Office Integration — Phases 1 through 6B.2.1.2)**
   - **`ade-cli.js`**: Command-line identity, task, approval, and cross-provider orchestration controller communicating with Agent Office over loopback HTTP (`127.0.0.1:4627`) with atomic JSON fallback.
   - **`agent-office/`**: Extended fork of [Agent Office](https://github.com/falkoro/agent-office) / [Pixel Agents](https://github.com/pablodelucca/pixel-agents) transformed into **ADE Headquarters**, featuring an embedded `node:sqlite` WAL relational database (Schema v7), persistent logical agent identities, Windows multi-user runtime isolation, capability governance, peer review & shared memory collaboration, historical intelligence analytics, and deterministic DAG mission plan validation.
2. **`ADE/` & `ADE/ade-orchestrator/` (Cross-Provider Multi-Agent Orchestrator — Phases 1 through 10.12.2)**
   - Fastify backend (`bin/server.js`), CLI runner (`bin/orchestrate.js`), and React web control center (`web/`) coordinating cross-provider engineering workflows (OpenAI Codex + Google Antigravity) with git-worktree isolation, analyst verification gates, bounded QA revision loops, resumable checkpoints, milestone execution pipelines, and Windows DPAPI secret storage.

---

## 2. Repository Structure

```text
ADE-mvp-project/
├── README.md                                  # Final archival documentation & restoration guide
├── LICENSE                                    # MIT License (including upstream attribution)
├── .gitignore                                 # Excludes node_modules, dist, DBs, vaults, tokens, binaries
├── ADE/                                       # Cross-Provider Orchestrator Workspace
│   ├── package.json                           # Workspace scripts for orchestrator & test suites
│   ├── launch.ps1 / launch.bat                # Unified Web / CLI / Test launcher
│   ├── orchestrate.ps1 / orchestrate.bat      # Quick CLI task dispatch wrappers
│   ├── sandbox/orchestrator_adapter.js        # Phase 7.1 hardened cross-provider process adapter
│   └── ade-orchestrator/                      # Phases 8–10.12.2 Fastify server, milestone engine & React UI
│       ├── bin/                               # CLI & HTTP server entrypoints
│       ├── src/                               # Orchestrator, worker confinement, DPAPI vault, Agent Office client
│       ├── web/                               # Vite + React dashboard source
│       └── test/                              # Acceptance & phase verification suites
└── ADE CLI/                                   # ADE Headquarters CLI & Agent Office Platform
    ├── ade-cli.js / ade-cli.cmd               # ADE Headquarters CLI v2.0.0
    ├── agent-registry-client.js               # Loopback HTTP + JSON fallback client for Agent Office
    ├── PHASE_6A_*.md                          # Phase 6A runtime routing & identity stabilization reports
    ├── PHASE_6B_*.md                          # Phase 6B blueprints, reviews, security audits & DAG reports
    └── agent-office/                          # ADE Headquarters Server, Runner, Shared Contracts & Webview UI
        ├── shared/                            # TypeScript contracts (identity, task, runtime, capability, missionPlan)
        ├── server/                            # Core backend modules, SQLite schema v1–v7, repositories & Vitest suites
        │   ├── src/db/                        # AppDatabase (node:sqlite WAL), schema.ts (v1–v7), repositories.ts
        │   ├── src/orchestration/             # Deterministic PlanValidator (Kahn's algorithm & topological analysis)
        │   ├── src/runner/                    # Isolated secondary agent runner daemon (port 4635)
        │   └── __tests__/                     # 23 Vitest server test suites (350 assertions)
        ├── standalone/                        # Standalone HTTP/WebSocket server (port 4627) & esbuild config
        ├── webview-ui/                        # React + Canvas 2D pixel office, Command Center & Intelligence modals
        ├── scripts/                           # Bootstrap, runner startup, migration & verification scripts
        ├── LICENSE                            # Upstream MIT License (Pablo De Lucca)
        └── ATTRIBUTION.md                     # Upstream Pixel Agents & Agent Office attribution
```

---

## 3. System Architecture & Canonical Agents

```mermaid
flowchart TD
    Operator["Human Operator (Browser UI / ADE CLI)"]
    CLI["ADE CLI (ade-cli.js)"]
    HQ["ADE Headquarters Server (127.0.0.1:4627)"]
    DB[("SQLite WAL DB (Schema v7)\nagents, tasks, task_dependencies,\nexecutions, runtime_profiles,\nagent_capabilities, skill_execution_history")]
    Validator["Deterministic PlanValidator\n(Kahn's Algorithm & Policy Bounds)"]
    Dispatcher["TaskManager & Fail-Closed TaskDispatcher"]
    HostRuntime["Host Runtime Profile\n(profile-host-default)\nPrimary Windows User SID / DPAPI"]
    IsolatedRunner["Isolated Secondary Runner (127.0.0.1:4635)\n(profile-research-isolated)\nade-research-runner Windows SID / DPAPI"]

    Operator --> CLI
    Operator --> HQ
    CLI --> HQ
    HQ --> Validator
    Validator --> Dispatcher
    HQ --> DB
    Dispatcher --> DB
    Dispatcher -->|"Verified Host Credential"| HostRuntime
    Dispatcher -->|"Loopback Bearer IPC"| IsolatedRunner
```

### Canonical Logical Agent Roster (Seeded in Schema v4–v6)

All task attributions, execution provenance records, peer reviews, and capability histories bind to **stable logical agent IDs** rather than ephemeral OS process PIDs:

| Logical Agent | Department | Primary Role | Seeded Declared Capabilities (Schema v5) |
| :--- | :--- | :--- | :--- |
| **Atlas Supreme** | Executive / Orchestration | Chief Orchestrator & Mission Architect | Mission Planning, Task Decomposition, Agent Delegation, Result Synthesis, Workflow Orchestration |
| **Athena** | Research & Architecture | Principal Research & Systems Analyst | Academic Research, Literature Analysis, Data Analysis, Evidence Synthesis, Research Reporting |
| **Apollo** | Security & Quality Assurance | Security Auditor & Code Reviewer | Security Auditing, Threat Modeling, Code Review, Quality Assurance, Risk Analysis |
| **Goose** | Software Engineering | Implementation & Refactoring Specialist | Software Development, Debugging, Refactoring, Test Automation, Implementation *(logical identity & capability profile registered; native runtime adapter not yet implemented)* |

---

## 4. Windows Multi-Account Runtime Isolation Architecture

Google Antigravity CLI (`agy.exe`) stores OAuth credentials in **Windows Credential Manager** (`LegacyGeneric:target=gemini:antigravity`) encrypted via **Windows DPAPI**, which derives keys from the active Windows User SID. Two processes under the same Windows account always share credentials.

ADE Headquarters enforces genuine OS-level multi-account isolation without credential copying:

- **Host Profile (`profile-host-default`)**: Executes under the primary Windows user session against authorized host workspaces.
- **Secondary Isolated Profile (`profile-research-isolated`)**: Executes inside a dedicated local Windows account (`ade-research-runner`) with its own independent SID, Windows Credential Manager vault, and DPAPI master key, operating out of `C:\ADE-Isolated-Workspace` via a loopback HTTP runner daemon (`127.0.0.1:4635`) authenticated with `ADE_RUNNER_TOKEN`.
- **Fail-Closed Dispatch**: `TaskDispatcher` verifies runtime health, profile reachability, workspace allowlists, and credential verification status prior to dispatch. Unverified or offline profiles are rejected with `UNVERIFIED_ACCOUNT_DISPATCH_REJECTED` without silent fallback to host credentials.

---

## 5. Current Implementation Status

### Implemented & Verified Capabilities

- **Persistent Relational Persistence (`node:sqlite` Schema v1–v7)**:
  - `v1`: Initial relational schema (`departments`, `agents`, `agent_instances`, `tasks`, `task_dependencies`, `task_approvals`, `executions`, `messages`, `handoffs`, `memories`, `reviews`, `telemetry_events`, `audit_events`).
  - `v2`: Multi-account `runtime_profiles` registry & task runtime binding.
  - `v3`: Runtime-aware routing & execution provenance columns.
  - `v4`: Agent Identity Stabilization & canonical 4-agent seed (`Atlas Supreme`, `Athena`, `Apollo`, `Goose`).
  - `v5`: Dynamic Agent Capability & Skill Registry (`agent_capabilities`, `skill_execution_history`).
  - `v6`: Capability Evidence Governance (non-destructive lifecycle `active` / `archived` / `deprecated`, server-derived execution & independent peer-review evidence ingestion, idempotency keys, operator mutation authorization).
  - `v7`: Additive DAG Orchestration Task Metadata (`is_mission`, `plan_id`, `plan_schema_version`, `dag_stage`, `topological_depth`, `dag_state`, `dag_manifest_json`, `mission_budget_tokens`, `mission_deadline`).
- **Visual Virtual Office & Control Panels (`webview-ui`)**:
  - 2D pixel-art virtual office with live agent presence, `AgentRoster`, `AgentDetailDrawer` (with declared vs. observed vs. verified capability badges), `TaskCommandCenter`, `ApprovalInbox`, `CollaborationCenter` (messages, handoffs, shared memory, peer reviews, dependency graph), `RuntimeManagerModal`, and `HistoricalIntelligenceCenter`.
- **Deterministic Mission Plan Contract & Validator (Phase 6B.2.1 & 6B.2.1.2)**:
  - Versioned `MissionPlan` TypeScript contract (`shared/missionPlan.ts`) separating cognitive proposals from execution authority.
  - Deterministic `PlanValidator` (`server/src/orchestration/PlanValidator.ts`) using Kahn's algorithm for cycle detection, topological stage grouping, critical-path depth verification, capability validation, and workspace consistency.
  - Reconciled mission subtask persistence (`TaskManager.createMissionSubtasks`) decoupling flat agent delegation depth (`delegation_depth = 1`, up to 50 subtasks per mission) from relational DAG sequencing (`task_dependencies`, up to 5 topological stages and 8 parallel subtasks per stage) while preserving legacy limits (10 children, depth 3) for non-mission tasks.
- **Automated Test Verification at Archival**:
  - Server test suite: **23/23 test files passing (350/350 assertions)**.
  - Webview test suite: **2/2 tests passing**.
  - TypeScript (`npm run check-types`), ESLint (`npm run lint`), and production builds (`npm run build`): **0 errors**.

### Explicitly Not Implemented (Paused Before Phase 6B.2.2)

To prevent ambiguity for future maintainers, the following planned capabilities are **not implemented** in this archive:

1. **Deterministic `DagExecutionEngine` Runtime Loop (Phase 6B.2.2)**: Mission plans can be validated and transactionally materialized into SQLite tasks and `task_dependencies`, but automated stage-by-stage runtime dispatch, live worker cancellation propagation, and mission state machine transitions are not yet built.
2. **Autonomous Atlas Supreme LLM Plan Generation (Phase 6B.3)**: Atlas Supreme does not yet invoke an LLM planner endpoint to auto-generate `MissionPlan` JSON from free-form prompts inside Agent Office.
3. **Calibrated Adaptive Workload Scoring & Scoped Memory ACLs (Phase 6B.4)**: Candidate matching uses deterministic hard eligibility (runtime verification + required capability matching); heuristic workload weights remain unactivated.
4. **Native Goose Runtime Adapter (Phase 6B.5)**: `Goose` exists as a canonical logical agent identity with seeded software-engineering capabilities, but no live Goose CLI runtime adapter or port-4636 runner exists.

---

## 6. Known Limitations & Outstanding Audit Findings

From the **Phase 6B.2.1.1 Orchestration Policy Consistency Audit** (`ADE CLI/PHASE_6B_2_1_1_ORCHESTRATION_POLICY_CONSISTENCY_REPORT.md`):

- **F-001 (BLOCKER — RESOLVED in Phase 6B.2.1.2)**: Reconciled legacy `TaskManager` hierarchy limits (3 levels / 10 children) vs. `MissionPlan` DAG limits (5 stages / 50 subtasks).
- **F-007 (MEDIUM — RESOLVED in Phase 6B.2.1.2)**: Mapped all 9 Schema v7 columns across `ADETask` and `TaskRepository`.
- **F-002 (HIGH — OPEN)**: Mission-level lifecycle state machine (`dag_state` transitions across `pending -> running -> paused -> completed/failed/cancelled`) requires `DagExecutionEngine` enforcement and plan cryptographic hash binding between approval and execution (TOCTOU guard).
- **F-003 (HIGH — OPEN)**: `mission_budget_tokens` and `mission_deadline` are stored in Schema v7 (`STORED_ONLY`) and are not yet enforced by runtime watchdogs or retry guards.
- **F-004 (HIGH — OPEN)**: Subtask `requiresApproval` gates in `MissionPlan` require stage-progression interceptors before downstream dispatch.
- **F-005 (MEDIUM — OPEN)**: `PlanValidator` validates capability keys against `CapabilityRepository`, but does not verify live runtime online status at validation time (currently enforced later at `TaskDispatcher` pre-flight).
- **F-006 (MEDIUM — OPEN)**: `webview-ui/src/missionPlan.ts` duplicates `shared/missionPlan.ts` types and lacks a dedicated visual multi-stage Mission DAG execution view.
- **F-008 (LOW — OPEN)**: `PlanValidator` default limits vs. machine-level worker process concurrency cap (5 simultaneous OS worker processes vs. 8 subtasks in a parallel DAG stage) must be queued cleanly by the future execution engine.

---

## 7. Required Dependencies, Installation & Restoration Guide

### Prerequisites

- **OS**: Windows 11 (required for DPAPI multi-user isolation and PowerShell bootstrap scripts; core Agent Office server & tests also run cross-platform on Node.js).
- **Node.js**: **v22.5+ or v24.x** (required for the built-in `node:sqlite` `DatabaseSync` engine used by `agent-office`).
- **npm**: v10+.
- **Git**: v2.40+.
- **Optional Runtime Providers**: Google Antigravity CLI (`agy.exe`), OpenAI Codex CLI (`codex.exe`).

### Restoring & Running ADE Headquarters (`ADE CLI/agent-office`)

```powershell
# 1. Clone the archival repository
git clone https://github.com/jemal-uc/ADE-mvp-project.git
cd ADE-mvp-project

# 2. Install dependencies for ADE Headquarters (Agent Office)
cd "ADE CLI/agent-office"
npm install
cd server && npm install && cd ..
cd webview-ui && npm install && cd ..

# 3. Verify type safety, test suites, and production bundle
npm run check-types
npm run test:server
npm run test:webview
npm run build

# 4. Launch the ADE Headquarters standalone server (binds to http://127.0.0.1:4627)
# Automatically initializes a fresh Schema v7 SQLite database at %USERPROFILE%\.agent-office\ade-headquarters.db
node dist/standalone/server.js
```

Open `http://127.0.0.1:4627` in your browser to access the Virtual Office, Task Command Center, Runtime Manager, Collaboration Center, and Historical Intelligence Center.

### Using the ADE Headquarters CLI (`ADE CLI/ade-cli.js`)

```powershell
cd "ADE CLI"
node ade-cli.js --help
node ade-cli.js list
node ade-cli.js task list
```

### Optional: Bootstrapping the Isolated Secondary Windows Runner

1. Review `ADE CLI/agent-office/WINDOWS_USER_B_BOOTSTRAP_GUIDE.md`.
2. In an elevated Administrator PowerShell prompt, run `ADE CLI/agent-office/scripts/bootstrap-secondary-user.ps1` to create the isolated `ade-research-runner` local account and `C:\ADE-Isolated-Workspace`.
3. Set a shared high-entropy bearer secret in `ADE_RUNNER_TOKEN` and start `scripts/start-secondary-runner.ps1` inside the `ade-research-runner` session on port `4635`.

### Restoring & Running the Cross-Provider Orchestrator (`ADE/ade-orchestrator`)

```powershell
cd ADE/ade-orchestrator
npm install
cd web && npm install && npm run build && cd ..
npm run server
```

---

## 8. Future Continuation Roadmap

If development is resumed in the future, work should proceed from `ADE CLI/PHASE_6B_0_ARCHITECTURE_REVIEW_AND_REFINED_BLUEPRINT.md`:

1. **Phase 6B.2.2 — Deterministic `DagExecutionEngine`**: Implement stage-by-stage DAG scheduling, worker concurrency throttling (max 5 active processes), approval-to-execution SHA-256 manifest pinning (F-002), token/deadline watchdogs (F-003), and subtask approval interceptors (F-004).
2. **Phase 6B.2.3 — Mission DAG Visual Command UI**: Unify shared/webview `MissionPlan` imports and add live DAG stage progress & critical-path visualization (F-006).
3. **Phase 6B.3 — Atlas Supreme Cognitive Planner Integration**: Connect Atlas Supreme to propose structured `MissionPlan` JSON through the `PlanValidator` and human approval gate.
4. **Phase 6B.4 — Shadow-Mode Workload Scoring & Scoped Memory Governance**: Backtest candidate scoring weights and enforce project-scoped memory ACLs.
5. **Phase 6B.5 — Verified Goose Runtime Adapter**: Implement and verify a real runtime adapter for Goose once CLI/IPC contracts are confirmed.

---

## 9. License & Attribution

Released under the **MIT License** (see [`LICENSE`](./LICENSE) and [`ADE CLI/agent-office/ATTRIBUTION.md`](./ADE%20CLI/agent-office/ATTRIBUTION.md)).

- **Pixel Agents** — Original virtual office metaphor, canvas renderer, layout editor, and character animation engine by [Pablo De Lucca (`pablodelucca/pixel-agents`)](https://github.com/pablodelucca/pixel-agents) (MIT License).
- **Agent Office** — Standalone multi-agent observation foundation by [`falkoro/agent-office`](https://github.com/falkoro/agent-office) (MIT License).
