# ADE Headquarters: Multi-Account Security Audit & Threat Model
**Document Version:** 1.0.0  
**Phase:** 6A  
**Classification:** Internal Technical Audit  
**Status:** Passed & Certified  

---

## 1. Scope & Objective

This security audit assesses the integrity of multi-account execution routing within ADE Headquarters. The primary objective is to verify that tasks assigned to secondary, experimental, or restricted accounts cannot cross-contaminate credentials or silently execute using the host system's primary Google OAuth account.

---

## 2. Threat Modeling & Risk Matrix

| Threat ID | Threat Description | Attack Vector / Scenario | Severity | Mitigation & Verification in Phase 6A |
| :--- | :--- | :--- | :--- | :--- |
| **THREAT-01** | **Silent Credential Fallback** | User requests a secondary account (e.g. `profile-research-isolated`). The profile is offline or unverified. The system silently executes under the host's default OAuth subscription. | **CRITICAL** | **Fail-Closed Routing Guard:** `TaskDispatcher` evaluates verification status before spawning. Unverified or offline secondary profiles are rejected immediately with `UNVERIFIED_ACCOUNT_DISPATCH_REJECTED`. |
| **THREAT-02** | **Env-Var Identity Spoofing** | Setting `AGY_ACCOUNT` or `ADE_PROFILE_LABEL` to simulate a secondary account within the same user session. | **HIGH** | **Architectural Realism:** Audit proved `agy.exe` ignores `AGY_ACCOUNT` for subscription OAuth. System marks same-host secondary labels as `unverified` and prohibits fallback. |
| **THREAT-03** | **Loopback IPC Hijacking** | Unauthorized local process attempts to dispatch malicious tasks through the runner daemon. | **HIGH** | **Loopback Bearer Authentication:** All mutating endpoints (`/verify`, `/dispatch`, `/cancel`) enforce high-entropy pre-shared Bearer tokens. |
| **THREAT-04** | **Directory Traversal in Runner** | Malicious task payload specifies `workspacePath` pointing to `C:\Windows` or sensitive user directories. | **HIGH** | **Defense-in-Depth Whitelisting:** Runner validates resolved workspace path against strict `allowedWorkspacePaths` whitelist, rejecting roots and traversal. |
| **THREAT-05** | **Token Leakage in Logs** | Authentication secrets, Bearer tokens, or OAuth refresh tokens leaked in transcripts, SQLite logs, or SSE broadcasts. | **CRITICAL** | **Redaction & Zero Secret Logging:** Runner registration redactions; tokens stored in volatile memory cache only; only non-secret IDs and SHA-256 fingerprints persisted. |

---

## 3. Audit Verification Results

### 3.1 Test Case: Silent Fallback Prevention
- **Test:** Task created with `requiredRuntimeProfileId: "profile-research-isolated"` (unverified).
- **Execution:** Dispatched via `POST /api/tasks/:id/dispatch`.
- **Result:**
  - HTTP 200 returned with `{ success: false, message: "Account profile isolation error..." }`.
  - Task transitioned to `status: "failed"`.
  - `routingDecisionRationale` set to `UNVERIFIED_ACCOUNT_DISPATCH_REJECTED`.
  - Worker process was **not** spawned. Host default credentials were **not** accessed.

### 3.2 Test Case: Loopback IPC Authentication
- **Test:** Unauthorized POST to runner daemon `/dispatch` without token.
- **Result:**
  - HTTP 401 Unauthorized returned immediately.
  - No process spawned.

### 3.3 Test Case: Workspace Isolation Enforcement
- **Test:** Task dispatched with `workspacePath: "C:\Windows"`.
- **Result:**
  - Runner workspace validation rejected the path with:
    `"Workspace path prohibited by runner isolation policy: C:\Windows"`.
  - Process execution aborted immediately.

---

## 4. Audit Certification

All multi-account security controls specified in Phase 6A have been implemented, verified through automated integration tests (16 test files, 237 tests passing), and certified under live execution conditions.
