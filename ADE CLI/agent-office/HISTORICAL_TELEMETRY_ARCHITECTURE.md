# ADE HEADQUARTERS — HISTORICAL TELEMETRY ARCHITECTURE
### Unified Event Ingestion, Process Auditing & Execution Observability (Phase 5)

**Document Version**: 1.0.0  
**Target Platform**: Node.js / Embedded SQLite / Windows 11  
**Project**: ADE Headquarters (`ADE CLI` & `agent-office`)  
**Storage**: Table `telemetry_events` & `audit_events` in `ade-headquarters.db`  
**Status**: Active Production Standard  

---

## 1. MISSION & PURPOSE

In Phases 1 through 4, ADE Headquarters captured ephemeral real-time telemetry through Server-Sent Events (SSE) and transcript JSONL parsing for live UI rendering. However, when an agent completed its task or a process terminated, granular telemetry (CPU ticks, execution commands, exit codes, lifecycle delays, and collaboration event timestamps) was lost from persistent queryability.

Phase 5 establishes a **Unified Historical Telemetry Architecture** that records an immutable, structured event stream across all agent, task, execution, and collaboration operations directly into relational SQLite storage.

---

## 2. TELEMETRY DATA MODEL

The architecture defines two primary relational event logs:

### 2.1 Low-Level Operational Telemetry (`telemetry_events`)
Captures fine-grained system-level events emitted by agent workers, task lifecycle state transitions, and collaboration buses:

```sql
CREATE TABLE IF NOT EXISTS telemetry_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  agent_id TEXT,
  instance_id TEXT,
  resident_pid INTEGER,
  worker_pid INTEGER,
  execution_id TEXT,
  task_id TEXT,
  runtime TEXT,
  profile_label TEXT,
  workspace_path TEXT,
  tool_name TEXT,
  status TEXT,
  duration_ms INTEGER,
  exit_code INTEGER,
  metadata_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_telemetry_timestamp ON telemetry_events(timestamp);
CREATE INDEX IF NOT EXISTS idx_telemetry_type ON telemetry_events(event_type);
CREATE INDEX IF NOT EXISTS idx_telemetry_agent ON telemetry_events(agent_id);
CREATE INDEX IF NOT EXISTS idx_telemetry_task ON telemetry_events(task_id);
```

### 2.2 High-Level Governance & Security Audit (`audit_events`)
Captures administrative operations, security boundary decisions, approval resolutions, and database maintenance tasks:

```sql
CREATE TABLE IF NOT EXISTS audit_events (
  audit_id TEXT PRIMARY KEY,
  timestamp TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  details_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_audit_timestamp ON audit_events(timestamp);
CREATE INDEX IF NOT EXISTS idx_audit_target ON audit_events(target_type, target_id);
```

---

## 3. EVENT INGESTION PIPELINES

Events are ingested seamlessly through four primary event emitters in the application:

```mermaid
flowchart LR
    subgraph Event_Sources [Event Sources]
        A[IdentityRegistry]
        B[TaskDispatcher & Scheduler]
        C[CollaborationManager]
        D[Database Operations]
    end

    subgraph Telemetry_Repo [TelemetryRepository]
        LogEvent[logEvent]
        LogAudit[logAudit]
    end

    subgraph SQLite_Storage [SQLite Database]
        TE[(telemetry_events)]
        AE[(audit_events)]
    end

    A -- "agent_registered\nagent_heartbeat" --> LogEvent
    B -- "task_dispatched\ntask_completed\ntask_failed" --> LogEvent
    C -- "collab_message_sent\ncollab_handoff_accepted\ncollab_review_created" --> LogEvent
    D -- "database_backup\nwal_checkpoint" --> LogAudit

    LogEvent --> TE
    LogAudit --> AE
```

### 3.1 Task Lifecycle Transitions
Every state change executed by `TaskManager` automatically emits a `TaskLifecycleEvent` that writes through to `telemetry_events`:
- `task_created`: Initial draft or task ingestion.
- `task_queued`: Placed into scheduler dispatch queue.
- `task_dispatched`: Worker process spawned with bound execution ID and PID.
- `task_completed`: Clean termination with exit code 0 and generated artifacts.
- `task_failed`: Non-zero exit code or uncaught execution exception.
- `task_timed_out`: Exceeded configured watchdog timeout (default 300s).
- `task_blocked_approval`: Execution halted pending administrative approval.

### 3.2 Worker Execution Observability
Captures execution-specific telemetry decoupling resident IDE daemons from CLI execution workers:
- `resident_pid`: IDE or long-running host process.
- `worker_pid`: Spawned CLI execution process (`agy.exe`).
- `runtime`: Agent provider adapter (`antigravity`, `goose`, `claude`, etc.).
- `profile_label` & `profile_verified`: Host authentication profile binding.
- `duration_ms`: True wall-clock execution time.
- `exit_code`: Numeric process exit code.

### 3.3 Collaboration & Knowledge Events
Captures all inter-agent communication:
- `collab_message_sent`, `collab_message_delivered`, `collab_message_acknowledged`
- `collab_handoff_created`, `collab_handoff_accepted`, `collab_handoff_rejected`
- `collab_memory_created`, `collab_memory_approved`
- `collab_review_created`

---

## 4. RELIABILITY & NON-BLOCKING LOGGING POLICY

1. **Exception Suppression**: The `TelemetryRepository.logEvent()` method wraps SQL execution in try/catch blocks with warning logging. A disk or lock failure on telemetry logging will **never** throw an exception that interrupts agent task dispatch or live execution.
2. **Pre-Indexed Timestamps**: Indexes on `(timestamp, event_type, task_id, agent_id)` allow high-throughput querying of thousands of events in sub-millisecond query latency.
3. **Automated JSON Serialization**: Flexible metadata payloads (`metadata_json`) allow capturing domain-specific properties (prompt tokens, CLI parameters, model settings) without altering relational schema definitions.
