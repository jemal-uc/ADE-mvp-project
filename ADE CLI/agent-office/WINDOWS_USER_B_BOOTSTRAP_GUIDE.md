# ADE Headquarters — Phase 6A.1: Windows User B Bootstrap & Multi-Account Isolation Guide (Hardened)

## 1. Architectural Foundations & The Windows DPAPI Boundary

In Windows 11, process isolation and credential protection are anchored in the **Data Protection API (DPAPI)** and the **Windows Credential Manager**.

### The Single-User Credential Constraint
Google Antigravity CLI (`agy.exe`) persists its OAuth access tokens, refresh tokens, and subscription tier identities inside Windows Credential Manager under the target key:
```
LegacyGeneric:target=gemini:antigravity
```
Because DPAPI derives its master encryption key directly from the logged-in Windows User Security Identifier (**SID**):
- **Every process running under `gilberto-pc\berto`** (SID: `S-1-5-21-2888991128-1713340394-1061009579-1001`) shares the identical Windows Credential Manager database located at `%APPDATA%\Microsoft\Credentials`.
- Spawning a second worker process or Node.js thread under the same Windows account—even with custom environment variables or distinct listening ports—will **always read the host's credentials** (`host-operator@example.com`).
- Simulating accounts via Node mock strings does **not** provide cryptographic or organizational isolation.

### The NTFS User Profile Permission Boundary
By default, Windows user directories (`C:\Users\<username>`) strictly permit access only to that specific user, `SYSTEM`, and `Administrators`. Standard users cannot read or execute binaries located inside another user's profile (`C:\Users\berto\AppData\Local\...` or `C:\Users\berto\Downloads\...`).

To prevent `Access Denied (0x80070005)` errors without compromising the host user's security, ADE Headquarters decouples the secondary runner into a dedicated shared directory:
```
C:\ADE-Isolated-Workspace\
├── bin\agy.exe              <-- Dedicated executable for isolated user
├── runner\startRunner.js    <-- Self-contained runner daemon bundle
├── start-secondary-runner.bat
└── start-secondary-runner.ps1
```

### The Two-User Security Model
```
+-------------------------------------------------------------------------------------------------------+
|                                    WINDOWS 11 OS (GILBERTO-PC)                                       |
+-------------------------------------------------------------------------------------------------------+
|  HOST WINDOWS USER (gilberto-pc\berto)               |  SECONDARY RUNNER USER (ade-research-runner)  |
|  SID: S-1-5-21-2888991128-1713340394-1061009579-1001 |  SID: S-1-5-21-2888991128-... (Unique SID)    |
|                                                      |                                               |
|  +------------------------------------------------+  |  +------------------------------------------+ |
|  | Agent Office Standalone Server (Port 4627)     |  |  | Agent Runner Daemon (Port 4635)          | |
|  | - SQLite DB (%USERPROFILE%\.agent-office\...)  |  |  | - Location: C:\ADE-Isolated-Workspace    | |
|  | - TaskManager & TaskDispatcher (Fail-Closed)   |  |  | - Executable: bin\agy.exe                | |
|  | - RuntimeProfile: profile-host-default         |  |  | - Subprocess Execution (agy.exe)         | |
|  +------------------------------------------------+  |  | - RuntimeProfile: profile-research-is... | |
|                         |                            |  +------------------------------------------+ |
|                         v                            |                       ^                       |
|  +------------------------------------------------+  |                       | Loopback HTTP         |
|  | Windows Credential Manager (DPAPI User A)      |  |                       | Bearer Auth           |
|  | Target: gemini:antigravity                     |  |                       v                       |
|  | Identity: host-operator@example.com                   |  |  +------------------------------------------+ |
|  | (Host Production / Executive Subscription)    |  |  | Windows Credential Manager (DPAPI User B)| |
|  +------------------------------------------------+  |  | Target: gemini:antigravity               | |
|                                                      |  | Identity: research-account@gmail.com     | |
|                                                      |  | (Secondary Research Subscription)        | |
|                                                      |  +------------------------------------------+ |
+-------------------------------------------------------------------------------------------------------+
```

---

## 2. Host Audit Findings (User A)

- **OS User**: `gilberto-pc\berto`
- **User SID**: `S-1-5-21-2888991128-1713340394-1061009579-1001`
- **Principal Source**: `MicrosoftAccount`
- **Installed Antigravity Executable**: `C:\Users\berto\AppData\Local\agy\bin\agy.exe` (Version `1.5.16`)
- **Credential Target**: `LegacyGeneric:target=gemini:antigravity`
- **Verified Identity**: `host-operator@example.com`
- **Runtime Profile ID**: `profile-host-default`

---

## 3. Step-by-Step Operator Bootstrap Procedure

Follow these 4 steps to bootstrap the secondary Windows user and link your secondary Google account.

### Step 1: Create the Local Windows User & Stage Binaries (Run as Administrator)

Open an **elevated PowerShell console** (right-click PowerShell -> *Run as Administrator*) and execute:

```powershell
& "C:\Users\berto\Downloads\Portofolio\ADE CLI\agent-office\scripts\bootstrap-secondary-user.ps1"
```

*What this script does:*
1. Checks for Administrator elevation.
2. Checks if `ade-research-runner` already exists (safe idempotent check; never changes existing passwords or accounts).
3. Prompts for a new password via `Read-Host -AsSecureString` (never logs or echoes the password).
4. Creates `ade-research-runner` and adds it to the standard `Users` group.
5. Creates `C:\ADE-Isolated-Workspace` with explicit minimal ACLs:
   - `Administrators`: FullControl
   - `berto`: FullControl
   - `ade-research-runner`: Modify (read, write, execute within workspace)
6. Stages `agy.exe` into `C:\ADE-Isolated-Workspace\bin\agy.exe` and `startRunner.js` into `C:\ADE-Isolated-Workspace\runner\startRunner.js`.

---

### Step 2: Initial Interactive Logon (DPAPI Master Key Generation)

1. Press `Win + L` to lock Windows, or click the Windows Start button -> user avatar -> **Switch User**.
2. Select **`ade-research-runner`**.
3. Sign in with the password configured in Step 1.
4. Allow Windows to finish the initial profile setup. This establishes `C:\Users\ade-research-runner\` and initializes the user's isolated DPAPI master key.

---

### Step 3: Authenticate the Secondary Google Account

> **IMPORTANT**: `agy auth login` is **not** a valid CLI command in Antigravity CLI v1.5.16. 
> Authentication is initiated simply by launching `agy.exe` in interactive mode.

Inside the `ade-research-runner` desktop session:

1. Open PowerShell or Command Prompt.
2. Run:
   ```cmd
   "C:\ADE-Isolated-Workspace\bin\agy.exe"
   ```
3. Because no credentials exist in this user's Credential Manager, Antigravity CLI will automatically display an interactive login prompt in the terminal and launch your default web browser for Google OAuth sign-in.
4. **Sign in with your secondary Google account** (e.g. your secondary workspace or research Google account).
5. Once signed in, exit the interactive CLI session by typing `/exit` or pressing `Ctrl+D Ctrl+D`.
6. Confirm that the credential was stored into this user's isolated Credential Manager:
   ```cmd
   cmdkey /list | findstr gemini
   ```
   *Expected output:*
   ```
   Target: LegacyGeneric:target=gemini:antigravity
   ```

---

### Step 4: Launch the Secondary Runner Daemon

Inside the `ade-research-runner` session, run either of the identical launchers:

```cmd
"C:\ADE-Isolated-Workspace\runner\start-secondary-runner.bat"
```
*(or from root: `"C:\ADE-Isolated-Workspace\start-secondary-runner.bat"`)*

*Expected output in console:*
```
======================================================================
 ADE AGENT RUNNER DAEMON (Phase 6A: Isolated Context)
======================================================================
User Context:   GILBERTO-PC\ade-research-runner
Target Profile: profile-research-isolated
Runner Port:    4635
Loopback URL:   http://127.0.0.1:4635
Agent Office:   http://127.0.0.1:4627
Workspace:      C:\ADE-Isolated-Workspace
Executable:     C:\ADE-Isolated-Workspace\bin\agy.exe
======================================================================
Using Node runtime: "C:\Program Files\nodejs\node.exe"
[AgentRunner] Runner daemon listening on http://127.0.0.1:4635 (Profile: profile-research-isolated, Context: GILBERTO-PC\ade-research-runner)
[AgentRunner] Registering with Agent Office...
[AgentRunner] Registration successful. Starting heartbeat...
```

---

## 4. Verification & Testing

Once the runner daemon is running in the secondary user session:

1. Switch back to your primary host session (`berto`) and open `http://localhost:4627`.
2. Click **🛡️ Runtimes** in the bottom toolbar.
3. Observe `Secondary Isolated Runner (Research)` status: **ONLINE** (Verified, Port 4635, Context: `GILBERTO-PC\ade-research-runner`).
4. Tasks dispatched with `requiredRuntimeProfileId: "profile-research-isolated"` will execute over loopback HTTP to the runner daemon and invoke `agy.exe` inside the secondary user context, utilizing the secondary Google account.
5. If the secondary runner daemon is stopped, task dispatch fails closed immediately (`UNVERIFIED_ACCOUNT_DISPATCH_REJECTED` or `RUNNER_COMMUNICATION_FAILED`) without falling back to the host credentials.
