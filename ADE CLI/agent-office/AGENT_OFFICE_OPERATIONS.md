# AGENT OFFICE OPERATIONS MANUAL
**Application**: Agent Office (Pixel Agents Standalone Edition)  
**Host Environment**: Windows 11 / PowerShell / Node.js

---

## 1. QUICK REFERENCE

- **Dashboard URL**: `http://localhost:4627` (or `http://127.0.0.1:4627`)
- **Default Port**: `4627`
- **Working Directory**: `C:\Users\berto\Downloads\Portofolio\ADE CLI\agent-office`
- **Supported Agents**: Antigravity (`agy`), Claude Code, OpenAI Codex, OpenCode, Goose, Grok TUI

---

## 2. STARTING AGENT OFFICE

### Method A: One-Click Startup (Recommended)
From PowerShell inside `agent-office`:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\run-windows-dashboard.ps1
```

### Method B: Via NPM Script
```powershell
npm run start:standalone:node
```

### Method C: Custom Port or Host
To run on a custom port or bind to a specific address:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\run-windows-dashboard.ps1 -HostName 127.0.0.1 -Port 4627
```

### Method D: Background Task Scheduler (Optional Permanent Service)
To install Agent Office as a background task that launches on user login:

```powershell
npm run install:windows-service
```
*(To uninstall: `npm run uninstall:windows-service`)*

---

## 3. STOPPING AGENT OFFICE

### If Running in an Interactive Terminal
Press `Ctrl + C` in the console window running the server.

### If Running in the Background
Find and terminate the process listening on port 4627:

```powershell
$conn = Get-NetTCPConnection -LocalPort 4627 -ErrorAction SilentlyContinue
if ($conn) {
  Stop-Process -Id $conn.OwningProcess -Force
  Write-Host "Stopped Agent Office process $($conn.OwningProcess)"
} else {
  Write-Host "No process currently listening on port 4627."
}
```

---

## 4. RESTARTING AGENT OFFICE

Run the following one-liner in PowerShell:

```powershell
$conn = Get-NetTCPConnection -LocalPort 4627 -ErrorAction SilentlyContinue
if ($conn) { Stop-Process -Id $conn.OwningProcess -Force }
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\run-windows-dashboard.ps1
```

---

## 5. MONITORING LOGS & HEALTH

### Health Check Endpoint
Query the API directly:

```powershell
Invoke-RestMethod -Uri "http://127.0.0.1:4627/api/health"
```
Sample response:
```json
{
  "status": "ok",
  "pid": 25792,
  "uptime": 120,
  "agents": 9
}
```

### Real-Time Agent List
Query currently detected agents:

```powershell
Invoke-RestMethod -Uri "http://127.0.0.1:4627/api/agents"
```

### Server Console Output
The server logs:
- HTTP requests and status codes
- Client connections (Server-Sent Events)
- Layout save actions triggered from the browser UI

---

## 6. CONNECTING AGENTS

Agent Office detects agents automatically without manual configuration.

### Connecting Antigravity CLI (`agy`)
1. Open any PowerShell or Windows Terminal window.
2. Launch `agy`:
   ```cmd
   agy
   ```
3. Agent Office detects the `agy.exe` process within 1.5 seconds.
4. An animated pixel character will materialize in the virtual office via a Matrix-style digital rain animation.
5. When `agy` executes tools (`run_command`, `read_file`, `write_file`, etc.), the character sits at a desk and types/reads with a tool badge above its head.
6. When `agy` is idle or waiting for input, the character wanders to a couch or resting area.

### Connecting Multiple Agents & ADE CLI Instances
- Each terminal window running `agy`, `claude`, or `codex` has its own unique Process ID.
- Agent Office assigns each process its own character, palette, and desk.
- Click on any agent in the browser canvas to view its PID, provider, status, or set a custom friendly label.

---

## 7. TROUBLESHOOTING

| Problem | Cause | Resolution |
|---|---|---|
| **Port 4627 Already In Use** | Another instance or background task is running | Stop the existing process using `Stop-Process -Id (Get-NetTCPConnection -LocalPort 4627).OwningProcess -Force` |
| **Web Build Missing** | `dist/webview` has not been compiled | Run `npm run build:webview` or `npm run build` |
| **Cannot Find Module 'vitest'** | `server/node_modules` was not installed | Run `cd server; npm ci; cd ..` |
| **Character Shows "Waiting" Continuously** | The agent has had no CPU activity or transcript writes in the last 7 seconds | This is normal behavior when the CLI is awaiting user input. Run a command in the agent to activate it. |
| **Antigravity Shows Electron Renderers** | An older version of `standalone/server.ts` was running without helper filtering | Ensure `standalone/server.ts` has been rebuilt with `npm run build:standalone` |
| **Browser Shows White Screen** | Assets failing to load or caching issue | Perform a hard refresh (`Ctrl + F5`) in your browser. Verify `http://127.0.0.1:4627/assets/furniture-catalog.json` loads. |
