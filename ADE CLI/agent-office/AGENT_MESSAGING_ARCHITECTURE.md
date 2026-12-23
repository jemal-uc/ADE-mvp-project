# ADE Headquarters: Central Agent Message Bus Architecture

**Phase**: 4  
**Status**: Implemented & Verified  
**Audience**: Principal Architects, Multi-Agent Systems Engineers, DevSecOps  
**Last Updated**: 2026-11-24  

---

## 1. Executive Summary

The Central Agent Message Bus provides a structured, asynchronous, and auditable communication backbone for heterogeneous AI agents within ADE Headquarters. All communication is routed through the central orchestration layer (`CollaborationManager`), decoupling message exchange from the internal execution processes of specific runtimes.

The message bus guarantees:
1. **Zero Secret Leakage**: Automatic pattern-based redaction of API keys, bearer tokens, passwords, and private keys prior to message persistence and delivery.
2. **Deterministic Delivery & Acknowledgment**: Tracks discrete message lifecycles (`pending` -> `delivered` -> `acknowledged`).
3. **Structured Semantics**: High-level semantic message types (`task_offer`, `clarification_request`, `progress_update`, `task_handoff`, `review_request`, `review_result`, `memory_reference`, `general_message`).
4. **Broadcasting & Direct Addressing**: Supports both targeted agent-to-agent messaging and department-wide team broadcasts.
5. **Real-Time Reactive Streaming**: Broadcasts messages immediately over Server-Sent Events (SSE) to the Agent Office virtual headquarters.

---

## 2. Message Bus Contract & Data Model

The shared message contract is defined in `shared/collaboration.ts`:

```typescript
export type AgentMessageType =
  | 'task_offer'
  | 'task_acceptance'
  | 'task_rejection'
  | 'progress_update'
  | 'clarification_request'
  | 'task_handoff'
  | 'handoff_acceptance'
  | 'review_request'
  | 'review_result'
  | 'memory_reference'
  | 'general_message';

export type AgentMessageStatus = 'pending' | 'delivered' | 'acknowledged' | 'failed';

export interface AgentMessage {
  schemaVersion: number;
  messageId: string;
  conversationId: string;
  senderAgentId: string;
  senderAgentName?: string;
  recipientAgentId?: string; // Optional if broadcasting to a team
  recipientAgentName?: string;
  recipientTeam?: string;    // Department/team name for broadcasts
  taskId?: string;
  parentTaskId?: string;
  correlationId?: string;
  messageType: AgentMessageType;
  content: string;
  artifactReferences?: string[];
  createdAt: string;
  deliveredAt?: string;
  acknowledgedAt?: string;
  status: AgentMessageStatus;
}
```

---

## 3. Communication Patterns

```
                                  +------------------------------------+
                                  |    Central Agent Message Bus       |
                                  |    (CollaborationManager)          |
                                  +------------------------------------+
                                       ^                          |
                   1. Post Message     |                          | 3. SSE Stream / Polling
                                       |                          v
         +-----------------------------+------+        +-----------------------+
         |                                    |        |                       |
+-------------------+                    +-------------------+           +---------------+
|   Atlas Supreme   |                    |       Athena      |           | Agent Office  |
| (Chief Architect) |                    | (Research Analyst)|           |   Dashboard   |
+-------------------+                    +-------------------+           +---------------+
         |                                    ^
         | 2. Clarification / Task Handoff    |
         +------------------------------------+
```

### 3.1 Point-to-Point Agent Communication
Agents exchange structured messages with a designated recipient (`recipientAgentId`). Used for task delegation, clarification requests, and peer review results.

### 3.2 Department & Team Broadcasts
When `recipientTeam` is set (e.g. `Software Engineering`, `Research & Analysis`, `Security`), the message is broadcast to all active agents registered under that department in `IdentityRegistry`.

### 3.3 Task Correlation & Conversation Threading
Messages link explicitly to `taskId` and `parentTaskId`. Multiple messages sharing a `conversationId` form traceable conversational threads.

---

## 4. Automated Secret Redaction

To maintain compliance and avoid credential exposure, all message content passes through `redactSecrets()` before disk persistence or network transmission:
* **Google API Keys**: `AIza...` -> `[REDACTED_SECRET]`
* **OAuth Tokens**: `ya29...` -> `[REDACTED_SECRET]`
* **OpenAI / Anthropic Keys**: `sk-...` -> `[REDACTED_SECRET]`
* **GitHub Tokens**: `ghp_...` -> `[REDACTED_SECRET]`
* **AWS Keys**: `AKIA...` -> `[REDACTED_SECRET]`
* **Private Keys**: `-----BEGIN PRIVATE KEY-----` -> `[REDACTED_SECRET]`
* **Auth Headers**: `Bearer ...` -> `[REDACTED_SECRET]`

---

## 5. Persistence & Durability

* **Storage Location**: `%USERPROFILE%\.agent-office\messages.json`
* **Atomic Persistence**: Two-phase write with timestamped temporary files (`messages.<timestamp>.<rand>.tmp`) and atomic rename.
* **Idempotency**: Duplicate calls with identical `messageId` return the existing record without duplicating storage.

---

## 6. Real-Time Streaming & REST API

| Endpoint | Method | Description |
|---|---|---|
| `/api/collaboration/messages` | `GET` | List/filter messages by `conversationId`, `taskId`, `agentId`, `team`, or `messageType`. |
| `/api/collaboration/messages` | `POST` | Post a new message or broadcast to the bus. |
| `/api/collaboration/messages/:id/acknowledge` | `POST` | Acknowledge receipt of a message. |
| `/api/events` | `GET` | Server-Sent Events stream emitting `collaborationEvent` (`messageCreated`, `messageUpdated`). |
