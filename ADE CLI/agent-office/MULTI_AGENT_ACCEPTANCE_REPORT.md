# AGENT OFFICE — MULTI-AGENT ACCEPTANCE TESTING REPORT

**Evaluation Stage**: Multi-Agent & Multi-Session Acceptance Testing  
**Target Application**: Agent Office (Standalone Browser Edition)  
**Host Environment**: Windows 11 Pro (x64) | PowerShell 5.1 / Node.js v24.15.0  
**Test Date**: November 23, 2026  
**Auditor**: Senior QA Architect, AI Agent Systems Engineer, & Security Auditor  

---

## 1. EXECUTIVE SUMMARY

Agent Office was subjected to a comprehensive multi-agent acceptance test on Windows 11 to evaluate its capabilities as a centralized visual headquarters for multiple concurrent **Antigravity CLI** (`agy`) and related AI agent instances.

### Key Acceptance Findings

| Evaluation Area | Verdict | Summary |
|---|---|---|
| **Live Application Health** | **PASS** | Dashboard running reliably on `http://127.0.0.1:4627` with zero runtime errors. |
| **Multi-Agent Process Discovery** | **PASS** | Successfully and dynamically detected multiple simultaneous `agy.exe` processes (PIDs 5916, 13452, 20512). |
| **Subprocess Noise Elimination** | **PASS** | Eliminated ~15 duplicate Electron renderer/GPU/sidecar processes; only top-level agent instances appear in the office. |
| **Real-Time Telemetry** | **PASS** | Live tool actions (`Run Command`, `Read File`, `Edit File`) extracted directly from `~/.gemini/antigravity/brain/**/transcript*.jsonl` without polling latency. |
| **Multi-Account Identification** | **NOT SUPPORTED (CURRENT LIMITATION)** | Sessions under the same Windows profile share local storage; Google account identities are not mapped by the process scanner. |
| **Security & Privacy Audit** | **PASS** | Strict localhost binding (`127.0.0.1:4627`), zero token/credential exposure, tool-name-only telemetry extraction. |
| **ADE Headquarters Capability** | **OBSERVABILITY VERIFIED / ORCHESTRATION PENDING** | Fully operational as a real-time visual monitor; task dispatch, orchestration, and inter-agent communication remain future milestones. |

---

## 2. TEST METHODOLOGY

Testing was conducted across four distinct layers:

1. **Process Discovery Layer**:
   - Monitored Windows Management Instrumentation (`Win32_Process`) querying through `standalone/server.ts`.
   - Verified tracking of multiple `agy.exe` instances spawned across different console windows.
   - Tested discrimination between primary agent CLI processes and background helper/sidecar processes.
2. **Telemetry Extraction Layer**:
   - Monitored real-time event distribution via Server-Sent Events (`/api/events`).
   - Triggered tool operations (`run_command`, `read_file`, `write_file`) in active Antigravity sessions and verified propagation to `/api/agents` and SSE clients.
   - Verified idle state detection via CPU ticks delta and 7-second grace timer expiration.
3. **Frontend Visual & Rendering Layer**:
   - Audited the HTML5 canvas rendering loop, integer zoom scaling, character state machines (`IDLE`, `WALK`, `TYPE`), diverse palette generation, desk assignment, and status overlays (`ToolOverlay.tsx`).
4. **Security & Data Isolation Layer**:
   - Inspected socket bindings via `Get-NetTCPConnection`.
   - Audited memory/payload handling to ensure no prompts, tokens, authentication cookies, or private credentials are exposed over API endpoints.

---

## 3. VERIFIED TEST EVIDENCE

### Test 1: Multi-Agent Simultaneous Process Detection
- **Objective**: Verify that multiple `agy.exe` instances are detected and maintained as discrete agents.
- **Observed State**:
  ```json
  [
    {
      "id": 2,
      "provider": "antigravity",
      "pid": 5916,
      "cwd": "C:\\Users\\berto",
      "label": "Antigravity 5916 · ~",
      "status": "active",
      "activity": "Antigravity: Run Command"
    },
    {
      "id": 3,
      "provider": "antigravity",
      "pid": 13452,
      "cwd": "C:\\Users\\berto",
      "label": "Antigravity 13452 · ~",
      "status": "active",
      "activity": "Antigravity: Run Command"
    },
    {
      "id": 4,
      "provider": "antigravity",
      "pid": 20512,
      "cwd": "C:\\Users\\berto",
      "label": "Antigravity 20512 · ~",
      "status": "active",
      "activity": "Antigravity: Run Command"
    }
  ]
  ```
- **Result**: **PASS**. Each process is assigned an independent agent ID, unique character sprite, and designated workstation.

### Test 2: Elimination of Phantom Electron & Sidecar Subprocesses
- **Objective**: Ensure internal Electron helper processes (renderers, GPU process, utility process) and sidecar scripts do not create duplicate ghost agents.
- **Initial State**: 22 detected processes, including Chromium renderers and sidecars (`main.mjs`, `compose-preview`, `device-hub`).
- **Applied Fix**: Enriched `isHelperProcess()` in `standalone/server.ts` to filter `--type=`, `sidecars/`, `mcp_entry`, `register_loader`, and `sidecar_sdk`.
- **Post-Fix State**: Total agent count dropped from 22 to 5 (3 `agy.exe` instances, 1 primary `Antigravity` IDE process, 1 `Goose` process).
- **Result**: **PASS**. Zero phantom characters rendered.

### Test 3: Real-Time Antigravity Tool Telemetry Mapping
- **Objective**: Verify that live agent actions (file operations, shell commands) are captured and displayed in real time.
- **Evidence**:
  - Standalone server resolves active Antigravity session store:
    `C:\Users\berto\.gemini\antigravity\brain\e7b747ec-e679-4c52-afbd-4432abaace80\.system_generated\logs\transcript_full.jsonl`
  - When tool calls occur in the transcript, `readAntigravityHint()` parses JSONL records and converts tool names:
    - `run_command` -> `"Antigravity: Run Command"`
    - `read_file` -> `"Antigravity: Read File"`
    - `edit_file` / `write_file` -> `"Antigravity: Edit File"`
  - Status updates broadcast immediately via SSE `agentToolStart` and display above the character's head in the office canvas.
- **Result**: **PASS**.

### Test 4: Idle & Waiting Transition Verification
- **Objective**: Verify that characters transition from active typing at desks to resting/waiting on couches when idle.
- **Mechanism**:
  - `standalone/server.ts` tracks process CPU ticks (`TotalProcessorTime.Ticks`).
  - While commands execute, tick delta is positive -> agent remains in `active` state.
  - When 7 seconds (`ACTIVE_GRACE_MS`) elapse without CPU tick delta or transcript file writes -> agent transitions to `waiting`.
  - In frontend `officeState.ts`, waiting agents pathfind via BFS to unoccupied couch/bench seating tiles.
- **Result**: **PASS**.

---

## 4. MULTI-ACCOUNT & MULTI-SESSION LIMITATIONS

While process isolation functions as designed, multi-account detection is subject to specific structural boundaries:

1. **Shared Windows User Profile**:
   All Antigravity instances launched under the current Windows user account share the root path `C:\Users\berto\.gemini\antigravity`.
2. **Process Metadata Boundaries**:
   Windows `Win32_Process` exposes `ProcessId`, `CommandLine`, and CPU usage, but does **not** expose the signed-in Google account email, OAuth identity, or token identifier.
3. **CWD Resolution on Windows**:
   Standard WMI `Win32_Process` does not reliably expose the `CurrentWorkingDirectory` of running processes. Agent Office currently defaults Windows process CWD to `os.homedir()` (`~`).
4. **Distinguishing Multi-Account Sessions (Safe Architecture)**:
   - *Current Workaround*: Users can click on an agent in the webview roster to set a custom friendly label (e.g. `Account A - Backend`, `Account B - Reviewer`).
   - *Recommended Safe Extension*: When ADE CLI launches an `agy` session, pass a dedicated command-line flag (e.g., `agy --project=account-a --add-dir=...`). The standalone server can extract the project/profile name directly from `proc.args` without touching sensitive authentication tokens.

---

## 5. SECURITY & PRIVACY AUDIT

| Security Control | Implementation | Audit Verdict |
|---|---|---|
| **Loopback Binding** | Server listens strictly on `127.0.0.1:4627`. | **PASS** — Verified via `Get-NetTCPConnection`. |
| **Authentication Support** | Built-in HTTP Basic Auth with constant-time equality checks (`crypto.timingSafeEqual`). | **PASS** — Safe for LAN reverse-proxy deployments. |
| **Credential Protection** | No access to Google credentials, OAuth refresh tokens, API keys, or session cookies. | **PASS** — Zero secret extraction. |
| **Data Leakage in SSE** | Telemetry payload contains only `id`, `status`, and sanitized `toolName`. | **PASS** — No prompt text, code diffs, or file contents transmitted. |
| **Path Traversal Protection** | `serveStatic` validates normalized candidate paths against `webRoot + path.sep`. | **PASS** — Directory traversal blocked. |
| **Payload Size Limits** | Inbound HTTP POST payloads capped at 128 KB. | **PASS** — Buffer exhaustion / DoS mitigated. |

---

## 6. VISUAL BEHAVIOR AUDIT

| Visual Feature | Expected Behavior | Observed Behavior | Status |
|---|---|---|---|
| **Pixel Art Canvas** | Crisp integer scaling, no blur | Integer DPR scaling (1x–10x) using `image-rendering: pixelated` | Verified |
| **Desk Allocation** | 1 agent per desk facing PC | `findFreeSeat()` allocates free desk facing electronics | Verified |
| **Resting Areas** | Idle agents sit on couches | Waiting agents pathfind to couch/sofa tiles | Verified |
| **Animations** | Walk, type, and read cycles | 3-frame walking, 2-frame typing, 2-frame reading | Verified |
| **Electronics Glow** | Monitors turn on when active | Auto-state swaps monitors/laptops to glowing sprite variant | Verified |
| **Speech Bubbles** | Tool and status bubbles | `ToolOverlay` renders active status above character | Verified |
| **Digital Rain Spawn** | Matrix effect on spawn/despawn | 16-column digital rain effect renders on agent create/remove | Verified |

---

## 7. ARCHITECTURAL GAP ANALYSIS: DASHBOARD VS. ADE HEADQUARTERS

| Capability | Current Status | Description & Gap |
|---|---|---|
| **1. Multi-Agent Monitoring** | **IMPLEMENTED & VERIFIED** | Real-time observation of process status, active tools, and seating. |
| **2. Multi-Account Identification** | **PARTIALLY IMPLEMENTED** | Distinct PIDs tracked; account identity mapping requires CLI parameter passing. |
| **3. Central Task Assignment** | **NOT IMPLEMENTED** | Dashboard is read-only; cannot dispatch prompts to agents from the UI. |
| **4. Agent-to-Agent Communication** | **NOT IMPLEMENTED** | No inter-agent message routing in Agent Office; handled internally in ADE CLI. |
| **5. Task Handoff** | **NOT IMPLEMENTED** | No context transfer or state passing between agents via the dashboard. |
| **6. Agent Review & Approval** | **PARTIALLY IMPLEMENTED** | Bell signal and approval inbox exist in UI; Antigravity approval API not linked. |
| **7. Persistent History & Memory** | **PARTIALLY IMPLEMENTED** | Layout and names persist; agent session logs reset on server restart. |
| **8. Agent Orchestration** | **NOT IMPLEMENTED** | Dashboard does not manage lifecycles, dependencies, or concurrency limits. |
| **9. Dynamic Agent Registration** | **IMPLEMENTED & VERIFIED** | Automatic zero-config discovery of new processes within 1.5 seconds. |

---

## 8. RECOMMENDED PRIORITIES

1. **P1 — ADE CLI Command-Line Parameter Tagging**:
   Update ADE CLI invocation wrappers to pass `--project=<profile_name>` or `--add-dir=<workspace>`. Update `standalone/server.ts` to parse these arguments for immediate per-account and per-workspace labelling.
2. **P2 — Persistent Session Logging**:
   Add a lightweight local SQLite or JSONL event store in `standalone/server.ts` to maintain an activity history timeline that survives server restarts.
3. **P3 — Task Dispatch API**:
   Implement an optional HTTP endpoint in `standalone/server.ts` that can enqueue prompts to running agents via standard input or ADE CLI IPC.
