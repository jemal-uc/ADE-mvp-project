const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

const dbPath = path.resolve('C:\\Users\\berto\\.agent-office\\ade-headquarters.db');
const backupsDir = path.resolve('C:\\Users\\berto\\.agent-office\\backups');

fs.mkdirSync(backupsDir, { recursive: true });

const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
const backupFilename = `phase6b12-pre-migration-${timestamp}.db`;
const backupPath = path.join(backupsDir, backupFilename);

console.log(`Starting Phase 6B.1.2 safe backup:`);
console.log(`Source: ${dbPath}`);
console.log(`Target: ${backupPath}`);

// 1. Open live DB, checkpoint WAL, and verify integrity
const liveDb = new DatabaseSync(dbPath);
const checkpointResult = liveDb.prepare('PRAGMA wal_checkpoint(TRUNCATE);').get();
console.log(`WAL checkpoint:`, checkpointResult);

const preIntegrity = liveDb.prepare('PRAGMA integrity_check;').all();
const preFk = liveDb.prepare('PRAGMA foreign_key_check;').all();
console.log(`Integrity check:`, preIntegrity);
console.log(`Foreign key check:`, preFk);

const counts = {
  agents: liveDb.prepare('SELECT COUNT(*) as c FROM agents;').get().c,
  tasks: liveDb.prepare('SELECT COUNT(*) as c FROM tasks;').get().c,
  executions: liveDb.prepare('SELECT COUNT(*) as c FROM executions;').get().c,
  approvals: liveDb.prepare('SELECT COUNT(*) as c FROM task_approvals;').get().c,
  capabilities: liveDb.prepare('SELECT COUNT(*) as c FROM agent_capabilities;').get().c,
  history: liveDb.prepare('SELECT COUNT(*) as c FROM skill_execution_history;').get().c,
  schema_version: liveDb.prepare('SELECT MAX(version) as v FROM schema_migrations;').get().v,
};
console.log(`Pre-migration live record counts:`, counts);

liveDb.close();

// 2. Perform copy
fs.copyFileSync(dbPath, backupPath);
const stat = fs.statSync(backupPath);
console.log(`Copied ${stat.size} bytes to backup file.`);

// 3. Verify backup file
const backupDb = new DatabaseSync(backupPath, { readOnly: true });
const backupIntegrity = backupDb.prepare('PRAGMA integrity_check;').all();
const backupFk = backupDb.prepare('PRAGMA foreign_key_check;').all();
const backupCounts = {
  agents: backupDb.prepare('SELECT COUNT(*) as c FROM agents;').get().c,
  tasks: backupDb.prepare('SELECT COUNT(*) as c FROM tasks;').get().c,
  executions: backupDb.prepare('SELECT COUNT(*) as c FROM executions;').get().c,
  approvals: backupDb.prepare('SELECT COUNT(*) as c FROM task_approvals;').get().c,
  capabilities: backupDb.prepare('SELECT COUNT(*) as c FROM agent_capabilities;').get().c,
  history: backupDb.prepare('SELECT COUNT(*) as c FROM skill_execution_history;').get().c,
  schema_version: backupDb.prepare('SELECT MAX(version) as v FROM schema_migrations;').get().v,
};
backupDb.close();

console.log(`Backup integrity check:`, backupIntegrity);
console.log(`Backup foreign key check:`, backupFk);
console.log(`Backup record counts:`, backupCounts);

if (backupIntegrity[0]?.integrity_check !== 'ok' || backupCounts.tasks !== counts.tasks) {
  console.error('Backup verification FAILED!');
  process.exit(1);
}

console.log(`Phase 6B.1.2 safe backup VERIFIED and SUCCESSFUL: ${backupPath}`);
