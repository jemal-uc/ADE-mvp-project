# ADE HEADQUARTERS ROADMAP
### From Visual Observability Dashboard to Autonomous Multi-Agent Headquarters

**Document Version**: 6.0.0  
**Target Platform**: ADE CLI & Agent Office (Windows 11 / Node.js v24)  
**Date**: November 24, 2026  
**Status**: Phases 0, 1, 2, 3, 3.1, 3.2, 4, 4.1, 5 & 6A Completed  

---

## 1. VISION

Transform **Agent Office** from a passive, read-only pixel monitoring dashboard into an active, centralized **ADE Command & Control Headquarters** capable of orchestrating multi-account Antigravity CLI agents, visualizing agent collaboration, and dispatching multi-stage software engineering missions.

```mermaid
flowchart TD
    subgraph ADE_Headquarters [ADE Agent Office Headquarters]
        Dashboard[Pixel Art Virtual Office UI]
        EventBus[Central Event & Task Bus]
        IdentityReg[(Persistent Identity Registry\n~/.agent-office/identities.json)]
        MissionStore[(Persistent Mission Store\n~/.agent-office/tasks.json)]
        ApprovalStore[(Persistent Approval Store\n~/.agent-office/approvals.json)]
    end

    subgraph Agents [Multi-Agent Swarm]
        A1[Atlas Supreme\nLead Architect · Executive]
        A2[Athena\nResearch Analyst · Research]
        A3[Apollo\nSecurity Auditor · Security]
        A4[Hermes\nDevOps Engineer · Infrastructure]
        A5[Goose Agent\nAutonomous Worker · Engineering]
    end

    Dashboard <--> EventBus
    EventBus <--> IdentityReg
    EventBus <--> MissionStore
    EventBus <--> ApprovalStore
    EventBus <--> A1
    EventBus <--> A2
    EventBus <--> A3
    EventBus <--> A4
    EventBus <--> A5
```

---

## 2. COMPLETED BASELINE

### PHASE 0: FOUNDATIONAL INFRASTRUCTURE (COMPLETED)
- [x] **Local Windows Deployment**: Standalone HTTP/SSE server running on `http://127.0.0.1:4627`.
- [x] **Dynamic Agent Discovery**: Automated discovery of `agy.exe`, `Antigravity.exe`, `claude`, `codex`, `goose`, and `grok` processes via WMI.
- [x] **Subprocess De-noising**: Filtering of Electron GPU, renderer, utility, and sidecar helper processes.
- [x] **Real-Time Telemetry Mapping**: Active tool calls (`run_command`, `read_file`, `write_file`) parsed from `transcript.jsonl`.
- [x] **Pixel Art Office Rendering**: Dynamic seating allocation, walking/typing/reading animations, electronics auto-activation, and status overlays.
- [x] **Performance Optimization**: Sub-2ms shallow file scan, CIM kernel/user ticks query, and pre-decoded JSON asset loading (reduced initial load time from 17s to 3ms).
- [x] **Security Hardening**: Loopback-only binding (`127.0.0.1`), timing-safe auth checks, zero token or prompt leakage.

### PHASE 1 & 2: AGENT IDENTITY, MULTI-ACCOUNT & DEPARTMENTS (COMPLETED)
- [x] **The `ADEAgentIdentity` Contract**: Formally defined schema in `shared/identity.ts` capturing `instanceId`, `agentName`, `runtime`, `processId`, `role`, `department`, `profileLabel`, and `workspacePath`.
- [x] **Persistent Identity Registry**: Implemented `IdentityRegistry` in `server/src/identityRegistry.ts` featuring atomic temp-file replace persistence (`~/.agent-office/identities.json`), PID collision unbinding, and heartbeat monitoring.
- [x] **Multi-Account Profile Display Labeling**: Clean display tags (e.g. `Account A`, `Account B`, `Account C`, `Account Production Alpha`) decoupled completely from sensitive credentials.
- [x] **9-Department Organizational Taxonomy**: Visual department differentiation (Executive, Engineering, Research, UI/UX, Data Science, QA, Security, DevOps, Operations) with custom color styling.
- [x] **Enhanced Webview UI**:
  - `AgentRoster.tsx`: Colored department border accents, profile label tags, and role subtitles.
  - `AgentDetailDrawer.tsx`: Full identity metadata display + interactive editing & persistence form.
  - `renderer.ts`: Department-colored illumination ellipses beneath characters on the office floor.
- [x] **ADE CLI Integration**: `ade-cli.js` launcher and `agent-registry-client.js` supporting `launch`, `register`, `list`, `update`, and `deregister` commands with automatic offline fallback.
- [x] **Comprehensive Testing & Security**: 156/156 unit and integration tests passing across 9 test files, `check-types` passing with 0 errors, full production build verified, security audit validated (loopback binding, strict sanitization, zero credential leakage).

### PHASE 3: CENTRAL TASK MANAGEMENT & AGENT DISPATCH SYSTEM (COMPLETED)
- [x] **The `ADETask` & `ADETaskApproval` Contracts**: Strict, versioned TypeScript interfaces in `shared/task.ts` and `webview-ui/src/task.ts`.
- [x] **Deterministic State Machine**: `VALID_STATUS_TRANSITIONS` covering 9 discrete statuses (`draft`, `queued`, `assigned`, `running`, `waiting_approval`, `blocked`, `completed`, `failed`, `cancelled`).
- [x] **Persistent Task Storage**: Implemented `TaskManager` in `server/src/taskManager.ts` with two-phase atomic replace writes (`~/.agent-office/tasks.json`, `~/.agent-office/approvals.json`).
- [x] **Intelligent Agent Scheduler**: Multi-factor scoring (department +40, role +30, idle workload +10, runtime +15, workspace +10) with transparent, human-readable assignment rationales.
- [x] **Bounded Worker Dispatcher**: Implemented `TaskDispatcher` in `server/src/taskDispatcher.ts` with bounded concurrency (`maxConcurrency = 5`), automatic queue draining, process watchdog timeout, retry tracking, and clean cancellation via `SIGTERM`.
- [x] **Interactive Task Command Center UI**:
  - `TaskCommandCenter.tsx`: 6-column Kanban task board with status badges, priority markers, search/filters, and pending approvals banner.
  - "+ New Mission" Creation Modal: Allows operator to specify title, prompt, department, role, priority, explicit agent, and approval requirements.
  - Task Detail Drawer: Displays assigned agent, PID, runtime, scoring justification, subtask hierarchy, execution summary, and lifecycle logs.
  - Subtask Delegation Modal: Supports nesting child tasks up to 3 levels deep with completion invariants.
- [x] **Interactive Approval Inbox**: Integrated administrative task approvals alongside live agent tool-use permissions in `ApprovalInbox.tsx`.
- [x] **ADE CLI Task Commands**: `node ade-cli.js task (create|list|show|dispatch|cancel|subtask)` and `approval (list|decide)`.
- [x] **Full Automated Test Coverage**: 178 of 178 tests passing (100%) across 11 suites, with 0 TypeScript and 0 ESLint errors.

### PHASE 3.1: REAL AGENT END-TO-END EXECUTION (COMPLETED)
- [x] **Real Antigravity CLI Execution**: Successfully executed real headless tasks via `agy.exe` in an isolated scratch workspace (`%TEMP%\ade-headquarters-e2e`).
- [x] **Artifact Generation & Discovery**: Created and verified `e2e-proof.txt` with SHA-256 fingerprint verification.
- [x] **Lifecycle State Propagation**: Verified end-to-end task progression (`queued` -> `assigned` -> `running` -> `completed`) broadcast live via SSE.

### PHASE 3.2: EXECUTION IDENTITY, ACCOUNT ISOLATION & SECURITY HARDENING (COMPLETED)
- [x] **Execution Identity Model**: Decoupled persistent logical agent (`agentId`), registered discovery instance (`instanceId`), resident IDE daemon PID (`residentPid`), and transient execution worker PID (`workerPid`).
- [x] **Multi-Account Profile Verification**: Analyzed Antigravity CLI's host-level singleton OAuth mechanics; enforced strict fail-closed rejection for unverified cross-account dispatch requests with transparent UI reporting (`(Verified)` vs `(Unverified)`).
- [x] **Least-Privilege Execution Policy**: Removed `--dangerously-skip-permissions` from default production invocations (`agy.exe --sandbox -p <prompt>`); gated privileged bypass strictly behind explicit administrative approval.
- [x] **Filesystem Sandbox Boundary Validation**: Implemented `validateWorkspace(path)` with symlink canonicalization (`fs.realpathSync`), path traversal rejection, filesystem root rejection (`C:\`, `/`), and system directory denylisting (`C:\Windows`, `C:\Program Files`, etc.).
- [x] **Accurate Execution Accounting**: Decoupled resident uptime from task execution duration (`durationMs`); recorded full audit trail history in `ADETaskExecution[]`.
- [x] **Task Command Center UI Hardening**: Integrated Execution Identity Grid and Execution Accounting Audit History table into the Task Detail Drawer.
- [x] **Comprehensive Test Verification**: 193 of 193 automated unit and security tests passing (100%), 0 TypeScript errors, 0 ESLint errors, and verified live CLI execution on Windows 11.

### PHASE 4: MULTI-AGENT COLLABORATION, TASK HANDOFF & SHARED INTELLIGENCE (COMPLETED)
- [x] **Security Baseline & Regression Protection**: Preserved Phase 3.2 least-privilege security model; `--dangerously-skip-permissions` never automatically granted; preserved fail-closed account verification, workspace boundary validation, path traversal rejection, and loopback-only binding (`127.0.0.1`).
- [x] **Central Agent Message Bus**: Implemented persistent, ordered, auditable messaging (`AgentMessage`, `AgentMessageType`, `AgentMessageStatus`) supporting point-to-point and team broadcasts with delivery/read receipts and automated secret scrubbing (`redactSecrets`).
- [x] **Context-Preserving Task Handoffs**: Formalized `TaskHandoff` protocol carrying forward objectives, completed work, remaining work, constraints, and artifacts. Enforced circular handoff prevention (max chain depth 6) and automatic task reassignment upon recipient acceptance.
- [x] **Shared Memory Knowledge Base**: Multi-scoped intelligence store (`agent`, `team`, `project`, `global`) with explicit hypothesis tagging (`isHypothesis`) and administrative approval governance before global promotion.
- [x] **Peer Review & Quality Assurance**: Independent code and design review system (`AgentReview`, `ReviewVerdict`, `FindingSeverity`). Strictly enforces anti-self-approval (`reviewerAgentId !== authorAgentId`), blocks approval on critical findings, and automatically spawns revision subtasks on `needs_revision`.
- [x] **Collaboration Orchestration**: Enhanced `TaskDispatcher` with dependency-aware scheduling (`dependencyTaskIds`), automated unblocking of blocked tasks, and milestone progress broadcast messages.
- [x] **Full-Featured Collaboration Center UI**:
  - `CollaborationCenter.tsx`: 5-tab modal interface covering Messages, Handoffs, Shared Memory, Peer Reviews, and Collaboration Graph.
  - Interactive composers for sending messages, creating handoffs, posting memories, and authoring reviews.
  - `BottomToolbar.tsx`: Integrated `🤝 Collaboration` launcher button with real-time unread message counter badge.
- [x] **Two-Phase Atomic Persistence**: Implemented crash-resilient atomic writes (`.tmp` write + rename with fallback) for `messages.json`, `handoffs.json`, `memory.json`, and `reviews.json` in `%USERPROFILE%\.agent-office\`.
- [x] **Full Automated & Live Verification**: 208 of 208 automated unit and integration tests passing (100%), 0 TypeScript errors, 0 ESLint errors, and live end-to-end multi-agent handoff, memory approval, review delegation, and real Antigravity worker execution verified on Windows 11.

### PHASE 4.1: REAL MULTI-AGENT SWARM COLLABORATION ACCEPTANCE (COMPLETED)
- [x] **Real Message Consumption**: Verified real LLM message consumption and reply (`Atlas Supreme` PID 8596 -> `Athena` PID 25128 -> `athena-reply.txt`, verification code `ATHENA_VERIFIED_QUANTUM_SYNC_FROM_ATLAS`).
- [x] **Real Task Handoff**: Verified artifact generation and execution transfer (`Atlas` -> `Goose` PID 15984 -> implemented `packet-parser.ts`, extracted cipher `CHACHA20-POLY1305-AEAD-256` and MTU `1420_BYTES`, verification code `GOOSE_HANDOFF_VERIFIED_CIPHER_AND_MTU`).
- [x] **Real Shared Memory Retrieval**: Verified global memory approval and cross-agent consumption (`Atlas` global memory `mem-mwu7qmr6-c4x9` -> `Apollo` PID 32752 audit, verification code `APOLLO_RETRIEVED_AND_APPLIED_MEMORY_LFU128`, artifact `memory-compliance-audit.txt`).
- [x] **Real Peer Review**: Verified independent review (`Apollo` PID 30644 reviewed Goose's `packet-parser.ts`, found replay window omission, verdict `needs_revision`, auto-spawned revision task `task-mwu7xhiz-2rbd`).
- [x] **Anti-Self-Approval Enforcement**: Strictly verified reviewer !== author rule.
- [x] **Critical Finding Approval Gate**: Verified task blocked upon critical review finding.
- [x] **Live Swarm Topology**: Validated collaboration graph with 8 nodes and 12 verified edges.
- [x] **Parallel Execution**: Verified simultaneous worker execution (`Athena` PID 34156 and `Apollo` PID 8696).
- [x] **Server Persistence & Restart**: Verified full state preservation across cold server restarts.

### PHASE 5: PERSISTENT EMBEDDED DATABASE & HISTORICAL TELEMETRY INTELLIGENCE (COMPLETED)
- [x] **Embedded Relational SQLite Core**: Implemented `node:sqlite` (`DatabaseSync`) in `AppDatabase` (`server/src/db/database.ts`) with WAL mode, `foreign_keys = ON`, `busy_timeout = 5000`, and nested savepoint transaction support.
- [x] **Relational Schema**: Engineered 14 normalized tables in `server/src/db/schema.ts` covering agents, instances, tasks, dependencies, approvals, executions, artifacts, messages, handoffs, memories, tags, reviews, review findings, telemetry events, and audit logs.
- [x] **Zero-Data-Loss Migration**: Built `JsonToSqliteMigrator` with automated timestamped JSON backup, dry-run simulation, single-transaction execution, and strict reconciliation reporting (107/107 records matched, 100%).
- [x] **Type-Safe Relational Repositories**: Implemented `AgentRepository`, `TaskRepository`, `CollaborationRepository`, `MemoryRepository`, `ReviewRepository`, and `TelemetryRepository` in `server/src/db/repositories.ts` with write-through mechanics.
- [x] **Historical Analytics Engine**: Implemented `AnalyticsEngine` in `server/src/db/analyticsEngine.ts` delivering SQL aggregation pipelines for KPIs, agent scorecards, department workloads, task lifecycle distributions, execution runtimes, and collaboration metrics.
- [x] **REST API Layer**: Added 10 endpoints for analytics (`/api/analytics/*`) and database operations (`/api/database/health`, `/api/database/stats`, `/api/database/backup`, `/api/database/checkpoint`).
- [x] **Webview Historical Intelligence Center**: Built `HistoricalIntelligenceCenter.tsx` with 7 dedicated tabs (Executive Summary, Agent Performance, Departments, Task Lifecycle, Worker Executions, Collaboration, Database & Ops) and integrated launcher into `BottomToolbar.tsx`.
- [x] **Automated Testing Suite**: 224/224 automated unit and integration tests passing (100%) across 15 test suites with 0 TypeScript and 0 ESLint errors.
- [x] **Playwright Screenshot Verification**: Captured 7 dashboard screenshots covering all Historical Intelligence tabs.

### PHASE 6A: MULTI-ACCOUNT RUNTIME ISOLATION & AUTHENTICATION MANAGEMENT (COMPLETED)
- [x] **Deep CLI & Credential Audit**: Audited `agy.exe` (v1.5.16), published flags, environment variables, and Windows Credential Manager DPAPI master keys. Proved that `AGY_ACCOUNT` is scoped to plugin CLIs, not core subscription OAuth, establishing that true isolation on Windows requires OS process user boundaries.
- [x] **4 Isolation Strategies Evaluated**: Formally documented Strategy A (Native CLI tokens), Strategy B (Dedicated Windows User Runner), Strategy C (Virtual Machine / WSL2), and Strategy D (Process Environment API keys / ADC).
- [x] **Relational Schema Version 2**: Migrated SQLite database to Schema v2 (`runtime_profiles_and_isolation_v2`), creating `runtime_profiles` table with default seeds (`profile-host-default`, `profile-research-isolated`, `profile-api-gemini`) and altering `tasks` with profile routing columns.
- [x] **Runtime Profile Repository**: Implemented `RuntimeProfileRepository` in `server/src/db/repositories.ts` supporting profile CRUD, verification lifecycle, status management, agent associations, and deletion guards for host default.
- [x] **Independent Agent Runner Daemon**: Implemented `AgentRunnerDaemon` (`server/src/runner/agentRunner.ts`) running on loopback HTTP with pre-shared Bearer token authentication, health diagnostics, context verification, workspace whitelist enforcement, process execution, and artifact discovery.
- [x] **Fail-Closed Dispatcher Routing Guard**: Hardened `TaskDispatcher` so that tasks assigned to unverified or offline secondary profiles are rejected immediately with `UNVERIFIED_ACCOUNT_DISPATCH_REJECTED`. Silently falling back to host default credentials is permanently blocked by security policy.
- [x] **Multi-Runtime Webview UI**: Engineered `RuntimeManagerModal.tsx` in `webview-ui/src/components/` with 3 dedicated tabs (Runtime Profiles, Register Runner, Security Audit & Matrix) and wired toolbar button `🛡️ Runtimes`.
- [x] **Testing & Verification Suite**: Expanded test suite to 237 passing tests across 16 test files (100% pass rate) with 0 TypeScript and 0 ESLint errors.
- [x] **Live Proof of Concept**: Validated real end-to-end execution across host default (`ce08f2f3...`), fail-closed secondary rejection, and real loopback IPC execution on runner daemon (`337aba38...`).
- [x] **Playwright Screenshot Capture**: Generated 3 visual verification artifacts (`runtimes-profiles.png`, `runtimes-register.png`, `runtimes-audit.png`).

---

## 3. FUTURE EVOLUTION ROADMAP

### PHASE 6: AUTONOMOUS MULTI-AGENT ORCHESTRATION PIPELINES
*Target: Centralized supervision, automated failover, and workflow pipelines.*

- **6.1. Workflow Pipeline Visualizer**:
  - Render multi-stage workflows (`pipeline`, `parallel`, `phase`) as interactive node graphs directly within the office.
  - Highlight which agent owns which pipeline step and show live progress bars.
- **6.2. Autonomous Swarm Monitor**:
  - Implement deadlock and stall detection: if an agent stops responding for >60 seconds, alert the coordinator agent.
  - Automatically restart crashed CLI processes and reassign pending tasks.
- **6.3. Role-Based Access & Remote Control**:
  - Secure remote browser access via Cloudflare Tunnel or Tailscale with OAuth login.
  - Provide a read-only spectator view for stakeholders alongside full administrator controls for engineers.

---

## 4. ARCHITECTURAL MILESTONE SCHEDULE

```
[Phase 0: Baseline]       ====> Done (Windows Deployment, Dynamic Discovery, Telemetry, Asset Optimization)
[Phase 1 & 2: Identity]   ====> Done (ADEAgentIdentity Contract, Registry, Departments, Multi-Account Labels)
[Phase 3: Task Dispatch]  ====> Done (ADETask, Scheduler, TaskDispatcher, Real Antigravity CLI Execution)
[Phase 3.1 & 3.2: Sec]    ====> Done (E2E Proof, Least Privilege, Sandbox Hardening, Account Verification)
[Phase 4: Collaboration]  ====> Done (Message Bus, Task Handoff, Shared Memory, Peer Review, Collaboration UI)
[Phase 4.1: Swarm E2E]    ====> Done (Real Message, Real Handoff, Real Memory, Real Review Acceptance)
[Phase 5: Persistent DB]  ====> Done (SQLite Core, 14 Relational Tables, Migration, Analytics, Webview UI)
[Phase 6A: Multi-Account] ====> Done (Auth Audit, Schema v2, Runner Daemon, Fail-Closed Routing, Webview UI)
[Phase 6B: Swarm Pipeline]====> Milestone 1 (Q2: Pipeline DAGs, Swarm Healing, Remote HQ)
```
