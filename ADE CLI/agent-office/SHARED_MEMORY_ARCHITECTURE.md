# ADE Headquarters: Shared Memory & Knowledge Base Architecture

**Phase**: 4  
**Status**: Implemented & Verified  
**Audience**: Knowledge Engineers, AI Architects, Security & Governance Officers  
**Last Updated**: 2026-11-24  

---

## 1. Executive Summary

The Shared Memory & Knowledge Base architecture enables AI agents to contribute, search, and reuse curated organizational intelligence. Rather than relying on fragile prompt context or indiscriminately ingesting raw chat logs, ADE Headquarters provides a structured, scoped, and governed knowledge layer.

Key design principles:
1. **Multi-Tiered Scopes**: Knowledge is partitioned by `agent`, `team`, `project`, and `global` scopes.
2. **Strict Memory Governance**: Global knowledge requires explicit administrative or peer review approval before becoming accessible organization-wide.
3. **Hypothesis vs. Fact Distinction**: Explicitly flags speculative findings (`isHypothesis: true`) to prevent agent hallucinations from contaminating institutional knowledge.
4. **Secret Scrubbing**: Automatic redaction of credentials, API keys, and session tokens before memory ingestion.

---

## 2. Memory Contract & Data Model

Defined in `shared/collaboration.ts`:

```typescript
export type MemoryScope = 'agent' | 'team' | 'project' | 'global';
export type MemoryApprovalStatus = 'pending' | 'approved' | 'rejected';

export interface SharedMemory {
  schemaVersion: number;
  memoryId: string;
  scope: MemoryScope;
  ownerAgentId?: string;
  ownerAgentName?: string;
  department?: string;
  projectName?: string;
  title: string;
  summary: string;
  contentReference?: string;
  sourceTaskId?: string;
  sourceMessageId?: string;
  artifactReferences?: string[];
  tags: string[];
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  approvalStatus: MemoryApprovalStatus;
  approvedBy?: string;
  approvedAt?: string;
  isHypothesis: boolean;
}
```

---

## 3. Scoping & Governance Model

```
+-------------------------------------------------------------------+
|                        GLOBAL MEMORY (Org)                        |
| - Standard operating procedures, approved architectural standards |
| - REQUIRES: approvalStatus == 'approved'                         |
+-------------------------------------------------------------------+
                                  ^
                                  | Promotion & Decision (/decide)
+-------------------------------------------------------------------+
|                        PROJECT MEMORY                             |
| - Architecture decisions, shared schemas, project specifications |
+-------------------------------------------------------------------+
                                  ^
                                  |
         +------------------------+------------------------+
         |                                                 |
+-----------------------------------+             +-----------------------------------+
|            TEAM MEMORY            |             |            AGENT MEMORY           |
| - Departmental research, domain   |             | - Private working scratch notes,  |
|   findings (e.g. Security, DevOps)|             |   agent-specific heuristics       |
+-----------------------------------+             +-----------------------------------+
```

### 3.1 Governance Lifecycle
* When a memory entry is created with `scope: 'global'`, `CollaborationManager` forces its initial status to `pending`.
* An authorized administrator or lead architect (e.g., Atlas Supreme) reviews the entry and calls `decideMemory(memoryId, 'approved' | 'rejected')`.
* Unapproved global memories do not surface in general organizational queries.

### 3.2 Epistemic Tagging
Every memory record includes `isHypothesis: boolean`:
* `false` (Verified Fact): Grounded in successful execution results, passing tests, or verified benchmarks.
* `true` (Hypothesis): Speculative observations, unverified theories, or pending ideas.

---

## 4. Search & Retrieval Engine

The search engine (`searchMemory()`) supports multi-attribute querying:
* **Full-Text Matching**: Matches keywords against `title`, `summary`, and `projectName`.
* **Tag Matching**: Exact match against `#tag` taxonomies.
* **Scope Filtering**: Allows narrowing by specific scopes (`team`, `project`, `global`).
* **Department & Agent Isolation**: Restricts queries to departmental boundaries when necessary.

---

## 5. Persistence & REST API

* **Storage**: `%USERPROFILE%\.agent-office\memory.json` (Atomic replace persistence)
* **Endpoints**:
  * `GET /api/collaboration/memory`: Search and filter shared knowledge entries.
  * `POST /api/collaboration/memory`: Ingest a new knowledge record.
  * `POST /api/collaboration/memory/:id/decide`: Approve or reject memory entries.
