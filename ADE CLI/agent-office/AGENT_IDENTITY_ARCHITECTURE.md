# ADE HEADQUARTERS: AGENT IDENTITY & DEPARTMENT ARCHITECTURE (PHASE 2)

**Document Version**: 2.0.0  
**Status**: Implemented & Verified  
**Target Platform**: ADE CLI & Agent Office (Windows 11 / Node.js)  
**Date**: November 23, 2026  

---

## 1. EXECUTIVE SUMMARY & OBJECTIVE

In Phase 1, ADE Headquarters deployed a high-performance Windows WMI scanning engine capable of auto-discovering Antigravity CLI and Goose processes and streaming live tool telemetry from Antigravity JSONL transcripts. However, agents were represented ephemerally with process-derived labels (e.g., `Antigravity 2556 · ~`), lacked persistent identity across process restarts, and could not be distinguished across multiple Google accounts or functional departments.

**Phase 2 achieves full identity convergence:**
1. Defines a stable, versioned contract (`ADEAgentIdentity`) identifying agents by persistent `instanceId` rather than volatile OS PIDs.
2. Implements a crash-resilient, atomic JSON identity registry (`~/.agent-office/identities.json`).
3. Establishes bidirectional integration between the parent ADE CLI orchestrator (`AgentOfficeClient`) and the standalone Agent Office server (`127.0.0.1:4627`).
4. Introduces safe, non-credential **Multi-Account Profile Labeling** allowing concurrent sessions across different accounts to be visually badged (e.g., `[Account A]`, `[Account B]`).
5. Implements a comprehensive **Department & Role Hierarchy** with canvas-rendered pedestals, roster badges, and full interactive editing in the Agent Detail Drawer.

```mermaid
flowchart TD
    subgraph ADE_CLI [Parent ADE CLI Orchestrator]
        Launcher[ade-cli.js / worker.js]
        Client[AgentOfficeClient Library]
        EnvInject[Environment Injection\nAGY_PROFILE_LABEL / ADE_AGENT_NAME]
    end

    subgraph Agent_Office [Agent Office Server (127.0.0.1:4627)]
        Registry[IdentityRegistry Engine\n~/.agent-office/identities.json]
        Scanner[WMI Process Scanner]
        SSE[SSE Broadcasting Bus\nagentIdentity / agentTeamInfo]
        RestAPI[REST API\n/api/identities\n/api/agents/register\n/api/client-message]
    end

    subgraph Browser_Dashboard [Webview UI Dashboard]
        Roster[Agent Roster & Department Strips]
        Drawer[Agent Detail Drawer & Edit Form]
        Canvas[Pixel Office & Department Pedestals]
    end

    Launcher --> Client
    Launcher --> EnvInject
    Client -->|HTTP / JSON Fallback| RestAPI
    RestAPI --> Registry
    Scanner -->|Discovered PIDs| Registry
    Registry --> SSE
    SSE -->|Live Event Stream| Browser_Dashboard
    Drawer -->|POST /api/client-message| RestAPI
```

---

## 2. THE AGENT IDENTITY CONTRACT

The canonical identity contract is defined in `agent-office/shared/identity.ts` and mirrored in `agent-office/webview-ui/src/identity.ts`:

```typescript
export type AgentRuntime =
  | 'antigravity'
  | 'goose'
  | 'codex'
  | 'claude'
  | 'opencode'
  | 'grok'
  | 'other';

export type RegistrationSource = 'ade-cli' | 'manual' | 'discovery';

export interface ADEAgentIdentity {
  schemaVersion: number;

  /** Stable identifier for the agent instance that persists across restarts */
  instanceId: string;

  /** Display name (e.g. "Atlas", "Athena", "Apollo") */
  agentName: string;

  /** Underlying runtime provider */
  runtime: AgentRuntime;

  /** Current active OS Process ID (0 if process has exited) */
  processId: number;

  /** Parent Process ID if spawned by an orchestrator */
  parentProcessId?: number;

  /** Functional role within the team (e.g. "Lead Architect", "Security Auditor") */
  role: string;

  /** Department assignment (e.g. "Software Engineering", "Security") */
  department: string;

  /** Safe display-only multi-account profile label (e.g. "Account A", "Personal", "Work") */
  profileLabel?: string;

  /** Sanitized workspace directory path */
  workspacePath?: string;

  /** Project or repository display name */
  projectName?: string;

  /** Active session / conversation identifier */
  sessionId?: string;

  /** Registration timestamp (ISO string) */
  registeredAt: string;

  /** Last active heartbeat timestamp (ISO string) */
  lastHeartbeatAt?: string;

  /** Origin of the identity record */
  source: RegistrationSource;

  /** Optional display metadata (strictly non-sensitive) */
  metadata?: Record<string, unknown>;
}
```

### Identity Contract Rules
1. **PID Volatility Separation**: OS PIDs are transient runtime references, not persistent identities. When a process exits, `processId` is cleared to `0`, while `instanceId` and its metadata persist.
2. **PID Reuse Guard**: When Windows recycles a PID and registers a new agent instance, any older identity holding that PID is automatically dissociated (`processId: 0`).
3. **No Credential Ingestion**: Tokens, OAuth refresh secrets, Google passwords, and cookies are explicitly banned from the schema and stripped by `sanitizeIdentity()`.
4. **Multi-Tenant Profile Isolation**: `profileLabel` is strictly display metadata (e.g., `Account A`, `Account B`). The agent never attempts to extract or verify raw Google login state.

---

## 3. PERSISTENT IDENTITY REGISTRY ENGINE

The `IdentityRegistry` class (`agent-office/server/src/identityRegistry.ts`) provides crash-resilient persistence and bidirectional lookup.

### Storage & Atomic Writes
- Identities are persisted at `~/.agent-office/identities.json`.
- All writes are executed atomically:
  1. The payload is written to a unique temporary file (`identities.<timestamp>.<rand>.tmp`) with restricted file permissions (`0o600`).
  2. The temporary file is renamed via `fs.renameSync()` over `identities.json` (with automatic fallback to `copyFileSync` for Windows lock edge cases).
  3. This guarantees that power interruptions, server crashes, or concurrent reads never encounter corrupted or partially-written JSON files.

### Dual Indexing
The registry maintains two in-memory indices:
- `identities: Map<string, ADEAgentIdentity>`: Keyed by stable `instanceId`.
- `pidToInstanceId: Map<number, string>`: Keyed by active OS `processId`.

### Stale Process Cleanup & Discovery
- When the WMI scanner reports active processes, `registry.cleanupStale(runningPids)` unbinds exited PIDs.
- If an unmanaged CLI process is launched outside ADE CLI (e.g., an ad-hoc `agy` terminal session), the registry synthesizes a `source: "discovery"` identity, allowing the user to seamlessly customize its name, department, and profile from the web dashboard.

---

## 4. INTEGRATION ARCHITECTURE: ADE CLI & AGENT OFFICE

Integration between the parent orchestrator and Agent Office operates via `AgentOfficeClient`:

```mermaid
sequenceDiagram
    participant ADE as ADE Orchestrator (worker.js)
    participant Client as AgentOfficeClient
    participant Server as Standalone Server (:4627)
    participant Registry as IdentityRegistry
    participant UI as Browser Dashboard

    ADE->>Client: registerAgent({ name, runtime, pid, profileLabel, department, role })
    Client->>Server: POST /api/agents/register
    Server->>Registry: register(candidate)
    Registry-->>Server: ADEAgentIdentity
    Server->>UI: SSE event: "agentIdentity"
    Server->>UI: SSE event: "agentTeamInfo"
    Server-->>Client: 200 OK { identity }

    loop Every 5 seconds
        ADE->>Client: heartbeat(instanceId, pid)
        Client->>Server: POST /api/agents/heartbeat
        Server->>Registry: heartbeat(instanceId)
    end

    ADE->>Client: deregisterAgent(instanceId)
    Client->>Server: POST /api/agents/deregister
    Server->>Registry: deregister(instanceId)
```

### Environment Variable Injection
When ADE CLI launches an Antigravity worker process (`worker.js` / `ade-cli.js`), it injects structured identity metadata directly into the child process environment:
- `AGY_PROFILE_LABEL`: The display account label (e.g., `"Account A"`).
- `ADE_AGENT_NAME`: The agent's assigned display name (e.g., `"Atlas"`).
- `ADE_ROLE`: The agent's functional role (e.g., `"Lead Architect"`).
- `ADE_DEPARTMENT`: The agent's department (e.g., `"Executive / Orchestration"`).
- `ADE_INSTANCE_ID`: The stable instance UUID.

### Fallback Mechanism
If the Agent Office HTTP server is temporarily unreachable (e.g., dashboard starting up or port temporarily busy), `AgentOfficeClient` falls back to atomic direct file append in `~/.agent-office/identities.json`. When the server boots, it immediately loads the persistent store, ensuring zero dropped registrations.

---

## 5. MULTI-ACCOUNT PROFILE LABELING

In real-world workflows, a developer runs multiple concurrent Antigravity CLI sessions logged into different Google accounts (e.g., work account, personal account, sandbox account).

### Visual Distinction Without Credential Exposure
- Every running process receives a distinct display `profileLabel` (e.g. `Account A`, `Account B`, `Account C`).
- The Webview UI automatically formats character badges and roster items:
  - In Roster: `[Account A]`, `[Account B]` badge pills in secondary muted font.
  - In Detail Drawer: Editable profile label input field.
  - In Canvas Office: The character tooltip renders `Atlas [Account A] · ~`.
- **Absolute Security Guarantee**: Neither ADE CLI nor Agent Office inspects, decrypts, or persists Google OAuth tokens, cookies, or credentials. Profile labeling is strictly a user-managed metadata layer.

---

## 6. DEPARTMENT & ROLE SYSTEM

To organize autonomous swarms into cohesive engineering organizations, Phase 2 implements a 9-department taxonomy with standard roles and custom department support.

### Standard Department Taxonomy & Palette

| Department | Default Accent Color | Standard Roles |
| :--- | :--- | :--- |
| **Executive / Orchestration** | `#F59E0B` (Amber) | Lead Architect, Orchestrator |
| **Software Engineering** | `#3B82F6` (Blue) | Implementation Worker, Fullstack Dev |
| **Research & Analysis** | `#8B5CF6` (Purple) | Research Analyst, Technical Writer |
| **UI/UX Design** | `#EC4899` (Pink) | UI/UX Specialist, Design System Lead |
| **Data Science** | `#14B8A6` (Teal) | Data Engineer, ML Researcher |
| **Quality Assurance** | `#10B981` (Emerald) | Code Reviewer, QA Automation Engineer |
| **Security** | `#EF4444` (Red) | Security Auditor, Compliance Officer |
| **DevOps / Infrastructure** | `#F97316` (Orange) | DevOps Engineer, SRE |
| **General Operations** | `#6B7280` (Slate) | General Assistant, Task Monitor |

### Canvas & UI Visualization
- **Pedestal Accents**: In `renderer.ts`, each character seated in the pixel-art office renders an elliptical glow pedestal beneath their chair tinted with their department's color.
- **Roster Color Strips**: In `AgentRoster.tsx`, each agent card features a vertical accent strip on its left edge displaying the department color.
- **Custom Departments**: Users can assign any custom department string (e.g., `"Quantum Algorithms Lab"`). If not in the standard list, `getDepartmentColor()` computes a deterministic pastel hue based on string hashing.

---

## 7. USER INTERFACE & INTERACTIVE MANAGEMENT

The Agent Office frontend (`webview-ui`) has been upgraded with bidirectional identity editing:

1. **AI Team Roster**:
   - Groups agents by active status.
   - Shows avatar, name, runtime, account label pill (`[Account A]`), department tag, and live activity.
2. **Interactive Agent Detail Drawer**:
   - Displays full technical telemetry: Instance ID, OS PID, Parent PID, Runtime, Source, Registered At, Last Heartbeat, Workspace, and Token usage.
   - Includes editable form fields for **Agent Name**, **Role**, **Department** (with standard dropdown and custom text entry), and **Profile Label**.
   - "Save Identity Changes" button dispatches an `updateAgentIdentity` message via WebSocket/POST to the server, immediately updating both the persistent registry and all connected browser sessions.

---

## 8. SECURITY & DATA PRIVACY BOUNDARIES

1. **Loopback Only**: Standalone server binds exclusively to `127.0.0.1:4627`. Public interfaces (`0.0.0.0`) are prohibited.
2. **Path Sanitization**: Directory traversal attempts via `..` in storage filenames are rejected using `path.resolve()`.
3. **Input Sanitization**: `sanitizeIdentity()` limits string fields to 64 characters and strips untrusted injected keys (`password`, `authToken`, `refreshToken`, `cookie`, `__proto__`).
4. **Safe Process Introspection**: WMI queries read only command-line arguments and process trees. Memory dumping and credential scraping are strictly avoided.
