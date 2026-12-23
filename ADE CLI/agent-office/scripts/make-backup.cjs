const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');

const dbPath = 'C:/Users/berto/.agent-office/ade-headquarters.db';
const backupDir = 'C:/Users/berto/.agent-office/backups';
if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });

// Checkpoint WAL first
const db = new DatabaseSync(dbPath);
db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
db.close();

const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
const backupPath = path.join(backupDir, `phase6b21-pre-migration-${timestamp}.db`);
fs.copyFileSync(dbPath, backupPath);

const backupDb = new DatabaseSync(backupPath);
const integrity = backupDb.prepare('PRAGMA integrity_check').all();
const fk = backupDb.prepare('PRAGMA foreign_key_check').all();
const version = backupDb.prepare('SELECT max(version) as version FROM schema_migrations').get();
const agents = backupDb.prepare('SELECT count(*) as count FROM agents').get().count;
const tasks = backupDb.prepare('SELECT count(*) as count FROM tasks').get().count;
const executions = backupDb.prepare('SELECT count(*) as count FROM executions').get().count;
const capabilities = backupDb.prepare('SELECT count(*) as count FROM agent_capabilities').get().count;
backupDb.close();

console.log(JSON.stringify({
  backupPath,
  size: fs.statSync(backupPath).size,
  integrity: integrity[0]?.integrity_check,
  fkViolations: fk.length,
  schemaVersion: version.version,
  agents,
  tasks,
  executions,
  capabilities
}, null, 2));
