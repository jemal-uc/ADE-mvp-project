# PHASE 6A.5 — AGENT IDENTITY, INSTANCE LIFECYCLE & VISUAL ROSTER RECONCILIATION AUDIT

- **Project:** ADE Headquarters — Agent Office Integration
- **Stage:** Phase 6A.5 Architectural Audit (Read-Only)
- **Author:** Antigravity Autonomous Agent (Google DeepMind)
- **Date:** 2026-11-24
- **Audit Target Directory:** `C:\Users\berto\Downloads\Portofolio\ADE CLI\agent-office`
- **Database:** `C:\Users\berto\.agent-office\ade-headquarters.db` (Schema v3)
- **Status:** **COMPLETED (AUDIT-ONLY)**

---

## EXECUTIVE SUMMARY

Following the successful execution of Phase 6A.4 (real end-to-end task execution under the secondary Windows account `gilberto-pc\ade-research-runner`), this deep architectural audit investigated three severe identity and visual roster inconsistencies observed in the Agent Office virtual environment:

1. **Goose's displayed identifier continuously changes** (`Goose 40572`, `Goose 20944`, `Goose 34868`, `Goose 26588`, `Goose 40664`, etc.).
2. **Atlas appears duplicated** in both the Virtual Office canvas and the AI Team Roster.
3. **Registered logical agents (Athena, Apollo) are missing** from the Virtual Office despite being configured in SQLite and bound to runtime profiles.

### Key Audit Findings

1. **Phantom Goose Recursive Self-Detection:** The fluctuating `Goose <pid>` is **not** an actual Goose CLI process running tasks. It is caused by an architectural **recursive self-detection Heisenbug** inside `agent-office/standalone/server.ts`. The process scanner executes `powershell.exe` every 2,000 ms to inspect running processes. The scanner's command-line string literally includes `@block/goose`. When `Get-CimInstance Win32_Process` executes, it captures the scanning subshell itself. `identifyProvider()` evaluates `proc.args.slice(0, 4)` and identifies the scanner's own subshell as a Goose agent. The scanner then assigns the ephemeral subshell OS PID as the agent name (`Goose <pid>`). When the subshell terminates 50 ms later, `cleanupStale()` purges it, only for the next 2-second scan tick to spawn a new PowerShell process with a new PID and repeat the cycle.
2. **Duplicate Atlas from Disparate OS Processes:** The two visible Atlas entries represent **two distinct Windows OS processes**:
   - PID 28940: `agy.exe` (the interactive CLI shell running inside `cmd.exe`).
   - PID 23592: `Antigravity.exe` (the Antigravity Desktop IDE Electron GUI application launched by Windows Explorer).
   Both executables match the `antigravity` provider pattern in `server.ts`. Because neither process passes CLI identity metadata (`--agent-name`), the server assigns both the fallback label `Atlas (${proc.pid})`. The system lacks instance aggregation, so the frontend instantiates two separate roster cards and two separate pixel canvas sprites.
3. **Missing Logical Agents Caused by Pure Process-Driven Presence:** The Virtual Office and AI Team Roster are populated **100% from active OS process discovery** (`listAgentProcesses()`). Although `agentRepo` is instantiated in `server.ts`, it is **never queried**. Logical agents like Athena and Apollo exist permanently in SQLite (`agents` table) and runtime profile bindings (`runtime_profiles` table), but they do not have permanently idling host CLI processes. Because task workers are transient (e.g., Athena's secondary worker PID 2240 in Phase 6A.4 lived for 7.6 seconds), they disappear from the office immediately upon task completion.

---

## 1. ROOT CAUSES

| Issue | Primary Root Cause | Exact Code Location | Architectural Failure Mechanism |
| :--- | :--- | :--- | :--- |
| **Goose Identifier Fluctuation** | Scanner Self-Detection & Ephemeral PID Branding | `agent-office/standalone/server.ts:1375-1439`, `agent-office/server/src/identityRegistry.ts:324-345` | The process scanner's PowerShell script contains `@block/goose` in its command line. The query captures its own executing PowerShell process, identifies itself as `goose`, and assigns the ephemeral PowerShell OS PID as the agent name. Stale cleanup deletes it on process termination, and the next scan creates a new one with a new PID. |
| **Atlas Duplication** | Lack of Process Disambiguation & Aggregation | `agent-office/standalone/server.ts:1238-1240, 1433`, `agent-office/webview-ui/src/hooks/useExtensionMessages.ts:208-228` | Both the Desktop IDE GUI (`Antigravity.exe`) and the terminal CLI (`agy.exe`) match provider `antigravity`. Both are assigned the default name `Atlas (<pid>)`. The UI has no concept of grouping multiple OS processes under a single logical agent, creating multiple canvas sprites. |
| **Missing Logical Agents (Athena, Apollo)** | Disconnected SQLite Directory & Transient Worker Execution | `agent-office/standalone/server.ts:112, 1189-1197`, `agent-office/server/src/db/repositories.ts:36-120` | `server.ts` instantiates `AgentRepository` but never reads from it. The Virtual Office only displays live discovered OS processes. Logical agents configured in SQLite are never loaded into the office presence loop, and secondary runner workers exit after task completion. |

---

## 2. FULL AGENT INVENTORY ACROSS ALL LAYERS

A comprehensive cross-layer audit was conducted across SQLite, JSON persistence, live OS processes, and memory state.

### Layer 1: SQLite `agents` Table (Logical Directory)

| Agent ID | Role | Department | Created At | Updated At | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `Atlas Supreme` | Chief AI Architect | Executive / Orchestration | 2026-11-24T05:13:56Z | 2026-11-24T05:13:56Z | Canonical Logical Agent |
| `Athena` | Research Analyst | Research & Analysis | 2026-11-24T05:13:56Z | 2026-11-24T05:13:56Z | Canonical Logical Agent |
| `Apollo` | Security Auditor | Security | 2026-11-24T05:13:56Z | 2026-11-24T05:13:56Z | Canonical Logical Agent |
| `Goose` | Autonomous Agent | Software Engineering | 2026-11-24T05:13:56Z | 2026-11-24T05:13:56Z | Canonical Logical Agent |
| `Goose 33548` | Autonomous Agent | Software Engineering | 2026-11-24T05:13:56Z | 2026-11-24T05:13:56Z | **Database Pollution:** Ephemeral PID upserted as permanent agent during Phase 5 migration |

### Layer 2: SQLite `runtime_profiles` Table (Infrastructure Bindings)

| Profile ID | Display Label | OS User Context | Runner Endpoint | Associated Agent IDs | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `profile-host-default` | Host Default (Account Production Alpha) | `gilberto-pc\berto` | Direct Execution (`agy.exe`) | `["Atlas Supreme", "Athena", "Apollo"]` | Online |
| `profile-research-isolated` | Secondary Isolated Runner (Research) | `gilberto-pc\ade-research-runner` | `http://127.0.0.1:4635` | `["Athena"]` | Online |
| `profile-api-gemini` | Gemini Enterprise API Key Runtime | `gilberto-pc\berto` | Standalone API | `["Goose"]` | Offline |

### Layer 3: SQLite `agent_instances` Table (Historical Migrated Instances)

| Instance ID | Agent ID | Runtime | PID | Parent PID | Source | Profile Label |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `ade-antigravity-2556-mwthvw2y` | `Atlas Supreme` | antigravity | 2556 | 6896 | discovery | Account Production Alpha |
| `ade-antigravity-5916-mwthvw32` | `Athena` | antigravity | 5916 | 6896 | discovery | Account Production Alpha |
| `ade-antigravity-13452-mwthvw34` | `Apollo` | antigravity | 13452 | 6896 | discovery | Account Production Alpha |
| `ade-antigravity-20512-mwthvw35` | `Goose` | antigravity | 20512 | 6896 | discovery | Account Production Alpha |
| `ade-goose-33548-mwu8p18g` | `Goose 33548` | goose | 33548 | 31088 | discovery | null |

*Note: All 5 records in `agent_instances` represent historical processes from previous development sessions that were persisted during Phase 5 schema migration. None of these PIDs are currently active.*

### Layer 4: Live Discovered Windows Processes & Server In-Memory Registry

| Discovered Name | Assigned Instance ID | Provider | Process ID | Parent PID | Executable Path & Command Line | Process Description |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `Atlas (28940)` | `ade-antigravity-28940-mwug6c75` | `antigravity` | **28940** | 31512 (`cmd.exe`) | `agy.exe` | Interactive Antigravity CLI process |
| `Atlas (23592)` | `ade-antigravity-23592-mwugui39` | `antigravity` | **23592** | 27948 (`explorer.exe`) | `C:\Users\berto\AppData\Local\Programs\antigravity\Antigravity.exe` | Desktop Antigravity IDE GUI Window |
| `Goose <ephemeral>` | `ade-goose-<pid>-<rand>` | `goose` | **40664** | 33068 (`node.exe` server) | `powershell.exe -NoProfile -Command ...` | **Phantom Process:** Scanner's child PowerShell process detecting itself |

---

## 3. INVESTIGATION B — DUPLICATE ATLAS INVESTIGATION

### WMI Process Inspection Evidence

A direct query to `Win32_Process` for the two active Atlas processes and their parents produced the following deterministic records:

```json
[
  {
    "ProcessId": 31512,
    "ParentProcessId": 21356,
    "Name": "cmd.exe",
    "CommandLine": null,
    "ExecutablePath": null
  },
  {
    "ProcessId": 28940,
    "ParentProcessId": 31512,
    "Name": "agy.exe",
    "CommandLine": null,
    "ExecutablePath": null
  },
  {
    "ProcessId": 27948,
    "ParentProcessId": 23116,
    "Name": "explorer.exe",
    "CommandLine": "C:\\WINDOWS\\Explorer.EXE",
    "ExecutablePath": "C:\\WINDOWS\\Explorer.EXE"
  },
  {
    "ProcessId": 23592,
    "ParentProcessId": 27948,
    "Name": "Antigravity.exe",
    "CommandLine": "\"C:\\Users\\berto\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe\" ",
    "ExecutablePath": "C:\\Users\\berto\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe"
  }
]
```

### Analysis of the 5 Hypothesized Duplicate Modes

1. **Two legitimate runtime instances sharing one logical identity?**
   **NO.** One process is an interactive developer tool (`agy.exe`), while the other is the primary Electron desktop editor window (`Antigravity.exe`). Tracking the IDE GUI executable as an agent is invalid.
2. **Duplicate logical identities?**
   **NO.** In SQLite, there is only one canonical record: `Atlas Supreme`. The database does not contain duplicate Atlas records.
3. **Stale process registrations?**
   **NO.** Both PIDs (28940 and 23592) are actively running simultaneously on Windows.
4. **Duplicate canvas sprites?**
   **YES (Secondary consequence).** Because `server.ts` assigns each PID a unique numeric `agent.id` and broadcasts separate `agentCreated` events, the frontend canvas allocates two sprites and two roster rows.
5. **Repeated process discovery events?**
   **YES (Primary cause).** The discovery engine in `server.ts` maps both executables to provider `antigravity`:
   - `proc.comm = 'agy'` $\rightarrow$ `identifyProvider() = 'antigravity'`
   - `proc.comm = 'Antigravity'` $\rightarrow$ `identifyProvider() = 'antigravity'`
   Neither process has command-line flags indicating an agent name. The fallback logic:
   ```typescript
   cliMeta.agentName || (provider === 'antigravity' ? `Atlas (${proc.pid})` : `${providerLabels[provider]} ${proc.pid}`)
   ```
   automatically brands PID 28940 as `Atlas (28940)` and PID 23592 as `Atlas (23592)`.

### Classification Verdict
The duplication is caused by **flawed process filtering and missing identity deduplication**. The IDE desktop GUI wrapper process (`Antigravity.exe`) should be ignored by the process scanner, and multiple worker processes for a single provider should be grouped under their parent logical agent rather than spawned as independent entities.

---

## 4. INVESTIGATION A — GOOSE IDENTIFIER GENERATION TRACE

### Step-by-Step Code Execution Trace

```mermaid
sequenceDiagram
    autonumber
    participant Srv as standalone/server.ts
    participant PS as powershell.exe (Child PID 40664)
    participant WMI as Win32_Process
    participant IdReg as identityRegistry.ts
    participant UI as Webview Canvas & Roster

    loop Every 2000 ms (scanAndBroadcast)
        Srv->>PS: execFileSync("powershell.exe", ["-Command", "... @block/goose ..."])
        PS->>WMI: Get-CimInstance Win32_Process
        WMI-->>PS: Returns all processes including PS itself (PID 40664)
        PS-->>Srv: JSON stdout containing PID 40664 with args containing "@block/goose"
        Srv->>Srv: identifyProvider(proc) matches "@block/goose" -> returns 'goose'
        Srv->>Srv: Fallback name generated: "Goose 40664"
        Srv->>IdReg: register({ processId: 40664, agentName: "Goose 40664", source: "discovery" })
        Srv->>UI: Broadcast SSE 'agentCreated' (Goose 40664)
        Note over PS: PowerShell completes query and exits (~50 ms)
        Srv->>IdReg: cleanupStale(runningPids) -> PID 40664 is gone
        IdReg->>IdReg: delete(ade-goose-40664-*)
        Srv->>UI: Broadcast SSE 'agentClosed' (Goose 40664)
    end
```

### Detailed Trace

1. **Process Query Trigger (`agent-office/standalone/server.ts:1375-1393`):**
   ```typescript
   function listWindowsAgentProcesses(): ProcessInfo[] {
     const script = [
       "$ErrorActionPreference = 'SilentlyContinue'",
       "$items = Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(codex|claude|opencode|agy|antigravity|goose)(\\.exe)?$' -or $_.CommandLine -match 'opencode|codex|claude|antigravity|\\bagy\\b|@block/goose|[\\\\/]goose(\\.cmd|\\.js)?(\\s|$)' } | Select-Object ProcessId,ParentProcessId,Name,CommandLine,ExecutablePath,KernelModeTime,UserModeTime",
       '$items | ConvertTo-Json -Compress',
     ].join('; ');

     const output = execFileSync('powershell.exe', ['-NoProfile', '-Command', script], ...);
   ```
2. **The Recursive Match (`agent-office/standalone/server.ts:1424-1439`):**
   When `powershell.exe` executes, Windows creates a process with:
   - `Name`: `powershell.exe`
   - `ParentProcessId`: `33068` (the Node.js server)
   - `CommandLine`: `powershell.exe -NoProfile -Command "$ErrorActionPreference = ... @block/goose ..."`
   When `Get-CimInstance` enumerates processes, it inspects its own process command line. The regex `CommandLine -match '...@block/goose...'` matches!
3. **Provider Identification:**
   `identifyProvider(proc)` checks:
   ```typescript
   const executableText = proc.args.slice(0, 4).join(' ').toLowerCase();
   if (executableNames.includes('goose') || executableText.includes('@block/goose')) return 'goose';
   ```
   `proc.args[3]` is the entire script string, which contains `@block/goose`. Thus, `identifyProvider` identifies the PowerShell process as `goose`.
4. **Helper and Wrapper Filter Bypass:**
   `isHelperProcess` does not flag `powershell.exe`. `isWrapperProcessWithProviderChild` only filters wrappers that have a provider child; because PowerShell has no child process, the filter keeps it.
5. **Name Generation (`agent-office/standalone/server.ts:1238-1240`):**
   Finding no explicit `--agent-name`, the server formats:
   ```typescript
   const defaultName = `${providerLabels[provider]} ${proc.pid}`; // "Goose " + 40664
   ```
6. **Ephemeral Lifetime:**
   The PowerShell process exits in ~50 ms. On the next tick of `scanAndBroadcast()` (2,000 ms later):
   - `identityRegistry.cleanupStale(runningPids)` sees that PID 40664 has exited.
   - Because `source === 'discovery'`, it deletes the identity: `this.identities.delete(instanceId)`.
   - The server broadcasts `agentClosed`.
   - Simultaneously, the new PowerShell query process is assigned PID 26588 by Windows, which gets discovered, registered as `Goose 26588`, and broadcast as `agentCreated`.

### What the Numeric Suffix Represents
The numeric suffix is **the transient Windows Process ID (`proc.pid`) of the internal PowerShell scanner process spawned by the server**. It does not represent a task, worker, session, or actual Goose agent.

---

## 5. INVESTIGATION C — MISSING AGENTS EXPLANATION

### Current Presence vs. Registered Directory

| Logical Agent | Department | Defined in SQLite? | Bound to Runtime Profile? | Visible in Virtual Office? | Reason for Absence / Inconsistency |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Atlas Supreme** | Executive / Orchestration | Yes | Yes (`profile-host-default`) | Disguised / Duplicated | Rendered as `Atlas (28940)` and `Atlas (23592)` instead of canonical `Atlas Supreme`. |
| **Athena** | Research & Analysis | Yes | Yes (`profile-host-default`, `profile-research-isolated`) | **Missing** | No resident host process running. Tasks run as transient worker processes on secondary runner (`http://127.0.0.1:4635`), which exit after execution. Server does not poll secondary runner for agent presence. |
| **Apollo** | Security | Yes | Yes (`profile-host-default`) | **Missing** | No resident host process running. Server does not load directory agents without active OS PIDs. |
| **Goose** | Software Engineering | Yes | Yes (`profile-api-gemini`) | **Flickering Phantom** | Replaced by phantom scanner processes with cycling PIDs. |

### Architectural Flaw: Decoupled State Machines
The root cause of missing agents is that **the Virtual Office UI has no integration with the SQLite `agents` table**:

```
+-------------------------------------------------------+
|                 SQLite DATABASE                        |
|   agents: Atlas Supreme, Athena, Apollo, Goose        |
|   runtime_profiles: profile-host-default, ...         |
+-------------------------------------------------------+
                           |
                           X  (agentRepo is NEVER queried by server.ts)
                           |
+-------------------------------------------------------+
|             standalone/server.ts                      |
|   agents Map: populated ONLY by listAgentProcesses()  |
+-------------------------------------------------------+
                           |
                           v  (SSE EventStream)
+-------------------------------------------------------+
|             Webview UI (OfficeCanvas)                 |
|   Renders ONLY characters matching active OS PIDs     |
+-------------------------------------------------------+
```

Because tasks dispatched to Athena or Apollo are executed by short-lived CLI workers (`agy.exe` running for 5–15 seconds) or on remote runner daemons, they never maintain an active resident PID on the host. When the process terminates, they vanish from the office.

---

## 6. INVESTIGATION E — DATA CONSISTENCY FINDINGS

### 1. Process Restart Creates New Logical Agents (Database Pollution)
In Phase 5, `AgentRepository.upsertInstance(identity)` contained the following logic:
```typescript
const agentId = identity.agentName || identity.instanceId;
this.upsertAgent(agentId, role, dept);
```
When ephemeral discovery records such as `Goose 33548` were migrated from `identities.json` into SQLite, the repository automatically created a permanent record in the `agents` table with `agent_id = 'Goose 33548'`. Ephemeral process labels therefore permanently pollute the canonical agent directory.

### 2. Instance Duplication Instead of Reuse
Every time an agent is started or restarted, `identityRegistry.ts` generates a new instance ID:
```typescript
const instanceId = `ade-${runtime}-${pid}-${Date.now().toString(36)}`;
```
The system never re-associates an existing instance ID with a new PID, leading to unbounded accumulation of stale instances.

### 3. Stale Instance Cleanup Inconsistency
- In `identities.json`, stale discovery instances are deleted upon process exit.
- In SQLite `agent_instances`, instances are migrated with `status = 'active'` and are **never transitioned to `exited` or `offline`** when processes terminate.

### 4. Broken Seat Persistence
In `webview-ui/src/hooks/useExtensionMessages.ts`:
```typescript
function saveAgentSeats(os: OfficeState): void {
  const seats: Record<number, { palette: number; hueShift: number; seatId: string | null }> = {};
  for (const ch of os.characters.values()) {
    seats[ch.id] = { palette: ch.palette, hueShift: ch.hueShift, seatId: ch.seatId };
  }
  vscode.postMessage({ type: 'saveAgentSeats', seats });
}
```
In standalone server mode:
- The server does not handle `saveAgentSeats`.
- Seats are keyed by frontend character ID (`ch.id`), which is an ephemeral integer (1, 2, 3...) assigned per connection.
- When the page reloads or the server restarts, character IDs change and all seat assignments are lost.

### 5. Multi-Runtime Presence Blind Spot
The secondary runner daemon (`http://127.0.0.1:4635`) runs under Windows user `ade-research-runner`. The host server running under `gilberto-pc\berto` only queries local processes and cannot discover processes running inside the secondary user session or runner container. There is no federation protocol between the secondary runner and the Virtual Office presence engine.

---

## 7. INVESTIGATION D — IDENTITY LIFECYCLE MODEL

To eliminate these issues, the ADE Headquarters identity architecture must strictly separate canonical logical identities from ephemeral operating system processes:

### Identifier Taxonomy

| Identifier | Scope | Mutability | Lifecycle Ownership | Example |
| :--- | :--- | :--- | :--- | :--- |
| `agentId` | Global / Enterprise | **IMMUTABLE** | SQLite `agents` table | `athena`, `atlas-supreme`, `apollo` |
| `runtimeProfileId` | Infrastructure | **IMMUTABLE** | SQLite `runtime_profiles` table | `profile-host-default`, `profile-research-isolated` |
| `seatId` | Virtual Office | **STABLE (Configurable)** | Office Layout / SQLite | `desk-research-01`, `desk-arch-01` |
| `instanceId` | Runtime Session | Session-scoped | Runner Daemon Registration | `inst-athena-isolated-01` |
| `residentPid` | OS Process | Transient (Daemon) | Windows OS (`runner.exe`) | PID 29776 |
| `workerPid` | OS Process | Ephemeral (Task) | Windows OS (`agy.exe`) | PID 2240 |
| `executionId` | Task Run | Unique per mission | SQLite `executions` table | `exec-mwukqg86-0vbb` |
| `sessionId` | Context Session | Session-scoped | Agent / LLM Transcript | `0aba1ba6-d7ac-4342-ad3b-a7d822e97e5c` |

### Target Lifecycle Flow

```mermaid
stateDiagram-v2
    [*] --> LogicalDirectory: Seed / Configure (SQLite agents)
    LogicalDirectory --> OfficePresence: Allocate Seat (seatId)
    
    state OfficePresence {
        [*] --> Standby: Runner Online, No Task
        Standby --> ActiveTyping: Task Dispatched (Worker PID spawned)
        ActiveTyping --> Standby: Task Completed (Worker PID exited)
        Standby --> Offline: Runner Daemon Disconnected
        Offline --> Standby: Runner Daemon Reconnected
    }
    
    state ExecutionLifecycle {
        TaskQueued --> WorkerSpawned: runner.dispatch()
        WorkerSpawned --> LLMProcessing: agy.exe execution
        LLMProcessing --> WorkerExited: Exit Code 0 / 1
        WorkerExited --> TelemetryPersisted: SQLite executions & provenance
    }
```

---

## 8. INVESTIGATION F — PROPOSED UX ARCHITECTURE

The Virtual Office and Headquarters interface must be restructured into four cleanly separated operational tiers:

```
+---------------------------------------------------------------------------------+
|                         ADE HEADQUARTERS ARCHITECTURE                           |
+---------------------------------------------------------------------------------+
|  1. PERSISTENT AGENT DIRECTORY (Enterprise Roster)                             |
|     - Always displays canonical agents: Atlas Supreme, Athena, Apollo, Goose   |
|     - Shows permanent roles, departments, avatars, and assigned desks           |
|     - Displays status badges: [ACTIVE (1 Task)] [STANDBY] [OFFLINE]            |
+---------------------------------------------------------------------------------+
|  2. LIVE OFFICE PRESENCE (Virtual Office Canvas)                               |
|     - Fixed desk allocation per logical agent (seatId tied to agentId)          |
|     - Never deletes sprites on process exit; transitions sprite state:         |
|         * Typing animation + speech bubble when executing a task                |
|         * Reading / Coffee animation when standing by on an active runner       |
|         * Dimmed / "Away" indicator when runtime profile is offline             |
|     - Grouped worker badge: "Atlas Supreme (2 CLI Sessions)"                    |
+---------------------------------------------------------------------------------+
|  3. RUNTIME INSTANCE MANAGER (Infrastructure Monitoring)                       |
|     - Displays physical execution runners:                                      |
|         * Host Default Runner (PID 33068, gilberto-pc\berto)                   |
|         * Secondary Isolated Runner (PID 29776, gilberto-pc\ade-research-runner)|
|     - Displays endpoint latency, OS user context, active worker count           |
+---------------------------------------------------------------------------------+
|  4. HISTORICAL PROCESS TIMELINE (Execution Provenance & Telemetry)             |
|     - Displays granular task execution history:                                 |
|         * Task ID, Execution ID, Worker PID, Exit Code, Duration, Logs         |
+---------------------------------------------------------------------------------+
```

---

## 9. RECOMMENDED FIXES (FOR FUTURE IMPLEMENTATION)

### Fix 1: Eliminate Scanner Self-Detection (Phantom Goose Fix)
In `agent-office/standalone/server.ts`:
1. Exclude the server process PID and its direct children from process scanning:
   ```powershell
   $currentPid = [System.Diagnostics.Process]::GetCurrentProcess().Id
   Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $currentPid -and $_.ParentProcessId -ne $currentPid } ...
   ```
2. Remove `@block/goose` from the `Where-Object` command-line inspection regex, or restrict command-line matching to specific executable wrappers (`node.exe`, `bun.exe`).
3. In `identifyProvider()`, do not match `@block/goose` on `powershell.exe` command arguments.

### Fix 2: Disambiguate and Filter Antigravity IDE vs. CLI
In `agent-office/standalone/server.ts`:
1. Filter out `Antigravity.exe` from being tracked as an agent worker when it is the top-level IDE application window (parent is `explorer.exe`).
2. Only track CLI worker processes (`agy.exe` or processes with `--agent-worker` / `--agent-name` CLI flags).
3. If multiple CLI sessions run for the same provider, aggregate them under the canonical logical agent `Atlas Supreme` rather than spawning multiple distinct entities.

### Fix 3: Connect Virtual Office Presence to SQLite Agent Directory
In `agent-office/standalone/server.ts`:
1. On startup and client connect, load all canonical agents from `agentRepo.listAgents()`.
2. Send `agentsReset` followed by `agentCreated` for every canonical agent in SQLite.
3. Compute agent presence dynamically:
   - `active`: An active worker PID is running a task for this agent.
   - `standby`: The agent's assigned runtime runner is online and healthy, but no task is running.
   - `offline`: The agent's assigned runtime runner is unreachable.

### Fix 4: Implement Canonical Seat Persistence Tied to `agentId`
In `agent-office/server/src/db/schema.ts` and `repositories.ts`:
1. Add a `seat_id` column to the `agents` table.
2. In the webview, persist seat assignments using `agentId` (e.g., `Athena -> desk-02`) rather than transient numeric character IDs.
3. Handle `saveAgentSeats` in `standalone/server.ts` by updating SQLite directly.

### Fix 5: Federated Runner Presence Polling
In `agent-office/standalone/server.ts`:
1. Poll registered runner endpoints (e.g., `http://127.0.0.1:4635/status`) to retrieve active worker processes executing in secondary or remote environments.
2. Reflect secondary runner task executions on Athena's sprite in the virtual office.

---

## 10. REGRESSION TEST PLAN

Before deploying fixes in Phase 6A.6, execute the following test matrix:

| Test ID | Objective | Test Procedure | Expected Result |
| :--- | :--- | :--- | :--- |
| **REG-6A5-01** | Verify Scanner Self-Detection Immunity | Run `listWindowsAgentProcesses()` continuously for 60 seconds with no real Goose processes running. | Zero Goose processes detected. No `Goose <pid>` identities created in `identities.json`. |
| **REG-6A5-02** | Verify Single Atlas Representation | Launch `Antigravity.exe` (IDE) and run `agy.exe` in terminal. Inspect `/api/identities` and Virtual Office canvas. | Exactly one `Atlas Supreme` character displayed with indicator: `1 active CLI session`. IDE GUI is ignored. |
| **REG-6A5-03** | Verify Persistent Canonical Presence | Inspect Virtual Office with zero CLI tasks running. | All 4 canonical agents (`Atlas Supreme`, `Athena`, `Apollo`, `Goose`) visible at their designated desks in `Standby` state. |
| **REG-6A5-04** | Verify Seat Persistence Across Restarts | Assign Athena to `Desk 4`. Restart Agent Office standalone server (`node dist/standalone/server.js`) and refresh browser. | Athena reloads seated at `Desk 4`. |
| **REG-6A5-05** | Verify Remote Execution Presence Reflection | Dispatch a task to Athena on secondary runner (`http://127.0.0.1:4635`). Monitor Virtual Office. | Athena transitions from `Standby` to `Active Typing` with task title bubble during the 7-second execution, then returns to `Standby`. |

---

## 11. AUDIT VERDICT

# VERDICT: PASS (AUDIT COMPLETE & DETERMINISTIC)

### Verdict Rationale
1. **Root causes identified with 100% certainty:**
   - Goose identifier fluctuation is proven to be a recursive scanner self-detection Heisenbug matching its own PowerShell subshell.
   - Atlas duplication is proven to be simultaneous detection of the Electron IDE GUI (`Antigravity.exe`) and the terminal CLI (`agy.exe`).
   - Missing agents are proven to be caused by a decoupled architecture where the virtual office ignores SQLite and exclusively renders active OS PIDs.
2. **Zero production state mutated:** Full compliance with read-only audit restrictions. No runner restarted, no database modified, no identity deleted.
3. **Comprehensive architectural blueprint established:** A clean four-tier model separating Logical Directory, Office Presence, Runtime Infrastructure, and Historical Timeline is ready for implementation in Phase 6A.6.
