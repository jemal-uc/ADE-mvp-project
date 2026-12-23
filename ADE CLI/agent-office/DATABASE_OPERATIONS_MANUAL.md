# ADE HEADQUARTERS — DATABASE OPERATIONS MANUAL
### Maintenance, Disaster Recovery, Hot Backups & Integrity Governance (Phase 5)

**Document Version**: 1.0.0  
**Target Environment**: Windows 11 / Node.js v24 (`node:sqlite`)  
**Database File**: `%USERPROFILE%\.agent-office\ade-headquarters.db`  
**Backups Directory**: `%USERPROFILE%\.agent-office\backups\`  
**Status**: Standard Operating Procedure  

---

## 1. DATABASE FILE STRUCTURE

All persistent state for ADE Headquarters resides within `%USERPROFILE%\.agent-office\`:

| File / Folder | Purpose | Management Policy |
| :--- | :--- | :--- |
| `ade-headquarters.db` | Main SQLite relational database file containing 14 tables. | Do not edit directly with external editors while the server is active. |
| `ade-headquarters.db-wal` | Write-Ahead Log buffer storing uncommitted and recent transactions. | Created automatically by SQLite in WAL mode; flushed on checkpoint/shutdown. |
| `ade-headquarters.db-shm` | Shared memory index file used by concurrent WAL readers. | Temporary index file created in WAL mode; deleted on clean shutdown. |
| `backups/` | Storage for immutable JSON snapshots and database hot-backups. | Retain historical backups; rotate periodically according to disk quota. |

---

## 2. ROUTINE MAINTENANCE PROCEDURES

### 2.1 Health & Integrity Verification
To verify database integrity without taking the system offline:

**Via REST API**:
```bash
curl.exe -s http://127.0.0.1:4627/api/database/health
```

**Expected Response**:
```json
{
  "ok": true,
  "integrity": {
    "ok": true,
    "details": ["ok"]
  },
  "stats": {
    "fileSizeBytes": 434176,
    "walSizeBytes": 0,
    "integrityOk": true,
    "tableCounts": { ... }
  }
}
```

**Via Webview UI**:
1. Open the dashboard at `http://127.0.0.1:4627`.
2. Click **📊 Intelligence** in the bottom toolbar.
3. Select the **Database & Ops** tab.
4. Click **🔍 Verify Integrity**. The status pill displays `Integrity: Verified (OK)`.

---

### 2.2 Online Hot Backups
The database engine supports crash-consistent, non-blocking online hot backups. The backup procedure checkpoints the WAL buffer to truncate state into the main file before creating a timestamped replica.

**Via REST API**:
```bash
curl.exe -s -X POST http://127.0.0.1:4627/api/database/backup
```

**Response**:
```json
{
  "ok": true,
  "backupPath": "C:\\Users\\berto\\.agent-office\\backups\\ade-headquarters.backup.2026-11-24T05-18-26-427Z.db"
}
```

**Via Webview UI**:
1. In the **Database & Ops** tab of the Historical Intelligence Center, click **💾 Create Hot Backup**.
2. A confirmation banner displays the exact absolute path of the generated backup file.

---

### 2.3 WAL Checkpointing & Compaction
Under heavy execution or high messaging volumes, the WAL buffer (`ade-headquarters.db-wal`) will accumulate committed pages. To flush the WAL into the primary database file and reset WAL size to zero:

**Via REST API**:
```bash
curl.exe -s -X POST http://127.0.0.1:4627/api/database/checkpoint
```

**Response**:
```json
{
  "ok": true,
  "message": "WAL checkpoint completed"
}
```

**Via Webview UI**:
Click **⚡ Checkpoint WAL** in the **Database & Ops** tab.

---

## 3. DISASTER RECOVERY PROCEDURES

### Scenario A: Restoring from a Database Hot-Backup
If the primary database file becomes corrupted or an unintentional mass deletion occurs:

1. **Stop the Agent Office Server**:
   ```powershell
   Get-Process -Name node | Where-Object { $_.CommandLine -like "*server.js*" } | Stop-Process -Force
   ```
2. **Navigate to Storage Directory**:
   ```powershell
   cd "$HOME\.agent-office"
   ```
3. **Archive the Damaged File**:
   ```powershell
   Move-Item "ade-headquarters.db" "ade-headquarters.db.damaged.$(Get-Date -Format 'yyyyMMdd-HHmmss')"
   Remove-Item "ade-headquarters.db-wal", "ade-headquarters.db-shm" -ErrorAction SilentlyContinue
   ```
4. **Copy the Most Recent Valid Backup**:
   ```powershell
   $latestBackup = Get-ChildItem "backups\ade-headquarters.backup.*.db" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
   Copy-Item $latestBackup.FullName "ade-headquarters.db"
   ```
5. **Restart Server and Verify**:
   ```powershell
   node dist/standalone/server.js
   curl.exe -s http://127.0.0.1:4627/api/database/health
   ```

---

### Scenario B: Emergency Re-Migration from JSON Backups
If the entire database file is lost but the pre-migration JSON backups remain intact:

1. Locate the timestamped JSON backup folder in `~/.agent-office/backups/json-backup-<timestamp>/`.
2. Copy the JSON files back to `~/.agent-office/`:
   ```powershell
   Copy-Item "$HOME\.agent-office\backups\json-backup-*\*.json" "$HOME\.agent-office\" -Force
   ```
3. Remove the broken `.db` file:
   ```powershell
   Remove-Item "$HOME\.agent-office\ade-headquarters.db*" -Force
   ```
4. Run the automated migration engine:
   ```powershell
   cd "C:\Users\berto\Downloads\Portofolio\ADE CLI\agent-office"
   npx tsx scripts/migrate.ts
   ```
5. Verify that all 107 records reconcile with 100% match.

---

## 4. PROCESS LIFECYCLE & CLEAN SHUTDOWN

The standalone server implements signal traps on `SIGINT` and `SIGTERM`:
```typescript
process.on('SIGINT', () => {
  console.log('[Agent Office] shutting down gracefully (SIGINT)...');
  db.close();
  process.exit(0);
});
```

When `db.close()` is invoked:
1. SQLite automatically executes `PRAGMA wal_checkpoint(TRUNCATE)` to flush unwritten pages.
2. Active locks are released.
3. The database file handle is safely closed.

**Operator Guideline**: Always allow processes to terminate cleanly via `Ctrl+C` or standard process termination signals rather than hard `kill -9` whenever possible.
