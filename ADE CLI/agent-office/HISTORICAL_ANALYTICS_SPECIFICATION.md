# ADE HEADQUARTERS — HISTORICAL ANALYTICS SPECIFICATION
### Real-Time Aggregation Pipeline, Performance Scorecards & Analytical REST Contracts (Phase 5)

**Document Version**: 1.0.0  
**Target Platform**: Node.js / TypeScript / SQLite / Tailwind CSS  
**Project**: ADE Headquarters (`agent-office`)  
**Component**: `AnalyticsEngine` (`server/src/db/analyticsEngine.ts`)  
**Status**: Production Verified  

---

## 1. PURPOSE & DESIGN PRINCIPLES

The `AnalyticsEngine` transforms raw relational rows and telemetry events into actionable organizational intelligence. Designed to serve both automated orchestration decisions and human executive oversight, it adheres to four design principles:

1. **SQL-Native Aggregations**: Computes metrics directly inside the SQLite engine via indexed aggregation queries (`SUM`, `AVG`, `COUNT`, `GROUP BY`) rather than transferring raw datasets into Node.js memory.
2. **Deterministic Rate Calculations**: All completion rates, success percentages, and throughput ratios use safe division guards (handling $0/0 \rightarrow 0\%$) and integer rounding.
3. **Sub-10ms Response Latency**: Query pipelines execute against indexed foreign keys and timestamps, returning complete organizational snapshots in under 10ms.
4. **Zero-Poll Webview Integration**: The dashboard fetches analytics on demand and on tab transitions, updating visual gauges without impacting the 100ms pixel-art animation tick loop.

---

## 2. ANALYTICAL DIMENSIONS & QUERIES

### 2.1 Executive Summary (`getOverview()`)
Delivers high-level KPIs across all system entities:
- **Total Registered Agents**: `SELECT COUNT(*) FROM agents`
- **Total Tasks**: `SELECT COUNT(*) FROM tasks`
- **Completed vs. Failed Tasks**:
  ```sql
  SELECT 
    COUNT(*) as total_tasks,
    SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed_tasks,
    SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed_tasks
  FROM tasks;
  ```
- **Total Executions, Messages, Handoffs, Memories, Reviews**

### 2.2 Agent Performance Scorecards (`getAgentPerformance()`)
Evaluates each AI agent's efficiency, reliability, and collaboration contributions:
- **Task Completion Rate**:
  $$\text{Completion Rate} = \text{round}\left(\frac{\text{Completed Tasks}}{\text{Total Assigned Tasks}} \times 100\right)\%$$
- **Average Execution Duration**: Mean execution latency across all non-null completed executions.
- **Peer Review Ratios**: Reviews authored vs. quality reviews conducted.

### 2.3 Department Throughput (`getDepartmentPerformance()`)
Measures resource allocation and delivery across the 9 organizational departments:
```sql
SELECT 
  d.name as department,
  COUNT(t.task_id) as total_tasks,
  SUM(CASE WHEN t.status = 'completed' THEN 1 ELSE 0 END) as completed_tasks,
  SUM(CASE WHEN t.status = 'failed' THEN 1 ELSE 0 END) as failed_tasks,
  AVG(CASE WHEN t.duration_ms IS NOT NULL AND t.duration_ms > 0 THEN t.duration_ms ELSE NULL END) as avg_duration
FROM departments d
LEFT JOIN tasks t ON t.required_department = d.name
GROUP BY d.name;
```

### 2.4 Task Lifecycle & Bottleneck Analysis (`getTaskLifecycleMetrics()`)
Identifies queue congestion, priority distribution, and retry frequency:
- Status counts (`draft`, `queued`, `assigned`, `running`, `completed`, `failed`, `cancelled`, `waiting_approval`).
- Priority distribution (`low`, `normal`, `high`, `critical`).
- Retry count aggregate: `SUM(retry_count) FROM tasks`.

### 2.5 Execution & Process Distribution (`getExecutionMetrics()`)
Provides granular visibility into runtime environments:
- Runtime engine distribution (`antigravity`, `goose`, `claude`, etc.).
- Execution status breakdown (`running`, `completed`, `failed`, `timed_out`, `cancelled`).
- Process exit code distribution (e.g. `0` for clean exit, `1` for execution failure).
- Average worker process execution duration.

### 2.6 Multi-Agent Collaboration Metrics (`getCollaborationMetrics()`)
Quantifies swarm teamwork and quality governance:
- Message delivery & acknowledgment rates (`delivered`, `acknowledged`).
- Task handoff acceptance ratio:
  $$\text{Handoff Success Rate} = \frac{\text{Accepted Handoffs}}{\text{Total Handoffs}} \times 100\%$$
- Peer review verdicts breakdown (`approved`, `needs_revision`, `rejected`).

---

## 3. REST API CONTRACT SPECIFICATIONS

### 3.1 Executive Overview
- **Endpoint**: `GET /api/analytics/overview`
- **Response**:
```json
{
  "ok": true,
  "summary": {
    "totalAgents": 5,
    "totalTasks": 33,
    "completedTasks": 14,
    "failedTasks": 7,
    "totalExecutions": 23,
    "totalMessages": 26,
    "totalHandoffs": 6,
    "totalMemories": 2,
    "totalReviews": 4
  },
  "agentPerformance": [ ... ],
  "departmentPerformance": [ ... ],
  "collaboration": { ... },
  "taskMetrics": { ... },
  "executionMetrics": { ... }
}
```

### 3.2 Agent Performance Metrics
- **Endpoint**: `GET /api/analytics/agents`
- **Query Parameters**: `agentId` (optional, string)
- **Response**:
```json
{
  "ok": true,
  "agents": [
    {
      "agentName": "Apollo",
      "department": "Security",
      "role": "Security Auditor",
      "totalTasks": 3,
      "completedTasks": 3,
      "failedTasks": 0,
      "totalExecutions": 3,
      "successfulExecutions": 3,
      "failedExecutions": 0,
      "avgDurationMs": 39016,
      "completionRatePercent": 100,
      "reviewsAuthored": 0,
      "reviewsConducted": 0
    }
  ]
}
```

### 3.3 Department Metrics
- **Endpoint**: `GET /api/analytics/departments`
- **Response**:
```json
{
  "ok": true,
  "departments": [
    {
      "department": "Software Engineering",
      "totalTasks": 3,
      "completedTasks": 0,
      "failedTasks": 1,
      "avgDurationMs": 120092,
      "completionRatePercent": 0
    }
  ]
}
```

### 3.4 Collaboration Metrics
- **Endpoint**: `GET /api/analytics/collaboration`
- **Response**:
```json
{
  "ok": true,
  "collaboration": {
    "totalMessages": 26,
    "messagesDelivered": 26,
    "messagesAcknowledged": 2,
    "totalHandoffs": 6,
    "handoffsAccepted": 4,
    "handoffsRejected": 1,
    "totalReviews": 4,
    "reviewsApproved": 0,
    "reviewsNeedsRevision": 4,
    "reviewsRejected": 0
  }
}
```

### 3.5 Database Health & Operations Endpoints
- **`GET /api/database/health`**: Returns `{ ok: true, integrity: { ok: true, details: ["ok"] }, stats: { ... } }`.
- **`GET /api/database/stats`**: Returns storage file size, WAL buffer size, and row count by table.
- **`POST /api/database/backup`**: Creates an online hot backup and returns `{ ok: true, backupPath: "..." }`.
- **`POST /api/database/checkpoint`**: Executes `PRAGMA wal_checkpoint(TRUNCATE)` and returns `{ ok: true, message: "..." }`.
