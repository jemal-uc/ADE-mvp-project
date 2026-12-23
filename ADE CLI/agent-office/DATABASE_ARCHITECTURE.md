# ADE HEADQUARTERS — DATABASE ARCHITECTURE SPECIFICATION
### Embedded Relational SQLite Persistence Engine & Telemetry Store (Phase 5)

**Document Version**: 1.0.0  
**Target Platform**: Node.js v24.15.0 (`node:sqlite` DatabaseSync) / Windows 11  
**Project**: ADE Headquarters (Parent: `ADE CLI`, Dashboard: `agent-office`)  
**Database File**: `%USERPROFILE%\.agent-office\ade-headquarters.db`  
**Status**: Production Verified  

---

## 1. ARCHITECTURAL OVERVIEW

Prior to Phase 5, ADE Headquarters relied upon discrete flat JSON registries (`identities.json`, `tasks.json`, `approvals.json`, `messages.json`, `handoffs.json`, `memory.json`, `reviews.json`) located in `%USERPROFILE%\.agent-office\`. While these files provided simple atomic file-replace persistence, they presented structural limitations for cross-domain queries, historical telemetry aggregations, concurrent transactional guarantees, and analytical intelligence.

Phase 5 introduces a unified, embedded, zero-native-compilation relational database engine powered by Node.js's built-in `node:sqlite` module (`DatabaseSync`). The architecture implements a **Hybrid In-Memory Cache with Transactional SQLite Write-Through**:
1. Real-time rendering loops (100ms tick) maintain zero-latency in-memory Maps and event emitters.
2. All entity mutations and lifecycle state changes write through immediately to normalized SQLite tables inside atomic transactions.
3. Historical analytics and telemetry are queried dynamically using SQL aggregation pipelines without blocking dashboard operations.

```mermaid
flowchart TD
    subgraph Host_Application [Agent Office Server (Node v24)]
        API[REST & SSE API Layer]
        MemCache[In-Memory Maps & Event Emitters]
        TaskMgr[TaskManager & Scheduler]
        CollabMgr[CollaborationManager]
        IdReg[IdentityRegistry]
    end

    subgraph Repositories [Relational Repositories Layer]
        AgentRepo[AgentRepository]
        TaskRepo[TaskRepository]
        CollabRepo[CollaborationRepository]
        MemoryRepo[MemoryRepository]
        ReviewRepo[ReviewRepository]
        TelemRepo[TelemetryRepository]
    end

    subgraph Analytics [Intelligence Engine]
        Engine[AnalyticsEngine]
        Endpoints["/api/analytics/* Endpoints"]
    end

    subgraph SQLite_Core [node:sqlite DatabaseSync Engine]
        AppDb[AppDatabase Core]
        WAL["WAL Buffer (ade-headquarters.db-wal)"]
        Disk["Main File (ade-headquarters.db)"]
    end

    API --> MemCache
    TaskMgr --> TaskRepo
    CollabMgr --> CollabRepo
    CollabMgr --> MemoryRepo
    CollabMgr --> ReviewRepo
    IdReg --> AgentRepo

    TaskRepo --> AppDb
    CollabRepo --> AppDb
    MemoryRepo --> AppDb
    ReviewRepo --> AppDb
    AgentRepo --> AppDb
    TelemRepo --> AppDb

    Engine --> AppDb
    Endpoints --> Engine

    AppDb --> WAL
    WAL --> Disk
```

---

## 2. ENGINE CONFIGURATION & PRAGMAS

The embedded database engine utilizes `DatabaseSync` with strict enterprise configuration PRAGMAs configured on initialization:

```typescript
// 1. Enforce Referential Integrity
PRAGMA foreign_keys = ON;

// 2. Concurrency Lock Contention Handling
PRAGMA busy_timeout = 5000;

// 3. Write-Ahead Logging for Non-Blocking Readers & Concurrent Writer
PRAGMA journal_mode = WAL;

// 4. Synchronous Mode for High-Performance Durability
PRAGMA synchronous = NORMAL;
```

### Rationale:
- **`foreign_keys = ON`**: Prevents orphaned task dependencies, dangling execution logs, and disconnected review findings.
- **`journal_mode = WAL`**: Permits concurrent reads while write-through operations execute, eliminating reader-writer lock contention during active agent execution.
- **`synchronous = NORMAL`**: In WAL mode, `NORMAL` guarantees full database integrity across application crashes while dramatically reducing synchronous disk flushes.
- **`busy_timeout = 5000`**: SQLite statement executions wait up to 5000ms if a busy lock is encountered before failing.

---

## 3. RELATIONAL SCHEMA DDL (VERSION 1)

The complete schema consists of 14 normalized relational tables version-controlled via `schema_migrations`:

### 3.1 Migration Tracking
```sql
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL
);
```

### 3.2 Department & Agent Management
```sql
CREATE TABLE IF NOT EXISTS departments (
  name TEXT PRIMARY KEY,
  color TEXT NOT NULL,
  description TEXT
);

CREATE TABLE IF NOT EXISTS agents (
  agent_id TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  department TEXT NOT NULL REFERENCES departments(name) ON UPDATE CASCADE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_instances (
  instance_id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES agents(agent_id) ON UPDATE CASCADE ON DELETE CASCADE,
  runtime TEXT NOT NULL,
  process_id INTEGER NOT NULL,
  parent_process_id INTEGER,
  profile_label TEXT,
  profile_verified INTEGER NOT NULL DEFAULT 0,
  workspace_path TEXT,
  project_name TEXT,
  registered_at TEXT NOT NULL,
  last_heartbeat_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  source TEXT NOT NULL DEFAULT 'discovery'
);

CREATE INDEX IF NOT EXISTS idx_agent_instances_agent ON agent_instances(agent_id);
CREATE INDEX IF NOT EXISTS idx_agent_instances_status ON agent_instances(status);
```

### 3.3 Task & Workflow Management
```sql
CREATE TABLE IF NOT EXISTS tasks (
  task_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'normal',
  assigned_agent_id TEXT,
  assigned_instance_id TEXT,
  assigned_pid INTEGER,
  required_runtime TEXT,
  required_department TEXT,
  required_role TEXT,
  workspace_path TEXT,
  project_name TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  started_at TEXT,
  completed_at TEXT,
  duration_ms INTEGER,
  created_by TEXT NOT NULL DEFAULT 'user',
  requires_approval INTEGER NOT NULL DEFAULT 0,
  approval_id TEXT,
  parent_task_id TEXT,
  delegation_depth INTEGER NOT NULL DEFAULT 0,
  dispatch_mode TEXT NOT NULL DEFAULT 'automatic',
  assignment_reason TEXT,
  execution_command TEXT,
  result_summary TEXT,
  error_summary TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  max_retries INTEGER NOT NULL DEFAULT 3,
  worker_pid INTEGER,
  resident_pid INTEGER,
  current_execution_id TEXT,
  execution_profile_id TEXT,
  profile_verified INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_assigned_agent ON tasks(assigned_agent_id);
CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parent_task_id);
CREATE INDEX IF NOT EXISTS idx_tasks_created_at ON tasks(created_at);

CREATE TABLE IF NOT EXISTS task_dependencies (
  task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
  dependency_task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
  PRIMARY KEY (task_id, dependency_task_id)
);

CREATE TABLE IF NOT EXISTS task_approvals (
  approval_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
  requested_by TEXT NOT NULL,
  action_type TEXT NOT NULL,
  action_details TEXT NOT NULL,
  risk_level TEXT NOT NULL,
  status TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  decided_at TEXT,
  decided_by TEXT,
  reason TEXT
);
```

### 3.4 Worker Executions & Artifacts
```sql
CREATE TABLE IF NOT EXISTS executions (
  execution_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL,
  instance_id TEXT NOT NULL,
  resident_pid INTEGER,
  worker_pid INTEGER,
  execution_profile_id TEXT,
  profile_verified INTEGER NOT NULL DEFAULT 0,
  runtime TEXT NOT NULL,
  workspace_path TEXT,
  started_at TEXT NOT NULL,
  completed_at TEXT,
  duration_ms INTEGER,
  exit_code INTEGER,
  status TEXT NOT NULL,
  execution_command TEXT,
  result_summary TEXT,
  error_summary TEXT
);

CREATE INDEX IF NOT EXISTS idx_executions_task ON executions(task_id);
CREATE INDEX IF NOT EXISTS idx_executions_agent ON executions(agent_id);

CREATE TABLE IF NOT EXISTS execution_artifacts (
  artifact_id TEXT PRIMARY KEY,
  execution_id TEXT NOT NULL REFERENCES executions(execution_id) ON DELETE CASCADE,
  task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
  artifact_path TEXT NOT NULL,
  artifact_name TEXT NOT NULL,
  size_bytes INTEGER,
  sha256 TEXT,
  created_at TEXT NOT NULL
);
```

### 3.5 Collaboration, Messaging & Handoffs
```sql
CREATE TABLE IF NOT EXISTS messages (
  message_id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  sender_agent_id TEXT NOT NULL,
  sender_agent_name TEXT,
  recipient_agent_id TEXT,
  recipient_agent_name TEXT,
  recipient_team TEXT,
  parent_message_id TEXT,
  task_id TEXT,
  parent_task_id TEXT,
  message_type TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'normal',
  content TEXT NOT NULL,
  created_at TEXT NOT NULL,
  delivered_at TEXT,
  acknowledged_at TEXT,
  acknowledged_by TEXT,
  status TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS message_artifact_refs (
  message_id TEXT NOT NULL REFERENCES messages(message_id) ON DELETE CASCADE,
  artifact_reference TEXT NOT NULL,
  PRIMARY KEY (message_id, artifact_reference)
);

CREATE TABLE IF NOT EXISTS handoffs (
  handoff_id TEXT PRIMARY KEY,
  current_task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
  parent_task_id TEXT,
  source_agent_id TEXT NOT NULL,
  source_agent_name TEXT,
  destination_agent_id TEXT NOT NULL,
  destination_agent_name TEXT,
  objective TEXT,
  completed_work TEXT NOT NULL,
  remaining_work TEXT NOT NULL,
  workspace_path TEXT,
  status TEXT NOT NULL,
  handoff_timestamp TEXT NOT NULL,
  accepted_at TEXT,
  rejected_at TEXT,
  rejection_reason TEXT,
  expected_deliverable TEXT
);

CREATE TABLE IF NOT EXISTS handoff_constraints (
  handoff_id TEXT NOT NULL REFERENCES handoffs(handoff_id) ON DELETE CASCADE,
  constraint_text TEXT NOT NULL,
  PRIMARY KEY (handoff_id, constraint_text)
);

CREATE TABLE IF NOT EXISTS handoff_artifact_paths (
  handoff_id TEXT NOT NULL REFERENCES handoffs(handoff_id) ON DELETE CASCADE,
  artifact_path TEXT NOT NULL,
  PRIMARY KEY (handoff_id, artifact_path)
);
```

### 3.6 Shared Knowledge & Peer Reviews
```sql
CREATE TABLE IF NOT EXISTS memories (
  memory_id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  owner_agent_id TEXT,
  owner_agent_name TEXT,
  department TEXT,
  projectName TEXT,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  content_reference TEXT,
  source_task_id TEXT,
  source_message_id TEXT,
  is_hypothesis INTEGER NOT NULL DEFAULT 0,
  confidence REAL,
  approval_status TEXT NOT NULL,
  approved_by TEXT,
  approved_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS memory_tags (
  memory_id TEXT NOT NULL REFERENCES memories(memory_id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  PRIMARY KEY (memory_id, tag)
);

CREATE TABLE IF NOT EXISTS reviews (
  review_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
  reviewer_agent_id TEXT NOT NULL,
  reviewer_agent_name TEXT,
  author_agent_id TEXT NOT NULL,
  author_agent_name TEXT,
  verdict TEXT NOT NULL,
  summary TEXT NOT NULL,
  follow_up_task_id TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS review_findings (
  finding_id TEXT PRIMARY KEY,
  review_id TEXT NOT NULL REFERENCES reviews(review_id) ON DELETE CASCADE,
  title TEXT,
  severity TEXT NOT NULL,
  description TEXT NOT NULL,
  location TEXT,
  recommendation TEXT,
  artifact_reference TEXT
);

CREATE TABLE IF NOT EXISTS review_artifact_refs (
  review_id TEXT NOT NULL REFERENCES reviews(review_id) ON DELETE CASCADE,
  artifact_reference TEXT NOT NULL,
  PRIMARY KEY (review_id, artifact_reference)
);
```

### 3.7 Historical Telemetry & Auditing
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
CREATE INDEX IF NOT EXISTS idx_telemetry_task ON telemetry_events(task_id);

CREATE TABLE IF NOT EXISTS audit_events (
  audit_id TEXT PRIMARY KEY,
  timestamp TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  details_json TEXT
);
```

---

## 4. TRANSACTION ENGINE & SAVEPOINT NESTING

SQLite natively disallows `BEGIN TRANSACTION` when a transaction is already active. To allow modular repository methods (e.g., `upsertTask` inserting dependencies and executions) to be called both independently and inside multi-step workflows (such as batch migration), `AppDatabase` implements dynamic transaction depth tracking and SQLite `SAVEPOINT` management:

```typescript
private transactionDepth = 0;

public transaction<T>(callback: () => T): T {
  const depth = this.transactionDepth++;
  const savepointName = `sp_${depth}`;

  if (depth === 0) {
    this.db.exec('BEGIN TRANSACTION;');
  } else {
    this.db.exec(`SAVEPOINT ${savepointName};`);
  }

  try {
    const result = callback();
    if (depth === 0) {
      this.db.exec('COMMIT;');
    } else {
      this.db.exec(`RELEASE SAVEPOINT ${savepointName};`);
    }
    return result;
  } catch (err) {
    try {
      if (depth === 0) {
        this.db.exec('ROLLBACK;');
      } else {
        this.db.exec(`ROLLBACK TO SAVEPOINT ${savepointName};`);
      }
    } catch { /* ignore */ }
    throw err;
  } finally {
    this.transactionDepth--;
  }
}
```

This ensures full ACID guarantees, prevents partial state corruption, and allows arbitrary nesting of transactions with proper rollbacks.
