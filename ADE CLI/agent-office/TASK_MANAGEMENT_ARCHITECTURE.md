# ADE HEADQUARTERS — PHASE 3
# TASK MANAGEMENT & DISPATCH ENGINE ARCHITECTURE

**System Version**: 3.0.0  
**Target Platform**: ADE CLI & Agent Office (Windows 11 / Node.js)  
**Date**: November 24, 2026  
**Status**: Implemented, Verified & Fully Operational  

---

## 1. EXECUTIVE SUMMARY & SYSTEM TOPOLOGY

Phase 3 transitions the ADE Headquarters system from a read-only monitoring dashboard into a centralized, bidirectional **AI Task Command Center and Dispatch Engine**.

The core architectural imperative is strictly preserved: **ADE CLI remains the single execution and process lifecycle authority**, while **Agent Office serves as the centralized human-facing Command & Control Headquarters and telemetry visualization layer**.

```mermaid
flowchart TD
    subgraph HumanOperator [Human-in-the-Loop]
        UI[Task Command Center UI\nKanban Board & Approval Inbox\nhttp://localhost:4627]
        CLI[ADE CLI\nade-cli.js task / approval]
    end

    subgraph HeadquartersEngine [Agent Office Server :4627]
        APIServer[HTTP REST & SSE Bus\n/api/tasks, /api/approvals]
        TM[TaskManager\nFinite State Machine & Atomic Storage]
        Scheduler[Intelligent Agent Scheduler\nScore: Dept + Role + Workload + Runtime]
        Dispatcher[TaskDispatcher\nBounded Concurrency: 5 | Queue Overflow]
        ApprovalEngine[Approval Engine\nHuman Authorization Gate]
        EventBus[Lifecycle Event Bus\nSSE Stream: taskUpdated / taskLifecycleEvent]
    end

    subgraph StorageLayer [Local Persistence ~/.agent-office/]
        TaskDB[(tasks.json\nAtomic Temp-Replace)]
        ApprDB[(approvals.json\nAtomic Temp-Replace)]
        IdentDB[(identities.json\nPersistent Identity Registry)]
    end

    subgraph WorkerFleet [Worker Execution Fleet]
        W1[Antigravity CLI\nLead Architect]
        W2[Antigravity CLI\nResearch Analyst]
        W3[Goose Agent\nAutonomous Worker]
        W4[Other Supported Runtimes\nCodex / Claude]
    end

    UI <-->|HTTP REST & SSE| APIServer
    CLI <-->|HTTP REST| APIServer

    APIServer <--> TM
    TM <--> TaskDB
    TM <--> ApprDB
    TM <--> ApprovalEngine
    TM --> Scheduler
    Scheduler <--> IdentDB
    Scheduler --> Dispatcher

    Dispatcher -->|Bounded Concurrency Execution| WorkerFleet
    WorkerFleet -->|stdout/stderr & Process Watchdog| Dispatcher
    Dispatcher -->|Lifecycle Status Updates| TM
    TM -->|Broadcast Events| EventBus
    EventBus -->|SSE Stream| UI
```

---

## 2. THE CONTRACT DEFINITIONS

The task and approval data contracts are formally specified in `agent-office/shared/task.ts` and mirrored in `agent-office/webview-ui/src/task.ts`. Both schemas are strictly typed, versioned (`schemaVersion: 1`), and validated at API boundaries.

### 2.1 The `ADETask` Interface

```typescript
export type TaskStatus =
  | 'draft'
  | 'queued'
  | 'assigned'
  | 'running'
  | 'waiting_approval'
  | 'blocked'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type TaskPriority = 'low' | 'normal' | 'high' | 'critical';

export interface ADETask {
  schemaVersion: number;
  taskId: string;
  title: string;
  description: string;

  status: TaskStatus;
  priority: TaskPriority;

  // Agent Association
  assignedAgentName?: string;
  assignedInstanceId?: string;
  assignedPid?: number;
  assignmentReason?: string;

  // Targeting Criteria
  requiredDepartment?: string;
  requiredRole?: string;
  requiredRuntime?: 'antigravity' | 'goose' | 'codex' | 'claude' | 'other';

  // Environment & Context
  workspacePath?: string;
  projectName?: string;

  // Temporal Metadata
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  completedAt?: string;
  deadline?: string;

  // Governance & Permissions
  createdBy: string;
  requiresApproval: boolean;
  approvalId?: string;

  // Delegation Hierarchy
  parentTaskId?: string;
  subtaskIds: string[];
  dependencyTaskIds: string[];
  delegationDepth: number;

  // Execution & Feedback
  dispatchMode: 'manual' | 'automatic';
  resultSummary?: string;
  errorSummary?: string;
  artifacts?: Array<{
    name: string;
    path: string;
    mimeType?: string;
  }>;

  // Retries & Resiliency
  retryCount: number;
  maxRetries: number;
}
```

### 2.2 The `ADETaskApproval` Interface

Administrative task authorizations and tool-use approvals follow the unified `ADETaskApproval` contract:

```typescript
export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'deferred';
export type ApprovalRiskLevel = 'low' | 'medium' | 'high' | 'critical';
export type ApprovalActionType =
  | 'command_execution'
  | 'file_write'
  | 'network_access'
  | 'task_reassignment'
  | 'subtask_spawn'
  | 'administrative';

export interface ADETaskApproval {
  schemaVersion: number;
  approvalId: string;
  taskId: string;
  requestedBy: string;
  actionType: ApprovalActionType;
  actionDetails: string;
  riskLevel: ApprovalRiskLevel;
  status: ApprovalStatus;
  requestedAt: string;
  decidedAt?: string;
  decidedBy?: string;
  decisionReason?: string;
}
```

---

## 3. FINITE STATE MACHINE & STATUS TRANSITIONS

Task lifecycles are governed by a deterministic finite state machine defined in `VALID_STATUS_TRANSITIONS`. Invalid transitions are rejected at runtime with descriptive errors, preventing corrupt or orphaned task states.

```mermaid
stateDiagram-v2
    [*] --> draft: Create as Draft
    [*] --> queued: Create Active Mission
    [*] --> waiting_approval: Create with Approval Required

    draft --> queued: Finalize & Queue
    draft --> cancelled: Discard Draft

    queued --> assigned: Scheduler Assigns Agent
    queued --> running: Direct Execution
    queued --> waiting_approval: Blocked by Authorization Gate
    queued --> blocked: Unmet Dependency
    queued --> cancelled: User Abort

    assigned --> running: Worker Process Spawned
    assigned --> queued: Agent Offline / Deselected
    assigned --> waiting_approval: Tool Approval Gate
    assigned --> blocked: Resource Contention
    assigned --> cancelled: User Abort

    running --> completed: Process Exit 0 / Success
    running --> failed: Fatal Process Failure / Max Retries Exceeded
    running --> queued: Transient Failure / Retry
    running --> waiting_approval: Runtime Permission Prompt
    running --> blocked: Watchdog / Health Blocker
    running --> cancelled: SIGTERM / User Abort

    waiting_approval --> running: User Approved (if previously running)
    waiting_approval --> queued: User Approved (enqueued for dispatch)
    waiting_approval --> assigned: User Approved (assigned)
    waiting_approval --> failed: User Rejected
    waiting_approval --> cancelled: User Cancelled

    blocked --> queued: Dependency Resolved
    blocked --> running: Manual Unblock
    blocked --> failed: Dependency Failed
    blocked --> cancelled: Abandoned

    completed --> queued: Manual Reopen
    failed --> queued: Manual Retry
    cancelled --> draft: Revive as Draft
```

### Transition Enforcement Rules:
1. **Approval Invariant**: Tasks marked with `requiresApproval: true` are initialized in `waiting_approval` status and cannot transition to `assigned` or `running` until an associated approval record is decided with `status: 'approved'`.
2. **Parent Completion Invariant**: A parent task cannot transition to `completed` if any child subtask in `subtaskIds` remains in `queued`, `assigned`, `running`, or `waiting_approval`.
3. **Bounded Delegation Limits**: Subtask hierarchies are bounded:
   - `MAX_DELEGATION_DEPTH = 3` (avoids infinite agent-spawning loops).
   - `MAX_CHILD_TASKS = 10` per parent task.
   - `MAX_CONCURRENT_DISPATCH = 5` simultaneous worker processes.
   - `MAX_RETRIES = 3` automatic attempts for transient failures.

---

## 4. INTELLIGENT AGENT SCHEDULER ALGORITHM

When tasks are dispatched automatically (`dispatchMode: 'automatic'`), `TaskManager.findEligibleAgents()` employs a weighted multi-factor scoring algorithm across the live `IdentityRegistry`:

```
Total Score = DepartmentScore + RoleScore + WorkloadScore + RuntimeScore + WorkspaceScore
```

### 4.1 Scoring Weights:
- **Department Match (+40 pts)**: Agent's registered department exactly matches `requiredDepartment`.
- **Role Match (+30 pts)**: Agent's registered role matches `requiredRole`.
- **Workload Balancing (+10 to -20 pts)**:
  - 0 active tasks: **+10 pts** (prefers idle agents).
  - 1 active task: **0 pts**.
  - 2+ active tasks: **-10 pts per active task** (deprecates overloaded agents).
- **Runtime Compatibility (+15 pts)**: Agent runtime matches `requiredRuntime` (e.g. `antigravity`, `goose`).
- **Workspace Proximity (+10 pts)**: Agent is already seated in the target `workspacePath`.
- **Offline / Stale Filter**: Offline agents or agents without heartbeats in > 10 minutes receive **-100 pts** or are pruned entirely.

### 4.2 Transparent Assignment Reason:
Every scheduled assignment records an explicit human-readable string in `task.assignmentReason`, showing the exact scoring breakdown (e.g., `"Agent is online (PID 27216); Department match: Software Engineering; Zero active workload (+10 pts bonus)"`).

---

## 5. TASK DISPATCHER & WORKER PROCESS LIFECYCLE

The `TaskDispatcher` (`agent-office/server/src/taskDispatcher.ts`) executes tasks using managed child processes or safe provider adapters, strictly avoiding terminal keystroke injection.

### 5.1 Concurrency Bounding & Queueing
- Configured with `maxConcurrency = 5`.
- If 5 workers are currently running, incoming dispatches are placed in `queued` status.
- Whenever an active worker exits or is cancelled, `processQueue()` immediately retrieves the highest-priority queued tasks (`critical` -> `high` -> `normal` -> `low`) and executes them.

### 5.2 Environment Injection & Context
When spawning worker processes (`agy`, `goose`, etc.), identity and task metadata are injected via standard, sanctioned environment variables:
- `ADE_TASK_ID`: Current task identifier.
- `ADE_TASK_TITLE`: Short title.
- `ADE_TASK_PROMPT`: Instructions for the worker.
- `ADE_AGENT_NAME`: Assigned agent name.
- `ADE_ROLE`: Assigned role.
- `ADE_DEPARTMENT`: Assigned department.
- `AGY_PROFILE_LABEL`: Display account tag (e.g. `Account Production Alpha`).

### 5.3 Process Watchdog & Resiliency
- **Watchdog Timeout**: Tasks have a configurable timeout (`workerTimeoutMs`, default 15 minutes). Exceeded tasks receive `SIGTERM` and are flagged with an error.
- **Graceful Cancellation**: `cancelTask()` immediately terminates child processes via `proc.kill('SIGTERM')`, clears all pending timeouts, updates the task status to `cancelled`, and pumps the waiting queue.
- **Controlled Mock Mode**: For fast, deterministic, credential-free CI/CD unit testing, `mockMode: true` simulates process execution without external network or API access.

---

## 6. ATOMIC PERSISTENCE LAYER

Tasks and approvals are persisted under `~/.agent-office/`:
- `~/.agent-office/tasks.json`
- `~/.agent-office/approvals.json`

Each file write uses the proven two-phase atomic write pattern:
1. Serialize dataset to JSON formatted with 2 spaces.
2. Write to a temporary file in the same directory: `${filePath}.tmp.${Date.now()}`.
3. Atomically rename/replace the destination file using `fs.renameSync()`.

This guarantees that a power failure, system crash, or abrupt process termination never corrupts task records or approval audit trails.
