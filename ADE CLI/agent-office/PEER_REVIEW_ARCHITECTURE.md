# ADE Headquarters: Peer Review & Quality Assurance Architecture

**Phase**: 4  
**Status**: Implemented & Verified  
**Audience**: Quality Assurance Engineers, Security Auditors, Multi-Agent Systems Architects  
**Last Updated**: 2026-11-24  

---

## 1. Executive Summary

Autonomous software development without independent verification leads to unchecked hallucinations, broken code, and security vulnerabilities. The ADE Headquarters **Peer Review & Quality Assurance System** implements strict multi-agent code review, formal findings tracking, and automated revision workflows.

Key governance rules:
1. **Self-Approval Prohibited**: An agent cannot review or approve their own task (`reviewerAgentId !== authorAgentId`).
2. **Critical Flaw Invariant**: Any review containing findings with `severity: 'critical'` cannot receive an `approved` verdict.
3. **Automated Revision Workflows**: When a review yields `needs_revision`, the system automatically spawns a linked revision subtask assigned back to the author.
4. **Transparent Audit Trail**: Reviews, findings, verdicts, and revision links are persisted to `reviews.json` and charted on the Collaboration Graph.

---

## 2. Review Contract & Data Model

Defined in `shared/collaboration.ts`:

```typescript
export type ReviewVerdict = 'approved' | 'rejected' | 'needs_revision';
export type FindingSeverity = 'critical' | 'high' | 'medium' | 'low';

export interface ReviewFinding {
  severity: FindingSeverity;
  description: string;
  artifactReference?: string;
}

export interface AgentReview {
  schemaVersion: number;
  reviewId: string;
  taskId: string;
  reviewerAgentId: string;
  reviewerAgentName?: string;
  authorAgentId: string;
  authorAgentName?: string;
  verdict: ReviewVerdict;
  findings: ReviewFinding[];
  summary: string;
  createdAt: string;
  followUpTaskId?: string;
}
```

---

## 3. Review Workflow & State Transitions

```
[ Author: Goose completes code task ]
                   |
                   | 1. Dispatches Peer Review Task to Apollo (Auditor)
                   v
[ Reviewer: Apollo inspects code artifacts ]
                   |
                   +-------------------+-------------------+
                   |                   |                   |
            2a. Approved        2b. Rejected       2c. Needs Revision
                   |                   |                   |
                   v                   v                   v
        [ Task marked Final ]   [ Task Failed ]  [ Spawns Follow-up Subtask ]
                                                 - Title: "Address Findings..."
                                                 - Assigned to: Goose
                                                 - Parent Task: Original Task
```

### 3.1 Revision Loop Handling
When Apollo marks a review as `needs_revision`:
1. `CollaborationManager` invokes `taskManager.createSubtask(originalTaskId, ...)`.
2. The subtask incorporates the reviewer's summary and finding descriptions.
3. `review.followUpTaskId` records the child task ID.
4. An automated `review_result` message is delivered across the message bus to the author.

---

## 4. Governance & Integrity Rules

| Rule | Enforcement Location | Consequence of Violation |
|---|---|---|
| **No Self-Approval** | `CollaborationManager.createReview()` | Rejects request with error: `Governance Violation: Reviewer cannot be the same as the author (self-approval prohibited)` |
| **Critical Findings Gate** | `CollaborationManager.createReview()` | Rejects `approved` verdict if any finding has `severity === 'critical'` |
| **Artifact Provenance** | Review Findings | Findings must cite specific file artifacts or line references |

---

## 5. Persistence & REST API

* **Storage**: `%USERPROFILE%\.agent-office\reviews.json` (Atomic replace persistence)
* **Endpoints**:
  * `GET /api/collaboration/reviews`: List reviews filtered by `taskId`, `reviewerAgentId`, `authorAgentId`, or `verdict`.
  * `POST /api/collaboration/reviews`: Submit an independent peer review.
