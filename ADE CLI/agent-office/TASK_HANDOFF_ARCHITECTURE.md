# ADE Headquarters: Task Handoff System Architecture

**Phase**: 4  
**Status**: Implemented & Verified  
**Audience**: Principal Architects, Workflow Engineers, Multi-Agent Runtime Specialists  
**Last Updated**: 2026-11-24  

---

## 1. Executive Summary

In multi-agent engineering missions, tasks frequently transition across specialized domains—for example, from architectural planning (Atlas Supreme) to core code implementation (Goose), followed by security and quality auditing (Apollo).

The ADE Headquarters **Task Handoff System** provides a formal, traceable mechanism to transfer task ownership, execution context, constraints, and work-in-progress artifacts between agents while preventing context loss, circular deadlocks, and orphan tasks.

---

## 2. Handoff Contract & Data Model

The task handoff contract is formally defined in `shared/collaboration.ts`:

```typescript
export type TaskHandoffStatus = 'pending' | 'accepted' | 'rejected' | 'completed';

export interface TaskHandoff {
  schemaVersion: number;
  handoffId: string;
  parentTaskId?: string;
  currentTaskId: string;
  sourceAgentId: string;
  sourceAgentName?: string;
  destinationAgentId: string;
  destinationAgentName?: string;
  objective: string;
  completedWork: string;
  remainingWork: string;
  workspacePath: string;
  relevantArtifactPaths: string[];
  importantConstraints: string[];
  outstandingDecisions: string[];
  expectedDeliverable: string;
  handoffTimestamp: string;
  status: TaskHandoffStatus;
  rejectionReason?: string;
  acceptedAt?: string;
  completedAt?: string;
  resultingTaskId?: string;
}
```

---

## 3. The Task Handoff Lifecycle

```
[ Source Agent: Atlas ]
         |
         | 1. Creates Handoff (Objective, Completed Work, Remaining Work, Artifacts)
         v
+-----------------------------------------------------------+
| TaskHandoff: status = 'pending'                           |
| Auto-posts 'task_handoff' message to Central Bus          |
+-----------------------------------------------------------+
         |
         +--------------------------------+
         |                                |
         | 2a. Accepted                   | 2b. Rejected (with reason)
         v                                v
+----------------------------------+  +-----------------------------------+
| status = 'accepted'              |  | status = 'rejected'               |
| TaskManager updates assignment:  |  | TaskManager keeps original owner  |
| assignedAgentName = Destination  |  | Auto-posts 'task_rejection' msg   |
| Auto-posts 'handoff_acceptance'  |  +-----------------------------------+
+----------------------------------+
```

### 3.1 Initiation
When an agent completes a portion of work requiring a peer's specialization:
1. The source agent invokes `createHandoff()`.
2. The orchestrator records completed work, remaining work, constraints, and artifact paths.
3. An automated `task_handoff` message is delivered across the message bus to the recipient.
4. The handoff is persisted to `~/.agent-office/handoffs.json`.

### 3.2 Acceptance
1. The destination agent reviews the handoff context and calls `acceptHandoff()`.
2. The task's assignment in `TaskManager` is updated to the destination agent, with `assignmentReason` documenting the handoff source.
3. A `handoff_acceptance` message is emitted back to the source agent.

### 3.3 Rejection
1. If the destination agent is overloaded or the deliverable does not match their capabilities, the handoff can be rejected via `rejectHandoff(handoffId, reason)`.
2. Task ownership remains with the source agent, who receives a structured `task_rejection` notification.

---

## 4. Circular Handoff & Loop Prevention

To prevent infinite ping-pong handoffs between agents (e.g. Agent A -> Agent B -> Agent A):
1. **Chain History Inspection**: When a handoff is initiated, `CollaborationManager` traverses all previous handoffs for `currentTaskId`.
2. **Prior Agent Check**: If `destinationAgentId` has already acted as a source agent in the handoff chain, the handoff is rejected with a circular handoff error.
3. **Depth Cap**: Handoffs are capped at a maximum of 6 transfers per task chain.

---

## 5. Persistence & REST API

* **Storage**: `%USERPROFILE%\.agent-office\handoffs.json` (Atomic replace persistence)
* **Endpoints**:
  * `GET /api/collaboration/handoffs`: List handoffs filtered by task, agent, or status.
  * `POST /api/collaboration/handoffs`: Create a handoff.
  * `POST /api/collaboration/handoffs/:id/accept`: Accept handoff.
  * `POST /api/collaboration/handoffs/:id/reject`: Reject handoff with reason.
