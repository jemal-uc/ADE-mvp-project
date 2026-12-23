# PHASE 6B.1.1 — CAPABILITY EVIDENCE GOVERNANCE & INTEGRITY AUDIT
## Comprehensive Security, Trust Boundary, and Data Governance Report

- **Project:** ADE Headquarters — Multi-Agent AI Orchestration Platform
- **Audit Target:** Agent Capability & Skill Registry (Phase 6B.1 Implementation)
- **Authoritative Baseline Report:** `PHASE_6B_1_CAPABILITY_SKILL_REGISTRY_IMPLEMENTATION_REPORT.md`
- **Architecture Specification:** `PHASE_6B_0_ARCHITECTURE_REVIEW_AND_REFINED_BLUEPRINT.md` (ADR-001 through ADR-005)
- **Live Database Inspected:** `C:\Users\berto\.agent-office\ade-headquarters.db` (Schema v5, Read-Only Audit)
- **Audit Date:** November 24, 2026
- **Audit Verdict:** **PARTIAL (Conditional Pass with Mandatory Security Hardening Prior to Phase 6B.2)**

---

## 1. Executive Summary

A comprehensive architectural, security, and data governance audit of the newly implemented **Agent Capability & Skill Registry (Phase 6B.1)** was conducted. The investigation evaluated whether capability declarations, execution evidence, peer-review evidence, proficiency calculations, and historical records are trustworthy, tamper-evident, and resistant to manipulation by client processes or autonomous agents.

### Key Audit Findings:
1. **Pristine Live Database Baseline:** The production database remains in an uncompromised, valid state (Schema v5, integrity check `ok`, 0 foreign-key violations, 4 canonical agents, 44 tasks, 38 executions, 10 approvals, 20 declared capabilities, 0 evidence records).
2. **Deterministic Scheduler Hard-Gating Verified:** Capability matching in `TaskManager.ts` and `TaskDispatcher.ts` functions as an effective boolean gatekeeper without altering baseline task routing or introducing uncalibrated scoring weights.
3. **Critical Trust Boundary Vulnerability in Evidence Ingestion:** The endpoint `POST /api/capabilities/evidence` accepts unauthenticated client payloads with null task/execution IDs, cross-agent execution references, and unsubstantiated peer-review claims without cross-validating records against the `tasks`, `executions`, or `reviews` tables.
4. **Historical Evidence Loss on Capability Deletion:** The schema constraint `skill_execution_history(capability_id) REFERENCES agent_capabilities(capability_id) ON DELETE CASCADE` permanently purges all historical execution evidence when a capability is deleted via `DELETE /api/capabilities/:capabilityId`.
5. **Proficiency Elevation via Direct PATCH:** The endpoint `PATCH /api/capabilities/:capabilityId` accepts `verificationState: 'verified'` directly in the request payload, bypassing empirical evidence accumulation.
6. **Replay Vulnerability:** `skill_execution_history` lacks a unique constraint across `(agent_id, capability_id, task_id, execution_id)`, permitting identical execution evidence to be replayed repeatedly to inflate evidence counts and proficiency tiers.

---

## 2. Actual Implementation Architecture

```mermaid
flowchart TD
    subgraph INGESTION["Current Ingestion Paths"]
        A1["Internal Task Dispatcher<br>(taskDispatcher.ts lines 465, 715)"] -->|Trusted Ingestion| REPO["CapabilityRepository.ts"]
        A2["REST Endpoint<br>POST /api/capabilities/evidence"] -->|Untrusted Client Payload| REPO
        A3["REST Endpoint<br>PATCH /api/capabilities/:id"] -->|Direct State Mutation| REPO
    end

    subgraph REPO_LOGIC["Repository Operations"]
        REPO --> DB_TRANS["AppDatabase.transaction()"]
        DB_TRANS --> INSERT_HIST["INSERT INTO skill_execution_history<br>(history_id = skh-...)"]
        DB_TRANS --> RECALC["recalculateProficiency()"]
        RECALC --> UPDATE_CAP["UPDATE agent_capabilities<br>(evidence_count, proficiency, state)"]
    end

    subgraph PERSISTENCE["SQLite Schema v5 Storage"]
        INSERT_HIST --> T_HIST[("skill_execution_history<br>ON DELETE CASCADE")]
        UPDATE_CAP --> T_CAP[("agent_capabilities")]
        T_CAP -.->|Cascade Delete Purges History| T_HIST
    end
```

### Inspected Code Units:
- `server/src/capabilityRepository.ts` (`recordExecutionEvidence`, `deleteCapability`, `recalculateProficiency`, `updateCapability`).
- `standalone/server.ts` (Lines 1200–1335: Capability REST routes).
- `server/src/db/schema.ts` (`SCHEMA_V5_SQL`, `SEED_CAPABILITIES_SQL`).
- `server/src/taskDispatcher.ts` (Automatic evidence logging on task completion).
- `server/src/taskManager.ts` (`findEligibleAgents` deterministic matching).

---

## 3. Evidence Trust-Boundary Analysis

An in-depth analysis of the 10 specific investigation areas for `POST /api/capabilities/evidence` was performed:

| Investigation Area | Audit Finding | Status | Technical Root Cause |
|---|---|---|---|
| **1. Who can submit evidence?** | Any network client reaching port 4627 can issue `POST /api/capabilities/evidence`. Built-in auth is disabled by default (`AUTH_ENABLED = false`). | **UNPROTECTED** | `standalone/server.ts` does not gate capability mutations behind operator session verification. |
| **2. Authentication & Authorization** | No operator role, token, or administrative authorization is required on `/api/capabilities/evidence`. | **UNENFORCED** | Open loopback REST architecture lacks role-based access control (RBAC). |
| **3. Agent Self-Submission** | An agent process executing in an Antigravity or secondary runner sandbox with loopback access can submit evidence directly. | **VULNERABLE** | No check verifying whether caller identity is a human operator or the server dispatcher. |
| **4. Arbitrary Agent & Capability Submission** | Payload accepts any `agentId` and `capabilityKeyOrId` that exists in the database. | **UNRESTRICTED** | Accepts arbitrary client-supplied IDs without session binding. |
| **5. Claiming `outcome = success` without Execution** | A client can pass `taskId: null` or omit `taskId` entirely. SQLite foreign keys allow NULL values. | **VULNERABLE** | `skill_execution_history` allows nullable `task_id` and `execution_id`. Repository does not enforce mandatory execution linkage. |
| **6. Claiming `reviewResult = approved` without Review** | Client can submit `reviewResult: 'approved'` without any matching row in the `reviews` table. | **VULNERABLE** | `CapabilityRepository.recordExecutionEvidence` does not query the SQLite `reviews` table to verify verdict authenticity. |
| **7. Ownership Validation Against SQLite** | Only foreign-key presence is checked by SQLite. Cross-table relational consistency is completely unvalidated. | **VULNERABLE** | Does not check `execution.agent_id === params.agentId` or `task.status === 'completed'`. |
| **8. Cross-Agent Execution References** | An agent (e.g. Athena) can submit an evidence record referencing an execution performed by another agent (e.g. Apollo). | **VULNERABLE** | Missing relational query: `SELECT 1 FROM executions WHERE execution_id = ? AND agent_id = ?`. |
| **9. Duplicate Evidence & Replay Inflation** | Submitting the exact same `(agent_id, capability_id, task_id, execution_id)` multiple times records multiple rows and inflates proficiency tiers. | **VULNERABLE** | `skill_execution_history` uses random `history_id` PK and lacks a unique constraint on execution tuples. |
| **10. Transaction Safety of Concurrent Submissions** | Concurrent submissions are serialized safely by `db.transaction()` and SQLite WAL mode with 5000ms busy timeout. | **PASS** | `AppDatabase.transaction()` provides ACID transaction semantics. |

---

## 4. Capability Deletion & Historical Preservation Analysis

Inspection of `DELETE /api/capabilities/:capabilityId` and the Schema v5 DDL revealed a critical data governance flaw:

```sql
CREATE TABLE IF NOT EXISTS skill_execution_history (
  history_id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES agents(agent_id) ON UPDATE CASCADE ON DELETE CASCADE,
  capability_id TEXT NOT NULL REFERENCES agent_capabilities(capability_id) ON UPDATE CASCADE ON DELETE CASCADE,
  task_id TEXT REFERENCES tasks(task_id) ON DELETE SET NULL,
  execution_id TEXT REFERENCES executions(execution_id) ON DELETE SET NULL, ...
);
```

### Findings:
1. **Permanent Evidence Purge:** Deleting an agent capability (`DELETE FROM agent_capabilities WHERE capability_id = ?`) activates SQLite's `ON DELETE CASCADE`, silently and permanently deleting every row in `skill_execution_history` referencing that capability.
2. **Destruction of Provenance:** If an operator deletes a capability (or an unauthorized client calls `DELETE /api/capabilities/:id`), the historical proof of tasks performed, peer-review outcomes, and timestamps are purged from the database.
3. **Absence of Lifecycle Management:** The `agent_capabilities` table lacks an `is_archived`, `status`, or `lifecycle_state` column. There is currently no way to deactivate or hide a capability without physically deleting it.

---

## 5. Proficiency Calculation Audit

Inspection of `recalculateProficiency(capabilityId)` in `server/src/capabilityRepository.ts` lines 315–370:

### Detailed Answers to Audit Questions:
1. **Failed, Cancelled, and Partial Executions:**
   - Failed executions (`outcome === 'failure'`) are filtered into `failedExecutions`. For the `expert` tier, `failedExecutions.length === 0` is strictly required. However, for `beginner`, `intermediate`, and `advanced` tiers, failed executions are **not** penalized in the ratio; an agent with 10 successes and 50 failures can still reach `advanced` if it has 2 approved reviews.
   - Partial executions (`outcome === 'partial'`) and cancelled tasks are excluded from `successfulExecutions`, which is correct.
2. **Duplicate Evidence Impact:**
   - Because duplicates are not filtered, replaying a single task 10 times causes `evidenceCount` to equal 10, falsely elevating an agent to `intermediate` or `advanced`.
3. **Rejected Review Impact:**
   - If `rejectedReviews.length > approvedReviews.length && rejectedReviews.length > 0`, `verificationState` correctly transitions to `'disputed'`. This behavior was verified and passed in adversarial testing.
4. **Self-Review Rejection:**
   - The engine does not inspect the `reviews` table. If an agent reviews its own task in the review system (`reviewer_agent_id === author_agent_id`), the capability registry accepts `reviewResult: 'approved'` without verifying reviewer independence.
5. **Historical Retention upon Deletion:**
   - As proven in Section 4, deleted capabilities lose all historical evidence due to database cascade constraints.
6. **Determinism of Recalculation:**
   - The calculation logic is purely deterministic based on the rows returned by `getCapabilityHistory`.
7. **Sample Size Representation:**
   - Sample size is explicitly recorded via `evidence_count` and exposed in both API responses and the webview UI. Initial profiles correctly display `0 evidence` and `unrated`.
8. **Declared vs. Empirical Separation:**
   - `declared_proficiency` and `evidence_based_proficiency` are maintained as distinct columns in SQLite, preventing self-reported claims from overwriting empirical observations.
   - **However**, `updateCapability` allows a client to mutate `verificationState` directly via `PATCH`, creating an elevation bypass.

---

## 6. Capability Ownership & Authorization Analysis

1. **Canonical Agent Association:** Capabilities are strictly tied to canonical agent IDs (`Atlas Supreme`, `Athena`, `Apollo`, `Goose`). Ephemeral PID identities cannot be assigned capabilities due to foreign-key constraints on `agents(agent_id)`.
2. **Agent ID Immutability:** In `CapabilityRepository.updateCapability`, `agent_id` is excluded from the `UPDATE` statement. An attacker cannot reassign an existing capability to another agent.
3. **Operator Authorization:** In the standalone server (`standalone/server.ts`), routes `POST /api/agents/:agentId/capabilities`, `PATCH /api/capabilities/:capabilityId`, `DELETE /api/capabilities/:capabilityId`, and `POST /api/capabilities/evidence` are currently exposed without session authentication checks.
4. **Direct Elevation Vulnerability:** `PATCH /api/capabilities/:capabilityId` accepts `verificationState` directly from the request body. A client can submit `{"verificationState": "verified"}` and immediately elevate an unverified capability to verified status without executing a single task.

---

## 7. Historical Evidence Provenance & Auditability

Inspection of `skill_execution_history`:
- **Current Columns:** `history_id`, `agent_id`, `capability_id`, `task_id`, `execution_id`, `outcome`, `review_result`, `evidence_source`, `observed_at`.
- **Traceability Gaps Identified:**
  1. Missing `review_id`: When `evidence_source === 'peer_review'`, there is no foreign key or column referencing `reviews(review_id)`. The specific review record cannot be independently joined without inferring it through `task_id`.
  2. Missing `reviewer_agent_id`: The reviewer cannot be identified directly from `skill_execution_history`.
  3. Missing `created_by` / `session_id`: Evidence submitted via REST API cannot be distinguished from evidence recorded internally by `TaskDispatcher.ts`.

---

## 8. Adversarial Test Matrix

The 15 mandatory adversarial scenarios were executed against an isolated, temporary database fixture. **Zero modifications were made to the live production database.**

| Scenario | Scenario Name | Audit Verdict | Observed Behavior & Security Risk | Source Code Reference |
|:---:|---|:---:|---|---|
| **1** | Fake successful execution evidence | **FAIL** | Foreign key allows `NULL` `task_id` and `execution_id`. Evidence is accepted with zero task backing. | `CapabilityRepository.ts` lines 276–277 |
| **2** | Nonexistent execution ID | **PASS** | SQLite foreign key constraint rejected nonexistent `execution_id` with `FOREIGN KEY constraint failed`. | `schema.ts`: `skill_execution_history(execution_id) REFERENCES executions` |
| **3** | Execution belonging to another agent | **FAIL** | Athena successfully recorded evidence referencing an Apollo execution without an ownership check. | `CapabilityRepository.ts` (lacks `execution.agent_id` verification) |
| **4** | Task/execution mismatch | **FAIL** | Accepted mismatched pair (`task-A` with `exec-B` where `exec-B` belonged to `task-B`). | `CapabilityRepository.ts` (does not verify `execution.task_id === taskId`) |
| **5** | Fake approved peer-review result | **FAIL** | Client claimed `reviewResult: 'approved'` without any matching record in SQLite `reviews` table. | `CapabilityRepository.ts` (does not query `reviews` table) |
| **6** | Self-review submission | **FAIL** | Accepted peer-review evidence where reviewer is the author (Apollo reviewing Apollo). | `schema.ts` (no constraint on author != reviewer) & `CapabilityRepository.ts` |
| **7** | Duplicate evidence submission | **FAIL** | Submitting the same execution 5 times inflated evidence count from 0 to 5, boosting proficiency to `intermediate`. | `schema.ts`: lacks `UNIQUE (agent_id, capability_id, task_id, execution_id)` |
| **8** | Repeated operator attestation | **FAIL** | Operator attestations without task ID can be replayed repeatedly to inflate evidence counts. | `CapabilityRepository.ts`: `recalculateProficiency` treats attestations as raw count |
| **9** | Unauthorized capability deletion | **FAIL** | `DELETE /api/capabilities/:id` endpoint does not enforce operator authentication or role checks. | `standalone/server.ts` line 1320 |
| **10** | Deletion of capability with evidence | **FAIL** | Deleting capability silently purged historical evidence records via `ON DELETE CASCADE`. | `schema.ts`: `skill_execution_history REFERENCES agent_capabilities ON DELETE CASCADE` |
| **11** | Concurrent evidence submissions | **PASS** | SQLite serialized transactions successfully without lock contention or deadlocks. | `database.ts`: `AppDatabase.transaction()` |
| **12** | Recalculation after rejected reviews | **PASS** | Rejected reviews correctly triggered `verification_state = 'disputed'` (rejected > approved). | `CapabilityRepository.ts` lines 336–337 |
| **13** | Capability archival while evidence exists | **FAIL** | Schema v5 has no `lifecycle_state` or `status` column; no soft-delete or archival mechanism exists. | `schema.ts` (`agent_capabilities` DDL) |
| **14** | Modification of canonical agentId | **PASS** | `updateCapability` does not accept `agent_id` updates; agent identity remains immutable. | `CapabilityRepository.ts` line 217 |
| **15** | Direct elevation via PATCH payload | **FAIL** | `PATCH /api/capabilities/:id` accepts `verificationState: 'verified'`, bypassing evidence accumulation entirely. | `CapabilityRepository.ts` line 208 & `server.ts` line 1309 |

### Test Summary:
- **PASS:** 5 scenarios (33.3%)
- **FAIL:** 10 scenarios (66.7%)
- **NOT TESTED:** 0 scenarios

---

## 9. Live Database Integrity Results

A read-only inspection of the live SQLite database (`C:\Users\berto\.agent-office\ade-headquarters.db`) was performed at 2026-11-24T14:57:33Z:

```
Schema Version: 5
Database Integrity: ok
Foreign Key Violations: 0
Canonical Agents: 4 (Atlas Supreme, Athena, Apollo, Goose)
Tasks Preserved: 44
Executions Preserved: 38
Approvals Preserved: 10
Capabilities: 20 (All in declared state, unrated empirical proficiency)
Skill Execution History: 0 records
```

*Verdict: The production database is pristine, fully relational, and has suffered zero data contamination or corruption.*

---

## 10. Confirmed Vulnerabilities vs. Theoretical Risks

```mermaid
graph TD
    subgraph CONFIRMED["Confirmed Vulnerabilities (Empirically Proven)"]
        V1["VULN-001: Direct State Elevation via PATCH<br>(Bypasses evidence accumulation)"]
        V2["VULN-002: Evidence Cascading Deletion<br>(ON DELETE CASCADE purges historical audit records)"]
        V3["VULN-003: Replay & Duplicate Inflation<br>(No deduplication on task/execution evidence)"]
        V4["VULN-004: Cross-Agent & Mismatched Execution Ingestion<br>(Lacks execution ownership validation)"]
        V5["VULN-005: Unverified Peer-Review Ingestion<br>(No validation against reviews table)"]
        V6["VULN-006: Self-Review Acceptance<br>(No author != reviewer enforcement)"]
        V7["VULN-007: Unauthenticated REST Mutation Endpoints<br>(Open port 4627 capability mutation)"]
    end

    subgraph THEORETICAL["Theoretical Risks (Not Exploitable in Current System)"]
        T1["T-001: Concurrent Transaction Deadlock<br>(Disproven by Scenario 11; SQLite WAL handles concurrency safely)"]
        T2["T-002: Agent ID Spoofing in Capabilities<br>(Disproven by Scenario 14; agent_id is immutable)"]
        T3["T-003: Corrupted Foreign Key Ingestion<br>(Disproven by Scenario 2; SQLite rejects invalid foreign keys)"]
    end
```

---

## 11. Recommended Remediation & Architecture Action Plan

To establish a hardened, enterprise-grade Capability Evidence Trust Model before advancing to Phase 6B.2 (Deterministic Mission DAG), the following remediations must be implemented:

### Remediation 1: Trusted Server-Side Ingestion Architecture
- **Deprecate or Restrict `POST /api/capabilities/evidence`:** Evidence for `task_execution` and `peer_review` must **only** be generated internally by the server:
  - `task_execution` evidence must originate exclusively from `TaskDispatcher.executeWorker()` upon genuine task completion.
  - `peer_review` evidence must originate exclusively from `ReviewRepository.createReview()` or `CollaborationManager.submitReview()` upon genuine review verdict recording.
- **Operator Attestation Separation:** If an operator submits manual attestation, it must require administrative authentication, be labeled as `operator_attestation`, and be capped to a maximum of 1 demonstration count without peer-review endorsement.

### Remediation 2: Relational Consistency & Ownership Validation
In `CapabilityRepository.recordExecutionEvidence`:
```ts
// 1. Mandatory Execution & Task Validation
if (params.evidenceSource === 'task_execution') {
  if (!params.taskId || !params.executionId) {
    throw new Error('Task execution evidence requires valid taskId and executionId');
  }
  const exec = this.raw.prepare('SELECT agent_id, task_id, status FROM executions WHERE execution_id = ?').get(params.executionId);
  if (!exec || exec.agent_id !== params.agentId || exec.task_id !== params.taskId || exec.status !== 'completed') {
    throw new Error('Execution does not match task, agent, or completed status');
  }
}

// 2. Mandatory Peer-Review Validation
if (params.evidenceSource === 'peer_review') {
  const rev = this.raw.prepare('SELECT reviewer_agent_id, author_agent_id, verdict FROM reviews WHERE task_id = ?').get(params.taskId);
  if (!rev || rev.author_agent_id !== params.agentId || rev.verdict !== params.reviewResult) {
    throw new Error('No matching peer-review record found in reviews table');
  }
  if (rev.reviewer_agent_id === rev.author_agent_id) {
    throw new Error('Self-reviews cannot be ingested as capability evidence');
  }
}
```

### Remediation 3: Replay Prevention & Deduplication
- Add a unique constraint to SQLite Schema:
  `UNIQUE (capability_id, task_id, execution_id, evidence_source)`
- In `recordExecutionEvidence`, check if an evidence record for `(capability_id, task_id, execution_id)` already exists before inserting.

### Remediation 4: Immutable History & Capability Lifecycle (Archive vs. Delete)
- **Change FK Constraint:** Change `skill_execution_history(capability_id) REFERENCES agent_capabilities(capability_id) ON DELETE RESTRICT` (prevent physical deletion if evidence exists).
- **Add Lifecycle Column to `agent_capabilities`:**
  `lifecycle_state TEXT NOT NULL DEFAULT 'active'` (`'active' | 'archived' | 'deprecated'`).
- Replace `DELETE /api/capabilities/:id` with a soft-archive operation:
  `UPDATE agent_capabilities SET lifecycle_state = 'archived' WHERE capability_id = ?`.
  Archived capabilities are hidden from scheduling candidates but retain full historical evidence and auditability.

### Remediation 5: Prevent Direct Verification State Elevation
In `CapabilityRepository.updateCapability`:
- Remove `verificationState` and `evidenceBasedProficiency` from `UpdateCapabilityDto`.
- These fields must be strictly read-only and updated **exclusively** by `recalculateProficiency()` based on verified evidence records.

---

## 12. Regression Test Recommendations

Prior to Phase 6B.2 implementation, add the following automated regression tests to `server/__tests__/capabilityGovernance.test.ts`:
1. `test_reject_omitted_task_id_for_execution_evidence`: Confirms execution evidence requires valid task/execution IDs.
2. `test_reject_cross_agent_execution_claim`: Confirms agent A cannot claim agent B's execution.
3. `test_reject_unverified_peer_review`: Confirms `reviewResult: 'approved'` is rejected if no matching row exists in `reviews`.
4. `test_reject_self_review`: Confirms reviews where author === reviewer cannot elevate verification state.
5. `test_idempotent_evidence_deduplication`: Confirms replaying the same task execution does not inflate evidence count.
6. `test_block_deletion_when_evidence_exists`: Confirms `ON DELETE RESTRICT` protects historical evidence from deletion.
7. `test_reject_direct_patch_elevation`: Confirms `PATCH /api/capabilities/:id` rejects or ignores attempts to set `verificationState = 'verified'`.

---

## 13. Final Audit Verdict

| Component | Assessment | Verdict |
|---|---|---|
| **Production Database State** | Schema v5 active, 100% historical data preserved, 0 integrity defects | **PASS** |
| **Scheduler Gating Integration** | Deterministic hard gate; zero scoring weight drift | **PASS** |
| **Evidence Concurrency & ACID** | Transactions serialized safely via SQLite WAL mode | **PASS** |
| **Evidence Trust Boundary** | Lacks cross-table relational validation on REST endpoint | **FAIL** |
| **Proficiency Integrity** | Direct state elevation permitted; duplicate evidence inflates score | **FAIL** |
| **Historical Evidence Preservation** | Physical capability deletion cascades and purges historical records | **FAIL** |

### **OVERALL AUDIT VERDICT: PARTIAL**

> [!IMPORTANT]
> **Summary & Next Steps:**
> The Agent Capability & Skill Registry successfully establishes canonical profiles, database structures, and deterministic scheduler gating. However, the evidence ingestion trust boundary and historical preservation model currently contain confirmed governance vulnerabilities (VULN-001 through VULN-007).
> 
> **Recommendation:**
> Implement the 5 security remediations outlined in Section 11 in a focused hardening subphase (**Phase 6B.1.2 — Capability Governance & Integrity Hardening**) before deploying the Phase 6B.2 Deterministic Mission DAG & Orchestration Engine.
