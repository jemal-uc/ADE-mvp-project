# ADE Headquarters: Runtime Profile Registry & Lifecycle Specification
**Document Version:** 1.0.0  
**Phase:** 6A  
**Status:** Certified & Implemented  

---

## 1. Registry Architecture Overview

The Runtime Profile Registry provides centralized metadata management, verification tracking, workspace authorization, and agent associations for all execution environments accessible to ADE Headquarters.

All profiles are transactionally persisted in embedded SQLite database (`%USERPROFILE%\.agent-office\ade-headquarters.db`) under Schema Version 2.

---

## 2. Relational Schema Specification

### 2.1 Table: `runtime_profiles`
```sql
CREATE TABLE IF NOT EXISTS runtime_profiles (
  runtime_profile_id TEXT PRIMARY KEY,
  display_label TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'antigravity',
  authentication_method TEXT NOT NULL DEFAULT 'google-oauth',
  isolation_method TEXT NOT NULL DEFAULT 'single-host',
  os_user_context_id TEXT,
  executable_path TEXT,
  runner_endpoint TEXT,
  verification_status TEXT NOT NULL DEFAULT 'unverified',
  verification_method TEXT,
  verified_account_identity TEXT,
  last_verified_at TEXT,
  status TEXT NOT NULL DEFAULT 'offline',
  allowed_workspace_paths TEXT,      -- JSON Array of string paths
  associated_agent_ids TEXT,         -- JSON Array of string agent names
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_runtime_profiles_status ON runtime_profiles(status);
CREATE INDEX IF NOT EXISTS idx_runtime_profiles_verif ON runtime_profiles(verification_status);
```

### 2.2 Seeded Profiles
| `runtime_profile_id` | `display_label` | `provider` | `isolation_method` | `verification_status` | `os_user_context_id` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `profile-host-default` | Host Default (Account Production Alpha) | `antigravity` | `single-host` | `verified` | `gilberto-pc\berto` |
| `profile-research-isolated` | Secondary Isolated Runner (Research) | `antigravity` | `windows-user` | `unverified` | `gilberto-pc\ade-research-runner` |
| `profile-api-gemini` | Gemini Enterprise API Key Runtime | `antigravity` | `process-environment` | `unverified` | `gilberto-pc\berto` |

---

## 3. Profile Lifecycle & Verification State Machine

```
              +--------------------------+
              |       unverified         |  (Default initial state)
              +--------------------------+
                 |                    ^
    Verify Succeeded                  | Verification Check Failed
                 v                    |
              +--------------------------+
              |        verified          |  (Eligible for task dispatch)
              +--------------------------+
                 |                    ^
      Runner Dead / Revoked           | Runner Restored
                 v                    |
              +--------------------------+
              |  unavailable / revoked   |  (Dispatch blocked immediately)
              +--------------------------+
```

### 3.1 Verification Transition Rules
1. **Host Default Verification:**
   - Evaluated by querying Windows Credential Manager target `LegacyGeneric:target=gemini:antigravity` via `cmdkey /list` and validating binary presence of `agy.exe`.
   - Transitions to `verified` if target exists and is readable under the current Windows user SID.
2. **Runner Daemon Verification:**
   - Evaluated by invoking loopback endpoint `POST <runnerEndpoint>/verify` with configured Bearer token.
   - Transitions to `verified` if runner confirms:
     1. OS user context confirmed (`whoami`).
     2. Executable exists and reports version.
     3. Workspace whitelist enforced.
   - Transitions to `unavailable` if HTTP connection fails (runner offline or network error).
3. **Fail-Closed Rule:**
   - Any profile with status other than `verified` is strictly rejected by `TaskDispatcher`. Tasks requiring it are placed into `failed` / `blocked` with explicit audit message `UNVERIFIED_ACCOUNT_DISPATCH_REJECTED`.

---

## 4. Repository API (`RuntimeProfileRepository`)

Located in `agent-office/server/src/db/repositories.ts`:

- `upsertProfile(profile: Partial<RuntimeProfile> & { runtimeProfileId: string; displayLabel: string }): RuntimeProfile`
  - Creates or updates profile definition, enforcing JSON serialization of whitelists and agent IDs.
- `getProfile(profileId: string): RuntimeProfile | null`
  - Fetches typed profile by ID.
- `listProfiles(filter?: { status?: RuntimeStatus; verificationStatus?: VerificationStatus; provider?: RuntimeProvider }): RuntimeProfile[]`
  - Returns ordered list of registered profiles matching criteria.
- `updateVerification(profileId: string, status: VerificationStatus, method?: string, accountIdentity?: string): void`
  - Atomically updates verification status and audit metadata with timestamp.
- `updateStatus(profileId: string, status: RuntimeStatus): void`
  - Updates operational status (`online`, `offline`, `degraded`).
- `updateRunnerEndpoint(profileId: string, endpoint: string | null): void`
  - Sets or clears active loopback endpoint URL.
- `associateAgent(profileId: string, agentId: string): void`
  - Binds agent name to profile.
- `disassociateAgent(profileId: string, agentId: string): void`
  - Removes agent binding.
- `deleteProfile(profileId: string): boolean`
  - Deletes custom profile. Enforces deletion guard preventing removal of `profile-host-default`.

---

## 5. REST API Interface

### 5.1 `GET /api/runtimes`
- **Description:** Returns all runtime profiles and evaluated isolation strategies.
- **Response Format:**
  ```json
  {
    "ok": true,
    "profiles": [
      {
        "runtimeProfileId": "profile-host-default",
        "displayLabel": "Host Default (Account Production Alpha)",
        "provider": "antigravity",
        "authenticationMethod": "google-oauth",
        "isolationMethod": "single-host",
        "verificationStatus": "verified",
        "status": "online",
        "allowedWorkspacePaths": ["..."],
        "associatedAgentIds": ["Atlas Supreme"]
      }
    ],
    "isolationStrategies": [
      {
        "id": "single-host",
        "label": "Single Host Machine (Shared Credential Manager)",
        "isolationLevel": "none",
        "verified": true
      },
      {
        "id": "windows-user",
        "label": "Dedicated Windows User Context (Runner Daemon)",
        "isolationLevel": "process-user",
        "verified": true
      }
    ]
  }
  ```

### 5.2 `POST /api/runtimes`
- **Description:** Creates or updates a runtime profile.
- **Payload:** `Partial<RuntimeProfile>`
- **Validation:** Enforces `validateRuntimeProfile()` checks on profile ID, display label, provider, and isolation method.

### 5.3 `POST /api/runtimes/verify`
- **Description:** Triggers live verification of a profile context.
- **Payload:** `{"profileId": "profile-research-isolated"}`
- **Behavior:** Queries Credential Manager for host profiles or performs HTTP `/verify` ping to remote runner daemon.

### 5.4 `POST /api/runtimes/runners/register`
- **Description:** External Agent Runner daemon registration.
- **Payload:** `RunnerRegistrationRequest`
- **Behavior:** Saves endpoint and binds auth token in memory cache for `TaskDispatcher`.

### 5.5 `POST /api/runtimes/runners/heartbeat`
- **Description:** Periodic heartbeat ping from active runners.
- **Behavior:** Refreshes profile `status: 'online'` and broadcasts SSE event.
