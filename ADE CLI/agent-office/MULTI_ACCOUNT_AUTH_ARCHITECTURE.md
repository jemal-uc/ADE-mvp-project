# ADE Headquarters: Multi-Account Authentication & Isolation Architecture
**Document Version:** 1.0.0  
**Phase:** 6A (Multi-Account Runtime Isolation & Authentication Management)  
**Status:** Certified & Implemented  
**Author:** Principal Windows Infrastructure Architect, AI Runtime Integration Engineer & Security Architect  

---

## 1. Executive Summary

As ADE Headquarters evolves from a single-agent orchestrator into an enterprise multi-agent organization, agent workloads require segregation across distinct authenticated contexts. In typical enterprise and research environments, different agents manage distinct subscriptions, GCP projects, cloud quotas, or permission tiers (e.g. Account Production Alpha vs. Secondary Research Runner vs. Enterprise API Key).

Phase 6A provides the architectural foundation, process isolation boundaries, loopback IPC daemon protocol, and fail-closed dispatcher routing to execute tasks across multiple authenticated identities without silently falling back to host default credentials.

```
+---------------------------------------------------------------------------------------------------+
|                                  ADE HEADQUARTERS CENTRAL SERVER                                  |
|                                    (http://127.0.0.1:4627)                                        |
|                                                                                                   |
|  +---------------------------+   +-----------------------------+   +---------------------------+  |
|  |    TaskCommandCenter      |   |        TaskManager          |   |  RuntimeProfileRepository |  |
|  |   (requiredProfileId)     |-->|    (Lifecycle Governance)   |-->|   (SQLite Schema v2)      |  |
|  +---------------------------+   +-----------------------------+   +---------------------------+  |
|                                                |                                                  |
|                                  +-----------------------------+                                  |
|                                  |       TaskDispatcher        |                                  |
|                                  |  (Fail-Closed Policy Guard) |                                  |
|                                  +-----------------------------+                                  |
|                                         /               \                                         |
|                                        /                 \                                        |
+---------------------------------------/-------------------\---------------------------------------+
                                       /                     \
                   [Local Process Spawn]                      [Loopback HTTP IPC / Token Auth]
                                     /                         \
                                    v                           v
+------------------------------------------+    +------------------------------------------+
|          SINGLE-HOST ENVIRONMENT         |    |       ISOLATED WINDOWS USER CONTEXT      |
|        Host User: gilberto-pc\berto      |    |    Runner User: gilberto-pc\runner-user  |
|                                          |    |                                          |
|  +------------------------------------+  |    |  +------------------------------------+  |
|  | Windows Credential Manager:        |  |    |  | Windows Credential Manager:        |  |
|  | gemini:antigravity (Default OAuth) |  |    |  | gemini:antigravity (Research OAuth)|  |
|  +------------------------------------+  |    |  +------------------------------------+  |
|                   |                      |    |                   |                      |
|                   v                      |    |                   v                      |
|  +------------------------------------+  |    |  +------------------------------------+  |
|  | CLI Worker (agy.exe)               |  |    |  | AgentRunnerDaemon (127.0.0.1:4630) |  |
|  | Output: Local Scratch A            |  |    |  | CLI Worker (agy.exe)               |  |
|  +------------------------------------+  |    |  | Output: Isolated Scratch B         |  |
|                                          |    |  +------------------------------------+  |
+------------------------------------------+    +------------------------------------------+
```

---

## 2. Deep Authentication Audit of Antigravity CLI (v1.5.16)

Before designing the isolation architecture, an exhaustive binary, runtime, and credential audit was conducted on the installed Antigravity CLI (`agy.exe`).

### 2.1 Binary & Environment Findings
- **Installed Binary Path:** `C:\Users\berto\AppData\Local\agy\bin\agy.exe`
- **Reported CLI Version:** `1.5.16`
- **Published CLI Flags:**
  - `--sandbox`: Runs execution within least-privilege sandbox.
  - `--dangerously-skip-permissions`: Skips confirmation prompts when pre-authorized.
  - `--print` / `-p`: Direct query input for worker execution.
  - `--output-format`: Formats outputs (`text`, `json`, `stream`).
  - `--settings`: Custom settings path.
- **Absence of Per-Invocation Subscription Flags:**  
  There is **no** command-line flag such as `--account <email>` or `--profile <name>` that switches the core Google subscription identity dynamically per command invocation.

### 2.2 Windows Credential Manager & DPAPI Analysis
- Windows Credential Manager target lookup:
  ```powershell
  cmdkey /list | Select-String "antigravity"
  # Target: LegacyGeneric:target=gemini:antigravity
  # Type: Generic
  # User: antigravity
  ```
- **DPAPI Scope:** Windows Credential Manager generic targets are encrypted using the Windows Data Protection API (DPAPI). The master key for DPAPI is tied to the **Windows User Security Identifier (SID)** (`S-1-5-21-2888991128-1713340394-1061009579-1001`).
- **Singleton Constraint:** Any two processes running under the same Windows User account will query the exact same Windows Credential Manager credential target `gemini:antigravity`.

### 2.3 Environmental Variables Investigation
Binary string extraction on `agy.exe` identified several environment variables:
1. `AGY_ACCOUNT`: Setting `$env:AGY_ACCOUNT = "arbitrary"` does **not** switch LLM subscription credentials. In `agy`, `AGY_ACCOUNT` is scoped exclusively to connected plugin CLI credentials (e.g., `list_plugin_accounts` in Marketplace plugins), not core LLM OAuth subscription authentication.
2. `ANTIGRAVITY_APP_DATA_DIR`: Setting `$env:ANTIGRAVITY_APP_DATA_DIR` isolates transcripts and logs, but does **not** alter the Windows Credential Manager target, which remains singleton under the host user.
3. `GEMINI_API_KEY`: Can override OAuth subscription by utilizing direct API key billing, falling under Strategy D.

---

## 3. Comparative Evaluation of 4 Isolation Strategies

| Strategy | Architecture Description | Security Boundary | Multi-Account Viability | Verification Status |
| :--- | :--- | :--- | :--- | :--- |
| **Strategy A: Native CLI Token Profiles** | Per-command flag or profile directory argument passed to `agy.exe`. | None (single process space). | **Unsupported.** `agy` v1.5.16 lacks per-command subscription flags. | Proved unsupported by audit. |
| **Strategy B: Dedicated Windows User Context (Runner Daemon)** | Running a separate OS process/daemon under a dedicated Windows user (`net user /add`) with independent DPAPI & Credential Manager. | OS Security Identifier (SID) + DPAPI partition. | **Fully Viable.** True credential isolation without virtualization overhead. | **Implemented & Verified in Phase 6A.** |
| **Strategy C: Isolated Virtual Machine / WSL2 Context** | Hyper-V, Windows Sandbox, or WSL2 container executing runner daemon. | Hypervisor / Hardware virtualization. | **Fully Viable.** Strongest boundary, but higher RAM/CPU startup overhead. | Architecture defined; compatible with Runner protocol. |
| **Strategy D: Supported API Key / ADC Environment Isolation** | Per-execution environment injection (`GEMINI_API_KEY`, `AGY_ADC_AUTH`). | Process environment variable table. | **Viable for API keys.** Does not support Google subscription tier accounts. | Supported for API key profiles. |

---

## 4. Architectural Components

### 4.1 Schema v2: Runtime Profile Registry
Defined in `agent-office/shared/runtime.ts` and `agent-office/server/src/db/schema.ts`:
- Table `runtime_profiles` maintains:
  - `runtime_profile_id`: Primary key (e.g. `profile-host-default`, `profile-research-isolated`).
  - `display_label`: Human-readable identifier.
  - `provider`: `antigravity`, `goose`, `codex`, `claude`.
  - `authentication_method`: `google-oauth`, `gemini-enterprise`, `gemini-api-key`, `adc`.
  - `isolation_method`: `single-host`, `windows-user`, `virtual-machine`, `process-environment`.
  - `os_user_context_id`: Verified OS user context (`hostname\username`).
  - `verification_status`: `verified`, `unverified`, `unavailable`, `revoked`.
  - `verification_method`: Cryptographic or OS proof mechanism.
  - `status`: `online`, `offline`, `degraded`.
  - `allowed_workspace_paths`: Whitelist of permitted execution workspaces.
  - `associated_agent_ids`: Agents authorized to bind to this profile.

### 4.2 Independent Agent Runner Daemon (`agentRunner.ts`)
The Agent Runner daemon runs as an independent process or Windows Service within an isolated context:
- **Binding:** Loopback only (`127.0.0.1:<port>`).
- **Security:** Pre-shared Bearer token authentication required on all mutating endpoints (`/verify`, `/dispatch`, `/cancel`).
- **Endpoints:**
  - `GET /health` or `GET /ping`: Diagnostic health, uptime, active tasks, OS user context.
  - `POST /verify`: Verifies local CLI executable presence, version, and execution capability without leaking secrets.
  - `POST /dispatch`: Receives task instruction, validates workspace path against whitelist, executes worker process within its user context, captures worker PID, duration, artifacts, and exit code.
  - `POST /cancel`: Aborts active execution by ID.
- **Heartbeat & Self-Registration:** Registers with Agent Office upon startup and sends periodic status heartbeats.

### 4.3 Fail-Closed Dispatcher Routing (`TaskDispatcher.ts`)
The `TaskDispatcher` evaluates task requirements prior to launching any process:
1. Resolves `task.requiredRuntimeProfileId` or agent profile binding.
2. If profile is not found in `runtimeRepo`: **Halt.** Transition task to `failed` / `blocked` with `UNVERIFIED_ACCOUNT_DISPATCH_REJECTED`.
3. If profile `verificationStatus !== 'verified'`: **Halt.** Silently falling back to `profile-host-default` is permanently prohibited by security policy.
4. If profile has `runnerEndpoint`: Routes execution over loopback HTTP IPC to the verified runner daemon.
5. If profile is `profile-host-default`: Spawns local process under audited host context.
6. Records `boundRuntimeProfileId` and `routingDecisionRationale` in SQLite transactional log.

---

## 5. Summary of Guarantees

1. **Zero Silent Fallbacks:** An unverified secondary profile request will never execute under the primary host's Google subscription.
2. **Deterministic Context Proof:** Every execution explicitly records its operating system context (`osUserContextId`), worker PID, and bound profile ID.
3. **Defense-in-Depth Workspace Whitelisting:** Runners enforce path boundaries to prevent traversal beyond authorized workspaces.
4. **Token Confidentiality:** Bearer tokens and credentials are never emitted in plaintext logs or transcripts.
